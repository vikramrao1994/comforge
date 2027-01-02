/**
 * Setting up a repository, as the window shows it (issue #241). Pure: the engine's inspection and plan
 * in words. The four stages are a view of what the engine read, never a progress of this window: a
 * stage is done when its facts say so, and a file written here is a draft until the owner merges it.
 */
import type { Label } from "./model.ts";
import { atLeast } from "./permissions.ts";

/** The first engine with one reviewed plan (`comforge onboarding`). */
export const ONBOARDING_NEEDS = { cli: "0.32.0" } as const;
export const supportsOnboarding = (v: { cli?: string } | null | undefined) =>
  atLeast(v?.cli, ONBOARDING_NEEDS.cli);

export type StageId = "discover" | "configure" | "connect" | "verify";
export interface Stage {
  id: StageId;
  state: "done" | "open" | "skipped" | "unknown";
  reasonCode: string;
  detail: string;
}
export interface Observation {
  kind: string;
  id: string;
  status:
    | "detected"
    | "configured"
    | "available"
    | "active"
    | "trusted"
    | "unknown"
    | "unsupported";
  reasonCode: string;
  evidence: string[];
  prerequisites: string[];
  action: string | null;
}
export type Profile = "assurance" | "connected" | "factory" | "custom";
export type Agent = "claude-code" | "codex" | "opencode";
export interface Inspection {
  schema: string;
  repository: {
    head: string | null;
    branch: string | null;
    base: { ref: string | null; commit: string | null };
    languages: string[];
    layout: string;
    ambiguity: string[];
  };
  state: string;
  observations: Observation[];
  recommendation: { profile: Exclude<Profile, "custom">; reasonCode: string; reason: string };
  detectedAgents: Agent[];
  /** `comforge`, or `npx comforge` where the project has its own (cli 0.32.0). */
  program?: string;
  stages: Stage[];
  interrupted?: { files: string[] };
}
export interface Operation {
  path: string;
  kind: "add" | "keep" | "suggest" | "conflict";
  capability: string;
  reasonCode: string;
  rationale: string;
  diff: { text: string; truncated: boolean } | null;
  command: string | null;
}
export interface OnboardingPlan {
  schema: string;
  planDigest: string;
  operations: Operation[];
  unresolved: { id: string; question: string; action: string }[];
  optIns: { id: string; label: string; command: string }[];
  notes: string[];
  /** The version that made it: a terminal needs the same one. */
  generator?: { cli: string; validation?: string };
  /** Beside the plan and outside its digest: what can happen next (cli 0.32.0). */
  guide?: { status: string; next: { command: string | null } };
}
/** The same plan for a terminal: one command that names it by its digest, and refuses if anything moved. */
export const terminalCommand = (p: OnboardingPlan): string | null =>
  p.guide?.next.command?.includes(p.planDigest) ? p.guide.next.command : null;
/** Why the plan on the screen cannot be written yet, or null: a question only the owner answers. */
export const undecided = (p: OnboardingPlan): string | null =>
  p.unresolved.some((u) => u.id === "base-differs")
    ? "Two branches are named as the trusted base. Decide which one holds, then preview again."
    : null;

export const STAGES: readonly { id: StageId; name: string; heading: string }[] = [
  { id: "discover", name: "Discover", heading: "What is here" },
  { id: "configure", name: "Configure", heading: "Choose where to start" },
  { id: "connect", name: "Connect", heading: "Your coding agents" },
  { id: "verify", name: "Verify", heading: "A first look, and the trusted base" },
];
/** The word and the glyph of a stage's state: never colour alone. */
export const STAGE_STATE: Record<Stage["state"], { text: string; icon: string }> = {
  done: { text: "done", icon: "i-lucide-circle-check" },
  open: { text: "open", icon: "i-lucide-circle" },
  skipped: { text: "not part of this path", icon: "i-lucide-circle-slash" },
  unknown: { text: "not known", icon: "i-lucide-circle-help" },
};

