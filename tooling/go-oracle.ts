/**
 * The official-toolchain oracle for the Go analyzer: on the controlled fixtures of
 * `packages/validation/test/goFixtures.ts`, compares what the analyzer decides with what the go
 * command decides, per declared profile, and prints every agreement and discrepancy.
 *
 *   bun tooling/go-oracle.ts --go /absolute/path/to/go [--out evidence/validation-go-001/oracle.json]
 *   bun tooling/go-oracle.ts --go /absolute/path/to/go --repo /path/to/checkout --name cobra [--out … [--compact]]
 *
 * `--repo` compares a checked-out project instead of the fixtures: its tracked Go sources and
 * module files are copied to a temporary directory and the go command runs read-only there
 * (`-mod` left at its default, `GOPROXY=off`, so a dependency it cannot load offline is reported
 * by the toolchain, never downloaded). `--modcache DIR` points the go command at a module cache
 * prepared separately (`go mod download`, verified against the project's committed go.sum), so a
 * pinned public project's dependencies load offline.
 *
 * Compared, per package directory the go command lists in a fixture root:
 * - the built file set: `GoFiles ∪ CgoFiles ∪ TestGoFiles ∪ XTestGoFiles` against the files the
 *   analyzer builds under the same single profile;
 * - the imports, per category (package, in-package test, external test): `Imports`,
 *   `TestImports`, `XTestImports` against the analyzer's edges from the built files;
 * - each import's resolution: the go command's dependency entry (`go list -deps -test`) mapped to
 *   the analyzer's classes — standard library or a non-main module: `external`; a main module or a
 *   local replacement: `resolved` to its directory; an error the toolchain reports for a package
 *   no module provides: `unresolved`; a required module it could not load offline: `external`.
 *
 * Isolation: only the fixtures (copied into a fresh temporary directory) are ever given to the
 * toolchain, with a fixed argv and no shell. No network: `GOPROXY` is a local file proxy holding
 * the stub external modules of `GO_PROXY_MODULES`; `GOTOOLCHAIN=local`, `GOENV=off`,
 * `GOSUMDB=off`, telemetry off, caches in the temporary directory. `-mod=mod` lets the go command
 * record go.sum in the temporary copy (vendor-mode roots keep the default). `go list` does not
 * build or run code. Maintainer tooling: never run by tests or CI.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { createGoAnalyzer, type GoFileObservation } from "../packages/validation/src/go.ts";
import type { GraphEdge } from "../packages/validation/src/graph.ts";
import { GoAnalyzerSchema } from "../packages/validation/src/policy.ts";
import { openRepository } from "../packages/validation/src/repository.ts";
import {
  GO_FIXTURES,
  GO_PROXY_MODULES,
  type GoFixture,
} from "../packages/validation/test/goFixtures.ts";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const GO = arg("--go");
if (!GO || !path.isAbsolute(GO)) {
  console.error("usage: bun tooling/go-oracle.ts --go /absolute/path/to/go [--out file.json]");
  process.exit(2);
}

interface Profile {
  goos: string;
  goarch: string;
  cgo: boolean;
  tags: string[];
}
const PROFILES: Profile[] = [
  { goos: "linux", goarch: "amd64", cgo: false, tags: [] },
  { goos: "windows", goarch: "amd64", cgo: true, tags: ["integration"] },
  { goos: "darwin", goarch: "arm64", cgo: false, tags: [] },
];
const profileName = (p: Profile) =>
  `${p.goos}/${p.goarch}${p.cgo ? "+cgo" : ""}${p.tags.length ? `[${p.tags.join(",")}]` : ""}`;

/** Fixture roots whose module the go command refuses in workspace mode run with GOWORK=off. */
const STANDALONE: Readonly<Record<string, readonly string[]>> = { workspace: ["tools"] };

const scratch = mkdtempSync(path.join(tmpdir(), "comforge-go-oracle-"));
const PROXY = `file://${buildProxy()}`;
/**
 * Roots where `-mod=mod` is not allowed: vendor mode (the go command must read vendor/) and
 * workspace mode (it accepts only readonly or vendor there).
 */
