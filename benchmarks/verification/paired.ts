/**
 * The same questions to several versions of this repository, in turn, on one computer (issue #232, R1):
 *
 *   bun benchmarks/verification/paired.ts graphs   --tree base=<dir> --tree r1=<dir> --engine r1=<path> --out graphs.csv
 *   bun benchmarks/verification/paired.ts memory   … --out memory.csv
 *   bun benchmarks/verification/paired.ts commands --tree base=<dir> --tree r1=<dir> --over <dir> --out commands.csv
 *   bun benchmarks/verification/paired.ts launches --tree base=<dir> --tree r1=<dir> --out launches.csv
 *
 * Every sample is a line; the versions take turns, so that what else the computer does falls on each. Times are
 * of a new process from its start to its end, without anything looking on. Memory is a pass of its own, because
 * the looks take time: the highest sum over the whole process tree at one moment (tree.ts), never a sum of peaks.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { makeCase, PROFILES, SIZES } from "./graphs.ts";
import { runTree } from "./tree.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tree: { type: "string", multiple: true },
    engine: { type: "string", multiple: true },
    over: { type: "string" },
    out: { type: "string" },
    samples: { type: "string" },
    nodes: { type: "string" },
  },
});
const pairs = (list: string[] = []) =>
  list.map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] as const);
const trees = pairs(values.tree);
const engines = new Map(pairs(values.engine));
const [what] = positionals;
const { out } = values;
if (!out || trees.length === 0) throw new Error("--tree and --out are required");
const N = Number(values.samples ?? 20);
const WARMUPS = 3;
const commits = new Map(
  trees.map(([name, dir]) => {
    const r = spawnSync("git", ["-C", dir, "rev-parse", "--short=12", "HEAD"], {
      encoding: "utf8",
    });
    return [name, r.stdout.trim()];
  }),
);
const row = (...cells: (string | number)[]) => appendFileSync(out, `${cells.join(",")}\n`);
const ONE = path.join(import.meta.dir, "one.ts");
/** Odd rounds go the other way round. */
const turns = <T>(list: readonly T[], i: number) => (i % 2 ? [...list].reverse() : list);

interface Way {
  readonly phase: string;
  readonly tree: string;
  readonly engine?: string;
}
const ways: Way[] = trees.flatMap(([phase, tree]) => {
  const engine = engines.get(phase);
  return [{ phase, tree }, ...(engine ? [{ phase, tree, engine }] : [])];
});
const commandOf = (w: Way, file: string, warm = 0) => [
  process.execPath,
  ONE,
  "--tree",
  w.tree,
  "--graph",
  file,
  ...(w.engine ? ["--engine", w.engine] : []),
  ...(warm ? ["--warm", String(warm)] : []),
];

