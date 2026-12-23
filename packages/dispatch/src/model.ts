import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * The dispatch domain: versioned record schemas, the stable identity of a unit of work, and the
 * job state machine. Pure: no I/O, no clock, no environment.
 *
 * A schema name is a compatibility contract. A field is only ever added as optional; a change in
 * meaning is a new `/vN` schema, and the old one keeps being read.
 */

export const SCHEMAS = {
  candidate: "comforge-dispatch-candidate/v1",
  authorization: "comforge-dispatch-authorization/v1",
  job: "comforge-dispatch-job/v1",
  event: "comforge-dispatch-event/v1",
  enqueue: "comforge-dispatch-enqueue/v1",
  outcome: "comforge-dispatch-outcome/v1",
  config: "comforge-dispatch-config/v1",
  control: "comforge-dispatch-control/v1",
  slots: "comforge-dispatch-slots/v1",
  result: "comforge-dispatch-result/v1",
  /** 0.3.0: an owner-signed control request (cancel, revoke, retry) for one job. */
  command: "comforge-dispatch-command/v1",
} as const;

export const Sha40 = z.string().regex(/^[0-9a-f]{40}$/, "a full 40-character commit SHA");
export const Sha64 = z.string().regex(/^[0-9a-f]{64}$/, "a 64-character SHA-256");
export const IsoTime = z.string().datetime({ offset: true });
export const Positive = z.number().int().positive().max(1_000_000_000);
/**
 * A GitHub database id (repository, comment). Already past a billion (repositories) and several
 * billion (comments), so bounded only by what a JavaScript number holds exactly.
 */
export const GitHubId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** `owner/name`, as GitHub spells it. */
export const RepositoryName = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/, "owner/name");
/** A ticket id: the lifecycle's own pattern is checked again by `start`. */
export const TicketId = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,79}$/, "a ticket id");
/** An agent adapter id: lowercase, no path, no flag. */
export const AgentId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}$/, "an agent id")
  // Never a name every object already has: an id is used as a record key.
  .refine((id) => !(id in {}), "a reserved name");

/** Variables an agent never receives, whatever `passEnv` says: credentials of paid APIs and forges. */
export const SECRET_ENV =
  /(?:TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|APIKEY|AUTH|(?:^|_)KEY(?:_|$))/;

