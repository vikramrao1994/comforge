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
 * Each child runs one warm-up analysis then 10 timed ones (warm); 5 fresh children time one
 * analysis each (cold, including runtime start and grammar load), alternating between versions.
 * Raw samples, median, p90, max (milliseconds), the child's peak resident memory and its heap
 * retained after a forced collection are recorded. The published version runs its compiled
 * `dist`; the candidate runs TypeScript source, so its cold numbers include transpilation (a bias
 * against the candidate). Warm Rust runs include one `cargo metadata` process each. Maintainer
 * tooling.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ROOT = path.resolve(import.meta.dir, "..");
const VERSIONS = {
  published: path.join(ROOT, "harness/node_modules/@comforge/validation/dist/index.js"),
  candidate: path.join(ROOT, "packages/validation/src/index.ts"),
} as const;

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
  Bun.gc(true);
  console.log(
    JSON.stringify({
      samples,
      retainedHeap: Math.round(process.memoryUsage().heapUsed / 1048576),
      rss: process.resourceUsage().maxRSS * 1024,
      files: graph?.files.length,
      edges: graph?.edges.length,
      symbols: graph?.symbols?.length ?? 0,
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
    versions: ["published", "candidate"] as const,
  },
  {
    name: "go",
    root: path.join(goroot, "src"),
    analyzer: "go",
    files: goFiles,
    symbols: false,
    versions: ["published", "candidate"] as const,
  },
  {
    name: "go+symbols",
    root: path.join(goroot, "src"),
    analyzer: "go",
    files: goFiles,
    symbols: true,
    versions: ["candidate"] as const,
  },
  {
    name: "rust",
    root: crate,
    analyzer: "rust",
    files: walk(crate, ".rs"),
    symbols: false,
    versions: ["published", "candidate"] as const,
  },
];

const results = [];
for (const w of workloads) {
  const row: Record<string, unknown> = { workload: w.name, files: w.files.length };
  // Cold runs alternate between versions, so drift (thermal, cache) affects both alike.
  const cold = new Map<string, ReturnType<typeof child>[]>(w.versions.map((v) => [v, []]));
  for (let i = 0; i < 5; i++)
    for (const v of w.versions)
      cold.get(v)?.push(child(VERSIONS[v], w.root, w.analyzer, w.files, 1, w.symbols));
  for (const v of w.versions) {
    const warm = child(VERSIONS[v], w.root, w.analyzer, w.files, 11, w.symbols);
    const c = cold.get(v) ?? [];
    row[v] = {
      warm: {
        ...stats(warm.samples.slice(1)),
        samples: warm.samples.slice(1).map((x) => Math.round(x * 10) / 10),
      },
      cold: {
        ...stats(c.map((x) => x.samples[0] as number)),
        samples: c.map((x) => Math.round((x.samples[0] as number) * 10) / 10),
      },
      peakRssMiB: Math.round(Math.max(warm.rss, ...c.map((x) => x.rss)) / 1048576),
      retainedHeapMiB: warm.retainedHeap,
      graph: { files: warm.files, edges: warm.edges, symbols: warm.symbols },
    };
  }
  const p = row.published as { warm: { median: number } } | undefined;
  const c = row.candidate as { warm: { median: number } };
  if (p)
    row.warmMedianChange = `${(((c.warm.median - p.warm.median) / p.warm.median) * 100).toFixed(1)}%`;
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
  goPackages: GO_PACKAGES,
  rustCrate: path.basename(crateSource),
  budget: "candidate warm median within 15% of published on unaffected workloads (typescript, go)",
  results,
};
const text = `${JSON.stringify(record, null, 2)}\n`;
const out = arg("--out");
if (out) writeFileSync(out, text);
else console.log(text);