const DEFAULT_MOD: Readonly<Record<string, readonly string[]>> = {
  "replace-and-vendor": ["vend"],
  workspace: ["services/api", "libs/shared"],
};
const goEnv = (profile: Profile, extra: Record<string, string> = {}): Record<string, string> => ({
  PATH: "/usr/bin:/bin",
  HOME: path.join(scratch, "home"),
  GOTOOLCHAIN: "local",
  GOPROXY: PROXY,
  GOSUMDB: "off",
  GOENV: "off",
  GOFLAGS: "-mod=mod",
  GOTELEMETRY: "off",
  GOPATH: path.join(scratch, "gopath"),
  GOCACHE: path.join(scratch, "gocache"),
  GOOS: profile.goos,
  GOARCH: profile.goarch,
  CGO_ENABLED: profile.cgo ? "1" : "0",
  ...extra,
});

/** A store-only zip (the module zip format the go command reads from a proxy). */
function zip(entries: [string, string][]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content);
    const fileName = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    parts.push(local, fileName, data);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(fileName.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, fileName);
    offset += 30 + fileName.length + data.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

/** A file-based module proxy holding the stub external modules. */
function buildProxy(): string {
  const proxy = path.join(scratch, "proxy");
  for (const m of GO_PROXY_MODULES) {
    const dir = path.join(proxy, ...m.path.split("/"), "@v");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "list"), `${m.version}\n`);
    writeFileSync(
      path.join(dir, `${m.version}.info`),
      JSON.stringify({ Version: m.version, Time: "2026-01-01T00:00:00Z" }),
    );
    writeFileSync(path.join(dir, `${m.version}.mod`), m.files["go.mod"] ?? `module ${m.path}\n`);
    writeFileSync(
      path.join(dir, `${m.version}.zip`),
      zip(Object.entries(m.files).map(([f, c]) => [`${m.path}@${m.version}/${f}`, c])),
    );
  }
  return proxy;
}

interface GoPackage {
  Dir: string;
  ImportPath: string;
  Standard?: boolean;
  Module?: { Path: string; Main?: boolean; Dir?: string; Replace?: { Dir?: string } };
  GoFiles?: string[];
  CgoFiles?: string[];
  TestGoFiles?: string[];
  XTestGoFiles?: string[];
  Imports?: string[];
  TestImports?: string[];
  XTestImports?: string[];
  Error?: { Err: string };
  ForTest?: string;
}

/** `go list -json` prints concatenated JSON objects. */
function parseStream(text: string): GoPackage[] {
  const out: GoPackage[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") {
      if (depth++ === 0) start = i;
    } else if (c === "}" && --depth === 0) out.push(JSON.parse(text.slice(start, i + 1)));
  }
  return out;
}

