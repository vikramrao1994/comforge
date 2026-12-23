import { z } from "zod";
/**
 * The dispatch domain: versioned record schemas, the stable identity of a unit of work, and the
 * job state machine. Pure: no I/O, no clock, no environment.
 *
 * A schema name is a compatibility contract. A field is only ever added as optional; a change in
 * meaning is a new `/vN` schema, and the old one keeps being read.
 */
export declare const SCHEMAS: {
    readonly candidate: "comforge-dispatch-candidate/v1";
    readonly authorization: "comforge-dispatch-authorization/v1";
    readonly job: "comforge-dispatch-job/v1";
    readonly event: "comforge-dispatch-event/v1";
    readonly enqueue: "comforge-dispatch-enqueue/v1";
    readonly outcome: "comforge-dispatch-outcome/v1";
    readonly config: "comforge-dispatch-config/v1";
    readonly control: "comforge-dispatch-control/v1";
    readonly slots: "comforge-dispatch-slots/v1";
    readonly result: "comforge-dispatch-result/v1";
    /** 0.3.0: an owner-signed control request (cancel, revoke, retry) for one job. */
    readonly command: "comforge-dispatch-command/v1";
};
export declare const Sha40: z.ZodString;
export declare const Sha64: z.ZodString;
export declare const IsoTime: z.ZodString;
export declare const Positive: z.ZodNumber;
/**
 * A GitHub database id (repository, comment). Already past a billion (repositories) and several
 * billion (comments), so bounded only by what a JavaScript number holds exactly.
 */
export declare const GitHubId: z.ZodNumber;
/** `owner/name`, as GitHub spells it. */
export declare const RepositoryName: z.ZodString;
/** A ticket id: the lifecycle's own pattern is checked again by `start`. */
export declare const TicketId: z.ZodString;
/** An agent adapter id: lowercase, no path, no flag. */
export declare const AgentId: z.ZodString;
/** Variables an agent never receives, whatever `passEnv` says: credentials of paid APIs and forges. */
export declare const SECRET_ENV: RegExp;
export declare const WORK_KINDS: readonly ["initial", "revision"];
export type WorkKind = (typeof WORK_KINDS)[number];
/**
 * One unit of work the dispatcher may run, exactly as it was verified at discovery. Everything in
 * it is a typed identifier read from GitHub by the tracker and checked there: an issue whose
 * published specification marker matches its body, or an open, same-repository pull request
 * whose latest trusted advisory review is at its current head. Nothing in it is prose.
 */
