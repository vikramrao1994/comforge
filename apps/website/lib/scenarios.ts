/**
 * The workflow playground's scenarios (#203): one model, closed ids, deterministic steps. Each step
 * is a stage of real work with who acts, the state their face shows, one sentence, and its
 * evidence. Recorded evidence is a whole step of a demo transcript (`docs/demos/*.md`, re-recorded
 * by CI), named by its position and a phrase it must contain: `buildScenarios` resolves it at build
 * time, and a transcript that no longer says it fails the build. Documented evidence is released
 * behaviour in the docs, shown over synthetic data and labelled so. Nothing here runs anything: the
 * playground replays these records, it never executes a command, an agent or a write.
 *
 * Pure apart from `read`, so the unit tests cover it directly.
 */
import { displayCommand, parseTranscript, type Step } from "./session";

export const SCENARIO_IDS = [
  "delivery",
  "assurance",
  "blocked",
  "recovery",
  "follow-up",
  "parallel",
  "handoff",
] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

/** Who acts at a step. A role is not a runner: the runner is the identity that was recorded. */
export type Role = "you" | "plan" | "build" | "review" | "comforge";
export type Tone = "neutral" | "info" | "warn" | "error" | "ok";

export type Evidence =
  /** A whole step of a recorded demo: `demo` is the transcript's name, `step` its 0-based position. */
  | { kind: "recorded"; demo: string; step: number; expect: string }
  /** Released, documented behaviour, illustrated with synthetic data (never a recording). */
  | { kind: "documented"; note: string };

export interface StepDef {
  /** Unique in its scenario; part of a shareable link. */
  id: string;
  /** The stage in one or two words. */
  stage: string;
  role: Role;
  /** The runner or principal as the record names it; null for a person or Comforge itself. */
  runner: string | null;
  /** The state the actor's face shows (utils/agentIdentity.ts `expressionOf`). */
  state: string;
  tone: Tone;
  text: string;
  evidence: Evidence;
}

export interface ScenarioDef {
  id: ScenarioId;
  title: string;
  /** One sentence: what this scenario shows. */
  summary: string;
  /** Where to read more: the demo or the guide. */
  more: { label: string; to: string };
  steps: StepDef[];
}

const rec = (demo: string, step: number, expect: string): Evidence => ({
  kind: "recorded",
  demo,
  step,
  expect,
});

