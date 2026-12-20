/**
 * Issue #198 (second revision): what happens to a delivered pull request after its delivery.
 *
 * Two parts, both pure (no I/O):
 *
 * - **Checks.** `classifyChecks` reads the check runs and commit statuses GitHub recorded for one
 *   exact head and says what they mean: still running, passing, an actionable failure (a test or
 *   a build that failed), an infrastructure failure (cancelled, timed out, an error status), or
 *   unknown. Skipped and neutral checks never count as passing, and a run is `complete` only when
 *   every required check reported: a pull request is never called ready on incomplete evidence.
 * - **Follow-up.** An owner may extend one authorization with a bounded `followUp` budget: later
 *   corrective rounds on the same pull request (a CI correction, a trusted review's revision)
 *   without asking again for each round, but only within its limits. A repository's `followUp`
 *   setting only says whether such rounds may run there; it authorizes nothing by itself.
 *
 * Check names, conclusions and logs are untrusted data: they are classified and counted, never
 * read as instructions, and never widen what a round may do.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "@comforge/core";
import { z } from "zod";

// ── Checks ──────────────────────────────────────────────────────────────────────────────────

/** One check as GitHub reported it for a head: a check run, or a commit status (latest per context). */
export interface CheckRead {
  /** GitHub's id of the check run or status. */
  id: number;
  name: string;
  source: "check-run" | "status";
  /** Check runs: queued, in_progress, completed, waiting, requested, pending. Statuses: their state. */
  status: string;
  /** Check runs: GitHub's conclusion once completed. Statuses: their state. */
  conclusion: string | null;
}

export type CheckOutcome =
  | "pending"
  | "success"
  | "skipped"
  | "actionable"
  | "infrastructure"
  | "unknown";

export const CHECK_VERDICTS = [
  "none",
  "pending",
  "passing",
  "failing",
  "infrastructure",
  "unknown",
] as const;
export type CheckVerdict = (typeof CHECK_VERDICTS)[number];

export interface ClassifiedCheck {
  id: number;
  name: string;
  source: CheckRead["source"];
  outcome: CheckOutcome;
  conclusion: string | null;
}

export interface CiVerdict {
  verdict: CheckVerdict;
  /**
   * Every required check reported on this head, and none is pending. False when the required
   * checks are not known (no `requiredChecks` configured): then nothing is called ready.
   */
  complete: boolean;
  requiredKnown: boolean;
  /** Required checks with no report on this head. */
  missingRequired: string[];
  checks: ClassifiedCheck[];
  /** SHA-256 of the head and the actionable failures (names and conclusions): one correction each. */
  digest: string;
}

const PENDING_RUN = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);

/** What one check's result means. Unknown values are `unknown`, never success. */
export function outcomeOf(c: CheckRead): CheckOutcome {
  if (c.source === "status") {
    switch (c.status) {
      case "pending":
        return "pending";
      case "success":
        return "success";
      case "failure":
        return "actionable";
      case "error":
        return "infrastructure";
      default:
        return "unknown";
    }
  }
  if (PENDING_RUN.has(c.status)) return "pending";
  if (c.status !== "completed") return "unknown";
  switch (c.conclusion) {
    case "success":
      return "success";
    case "neutral":
    case "skipped":
      return "skipped";
    case "failure":
      return "actionable";
    case "cancelled":
    case "timed_out":
    case "startup_failure":
    case "stale":
      return "infrastructure";
    default:
      // action_required, null on a completed run, anything new: a person decides.
      return "unknown";
  }
}

/** The latest report per name: a re-run's newer check run replaces the older one. */
function latestPerName(checks: readonly CheckRead[]): CheckRead[] {
  const out = new Map<string, CheckRead>();
  for (const c of checks) {
    const key = `${c.source}\n${c.name}`;
    const was = out.get(key);
    if (!was || c.id > was.id) out.set(key, c);
  }
  return [...out.values()].sort((a, b) =>
    a.name === b.name ? a.source.localeCompare(b.source) : a.name.localeCompare(b.name),
  );
}