/** The words are the adoption catalog's; tests/docs/adoption.test.ts keeps the two the same. */
export const PATHS: readonly { id: Profile; label: string; summary: string; icon: string }[] = [
  {
    id: "assurance",
    label: "Assurance",
    summary:
      "Check this repository: its own validation commands, architecture, hygiene and security rules. No coding agent needed.",
    icon: "i-lucide-shield-check",
  },
  {
    id: "connected",
    label: "Connected agents",
    summary:
      "Assurance, and your agent gets skills, the repository's decisions and a read-only MCP server.",
    icon: "i-lucide-bot",
  },
  {
    id: "factory",
    label: "Software factory",
    summary:
      "Connected agents, and governed delivery: specifications, isolated checkouts and pull requests, each write authorized by the owner.",
    icon: "i-lucide-workflow",
  },
];
export const AGENTS: readonly { id: Agent; label: string }[] = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
];
/** The engine's reason in this window's names. */
export const whyItFits = (i: Inspection): string =>
  i.recommendation.reasonCode === "AGENT_FILES_PRESENT"
    ? `the repository has files of ${i.detectedAgents.map(agentName).join(" and ")}`
    : i.recommendation.reason;
export const agentName = (id: string) => AGENTS.find((a) => a.id === id)?.label ?? id;
export const PARTS: readonly { id: string; label: string }[] = [
  { id: "validation", label: "Validation commands" },
  { id: "architecture", label: "Architecture rules" },
  { id: "hygiene", label: "Hygiene rules" },
  { id: "security", label: "Security rules" },
  { id: "agent-skills", label: "Agent skills" },
  { id: "mcp", label: "Read-only MCP server" },
  { id: "governed-delivery", label: "Governed delivery" },
];

export interface Choices {
  profile: Profile;
  capabilities: string[];
  agents: Agent[];
  baseBranch: string;
}
export const usesAgents = (c: Choices) =>
  c.profile === "connected" ||
  c.profile === "factory" ||
  (c.profile === "custom" && c.capabilities.some((x) => x === "agent-skills" || x === "mcp"));
export const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
/** Why no preview can be made of these choices yet, or null. */
export const incomplete = (c: Choices): string | null =>
  c.profile === "custom" && c.capabilities.length === 0
    ? "Choose at least one part."
    : usesAgents(c) && c.agents.length === 0
      ? "Choose the coding agents that work here."
      : c.baseBranch !== "" && !BRANCH.test(c.baseBranch)
        ? "The base branch is not a branch name."
        : null;
/** What the engine is asked for: the choices, and nothing the window could make up. */
export const planParams = (c: Choices): Record<string, unknown> => ({
  profile: c.profile,
  ...(c.profile === "custom" ? { capabilities: [...c.capabilities] } : {}),
  ...(usesAgents(c) ? { agents: [...c.agents] } : {}),
  ...(c.baseBranch ? { baseBranch: c.baseBranch } : {}),
});

export const OBSERVATION: Record<Observation["status"], Label> = {
  detected: { text: "Found", tone: "info" },
  configured: { text: "Set up here", tone: "info" },
  active: { text: "In force here", tone: "ok" },
  trusted: { text: "On the base branch", tone: "ok" },
  available: { text: "Can be added", tone: "neutral" },
  unknown: { text: "Not known", tone: "neutral" },
  unsupported: { text: "Not supported", tone: "neutral" },
};
const KINDS: Record<string, string> = {
  language: "Languages",
  workspace: "Languages",
  validation: "Checks",
  ci: "Checks",
  docs: "Documents",
  policy: "Rules",
  agent: "Coding agents",
  skills: "Coding agents",
  mcp: "Coding agents",
  hook: "Coding agents",
};
const NAMES: Record<string, string> = {
  "validation:commands": "Validation commands",
  "docs:documents": "Documents",
  "workspace:monorepo": "Several packages",
  "policy:architecture": "Architecture",
  "policy:hygiene": "Hygiene",
  "policy:security": "Security",
  "policy:lifecycle": "Governed delivery",
  "mcp:mcp": "MCP server",
  "hook:agent-hooks": "Tool-call hook",
  "agent:shared-instructions": "AGENTS.md",
  "ci:github-actions": "GitHub Actions",
};
const LANGUAGES: Record<string, string> = {
  go: "Go",
  typescript: "TypeScript",
  javascript: "JavaScript",
  rust: "Rust",
  python: "Python",
};
export const observationName = (o: Observation): string =>
  NAMES[`${o.kind}:${o.id}`] ??
  (o.kind === "language"
    ? (LANGUAGES[o.id] ?? o.id)
    : o.kind === "skills"
      ? `Skills for ${agentName(o.id)}`
      : agentName(o.id));
