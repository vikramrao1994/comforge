/**
 * What stays while the agents change (issue #239, revision R1), read from the recorded trial of three coding agents on
 * one task (evidence/agent-interop-001/trial.json). A record is what the trial says is there: an issue, a commit
 * with its result, a pull request. A turn is who was connected, which records it worked from and which it left.
 * Refused unless every record is in the words of the turn that left it, and every turn works from records that an
 * earlier one left: nothing passes from one agent to the next but through them.
 */
import { SWITCH_TRIAL } from "./connected";

export interface KnowledgeRecord {
  id: string;
  kind: string;
  /** How it is named where it is: an issue, a commit, a pull request. */
  ref: string;
  /** What it says, where it says one thing. */
  state?: string;
}
export interface Turn {
  id: string;
  who: string;
  /** The runner whose face it has; none for a stand-in. */
  runner: string | null;
  /** Whether a real agent worked, or a stand-in for a client. */
  live: boolean;
  did: string;
  reads: string[];
  leaves: string[];
  /** What went wrong in it, said wherever it is shown. */
  flaw?: string;
}
export interface Ledger {
  records: KnowledgeRecord[];
  turns: Turn[];
  prompt: string;
  source: string;
}
interface Step {
  role: string;
  by: string;
  context?: string;
  result: string;
  contamination?: string;
}
export class KnowledgeProblem extends Error {}

const RUNNERS: Record<string, string> = {
  "Claude Code": "claude-code",
  Codex: "codex",
  OpenCode: "opencode",
};

export function buildLedger(read: (rel: string) => string): Ledger {
  const no = (why: string): never => {
    throw new KnowledgeProblem(`${SWITCH_TRIAL}: ${why}`);
  };
  const trial = JSON.parse(read(SWITCH_TRIAL)) as { world: string; steps: Step[] };
  const [plan, first, second, third, review] = trial.steps;
  if (!plan || !first || !second || !third || !review || trial.steps.length !== 5)
    return no("expected five turns");
  if (!/synthetic GitHub/.test(trial.world)) no("its world is no longer the one the page names");
  const find = (s: Step, pattern: RegExp, what: string): string =>
    pattern.exec(s.result)?.[1] ?? no(`${s.by} left no ${what}`);
  const records: KnowledgeRecord[] = [
    {
      id: "specification",
      kind: "Specification",
      ref: `issue #${find(plan, /issue #(\d+)/, "specification")}`,
    },
    {
      id: "first-commit",
      kind: "Commit",
      ref: find(first, /commit ([0-9a-f]{7})/, "commit"),
      state: "PASS",
    },
    {
      id: "second-commit",
      kind: "Commit",
      ref: find(second, /commit ([0-9a-f]{7})/, "commit"),
      state: "PASS",
    },
    {
      id: "pull-request",
      kind: "Pull request",
      ref: `#${find(third, /opened PR #(\d+)/, "pull request")}`,
    },
  ];
  const [spec, , last, pr] = records as [
    KnowledgeRecord,
    KnowledgeRecord,
    KnowledgeRecord,
    KnowledgeRecord,
  ];
  for (const s of [first, second])
    if (!/verify PASS/.test(s.result)) no(`${s.by} did not end on a pass`);
  if (!third.result.includes(`verify PASS on ${last.ref}`))
    no("the last agent did not check the last commit");
  if (!third.result.includes(`issue ${spec.ref.slice(7)}`))
    no("the last agent did not read the specification");
  if (!review.result.includes(`PR ${pr.ref} head ${last.ref}`))
    no("the reviewer read another head");
  const prompt =
    second.context?.match(/^only '([^']+)'/)?.[1] ??
    no("the second agent was told more than one line");
  if (!/comforge context --initiative/.test(second.context ?? ""))
    no("the second agent did not read the record");
  const turn = (id: string, s: Step, did: string, reads: string[], leaves: string[]): Turn => {
    const name = Object.keys(RUNNERS).find((n) => s.by.startsWith(n));
    if (!name && !/^synthetic/.test(s.by)) no(`${s.by} is neither an agent nor a stand-in`);
    return {
      id,
      who: name ?? (id === "plan" ? "Planning step" : "Review client"),
      runner: name ? (RUNNERS[name] ?? null) : null,
      live: !!name,
      did,
      reads,
      leaves,
      ...(s.contamination
        ? { flaw: "It also read a stray local draft of the specification." }
        : {}),
    };
  };
  const turns = [
    turn("plan", plan, "Publishes the specification.", [], ["specification"]),
    turn(
      "start",
      first,
      "Starts from the specification, commits and verifies.",
      ["specification"],
      ["first-commit"],
    ),
    turn(
      "continue",
      second,
      `Told only “${prompt}”, it reads the record and goes on.`,
      ["specification", "first-commit"],
      ["second-commit"],
    ),
    turn(
      "publish",
      third,
      "Checks the work against the specification and opens the pull request.",
      ["specification", "second-commit"],
      ["pull-request"],
    ),
    turn(
      "review",
      review,
      "Reads the result and the head it belongs to. It writes nothing.",
      ["second-commit", "pull-request"],
      [],
    ),
  ];
  const there = new Set<string>();
  for (const t of turns) {
    for (const r of t.reads)
      if (!there.has(r)) no(`${t.who} works from ${r}, which nobody left yet`);
    for (const r of t.leaves) there.add(r);
  }
  if (there.size !== records.length) no("a record that no turn left");
  return { records, turns, prompt, source: SWITCH_TRIAL };
}
