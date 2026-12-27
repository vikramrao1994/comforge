/**
 * The homepage's scenes (issue #227, R3): recorded steps of the demos as handoffs, who passed what to
 * whom and how it ended. A pure, validated projection of the workflow playground's scenarios
 * (lib/scenarios.ts), which CI re-records: a scene names a step and what is drawn for it, and
 * `buildScenes` refuses to build one that its evidence does not carry. So a stop needs a step that ended
 * with an error, a tick needs one that printed its result, an outcome that was not recorded stays
 * unknown, and a runner's name comes from the record. What no recorded step shows is a schematic and
 * says so. Nothing here runs anything: a scene is a replay.
 */

import type { Pose, Verb } from "../app/utils/verbs";
import type { ResolvedScenario, ResolvedStep } from "./scenarios";

/** Where a scene comes from. `schematic`: how a mechanism works, never that something happened. */
export type Origin = "recorded-cli" | "recorded-sdk" | "documented" | "schematic";
export type Outcome = "planned" | "unknown" | "transferred" | "blocked" | "returned" | "complete";
export type PartyKind = "agent" | "person" | "repository" | "checks" | "comforge";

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
  /** The recorded or documented step it draws. */
  step?: { scenario: string; id: string };
  /** A second step the scene also rests on: the check that sent the work back, or who made the change. */
  also?: { scenario: string; id: string };
  from: Party;
  to: Party;
  object: { label: string; icon: string };
  outcome: Outcome;
  verb: Verb;
  boundary?: { label: string; unknown?: boolean };
  text: string;
  /** What may be done next, and by whom. */
  next?: string;
}
export interface SceneEvidence {
  scenario: string;
  step: string;
  /** The transcript's page. */
  source: string;
  command: string[];
  line: string;
  exit: number | null;
}
export interface Scene extends Omit<SceneDef, "step" | "also"> {
  evidence: SceneEvidence | null;
}

const step = (scenario: string, id: string) => ({ scenario, id });
const agent = (who: string, runner: string): Party => ({ who, kind: "agent", runner });
const REPOSITORY: Party = { who: "Your repository", kind: "repository" };
const CHECKS: Party = { who: "Repository checks", kind: "checks" };
const YOU: Party = { who: "You", kind: "person" };
const COMFORGE: Party = { who: "Comforge", kind: "comforge" };
const SHEET = "i-lucide-file-text";

/** The hero: one piece of work, from a plan to a pull request, with the stop and the way back. */
export const HERO_SCENES: SceneDef[] = [
  {
    id: "plan",
    stage: "Plan",
    origin: "recorded-sdk",
    step: step("handoff", "plan"),
    from: agent("Planning client", "planner"),
    to: REPOSITORY,
    object: { label: "Specification", icon: SHEET },
    outcome: "transferred",
    verb: "take",
    text: "One client publishes the specification to the repository, over MCP.",
    next: "Publishing authorizes nothing.",
  },
  {
    id: "build",
    stage: "Build",
    origin: "recorded-sdk",
    step: step("handoff", "start"),
    from: REPOSITORY,
    to: agent("Coding agent", "coding-agent"),
    object: { label: "The same specification", icon: SHEET },
    outcome: "transferred",
    verb: "start",
    text: "Another client starts from it, only because the digest is the one published.",
    next: "It works in a checkout of its own.",
  },
  {
    id: "stop",
    stage: "Blocked",
    origin: "recorded-cli",
    step: step("blocked", "check"),
    // The check names no agent: who made the change is the step before it.
    also: step("blocked", "widen"),
    from: agent("Coding agent", "coding-agent"),
    to: { who: "Pull request", kind: "repository" },
    object: { label: "A weakened guard", icon: SHEET },
    outcome: "blocked",
    verb: "stop",
    boundary: { label: "3 blocking" },
    text: "The check reads the policy from the base branch, not from the change.",
    next: "Nothing is published until a check of this exact head passes.",
  },
  {
    id: "return",
    stage: "Revise",
    origin: "recorded-cli",
    step: step("blocked", "fix"),
    also: step("blocked", "check"),
    from: { ...CHECKS, pose: "stopped" },
    to: agent("Coding agent", "coding-agent"),
    object: { label: "3 findings", icon: SHEET },
    outcome: "returned",
    verb: "return",
    text: "The agent puts the guard back and keeps only the work it was asked for.",
    next: "The same check runs again on the new head.",
  },
  {
    id: "verify",
    stage: "Verify",
    origin: "recorded-cli",
    step: step("delivery", "verify"),
    from: CHECKS,
    to: COMFORGE,
    object: { label: "PASS, one commit", icon: "i-lucide-check-check" },
    outcome: "complete",
    verb: "result",
    text: "The repository's own checks pass on that exact commit.",
    next: "Only that commit can be delivered.",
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
    text: "The commit becomes a pull request, and waits for you.",
    next: "You review and merge. Comforge never merges.",
  },
];