/** In the order a person asks; an agent that is neither here nor on this computer is left out. */
export function grouped(list: readonly Observation[]): { name: string; items: Observation[] }[] {
  const out = new Map<string, Observation[]>();
  for (const o of list) {
    if (o.kind === "agent" && o.reasonCode === "NOT_SEEN") continue;
    const name = KINDS[o.kind] ?? "Other";
    out.set(name, [...(out.get(name) ?? []), o]);
  }
  return ["Languages", "Checks", "Rules", "Coding agents", "Documents", "Other"].flatMap((name) => {
    const items = out.get(name);
    return items ? [{ name, items }] : [];
  });
}

export const OPERATION: Record<Operation["kind"], Label & { heading: string }> = {
  add: { text: "Will be written", tone: "info", heading: "Will be written" },
  conflict: { text: "Yours, kept", tone: "warn", heading: "Needs your decision" },
  suggest: { text: "A step of its own", tone: "neutral", heading: "Not part of this plan" },
  keep: { text: "Kept", tone: "ok", heading: "Kept as it is" },
};
export const byKind = (plan: OnboardingPlan) =>
  (["add", "conflict", "suggest", "keep"] as const).flatMap((kind) => {
    const items = plan.operations.filter((o) => o.kind === kind);
    return items.length ? [{ kind, items }] : [];
  });

/** What a question of the plan asks for in this window; the engine's own words name a terminal's flags. */
const ANSWERS: Record<string, string> = {
  "base-branch": "Name it with Change the choices, under Base branch.",
  agents: "Choose them with Change the choices.",
};
export const answerTo = (u: { id: string; action: string }): string =>
  ANSWERS[u.id] ?? `${u.action.charAt(0).toUpperCase()}${u.action.slice(1)}.`;

/** Whether the agents a person chose have the skills, by what was read for each of them. */
function connectOf(i: Inspection, choices: Choices): Pick<Stage, "state" | "detail"> {
  if (!usesAgents(choices))
    return { state: "skipped", detail: "The path you chose needs no coding agent." };
  const skills = (a: Agent) =>
    i.observations.find((o) => o.kind === "skills" && o.id === a)?.reasonCode;
  const behind = choices.agents.filter(
    (a) => !["SKILLS_CURRENT", "SKILLS_EDITED"].includes(skills(a) ?? ""),
  );
  return choices.agents.length === 0
    ? { state: "open", detail: "No coding agent is chosen." }
    : behind.length > 0
      ? {
          state: "open",
          detail: `Not set up yet, or not current: ${behind.map(agentName).join(", ")}.`,
        }
      : {
          state: "done",
          detail: choices.agents.some((a) => skills(a) === "SKILLS_EDITED")
            ? "Every agent you chose has the skills; at least one is your own edited text."
            : "Every agent you chose has the current skills.",
        };
}
/** Whether the choice is the one the engine judged: its own recommendation, for the agents it saw. */
const isJudged = (i: Inspection, c: Choices) =>
  c.profile === i.recommendation.profile &&
  (!usesAgents(c) || [...c.agents].sort().join() === [...i.detectedAgents].sort().join());