export declare const CandidateSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-candidate/v1">;
    kind: z.ZodEnum<{
        initial: "initial";
        revision: "revision";
    }>;
    repository: z.ZodString;
    repositoryId: z.ZodNumber;
    ticket: z.ZodString;
    issue: z.ZodNumber;
    specDigest: z.ZodString;
    baseBranch: z.ZodString;
    revision: z.ZodOptional<z.ZodObject<{
        pullRequest: z.ZodNumber;
        reviewedHead: z.ZodString;
        reviewDigest: z.ZodString;
        reviewCommentId: z.ZodNumber;
        source: z.ZodOptional<z.ZodEnum<{
            ci: "ci";
            review: "review";
        }>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Candidate = z.infer<typeof CandidateSchema>;
/**
 * The deduplication key. An initial job is one per specification revision (a changed body is new
 * work and needs a new authorization); a revision job is one per reviewed head and review.
 */
export declare function candidateKey(c: Candidate): string;
/** What a newer candidate of the same stream supersedes: one issue, or one pull request. */
export declare function streamKey(c: Candidate): string;
export declare const jobIdFor: (c: Candidate) => string;
export declare const JOB_ID: RegExp;
/**
 * The job id of a unit of work from the identifiers that make it, without a full candidate:
 * what a host computes to name the job an owner approves (the dispatcher reports the same id).
 */
export declare function jobIdOf(work: {
    repositoryId: number;
    ticket: string;
    issue: number;
    specDigest: string;
} | {
    repositoryId: number;
    ticket: string;
    revision: {
        pullRequest: number;
        reviewedHead: string;
        reviewDigest: string;
    };
}): string;
export declare const JOB_STATES: readonly ["discovered", "awaiting_authorization", "ready", "claimed", "preparing", "running", "verifying", "delivering", "completed", "blocked", "failed", "cancelled", "uncertain", "superseded"];
export type JobState = (typeof JOB_STATES)[number];
/** States in which a dispatcher holds the job's lease and may be doing something. */
export declare const ACTIVE_STATES: readonly JobState[];
/** States nothing leaves. */
export declare const TERMINAL_STATES: readonly JobState[];
/**
 * States a job waits in: an owner command leaves them (`retry` for blocked and failed, `recover`
 * for uncertain). The dispatcher leaves them by itself only with `recovery.enabled`, and then
 * only for what `recovery.ts` allows.
 */
export declare const HELD_STATES: readonly JobState[];
/**
 * Issue #181 (3): reasons a retry is refused for that only a new or wider authorization fixes.
 * When one of them stops a retry, it becomes the held job's reason.
 */
export declare const NEEDS_NEW_GRANT: readonly Reason[];
export declare const canTransition: (from: JobState, to: JobState) => boolean;
export declare function transitionTable(): Readonly<Record<JobState, readonly JobState[]>>;
/**
 * Stable reason codes on a job, an event or a refusal. A code is never renamed or reused for
 * another meaning; `detail` carries sanitized, bounded identifiers only, never output text.
 */
export declare const REASONS: readonly ["authorization-missing", "authorization-expired", "authorization-revoked", "authorization-mismatch", "authorization-exhausted", "authorization-replayed", "specification-changed", "specification-closed", "head-moved", "review-changed", "pull-request-closed", "fork", "repository-mismatch", "superseded", "paused", "disabled", "agent-unavailable", "agent-unsupported-version", "agent-auth-missing", "agent-auth-unaccepted", "agent-timeout", "agent-cancelled", "agent-exit", "agent-blocked", "agent-no-outcome", "no-change", "checkout-invalid", "prepare-refused", "prepare-failed", "verify-failed", "verify-unavailable", "delivery-not-authorized", "delivery-refused", "delivery-incomplete", "delivery-unverified", "lease-lost", "process-unknown", "deadline-passed", "cancelled-by-owner", "recovered", "retried", "max-attempts", "not-an-initiative", "base-not-allowed", "review-missing", "review-not-actionable", "queue-full", "bootstrap-preview", "known", "checkout-tampered", "agent-settings-changed", "agent-usage-limit", "agent-auth-lost", "agent-provider-outage", "agent-cooldown", "auto-retry", "recovery-exhausted", "recovery-deadline", "remote-diverged", "remote-unreadable", "writes-unresolved", "isolation-unsupported", "ci-passing", "ci-failing", "ci-infrastructure", "ci-unknown", "follow-up-queued", "follow-up-skipped", "follow-up-stopped", "follow-up-resumed", "follow-up-expired", "follow-up-exhausted", "completion-invalid", "authorization-invalid", "command-invalid", "input-missing", "input-changed", "input-revoked", "input-unsafe", "input-unavailable", 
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
"authorization-conflict", "checkout-unsafe", 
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
"policy-unenforceable", "policy-widened", "preflight-failed", 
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
"secrets-missing", "secrets-refused", "secrets-unapproved", 
/**
 * 0.7.0, issue #198 (added, never renamed): the job's authorization approved an effective agent
 * policy (commands, MCP servers, research tools, secrets, test-first mode) that has changed
 * since; a grant naming the current policy is needed. Found before a launch is spent.
 */
"policy-changed", "policy-unbound", 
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
"manual-takeover", "manual-returned", "profile-changed"];
export type Reason = (typeof REASONS)[number];
/**
 * What the agent reports at the end. Evidence only: the dispatcher never trusts it for success.
 * Completion is the lifecycle's verification at the checkout's head, then its delivery.
 */
export declare const OutcomeSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-outcome/v1">;
    status: z.ZodEnum<{
        blocked: "blocked";
        completed: "completed";
    }>;
    summary: z.ZodString;
    title: z.ZodOptional<z.ZodString>;
    completion: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    request: z.ZodOptional<z.ZodObject<{
        kind: z.ZodEnum<{
            permission: "permission";
            question: "question";
        }>;
        text: z.ZodString;
        options: z.ZodOptional<z.ZodArray<z.ZodString>>;
        capability: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type AgentOutcome = z.infer<typeof OutcomeSchema>;
/** The JSON Schema an agent client validates its final answer against. */
export declare const OUTCOME_JSON_SCHEMA: {
    readonly type: "object";
    readonly additionalProperties: false;
    readonly required: readonly ["schema", "status", "summary"];
    readonly properties: {
        readonly schema: {
            readonly type: "string";
            readonly const: "comforge-dispatch-outcome/v1";
        };
        readonly status: {
            readonly type: "string";
            readonly enum: readonly ["completed", "blocked"];
        };
        readonly summary: {
            readonly type: "string";
            readonly minLength: 1;
            readonly maxLength: 2000;
        };
        readonly title: {
            readonly type: "string";
            readonly minLength: 1;
            readonly maxLength: 120;
        };
        readonly completion: {
            readonly type: "object";
        };
        readonly request: {
            readonly type: "object";
            readonly additionalProperties: false;
            readonly required: readonly ["kind", "text"];
            readonly properties: {
                readonly kind: {
                    readonly type: "string";
                    readonly enum: readonly ["question", "permission"];
                };
                readonly text: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly maxLength: 2000;
                };
                readonly options: {
                    readonly type: "array";
                    readonly maxItems: 8;
                    readonly items: {
                        readonly type: "string";
                        readonly minLength: 1;
                        readonly maxLength: 200;
                    };
                };
                readonly capability: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly maxLength: 200;
                };
            };
        };
    };
};
/**
 * The external trigger input (`dispatch enqueue`, an n8n node, a CI step): typed identifiers
 * only. No command, path, environment, URL or prompt can be expressed. The dispatcher resolves
 * the repository through its own allowlist and verifies everything on GitHub again; an enqueue
 * never authorizes anything.
 */
export declare const EnqueueSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dispatch-enqueue/v1">;
    repository: z.ZodString;
    kind: z.ZodEnum<{
        initial: "initial";
        revision: "revision";
    }>;
    issue: z.ZodOptional<z.ZodNumber>;
    pullRequest: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type EnqueueRequest = z.infer<typeof EnqueueSchema>;