/** The capability blocks: one gesture each, beside what it is about. */
export const CAPABILITY_SCENES: SceneDef[] = [
  {
    id: "context",
    origin: "recorded-sdk",
    step: step("handoff", "review"),
    from: agent("Review client", "reviewer"),
    to: REPOSITORY,
    object: { label: "Review of #101", icon: SHEET },
    outcome: "transferred",
    verb: "take",
    text: "A third client reads the evidence and leaves its review in the repository.",
  },
  {
    id: "governed",
    origin: "recorded-sdk",
    step: step("handoff", "refused"),
    from: agent("Read-only client", "reader"),
    to: REPOSITORY,
    object: { label: "A write", icon: SHEET },
    outcome: "blocked",
    verb: "stop",
    boundary: { label: "Not granted" },
    text: "A client that was granted reading cannot write, whatever it was told.",
  },
  {
    id: "intelligence",
    origin: "schematic",
    from: REPOSITORY,
    to: { who: "Fixed checks", kind: "checks" },
    object: { label: "Rules and imports", icon: "i-lucide-scale" },
    outcome: "planned",
    verb: "relate",
    text: "Architecture, hygiene, security and health are read by fixed checks. No model is asked.",
  },
  {
    id: "delivery",
    origin: "recorded-sdk",
    step: step("handoff", "verify"),
    also: step("handoff", "start"),
    from: agent("Coding agent", "coding-agent"),
    to: CHECKS,
    object: { label: "One commit", icon: SHEET },
    outcome: "transferred",
    verb: "check",
    text: "Checks are bound to one commit, and only that commit is delivered.",
  },
  {
    id: "recovery",
    origin: "recorded-cli",
    step: step("recovery", "drop"),
    from: agent("Agent A", "agent-a"),
    to: { who: "Pull request", kind: "repository" },
    object: { label: "A delivery", icon: "i-lucide-git-pull-request" },
    outcome: "unknown",
    verb: "hold",
    boundary: { label: "Incomplete", unknown: true },
    text: "The connection drops mid-write. The outcome stays unknown until the record settles it, and nothing is sent twice.",
  },
  {
    id: "interoperability",
    origin: "recorded-cli",
    step: step("parallel", "start"),
    from: REPOSITORY,
    to: agent("Agent A", "agent-a"),
    object: { label: "Its own checkout", icon: "i-lucide-folder-git-2" },
    outcome: "transferred",
    verb: "start",
    text: "Each agent gets a branch and a checkout of its own, whichever client it runs in.",
  },
];

/** What the evidence of a scene must be, or it is not built. */
function problemsOf(d: SceneDef, s: ResolvedStep | null, also: ResolvedStep | null): string[] {
  const out: string[] = [];
  const e = s?.evidence;
  const recorded = d.origin === "recorded-cli" || d.origin === "recorded-sdk";
  if (d.origin === "schematic") {
    if (d.step) out.push("a schematic names no step");
    if (!["planned", "unknown"].includes(d.outcome)) out.push("a schematic shows no outcome");
    if (d.from.runner || d.to.runner) out.push("a schematic names no runner");
    return out;
  }
  if (!s || !e) return ["its step is not in the scenarios"];
  if (recorded !== (e.kind === "recorded")) out.push("its origin is not its step's");
  const exit = e.kind === "recorded" ? e.exit : null;
  const line = e.kind === "recorded" ? e.line.trim() : "";
  if (recorded) {
    if (d.outcome === "blocked" && !(typeof exit === "number" && exit !== 0))
      out.push("a stop whose command did not fail");
    if (["transferred", "complete", "returned"].includes(d.outcome) && exit !== 0)
      out.push("something passed on by a command that failed");
    if (["transferred", "complete"].includes(d.outcome) && !line)
      out.push("something passed on by a command that said nothing");
    if (d.outcome === "unknown" && exit === 0) out.push("an unknown outcome that was recorded");
  }
  if (d.outcome === "returned" && !(also?.evidence.kind === "recorded" && also.evidence.exit !== 0))
    out.push("a return with no failed step before it");
  if ((d.outcome === "blocked") !== (d.verb === "stop"))
    out.push("a stop is drawn as a stop, and only a stop");
  if (d.outcome === "blocked" && !d.boundary) out.push("a stop with no boundary");
  if (d.boundary && !["blocked", "unknown"].includes(d.outcome))
    out.push("a boundary on something that passed");
  if (d.verb === "result" && d.outcome !== "complete") out.push("a tick without a result");
  if (d.outcome === "unknown" && d.verb !== "hold") out.push("an unknown outcome that moves");
  for (const p of [d.from, d.to])
    if (p.runner && p.runner !== s.runner && p.runner !== also?.runner)
      out.push(`the runner "${p.runner}" is not the step's`);
  return out;
}

export function buildScenes(
  defs: readonly SceneDef[],
  scenarios: readonly ResolvedScenario[],
): Scene[] {
  const find = (at: SceneDef["step"]) =>
    at
      ? (scenarios.find((s) => s.id === at.scenario)?.steps.find((x) => x.id === at.id) ?? null)
      : null;
  return defs.map(({ step: at, also: second, ...d }) => {
    const s = find(at);
    const problems = problemsOf({ ...d, step: at, also: second }, s, find(second));
    if (problems.length) throw new Error(`scene "${d.id}": ${problems.join("; ")}`);
    const e = s?.evidence;
    return {
      ...d,
      evidence:
        at && s
          ? e?.kind === "recorded"
            ? {
                scenario: at.scenario,
                step: at.id,
                source: e.transcript,
                command: e.command,
                line: e.line.trim().slice(0, 160),
                exit: e.exit,
              }
            : {
                scenario: at.scenario,
                step: at.id,
                source: `/workflows`,
                command: [],
                line: e?.kind === "documented" ? e.note : "",
                exit: null,
              }
          : null,
    };
  });
}

export const ORIGINS: Record<Origin, string> = {
  "recorded-cli": "Recorded CLI run",
  "recorded-sdk": "Recorded MCP run, a test client",
  documented: "Documented behaviour, synthetic data",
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
