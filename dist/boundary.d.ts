/**
 * The governed checkout's boundary (issue #175, SEC-01): before an agent is launched in it, no
 * link in it may resolve outside it. A checkout setup that links the primary checkout's `.env`
 * (or anything in the home directory) into the agent's workspace hands the agent what the
 * isolated checkout exists to keep from it, whatever its environment and permission lists say.
 *
 * Reads metadata only: link targets are resolved, never opened, and no file content is read.
 * What it reports is the link's name inside the checkout and the kind of problem, never where
 * the link points. Bounded, and fail-closed when the bound is reached.
 *
 * Not checked, and not claimed: hard links (they cannot be told from a copy), files the setup
 * copied rather than linked, and what a process started later in the checkout does. This is a
 * check on the workspace, not an operating-system sandbox.
 */
export interface BoundaryProblem {
    /** `env-link`: a `.env*` link leaving the checkout; `link-outside`: any other such link. */
    problem: "env-link" | "link-outside" | "unreadable" | "scan-incomplete";
    /** The path inside the checkout (POSIX separators, at most 160 characters). */
    name: string;
}
export interface BoundaryReport {
    ok: boolean;
    problems: BoundaryProblem[];
    /** Entries examined. */
    scanned: number;
    /**
     * 0.4.0 (revision, R2): regular `.env*` files in the checkout, by name (at most 50; templates
     * such as `.env.example` left out). Whether each is committed is the caller's question: one the
     * repository does not track was provisioned into the checkout.
     */
    envFiles: string[];
}
export declare const DEFAULT_MAX_ENTRIES = 200000;
export declare function scanCheckoutBoundary(checkout: string, options?: {
    maxEntries?: number;
}): BoundaryReport;
