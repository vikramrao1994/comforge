import type { BlobReader, GitRunner, Repository } from "../repository.ts";
export interface FileVersion {
    readonly path: string;
    /** Content as text (binary decoded lossily, `binary` set); absent for a link, too large or unreadable. */
    readonly text?: string;
    readonly symlink?: boolean;
    /** A link's target as stored (never followed). */
    readonly target?: string;
    readonly binary?: boolean;
    readonly tooLarge?: boolean;
    readonly unreadable?: boolean;
}
export interface Snapshot {
    /** The content-addressed identity this snapshot binds to (see `Binding.head`). */
    readonly identity: string;
    /** Files in the snapshot (no links), sorted; bounded by the caller's walk. */
    list(): readonly string[];
    /** `undefined` when the path does not exist in this state. */
    read(path: string): FileVersion | undefined;
    /** Reads many paths' contents at once (one Git process per chunk); `read` then uses them. */
    prefetch?(paths: readonly string[]): void;
}
export interface ChangedPath {
    readonly path: string;
    /** A added, M modified, D deleted, R renamed, T type changed (e.g. file ↔ link). */
    readonly status: "A" | "M" | "D" | "R" | "T";
    readonly from?: string;
    readonly oldMode: string;
    readonly newMode: string;
}
/**
 * Parses `git diff --raw -z -M --no-abbrev`. Copies are treated as additions. Paths that are not
 * contained project-relative paths are counted, never silently dropped.
 */
export declare function parseRawDiff(stdout: string): {
    changes: ChangedPath[];
    unsafe: number;
};
/** `git ls-tree -r -z --full-tree <commit>`; undefined when Git cannot list it. */
export declare function commitSnapshot(git: GitRunner, commit: string, maxBytes: number, blobs?: BlobReader): Snapshot | undefined;
/** The staged index (`git ls-files -s -z`); its identity is the digest of that listing. */
export declare function indexSnapshot(git: GitRunner, maxBytes: number, blobs?: BlobReader): Snapshot | undefined;
/** The working tree: tracked files when Git is available, else a walk; links never followed. */
export declare function worktreeSnapshot(repo: Repository, ignoreDirectories: readonly string[], maxBytes: number): Snapshot;
export declare const EMPTY_SNAPSHOT: Snapshot;