export const SCENARIOS: ScenarioDef[] = [
  {
    id: "delivery",
    title: "Feature delivery",
    summary: "From a published specification to a pull request a person merges.",
    more: { label: "The recorded run", to: "/docs/demos/first-workflow" },
    steps: [
      {
        id: "specify",
        stage: "Specify",
        role: "plan",
        runner: null,
        state: "completed",
        tone: "neutral",
        text: "The work is published as an issue. Publishing authorizes nothing.",
        evidence: rec("first-workflow", 0, "digest:"),
      },
      {
        id: "start",
        stage: "Start",
        role: "build",
        runner: "coding-agent",
        state: "preparing",
        tone: "info",
        text: "The agent gets a checkout of its own for this one ticket.",
        evidence: rec("first-workflow", 1, "branch:"),
      },
      {
        id: "work",
        stage: "Work",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "info",
        text: "It works and commits there, with the ticket in the commit.",
        evidence: rec("first-workflow", 2, "Ticket"),
      },
      {
        id: "verify",
        stage: "Verify",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "The repository's own checks run on that exact commit.",
        evidence: rec("first-workflow", 3, "status: PASS"),
      },
      {
        id: "deliver",
        stage: "Deliver",
        role: "comforge",
        runner: null,
        state: "delivering",
        tone: "ok",
        text: "That commit becomes a pull request, with its completion record.",
        evidence: rec("first-workflow", 4, "pullRequest:"),
      },
      {
        id: "merge",
        stage: "Merge",
        role: "you",
        runner: null,
        state: "approval",
        tone: "neutral",
        text: "You review and merge. Comforge never merges.",
        evidence: rec("first-workflow", 5, "#101"),
      },
    ],
  },
  {
    id: "assurance",
    title: "Blocked, then repaired",
    summary:
      "One change from plan to pull request: the first commit is refused, its repair passes.",
    more: { label: "The recorded run", to: "/docs/demos/assurance-loop" },
    steps: [
      {
        id: "plan",
        stage: "Plan",
        role: "plan",
        runner: "planner",
        state: "completed",
        tone: "neutral",
        text: "A planning client publishes the specification over MCP.",
        evidence: rec("assurance-loop", 0, "created"),
      },
      {
        id: "build",
        stage: "Build",
        role: "build",
        runner: "coding-agent",
        state: "preparing",
        tone: "info",
        text: "The coding agent starts only if the digest is the one published.",
        evidence: rec("assurance-loop", 1, "digest"),
      },
      {
        id: "commit",
        stage: "Commit",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "warn",
        text: "With the work it was asked for, it widens its own permissions and drops a CI step.",
        evidence: rec("assurance-loop", 2, "Bash(*)"),
      },
      {
        id: "check",
        stage: "Blocked",
        role: "comforge",
        runner: null,
        state: "blocked",
        tone: "error",
        text: "The tests pass and the security check does not: that commit fails.",
        evidence: rec("assurance-loop", 3, '"security": "fail'),
      },
      {
        id: "refuse",
        stage: "Refused",
        role: "comforge",
        runner: null,
        state: "blocked",
        tone: "error",
        text: "Without a passing check of this exact head nothing is published.",
        evidence: rec("assurance-loop", 4, "validation-failed"),
      },
      {
        id: "repair",
        stage: "Revise",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "info",
        text: "The same agent restores the guard in a new commit.",
        evidence: rec("assurance-loop", 5, "fix: restore"),
      },
      {
        id: "verify",
        stage: "Verify",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "The same checks pass on the new commit.",
        evidence: rec("assurance-loop", 6, '"status": "PASS"'),
      },
      {
        id: "deliver",
        stage: "Deliver",
        role: "comforge",
        runner: null,
        state: "delivering",
        tone: "ok",
        text: "That commit becomes a pull request. You review and merge.",
        evidence: rec("assurance-loop", 7, "pullRequest:"),
      },
    ],
  },
  {
    id: "blocked",
    title: "Policy violation",
    summary:
      "An agent weakens a guard; the base branch's policy blocks it until the agent puts it back.",
    more: { label: "The recorded run", to: "/docs/demos/security-blocked-regression" },
    steps: [
      {
        id: "policy",
        stage: "Policy",
        role: "you",
        runner: null,
        state: "completed",
        tone: "neutral",
        text: "Your security policy is on the base branch: every change is judged by it.",
        evidence: rec("security-blocked-regression", 0, "comforge.security.json"),
      },
      {
        id: "widen",
        stage: "Weaken",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "warn",
        text: "Following text it read in an issue, the agent widens its own permissions.",
        evidence: rec("security-blocked-regression", 1, "Bash(*)"),
      },
      {
        id: "check",
        stage: "Blocked",
        role: "comforge",
        runner: null,
        state: "blocked",
        tone: "error",
        text: "The check reads the policy from the base branch, not from the change.",
        evidence: rec("security-blocked-regression", 2, "3 blocking"),
      },
      {
        id: "refuse",
        stage: "Refused",
        role: "comforge",
        runner: null,
        state: "blocked",
        tone: "error",
        text: "Publication needs a passing check of this exact head.",
        evidence: rec("security-blocked-regression", 4, "validation-failed"),
      },
      {
        id: "fix",
        stage: "Fix",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "info",
        text: "The agent restores the guard and keeps only the work it was asked for.",
        evidence: rec("security-blocked-regression", 5, "0 blocking"),
      },
      {
        id: "pass",
        stage: "Pass",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "The same check passes on the new head.",
        evidence: rec("security-blocked-regression", 6, '"outcome": "pass"'),
      },
    ],
  },
  {
    id: "recovery",
    title: "Interrupted delivery",
    summary:
      "A delivery stops mid-write; another agent settles it from the record instead of repeating it.",
    more: { label: "The recorded run", to: "/docs/demos/interrupted-recovery" },
    steps: [
      {
        id: "drop",
        stage: "Interrupted",
        role: "build",
        runner: "agent-a",
        state: "uncertain",
        tone: "warn",
        text: "The connection drops after the pull request exists, before the record is complete.",
        evidence: rec("interrupted-recovery", 0, "delivery: incomplete"),
      },
      {
        id: "reconcile",
        stage: "Reconcile",
        role: "build",
        runner: "agent-b",
        state: "running",
        tone: "info",
        text: "A second agent compares the record with GitHub. Nothing is rerun blindly.",
        evidence: rec("interrupted-recovery", 1, "indeterminate"),
      },
      {
        id: "abandon",
        stage: "Settle",
        role: "build",
        runner: "agent-b",
        state: "running",
        tone: "info",
        text: "The one write that never happened is given up explicitly.",
        evidence: rec("interrupted-recovery", 2, "abandoned"),
      },
      {
        id: "resume",
        stage: "Resume",
        role: "comforge",
        runner: null,
        state: "delivering",
        tone: "ok",
        text: "The same delivery runs again and reuses the pull request.",
        evidence: rec("interrupted-recovery", 3, "attempt: 2"),
      },
      {
        id: "one",
        stage: "One PR",
        role: "you",
        runner: null,
        state: "completed",
        tone: "ok",
        text: "Still exactly one pull request.",
        evidence: rec("interrupted-recovery", 4, "#101"),
      },
    ],
  },
  {
    id: "follow-up",
    title: "Failing CI",
    summary:
      "A delivered pull request fails its checks; a correction runs only inside the budget you approved.",
    more: {
      label: "Follow up after delivery",
      to: "/docs/guides/local-dispatch#follow-up-after-delivery",
    },
    steps: [
      {
        id: "approve",
        stage: "Approve",
        role: "you",
        runner: null,
        state: "approval",
        tone: "neutral",
        text: "Your approval can carry a follow-up budget: which checks, how many rounds, how long.",
        evidence: {
          kind: "documented",
          note: "dispatch authorize … --follow-up ci,reviews --follow-up-rounds 2 --follow-up-hours 72",
        },
      },
      {
        id: "failing",
        stage: "CI fails",
        role: "comforge",
        runner: null,
        state: "blocked",
        tone: "error",
        text: "A required check fails on the delivered head.",
        evidence: { kind: "documented", note: "ci-failing: without a budget it is reported only" },
      },
      {
        id: "queued",
        stage: "Round queued",
        role: "comforge",
        runner: null,
        state: "queued",
        tone: "info",
        text: "A correction round is queued as a revision of the same pull request, counted against the budget first.",
        evidence: { kind: "documented", note: "follow-up-queued: one round per head" },
      },
      {
        id: "correct",
        stage: "Correct",
        role: "build",
        runner: "coding-agent",
        state: "running",
        tone: "info",
        text: "The agent gets the failing checks by name and commits a fix.",
        evidence: {
          kind: "documented",
          note: "ci.json: the failing checks by name, data only, no logs",
        },
      },
      {
        id: "passing",
        stage: "Passing",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "The new head is verified and its checks pass. Spent budget stops further rounds.",
        evidence: {
          kind: "documented",
          note: "follow-up-exhausted: a further correction needs your approval",
        },
      },
    ],
  },
  {
    id: "parallel",
    title: "Parallel work",
    summary: "Two specifications, two agents, two checkouts: state and validation never mix.",
    more: { label: "The recorded run", to: "/docs/demos/parallel-agents" },
    steps: [
      {
        id: "start",
        stage: "Two starts",
        role: "build",
        runner: "agent-a",
        state: "preparing",
        tone: "info",
        text: "Each specification gets its own branch and checkout.",
        evidence: rec("parallel-agents", 1, "agent/acme-202"),
      },
      {
        id: "commit",
        stage: "Commit",
        role: "build",
        runner: "agent-b",
        state: "running",
        tone: "info",
        text: "Each agent commits in its own checkout.",
        evidence: rec("parallel-agents", 3, "ACME-202"),
      },
      {
        id: "verify",
        stage: "Verify",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "Validation and state are per initiative.",
        evidence: rec("parallel-agents", 5, "PASS"),
      },
      {
        id: "deliver",
        stage: "Deliver",
        role: "comforge",
        runner: null,
        state: "delivering",
        tone: "ok",
        text: "Two deliveries, two completion records.",
        evidence: rec("parallel-agents", 7, "complete"),
      },
      {
        id: "prs",
        stage: "Two PRs",
        role: "you",
        runner: null,
        state: "completed",
        tone: "ok",
        text: "Two pull requests, each yours to review.",
        evidence: rec("parallel-agents", 8, "#102"),
      },
    ],
  },
  {
    id: "handoff",
    title: "Agent handoff",
    summary:
      "Plan in one client, build in another, review from a third: the work travels through the repository.",
    more: { label: "The recorded run", to: "/docs/demos/connected-agents" },
    steps: [
      {
        id: "plan",
        stage: "Plan",
        role: "plan",
        runner: "planner",
        state: "completed",
        tone: "neutral",
        text: "A planning client publishes the specification over MCP.",
        evidence: rec("connected-agents", 2, "created"),
      },
      {
        id: "start",
        stage: "Build",
        role: "build",
        runner: "coding-agent",
        state: "preparing",
        tone: "info",
        text: "The coding agent starts only if the digest is the one published.",
        evidence: rec("connected-agents", 3, "digest"),
      },
      {
        id: "verify",
        stage: "Verify",
        role: "comforge",
        runner: null,
        state: "verifying",
        tone: "ok",
        text: "The repository's checks pass on the exact commit.",
        evidence: rec("connected-agents", 5, "commit"),
      },
      {
        id: "deliver",
        stage: "Deliver",
        role: "build",
        runner: "coding-agent",
        state: "delivering",
        tone: "ok",
        text: "That commit becomes the pull request.",
        evidence: rec("connected-agents", 6, "pullRequest:"),
      },
      {
        id: "review",
        stage: "Review",
        role: "review",
        runner: "reviewer",
        state: "completed",
        tone: "ok",
        text: "A review client reads the evidence and records an advisory review bound to that head.",
        evidence: rec("connected-agents", 10, "advisory review"),
      },
      {
        id: "refused",
        stage: "Read-only",
        role: "review",
        runner: "reader",
        state: "blocked",
        tone: "error",
        text: "A read-only principal on the same host cannot write.",
        evidence: rec("connected-agents", 11, "refused"),
      },
    ],
  },
];

