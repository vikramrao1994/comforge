import type { PublisherIdentity } from "@comforge/core";
import type { TrustedKey } from "./authorization.ts";
import type { ArtifactRead, ArtifactRequest } from "./inputs.ts";
import type { WorkKind } from "./model.ts";
import type { DispatchEvent } from "./store.ts";
import type { ProcessResult, ProcessSpec } from "./supervisor.ts";
/**
 * The dispatcher's seams, versioned with the package. The dispatcher depends on these and nothing
 * else: an embedder (the `comforge` CLI, a test, a future host) supplies them. Every value that
 * crosses one is a typed identifier; a port never hands the dispatcher a command, a path to run,
 * an environment or a prompt.
 */
export declare const PORTS_VERSION = 1;
/** A reference to possible work, as a source sees it. Never trusted: the tracker resolves it. */
export interface CandidateRef {
    repositoryId: number;
    kind: WorkKind;
    issue?: number;
    pullRequest?: number;
    /** The head and review the source saw; the tracker reads them again. */
    reviewedHead?: string;
    reviewCommentId?: number;
    /** 0.7.0: `ci` for a correction of a delivered head's checks (never from a source). */
    source?: "review" | "ci";
}
/**
 * A trigger source: polling today (`githubPollSource`), a fixture in tests; a webhook, n8n or CI
 * adapter later. `cursor` is opaque to the dispatcher and stored per repository.
 */
export interface TriggerSource {
    readonly kind: string;
    scan(cursor: string | null): Promise<{
        candidates: CandidateRef[];
        nextCursor: string | null;
    }>;
}
export interface SpecificationState {
    issue: number;
    open: boolean;
    /** Whether the issue body still matches the digest its published marker records. */
    digestMatches: boolean;
    ticket: string | null;
    digest: string | null;
    isPullRequest: boolean;
    /**
     * 0.4.0, optional for an embedder: who the tracker API says published the issue — the
     * authenticated author's immutable account id, login and account type, and the app it was
     * created through. Read from the API, never from the issue's text.
     *
     * Identity only. The dispatcher weighs it against the repository's pinned `publishers` policy
     * (`@comforge/core`'s `verifySpecificationProvenance`) and refuses a specification whose
     * publisher that policy does not pin. Without it, an enforcing policy has nothing to verify
     * and every candidate of that repository is refused (fail closed); with no policy, nothing
     * changes.
     */
    publisher?: PublisherIdentity | null;
    /**
     * Optional: the published specification's title and body, only when its digest verified. The
     * dispatcher hands it to the agent as a file of untrusted data: an agent holds no credential,
     * so it cannot read the issue itself.
     */
    text?: {
        title: string;
        body: string;
    } | null;
}
export interface PullRequestState {
    number: number;
    open: boolean;
    merged: boolean;
    headSha: string;
    baseBranch: string;
    /** False for a pull request from a fork. */
    sameRepository: boolean;
    /** The initiative this pull request belongs to (from local lifecycle state), if any. */
    initiative: {
        ticket: string;
        issue: number;
        digest: string;
    } | null;
}
export interface ReviewState {
    commentId: number;
    reviewedHead: string;
    /** SHA-256 of the review payload as verified. */
    digest: string;
    verdict: "no_blocking_findings" | "revision_recommended" | "insufficient_evidence";
    /** Verified integrity, from a configured trusted reviewer. */
    trusted: boolean;
    /** The pull request's head has moved since the review. */
    stale: boolean;
    /** Optional: the verified review's findings as JSON text, handed to the agent as data. */
    content?: string | null;
    /** 0.7.0, optional: the verified reviewer's login (a follow-up budget may name its reviewers). */
    reviewer?: string | null;
}
/**
 * GitHub reads for one repository, through the caller's own authorized transport. Reads only:
 * the dispatcher never writes to GitHub except through the lifecycle's `deliver`.
 */
