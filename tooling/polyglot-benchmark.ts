/**
 * Performance of issue #122: the published @comforge/validation (the
 * harness's pinned release) against the workspace candidate, on the same inputs.
 *
 *   bun tooling/polyglot-benchmark.ts --rust-crate /path/to/crate [--out file.json]
 *
 * Workloads (each version in its own child process, so memory is per version):
 * - `typescript`: the TypeScript analyzer over this repository's `packages/*\/src` (unaffected);
 * - `go`: the Go analyzer over standard-library packages read in place from GOROOT, symbol facts
 *   off (unaffected: a policy with no `symbol-usage` rule);
 * - `go+symbols`: the same with symbol facts on (candidate only: the new cost);
 * - `rust`: the Rust analyzer (real `cargo metadata --no-deps --offline`) over a crate copied to a
 *   temporary directory (affected: qualified paths are always collected).
 * Three warm children per arm (one warm-up analysis, then 10 timed ones) and five cold children
 * (one analysis, including runtime start and grammar load) are run, every round alternating
 * between arms. Raw samples, median, p90, max (milliseconds), each child's peak resident memory,
 * the heap retained after a forced collection, and digests of the edges and symbol facts each arm
 * produced (so arms are compared on their output, not only their counts) are recorded, with the
 * candidate's commit and tree. The published version runs its compiled
 * `dist`; the candidate runs TypeScript source, so its cold numbers include transpilation (a bias
 * against the candidate). Warm Rust runs include one `cargo metadata` process each. Maintainer
 * tooling.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ROOT = path.resolve(import.meta.dir, "..");
const VERSIONS: Record<string, string> = {
  published: path.join(ROOT, "harness/node_modules/@comforge/validation/dist/index.js"),
  candidate: path.join(ROOT, "packages/validation/src/index.ts"),
};
/** `--arm name=/abs/path/to/index` adds an arm to every workload (e.g. an earlier candidate). */
const EXTRA_ARMS = process.argv
  .flatMap((a, i) => (a === "--arm" ? [process.argv[i + 1] as string] : []))
  .map((spec) => spec.split("=") as [string, string]);
for (const [name, entry] of EXTRA_ARMS) VERSIONS[name] = entry;
/** `--only a,b` runs only the named workloads. */
const ONLY = arg("--only")?.split(",");

function walk(dir: string, ext: string, out: string[] = [], base = dir): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && e.name !== "target" && e.name !== "testdata")
        walk(p, ext, out, base);
    } else if (e.name.endsWith(ext) && !e.name.endsWith("_test.go") && !e.name.endsWith(".d.ts"))
      out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out.sort();
}

