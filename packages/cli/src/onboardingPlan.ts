/**
 * The onboarding contracts, pure: which profiles exist, what a set of observations recommends, the
 * plan's digest, and the four stages a person sees. No I/O: `commands/onboarding.ts` reads the
 * repository and hands over facts; the CLI, Studio and tests project the same rules.
 *
 * A stage is a view of what is true, never a state of its own: authority stays with `doctor`'s
 * onboarding state, which is read from the trusted base.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { AgentClient } from "./agentAssets.ts";
import type { CapabilityReport, OnboardingState } from "./diagnostics.ts";
import { canonical } from "./json.ts";

export const INSPECTION_SCHEMA = "comforge-onboarding-inspection/v1";
export const PLAN_SCHEMA = "comforge-onboarding-plan/v1";
export const APPLY_SCHEMA = "comforge-onboarding-apply/v1";

// --- profiles -----------------------------------------------------------------------------------

export const ONBOARDING_PROFILES = [
  "assurance",
  "connected",
  "factory",
  "custom",
  "minimal",
] as const;
export type OnboardingProfile = (typeof ONBOARDING_PROFILES)[number];

/** What a plan can propose a local file for. Everything else is a named next step. */
export const PLAN_CAPABILITIES = [
  "validation",
  "architecture",
  "hygiene",
  "security",
  "agent-skills",
  "mcp",
  "governed-delivery",
] as const;
export type PlanCapability = (typeof PLAN_CAPABILITIES)[number];

const ASSURANCE: PlanCapability[] = ["validation", "architecture", "hygiene", "security"];
const CONNECTED: PlanCapability[] = [...ASSURANCE, "agent-skills", "mcp"];
export const PROFILE_CAPABILITIES: Record<
  Exclude<OnboardingProfile, "custom">,
  readonly PlanCapability[]
> = {
  assurance: ASSURANCE,
  connected: CONNECTED,
  factory: [...CONNECTED, "governed-delivery"],
  minimal: ["validation", "agent-skills"],
};

/** Never in a profile and never proposed: each is the owner's own, separate decision. */
export const OPT_INS = [
  {
    id: "tdd",
    label: "Test-first cycles",
    command: "comforge init --tdd off (a preview; the mode is the owner's)",
  },
  {
    id: "model-checking",
    label: "Bounded model checking",
    command: "comforge verification doctor",
  },
  {
    id: "agent-hooks",
    label: "Tool-call hook",
    command: "comforge agent install --client <client> --hooks (observe first)",
  },
  {
    id: "dispatcher",
    label: "Local dispatcher",
    command: "comforge dispatch doctor (nothing else here needs it)",
  },
] as const;

// --- observations -------------------------------------------------------------------------------

/**
 * detected: files show it. configured: a setting names it. available: it can be added. active: in
 * force here. trusted: on the base branch, as last fetched. unknown and unsupported say so.
 */
export const OBSERVATION_STATUSES = [
  "detected",
  "configured",
  "available",
  "active",
  "trusted",
  "unknown",
  "unsupported",
] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];
export interface Observation {
  readonly kind:
    | "language"
    | "workspace"
    | "validation"
    | "ci"
    | "docs"
    | "policy"
    | "agent"
    | "skills"
    | "mcp"
    | "hook";
  readonly id: string;
  readonly status: ObservationStatus;
  readonly reasonCode: string;
  /** Paths inside the repository, never absolute ones and never a value from a file. */
  readonly evidence: readonly string[];
  readonly prerequisites: readonly string[];
  readonly action: string | null;
}

/** The recommended profile: always one the person confirms, never `factory` on a guess. */
export function recommendProfile(observations: readonly Observation[]): {
  profile: "assurance" | "connected" | "factory";
  reasonCode: string;
  reason: string;
} {
  const seen = (kind: Observation["kind"]) =>
    observations.filter(
      (o) => o.kind === kind && !["unknown", "available", "unsupported"].includes(o.status),
    );
  if (
    observations.some(
      (o) => o.kind === "policy" && o.id === "lifecycle" && o.status !== "available",
    )
  )
    return {
      profile: "factory",
      reasonCode: "LIFECYCLE_CONFIGURED",
      reason:
        "the configuration already has a specification section, which only governed delivery uses",
    };
  const agents = seen("agent");
  if (agents.length > 0)
    return {
      profile: "connected",
      reasonCode: "AGENT_FILES_PRESENT",
      reason: `the repository has files of ${agents.map((a) => a.id).join(", ")}`,
    };
  return {
    profile: "assurance",
    reasonCode: "NO_AGENT_FILES",
    reason: "no coding agent's files are in the repository; checks work without one",
  };
}

// --- the plan -----------------------------------------------------------------------------------