/**
 * The verdict of one head's checks. `required`: the check names that must pass (null: not known).
 * Precedence: pending, then failing (an actionable failure), then infrastructure, then unknown;
 * passing needs at least one success and nothing else unsettled.
 */
export function classifyChecks(
  head: string,
  reads: readonly CheckRead[],
  required: readonly string[] | null,
): CiVerdict {
  const checks: ClassifiedCheck[] = latestPerName(reads).map((c) => ({
    id: c.id,
    name: c.name,
    source: c.source,
    outcome: outcomeOf(c),
    conclusion: c.conclusion ?? (c.source === "status" ? c.status : null),
  }));
  const has = (o: CheckOutcome) => checks.some((c) => c.outcome === o);
  const missingRequired = (required ?? []).filter((name) => !checks.some((c) => c.name === name));
  const requiredSkipped = (required ?? []).some((name) =>
    checks.some((c) => c.name === name && c.outcome === "skipped"),
  );
  let verdict: CheckVerdict;
  if (checks.length === 0) verdict = "none";
  else if (has("pending")) verdict = "pending";
  else if (has("actionable")) verdict = "failing";
  else if (has("infrastructure")) verdict = "infrastructure";
  else if (has("unknown") || !has("success") || requiredSkipped) verdict = "unknown";
  else if (missingRequired.length > 0) verdict = "pending";
  else verdict = "passing";
  const actionable = checks
    .filter((c) => c.outcome === "actionable")
    .map((c) => [c.source, c.name, c.conclusion]);
  return {
    verdict,
    complete: required !== null && missingRequired.length === 0 && !has("pending"),
    requiredKnown: required !== null,
    missingRequired,
    checks,
    digest: createHash("sha256")
      .update(canonicalJson({ schema: "comforge-dispatch-ci-evidence/v1", head, actionable }))
      .digest("hex"),
  };
}

/**
 * What a correction round's agent is given about the failure: the pull request, the head and the
 * failing checks by name and conclusion. No log text, no annotation, no URL: those are untrusted
 * and stay on GitHub, where the agent's own validation reproduces the failure.
 */
export function ciEvidence(pullRequest: number, head: string, v: CiVerdict) {
  return {
    schema: "comforge-dispatch-ci-evidence/v1",
    pullRequest,
    head,
    digest: v.digest,
    failing: v.checks
      .filter((c) => c.outcome === "actionable")
      .map((c) => ({ name: c.name, source: c.source, conclusion: c.conclusion, id: c.id })),
    untrusted: true,
  };
}

// ── Follow-up authorization and settings ────────────────────────────────────────────────────

const Login = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
const CheckName = z.string().min(1).max(200);

/** At most this many corrective rounds and agent launches under one follow-up budget. */
export const MAX_FOLLOW_UP_ROUNDS = 5;
export const MAX_FOLLOW_UP_LAUNCHES = 10;
/** A follow-up budget lasts at most this long from the authorization that carries it. */
export const MAX_FOLLOW_UP_MS = 7 * 24 * 3_600_000;

/**
 * 0.7.0: the follow-up budget an owner signs into one authorization (`Authorization.followUp`).
 * It covers corrective rounds on the pull request that authorization's job delivers, and nothing
 * else: the same specification, repository, initiative, agents, policy and secret scope. Each
 * round gets its own derived authorization, bound to the exact head and evidence it corrects.
 */
export const FollowUpGrantSchema = z
  .object({
    /** Correct a delivered head whose checks failed with an actionable failure. */
    ci: z.boolean(),
    /** Run a trusted, verified review's revision request on the current head. */
    reviews: z.boolean(),
    rounds: z.number().int().min(1).max(MAX_FOLLOW_UP_ROUNDS),
    /** Agent launches across every round (each round takes at most 3). */
    launches: z.number().int().min(1).max(MAX_FOLLOW_UP_LAUNCHES),
    expiresAt: z.string().datetime(),
    /** Only reviews by these reviewers (GitHub logins); absent: any reviewer the repository trusts. */
    reviewers: z.array(Login).max(8).optional(),
  })
  .strict()
  .refine((g) => g.ci || g.reviews, "a follow-up budget covers CI corrections, reviews, or both");
