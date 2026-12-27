/**
 * Issue #208 §5: the presentation contract, versioned and framework-neutral. What another
 * surface (the website, a console in another framework) needs to show a Comforge job the way Studio does,
 * without Studio's components, its theme values or its security boundary: a closed visual-state
 * vocabulary derived from the dispatcher's canonical job state, the lifecycle's stage keys,
 * evidence kinds, motion roles and the agent identities (whose face and geometry stay in
 * `apps/website/app/utils/agentIdentity.ts` and `AgentAvatar.vue`, the existing shared source).
 *
 * `contract/presentation-v1.json` is this module's output, committed and kept equal by a file
 * snapshot (ui/test/contract.test.ts, `-u` regenerates it): a consumer in another framework reads the JSON, never this code.
 * Labels here are Studio's English defaults; a consumer may localize them. A change that removes
 * or renames a key is a new major version.
 */

import { MOTION_CATALOGUE } from "./actorSources.ts";
import { STATES as ACTOR_STATES, type ActorState, expressionFor, KINDS, ROLES } from "./actors.ts";
import { type AgentState, type expressionOf, identity, presence } from "./agents.ts";
import { KIND_LABELS } from "./evidence.ts";
import { WORKFLOW } from "./execution.ts";
import type { Tone } from "./model.ts";
import { awaitingReview } from "./presentation.ts";
import type { JobSummary } from "./types.ts";

export const PRESENTATION_CONTRACT = "comforge-presentation/v1";

export type VisualState =
  | "waiting"
  | "queued"
  | "preparing"
  | "working"
  | "needs-input"
  | "blocked"
  | "verifying"
  | "delivering"
  | "review"
  | "completed"
  | "failed"
  | "cancelled"
  | "stale"
  | "unknown";

/** Motion roles: what a transition means, with Studio's (and the site's) token and duration. */
export type MotionRole = "none" | "state" | "arrival" | "progress";

export interface StateSpec {
  label: string;
  tone: Tone;
  /** The icon key (Lucide), a name, never an image. */
  icon: string;
  /** The agent face's expression for this state (agentIdentity.ts). */
  expression: ReturnType<typeof expressionOf>;
  /** Whether the agent is shown as actively working (its indicator lit). */
  active: boolean;
  motion: MotionRole;
}

export const STATES: Record<VisualState, StateSpec> = {
  waiting: {
    label: "Waiting for approval",
    tone: "warn",
    icon: "i-lucide-shield-check",
    expression: "attentive",
    active: false,
    motion: "state",
  },
  queued: {
    label: "Queued",
    tone: "neutral",
    icon: "i-lucide-clock",
    expression: "idle",
    active: false,
    motion: "state",
  },
  preparing: {
    label: "Preparing",
    tone: "info",
    icon: "i-lucide-loader",
    expression: "idle",
    active: false,
    motion: "state",
  },
  working: {
    label: "Working",
    tone: "info",
    icon: "i-lucide-bot",
    expression: "working",
    active: true,
    motion: "progress",
  },
  "needs-input": {
    label: "Needs an answer",
    tone: "warn",
    icon: "i-lucide-message-circle-question",
    expression: "attentive",
    active: false,
    motion: "arrival",
  },
  blocked: {
    label: "Blocked",
    tone: "error",
    icon: "i-lucide-triangle-alert",
    expression: "alarmed",
    active: false,
    motion: "arrival",
  },
  verifying: {
    label: "Verifying",
    tone: "info",
    icon: "i-lucide-check-check",
    expression: "working",
    active: true,
    motion: "progress",
  },
  delivering: {
    label: "Delivering",
    tone: "info",
    icon: "i-lucide-git-pull-request",
    expression: "idle",
    active: false,
    motion: "state",
  },
  review: {
    label: "Ready for review",
    tone: "info",
    icon: "i-lucide-user-check",
    expression: "idle",
    active: false,
    motion: "arrival",
  },
  completed: {
    label: "Completed",
    tone: "ok",
    icon: "i-lucide-circle-check",
    expression: "idle",
    active: false,
    motion: "state",
  },
  failed: {
    label: "Failed",
    tone: "error",
    icon: "i-lucide-circle-x",
    expression: "alarmed",
    active: false,
    motion: "arrival",
  },
  cancelled: {
    label: "Cancelled",
    tone: "neutral",
    icon: "i-lucide-circle-slash",
    expression: "idle",
    active: false,
    motion: "none",
  },
  stale: {
    label: "Out of date",
    tone: "warn",
    icon: "i-lucide-clock-alert",
    expression: "idle",
    active: false,
    motion: "none",
  },
  unknown: {
    label: "Unknown",
    tone: "warn",
    icon: "i-lucide-circle-help",
    expression: "idle",
    active: false,
    motion: "none",
  },
};