const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const Commit = z.string().regex(/^[0-9a-f]{40,64}$/);
/** A path inside the repository: relative, no parent step, no control character. */
const RelPath = z
  .string()
  .min(1)
  .max(400)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !p.includes("\\") &&
      !p.split("/").some((s) => s === ".." || s === "." || s === "") &&
      // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
      !/[\u0000-\u001f]/.test(p),
    "a relative path inside the repository",
  );

export const ChoicesSchema = z
  .object({
    profile: z.enum(ONBOARDING_PROFILES),
    /** Custom only. */
    capabilities: z.array(z.enum(PLAN_CAPABILITIES)).max(PLAN_CAPABILITIES.length),
    agents: z.array(z.enum(["claude-code", "codex", "opencode"])).max(3),
    /** The owner said `none` on a path that has a place for agents: answered, and not asked again. */
    noAgents: z.boolean(),
    languages: z.array(z.enum(["go", "typescript", "javascript", "rust", "python"])).max(5),
    /** The base branch the owner named, or that the remote named with --ask-remote. */
    baseBranch: z
      .string()
      .regex(/^[A-Za-z0-9._/][A-Za-z0-9._/-]{0,199}$/)
      .nullable(),
    baseBranchSource: z.enum(["owner", "remote"]).nullable(),
  })
  .strict();
export type Choices = z.infer<typeof ChoicesSchema>;

export const OperationSchema = z
  .object({
    path: RelPath,
    /**
     * add: apply writes it. keep: there already, left as it is. suggest: a step of its own, with its
     * command. conflict: something of the owner's is in the way; apply never touches it.
     */
    kind: z.enum(["add", "keep", "suggest", "conflict"]),
    capability: z.enum(PLAN_CAPABILITIES),
    reasonCode: z.string().regex(/^[A-Z][A-Z0-9_]{2,60}$/),
    rationale: z.string().max(1000),
    beforeDigest: Sha.nullable(),
    afterDigest: Sha.nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    /** The lines that change, bounded; `truncated` when it is not all of them. */
    diff: z
      .object({ text: z.string().max(12_000), truncated: z.boolean() })
      .strict()
      .nullable(),
    command: z.string().max(500).nullable(),
  })
  .strict();
export type Operation = z.infer<typeof OperationSchema>;

export const PlanSchema = z
  .object({
    schema: z.literal(PLAN_SCHEMA),
    repository: z
      .object({
        stableId: z.string().max(300),
        /** A digest of this checkout's real path: it tells two checkouts apart and names neither. */
        checkoutIdentity: Sha,
        head: Commit.nullable(),
        base: z
          .object({
            branch: z.string().max(200),
            status: z.enum(["confirmed", "inferred", "ambiguous", "unknown"]),
            commit: Commit.nullable(),
            configDigest: Sha.nullable(),
          })
          .strict(),
      })
      .strict(),
    generator: z.object({ cli: z.string().max(40), validation: z.string().max(40) }).strict(),
    choices: ChoicesSchema,
    capabilities: z.array(z.enum(PLAN_CAPABILITIES)),
    /** Every file whose content decided something, as it was read. */
    inputs: z
      .array(z.object({ path: RelPath, digest: Sha.nullable(), link: z.boolean() }).strict())
      .max(300),
    operations: z.array(OperationSchema).max(200),
    unresolved: z.array(
      z
        .object({
          id: z.string().max(80),
          question: z.string().max(600),
          action: z.string().max(400),
        })
        .strict(),
    ),
    optIns: z.array(z.object({ id: z.string(), label: z.string(), command: z.string() }).strict()),
    notes: z.array(z.string().max(1200)).max(60),
    next: z.array(z.string().max(600)).max(20),
    planDigest: Sha,
    /**
     * What this session can do with the plan (`onboardingNext.ts`). Beside the plan, not of it: it is
     * outside the digest, differs between a sandbox and a terminal, and apply never reads it.
     */
    guide: z.unknown().optional(),
  })
  .strict();
export type OnboardingPlan = z.infer<typeof PlanSchema>;

/** Covers the whole plan but the digest itself and the guide: no part of what is reviewed can change unnoticed. */
export const planDigest = (plan: Omit<OnboardingPlan, "planDigest">): string => {
  const { planDigest: _own, guide: _beside, ...rest } = plan as OnboardingPlan;
  return createHash("sha256").update(canonical(rest)).digest("hex");
};

export function capabilitiesOf(choices: Choices): readonly PlanCapability[] {
  if (choices.profile !== "custom") return PROFILE_CAPABILITIES[choices.profile];
  return PLAN_CAPABILITIES.filter((c) => choices.capabilities.includes(c));
}