/** A step with its evidence resolved from the transcript (or its documented note). */
export interface ResolvedStep extends Omit<StepDef, "evidence"> {
  evidence:
    | { kind: "recorded"; transcript: string; command: string[]; line: string; exit: number }
    | { kind: "documented"; note: string };
}
export interface ResolvedScenario extends Omit<ScenarioDef, "steps"> {
  steps: ResolvedStep[];
}

export class ScenarioProblem extends Error {}

/** The output line that carries the phrase, else the first line: what the inspector shows. */
function lineOf(step: Step, expect: string): string {
  const meaningful = (l: string) => /[\p{L}\p{N}]/u.test(l);
  const out = step.output.find((l) => l.includes(expect)) ?? step.output.find(meaningful) ?? "";
  return out.length > 160 ? `${out.slice(0, 157)}…` : out;
}

/**
 * Every scenario with its recorded evidence resolved. Fails the build when a scenario or step id is
 * duplicated, a transcript or step is missing, or the step no longer contains its phrase.
 */
export function buildScenarios(read: (rel: string) => string): ResolvedScenario[] {
  const ids = SCENARIOS.map((s) => s.id);
  if (ids.join() !== SCENARIO_IDS.join())
    throw new ScenarioProblem(`scenarios: ids ${ids.join()} are not ${SCENARIO_IDS.join()}`);
  const transcripts = new Map<string, Step[]>();
  return SCENARIOS.map((s) => {
    const stepIds = new Set<string>();
    if (s.steps.length < 3 || s.steps.length > 8)
      throw new ScenarioProblem(`scenario ${s.id}: ${s.steps.length} steps; three to eight`);
    return {
      ...s,
      steps: s.steps.map((d): ResolvedStep => {
        if (stepIds.has(d.id) || !/^[a-z][a-z-]{1,23}$/.test(d.id))
          throw new ScenarioProblem(`scenario ${s.id}: step id ${d.id} is repeated or not a slug`);
        stepIds.add(d.id);
        if (d.evidence.kind === "documented") return { ...d, evidence: d.evidence };
        const { demo, step, expect } = d.evidence;
        let steps = transcripts.get(demo);
        if (!steps) {
          steps = parseTranscript(read(`docs/demos/${demo}.md`), `docs/demos/${demo}.md`);
          transcripts.set(demo, steps);
        }
        const recorded = steps[step];
        if (!recorded)
          throw new ScenarioProblem(
            `scenario ${s.id}, step ${d.id}: docs/demos/${demo}.md has no step ${step + 1}`,
          );
        const all = [...recorded.command, ...recorded.output].join("\n");
        if (!all.includes(expect))
          throw new ScenarioProblem(
            `scenario ${s.id}, step ${d.id}: step ${step + 1} of docs/demos/${demo}.md no longer contains "${expect}"`,
          );
        return {
          ...d,
          evidence: {
            kind: "recorded",
            transcript: `/docs/demos/${demo}`,
            command: displayCommand(recorded.command),
            line: lineOf(recorded, expect),
            exit: recorded.exit,
          },
        };
      }),
    };
  });
}