export const WORK_KINDS = ["initial", "revision"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/**
 * One unit of work the dispatcher may run, exactly as it was verified at discovery. Everything in
 * it is a typed identifier read from GitHub by the tracker and checked there: an issue whose
 * published specification marker matches its body, or an open, same-repository pull request
 * whose latest trusted advisory review is at its current head. Nothing in it is prose.
 */
export const CandidateSchema = z
  .object({
    schema: z.literal(SCHEMAS.candidate),
    kind: z.enum(WORK_KINDS),
    repository: RepositoryName,
    /** GitHub's numeric repository id: survives a rename, refuses a look-alike. */
    repositoryId: GitHubId,
    ticket: TicketId,
    issue: Positive,
    specDigest: Sha64,
    baseBranch: z.string().min(1).max(255),
    /** Revision only: the pull request, its head as reviewed, and the review's digest. */
    revision: z
      .object({
        pullRequest: Positive,
        reviewedHead: Sha40,
        reviewDigest: Sha64,
        reviewCommentId: GitHubId,
        /**
         * 0.7.0: what asks for this revision. `review` (absent): a trusted review; `reviewDigest`
         * is the review's digest. `ci`: a correction of the delivered head's failing checks;
         * `reviewDigest` is the digest of the CI evidence and `reviewCommentId` a failing check.
         */
        source: z.enum(["review", "ci"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if ((c.kind === "revision") !== (c.revision !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "a revision, and only a revision, names its review",
      });
  });
export type Candidate = z.infer<typeof CandidateSchema>;

/**
 * The deduplication key. An initial job is one per specification revision (a changed body is new
 * work and needs a new authorization); a revision job is one per reviewed head and review.
 */
export function candidateKey(c: Candidate): string {
  return c.kind === "initial"
    ? ["initial", c.repositoryId, c.ticket, c.issue, c.specDigest].join("\n")
    : [
        "revision",
        c.repositoryId,
        c.ticket,
        c.revision?.pullRequest,
        c.revision?.reviewedHead,
        c.revision?.reviewDigest,
      ].join("\n");
}

/** What a newer candidate of the same stream supersedes: one issue, or one pull request. */
export function streamKey(c: Candidate): string {
  return c.kind === "initial"
    ? `initial:${c.repositoryId}:${c.issue}`
    : `revision:${c.repositoryId}:${c.revision?.pullRequest}`;
}

export const jobIdFor = (c: Candidate): string =>
  `job-${createHash("sha256").update(candidateKey(c)).digest("hex").slice(0, 32)}`;

export const JOB_ID = /^job-[0-9a-f]{32}$/;

/**
 * The job id of a unit of work from the identifiers that make it, without a full candidate:
 * what a host computes to name the job an owner approves (the dispatcher reports the same id).
 */
export function jobIdOf(
  work:
    | { repositoryId: number; ticket: string; issue: number; specDigest: string }
    | {
        repositoryId: number;
        ticket: string;
        revision: { pullRequest: number; reviewedHead: string; reviewDigest: string };
      },
): string {
  const key =
    "revision" in work
      ? [
          "revision",
          work.repositoryId,
          work.ticket,
          work.revision.pullRequest,
          work.revision.reviewedHead,
          work.revision.reviewDigest,
        ].join("\n")
      : ["initial", work.repositoryId, work.ticket, work.issue, work.specDigest].join("\n");
  return `job-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

// --- the state machine --------------------------------------------------------------------

export const JOB_STATES = [
  "discovered",
  "awaiting_authorization",
  "ready",
  "claimed",
  "preparing",
  "running",
  "verifying",
  "delivering",
  "completed",
  "blocked",
  "failed",
  "cancelled",
  "uncertain",
  "superseded",
] as const;
export type JobState = (typeof JOB_STATES)[number];

/** States in which a dispatcher holds the job's lease and may be doing something. */
export const ACTIVE_STATES: readonly JobState[] = [
  "claimed",
  "preparing",
  "running",
  "verifying",
  "delivering",
];
/** States nothing leaves. */
export const TERMINAL_STATES: readonly JobState[] = ["completed", "cancelled", "superseded"];
/**
 * States a job waits in: an owner command leaves them (`retry` for blocked and failed, `recover`
 * for uncertain). The dispatcher leaves them by itself only with `recovery.enabled`, and then
 * only for what `recovery.ts` allows.
 */
export const HELD_STATES: readonly JobState[] = ["blocked", "failed", "uncertain"];

const TRANSITIONS: Readonly<Record<JobState, readonly JobState[]>> = {
  discovered: ["awaiting_authorization", "ready", "superseded", "cancelled", "blocked"],
  awaiting_authorization: ["ready", "superseded", "cancelled", "blocked"],
  ready: ["claimed", "awaiting_authorization", "superseded", "cancelled", "blocked"],
  claimed: ["preparing", "ready", "blocked", "failed", "cancelled", "superseded", "uncertain"],
  // `verifying` directly: a recovery resumes a finished agent's commits without a new launch.
  preparing: ["running", "verifying", "blocked", "failed", "cancelled", "superseded", "uncertain"],
  running: ["verifying", "blocked", "failed", "cancelled", "uncertain"],
  verifying: ["delivering", "completed", "blocked", "failed", "cancelled", "uncertain"],
  delivering: ["completed", "blocked", "failed", "uncertain"],
  completed: [],
  // 0.8.0 (issue #206 R2): `completed` only through `reconcile`, on the lifecycle's own record of
  // a publication at the job's verified head; nothing else completes a held job.
  blocked: ["ready", "cancelled", "superseded", "completed"],
  failed: ["ready", "cancelled", "superseded", "completed"],
  // Only `recover`, after it reconciled the process and the lifecycle, leaves uncertain. A lease
  // timeout is not proof that a process ended: nothing else moves a job out of uncertain.
  uncertain: ["completed", "failed", "blocked", "cancelled"],
  cancelled: [],
  superseded: [],
};

/**
 * Issue #181 (3): reasons a retry is refused for that only a new or wider authorization fixes.
 * When one of them stops a retry, it becomes the held job's reason.
 */
export const NEEDS_NEW_GRANT: readonly Reason[] = [
  "authorization-exhausted",
  "authorization-expired",
  "authorization-revoked",
  "authorization-missing",
];

export const canTransition = (from: JobState, to: JobState): boolean =>
  TRANSITIONS[from].includes(to);

export function transitionTable(): Readonly<Record<JobState, readonly JobState[]>> {
  return TRANSITIONS;
}

// --- reasons ------------------------------------------------------------------------------

/**
 * Stable reason codes on a job, an event or a refusal. A code is never renamed or reused for
 * another meaning; `detail` carries sanitized, bounded identifiers only, never output text.
 */
export const REASONS = [
  "authorization-missing",
  "authorization-expired",
  "authorization-revoked",
  "authorization-mismatch",
  "authorization-exhausted",
  "authorization-replayed",
  "specification-changed",
  "specification-closed",
  "head-moved",
  "review-changed",
  "pull-request-closed",
  "fork",
  "repository-mismatch",
  "superseded",
  "paused",
  "disabled",
  "agent-unavailable",
  "agent-unsupported-version",
  "agent-auth-missing",
  "agent-auth-unaccepted",
  "agent-timeout",
  "agent-cancelled",
  "agent-exit",
  "agent-blocked",
  "agent-no-outcome",
  "no-change",
  "checkout-invalid",
  "prepare-refused",
  "prepare-failed",
  "verify-failed",
  "verify-unavailable",
  "delivery-not-authorized",
  "delivery-refused",
  "delivery-incomplete",
  "delivery-unverified",
  "lease-lost",
  "process-unknown",
  "deadline-passed",
  "cancelled-by-owner",
  "recovered",
  "retried",
  "max-attempts",
  "not-an-initiative",
  "base-not-allowed",
  "review-missing",
  "review-not-actionable",
  "queue-full",
  "bootstrap-preview",
  "known",
  "checkout-tampered",
  "agent-settings-changed",
  // 0.1.0, recovery and continuity (added, never renamed):
  "agent-usage-limit",
  "agent-auth-lost",
  "agent-provider-outage",
  "agent-cooldown",
  "auto-retry",
  "recovery-exhausted",
  "recovery-deadline",
  "remote-diverged",
  "remote-unreadable",
  "writes-unresolved",
  "isolation-unsupported",
  "ci-passing",
  "ci-failing",
  // 0.7.0 (issue #198, second revision): what follows a delivery.
  "ci-infrastructure",
  "ci-unknown",
  "follow-up-queued",
  "follow-up-skipped",
  "follow-up-stopped",
  "follow-up-resumed",
  "follow-up-expired",
  "follow-up-exhausted",
  // 0.1.0, delivery (added, never renamed): the agent's completion result failed its contract.
  "completion-invalid",
  // 0.3.0, remote control (added, never renamed): a payload a host prepared does not match its schema.
  "authorization-invalid",
  "command-invalid",
  // 0.3.0, verified artifact handoff (added, never renamed):
  "input-missing",
  "input-changed",
  "input-revoked",
  "input-unsafe",
  "input-unavailable",
  /**
   * 0.4.0, publisher provenance (added, never renamed): the specification's digest matches, and
   * the account or app the tracker says published it is not one this repository's `publishers`
   * policy pins (or the tracker stated no identity to weigh, under an enforcing policy).
   */
  "publisher-untrusted",
  /**
   * 0.4.0, issue #175 (added, never renamed). `authorization-conflict`: a different grant arrived
   * while the job's effective grant is still live (unspent, unexpired, unrevoked); it is never
   * silently substituted or merged, and only an explicit replace supersedes it.
   * `checkout-unsafe`: the governed checkout holds a link that resolves outside it (a linked
   * `.env`, a link into the primary checkout or the home directory), found before any launch.
   */
  "authorization-conflict",
  "checkout-unsafe",
  /**
   * 0.4.0, issue #175 revision (added, never renamed), all found before a launch is spent.
   * `policy-unenforceable`: the repository's agent policy has a part this client cannot enforce,
   * and nobody acknowledged it. `policy-widened`: the checkout's own client settings would allow
   * more than the policy (an allow rule outside it, a permission-bypassing mode).
   * `preflight-failed`: the launch's environment cannot do the job as configured: a hook,
   * validation or allowed command whose program is not on the agent's PATH, a validation command
   * the policy denies, an MCP server that is missing or unsafe, a `.env` file provisioned into
   * the checkout. The job's detail names the check; fixing it and retrying spends nothing more.
   */
  "policy-unenforceable",
  "policy-widened",
  "preflight-failed",
  /**
   * 0.8.0 (issue #206 R5): the repository's policy demands protected evidence of MCP tool use
   * (`agentPolicy.evidence: "protected"`) and the agent would run as the dispatcher's own user.
   */
  "evidence-unprotected",
  /**
   * 0.4.0, issue #175 revision (R3): the agent stopped with a question or a permission request
   * (an intervention request); the job waits for an authorized answer. The answer is data for a
   * new launch under the same grant's remaining budget, never a grant of anything.
   */
  "awaiting-answer",
  /** A transition's reason: an authorized answer was recorded and the job continues. */
  "answered",
  /**
   * 0.5.0, issue #178 (added, never renamed), all found before a launch is spent.
   * `secrets-missing`: a required secret of the repository's `agentPolicy.secrets` has no value
   * in its source (named, never shown); set it and retry. `secrets-refused`: the client cannot
   * carry the secrets or one would change its own sign-in, a value is one of the dispatcher's
   * control-plane credentials, or the secrets file is unsafe. `secrets-unapproved`: the job's
   * authorization does not approve the repository's current secret scope (absent, or the policy
   * changed since); a grant naming the scope is needed.
   */
  "secrets-missing",
  "secrets-refused",
  "secrets-unapproved",
  /**
   * 0.7.0, issue #198 (added, never renamed): the job's authorization approved an effective agent
   * policy (commands, MCP servers, research tools, secrets, test-first mode) that has changed
   * since; a grant naming the current policy is needed. Found before a launch is spent.
   */
  "policy-changed",
  "policy-unbound",
  /**
   * 0.8.0 (issue #206 R2): the owner reconciled work delivered outside the dispatcher, on the
   * lifecycle's own record of its publication at the job's verified head (`dispatch reconcile`).
   */
  "reconciled-by-owner",
  /**
   * 0.9.0 (issue #216, R2; added, never renamed). `manual-takeover`: the owner continues the held
   * job in a terminal of their own; the dispatcher starts nothing for it until it is returned.
   * `manual-returned`: it was returned; its head is verified like any other. `profile-changed`:
   * the model, effort or limits the authorization approved are not what the configuration and the
   * client allow now.
   */
  "manual-takeover",
  "manual-returned",
  "profile-changed",
] as const;
export type Reason = (typeof REASONS)[number];

// --- outcome ------------------------------------------------------------------------------

/**
 * What the agent reports at the end. Evidence only: the dispatcher never trusts it for success.
 * Completion is the lifecycle's verification at the checkout's head, then its delivery.
 */
export const OutcomeSchema = z
  .object({
    schema: z.literal(SCHEMAS.outcome),
    status: z.enum(["completed", "blocked"]),
    summary: z.string().min(1).max(2000),
    /** The pull request title the agent proposes (one line); the lifecycle bounds it again. */
    title: z
      .string()
      .min(1)
      .max(120)
      .refine((t) => !/[\r\n]/.test(t), "one line")
      .optional(),
    /**
     * The completion result for `deliver` (the repository's completion contract). The lifecycle
     * validates it; the dispatcher only passes it on, bounded in size.
     */
    completion: z
      .record(z.string(), z.unknown())
      .refine((c) => JSON.stringify(c).length <= 65_536, "at most 64 KiB")
      .optional(),
    /**
     * 0.4.0 (issue #175 revision, R3): with status `blocked`, what the agent needs from a person:
     * a `question`, or a `permission` it lacks. Untrusted text; it grants nothing.
     */
    request: z
      .object({
        kind: z.enum(["question", "permission"]),
        text: z.string().min(1).max(2000),
        options: z.array(z.string().min(1).max(200)).max(8).optional(),
        capability: z.string().min(1).max(200).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AgentOutcome = z.infer<typeof OutcomeSchema>;

/** The JSON Schema an agent client validates its final answer against. */
export const OUTCOME_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["schema", "status", "summary"],
  properties: {
    schema: { type: "string", const: SCHEMAS.outcome },
    status: { type: "string", enum: ["completed", "blocked"] },
    summary: { type: "string", minLength: 1, maxLength: 2000 },
    title: { type: "string", minLength: 1, maxLength: 120 },
    completion: { type: "object" },
    request: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "text"],
      properties: {
        kind: { type: "string", enum: ["question", "permission"] },
        text: { type: "string", minLength: 1, maxLength: 2000 },
        options: {
          type: "array",
          maxItems: 8,
          items: { type: "string", minLength: 1, maxLength: 200 },
        },
        capability: { type: "string", minLength: 1, maxLength: 200 },
      },
    },
  },
} as const;

// --- enqueue ------------------------------------------------------------------------------

/**
 * The external trigger input (`dispatch enqueue`, an n8n node, a CI step): typed identifiers
 * only. No command, path, environment, URL or prompt can be expressed. The dispatcher resolves
 * the repository through its own allowlist and verifies everything on GitHub again; an enqueue
 * never authorizes anything.
 */
export const EnqueueSchema = z
  .object({
    schema: z.literal(SCHEMAS.enqueue),
    repository: RepositoryName,
    kind: z.enum(WORK_KINDS),
    issue: Positive.optional(),
    pullRequest: Positive.optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.kind === "initial" && (e.issue === undefined || e.pullRequest !== undefined))
      ctx.addIssue({ code: "custom", message: "an initial request names an issue only" });
    if (e.kind === "revision" && (e.pullRequest === undefined || e.issue !== undefined))
      ctx.addIssue({ code: "custom", message: "a revision request names a pull request only" });
  });
export type EnqueueRequest = z.infer<typeof EnqueueSchema>;