/**
 * The lines that differ, as `-` and `+` with two lines around them. One changed region from the first
 * to the last difference: exact, linear, and enough for files that only gain settings.
 */
export function boundedDiff(
  before: string | null,
  after: string,
  max = 12_000,
): { text: string; truncated: boolean } {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after.replace(/\n$/, "").split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const lines = [
    ...b.slice(Math.max(0, start - 2), start).map((l) => ` ${l}`),
    ...a.slice(start, a.length - end).map((l) => `-${l}`),
    ...b.slice(start, b.length - end).map((l) => `+${l}`),
    ...b.slice(b.length - end, b.length - end + 2).map((l) => ` ${l}`),
  ];
  const text = lines.join("\n");
  return text.length <= max
    ? { text, truncated: false }
    : { text: text.slice(0, max), truncated: true };
}

// --- stages -------------------------------------------------------------------------------------

export const STAGES = ["discover", "configure", "connect", "verify"] as const;
export type StageId = (typeof STAGES)[number];
export interface Stage {
  readonly id: StageId;
  /** done: read to be so. open: something is left. skipped: not part of the chosen profile. */
  readonly state: "done" | "open" | "skipped" | "unknown";
  readonly reasonCode: string;
  readonly detail: string;
}

/** edited: all there, and at least one is the owner's own text. */
export type SkillSummary = "current" | "edited" | "incomplete" | "missing";

export function stagesOf(input: {
  /** Setup files that are not on the base branch as they are here. */
  draft?: readonly string[];
  configureDetail?: string;
  onboarding: OnboardingState;
  capabilities: readonly Pick<CapabilityReport, "id" | "status">[];
  profile: OnboardingProfile | null;
  selected: readonly PlanCapability[];
  agents: readonly AgentClient[];
  skills: Partial<Record<AgentClient, SkillSummary>>;
}): Stage[] {
  const status = (id: string) => input.capabilities.find((c) => c.id === id)?.status ?? "unknown";
  const stage = (
    id: StageId,
    state: Stage["state"],
    reasonCode: string,
    detail: string,
  ): Stage => ({
    id,
    state,
    reasonCode,
    detail,
  });
  const files = input.selected.filter((c) => ["architecture", "hygiene", "security"].includes(c));
  // A policy that waits for the base branch is configured; that it is not trusted is Verify's to say.
  const missing = files.filter((c) => status(c) === "recommended");
  const configured = input.onboarding !== "uninitialized";
  const connects = input.selected.includes("agent-skills");
  const behind = input.agents.filter((a) => !["current", "edited"].includes(input.skills[a] ?? ""));
  return [
    stage("discover", "done", "INSPECTED", "The repository's files were read; nothing of it ran."),
    !configured
      ? stage(
          "configure",
          "open",
          input.configureDetail ? "CONFIG_WAITS" : "CONFIG_MISSING",
          input.configureDetail ?? "There is no comforge.config.json yet.",
        )
      : missing.length > 0
        ? stage("configure", "open", "POLICY_MISSING", `Not there yet: ${missing.join(", ")}.`)
        : stage("configure", "done", "FILES_PRESENT", "The chosen files are in this checkout."),
    input.profile !== null && !connects
      ? stage("connect", "skipped", "NOT_SELECTED", "The chosen profile needs no coding agent.")
      : input.agents.length === 0
        ? stage("connect", "open", "NO_AGENT_CHOSEN", "No coding agent is chosen or detected.")
        : behind.length > 0
          ? stage(
              "connect",
              "open",
              "SKILLS_INCOMPLETE",
              `Skills are missing or not current: ${behind.join(", ")}.`,
            )
          : stage(
              "connect",
              "done",
              "SKILLS_CURRENT",
              input.agents.some((a) => input.skills[a] === "edited")
                ? "Every chosen agent has the skills; at least one is your own edited text."
                : "Every chosen agent has the current skills.",
            ),
    (input.draft?.length ?? 0) > 0
      ? stage(
          "verify",
          "open",
          "DRAFT_FILES",
          `Not on the base branch yet: ${input.draft?.slice(0, 3).join(", ")}${(input.draft?.length ?? 0) > 3 ? ` and ${(input.draft?.length ?? 0) - 3} more` : ""}. The owner reviews and merges them.`,
        )
      : ["ready-read-only", "ready-governed", "awaiting-owner-authorization"].includes(
            input.onboarding,
          )
        ? stage(
            "verify",
            "done",
            "BASE_TRUSTED",
            "The configuration is on the base branch, as last fetched.",
          )
        : stage(
            "verify",
            "open",
            "BASELINE_MISSING",
            "A local setup is a draft: the owner reviews it and merges it to the base branch.",
          ),
  ];
}
