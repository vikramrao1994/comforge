import { type AgentRegistry } from "./agents/adapter.ts";
import { type DeliveryMode } from "./authorization.ts";
import { type DispatchConfig, type RepositoryEntry } from "./config.ts";
import { type Command } from "./control.ts";
import { type ProbeHost } from "./envProbe.ts";
import { type CloudEventProducer, type DeliveryReport, type WebhookStateStore } from "./events.ts";
import { type HandoffClient } from "./handoff.ts";
import { type HostFacts } from "./isolation.ts";
import { type LifecycleCloudEvent, type LifecycleRefusalCloudEvent } from "./lifecycle.ts";
import { type McpClient } from "./mcpDiscovery.ts";
import { type McpProbe } from "./mcpProbe.ts";
import { type Candidate, type JobState, type Reason } from "./model.ts";
import { type EffectivePolicy } from "./policy.ts";
import { type CandidateRef, type EventSink, type ProcessPort, type RepositoryPorts, type TriggerSource } from "./ports.ts";
import { type ProfileRequest } from "./profiles.ts";
import { type SecretProvider } from "./secrets.ts";
import { type DispatchEvent, type DispatchStore, type GrantReceipt, type JobRecord } from "./store.ts";
import { type ToolUseSummary } from "./toolEvidence.ts";
/**
 * The dispatcher: discovery, authorization, the durable queue and the supervised run of one job
 * through the published lifecycle. It holds no credential and decides no permission the
 * lifecycle decides: `start`, `revise`, `verify` and `deliver` keep their own checks, and the
 * dispatcher only adds its own (an exact owner authorization, fencing, rechecks before the launch
 * and before the delivery).
 *
 * Never: merge, approve, deploy, publish a package, change repository settings, delete a remote
 * branch, retry an ambiguous launch or write by itself, or trust an agent's report of success.
 */
export declare const DISPATCH_ERROR_CODES: readonly ["usage", "config-invalid", "not-found", "conflict", "stale", "policy-denied", "unauthorized", "authorization-required", "io"];
export type DispatchErrorCode = (typeof DISPATCH_ERROR_CODES)[number];
export declare class DispatchError extends Error {
    readonly code: DispatchErrorCode;
    readonly detail: Record<string, unknown>;
    constructor(code: DispatchErrorCode, message: string, detail?: Record<string, unknown>);
}
/**
 * The completion result as delivered: the agent's, with what it left out filled from its own
 * outcome (`outcome`, `summary`) and the usual type. Never overrides what the agent gave.
 */
/**
 * 0.8.0 (issue #206 R5): the completion's summary with one redacted line of tool use appended,
 * kept within the contract's 3000 characters; unchanged without a summary to add.
 */
export declare function withToolUse(completion: Record<string, unknown>, use: ToolUseSummary | null): Record<string, unknown>;
export declare function withOutcomeDefaults(completion: Record<string, unknown> | undefined, outcome: {
    status: "completed" | "blocked";
    summary: string;
}): Record<string, unknown>;
/**
 * Writes one input file for an agent: a fresh regular file (mode 600), never through a link an
 * earlier launch could have left at that path.
 */
export declare function writeInput(dir: string, name: string, text: string): string;
export interface DispatcherOptions {
    config: DispatchConfig;
    store: DispatchStore;
    agents: AgentRegistry;
    /** The tracker and lifecycle of one allowlisted repository. */
    repositories: (key: string, entry: RepositoryEntry) => RepositoryPorts;
    /** Defaults to polling the repository's tracker. */
    sources?: (key: string, entry: RepositoryEntry, ports: RepositoryPorts) => TriggerSource;
    processes: ProcessPort;
    clock: () => number;
    /** The dispatcher's own environment: the agent's is built from an allowlist of it. */
    env: Readonly<Record<string, string | undefined>>;
    /**
     * 0.5.0 (issue #178): the embedding host's secret provider, for repositories whose
     * `agentPolicy.secrets.source` is `provider`: asked for each named secret at each launch.
     * Its answer goes only into that launch's agent environment, never into a record.
     */
    secretProvider?: SecretProvider;
    sinks?: readonly EventSink[];
    /** `fraction` (a number in [0, 1)) spreads the recovery backoff; default `Math.random`. */
    random?: {
        uuid(): string;
        nonce(): string;
        fraction?(): number;
    };
    /** Facts about the machine, for the isolation checks; default the real ones. */
    host?: HostFacts;
    /** 0.8.0 (issue #206 R4): injectable for tests: what the owner's readiness probe reads. */
    probeHost?: ProbeHost;
    /** 0.8.0 (issue #206 R5): injectable for tests: the HTTP client and resolver of remote probes. */
    probeRemoteIo?: {
        fetch?: typeof fetch;
        resolve?: (host: string) => Promise<string[]>;
    };
    /** Directory for per-attempt scratch files; default the OS temp directory. */
    scratchParent?: string;
    /**
     * Event delivery to the configured webhooks (`events.webhooks`) and the dispatcher's heartbeat.
     * Absent: no webhook is sent and no heartbeat is kept.
     */
    observability?: {
        webhookState: WebhookStateStore;
        fetch: typeof fetch;
        heartbeat: {
            read(): string | null;
            write(at: string): void;
        };
        /**
         * 0.4.0: how often the heartbeat is written and a delivery pass runs while the dispatcher is
         * busy (a running agent, a long poll interval). Default a third of `events.staleAfterSeconds`,
         * at most 30 seconds. Independent of the agent process: a slow or offline receiver never
         * delays it, and it stops with the dispatcher, so a dead supervisor never looks alive.
         */
        pulseMs?: number;
        /** 0.4.0 revision (R6): the bound on delivered lifecycle ids per target. */
        lifecycleMaxSeen?: number;
        /** Revision 2 (R9): refused lifecycle actions, for targets with `lifecycleRefusals: true`. */
        lifecycleRefusals?: CloudEventProducer<LifecycleRefusalCloudEvent>;
        /**
         * 0.4.0 (issue #175, H): the lifecycle's events (a producer over its own durable record),
         * delivered to webhook targets that set `lifecycle: true`, beside the journal's.
         */
        lifecycle?: CloudEventProducer<LifecycleCloudEvent>;
    };
}
export interface ScanItem {
    repository: string;
    ref?: CandidateRef;
    jobId?: string;
    state?: JobState;
    action: "queued" | "known" | "would-queue" | "skipped" | "bootstrap-preview" | "error";
    reason?: Reason | string;
    /**
     * 0.4.0: the identifiers behind the reason, when the resolution had any — the issue, and for
     * `publisher-untrusted` which provenance check refused. Identifiers only, never issue text.
     * An owner reads these while moving a repository's publisher policy from `observe` to
     * `enforce`, so a refusal names what to pin instead of only that something was refused.
     */
    detail?: Record<string, string | number>;
    candidate?: Pick<Candidate, "kind" | "ticket" | "issue" | "specDigest"> & {
        pullRequest?: number;
        reviewedHead?: string;
    };
}
/** 0.3.0: what one signed authorization or command read from an issue comment did. */
export interface ControlItem {
    repository: string;
    jobId: string;
    /** `answer` (0.4.0 revision): an owner-signed answer to an agent's request. */
    type: "authorization" | "command" | "answer";
    /** The authorization's or command's id, when its signature verified; null for a forged one. */
    id: string | null;
    action?: Command["action"];
    /**
     * `requested`: a cancel of a job that is running or uncertain (its holder stops it, or
     * recovery honours it; an effect that already happened, such as an opened pull request, stays).
     * `deferred`: not decided yet (a read failed); a reserved command is retried on the next poll.
     */
    outcome: "applied" | "requested" | "refused" | "no-op" | "deferred";
    reason?: Reason | string;
}
/** Issues whose comments one poll reads per repository; the rest are read on the next turns. */
export declare const MAX_CONTROL_ISSUES = 25;
/** Commands reserved on one job at most; a full journal defers new ones, it never evicts. */
export declare const MAX_PENDING_COMMANDS = 50;
/**
 * A digest of what makes Git run code in a checkout: each Git directory's config, worktree links
 * and hooks. Compared before and after the agent ran; a change stops the job before any further
 * Git command runs there (a hostile `core.fsmonitor` or hook would run as the dispatcher).
 */
