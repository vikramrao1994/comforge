/**
 * The homepage's scenes (issue #227, R3): recorded steps of the demos as handoffs, who passed what to
 * whom and how it ended. A pure projection of the workflow playground's scenarios (lib/scenarios.ts),
 * which CI re-records: a scene names its steps and what is drawn for them, and `buildScenes` refuses it
 * where the record does not carry what can be checked: the kind of run, that a stop is a refusal and a
 * tick a pass, every number on the drawing, the runners and the names they may have, and that its
 * steps are of one run, in order. What no step shows is a schematic and says so. The sentences are
 * written by hand and reviewed against the transcripts: no build can prove a sentence. Nothing here
 * runs anything: a scene is a replay.
 */

import type { Pose, Verb } from "../app/utils/verbs";
import type { ResolvedScenario, ResolvedStep } from "./scenarios";

/** Where a scene comes from: a command, a call of an MCP test client, or neither. `schematic`: how a mechanism works, never that something happened. */
export type Origin = "recorded-cli" | "recorded-sdk" | "schematic";
export type Outcome = "planned" | "unknown" | "transferred" | "blocked" | "returned" | "complete";
export type PartyKind = "agent" | "person" | "repository" | "request" | "checks" | "comforge";

export interface Party {
  who: string;
  kind: PartyKind;
  /** The runner or principal as the record names it; only then a face. */
  runner?: string | null;
  pose?: Pose;
}
export interface SceneDef {
  id: string;
  /** The stage in one word, for its button; none for a scene outside the hero. */
  stage?: string;
  origin: Origin;
  /** The recorded step it draws. */
  step?: { scenario: string; id: string };
  /** Earlier steps of the same run the scene also rests on: the check that found it, who made the change. */
  also?: string[];
  /** The one of those whose record is shown, where it is the one that is drawn. */
  shown?: string;
  from: Party;
  to: Party;
  object: { label: string; icon: string };
  outcome: Outcome;
  verb: Verb;
  /** The outcome in this step's own words, where the general one says too much. */
  word?: string;
  boundary?: { label: string; unknown?: boolean };
  text: string;
  /** What may be done next, and by whom. */
  next?: string;
  /** The part of the recorded line to quote, where the line is data: it must be in the record. */
  quote?: { pattern: string; as: string };
}
export interface SceneEvidence {
  scenario: string;
  step: string;
  /** The transcript's page, and the run's name. */
  source: string;
  run: string;
  command: string[];
  line: string;
  exit: number | null;
}
export interface Scene extends Omit<SceneDef, "step" | "also" | "shown" | "quote"> {
  evidence: SceneEvidence | null;
}

const step = (scenario: string, id: string) => ({ scenario, id });
/** The runners and principals of the demos, by the only name the page may give each. */
export const RUNNERS: Record<string, string> = {
  planner: "Planning client",
  "coding-agent": "Coding agent",
  reviewer: "Review client",
  reader: "Read-only client",
  "agent-a": "Agent A",
  "agent-b": "Agent B",
};
const agent = (runner: string): Party => ({ who: RUNNERS[runner] ?? "", kind: "agent", runner });
const REPOSITORY: Party = { who: "Your repository", kind: "repository" };
const CHECKS: Party = { who: "Repository checks", kind: "checks" };
const YOU: Party = { who: "You", kind: "person" };
const COMFORGE: Party = { who: "Comforge", kind: "comforge" };
const SHEET = "i-lucide-file-text";

