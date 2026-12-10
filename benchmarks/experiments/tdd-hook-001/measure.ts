/**
 * Cost: none — a synthetic repository on this machine; no model, no network, no credential.
 *
 * `bun benchmarks/experiments/tdd-hook-001/measure.ts [--samples N] [--out FILE]`
 *
 * A smoke measurement of what the phase-aware TDD rule adds to one tool-call decision: the
 * Claude Code adapter's decision for four representative events (a read, a native edit, a shell
 * write, a test run), timed in-process for every combination of the hook's mode and the
 * initiative's TDD mode. It is not a benchmark suite: one machine, one small repository, wall
 * time of the decision only (the host's own process start-up for a hook is not included and
 * dominates in practice). Reported per cell: samples, median and p95 in milliseconds.
 *
 * Network: `fetch` is replaced by a function that throws for the whole run, so any network
 * call on the decision path would fail the measurement.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluateHookEvent } from "../../../packages/cli/src/hooks/clients.ts";
import { NO_IDENTITIES } from "../../../packages/cli/src/hooks/policy.ts";
import { createWorld } from "../../../packages/cli/test/harness.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const SAMPLES = Number(arg("--samples") ?? 300);
const out = arg("--out");

let networkCalls = 0;
globalThis.fetch = (() => {
  networkCalls++;
  throw new Error("network is not allowed on the decision path");
}) as unknown as typeof fetch;

const EVENTS = {
  read: { tool_name: "Bash", tool_input: { command: "cat src/sum.ts" } },
  edit: { tool_name: "Write", tool_input: { file_path: "src/sum.ts", content: "x" } },
  "shell-write": { tool_name: "Bash", tool_input: { command: "echo x > src/sum.ts" } },
  "test-run": { tool_name: "Bash", tool_input: { command: "bun test" } },
} as const;

const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;
const round = (n: number) => Math.round(n * 1000) / 1000;

async function world(tdd: "none" | "observe" | "enforce") {
  const runner = {
    kind: "bun",
    run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
  };
  const w = createWorld({
    config: {
      schema: "comforge-config/v1",
      repository: { owner: "acme", name: "widgets", baseBranch: "main", remote: "origin" },
      validation: { commands: [{ name: "check", run: ["sh", "check.sh"] }] },
      evidence: { reportDir: "docs/comforge" },
      specification: {
        required: true,
        digestScheme: "acme-spec/v1",
        markerNamespace: "acme-spec",
        publisherName: "Acme Specs",
        publishToolName: "acme_create_issue",
      },
      completion: {
        scheme: "acme-completion/v1",
        markerNamespace: "acme-lifecycle",
        runner: { id: "test-agent", label: "test agent" },
      },
      security: {
        credentials: { source: "env", variable: "ACME_TOKEN" },
        authorization: { mode: "operator" },
      },
      ...(tdd === "none"
        ? {}
        : { workflow: { tdd: { mode: tdd, testPaths: ["test/**"], runner } } }),
    },
  });
  const issue = w.specIssue("MEASURE-1");
  const started = await w.cli(["start", "MEASURE-1", "--issue", String(issue), "--no-provision"]);
  const checkout = started.json.checkout as string;
  if (tdd !== "none")
    await w.cli(["tdd", "begin", "MEASURE-1", "--criterion", "AC-1", "--expect", "adds"]);
  return { w, checkout };
}

const results: Record<string, unknown>[] = [];
for (const tdd of ["none", "observe", "enforce"] as const) {
  const { w, checkout } = await world(tdd);
  try {
    mkdirSync(path.join(checkout, "src"), { recursive: true });
    for (const hook of ["off", "observe", "enforce"] as const) {
      for (const [name, e] of Object.entries(EVENTS)) {
        const text = JSON.stringify({
          hook_event_name: "PreToolUse",
          cwd: checkout,
          session_id: "m",
          ...e,
        });
        const options = { mode: hook, failClosed: true, servers: NO_IDENTITIES };
        let denied = false;
        for (let i = 0; i < 20; i++) evaluateHookEvent("claude-code", text, options, checkout); // warm-up
        const times: number[] = [];
        for (let i = 0; i < SAMPLES; i++) {
          const t0 = performance.now();
          const r = evaluateHookEvent("claude-code", text, options, checkout);
          times.push(performance.now() - t0);
          denied = r.outcome?.effect === "deny";
        }
        times.sort((a, b) => a - b);
        results.push({
          tdd,
          hook,
          event: name,
          samples: SAMPLES,
          medianMs: round(quantile(times, 0.5)),
          p95Ms: round(quantile(times, 0.95)),
          denied,
        });
      }
    }
  } finally {
    w.dispose();
  }
}

const report = {
  schema: "comforge-tdd-hook-measurement/v1",
  runtime: `bun ${Bun.version}`,
  platform: `${process.platform}-${process.arch}`,
  samplesPerCell: SAMPLES,
  networkCalls,
  results,
};
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(`networkCalls ${networkCalls}; samples per cell ${SAMPLES}`);
console.log("tdd      hook     event        median ms  p95 ms  denied");
for (const r of results as {
  tdd: string;
  hook: string;
  event: string;
  medianMs: number;
  p95Ms: number;
  denied: boolean;
}[])
  console.log(
    `${r.tdd.padEnd(8)} ${r.hook.padEnd(8)} ${r.event.padEnd(12)} ${String(r.medianMs).padStart(9)} ${String(r.p95Ms).padStart(7)}  ${r.denied}`,
  );