export declare function gitFingerprint(dirs: readonly string[] | undefined): string;
/**
 * A file an agent could have written, read safely: a regular file only (never a link, a FIFO or
 * a device, which would block or never end), opened without following a link and without
 * blocking, at most `max` bytes. Null for anything else.
 */
export declare function readRegular(file: string, max: number): string | null;
/**
 * Revision 2 (R8): the dispatcher's MCP proxy, run by this same runtime from this package (the
 * compiled `.js` when published, the `.ts` source under Bun), never from a checkout.
 */
export declare const MCP_PROXY: {
    executable: string;
    script: string;
};
export declare function createDispatcher(options: DispatcherOptions): {
    scan: (opts: {
        record: boolean;
    }) => Promise<{
        items: ScanItem[];
        controls: ControlItem[];
    }>;
    enqueue: (request: unknown) => Promise<{
        jobId: string;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
    }>;
    authorize: (input: {
        jobId?: string;
        /** 0.8.0 (issue #206 R1): checks the owner defers to themselves (local approval). */
        deferrals?: string[];
        /** 0.9.0 (issue #216, R2): the model, effort and token limits (local approval). */
        profile?: ProfileRequest;
        repository?: string;
        issue?: number;
        pullRequest?: number;
        /** Local approval binds what the owner saw: the digest (initial) or reviewed head (revision). */
        expectDigest?: string;
        expectHead?: string;
        envelope?: unknown;
        agents?: string[];
        delivery?: DeliveryMode;
        hours?: number;
        maxLaunches?: number;
        /** Supersede the job's live grant explicitly (recorded); never merged with it. */
        replace?: boolean;
        /**
         * 0.7.0 (issue #198, second revision): a follow-up budget for the pull request this initial
         * job delivers. Each part must be allowed by the repository's `followUp` setting.
         */
        followUp?: {
            ci?: boolean;
            reviews?: boolean;
            rounds?: number;
            launches?: number;
            hours?: number;
            reviewers?: string[];
        };
    }) => Promise<{
        jobId: string;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
        authorizationId: string | null;
        expiresAt: string | null;
        secrets: string[];
    }>;
    reconcile: (opts?: {
        automatic?: boolean;
    }) => Promise<{
        changed: number;
    }>;
    runOnce: (opts: {
        execute: boolean;
        signal?: AbortSignal;
        /**
         * 0.4.0: scan (recording, with the control poll) before choosing the job: one supported
         * scan-and-run cycle for an attended operator, instead of a hand-written loop (issue #175).
         */
        scan?: boolean;
    }) => Promise<{
        ran: boolean;
        reason: "planned";
        job: {
            jobId: string;
            repository: string;
            kind: "initial" | "revision";
            ticket: string;
            issue: number;
            pullRequest: number | null;
            state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
            reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
            agent: string | null;
            attempts: number;
            authorized: boolean;
            authorization: {
                source: "follow-up" | "local" | "signed";
                authorizationId: string;
                keyId: string | null;
                delivery: "draft" | "none" | "ready";
                expiresAt: string;
                policy: Record<string, "approved" | "changed" | "unbound">;
            } | null;
            policy: Record<string, string> | null;
            reviewedHead: string | null;
            checkpoint: "agent-exited" | "claimed" | "delivered" | "delivery-started" | "launch-recorded" | "prepared" | "process-recorded" | "verified" | null;
            notBefore: string | null;
            launches: {
                used: number;
                authorized: number;
                remaining: number;
                limit: number;
                started: number;
            } | null;
            intervention: {
                requestId: string;
                kind: "permission" | "question";
                state: "answered" | "cancelled" | "expired" | "pending" | "superseded";
                text: string;
                options: string[];
                capability: string | null;
                expiresAt: string;
                answered: boolean;
                untrusted: boolean;
            } | null;
            secrets: {
                names: string[];
                agent: string[];
                verify: string[];
                sources: {
                    [k: string]: string;
                };
                source: import("./secrets.ts").SecretSource;
                scope: string;
                approved: boolean | null;
            } | null;
            nextAction: {
                code: string;
                detail: string | null;
            } | null;
            activity: {
                last: {
                    type: "attempt" | "authorized" | "discovered" | "note" | "transition";
                    at: string;
                    reason?: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | undefined;
                } | null;
                secondsSinceLast: number | null;
                running: {
                    attempt: number;
                    agent: string;
                    phase: "exited" | "launching" | "running";
                    startedAt: string;
                    elapsedSeconds: number;
                } | null;
            };
            manual: {
                state: "active" | "returned";
                takenAt: string;
                head: string;
                returnedAt: string | null;
            } | null;
            profile: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | null;
            usage: {
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                models: string[];
                completeness: "complete" | "lower-bound" | "unavailable";
                reason?: string | undefined;
                attempt: number;
                requestedModel: string | null;
            } | null;
            preflight: {
                check: string;
                reason: string;
                source: string;
                retryable: boolean;
                remediation: string;
                at: string;
            } | null;
            /** Whether the job waits for a person: nothing automatic is scheduled for it. */
            needsOwner: boolean;
            recovery: {
                class: "ambiguous" | "permanent" | "provider-unavailable" | "repairable" | "security-sensitive" | "transient";
                action: "deliver" | "launch" | "none" | "verify";
                automatic: number;
                nextRetryAt: string | null;
                stopped: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
                reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved";
                agent: string | null;
                giveUpAt: string;
            } | null;
            checks: "failing" | "none" | "passing" | "pending" | "stale" | null;
            ci: {
                state: "failing" | "none" | "passing" | "pending" | "stale";
                verdict: "failing" | "infrastructure" | "none" | "passing" | "pending" | "unknown" | null;
                complete: boolean;
                requiredKnown: boolean;
                head: string;
                checkedAt: string;
                actionable: string[];
                infrastructure: string[];
            } | null;
            followUp: {
                ci: boolean;
                reviews: boolean;
                reviewers: string[] | null;
                rounds: {
                    used: number;
                    authorized: number;
                };
                launches: {
                    reserved: number;
                    authorized: number;
                };
                expiresAt: string;
                stopped: {
                    reason: string;
                    at: string;
                } | null;
                jobs: {
                    jobId: string;
                    round: number;
                    trigger: "ci" | "review";
                    head: string;
                    at: string;
                }[];
            } | null;
            followUpOf: import("./followUp.ts").FollowUpOf | null;
            grants: GrantReceipt[];
            toolUse: ToolUseSummary | null;
            approval: {
                state: import("./approval.ts").ApprovalState;
                reason: string | null;
            };
            cleanup: {
                state: "awaiting-authorization" | "awaiting-merge" | "blocked" | "cleaned" | "cleaning" | "eligible" | "failed" | "skipped";
                reason: string | null;
                pullRequest: number;
                steps: string[];
            } | null;
            updatedAt: string;
        };
    } | {
        ran: boolean;
        reason: "disabled" | "empty" | "limits" | "paused";
        job: {
            jobId: string;
            repository: string;
            kind: "initial" | "revision";
            ticket: string;
            issue: number;
            pullRequest: number | null;
            state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
            reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
            agent: string | null;
            attempts: number;
            authorized: boolean;
            authorization: {
                source: "follow-up" | "local" | "signed";
                authorizationId: string;
                keyId: string | null;
                delivery: "draft" | "none" | "ready";
                expiresAt: string;
                policy: Record<string, "approved" | "changed" | "unbound">;
            } | null;
            policy: Record<string, string> | null;
            reviewedHead: string | null;
            checkpoint: "agent-exited" | "claimed" | "delivered" | "delivery-started" | "launch-recorded" | "prepared" | "process-recorded" | "verified" | null;
            notBefore: string | null;
            launches: {
                used: number;
                authorized: number;
                remaining: number;
                limit: number;
                started: number;
            } | null;
            intervention: {
                requestId: string;
                kind: "permission" | "question";
                state: "answered" | "cancelled" | "expired" | "pending" | "superseded";
                text: string;
                options: string[];
                capability: string | null;
                expiresAt: string;
                answered: boolean;
                untrusted: boolean;
            } | null;
            secrets: {
                names: string[];
                agent: string[];
                verify: string[];
                sources: {
                    [k: string]: string;
                };
                source: import("./secrets.ts").SecretSource;
                scope: string;
                approved: boolean | null;
            } | null;
            nextAction: {
                code: string;
                detail: string | null;
            } | null;
            activity: {
                last: {
                    type: "attempt" | "authorized" | "discovered" | "note" | "transition";
                    at: string;
                    reason?: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | undefined;
                } | null;
                secondsSinceLast: number | null;
                running: {
                    attempt: number;
                    agent: string;
                    phase: "exited" | "launching" | "running";
                    startedAt: string;
                    elapsedSeconds: number;
                } | null;
            };
            manual: {
                state: "active" | "returned";
                takenAt: string;
                head: string;
                returnedAt: string | null;
            } | null;
            profile: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | null;
            usage: {
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                models: string[];
                completeness: "complete" | "lower-bound" | "unavailable";
                reason?: string | undefined;
                attempt: number;
                requestedModel: string | null;
            } | null;
            preflight: {
                check: string;
                reason: string;
                source: string;
                retryable: boolean;
                remediation: string;
                at: string;
            } | null;
            /** Whether the job waits for a person: nothing automatic is scheduled for it. */
            needsOwner: boolean;
            recovery: {
                class: "ambiguous" | "permanent" | "provider-unavailable" | "repairable" | "security-sensitive" | "transient";
                action: "deliver" | "launch" | "none" | "verify";
                automatic: number;
                nextRetryAt: string | null;
                stopped: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
                reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved";
                agent: string | null;
                giveUpAt: string;
            } | null;
            checks: "failing" | "none" | "passing" | "pending" | "stale" | null;
            ci: {
                state: "failing" | "none" | "passing" | "pending" | "stale";
                verdict: "failing" | "infrastructure" | "none" | "passing" | "pending" | "unknown" | null;
                complete: boolean;
                requiredKnown: boolean;
                head: string;
                checkedAt: string;
                actionable: string[];
                infrastructure: string[];
            } | null;
            followUp: {
                ci: boolean;
                reviews: boolean;
                reviewers: string[] | null;
                rounds: {
                    used: number;
                    authorized: number;
                };
                launches: {
                    reserved: number;
                    authorized: number;
                };
                expiresAt: string;
                stopped: {
                    reason: string;
                    at: string;
                } | null;
                jobs: {
                    jobId: string;
                    round: number;
                    trigger: "ci" | "review";
                    head: string;
                    at: string;
                }[];
            } | null;
            followUpOf: import("./followUp.ts").FollowUpOf | null;
            grants: GrantReceipt[];
            toolUse: ToolUseSummary | null;
            approval: {
                state: import("./approval.ts").ApprovalState;
                reason: string | null;
            };
            cleanup: {
                state: "awaiting-authorization" | "awaiting-merge" | "blocked" | "cleaned" | "cleaning" | "eligible" | "failed" | "skipped";
                reason: string | null;
                pullRequest: number;
                steps: string[];
            } | null;
            updatedAt: string;
        } | null;
    } | {
        ran: boolean;
        reason: "ran";
        job: {
            jobId: string;
            repository: string;
            kind: "initial" | "revision";
            ticket: string;
            issue: number;
            pullRequest: number | null;
            state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
            reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
            agent: string | null;
            attempts: number;
            authorized: boolean;
            authorization: {
                source: "follow-up" | "local" | "signed";
                authorizationId: string;
                keyId: string | null;
                delivery: "draft" | "none" | "ready";
                expiresAt: string;
                policy: Record<string, "approved" | "changed" | "unbound">;
            } | null;
            policy: Record<string, string> | null;
            reviewedHead: string | null;
            checkpoint: "agent-exited" | "claimed" | "delivered" | "delivery-started" | "launch-recorded" | "prepared" | "process-recorded" | "verified" | null;
            notBefore: string | null;
            launches: {
                used: number;
                authorized: number;
                remaining: number;
                limit: number;
                started: number;
            } | null;
            intervention: {
                requestId: string;
                kind: "permission" | "question";
                state: "answered" | "cancelled" | "expired" | "pending" | "superseded";
                text: string;
                options: string[];
                capability: string | null;
                expiresAt: string;
                answered: boolean;
                untrusted: boolean;
            } | null;
            secrets: {
                names: string[];
                agent: string[];
                verify: string[];
                sources: {
                    [k: string]: string;
                };
                source: import("./secrets.ts").SecretSource;
                scope: string;
                approved: boolean | null;
            } | null;
            nextAction: {
                code: string;
                detail: string | null;
            } | null;
            activity: {
                last: {
                    type: "attempt" | "authorized" | "discovered" | "note" | "transition";
                    at: string;
                    reason?: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | undefined;
                } | null;
                secondsSinceLast: number | null;
                running: {
                    attempt: number;
                    agent: string;
                    phase: "exited" | "launching" | "running";
                    startedAt: string;
                    elapsedSeconds: number;
                } | null;
            };
            manual: {
                state: "active" | "returned";
                takenAt: string;
                head: string;
                returnedAt: string | null;
            } | null;
            profile: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | null;
            usage: {
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                models: string[];
                completeness: "complete" | "lower-bound" | "unavailable";
                reason?: string | undefined;
                attempt: number;
                requestedModel: string | null;
            } | null;
            preflight: {
                check: string;
                reason: string;
                source: string;
                retryable: boolean;
                remediation: string;
                at: string;
            } | null;
            /** Whether the job waits for a person: nothing automatic is scheduled for it. */
            needsOwner: boolean;
            recovery: {
                class: "ambiguous" | "permanent" | "provider-unavailable" | "repairable" | "security-sensitive" | "transient";
                action: "deliver" | "launch" | "none" | "verify";
                automatic: number;
                nextRetryAt: string | null;
                stopped: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
                reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved";
                agent: string | null;
                giveUpAt: string;
            } | null;
            checks: "failing" | "none" | "passing" | "pending" | "stale" | null;
            ci: {
                state: "failing" | "none" | "passing" | "pending" | "stale";
                verdict: "failing" | "infrastructure" | "none" | "passing" | "pending" | "unknown" | null;
                complete: boolean;
                requiredKnown: boolean;
                head: string;
                checkedAt: string;
                actionable: string[];
                infrastructure: string[];
            } | null;
            followUp: {
                ci: boolean;
                reviews: boolean;
                reviewers: string[] | null;
                rounds: {
                    used: number;
                    authorized: number;
                };
                launches: {
                    reserved: number;
                    authorized: number;
                };
                expiresAt: string;
                stopped: {
                    reason: string;
                    at: string;
                } | null;
                jobs: {
                    jobId: string;
                    round: number;
                    trigger: "ci" | "review";
                    head: string;
                    at: string;
                }[];
            } | null;
            followUpOf: import("./followUp.ts").FollowUpOf | null;
            grants: GrantReceipt[];
            toolUse: ToolUseSummary | null;
            approval: {
                state: import("./approval.ts").ApprovalState;
                reason: string | null;
            };
            cleanup: {
                state: "awaiting-authorization" | "awaiting-merge" | "blocked" | "cleaned" | "cleaning" | "eligible" | "failed" | "skipped";
                reason: string | null;
                pullRequest: number;
                steps: string[];
            } | null;
            updatedAt: string;
        };
    }>;
    watch: (opts: {
        drain: AbortSignal;
        abort: AbortSignal;
        maxCycles?: number;
        onCycle?: (cycle: {
            n: number;
            scanned: number;
            started: number;
            errors: number;
        }) => void;
        sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
        /**
         * 0.4.0: an attended watch (issue #175). The operator's explicit consent, given in a terminal
         * that person owns (`interactive`: the embedder's own check that stdin and stdout are a TTY).
         * Honoured only for the `attended` deployment, and only when that is the sole problem: it
         * never relaxes a declared unattended deployment whose checks fail. Same-user execution stays
         * a trusted operator's convenience, not isolation from a hostile agent.
         */
        attended?: {
            interactive: boolean;
        };
        /**
         * 0.8.0 (issue #206 R1): the configuration saved since this watch started, read at a quiet
         * moment (no job running), or null when it has not changed. Applied only when every change
         * is reloadable; `onReload` says which happened.
         */
        reload?: () => Promise<DispatchConfig | null>;
        onReload?: (r: {
            applied: true;
        } | {
            applied: false;
            restart: string[];
        }) => void;
    }) => Promise<{
        cycles: number;
        mode: "attended" | "unattended";
    }>;
    cancel: (jobId: string, command?: {
        id: string;
        mark: (j: JobRecord, outcome: "applied" | "no-op" | "refused" | "requested", reason?: string) => JobRecord;
    }) => Promise<{
        jobId: string;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
        cancelRequested: boolean;
        duplicate: boolean;
        outcome: string;
        reason?: string | undefined;
    }>;
    retry: (jobId: string, opts: {
        execute: boolean;
        command?: {
            id: string;
            mark: (j: JobRecord, outcome: "applied" | "no-op" | "refused" | "requested", reason?: string) => JobRecord;
        };
    }) => Promise<{
        jobId: string;
        executed: boolean;
        checks: {
            attempts: number;
            maxAttempts: number;
            authorization: string;
            step: string;
            spendsLaunch: boolean;
        };
    } | {
        jobId: string;
        executed: boolean;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
        checks: {
            attempts: number;
            maxAttempts: number;
            authorization: string;
            step: string;
            spendsLaunch: boolean;
        };
        duplicate: boolean;
        outcome: string;
        reason?: string | undefined;
    }>;
    recover: (jobId: string, opts: {
        execute: boolean;
        terminate: boolean;
        confirm?: boolean;
    }) => Promise<{
        jobId: string;
        executed: boolean;
        evidence: {
            process: string;
            attemptPhase: "exited" | "launching" | "running" | null;
            lifecycleStage: string | null;
            checkout?: "newer" | "none" | "published" | "unknown" | undefined;
            checkoutHead?: string | null | undefined;
            uncommitted?: boolean | undefined;
            publishedHead?: string | null | undefined;
        };
        resolution: "blocked" | "completed" | "confirm-required" | "terminate-first";
        next?: undefined;
        state?: undefined;
    } | {
        jobId: string;
        executed: boolean;
        evidence: {
            process: string;
            attemptPhase: "exited" | "launching" | "running" | null;
            lifecycleStage: string | null;
            checkout?: "newer" | "none" | "published" | "unknown" | undefined;
            checkoutHead?: string | null | undefined;
            uncommitted?: boolean | undefined;
            publishedHead?: string | null | undefined;
        };
        resolution: "terminate-first";
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
        next: string;
    } | {
        next?: undefined;
        jobId: string;
        executed: boolean;
        evidence: {
            process: string;
            attemptPhase: "exited" | "launching" | "running" | null;
            lifecycleStage: string | null;
            checkout?: "newer" | "none" | "published" | "unknown" | undefined;
            checkoutHead?: string | null | undefined;
            uncommitted?: boolean | undefined;
            publishedHead?: string | null | undefined;
        };
        resolution: "blocked" | "completed" | "confirm-required";
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
    }>;
    status: () => Promise<{
        schema: "comforge-dispatch-result/v1";
        enabled: boolean;
        paused: boolean;
        heartbeat: {
            at: string | null;
            ageSeconds: number | null;
            staleAfterSeconds: number;
            stale: boolean;
        };
        polls: {
            [k: string]: {
                readonly lastOkAt: string | null;
                readonly lastErrorAt: string | null;
                readonly failures: number;
            };
        };
        webhooks: {
            id: string;
            delivered: number;
            failures: number;
            nextAttemptAt: string | null;
            lastStatus: number | null;
            rejected: number;
            lastRejected: {
                id: string;
                status: number;
                at: string;
            } | null;
            streams: {
                id: string;
                delivered: number;
                failures: number;
                nextAttemptAt: string | null;
                lastStatus: number | null;
                floorAt: string | null;
                lateBelowFloor: number;
            }[];
            lifecycle?: {
                floorAt: string | null;
                lateBelowFloor: number;
                lastGapAt: string | null;
            } | undefined;
        }[];
        active: number;
        limits: {
            globalConcurrent: number;
            perRepositoryConcurrent: number;
        };
        sources: {
            kind: "github-poll";
            repositories: string[];
            pollIntervalSeconds: number;
            lastScan: {
                [k: string]: string | null;
            };
        }[];
        counts: Record<string, number>;
        recovery: {
            enabled: boolean;
            maxAutomatic: number;
        };
        cooldowns: {
            agent: string;
            until: string;
            reason: string | null;
        }[];
        needsOwner: number;
        jobs: {
            jobId: string;
            repository: string;
            kind: "initial" | "revision";
            ticket: string;
            issue: number;
            pullRequest: number | null;
            state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
            reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
            agent: string | null;
            attempts: number;
            authorized: boolean;
            authorization: {
                source: "follow-up" | "local" | "signed";
                authorizationId: string;
                keyId: string | null;
                delivery: "draft" | "none" | "ready";
                expiresAt: string;
                policy: Record<string, "approved" | "changed" | "unbound">;
            } | null;
            policy: Record<string, string> | null;
            reviewedHead: string | null;
            checkpoint: "agent-exited" | "claimed" | "delivered" | "delivery-started" | "launch-recorded" | "prepared" | "process-recorded" | "verified" | null;
            notBefore: string | null;
            launches: {
                used: number;
                authorized: number;
                remaining: number;
                limit: number;
                started: number;
            } | null;
            intervention: {
                requestId: string;
                kind: "permission" | "question";
                state: "answered" | "cancelled" | "expired" | "pending" | "superseded";
                text: string;
                options: string[];
                capability: string | null;
                expiresAt: string;
                answered: boolean;
                untrusted: boolean;
            } | null;
            secrets: {
                names: string[];
                agent: string[];
                verify: string[];
                sources: {
                    [k: string]: string;
                };
                source: import("./secrets.ts").SecretSource;
                scope: string;
                approved: boolean | null;
            } | null;
            nextAction: {
                code: string;
                detail: string | null;
            } | null;
            activity: {
                last: {
                    type: "attempt" | "authorized" | "discovered" | "note" | "transition";
                    at: string;
                    reason?: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | undefined;
                } | null;
                secondsSinceLast: number | null;
                running: {
                    attempt: number;
                    agent: string;
                    phase: "exited" | "launching" | "running";
                    startedAt: string;
                    elapsedSeconds: number;
                } | null;
            };
            manual: {
                state: "active" | "returned";
                takenAt: string;
                head: string;
                returnedAt: string | null;
            } | null;
            profile: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | null;
            usage: {
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                models: string[];
                completeness: "complete" | "lower-bound" | "unavailable";
                reason?: string | undefined;
                attempt: number;
                requestedModel: string | null;
            } | null;
            preflight: {
                check: string;
                reason: string;
                source: string;
                retryable: boolean;
                remediation: string;
                at: string;
            } | null;
            /** Whether the job waits for a person: nothing automatic is scheduled for it. */
            needsOwner: boolean;
            recovery: {
                class: "ambiguous" | "permanent" | "provider-unavailable" | "repairable" | "security-sensitive" | "transient";
                action: "deliver" | "launch" | "none" | "verify";
                automatic: number;
                nextRetryAt: string | null;
                stopped: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved" | null;
                reason: "agent-auth-lost" | "agent-auth-missing" | "agent-auth-unaccepted" | "agent-blocked" | "agent-cancelled" | "agent-cooldown" | "agent-exit" | "agent-no-outcome" | "agent-provider-outage" | "agent-settings-changed" | "agent-timeout" | "agent-unavailable" | "agent-unsupported-version" | "agent-usage-limit" | "answered" | "authorization-conflict" | "authorization-exhausted" | "authorization-expired" | "authorization-invalid" | "authorization-mismatch" | "authorization-missing" | "authorization-replayed" | "authorization-revoked" | "auto-retry" | "awaiting-answer" | "base-not-allowed" | "bootstrap-preview" | "cancelled-by-owner" | "checkout-invalid" | "checkout-tampered" | "checkout-unsafe" | "ci-failing" | "ci-infrastructure" | "ci-passing" | "ci-unknown" | "command-invalid" | "completion-invalid" | "deadline-passed" | "delivery-incomplete" | "delivery-not-authorized" | "delivery-refused" | "delivery-unverified" | "disabled" | "evidence-unprotected" | "follow-up-exhausted" | "follow-up-expired" | "follow-up-queued" | "follow-up-resumed" | "follow-up-skipped" | "follow-up-stopped" | "fork" | "head-moved" | "input-changed" | "input-missing" | "input-revoked" | "input-unavailable" | "input-unsafe" | "isolation-unsupported" | "known" | "lease-lost" | "manual-returned" | "manual-takeover" | "max-attempts" | "no-change" | "not-an-initiative" | "paused" | "policy-changed" | "policy-unbound" | "policy-unenforceable" | "policy-widened" | "preflight-failed" | "prepare-failed" | "prepare-refused" | "process-unknown" | "profile-changed" | "publisher-untrusted" | "pull-request-closed" | "queue-full" | "reconciled-by-owner" | "recovered" | "recovery-deadline" | "recovery-exhausted" | "remote-diverged" | "remote-unreadable" | "repository-mismatch" | "retried" | "review-changed" | "review-missing" | "review-not-actionable" | "secrets-missing" | "secrets-refused" | "secrets-unapproved" | "specification-changed" | "specification-closed" | "superseded" | "verify-failed" | "verify-unavailable" | "writes-unresolved";
                agent: string | null;
                giveUpAt: string;
            } | null;
            checks: "failing" | "none" | "passing" | "pending" | "stale" | null;
            ci: {
                state: "failing" | "none" | "passing" | "pending" | "stale";
                verdict: "failing" | "infrastructure" | "none" | "passing" | "pending" | "unknown" | null;
                complete: boolean;
                requiredKnown: boolean;
                head: string;
                checkedAt: string;
                actionable: string[];
                infrastructure: string[];
            } | null;
            followUp: {
                ci: boolean;
                reviews: boolean;
                reviewers: string[] | null;
                rounds: {
                    used: number;
                    authorized: number;
                };
                launches: {
                    reserved: number;
                    authorized: number;
                };
                expiresAt: string;
                stopped: {
                    reason: string;
                    at: string;
                } | null;
                jobs: {
                    jobId: string;
                    round: number;
                    trigger: "ci" | "review";
                    head: string;
                    at: string;
                }[];
            } | null;
            followUpOf: import("./followUp.ts").FollowUpOf | null;
            grants: GrantReceipt[];
            toolUse: ToolUseSummary | null;
            approval: {
                state: import("./approval.ts").ApprovalState;
                reason: string | null;
            };
            cleanup: {
                state: "awaiting-authorization" | "awaiting-merge" | "blocked" | "cleaned" | "cleaning" | "eligible" | "failed" | "skipped";
                reason: string | null;
                pullRequest: number;
                steps: string[];
            } | null;
            updatedAt: string;
        }[];
        at: string;
    }>;
    inspect: (jobId: string) => Promise<{
        schema: "comforge-dispatch-result/v1";
        job: JobRecord;
        policy: Record<string, string> | null;
        policyState: Record<string, "approved" | "changed" | "unbound">;
        at: string;
    }>;
    events: (opts: {
        since?: string;
        limit?: number;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        events: DispatchEvent[];
        nextCursor: string | null;
        more: boolean;
    }>;
    deliverEvents: () => Promise<DeliveryReport[]>;
    doctor: (opts: {
        offline: boolean;
        repository?: string;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        ok: boolean;
        checks: {
            id: string;
            status: "pass" | "warn" | "fail";
            detail: string;
        }[];
    }>;
    policies: (opts?: {
        repository?: string;
        agent?: string;
    }) => {
        schema: "comforge-dispatch-result/v1";
        policies: (EffectivePolicy & {
            launchable: boolean;
        })[];
        at: string;
    };
    readiness: (opts?: {
        repository?: string;
        agent?: string;
        probe?: boolean;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        readiness: Record<string, unknown>[];
        probed?: import("./envProbe.ts").EnvironmentProbe | undefined;
        at: string;
    }>;
    prepare: (input: {
        jobId: string;
        deferrals?: string[];
        /** 0.9.0 (issue #216, R2). */
        profile?: ProfileRequest;
        agents?: string[];
        maxLaunches?: number;
        delivery?: DeliveryMode;
        hours?: number;
        followUp?: {
            ci?: boolean;
            reviews?: boolean;
            rounds?: number;
            launches?: number;
            hours?: number;
            reviewers?: string[];
        };
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        jobId: string;
        repositoryKey: string;
        payload: {
            schema: "comforge-dispatch-authorization/v1";
            authorizationId: string;
            nonce: string;
            repository: string;
            repositoryId: number;
            ticket: string;
            issue: number;
            specDigest: string;
            kind: "initial" | "revision";
            revision?: {
                pullRequest: number;
                reviewedHead: string;
                reviewDigest: string;
            } | undefined;
            agents: string[];
            maxLaunches: number;
            delivery: "draft" | "none" | "ready";
            issuedAt: string;
            expiresAt: string;
            jobId?: string | undefined;
            inputs?: {
                id: string;
                sha256: string;
                bytes: number;
                filename: string;
                purpose: "input" | "reference";
                on: {
                    kind: "issue" | "pull-request";
                    number: number;
                };
                required: boolean;
            }[] | undefined;
            secrets?: {
                scope: string;
                names: string[];
                verify?: string[] | undefined;
            } | undefined;
            policy?: Record<string, string> | undefined;
            followUp?: {
                ci: boolean;
                reviews: boolean;
                rounds: number;
                launches: number;
                expiresAt: string;
                reviewers?: string[] | undefined;
            } | undefined;
            deferrals?: string[] | undefined;
            profile?: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | undefined;
        };
        payloadDigest: string;
        review: {
            policies: ({
                agent: string;
                digest: string;
                mode: "enforce" | "inherit";
                commands: {
                    allowed: string[];
                    enforcement: import("./policy.ts").Enforcement;
                };
                mcp: {
                    servers: {
                        id: string;
                        mode: "declared" | "proxied";
                        tools: string[];
                    }[];
                    enforcement: import("./policy.ts").Enforcement;
                };
                research: {
                    webSearch: boolean;
                    webFetch: boolean;
                    enforcement: import("./policy.ts").Enforcement;
                } | null;
                tdd: "enforce" | "observe" | null;
                values: {
                    names: string[];
                    verify: string[];
                };
                launchable: boolean;
            } | {
                mode?: undefined;
                commands?: undefined;
                mcp?: undefined;
                research?: undefined;
                tdd?: undefined;
                values?: undefined;
                agent: string;
                digest: null;
                launchable: boolean;
            })[];
            followUp: {
                ci: boolean;
                reviews: boolean;
                rounds: number;
                launches: number;
                expiresAt: string;
                reviewers?: string[] | undefined;
            } | null;
            profile: {
                client: string;
                modelId?: string | undefined;
                effort?: string | undefined;
                budget?: {
                    maxOutputTokens?: number | undefined;
                    maxThinkingTokens?: number | undefined;
                } | undefined;
                source: "owner-selection" | "repository-default";
                capabilityDigest: string;
            } | null;
            readiness: {
                agent: string;
                summary: unknown;
            }[] | null;
        };
        at: string;
    }>;
    capabilities: (opts?: {
        repository?: string;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        repositories: Record<string, unknown>[];
        at: string;
    }>;
    mcpServers: (opts: {
        repository: string;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        repository: string;
        discovery: import("./mcpDiscovery.ts").McpDiscovery;
        at: string;
    }>;
    mcpProbe: (opts: {
        repository: string;
        server: string;
        from?: {
            client: McpClient;
            scope: "user" | "local" | "project";
        };
        timeoutSeconds?: number;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        repository: string;
        server: string;
        source: string;
        probe: McpProbe;
        at: string;
    }>;
    reconcileDelivered: (jobId: string, opts: {
        pullRequest: number;
        expectHead: string;
        execute: boolean;
        confirm?: boolean;
    }) => Promise<{
        state?: undefined;
        jobId: string;
        executed: boolean;
        evidence: Record<string, unknown>;
        resolution: string;
    } | {
        jobId: string;
        executed: boolean;
        evidence: Record<string, unknown>;
        resolution: string;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
    }>;
    handoff: (input: {
        jobId: string;
        client?: HandoffClient;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        jobId: string;
        ready: boolean;
        taken: boolean;
        handoff: null;
        prompt: null;
        takeover: {
            possible: boolean;
            problems: {
                code: string;
                message: string;
            }[];
        };
        at: string;
    } | {
        schema: "comforge-dispatch-result/v1";
        jobId: string;
        ready: boolean;
        taken: boolean;
        handoff: {
            schema: "comforge-manual-handoff/v1";
            id: string;
            repositoryKey: string;
            repository?: string | undefined;
            repositoryId?: number | undefined;
            ticket?: string | undefined;
            issue?: number | undefined;
            pullRequest?: number | undefined;
            jobId?: string | undefined;
            auditRunId?: string | undefined;
            initiative?: string | undefined;
            specificationDigest?: string | undefined;
            baseSha: string;
            candidateSha: string;
            checkout: string;
            gitDirectory?: string | undefined;
            checkpoint: string;
            attempt?: number | undefined;
            maxAttempts?: number | undefined;
            reasonCode: string;
            dirtySummary: {
                tracked: number;
                untracked: number;
                paths: string[];
            };
            validation: {
                status: "fail" | "incomplete" | "not-run" | "pass";
                head?: string | undefined;
                receiptDigest?: string | undefined;
            };
            artifactRefs: {
                id: string;
                sha256: string;
            }[];
            knowledgeRefs: {
                path: string;
                section?: string | undefined;
            }[];
            excerpts: string[];
            recovery: string;
            readOnly: boolean;
            createdAt: string;
            state: "exported" | "preview" | "stale";
        };
        prompt: string;
        takeover: {
            possible: boolean;
            problems: {
                code: string;
                message: string;
            }[];
        };
        at: string;
    }>;
    takeover: (input: {
        jobId: string;
        expectHead?: string;
        execute: boolean;
    }) => Promise<{
        state?: undefined;
        jobId: string;
        executed: boolean;
        head: string;
        handoffId: string;
    } | {
        jobId: string;
        executed: boolean;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
        head: string;
        handoffId: string;
    }>;
    giveBack: (input: {
        jobId: string;
        expectHead?: string;
        execute: boolean;
    }) => Promise<{
        jobId: string;
        head: string;
        changed: boolean;
        outcome: string;
        next: {
            step: string;
            spendsLaunch: boolean;
        };
        executed: boolean;
    } | {
        jobId: string;
        head: string;
        changed: boolean;
        outcome: string;
        next: {
            step: string;
            spendsLaunch: boolean;
        };
        executed: boolean;
        state: "awaiting_authorization" | "blocked" | "cancelled" | "claimed" | "completed" | "delivering" | "discovered" | "failed" | "preparing" | "ready" | "running" | "superseded" | "uncertain" | "verifying";
    }>;
    launchOptions: (opts?: {
        agent?: string;
    }) => {
        schema: "comforge-dispatch-result/v1";
        clients: import("./profiles.ts").ProfileOptions[];
        at: string;
    };
    estimate: (input: {
        jobId: string;
        agent?: string;
        profile?: ProfileRequest;
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        jobId: string;
        client: string;
        profile: {
            client: string;
            modelId?: string | undefined;
            effort?: string | undefined;
            budget?: {
                maxOutputTokens?: number | undefined;
                maxThinkingTokens?: number | undefined;
            } | undefined;
            source: "owner-selection" | "repository-default";
            capabilityDigest: string;
        };
        estimate: import("./usage.ts").TokenEstimate;
        launches: {
            attempt: number;
            client: string;
            requestedModel: string | null;
            usage: {
                input?: number | undefined;
                output?: number | undefined;
                cacheRead?: number | undefined;
                cacheWrite?: number | undefined;
                reasoning?: number | undefined;
                models: string[];
                completeness: "complete" | "lower-bound" | "unavailable";
                reason?: string | undefined;
            } | null;
            total: number | null;
        }[];
        at: string;
    }>;
    answer: (input: {
        jobId: string;
        requestId?: string;
        text?: string;
        envelope?: unknown;
        via?: "file" | "issue-comment";
        execute: boolean;
    }) => Promise<{
        jobId: string;
        requestId: string;
        outcome: "planned" | "continued" | "recorded";
        executed: boolean;
    }>;
    followUp: (input: {
        jobId: string;
        action: "stop" | "resume";
    }) => Promise<{
        schema: "comforge-dispatch-result/v1";
        jobId: string;
        followUp: {
            ci: boolean;
            reviews: boolean;
            reviewers: string[] | null;
            rounds: {
                used: number;
                authorized: number;
            };
            launches: {
                reserved: number;
                authorized: number;
            };
            expiresAt: string;
            stopped: {
                reason: string;
                at: string;
            } | null;
            jobs: {
                jobId: string;
                round: number;
                trigger: "ci" | "review";
                head: string;
                at: string;
            }[];
        } | null;
    }>;
    isolation: () => import("./isolation.ts").IsolationReport;
    pause: () => Promise<{
        paused: boolean;
    }>;
    resume: () => Promise<{
        paused: boolean;
    }>;
    retain: () => Promise<{
        compacted: number;
        dropped: number;
    }>;
};
export type Dispatcher = ReturnType<typeof createDispatcher>;