/**
 * The engine's stages for what the person chose, which the engine does not know. `adds`: how many files the
 * plan on the screen would write; null without one. Only a plan, or a write just now, says that another
 * choice than the engine's own has all its files.
 */
export const shownStages = (
  i: Inspection,
  choices: Choices | null,
  now: { adds: number | null; written: boolean } = { adds: null, written: false },
): Stage[] =>
  i.stages.map((s) => {
    if (s.id === "connect" && choices) return { ...s, ...connectOf(i, choices) };
    if (s.id === "configure" && s.state === "done" && choices) {
      if ((now.adds ?? 0) > 0)
        return { ...s, state: "open", detail: "The plan has files that are not written yet." };
      if (now.adds === null && !now.written && !isJudged(i, choices))
        return { ...s, state: "unknown", detail: "A preview says what this choice still needs." };
    }
    return s.id === "verify" && i.state === "uninitialized"
      ? { ...s, detail: "Nothing is set up here yet, so there is nothing to trust." }
      : s;
  });
/** What the trusted base says of this setup: a draft is only what was written and not merged. */
export const baseLabel = (i: Inspection): Label => {
  const state = i.stages.find((s) => s.id === "verify")?.state;
  return state === "done"
    ? { text: "On the base branch", tone: "ok" }
    : i.state === "uninitialized"
      ? { text: "Nothing set up", tone: "neutral" }
      : state === "open"
        ? { text: "Local draft", tone: "warn" }
        : { text: "Not known", tone: "neutral" };
};

/** Where the person continues: the first stage with something left, from what was read just now. */
export const firstOpen = (stages: readonly Stage[]): StageId =>
  stages.find((s) => s.state === "open")?.id ?? "verify";

/** Why a write was refused, in words that say what to do; the engine's own code stays visible. */
const STALE: Record<string, string> = {
  HEAD_MOVED: "There is a new commit since you looked at the plan.",
  INPUT_CHANGED: "A file the plan was made from has changed.",
  BASE_MOVED: "The base branch has moved.",
  OTHER_VERSION: "Studio was updated since the plan was made.",
  APPLY_RUNNING: "Another setup is being written in this repository.",
  BASE_AMBIGUOUS:
    "Two branches are named as the trusted base, and the owner has not said which one holds.",
  NOT_WRITABLE: "A folder of the plan cannot be written with your permissions on this computer.",
  INTERRUPTED_APPLY_UNDONE: "An earlier setup had stopped part-way. What it wrote was undone.",
};
export function refusal(error: { code: string; message: string; detail?: unknown }): {
  text: string;
  again: boolean;
} {
  const reason = (error.detail as { reason?: string } | undefined)?.reason;
  const again = ["plan-stale", "stale", "conflict"].includes(error.code);
  return {
    text: `${(reason && STALE[reason]) || error.message}${again ? " Nothing of this plan was written. Preview it again." : ""}`,
    again,
  };
}

/** What each agent cannot do itself here, and who does it instead. */
export const CLIENT_NOTE: Partial<Record<Agent, string>> = {
  codex:
    "Codex keeps its own skills folder read-only for itself. Studio writes the skills with the plan, after you confirm.",
};
/** What a coding agent is given to start with: a command to read, never a permission. */
export const orientationText = (repository: string, state?: string, program = "comforge") =>
  [
    `Repository: ${repository}`,
    ...(state && state !== "uninitialized"
      ? [
          `Comforge is set up in this checkout; do not set it up again. To see what is there: ${program} onboarding inspect --agent`,
        ]
      : []),
    `Start with: ${program} orient --task "<the task in one sentence>" --agent`,
    "It is one bounded read: the kind of task, pointers to decisions and files, what may be written, and what is missing.",
    "Read the current source and tests before you rely on a fact in it. It authorizes nothing.",
  ].join("\n");
