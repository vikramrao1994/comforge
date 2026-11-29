export declare class GitUnavailableError extends Error {
    constructor(message: string);
}
export declare function runGit(cwd: string, args: string[], maxBuffer?: number): string;
export interface RepositoryIdentity {
    /** Realpath of the worktree's top-level directory. */
    root: string;
    /** Realpath of this worktree's git dir (differs per linked worktree). */
    worktreeGitDir: string;
    /** Realpath of the shared git dir (same for every worktree of one repository). */
    commonGitDir: string;
}
export interface HeadState {
    head: string | null;
    branch: string | null;
    detached: boolean;
}
/**
 * Resolve the worktree containing `startDir`. Throws when `startDir` is not inside a
 * Git worktree — there is no cwd fallback.
 */
export declare function resolveRepository(startDir: string): RepositoryIdentity;
export declare function readHead(root: string): HeadState;
/** `path → blob oid` for every entry of HEAD's tree under the pathspecs. */
export declare function listHeadBlobs(root: string, head: string | null, pathspecs: string[]): Map<string, string>;
/** Paths tracked in the git index (staged view) under the pathspecs. */
export declare function listIndexedPaths(root: string, pathspecs: string[]): string[];
/** Untracked, not-ignored paths under the pathspecs (respects .gitignore). */
export declare function listUntrackedPaths(root: string, pathspecs: string[]): string[];
/**
 * Last commit touching each path, newest first, in one history walk. Only paths in
 * `wanted` are recorded. Used when HEAD changes, never per query.
 */
export declare function listLastCommits(root: string, head: string | null, pathspecs: string[], wanted: ReadonlySet<string>): Map<string, {
    oid: string;
    date: string;
}>;
/** Git's blob id for `bytes` (sha1 of "blob <len>\0" + content). */
export declare function gitBlobOid(bytes: Uint8Array): string;
