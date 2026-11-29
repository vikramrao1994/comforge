/**
 * Cost: none — arithmetic over committed result records
 *
 * Where an arm's extra tokens went, from what the records hold (provider usage, the client's
 * stream counts, the harness's tool and payload counts). No transcript exists for the compact
 * stages, so this attributes by mechanism, not by message.
 *
 * Cumulative processed tokens are Σ over model calls of (input + cache write + cache read) plus
 * output. With t calls and c mean context per call, an arm's input-side total is t·c, and the
 * difference to the baseline splits exactly into
 *
 *     t_x·c_x − t_a·c_a = (t_x − t_a)·c_a   [more calls]   +   t_x·(c_x − c_a)   [more context per call]
 *
 * The context per call itself has a fixed part (instructions, tool schemas) that the dry run
 * measures in characters, and a growing part (tool results the session accumulates).
 *
 *   bun benchmarks/experiments/e2e-001/overhead.ts --records DIR [--dry-run FILE] [--out FILE]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

interface Measures {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationTokens: number | null;
  cacheReadTokens: number | null;
  numTurns: number | null;
}
interface Rec {
  runId: string;
  task: string;
  arm: string;
  repetition: number;
  quality: { success: boolean };
  sessions: {
    label: string;
    outcome: {
      observedTurns: number;
      peakContextTokens: number | null;
      wallMs: number;
      stop: string;
    };
    measures: Measures;
    stream: {
      toolCallsByName: Record<string, number>;
      toolResultChars: number;
      toolsAdvertised: number | null;
    };
  }[];
  policyViolations: unknown[];
}

const TRACKER = new Set([
  "comforge_issue",
  "comforge_prs",
  "comforge_pr",
  "comforge_comments",
  "comforge_reviews",
]);
const LIFECYCLE = new Set([
  "comforge_start",
  "comforge_verify",
  "comforge_deliver",
  "comforge_status",
  "comforge_evidence",
  "comforge_recover",
  "comforge_context",
  "comforge_capabilities",
  "comforge_publish_comment",
]);
const toolClass = (name: string) => {
  const n = name.replace(/^mcp__comforge__/, "");
  if (n.startsWith("comforge_knowledge_")) return "mcp-knowledge";
  if (TRACKER.has(n)) return "mcp-tracker";
  if (LIFECYCLE.has(n)) return "mcp-lifecycle";
  if (n.toLowerCase() === "bash") return "bash";
  return "file-tools";
};

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** One run: complete totals when every session reported them, else a labelled lower bound. */
export function runProfile(r: Rec) {
  const complete = r.sessions.every((s) => s.measures.numTurns !== null);
  let input = 0;
  let output = 0;
  let calls = 0;
  for (const s of r.sessions) {
    const m = s.measures;
    if (m.numTurns !== null) {
      input += (m.inputTokens ?? 0) + (m.cacheCreationTokens ?? 0) + (m.cacheReadTokens ?? 0);
      output += m.outputTokens ?? 0;
      calls += m.numTurns;
    } else {
      // No result line: the one call that reached the observed peak is all that is known.
      input += s.outcome.peakContextTokens ?? 0;
      calls += s.outcome.peakContextTokens ? 1 : 0;
    }
  }
  const classes: Record<string, number> = {};
  for (const s of r.sessions)
    for (const [k, v] of Object.entries(s.stream.toolCallsByName))
      classes[toolClass(k)] = (classes[toolClass(k)] ?? 0) + v;
  const cacheRead = r.sessions.reduce((a, s) => a + (s.measures.cacheReadTokens ?? 0), 0);
  return {
    runId: r.runId,
    task: r.task,
    arm: r.arm,
    success: r.quality.success,
    basis: (complete ? "complete" : "lower-bound") as "complete" | "lower-bound",
    tokens: input + output,
    inputSide: input,
    output,
    modelCalls: calls,
    contextPerCall: calls ? Math.round(input / calls) : null,
    cacheReadShare:
      input + output ? Math.round((1000 * cacheRead) / (input + output)) / 1000 : null,
    peakContext: Math.max(...r.sessions.map((s) => s.outcome.peakContextTokens ?? 0)),
    toolCalls: classes,
    toolResultChars: r.sessions.reduce((a, s) => a + s.stream.toolResultChars, 0),
    toolsAdvertised: r.sessions[0]?.stream.toolsAdvertised ?? null,
    wallMs: r.sessions.reduce((a, s) => a + s.outcome.wallMs, 0),
  };
}