/** The hero: from a plan to a pull request, with a stop and a way back. Six steps of three runs, and said so. */
export const HERO_SCENES: SceneDef[] = [
  {
    id: "plan",
    stage: "Plan",
    origin: "recorded-sdk",
    step: step("handoff", "plan"),
    from: agent("planner"),
    to: REPOSITORY,
    object: { label: "Specification", icon: SHEET },
    outcome: "transferred",
    verb: "take",
    text: "A planning client publishes the specification as an issue of your repository, over MCP.",
    next: "Publishing it is not permission to build.",
  },
  {
    id: "build",
    stage: "Build",
    origin: "recorded-cli",
    step: step("handoff", "start"),
    from: REPOSITORY,
    to: agent("coding-agent"),
    object: { label: "Specification", icon: SHEET },
    outcome: "transferred",
    verb: "start",
    text: "A coding agent builds from that same specification, and only if nobody changed it since.",
    quote: { pattern: '"digest":"([0-9a-f]{12})', as: "the digest that was published: $1…" },
    next: "It works in a checkout of its own.",
  },
  {
    id: "stop",
    stage: "Blocked",
    origin: "recorded-cli",
    // The publication that was refused; the check before it found the three, in a change of the agent's.
    step: step("blocked", "refuse"),
    also: ["widen", "check"],
    from: agent("coding-agent"),
    to: { who: "Pull request", kind: "request" },
    object: { label: "Weakened guard", icon: SHEET },
    outcome: "blocked",
    verb: "stop",
    boundary: { label: "3 blocking" },
    text: "The policy on the base branch finds what the agent's change weakened, and publishing is refused.",
    next: "Comforge publishes nothing until its checks pass on this exact head.",
  },
  {
    id: "return",
    stage: "Revise",
    origin: "recorded-cli",
    // Drawn and quoted: the check that failed. The step after it shows that the agent acted on it.
    step: step("blocked", "fix"),
    also: ["check"],
    shown: "check",
    from: { ...CHECKS, pose: "stopped" },
    to: agent("coding-agent"),
    object: { label: "3 findings", icon: SHEET },
    outcome: "returned",
    verb: "return",
    text: "What the failed check found goes back to the agent, which restores the guard.",
    next: "The next run of that check passes, in the same transcript.",
  },
  {
    id: "verify",
    stage: "Verify",
    origin: "recorded-cli",
    // The commit is the agent's, made in the step before; the checks are the repository's.
    step: step("delivery", "verify"),
    also: ["work"],
    from: agent("coding-agent"),
    to: CHECKS,
    object: { label: "One commit", icon: "i-lucide-git-commit-horizontal" },
    outcome: "complete",
    verb: "result",
    text: "The agent's commit goes through the repository's own checks, and that exact commit passes.",
    next: "Comforge delivers only a commit that passed.",
  },
  {
    id: "deliver",
    stage: "Deliver",
    origin: "recorded-cli",
    step: step("delivery", "deliver"),
    from: COMFORGE,
    to: YOU,
    object: { label: "Pull request #101", icon: "i-lucide-git-pull-request" },
    outcome: "transferred",
    verb: "deliver",
    word: "Waits for you",
    text: "Comforge opens a pull request for that commit.",
    next: "You review and merge. Comforge never merges.",
  },
];

/** The capability blocks: one gesture each, beside what it is about. */
export const CAPABILITY_SCENES: SceneDef[] = [
  {
    id: "context",
    origin: "recorded-sdk",
    step: step("handoff", "review"),
    from: agent("reviewer"),
    to: REPOSITORY,
    object: { label: "Advisory review", icon: SHEET },
    outcome: "transferred",
    verb: "take",
    text: "A third client reads the evidence and leaves an advisory review, bound to that commit.",
  },
  {
    id: "governed",
    origin: "recorded-sdk",
    step: step("handoff", "refused"),
    from: agent("reader"),
    to: REPOSITORY,
    object: { label: "A write", icon: SHEET },
    outcome: "blocked",
    verb: "stop",
    boundary: { label: "Not granted" },
    text: "This client was granted reading only. It holds no tool to write with, so its write is refused.",
  },
  {
    id: "intelligence",
    origin: "schematic",
    from: REPOSITORY,
    to: { who: "Fixed checks", kind: "checks" },
    object: { label: "Your policies", icon: "i-lucide-scale" },
    outcome: "planned",
    verb: "relate",
    text: "Architecture, hygiene and security policies are read by fixed checks. These checks ask no model.",
  },
  {
    id: "delivery",
    origin: "recorded-cli",
    step: step("handoff", "verify"),
    also: ["start"],
    from: agent("coding-agent"),
    to: CHECKS,
    object: { label: "One commit", icon: SHEET },
    outcome: "transferred",
    verb: "check",
    text: "Checks are bound to one commit, and Comforge delivers only a commit that passed.",
  },
  {
    id: "recovery",
    origin: "recorded-cli",
    step: step("recovery", "drop"),
    from: agent("agent-a"),
    to: { who: "The record on GitHub", kind: "repository" },
    object: { label: "Completion record", icon: SHEET },
    outcome: "unknown",
    verb: "hold",
    boundary: { label: "Incomplete", unknown: true },
    text: "The connection drops mid-write. Comforge does not resend on its own: you reconcile the record, or give it up.",
  },
  {
    id: "interoperability",
    origin: "recorded-cli",
    step: step("handoff", "deliver"),
    also: ["plan"],
    from: agent("coding-agent"),
    to: REPOSITORY,
    object: { label: "Pull request #101", icon: "i-lucide-git-pull-request" },
    outcome: "transferred",
    verb: "take",
    text: "Planned over MCP, delivered from the CLI: two ways in, one repository.",
  },
];

