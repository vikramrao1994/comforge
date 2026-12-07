/**
 * `bun tooling/docs/examples.ts [--example NAME] [--runtime node,bun] [--json]` — runs every
 * TypeScript example in `examples/typescript/` the way a developer would: copied to a clean
 * temporary directory outside the workspace, installed from the npm registry at the exact
 * published versions its `package.json` pins (never a workspace alias), type-checked with its own
 * `tsconfig.json`, then executed (`node src/main.ts`, and `bun src/main.ts`) with stdout compared
 * byte for byte to `expected-output.txt`.
 *
 * `checkExamples()` is the fast, offline half (`bun tooling/validate.ts examples`): layout, exact
 * pins equal to the released version, imports limited to `node:` built-ins, the
 * example's own files and a public export of a declared `@comforge/*` dependency, and balanced
 * snippet regions. "Released" is the recorded release (`releases/baseline/<id>/npm-pin.json`), not
 * the workspace version a version PR has already raised. The run is the authority on the
 * published API: a removed export fails `tsc`.
 *
 * No credential is read and no example touches the network except the npm install.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dir, "../..");
export const EXAMPLES_DIR = path.join(REPO_ROOT, "examples/typescript");
export const EXAMPLES_SCHEMA = "comforge-examples/v1";
const REQUIRED = [
  "package.json",
  "tsconfig.json",
  "README.md",
  "expected-output.txt",
  "src/main.ts",
];
const EXACT = /^\d+\.\d+\.\d+$/;
const REGION = /^\s*\/\/ #(region|endregion) ([a-z][a-z0-9-]*)\s*$/;

type Manifest = {
  name?: string;
  private?: boolean;
  type?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export function listExamples(dir = EXAMPLES_DIR): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(path.join(dir, e.name, "package.json")))
    .map((e) => e.name)
    .sort();
}

function sourceFiles(dir: string): string[] {
  const src = path.join(dir, "src");
  if (!existsSync(src)) return [];
  return readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => path.join("src", f))
    .sort();
}

/** Every `import … from "x"` / `export … from "x"` / `import("x")` specifier of a source file. */
export function importSpecifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/g))
    out.push(m[1] as string);
  for (const m of source.matchAll(/(?:^|\n)\s*import\s+"([^"]+)"/g)) out.push(m[1] as string);
  for (const m of source.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)) out.push(m[1] as string);
  return out;
}

/** `#region` / `#endregion` problems of one file: unbalanced, nested twice or duplicated. */
export function regionProblems(file: string, source: string): string[] {
  const problems: string[] = [];
  const open = new Set<string>();
  const seen = new Set<string>();
  source.split("\n").forEach((line, i) => {
    const m = line.match(REGION);
    if (!m) return;
    const [, kind, name] = m as unknown as [string, string, string];
    if (kind === "region") {
      if (seen.has(name)) problems.push(`${file}:${i + 1} region "${name}" is declared twice`);
      seen.add(name);
      open.add(name);
    } else if (!open.delete(name))
      problems.push(`${file}:${i + 1} #endregion ${name} has no matching #region`);
  });
  for (const name of open) problems.push(`${file}: region "${name}" is never closed`);
  return problems;
}

function workspaceManifest(
  pkg: string,
): { version: string; exports: string[]; peers: string[] } | undefined {
  const file = path.join(REPO_ROOT, "packages", pkg, "package.json");
  if (!existsSync(file)) return undefined;
  const m = JSON.parse(readFileSync(file, "utf8")) as {
    version: string;
    exports?: Record<string, unknown>;
    peerDependencies?: Record<string, string>;
  };
  return {
    version: m.version,
    exports: Object.keys(m.exports ?? { ".": "" }),
    peers: Object.keys(m.peerDependencies ?? {}),
  };
}

/**
 * The version of `pkg` that is on npm: its recorded release (`releases/baseline/<pkg>/npm-pin.json`,
 * written after publication and readback). A version PR raises the workspace version before the
 * release exists, so the workspace version is the answer only for a package with no record yet.
 * The examples install from npm: they move to a new version in the records PR, after publication.
 */
