import { z } from "zod";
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
export type CheckOutcome = "pending" | "success" | "skipped" | "actionable" | "infrastructure" | "unknown";
export declare const CHECK_VERDICTS: readonly ["none", "pending", "passing", "failing", "infrastructure", "unknown"];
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
/** What one check's result means. Unknown values are `unknown`, never success. */
export declare function outcomeOf(c: CheckRead): CheckOutcome;
/**
 * The verdict of one head's checks. `required`: the check names that must pass (null: not known).
 * Precedence: pending, then failing (an actionable failure), then infrastructure, then unknown;
 * passing needs at least one success and nothing else unsettled.
 */
export declare function classifyChecks(head: string, reads: readonly CheckRead[], required: readonly string[] | null): CiVerdict;
/**
 * What a correction round's agent is given about the failure: the pull request, the head and the
 * failing checks by name and conclusion. No log text, no annotation, no URL: those are untrusted
 * and stay on GitHub, where the agent's own validation reproduces the failure.
 */
export declare function ciEvidence(pullRequest: number, head: string, v: CiVerdict): {
    schema: string;
    pullRequest: number;
    head: string;
    digest: string;
    failing: {
        name: string;
        source: "check-run" | "status";
        conclusion: string | null;
        id: number;
    }[];
    untrusted: boolean;
};
/** At most this many corrective rounds and agent launches under one follow-up budget. */
export declare const MAX_FOLLOW_UP_ROUNDS = 5;
export declare const MAX_FOLLOW_UP_LAUNCHES = 10;
/** A follow-up budget lasts at most this long from the authorization that carries it. */
export declare const MAX_FOLLOW_UP_MS: number;
/**
 * 0.7.0: the follow-up budget an owner signs into one authorization (`Authorization.followUp`).
 * It covers corrective rounds on the pull request that authorization's job delivers, and nothing
 * else: the same specification, repository, initiative, agents, policy and secret scope. Each
 * round gets its own derived authorization, bound to the exact head and evidence it corrects.
 */
export declare const FollowUpGrantSchema: z.ZodObject<{
    ci: z.ZodBoolean;
    reviews: z.ZodBoolean;
    rounds: z.ZodNumber;
    launches: z.ZodNumber;
    expiresAt: z.ZodString;
    reviewers: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type FollowUpGrant = z.infer<typeof FollowUpGrantSchema>;
/**
 * 0.7.0: a repository's follow-up setting (`repositories.<key>.followUp`). It says what may happen
 * after a delivery there; every round still needs an owner's follow-up budget. Absent: checks are
 * observed only as `recovery.ciWatchHours` says, and nothing follows a delivery.
 */
export declare const FollowUpConfigSchema: z.ZodObject<{
    ci: z.ZodDefault<z.ZodEnum<{
        correct: "correct";
        observe: "observe";
        off: "off";
    }>>;
    reviews: z.ZodDefault<z.ZodEnum<{
        authorized: "authorized";
        manual: "manual";
    }>>;
    requiredChecks: z.ZodOptional<z.ZodArray<z.ZodString>>;
    watchHours: z.ZodDefault<z.ZodNumber>;
    rounds: z.ZodDefault<z.ZodNumber>;
    hours: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type FollowUpConfig = z.infer<typeof FollowUpConfigSchema>;
/** Kept on the job whose authorization carries the budget (the root of the lineage). */
export interface FollowUpState {
    rounds: number;
    /** Launches reserved by the rounds so far (each round's derived maxLaunches). */
    launches: number;
    jobs: {
        jobId: string;
        round: number;
        trigger: "ci" | "review";
        head: string;
        at: string;
    }[];
    stopped: {
        reason: string;
        at: string;
    } | null;
}
/** Kept on each round's job: where its authority comes from. */
export interface FollowUpOf {
    root: string;
    round: number;
    trigger: "ci" | "review";
    /** CI: the failing checks' names; review: the review's comment id. */
    evidence: string[];
}
export type FollowUpStop = "follow-up-stopped" | "follow-up-expired" | "follow-up-exhausted" | "authorization-revoked" | "policy-changed" | "secrets-unapproved";
/**
 * Whether one more round may start under a budget, and with how many launches. Pure: the caller
 * supplies what it read (the budget, what was used, the policy and scope in force).
 */
export declare function nextRound(input: {
    grant: FollowUpGrant;
    state: FollowUpState | null | undefined;
    now: number;
    revoked: boolean;
    policyMatches: boolean;
    scopeMatches: boolean;
}): {
    ok: true;
    round: number;
    launches: number;
} | {
    ok: false;
    reason: FollowUpStop;
};