async function graphs(memory: boolean) {
  writeFileSync(
    out as string,
    memory
      ? "phase,commit,engine,fixture,fixtureSha256,sample,treePeakMiB,hostPeakMiB,childPeakMiB,looks,orphans,outcome,findings\n"
      : "phase,commit,engine,fixture,fixtureSha256,cache,sample,elapsedMs,outcome,findings\n",
  );
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-paired-"));
  try {
    for (const { nodes, seed } of SIZES) {
      if (values.nodes && Number(values.nodes) !== nodes) continue;
      for (const profile of PROFILES) {
        const c = makeCase(nodes, seed, profile);
        const text = JSON.stringify(c);
        const file = path.join(dir, `${c.id}.json`);
        writeFileSync(file, text);
        const digest = createHash("sha256").update(text).digest("hex").slice(0, 16);
        const about = (w: Way) => [
          w.phase,
          commits.get(w.phase) as string,
          w.engine ? "oracle" : "typescript",
          c.id,
          digest,
        ];
        for (let i = memory ? 0 : -WARMUPS; i < (memory ? Math.min(N, 5) : N); i++)
          for (const w of turns(ways, i + WARMUPS)) {
            if (memory) {
              const r = await runTree(commandOf(w, file));
              const { outcome, findings } = JSON.parse(r.stdout);
              row(
                ...about(w),
                i,
                r.treeMiB.toFixed(1),
                r.hostMiB.toFixed(1),
                r.childMiB.toFixed(1),
                r.looks,
                r.orphans,
                outcome,
                findings,
              );
              continue;
            }
            const at = performance.now();
            const r = Bun.spawnSync(commandOf(w, file));
            const elapsed = performance.now() - at;
            const { outcome, findings } = JSON.parse(r.stdout.toString());
            if (i >= 0) row(...about(w), "cold", i, elapsed.toFixed(2), outcome, findings);
          }
        if (!memory)
          for (const w of ways) {
            const r = JSON.parse(Bun.spawnSync(commandOf(w, file, N)).stdout.toString());
            r.samples.forEach((ms: number, i: number) => {
              row(...about(w), "warm", i, ms.toFixed(2), r.outcome, r.findings);
            });
          }
        rmSync(file);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function commands() {
  const { over } = values;
  if (!over) throw new Error("--over names the checkout that the commands look at");
  writeFileSync(out as string, "phase,commit,command,sample,elapsedMs,peakRssMiB,exitCode\n");
  const asked = [
    ["architecture", "validate", "--json"],
    ["hygiene", "validate", "--json"],
    ["--version"],
    ["--help"],
  ];
  for (const args of asked)
    for (let i = -WARMUPS; i < N; i++)
      for (const [phase, tree] of turns(trees, i + WARMUPS)) {
        const at = performance.now();
        const r = Bun.spawnSync(
          [process.execPath, path.join(tree, "packages/cli/src/cli.ts"), ...args],
          { cwd: over },
        );
        const elapsed = performance.now() - at;
        const rss = ((r.resourceUsage?.maxRSS ?? 0) / 1048576).toFixed(1);
        if (i >= 0)
          row(
            phase,
            commits.get(phase) as string,
            args.join(" "),
            i,
            elapsed.toFixed(2),
            rss,
            r.exitCode,
          );
      }
}

/** From the call to a client's first word, and from a cancel to the end of a client that is told to end. */
async function launches() {
  writeFileSync(out as string, "phase,commit,event,sample,elapsedMs\n");
  const run = new Map<
    string,
    typeof import("../../packages/dispatch/src/supervisor.ts").runSupervised
  >();
  for (const [phase, tree] of trees)
    run.set(
      phase,
      (await import(path.join(path.resolve(tree), "packages/dispatch/src/supervisor.ts")))
        .runSupervised,
    );
  const base = {
    cwd: tmpdir(),
    env: { PATH: "/usr/bin:/bin" },
    maxOutputBytes: 4096,
    timeoutMs: 20_000,
  };
  for (let i = -WARMUPS; i < N; i++)
    for (const [phase] of turns(trees, i + WARMUPS)) {
      const go = run.get(phase) as NonNullable<ReturnType<typeof run.get>>;
      const at = performance.now();
      await go({ ...base, executable: "/bin/sh", args: ["-c", "exit 0"], onSpawn: () => {} });
      const whole = performance.now() - at;
      const stop = new AbortController();
      let cancelled = 0;
      await go({
        ...base,
        executable: "/bin/sleep",
        args: ["20"],
        signal: stop.signal,
        onSpawn: () => {
          setTimeout(() => {
            cancelled = performance.now();
            stop.abort();
          }, 60);
        },
      });
      const ended = performance.now() - cancelled;
      if (i < 0) continue;
      row(phase, commits.get(phase) as string, "launch-to-end", i, whole.toFixed(2));
      row(phase, commits.get(phase) as string, "cancel-to-end", i, ended.toFixed(2));
    }
}

if (what === "graphs") await graphs(false);
else if (what === "memory") await graphs(true);
else if (what === "commands") commands();
else if (what === "launches") await launches();
else throw new Error("graphs, memory, commands or launches");
