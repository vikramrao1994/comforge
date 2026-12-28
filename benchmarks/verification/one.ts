/**
 * One evaluation of a generated graph with the code of any checkout, in this process:
 *
 *   bun benchmarks/verification/one.ts --tree <checkout> --graph <file> [--engine <path>]
 *
 * Without an engine the existing TypeScript engine is asked, with one the oracle: reading the graph, the
 * projection, the engine's process and its answer. Prints the outcome as JSON.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    tree: { type: "string" },
    graph: { type: "string" },
    engine: { type: "string" },
    warm: { type: "string" },
  },
});
const { tree, graph: file, engine } = values;
if (!tree || !file) throw new Error("--tree and --graph are required");
// biome-ignore lint/suspicious/noExplicitAny: the code of another checkout has no types here
const from = (what: string): Promise<any> => import(path.join(path.resolve(tree), what));
const c = JSON.parse(readFileSync(file, "utf8"));

async function typescript() {
  const { runArchitecture } = await from("packages/validation/src/index.ts");
  const files: string[] = c.graph.files.map((f: { path: string }) => f.path);
  const known = new Set(files);
  const none = () => undefined;
  const repo = {
    root: "/",
    realRoot: "/",
    walk: (prefixes: string[]) =>
      files.filter((f) => prefixes.some((p) => p === "" || f === p || f.startsWith(`${p}/`))),
    exists: (p: string) => known.has(p),
    isDirectory: (p: string) => !known.has(p),
    list: () => [],
    readText: none,
    readBytes: none,
    size: (p: string) => (known.has(p) ? 1 : undefined),
    sha256: (p: string) => (known.has(p) ? "0".repeat(64) : undefined),
    tracked: () => files,
    staged: () => [],
    deleted: () => [],
    gitAvailable: () => true,
    isShallow: () => false,
    resolveCommit: none,
    ancestorsOf: none,
    objectInfo: none,
    blobDigests: none,
  };
  const ask = async () => {
    const r = await runArchitecture({ repo, loaded: c.policy, mode: "validate", graph: c.graph });
    return { outcome: r.outcome, findings: r.summary.errors };
  };
  return { ask, close: () => {} };
}

async function oracle(program: string) {
  const v = await from("packages/verification/src/index.ts");
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-measure-"));
  const settingsFile = path.join(dir, "verification.json");
  const sha256 = createHash("sha256").update(readFileSync(program)).digest("hex");
  const settings = { schema: v.SETTINGS_SCHEMA, path: path.resolve(program), sha256 };
  writeFileSync(settingsFile, JSON.stringify(settings), { mode: 0o600 });
  const it = v.createEngine({ checkout: null, settingsFile });
  const [question] = v.QUESTIONS.graph;
  const ask = async () => {
    const p = v.projectGraph(c.graph, c.policy.policy);
    if (!p.ok) return { outcome: "unsupported", findings: -1 };
    const r = await it.verify(
      {
        schema: v.INPUT_SCHEMA,
        repository: "comforge/benchmark",
        head: "0".repeat(40),
        model: question.model,
        bounds: question.bounds,
        weaken: 0,
        graph: p.input,
      },
      v.LimitsSchema.parse({}),
    );
    return { outcome: r.outcome, findings: r.imports.length + r.circles.length };
  };
  return { ask, close: () => rmSync(dir, { recursive: true, force: true }) };
}

const it = engine ? await oracle(engine) : await typescript();
try {
  const samples = Number(values.warm ?? 0);
  if (samples === 0) process.stdout.write(JSON.stringify(await it.ask()));
  else {
    const out: number[] = [];
    let last: unknown;
    for (let i = -3; i < samples; i++) {
      const at = performance.now();
      last = await it.ask();
      if (i >= 0) out.push(performance.now() - at);
    }
    process.stdout.write(JSON.stringify({ ...(last as object), samples: out }));
  }
} finally {
  it.close();
}
