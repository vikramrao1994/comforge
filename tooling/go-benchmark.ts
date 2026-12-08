/**
 * Performance of the Go analyzer, for the validation-go-001 report.
 *
 *   bun tooling/go-benchmark.ts --repo /path/to/checkout --name hugo@v0.172.0 [--out file.json]
 *   bun tooling/go-benchmark.ts --baseline [--out file.json]   # the TypeScript analyzer, this repository
 *
 * Measured, on a project's tracked Go files (default build profile):
 * - cold: a fresh process per run (runtime start, grammar load, one analysis), 5 runs;
 * - warm: repeated analyses in one process after a first, 10 runs;
 * - the graph's size and the process's peak resident memory;
 * - `architecture check` with one domain per top-level package directory: skipped (no staged
 *   relevant path) and run (one staged .go file), 5 runs each.
 * Median, 90th percentile and maximum are reported in milliseconds. Maintainer tooling, never
 * run by tests or CI.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runArchitecture } from "../packages/validation/src/architecture.ts";
import { createGoAnalyzer } from "../packages/validation/src/go.ts";
import {
  GoAnalyzerSchema,
  parseArchitecturePolicy,
  TypeScriptAnalyzerSchema,
} from "../packages/validation/src/policy.ts";
import { openRepository } from "../packages/validation/src/repository.ts";
import { createTypeScriptAnalyzer } from "../packages/validation/src/typescript.ts";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] as number;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { runs: s.length, median: round(at(0.5)), p90: round(at(0.9)), max: round(at(1)) };
};
const noGit = () => ({ status: 128, stdout: "" });

// A child run: one cold analysis, printed as JSON.
if (process.argv.includes("--child")) {
  const root = arg("--repo") as string;
  const files = JSON.parse(arg("--files") as string) as string[];
  const baseline = process.argv.includes("--ts");
  const t0 = performance.now();
  const analyzer = baseline
    ? await createTypeScriptAnalyzer(TypeScriptAnalyzerSchema.parse({ extensions: [".ts"] }))
    : await createGoAnalyzer(GoAnalyzerSchema.parse({}));
  const graph = await analyzer.analyze({ repo: openRepository(root, { git: noGit }), files });
  console.log(
    JSON.stringify({
      ms: performance.now() - t0,
      rss: process.memoryUsage().rss,
      files: graph.files.length,
      edges: graph.edges.length,
      diagnostics: graph.diagnostics.length,
      bytes: JSON.stringify(graph).length,
    }),
  );
  process.exit(0);
}

const baseline = process.argv.includes("--baseline");
const root = path.resolve(baseline ? path.join(import.meta.dir, "..") : (arg("--repo") as string));
const listed = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
const files = listed.stdout
  .split("\0")
  .filter((f) =>
    baseline
      ? /^packages\/[a-z]+\/src\/.*\.ts$/.test(f) && !f.endsWith(".d.ts")
      : f.endsWith(".go"),
  )
  .sort();

const child = () => {
  const r = spawnSync(
    process.execPath,
    [
      import.meta.path,
      "--child",
      "--repo",
      root,
      "--files",
      JSON.stringify(files),
      ...(baseline ? ["--ts"] : []),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout) as {
    ms: number;
    rss: number;
    files: number;
    edges: number;
    diagnostics: number;
    bytes: number;
  };
};

const cold = Array.from({ length: 5 }, child);
const analyzer = baseline
  ? await createTypeScriptAnalyzer(TypeScriptAnalyzerSchema.parse({ extensions: [".ts"] }))
  : await createGoAnalyzer(GoAnalyzerSchema.parse({}));
const repo = openRepository(root, { git: noGit });
await analyzer.analyze({ repo, files });
const warm: number[] = [];
for (let i = 0; i < 10; i++) {
  const t0 = performance.now();
  await analyzer.analyze({ repo, files });
  warm.push(performance.now() - t0);
}

let check: object | undefined;
if (!baseline) {
  const dirs = [...new Set(files.map((f) => f.split("/")[0] as string))].filter(
    (d) => !d.endsWith(".go"),
  );
  const policy = {
    schema: "comforge-architecture-policy/v1",
    analyzers: { go: {} },
    domains: dirs.map((d) => ({
      id: d.replace(/[^a-z0-9]/gi, "-").toLowerCase(),
      root: d,
      description: d,
    })),
    rules: [{ id: "deps", type: "domain-dependencies", severity: "warning" }],
  };
  const loaded = parseArchitecturePolicy(JSON.stringify(policy), "comforge.architecture.json");
  const time = async (staged: { path: string; status: "M" }[]) => {
    const ms: number[] = [];
    let outcome = "";
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const r = await runArchitecture({
        repo: openRepository(root, { git: noGit, staged }),
        loaded,
        mode: "check",
      });
      ms.push(performance.now() - t0);
      outcome = r.outcome;
    }
    return { outcome, ...stats(ms) };
  };
  const sample = files.find((f) => dirs.some((d) => f.startsWith(`${d}/`))) as string;
  check = {
    domains: dirs.length,
    skipped: await time([{ path: "README.md", status: "M" }]),
    oneGoFile: { staged: sample, ...(await time([{ path: sample, status: "M" }])) },
  };
}

const first = cold[0] as ReturnType<typeof child>;
const result = {
  subject: baseline ? "typescript analyzer, packages/*/src of this repository" : arg("--name"),
  analyzer: baseline ? "typescript" : "go",
  environment: {
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model,
    cores: os.cpus().length,
    memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    runtime: `bun ${Bun.version}`,
  },
  input: { files: files.length },
  graph: {
    files: first.files,
    edges: first.edges,
    diagnostics: first.diagnostics,
    jsonBytes: first.bytes,
  },
  coldMs: stats(cold.map((c) => c.ms)),
  coldPeakRssMiB: Math.round(Math.max(...cold.map((c) => c.rss)) / 2 ** 20),
  warmMs: stats(warm),
  ...(check && { check }),
};
const out = arg("--out");
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
