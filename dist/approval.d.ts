import type { GrantReceipt } from "./store.ts";
/**
 * 0.8.0 (issue #206 R2): where a job's approval stands, for a person and for a remote control
 * plane, through the status it already reads: derived from the job's own records only.
 * Publishing a signed grant (a comment, a file) is not acceptance: only `accepted` and
 * `picked-up` mean the dispatcher holds it, and only `picked-up` that work started under it.
 */
export declare const APPROVAL_STATES: readonly [
/** No grant yet: waiting for the owner. */
"pending", 
/** The last grant read was refused (its reason says why); a new one is needed. */
"rejected", 
/** The last grant read was kept for later (another grant is live, or it is not yet valid). */
"deferred", 
/** The dispatcher holds a grant for this job, and nothing has started under it yet. */
"accepted", 
/** Work started under the grant. */
"picked-up", 
/** The grant's time ran out. */
"expired", 
/** The grant no longer covers what would run (a changed or unbound policy, a revoked grant). */
"reapproval-required", 
/** The job is finished; nothing is approved any more. */
"closed"];
export type ApprovalState = (typeof APPROVAL_STATES)[number];
export declare function approvalOf(input: {
    terminal: boolean;
    reason: string | null;
    authorization: {
        expiresAt: string;
        launchesUsed: number;
    } | null;
    policy: Record<string, "approved" | "changed" | "unbound"> | null;
    grants: readonly GrantReceipt[];
    now: number;
}): {
    state: ApprovalState;
    reason: string | null;
};