export type RunProfile = ReturnType<typeof runProfile>;

/** Per task: each arm's medians and the exact calls/context split of its difference to A. */
export function overheadReport(
  records: Rec[],
  dryRun?: {
    arms: {
      arm: string;
      task: string;
      instructionsChars: number;
      host?: { toolsListChars?: number | null };
    }[];
  },
) {
  const runs = records.map(runProfile);
  const tasks = [...new Set(runs.map((r) => r.task))].sort();
  const arms = [...new Set(runs.map((r) => r.arm))].sort();
  const cell = (task: string, arm: string) => runs.filter((r) => r.task === task && r.arm === arm);
  const cells = tasks.flatMap((task) =>
    arms.map((arm) => {
      const rs = cell(task, arm);
      const complete = rs.every((r) => r.basis === "complete");
      return {
        task,
        arm,
        runs: rs.length,
        basis: complete ? "complete" : "lower-bound",
        tokens: median(rs.map((r) => r.tokens)),
        modelCalls: median(rs.map((r) => r.modelCalls)),
        contextPerCall: median(rs.map((r) => r.contextPerCall ?? 0)),
        output: median(rs.map((r) => r.output)),
        toolResultChars: median(rs.map((r) => r.toolResultChars)),
      };
    }),
  );
  const baseline = arms.find((a) => a.startsWith("A-")) ?? null;
  const split = tasks.flatMap((task) =>
    arms
      .filter((a) => a !== baseline)
      .map((arm) => {
        const a = cells.find((c) => c.task === task && c.arm === baseline);
        const x = cells.find((c) => c.task === task && c.arm === arm);
        if (!a || !x || a.basis !== "complete" || x.basis !== "complete")
          return {
            task,
            arm,
            comparable: false as const,
            reason: "lower-bound totals (no result line in a session)",
          };
        const ta = a.modelCalls as number;
        const ca = a.contextPerCall as number;
        const tx = x.modelCalls as number;
        const cx = x.contextPerCall as number;
        return {
          task,
          arm,
          comparable: true as const,
          inputSideDelta: tx * cx - ta * ca,
          fromMoreCalls: (tx - ta) * ca,
          fromMoreContextPerCall: tx * (cx - ca),
          outputDelta: (x.output as number) - (a.output as number),
        };
      }),
  );
  const fixed = dryRun
    ? Object.fromEntries(
        [...new Set(dryRun.arms.map((a) => a.arm))].map((arm) => {
          const rows = dryRun.arms.filter((a) => a.arm === arm);
          return [
            arm,
            {
              instructionsChars: rows[0]?.instructionsChars ?? null,
              toolSchemaChars:
                rows.map((r) => r.host?.toolsListChars ?? null).find((v) => v !== null) ?? null,
            },
          ];
        }),
      )
    : null;
  return {
    schema: "comforge-benchmark-overhead/v1",
    method:
      "medians per task and arm over the records; split = exact identity t_x·c_x − t_a·c_a = (t_x − t_a)·c_a + t_x·(c_x − c_a) on medians; tokens are provider-reported, chars are measured payloads; no transcript was captured",
    fixedPerCallOverheadChars: fixed,
    cells,
    split,
    runs,
  };
}

if (import.meta.main) {
  const arg = (f: string) => {
    const i = process.argv.indexOf(f);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const dir = arg("--records");
  if (!dir) throw new Error("--records DIR is required");
  const records = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Rec);
  const dry = arg("--dry-run");
  const out = overheadReport(records, dry ? JSON.parse(readFileSync(dry, "utf8")) : undefined);
  const text = `${JSON.stringify(out, null, 2)}\n`;
  const file = arg("--out");
  if (file) writeFileSync(file, text);
  else process.stdout.write(text);
}