export interface TrackerPort {
    identity(): Promise<{
        repository: string;
        repositoryId: number;
        defaultBranch: string;
    }>;
    /** Issues and pull requests changed since `since` (ISO time, null = all open), bounded. */
    discover(since: string | null, maxPages: number): Promise<CandidateRef[]>;
    specification(issue: number): Promise<SpecificationState>;
    pullRequest(pr: number): Promise<PullRequestState>;
    /** The latest trusted, verified advisory review of a pull request; null when none. */
    latestReview(pr: number): Promise<ReviewState | null>;
    /**
     * Bodies of the issue's comments, for signed authorizations and commands (only when enabled),
     * every page (refuse rather than return a partial thread). 0.3.0, optional for an embedder:
     * `since` (GitHub's own `updated_at` of an earlier comment) asks only for comments updated at
     * or after it, and `updatedAt` on each comment lets the dispatcher keep that watermark.
     * Without them every poll reads the whole thread.
     */
    comments(issue: number, options?: {
        since?: string;
    }): Promise<{
        commentId: number;
        body: string;
        updatedAt?: string;
    }[]>;
    /** The owner-signing keys of the repository's committed configuration (base revision). */
    trustedKeys(): Promise<TrustedKey[]>;
    /**
     * Optional: the checks GitHub recorded for a pull request's current head. A read, used only to
     * report a delivered pull request's checks; it starts nothing.
     */
    checks?(pr: number): Promise<ChecksState>;
    /**
     * Optional (0.3.0): one managed artifact of the issue or pull request, read and verified by the
     * embedder's own artifact exchange (bytes matched against the manifest; untrusted, revoked and
     * expired artifacts refused), at most `maxBytes`. A read only, through the supervisor's own
     * credential: the agent never reads GitHub. The dispatcher hashes the bytes again and compares
     * every field with the owner's authorization. Without it, a job whose authorization requires an
     * input is blocked (`input-unavailable`).
     */
    artifact?(request: ArtifactRequest): Promise<ArtifactRead>;
}
/** A pull request's checks at its current head, summarized. */
export interface ChecksState {
    headSha: string;
    open: boolean;
    /** `none`: no check has reported; `pending`: some still run; otherwise the settled result. */
    state: "none" | "pending" | "passing" | "failing";
    total: number;
    failing: number;
    /**
     * 0.7.0, optional: every check run and commit status of the head, as reported. With it the
     * dispatcher classifies the head itself (`classifyChecks`); without it, only `state` is known
     * and nothing is corrected.
     */
    checks?: import("./followUp.ts").CheckRead[];
    /** 0.7.0: commit statuses were read too. False: only check runs (a verdict is then incomplete). */
    statusesRead?: boolean;
}
/**
 * The initiative's branch on the remote and its pull request, as they are now: read back before
 * a delivery is resumed, so a retry starts from what actually happened, not from what was sent.
 */
export interface RemoteState {
    /** The remote branch's head; null when the branch does not exist there. */
    head: string | null;
    /**
     * How the remote branch relates to the checkout's head: `absent` (not pushed), `at-head`
     * (pushed), `behind` (an ancestor of the head: an earlier publication) or `diverged` (anything
     * else: someone else's commits, or a head this checkout does not know).
     */
    relation: "absent" | "at-head" | "behind" | "diverged";
    /** The open pull request of the branch, when one exists. */
    pullRequest: {
        number: number;
        headSha: string;
    } | null;
}
/** A lifecycle refusal (`code` is the lifecycle's error code) or failure, typed. */
export declare class LifecycleError extends Error {
    readonly code: string;
    /** `refused`: a governance check said no; `failed`: the environment failed; `incomplete`: stopped part-way. */
    readonly kind: "refused" | "failed" | "incomplete";
    readonly detail: Record<string, unknown>;
    constructor(kind: LifecycleError["kind"], code: string, message: string, detail?: Record<string, unknown>);
}
/**
 * The published Comforge lifecycle for one repository. The dispatcher reimplements none of it:
 * `prepare` is `start --issue --expect-digest` or `revise --reviewed-head`, then `verify` at the
 * exact head, then `deliver` with the lifecycle's own authorization.
 */
