/**
 * Cost: none — local processes on synthetic repositories; no model, no network
 *
 *   bun benchmarks/onboarding/measure.ts --base DIR --candidate DIR --out DIR [--samples 20]
 *
 * Times the setup commands (issue #241), base and candidate alternating, one process at a time, each run a
 * fresh Node process. The first run of an operation is recorded as `first` and is in no percentile. The
 * operating system's file cache is not emptied, so `first` is not a cold disk. Also records what each
 * command wrote and the size of an orientation (utf8 bytes / 4, an estimate: no tokenizer runs).
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { cpus, release, tmpdir, totalmem } from "node:os";
import path from "node:path";

const arg = (n: string, fallback?: string) => {
  const i = process.argv.indexOf(n);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`${n} is required`);
  return v;
};
const roots = { base: path.resolve(arg("--base")), candidate: path.resolve(arg("--candidate")) };
const out = path.resolve(arg("--out"));
const samples = Number(arg("--samples", "20"));
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-bench-")));
const env = {
  PATH: process.env.PATH ?? "",
  HOME: scratch,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const run = (cwd: string, command: string, args: string[]) =>
  spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 1 << 28 });
const git = (cwd: string, ...args: string[]) => {
  const r = run(cwd, "git", ["-c", "user.name=b", "-c", "user.email=b@example.invalid", ...args]);
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A TypeScript repository of `files` sources in twelve directories that import each other in one direction. */
function fixture(name: string, files: number): string {
  const dir = path.join(scratch, name);
  mkdirSync(dir);
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name,
      scripts: { test: "vitest run", lint: "biome check ." },
      devDependencies: { vitest: "5.0.0" },
    }),
  );
  writeFileSync(path.join(dir, "tsconfig.json"), "{}\n");
  writeFileSync(path.join(dir, "CLAUDE.md"), "# Notes\n");
  mkdirSync(path.join(dir, "docs", "decisions"), { recursive: true });
  for (let i = 0; i < 20; i++)
    writeFileSync(
      path.join(dir, "docs", "decisions", `${String(i).padStart(4, "0")}.md`),
      `# Decision ${i}\n\n## Context\n\nThe ledger of area ${i} is a file, not a database.\n\n## Decision\n\nKeep one file per record.\n`,
    );
  for (let i = 0; i < files; i++) {
    const domain = i % 12;
    const at = path.join(dir, "src", `d${domain}`, `p${Math.floor(i / 600)}`);
    mkdirSync(at, { recursive: true });
    writeFileSync(
      path.join(at, `f${i}.ts`),
      `${domain > 0 && i >= 12 ? `import { v${i - 1} } from "../../d${domain - 1}/p${Math.floor((i - 1) / 600)}/f${i - 1}.ts";\nvoid v${i - 1};\n` : ""}export const v${i} = ${i};\n`,
    );
  }
  git(dir, "init", "-q", "-b", "main");
  git(dir, "remote", "add", "origin", "https://github.com/acme/widgets.git");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  return dir;
}

interface Row {
  run_id: string;
  side: "base" | "candidate";
  fixture: string;
  operation: string;
  sample: number;
  duration_ms: number;
  exit: number | null;
  bytes: number;
  estimated_tokens: number | null;
  writes: number;
}
const rows: Row[] = [];
const cli = (side: "base" | "candidate", cwd: string, args: string[]) => {
  const started = performance.now();
  const r = run(cwd, "node", [path.join(roots[side], "packages/cli/src/cli.ts"), ...args]);
  return { ms: performance.now() - started, exit: r.status, text: r.stdout, err: r.stderr };
};
const TASK = "why did we choose a file ledger instead of a database";
/** A base that has the setup commands as well is paired in all of them (0.32.0 against an earlier 0.32.0). */
const both: ("base" | "candidate")[] = existsSync(
  path.join(roots.base, "packages/cli/src/onboardingPlan.ts"),
)
  ? ["base", "candidate"]
  : ["candidate"];
const OPERATIONS: {
  name: string;
  args: string[];
  sides: ("base" | "candidate")[];
  only?: string;
}[] = [
  {
    name: "doctor --offline",
    args: ["doctor", "--offline", "--json"],
    sides: ["base", "candidate"],
  },
  {
    name: "context --task",
    args: ["context", "--task", TASK, "--agent"],
    sides: ["base", "candidate"],
  },
  { name: "onboarding inspect", args: ["onboarding", "inspect", "--json"], sides: both },
  {
    name: "orient (index there)",
    args: ["orient", "--task", TASK, "--agent"],
    sides: both,
  },
];