if (process.argv.includes("--child")) {
  const mod = await import(arg("--module") as string);
  const root = arg("--root") as string;
  const id = arg("--analyzer") as "typescript" | "go" | "rust";
  const files = JSON.parse(arg("--files") as string) as string[];
  const symbols = process.argv.includes("--symbols");
  const runs = Number(arg("--runs"));
  const options =
    id === "typescript"
      ? mod.TypeScriptAnalyzerSchema.parse({ extensions: [".ts"] })
      : id === "go"
        ? mod.GoAnalyzerSchema.parse({})
        : mod.RustAnalyzerSchema.parse({});
  const repo = mod.openRepository(root, { git: () => ({ status: 128, stdout: "" }) });
  const samples: number[] = [];
  let graph: { edges: unknown[]; symbols?: unknown[]; files: unknown[] } | undefined;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const analyzer = await mod.loadAnalyzer(id, options);
    graph = await analyzer.analyze({ repo, files, ...(symbols && { symbols: true }) });
    samples.push(performance.now() - t0);
  }
  // What the arm produced, comparable across arms: digests of the sorted edges and symbol facts.
  const g = graph as unknown as {
    edges: {
      from: string;
      line?: number;
      specifier: string;
      relation: string;
      resolution: string;
      to?: string;
      kind: string;
    }[];
    symbols?: {
      path: string;
      line: number;
      column?: number;
      package: string;
      symbol: string;
      usage: string;
      resolution: string;
      via: string;
    }[];
    diagnostics: unknown[];
    files: unknown[];
  };
  const digest = (items: string[]) =>
    createHash("sha256").update(items.sort().join("\n")).digest("hex").slice(0, 16);
  Bun.gc(true);
  console.log(
    JSON.stringify({
      samples,
      retainedHeap: Math.round(process.memoryUsage().heapUsed / 1048576),
      rss: process.resourceUsage().maxRSS * 1024,
      files: g.files.length,
      edges: g.edges.length,
      diagnostics: g.diagnostics.length,
      edgeDigest: digest(
        g.edges.map(
          (e) =>
            `${e.from}|${e.line}|${e.kind}|${e.relation}|${e.resolution}|${e.specifier}|${e.to ?? ""}`,
        ),
      ),
      symbols: g.symbols?.length ?? 0,
      resolvedSymbols: g.symbols?.filter((x) => x.resolution === "resolved").length ?? 0,
      symbolDigest: digest(
        (g.symbols ?? []).map(
          (x) =>
            `${x.path}|${x.line}|${x.column}|${x.package}|${x.symbol}|${x.usage}|${x.resolution}|${x.via}`,
        ),
      ),
    }),
  );
  process.exit(0);
}

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] as number;
  const r = (n: number) => Math.round(n * 10) / 10;
  return { runs: s.length, median: r(at(0.5)), p90: r(at(0.9)), max: r(at(1)) };
};
const child = (
  module: string,
  root: string,
  analyzer: string,
  files: string[],
  runs: number,
  symbols: boolean,
) => {
  const r = spawnSync(
    process.execPath,
    [
      import.meta.path,
      "--child",
      "--module",
      module,
      "--root",
      root,
      "--analyzer",
      analyzer,
      "--files",
      JSON.stringify(files),
      "--runs",
      String(runs),
      ...(symbols ? ["--symbols"] : []),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd: ROOT },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop() as string) as {
    samples: number[];
    retainedHeap: number;
    rss: number;
    diagnostics: number;
    edgeDigest: string;
    resolvedSymbols: number;
    symbolDigest: string;
    files: number;
    edges: number;
    symbols: number;
  };
};

const goroot = spawnSync("go", ["env", "GOROOT"], { encoding: "utf8" }).stdout.trim();
const GO_PACKAGES = ["net/http", "os", "encoding/json", "go/types", "text/template", "crypto/tls"];
const goFiles = GO_PACKAGES.flatMap((p) =>
  readdirSync(path.join(goroot, "src", p))
    .filter((n) => n.endsWith(".go") && !n.endsWith("_test.go"))
    .map((n) => `${p}/${n}`),
);
const crateSource = arg("--rust-crate");
if (!crateSource) throw new Error("--rust-crate /path/to/crate is required");
const crate = mkdtempSync(path.join(os.tmpdir(), "comforge-bench-crate-"));
cpSync(crateSource, crate, { recursive: true });
rmSync(path.join(crate, "Cargo.lock"), { force: true });

const workloads = [
  {
    name: "typescript",
    root: ROOT,
    analyzer: "typescript",
    files: walk(path.join(ROOT, "packages"), ".ts")
      .map((f) => `packages/${f}`)
      .filter((f) => f.includes("/src/")),
    symbols: false,
    versions: ["published", "candidate"],
  },
  {
    name: "go",
    root: path.join(goroot, "src"),
    analyzer: "go",
    files: goFiles,
    symbols: false,
    versions: ["published", "candidate"],
  },
  {
    name: "go+symbols",
    root: path.join(goroot, "src"),
    analyzer: "go",
    files: goFiles,
    symbols: true,
    versions: ["candidate"],
  },
  {
    name: "rust",
    root: crate,
    analyzer: "rust",
    files: walk(crate, ".rs"),
    symbols: false,
    versions: ["published", "candidate"],
  },
];