export interface LifecyclePort {
    prepare(input: {
        kind: WorkKind;
        ticket: string;
        issue: number;
        specDigest: string;
        pullRequest?: number;
        reviewedHead?: string;
        /**
         * 0.7.0 (issue #198): the repository's configured test-first mode for a new initiative
         * (`start --tdd`); it can only raise the committed mode. Never set for a revision.
         */
        tdd?: "observe" | "enforce";
    }): Promise<{
        initiative: string;
        checkout: string;
    }>;
    /** The governed checkout and stage the lifecycle records for an initiative. */
    status(initiative: string): Promise<{
        stage: string;
        checkout: string | null;
        pullRequest: number | null;
        /** 0.8.0 (issue #206 R2): the commit the lifecycle last published, when it says. */
        publishedHead?: string | null;
    }>;
    /**
     * The checkout's head and cleanliness, and where a commit in it writes Git metadata: its own
     * Git directory and the shared object, ref and log directories (a linked worktree's live in
     * the primary clone). A sandboxed client is given exactly these, never the primary checkout.
     */
    head(checkout: string): Promise<{
        sha: string;
        clean: boolean;
        gitWritable?: string[];
        /** The checkout's Git directory and common directory, whose config and hooks are watched. */
        gitDirs?: string[];
    }>;
    /**
     * Optional (0.9.0, issue #216 R2): what a handoff to a person's terminal shows, read without
     * running anything the checkout's configuration names: the changed paths
     * (`git status --porcelain=v1 -z`), the branch, whether the head still descends from `since`,
     * and the outcome file a manual agent may leave in the Git directory (untrusted, bounded text).
     * Absent: a job cannot be handed over or returned.
     */
    workingTree?(checkout: string, since: string): Promise<{
        status: string;
        branch: string | null;
        descends: boolean;
        outcome: string | null;
    }>;
    /** Optional (0.9.0): removes that outcome file, so that a later takeover never reads an old one. */
    clearManualOutcome?(checkout: string): Promise<void>;
    /**
     * Agent client settings in the checkout that differ from the initiative's trusted base
     * (`.claude/`, `.codex/`, `.opencode/`, `opencode.json`): the client would run under them.
     */
    agentSettingsChanged?(initiative: string): Promise<string[]>;
    /**
     * Optional: the completion result's shape for this repository, without the identity fields the
     * lifecycle states itself. Handed to the agent as a file, so it need not discover the contract.
     */
    completionTemplate?(initiative: string): Promise<Record<string, unknown>>;
    /**
     * Optional (0.4.0, issue #175 revision): the repository's validation commands as its trusted
     * configuration declares them (name and argument list). The launch preflight checks each is
     * on the agent's PATH and allowed by an enforced policy. Absent: not checked.
     */
    validationCommands?(initiative: string): Promise<{
        name: string;
        run: string[];
        requires?: {
            programs?: string[];
        };
    }[]>;
    /**
     * Optional (0.8.0, issue #206 R1): the checks the repository's trusted base declares, required
     * (`validation.commands`) and optional (`verification.optional`), each with what it declares it
     * needs. Read for `readiness` before any initiative exists. Absent: readiness cannot say.
     */
    repositoryChecks?(): Promise<{
        name: string;
        run: string[];
        required: boolean;
        requires?: {
            programs?: string[];
            values?: string[];
            network?: boolean;
            browser?: boolean;
        };
        /** 0.8.0: an approval may defer this check to the owner. */
        defer?: "owner";
    }[]>;
    /**
     * Optional (issue #181 (5)): what the repository's configured verification needs beyond its
     * commands, checked in the lifecycle the dispatcher runs (for one, the validation engine that
     * `verification.security` loads next to the CLI). `doctor` reports each, and a launch is
     * refused before anything is spent while one is missing. Ids and remediations only.
     */
    verificationPrerequisites?(): Promise<{
        id: string;
        ok: boolean;
        remediation: string;
    }[]>;
    /**
     * The lifecycle's independent verification of the head. 0.5.0 (issue #178 revision):
     * `environment` is the exact environment its commands get (the dispatcher's, without any
     * secret, plus the verification-phase secrets the grant approves); `redact` are values to mask
     * in what it keeps. Absent: the lifecycle's own environment, as before.
     */
    verify(initiative: string, options?: {
        environment?: Record<string, string>;
        redact?: string[];
        /** 0.8.0 (issue #206 R1): checks the grant defers to the owner: not run. */
        defer?: string[];
    }): Promise<{
        status: "PASS" | "FAIL" | "UNAVAILABLE";
        commit: string;
        /** The checks not run because they were deferred (then the status is UNAVAILABLE). */
        deferred?: string[];
    }>;
    deliver(input: {
        initiative: string;
        title: string;
        result: Record<string, unknown>;
        draft: boolean;
        execute: boolean;
    }): Promise<{
        delivery: "planned" | "complete" | "incomplete";
        pullRequest: number | null;
        /**
         * Issue #181 (2), optional: for an `incomplete` delivery, where and why the lifecycle stopped.
         * `refused`: a governance or usage check refused the stage before its write (the same
         * delivery can run again once the cause is fixed); `uncertain`: anything else, where a write
         * may have happened. `fields`: for a completion result the contract refused, the fields it
         * named. Names and codes only, never a message.
         */
        stopped?: {
            stage: string;
            code: string;
            outcome: "refused" | "uncertain";
            fields?: string[];
        };
    }>;
    /**
     * Optional: the remote branch and pull request as they are now (reads only). Without it the
     * dispatcher never resumes a delivery by itself.
     */
    remote?(initiative: string): Promise<RemoteState>;
    /**
     * Optional: the lifecycle's own reconciliation of writes whose answer was lost (`comforge
     * recover`, without abandoning anything): it reads GitHub and settles its write ledger, and
     * sends nothing. `unresolved` is how many writes are still unknown afterwards.
     */
    /**
     * Optional (0.4.0, issue #175): the lifecycle's own `cleanup` of a merged pull request. With
     * `execute: false` a plan: the step ids it would run (`remove-checkout`, `delete-remote-branch`,
     * `delete-local-branch`, `fast-forward-primary`, `after:<name>`, `mark-cleaned`). With
     * `execute: true` it runs them under its own checks (merged, merge reached the base, published
     * head, no open pull request of the branch, resolved writes, isolated clone) and authorization;
     * resumable, each step journaled. A refusal is a `LifecycleError` of kind `refused`.
     */
    cleanup?(input: {
        initiative: string;
        pullRequest: number;
        execute: boolean;
        /**
         * With `execute`, the step ids the dispatcher approved from the plan: the lifecycle refuses
         * (kind `refused`) any pending step outside them, and a pull request of another initiative,
         * before any step runs. An embedder that cannot enforce this must refuse to execute.
         */
        allowSteps?: string[];
    }): Promise<{
        status: "planned" | "cleaned" | "incomplete";
        steps: string[];
        failedStep?: string;
    }>;
    /**
     * Optional (0.4.0, issue #175 revision, R4): record in the lifecycle that the initiative's pull
     * request was observed merged, independently of any cleanup. The lifecycle verifies the merge
     * itself (merged, at the published head, reached the base) and refuses (kind `refused`)
     * otherwise; it removes nothing. Recorded once; a repeat is a no-op.
     */
    observeMerge?(input: {
        initiative: string;
        pullRequest: number;
        mergedHead: string;
    }): Promise<{
        recorded: boolean;
    }>;
    reconcileWrites?(initiative: string, options?: {
        /**
         * Also give up a write of which a complete search found no copy (`recover --abandon`).
         * The lifecycle decides which writes qualify; nothing else is ever abandoned.
         */
        abandonUnfound?: boolean;
    }): Promise<{
        unresolved: number;
    }>;
}
/** A destination for events: local JSON Lines, a notifier. Failures never stop dispatching. */
export interface EventSink {
    publish(event: DispatchEvent): Promise<void>;
}
/** Process control, replaceable in tests with a deterministic fake. */
export interface ProcessPort {
    run(spec: ProcessSpec): Promise<ProcessResult>;
    alive(identity: {
        pid: number;
        startToken: string | null;
    }): boolean;
    terminate(pid: number): void;
}
/** The pieces one allowlisted repository needs. */
export interface RepositoryPorts {
    tracker: TrackerPort;
    lifecycle: LifecyclePort;
}
/**
 * Polls one repository's tracker. The cursor is the ISO time the previous scan started (minus a
 * minute of overlap, so an item changed during a scan is seen again rather than missed);
 * duplicates are harmless because job identity deduplicates.
 */
export declare function githubPollSource(tracker: TrackerPort, options: {
    maxPages: number;
    clock: () => number;
}): TriggerSource;
/** A deterministic source for tests and demonstrations: it returns its references once. */
export declare function fixtureSource(refs: readonly CandidateRef[]): TriggerSource;