const FROM_AGENT: Record<AgentState, VisualState> = {
  approval: "waiting",
  queued: "queued",
  preparing: "preparing",
  running: "working",
  unconfirmed: "preparing",
  question: "needs-input",
  "blocked-before-launch": "blocked",
  blocked: "blocked",
  verifying: "verifying",
  delivering: "delivering",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  uncertain: "unknown",
  stale: "stale",
  unknown: "unknown",
};

/**
 * A job's visual state, from the dispatcher's record only (agents.ts `presence`): a delivered job
 * whose pull request waits for the person is "review"; an out-of-date read never shows work.
 */
export function visualState(job: JobSummary, read: { stale: boolean }): VisualState {
  const state = FROM_AGENT[presence(job, [], { stale: read.stale }).state];
  return state === "completed" && awaitingReview(job) ? "review" : state;
}

export const MOTION = {
  none: { token: null, ms: 0, meaning: "no motion: the state is shown at once" },
  state: {
    token: "--motion-base",
    ms: 240,
    meaning: "a state changes in place, once, when its words change",
  },
  arrival: {
    token: "--motion-slow",
    ms: 520,
    meaning:
      "one finite arrival signal for a new event that needs attention; never repeated by a refresh, a remount or a reconnect",
  },
  progress: {
    token: "--motion-base",
    ms: 240,
    meaning:
      "genuine ongoing work, shown by a lit indicator, never a loop or an invented percentage",
  },
  reducedMotion: "every duration collapses to 0.01 ms; no information is carried by motion alone",
} as const;

/** The whole contract as data: what `contract/presentation-v1.json` holds. */
export function presentationContract() {
  return {
    schema: PRESENTATION_CONTRACT,
    states: STATES,
    stages: WORKFLOW.map((s) => ({ id: s.id, short: s.short, icon: s.icon })),
    evidence: KIND_LABELS,
    motion: MOTION,
    agents: {
      source: "apps/website/app/utils/agentIdentity.ts",
      known: ["claude-code", "codex", "opencode"].map((id) => identity(id)),
      other: identity("my-runner"),
      none: identity(null),
      expressions: ["attentive", "alarmed", "working", "idle"],
    },
    // Added in Studio 0.1.13 (issue #227): who acts, as what. Additive: v1 consumers ignore it.
    actors: {
      kinds: KINDS,
      roles: ROLES,
      states: Object.fromEntries(
        (Object.keys(ACTOR_STATES) as ActorState[]).map((s) => [
          s,
          { label: ACTOR_STATES[s].text, tone: ACTOR_STATES[s].tone, expression: expressionFor(s) },
        ]),
      ),
      motion: MOTION_CATALOGUE.map((m) => ({
        change: m.change,
        trigger: m.trigger,
        key: m.key,
        shows: m.shows,
        role: m.motion.beat,
        ms: m.motion.ms,
        reducedMotion: m.reduced,
      })),
      rules: [
        "Only a recorded coding agent is drawn with a face; checks on this computer, the dispatcher, the window's guidance and the person are not.",
        "A role is a way of showing a responsibility, never another worker.",
        "A configured runner is named as configured and not started; a quick audit is never an agent.",
        "Completed is not validated, approved or merged; configured is not enforced; an unknown outcome is never said to be sent again.",
        "Nothing moves on a first read, a duplicate, a reconnect, an out-of-date read or in a hidden window.",
      ],
    },
    rules: [
      "Every state comes from the dispatcher's record; nothing is inferred from visibility, animation or elapsed time.",
      "A configured agent is not a working agent: only a recorded runner on a running job is shown as working.",
      "Green is reserved for verified results at the exact head and for protected broker records.",
      "Status is never colour alone: every tone has words and an icon.",
      "No credential, path, approval or token is part of the contract or its fixtures.",
    ],
  };
}