const results = [];
for (const base of workloads) {
  if (ONLY && !ONLY.includes(base.name)) continue;
  const w = { ...base, versions: [...base.versions, ...EXTRA_ARMS.map(([n]) => n)] };
  const row: Record<string, unknown> = { workload: w.name, files: w.files.length };
  // Every child alternates between arms — cold (one analysis) and warm (a warm-up, then 10) — so
  // drift (thermal, caches) affects each arm alike.
  const cold = new Map<string, ReturnType<typeof child>[]>(w.versions.map((v) => [v, []]));
  const warm = new Map<string, ReturnType<typeof child>[]>(w.versions.map((v) => [v, []]));
  for (let i = 0; i < 5; i++)
    for (const v of w.versions)
      cold.get(v)?.push(child(VERSIONS[v] as string, w.root, w.analyzer, w.files, 1, w.symbols));
  for (let i = 0; i < 3; i++)
    for (const v of w.versions)
      warm.get(v)?.push(child(VERSIONS[v] as string, w.root, w.analyzer, w.files, 11, w.symbols));
  const mib = (b: number) => Math.round(b / 1048576);
  const range = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];
  for (const v of w.versions) {
    const c = cold.get(v) ?? [];
    const ws = warm.get(v) ?? [];
    const warmSamples = ws.flatMap((x) => x.samples.slice(1));
    const last = ws[ws.length - 1] as ReturnType<typeof child>;
    row[v] = {
      warm: {
        ...stats(warmSamples),
        childMedians: ws.map((x) => stats(x.samples.slice(1)).median),
        samples: warmSamples.map((x) => Math.round(x * 10) / 10),
      },
      cold: {
        ...stats(c.map((x) => x.samples[0] as number)),
        samples: c.map((x) => Math.round((x.samples[0] as number) * 10) / 10),
      },
      peakRssMiB: {
        warmChildren: ws.map((x) => mib(x.rss)),
        coldChildren: c.map((x) => mib(x.rss)),
        coldRange: range(c.map((x) => mib(x.rss))),
      },
      retainedHeapMiB: ws.map((x) => x.retainedHeap),
      graph: {
        files: last.files,
        edges: last.edges,
        diagnostics: last.diagnostics,
        edgeDigest: last.edgeDigest,
        symbols: last.symbols,
        resolvedSymbols: last.resolvedSymbols,
        symbolDigest: last.symbolDigest,
      },
    };
  }
  const baseline = row.published ? "published" : EXTRA_ARMS[0]?.[0];
  const p = (baseline ? row[baseline] : undefined) as { warm: { median: number } } | undefined;
  const c = row.candidate as { warm: { median: number } };
  if (p && baseline)
    row.warmMedianChange = {
      against: baseline,
      change: `${(((c.warm.median - p.warm.median) / p.warm.median) * 100).toFixed(1)}%`,
    };
  results.push(row);
  console.error(`${w.name}: ${JSON.stringify(row.warmMedianChange ?? c.warm.median)}`);
}
rmSync(crate, { recursive: true, force: true });
const record = {
  tool: "tooling/polyglot-benchmark.ts",
  host: {
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus().length,
    cpu: os.cpus()[0]?.model,
    bun: Bun.version,
  },
  candidate: {
    commit: spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim(),
    tree: spawnSync("git", ["write-tree"], { cwd: ROOT, encoding: "utf8" }).stdout.trim(),
    dirty:
      spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).stdout.trim() !==
      "",
  },
  // An arm outside the repository (an extracted earlier commit) is named by its commit, never by a
  // machine path.
  arms: Object.fromEntries(
    Object.entries(VERSIONS).map(([k, v]) => {
      const rel = path.relative(ROOT, v);
      return [k, rel.startsWith("..") ? `${k}: outside the repository (see armCommits)` : rel];
    }),
  ),
  armCommits: Object.fromEntries(
    process.argv.flatMap((a, i) =>
      a === "--arm-commit" ? [(process.argv[i + 1] as string).split("=")] : [],
    ),
  ),
  goPackages: GO_PACKAGES,
  rustCrate: path.basename(crateSource),
  budget: "candidate warm median within 15% of published on unaffected workloads (typescript, go)",
  results,
};
const text = `${JSON.stringify(record, null, 2)}\n`;
const out = arg("--out");
if (out) writeFileSync(out, text);
else console.log(text);