function releasedVersion(pkg: string, workspace: string): string {
  const file = path.join(REPO_ROOT, "releases", "baseline", pkg, "npm-pin.json");
  if (!existsSync(file)) return workspace;
  return (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version;
}

/** Offline problems with the examples (empty when every example is well formed). */
export function checkExamples(dir = EXAMPLES_DIR): string[] {
  const problems: string[] = [];
  const names = listExamples(dir);
  if (names.length === 0) return [`${path.relative(REPO_ROOT, dir)} has no example`];
  const index = existsSync(path.join(dir, "README.md"))
    ? readFileSync(path.join(dir, "README.md"), "utf8")
    : "";
  if (!index) problems.push("examples/typescript/README.md is missing");
  for (const name of names) {
    const root = path.join(dir, name);
    const rel = `examples/typescript/${name}`;
    for (const f of REQUIRED)
      if (!existsSync(path.join(root, f))) problems.push(`${rel}: ${f} is missing`);
    if (index && !index.includes(`(${name}/)`))
      problems.push(`examples/typescript/README.md does not list ${name}`);
    const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as Manifest;
    if (manifest.private !== true) problems.push(`${rel}: package.json must be private`);
    if (manifest.type !== "module") problems.push(`${rel}: package.json must be "type": "module"`);
    if (manifest.scripts?.start !== "node src/main.ts")
      problems.push(`${rel}: scripts.start must be "node src/main.ts"`);
    const deps = manifest.dependencies ?? {};
    for (const [dep, version] of Object.entries({ ...deps, ...manifest.devDependencies })) {
      if (!EXACT.test(version))
        problems.push(`${rel}: ${dep} must be pinned exactly (found "${version}")`);
    }
    // A runtime dependency is a Comforge package, or a peer one of them declares (ts-morph for
    // the TypeScript analyzer of @comforge/validation); tools go in devDependencies.
    const peers = new Set(
      Object.keys(deps)
        .filter((d) => d.startsWith("@comforge/"))
        .flatMap((d) => workspaceManifest(d.slice("@comforge/".length))?.peers ?? []),
    );
    for (const [dep, version] of Object.entries(deps)) {
      if (!dep.startsWith("@comforge/")) {
        if (!peers.has(dep))
          problems.push(
            `${rel}: dependency ${dep} is neither a Comforge package nor a peer one declares; tools go in devDependencies`,
          );
        continue;
      }
      const id = dep.slice("@comforge/".length);
      const ws = workspaceManifest(id);
      const released = ws ? releasedVersion(id, ws.version) : null;
      if (!ws) problems.push(`${rel}: ${dep} is not a package of this repository`);
      else if (released !== version)
        problems.push(
          `${rel}: ${dep} ${version} is not the released version ${released}; pin what is published`,
        );
    }
    const output = existsSync(path.join(root, "expected-output.txt"))
      ? readFileSync(path.join(root, "expected-output.txt"), "utf8")
      : "";
    if (/\/(tmp|var|private|Users|home)\//.test(output))
      problems.push(`${rel}: expected-output.txt contains a machine path; print relative facts`);
    for (const file of sourceFiles(root)) {
      const text = readFileSync(path.join(root, file), "utf8");
      problems.push(...regionProblems(`${rel}/${file}`, text));
      for (const spec of importSpecifiers(text)) {
        if (spec.startsWith("node:")) continue;
        if (spec.startsWith("./") || spec.startsWith("../")) {
          const target = path.resolve(path.dirname(path.join(root, file)), spec);
          if (!target.startsWith(path.join(root, "src")) || !existsSync(target))
            problems.push(`${rel}/${file}: import "${spec}" is not a file of this example's src/`);
          continue;
        }
        const m = spec.match(/^(@comforge\/[a-z]+)(\/.*)?$/);
        if (!m) {
          problems.push(`${rel}/${file}: import "${spec}" is neither node: nor @comforge/*`);
          continue;
        }
        const [, pkg, sub] = m as unknown as [string, string, string | undefined];
        if (!(pkg in deps)) {
          problems.push(`${rel}/${file}: imports ${pkg}, which package.json does not depend on`);
          continue;
        }
        const ws = workspaceManifest(pkg.slice("@comforge/".length));
        const entry = sub ? `.${sub}` : ".";
        if (ws && !ws.exports.includes(entry))
          problems.push(`${rel}/${file}: "${spec}" is not a public export of ${pkg}`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------- execution

export type ExampleStep = { step: string; pass: boolean; detail: string; ms: number };
export type ExampleResult = {
  example: string;
  pass: boolean;
  packages: Record<string, string>;
  steps: ExampleStep[];
};

function run(cmd: string, args: string[], cwd: string, timeoutMs = 300_000) {
  const started = Date.now();
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    // A clean consumer: no workspace module resolution, no inherited npm configuration that
    // could point at a workspace or a credential.
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? cwd,
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      LANG: "C.UTF-8",
      NO_COLOR: "1",
      npm_config_update_notifier: "false",
      npm_config_fund: "false",
      npm_config_audit: "false",
    },
  });
  return { ...r, ms: Date.now() - started };
}

function firstDifference(expected: string, actual: string): string {
  const a = expected.split("\n");
  const b = actual.split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if (a[i] !== b[i])
      return `line ${i + 1}: expected ${JSON.stringify(a[i])}, got ${JSON.stringify(b[i])}`;
  return "identical";
}

/** Installs, type-checks and runs one example in a clean temporary consumer. */
export function runExample(name: string, runtimes: string[] = ["node"]): ExampleResult {
  const source = path.join(EXAMPLES_DIR, name);
  const work = mkdtempSync(path.join(tmpdir(), `comforge-example-${name}-`));
  const steps: ExampleStep[] = [];
  const packages: Record<string, string> = {};
  try {
    cpSync(source, work, {
      recursive: true,
      filter: (f) => !f.includes(`${path.sep}node_modules`),
    });
    // --ignore-scripts: an example never needs an install script, and none should run here.
    const install = run("npm", ["install", "--ignore-scripts", "--no-package-lock"], work);
    steps.push({
      step: "install (npm registry)",
      pass: install.status === 0,
      detail: install.status === 0 ? "" : install.stderr.slice(-2000),
      ms: install.ms,
    });
    if (install.status !== 0) return { example: name, pass: false, packages, steps };
    const manifest = JSON.parse(readFileSync(path.join(work, "package.json"), "utf8")) as Manifest;
    for (const dep of Object.keys(manifest.dependencies ?? {})) {
      const installed = JSON.parse(
        readFileSync(path.join(work, "node_modules", dep, "package.json"), "utf8"),
      ) as { version: string };
      packages[dep] = installed.version;
    }
    const tsc = run(
      "node",
      [path.join(work, "node_modules/typescript/bin/tsc"), "--noEmit", "-p", "tsconfig.json"],
      work,
    );
    steps.push({
      step: "typecheck (tsc, strict)",
      pass: tsc.status === 0,
      detail: tsc.status === 0 ? "" : `${tsc.stdout}${tsc.stderr}`.slice(-3000),
      ms: tsc.ms,
    });
    const expected = readFileSync(path.join(work, "expected-output.txt"), "utf8");
    for (const runtime of runtimes) {
      const r = run(runtime, ["src/main.ts"], work, 120_000);
      const same = r.status === 0 && r.stdout === expected;
      steps.push({
        step: `run (${runtime})`,
        pass: same,
        detail:
          r.status !== 0
            ? `exit ${r.status}: ${r.stderr.slice(-2000)}`
            : same
              ? ""
              : firstDifference(expected, r.stdout),
        ms: r.ms,
      });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { example: name, pass: steps.every((s) => s.pass), packages, steps };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const flag = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const only = flag("--example");
  const runtimes = (flag("--runtime") ?? "node,bun").split(",").filter(Boolean);
  const json = argv.includes("--json");
  const problems = checkExamples().filter(
    (p) => !only || p.includes(`examples/typescript/${only}`),
  );
  if (problems.length) {
    for (const p of problems) console.error(`✗ ${p}`);
    process.exit(1);
  }
  const names = listExamples().filter((n) => !only || n === only);
  if (names.length === 0) {
    console.error(`no example named ${only}`);
    process.exit(2);
  }
  const results = names.map((n) => {
    const r = runExample(n, runtimes);
    if (!json)
      for (const s of r.steps)
        console.log(
          `${s.pass ? "✓" : "✗"} ${n}: ${s.step} (${s.ms} ms)${s.detail ? `\n    ${s.detail.replaceAll("\n", "\n    ")}` : ""}`,
        );
    return r;
  });
  if (json) console.log(JSON.stringify({ schema: EXAMPLES_SCHEMA, runtimes, results }, null, 2));
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}
