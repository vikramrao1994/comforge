/** The repository's Git directory shared by its worktrees, found without running git. */
export declare function gitCommonDir(start: string): string | null;
/** The working tree root above `start` (the directory holding `.git`), found without running git. */
export declare function worktreeRoot(start: string): string | null;