export type FollowUpGrant = z.infer<typeof FollowUpGrantSchema>;

/**
 * 0.7.0: a repository's follow-up setting (`repositories.<key>.followUp`). It says what may happen
 * after a delivery there; every round still needs an owner's follow-up budget. Absent: checks are
 * observed only as `recovery.ciWatchHours` says, and nothing follows a delivery.
 */
export const FollowUpConfigSchema = z
  .object({
    /** `off`: nothing; `observe`: report the checks of delivered heads; `correct`: also correct. */
    ci: z.enum(["off", "observe", "correct"]).default("off"),
    /** `manual`: a trusted review's revision waits for its own authorization (as before). */
    reviews: z.enum(["manual", "authorized"]).default("manual"),
    /** The checks that must pass for a head to count as passing; absent: not known. */
    requiredChecks: z.array(CheckName).max(32).optional(),
    /** How long a delivered head's checks are watched. */
    watchHours: z.number().int().min(1).max(168).default(48),
    /** The defaults an approval offers (the owner chooses; the grant is what counts). */
    rounds: z.number().int().min(1).max(MAX_FOLLOW_UP_ROUNDS).default(2),
    hours: z.number().int().min(1).max(168).default(72),
  })
  .strict();
export type FollowUpConfig = z.infer<typeof FollowUpConfigSchema>;

/** Kept on the job whose authorization carries the budget (the root of the lineage). */
export interface FollowUpState {
  rounds: number;
  /** Launches reserved by the rounds so far (each round's derived maxLaunches). */
  launches: number;
  jobs: { jobId: string; round: number; trigger: "ci" | "review"; head: string; at: string }[];
  stopped: { reason: string; at: string } | null;
}

/** Kept on each round's job: where its authority comes from. */
export interface FollowUpOf {
  root: string;
  round: number;
  trigger: "ci" | "review";
  /** CI: the failing checks' names; review: the review's comment id. */
  evidence: string[];
}

export type FollowUpStop =
  | "follow-up-stopped"
  | "follow-up-expired"
  | "follow-up-exhausted"
  | "authorization-revoked"
  | "policy-changed"
  | "secrets-unapproved";

/**
 * Whether one more round may start under a budget, and with how many launches. Pure: the caller
 * supplies what it read (the budget, what was used, the policy and scope in force).
 */
export function nextRound(input: {
  grant: FollowUpGrant;
  state: FollowUpState | null | undefined;
  now: number;
  revoked: boolean;
  policyMatches: boolean;
  scopeMatches: boolean;
}): { ok: true; round: number; launches: number } | { ok: false; reason: FollowUpStop } {
  const s = input.state;
  if (s?.stopped) return { ok: false, reason: "follow-up-stopped" };
  if (input.revoked) return { ok: false, reason: "authorization-revoked" };
  if (input.now >= Date.parse(input.grant.expiresAt))
    return { ok: false, reason: "follow-up-expired" };
  const rounds = s?.rounds ?? 0;
  const launches = s?.launches ?? 0;
  if (rounds >= input.grant.rounds || launches >= input.grant.launches)
    return { ok: false, reason: "follow-up-exhausted" };
  // The policy and the secret scope in force must be the ones the owner approved: a round never
  // runs under a wider policy, more tools or other credentials than the budget was given for.
  if (!input.policyMatches) return { ok: false, reason: "policy-changed" };
  if (!input.scopeMatches) return { ok: false, reason: "secrets-unapproved" };
  return { ok: true, round: rounds + 1, launches: Math.min(3, input.grant.launches - launches) };
}