const small = fixture("small", 40);
const large = fixture("large", 10_000);
for (const [name, dir] of [
  ["small", small],
  ["large", large],
] as const) {
  // Counted once and outside the timed runs: what the operations leave in the working tree.
  const before = git(dir, "status", "--porcelain", "--untracked-files=all");
  for (let i = 0; i <= samples; i++)
    for (const op of OPERATIONS)
      for (const side of i % 2 ? op.sides : [...op.sides].reverse()) {
        const r = cli(side, dir, op.args);
        rows.push({
          run_id: `${name}-${op.name}-${side}-${i}`.replaceAll(" ", "_"),
          side,
          fixture: name,
          operation: op.name,
          sample: i,
          duration_ms: Math.round(r.ms * 10) / 10,
          exit: r.exit,
          bytes: Buffer.byteLength(r.text),
          estimated_tokens: op.name.startsWith("orient")
            ? Math.ceil(Buffer.byteLength(r.text) / 4)
            : null,
          writes: 0,
        });
      }
  const after = git(dir, "status", "--porcelain", "--untracked-files=all").split("\n");
  const left = after.filter((l) => !before.split("\n").includes(l));
  for (const row of rows) if (row.fixture === name) row.writes = left.length;
}
// The plan reads every source for its architecture policy, so it is timed apart, with fewer samples.
for (const [name, dir, n] of [
  ["small", small, samples],
  ["large", large, 10],
] as const)
  for (let i = 0; i <= n * both.length + both.length - 1; i++) {
    const side = both[i % both.length] as "base" | "candidate";
    const sample = Math.floor(i / both.length);
    const r = cli(side, dir, ["onboarding", "plan", "--profile", "connected", "--json"]);
    rows.push({
      run_id: `${name}-plan-${side}-${sample}`,
      side,
      fixture: name,
      operation: "onboarding plan (connected)",
      sample,
      duration_ms: Math.round(r.ms * 10) / 10,
      exit: r.exit,
      bytes: Buffer.byteLength(r.text),
      estimated_tokens: null,
      writes: 0,
    });
  }

const at = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] as number;
const summary = [...new Set(rows.map((r) => `${r.fixture}|${r.operation}|${r.side}`))].map(
  (key) => {
    const [fixtureName, operation, side] = key.split("|");
    const mine = rows.filter((r) => `${r.fixture}|${r.operation}|${r.side}` === key);
    const timed = mine
      .filter((r) => r.sample > 0)
      .map((r) => r.duration_ms)
      .sort((a, b) => a - b);
    return {
      fixture: fixtureName,
      operation,
      side,
      samples: timed.length,
      first_ms: mine[0]?.duration_ms,
      p50_ms: at(timed, 0.5),
      p95_ms: at(timed, 0.95),
      max_ms: timed.at(-1),
      nonzero_exits: mine.filter((r) => r.exit !== 0).length,
      max_estimated_tokens: Math.max(...mine.map((r) => r.estimated_tokens ?? 0)) || null,
      writes: Math.max(...mine.map((r) => r.writes)),
    };
  },
);
const sha = (root: string) => run(root, "git", ["rev-parse", "HEAD"]).stdout.trim();
mkdirSync(out, { recursive: true });
writeFileSync(
  path.join(out, "timing.json"),
  `${JSON.stringify({ schema: "comforge-onboarding-benchmark/v1", base: arg("--base-commit", sha(roots.base)), candidate: sha(roots.candidate), machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), os: `${process.platform} ${release()}`, node: run(scratch, "node", ["--version"]).stdout.trim() }, note: "Fresh process per run; the file cache is not emptied. Tokens are utf8 bytes / 4. doctor and context exit non-zero here by design: the repository has no configuration yet.", summary }, null, 2)}\n`,
);
const columns = Object.keys(rows[0] as Row) as (keyof Row)[];
writeFileSync(
  path.join(out, "timing.csv"),
  `${[columns.join(","), ...rows.map((r) => columns.map((c) => r[c] ?? "").join(","))].join("\n")}\n`,
);
console.table(summary);
console.log(readFileSync(path.join(out, "timing.json"), "utf8").length, "bytes of summary");
rmSync(scratch, { recursive: true, force: true });