/** What the evidence of a scene must be, or it is not built. */
function problemsOf(d: SceneDef, s: ResolvedStep | null, also: (ResolvedStep | null)[]): string[] {
  const out: string[] = [];
  if (d.origin === "schematic") {
    if (d.step || d.also?.length) out.push("a schematic names no step");
    if (d.outcome !== "planned") out.push("a schematic shows no outcome");
    if (d.from.runner || d.to.runner) out.push("a schematic names no runner");
    if (!["hold", "relate"].includes(d.verb) || d.boundary)
      out.push("a schematic shows nothing that happened");
    return out;
  }
  const e = s?.evidence;
  if (!s || !e) return ["its step is not in the scenarios"];
  if (e.kind !== "recorded") return ["its step was documented, not recorded"];
  if (d.shown && !d.also?.includes(d.shown)) out.push("it shows a step that it does not rest on");
  if (also.some((x) => !x)) out.push("it also rests on a step that is not earlier in the same run");
  const before = also.filter((x): x is ResolvedStep => !!x);
  // A call of the test client is an MCP run; anything else is a command.
  const sdk = /^mcp-client\b/.test(e.command[0] ?? "");
  if (sdk !== (d.origin === "recorded-sdk"))
    out.push(`its step was a ${sdk ? "call over MCP" : "command"}`);
  const line = e.line.trim();
  const failed = e.exit !== 0;
  if (d.outcome === "blocked" && !(failed && /\b(fail|failed|refused|denied)\b/i.test(line)))
    out.push("a stop that its record does not call a refusal or a failure");
  if (["transferred", "complete", "returned"].includes(d.outcome) && (failed || !line))
    out.push("something passed on by a command that failed or said nothing");
  if (d.outcome === "unknown" && !(failed && /incomplete|indeterminate|uncertain/i.test(line)))
    out.push("an unknown outcome that the record does not leave open");
  if (d.outcome === "complete" && !/\bpass\b/i.test(line))
    out.push("a result that its record does not call a pass");
  if (d.outcome === "planned") out.push("a recorded step shown as planned");
  const told = [e, ...before.map((x) => x.evidence)].flatMap((x) =>
    x.kind === "recorded" ? [x.line, ...x.command] : [],
  );
  const broke = before.some((x) => x.evidence.kind === "recorded" && x.evidence.exit !== 0);
  if (d.outcome === "returned" && !broke) out.push("a return with no failed step before it");
  if ((d.outcome === "blocked") !== (d.verb === "stop"))
    out.push("a stop is drawn as a stop, and only a stop");
  if ((d.outcome === "returned") !== (d.verb === "return"))
    out.push("a return is drawn as a return, and only a return");
  if ((d.outcome === "complete") !== (d.verb === "result")) out.push("a tick without a result");
  if ((d.outcome === "unknown") !== (d.verb === "hold")) out.push("an unknown outcome that moves");
  if (d.outcome === "blocked" && !d.boundary) out.push("a stop with no boundary");
  if (d.boundary && !["blocked", "unknown"].includes(d.outcome))
    out.push("a boundary on something that passed");
  // Every number that is drawn is one that a step printed.
  for (const n of `${d.object.label} ${d.boundary?.label ?? ""}`.match(/\d+/g) ?? [])
    if (!told.some((x) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(x)))
      out.push(`the number ${n} is not in its record`);
  if (d.quote && !new RegExp(d.quote.pattern).test(line))
    out.push("a quote that is not in its record");
  for (const p of [d.from, d.to]) {
    if (p.runner && p.runner !== s.runner && !before.some((x) => x.runner === p.runner))
      out.push(`the runner "${p.runner}" is not the step's`);
    if (p.kind === "agent" && p.who !== RUNNERS[p.runner ?? ""])
      out.push(`"${p.who}" is not a name of its runner`);
  }
  return out;
}

export function buildScenes(
  defs: readonly SceneDef[],
  scenarios: readonly ResolvedScenario[],
): Scene[] {
  /** The line as shown: a quoted part of it, else its first 160 characters. */
  const shown = (line: string, q: SceneDef["quote"]) => {
    const m = q ? new RegExp(q.pattern).exec(line) : null;
    return m && q ? q.as.replace("$1", m[1] ?? "") : line.slice(0, 160);
  };
  return defs.map((def) => {
    const { step: at, also = [], shown: cited, quote, ...d } = def;
    const steps = scenarios.find((s) => s.id === at?.scenario)?.steps ?? [];
    const i = steps.findIndex((x) => x.id === at?.id);
    const s = i < 0 ? null : (steps[i] as ResolvedStep);
    // A step the scene also rests on is an earlier one of the same run.
    const problems = problemsOf(
      def,
      s,
      also.map((id) => steps.slice(0, Math.max(i, 0)).find((x) => x.id === id) ?? null),
    );
    if (problems.length) throw new Error(`scene "${d.id}": ${problems.join("; ")}`);
    const e = (cited ? steps.find((x) => x.id === cited) : s)?.evidence;
    return {
      ...d,
      evidence:
        at && e?.kind === "recorded"
          ? {
              scenario: at.scenario,
              step: cited ?? at.id,
              source: e.transcript,
              run: e.transcript.split("/").at(-1) ?? "",
              command: e.command,
              line: shown(e.line.trim(), quote),
              exit: e.exit,
            }
          : null,
    };
  });
}

export const ORIGINS: Record<Origin, string> = {
  "recorded-cli": "Recorded CLI run",
  "recorded-sdk": "Recorded MCP run, a test client",
  schematic: "Schematic, not a run",
};
/** What an id the page does not know draws: nothing that happened. */
export const UNKNOWN_SCENE: Scene = {
  id: "unknown",
  origin: "schematic",
  from: { who: "Not recorded", kind: "comforge" },
  to: { who: "Not recorded", kind: "comforge" },
  object: { label: "Unknown", icon: SHEET },
  outcome: "unknown",
  verb: "hold",
  text: "No record of this step is available.",
  evidence: null,
};