function goList(cwd: string, profile: Profile, args: string[], extra?: Record<string, string>) {
  const r = spawnSync(GO as string, ["list", "-e", "-json", ...args], {
    cwd,
    env: goEnv(profile, extra),
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { packages: parseStream(r.stdout ?? ""), stderr: r.stderr ?? "", status: r.status };
}

type Category = "package" | "test" | "xtest";
type Class = string; // "external" | "unresolved" | "unsupported" | "resolved:<dir>"

function oracleClass(dep: GoPackage | undefined, root: string): Class {
  if (!dep) return "absent";
  const rel = (d: string) => path.relative(root, d).split(path.sep).join("/") || ".";
  if (dep.Standard) return "external";
  const err = dep.Error?.Err ?? "";
  if (dep.Module?.Main && dep.Dir) return `resolved:${rel(dep.Dir)}`;
  // A local replacement is a directory inside the fixture; a remote one lives in the module cache.
  const inside = (d: string) => d === root || d.startsWith(`${root}${path.sep}`);
  if (dep.Module?.Replace?.Dir && dep.Dir && inside(dep.Dir)) return `resolved:${rel(dep.Dir)}`;
  if (dep.Module && !dep.Module.Main && !err) return "external";
  if (/module lookup disabled|missing go\.sum entry|GOPROXY=off/.test(err)) return "external";
  if (
    /is not in std|no required module provides|cannot find module providing|is not in vendor\/modules\.txt|does not contain package|vendor/.test(
      err,
    )
  )
    return "unresolved";
  if (dep.Dir && dep.Module && inside(dep.Dir)) return `resolved:${rel(dep.Dir)}`;
  if (dep.Dir && dep.Module) return "external";
  return `error:${err.split("\n")[0]}`;
}

function analyzerClass(edges: GraphEdge[]): Class {
  const e = edges[0];
  if (!e) return "absent";
  if (e.resolution === "resolved" && e.to) return `resolved:${path.posix.dirname(e.to)}`;
  return e.resolution;
}

interface Row {
  fixture: string;
  profile: string;
  dir: string;
  check: string;
  oracle: string;
  analyzer: string;
  agree: boolean;
}

/** A checked-out project as a fixture: tracked .go files and module metadata. */
function fromRepository(dir: string, name: string): GoFixture {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: dir, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`${dir} is not a Git checkout`);
  const files: Record<string, string> = {};
  for (const f of listed.stdout.split("\0").filter(Boolean))
    if (/(\.go|(^|\/)go\.(mod|sum|work|work\.sum)|(^|\/)vendor\/modules\.txt)$/.test(f))
      files[f] = readFileSync(path.join(dir, f), "utf8");
  return { name, files, oracle: true, roots: [""] };
}

const READ_ONLY = new Set<string>();
const MODCACHE = arg("--modcache") ? path.resolve(arg("--modcache") as string) : undefined;

async function compare(fx: GoFixture, profile: Profile): Promise<Row[]> {
  // Canonical: the go command reports real paths (macOS reaches the temp directory via a symlink).
  const root = realpathSync(mkdtempSync(path.join(scratch, `${fx.name}-`)));
  for (const [p, content] of Object.entries(fx.files)) {
    mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    writeFileSync(path.join(root, p), content);
  }
  const observed = new Map<string, GoFileObservation>();
  const analyzer = await createGoAnalyzer(
    GoAnalyzerSchema.parse({
      profiles: [profile],
      goWork: "auto",
    }),
    (o) => observed.set(o.path, o),
  );
  const repo = openRepository(root, { git: () => ({ status: 128, stdout: "" }) });
  const files = Object.keys(fx.files)
    .filter((f) => f.endsWith(".go"))
    .sort();
  const graph = await analyzer.analyze({ repo, files });
  const rows: Row[] = [];
  const add = (dir: string, check: string, oracle: string, analyzerSide: string) =>
    rows.push({
      fixture: fx.name,
      profile: profileName(profile),
      dir,
      check,
      oracle,
      analyzer: analyzerSide,
      agree: oracle === analyzerSide,
    });

  for (const fixtureRoot of fx.roots) {
    const cwd = fixtureRoot === "" ? root : path.join(root, fixtureRoot);
    const standalone = STANDALONE[fx.name]?.includes(fixtureRoot) ?? false;
    const defaultMod = DEFAULT_MOD[fx.name]?.includes(fixtureRoot) ?? false;
    const readOnly = READ_ONLY.has(fx.name);
    const extra = {
      ...(standalone && { GOWORK: "off" }),
      ...((defaultMod || readOnly) && { GOFLAGS: "" }),
      ...(readOnly && { GOPROXY: "off" }),
      ...(readOnly && MODCACHE !== undefined && { GOMODCACHE: MODCACHE }),
    };
    const run = goList(cwd, profile, ["./..."], extra);
    const listed = run.packages.filter((p) => !p.ForTest);
    // A root the go command could not list is a failed comparison, never an empty one.
    add(
      fixtureRoot || ".",
      "go list ./... lists packages",
      listed.length > 0 ? "yes" : `no: ${run.stderr.trim().split("\n")[0]}`,
      "yes",
    );
    const deps = goList(cwd, profile, ["-deps", "-test", "./..."], extra).packages;
    const depByPath = new Map<string, GoPackage>();
    for (const d of deps)
      if (!d.ForTest && !depByPath.has(d.ImportPath)) depByPath.set(d.ImportPath, d);
    for (const pkg of listed) {
      const dir = path.relative(root, pkg.Dir).split(path.sep).join("/") || ".";
      const inDir = (f: string) => path.posix.dirname(f) === (dir === "." ? "." : dir);
      const oracleBuilt = [
        ...(pkg.GoFiles ?? []),
        ...(pkg.CgoFiles ?? []),
        ...(pkg.TestGoFiles ?? []),
        ...(pkg.XTestGoFiles ?? []),
      ].sort();
      const analyzerBuilt = [...observed.values()]
        .filter((o) => inDir(o.path) && o.built[0])
        .map((o) => path.posix.basename(o.path))
        .sort();
      add(dir, "built files", oracleBuilt.join(" "), analyzerBuilt.join(" "));

      const xtestNames = new Set(pkg.XTestGoFiles ?? []);
      const testNames = new Set(pkg.TestGoFiles ?? []);
      const categoryOf = (file: string): Category => {
        const name = path.posix.basename(file);
        if (xtestNames.has(name)) return "xtest";
        if (testNames.has(name)) return "test";
        const o = observed.get(file);
        if (o?.isTest) return o.pkg?.endsWith("_test") ? "xtest" : "test";
        return "package";
      };
      const oracleImports: Record<Category, string[]> = {
        package: pkg.Imports ?? [],
        test: pkg.TestImports ?? [],
        xtest: pkg.XTestImports ?? [],
      };
      for (const cat of ["package", "test", "xtest"] as Category[]) {
        const fromAnalyzer = new Map<string, GraphEdge[]>();
        for (const e of graph.edges) {
          if (e.relation !== "import" || !inDir(e.from) || !observed.get(e.from)?.built[0])
            continue;
          if (categoryOf(e.from) !== cat) continue;
          const list = fromAnalyzer.get(e.specifier) ?? [];
          list.push(e);
          fromAnalyzer.set(e.specifier, list);
        }
        const want = [...new Set(oracleImports[cat])].sort();
        const got = [...fromAnalyzer.keys()].sort();
        add(dir, `${cat} imports`, want.join(" "), got.join(" "));
        for (const spec of want) {
          if (spec === "C") continue; // cgo's pseudo-package: no dependency entry
          add(
            dir,
            `resolve ${spec}`,
            oracleClass(depByPath.get(spec), root),
            analyzerClass(fromAnalyzer.get(spec) ?? []),
          );
        }
      }
    }
  }
  return rows;
}

try {
  const version = spawnSync(GO, ["env", "GOVERSION"], {
    env: goEnv(PROFILES[0] as Profile),
    encoding: "utf8",
  }).stdout.trim();
  const rows: Row[] = [];
  const repoDir = arg("--repo");
  const targets = repoDir
    ? [fromRepository(path.resolve(repoDir), arg("--name") ?? path.basename(repoDir))]
    : GO_FIXTURES.filter((f) => f.oracle);
  if (repoDir) for (const t of targets) READ_ONLY.add(t.name);
  for (const fx of targets)
    for (const profile of PROFILES) rows.push(...(await compare(fx, profile)));
  const disagreements = rows.filter((r) => !r.agree);
  const summary = {
    toolchain: version,
    profiles: PROFILES.map(profileName),
    fixtures: targets.map((f) => f.name),
    comparisons: rows.length,
    agreements: rows.length - disagreements.length,
    disagreements: disagreements.length,
  };
  const out = arg("--out");
  // --compact: every disagreement in full, agreements counted per kind of check, and the digest
  // of the complete row set (a rerun without --compact reproduces it).
  const kind = (check: string) => check.replace(/^resolve .*/, "resolve");
  const byCheck: Record<string, { agree: number; disagree: number }> = {};
  for (const r of rows) {
    const k = byCheck[kind(r.check)] ?? { agree: 0, disagree: 0 };
    byCheck[kind(r.check)] = k;
    if (r.agree) k.agree++;
    else k.disagree++;
  }
  const rowsDigest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  if (out)
    writeFileSync(
      out,
      `${JSON.stringify(
        process.argv.includes("--compact")
          ? { summary: { ...summary, rowsDigest }, byCheck, disagreements }
          : { summary: { ...summary, rowsDigest }, byCheck, rows },
        null,
        2,
      )}\n`,
    );
  console.log(JSON.stringify(summary, null, 2));
  for (const d of disagreements)
    console.log(
      `DISAGREE ${d.fixture} ${d.profile} ${d.dir} ${d.check}\n  go:       ${d.oracle}\n  analyzer: ${d.analyzer}`,
    );
} finally {
  // The go command makes its module cache read-only; it removes it itself.
  spawnSync(GO, ["clean", "-modcache"], { env: goEnv(PROFILES[0] as Profile), cwd: scratch });
  rmSync(scratch, { recursive: true, force: true });
}
