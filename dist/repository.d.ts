export interface GitResult {
    readonly status: number | null;
    readonly stdout: string;
}
export type GitRunner = (args: readonly string[]) => GitResult;
export interface StagedChange {
    readonly path: string;
    readonly status: "A" | "M" | "D" | "R" | "C";
    readonly renamedFrom?: string;
}
export interface WalkOptions {
    /** Directory names never entered, anywhere. */
    readonly ignoreDirectories: readonly string[];
    /** Directory names skipped as archived. */
    readonly archiveDirectories: readonly string[];
}
/** Largest file a rule reads as text; larger files are treated as unreadable. */
export declare const MAX_TEXT_BYTES: number;
export interface Repository {
    readonly root: string;
    /** `root` with symlinks resolved; external tools (Cargo) report canonical paths. */
    readonly realRoot: string;
    /** Files (not directories, not symlinks) under each project-relative prefix, sorted. */
    walk(prefixes: readonly string[], options: WalkOptions): string[];
    exists(relPath: string): boolean;
    isDirectory(relPath: string): boolean;
    /** Immediate entries of a directory (names), or [] when it is not one. */
    list(relPath: string): {
        name: string;
        directory: boolean;
        file: boolean;
    }[];
    readText(relPath: string): string | undefined;
    readBytes(relPath: string): Uint8Array | undefined;
    size(relPath: string): number | undefined;
    sha256(relPath: string): string | undefined;
    /** `git ls-files`; empty when Git is unavailable (see `gitAvailable`). */
    tracked(): readonly string[];
    /** `git diff --cached`; empty when Git is unavailable. */
    staged(): readonly StagedChange[];
    /** Every path some commit deleted (read lazily, once). */
    deleted(): readonly string[];
    gitAvailable(): boolean;
    /** `true` for a shallow clone; undefined when Git cannot say. */
    isShallow(): boolean | undefined;
    /** The commit a ref names (`git rev-parse --verify <ref>^{commit}`); undefined when it has none. */
    resolveCommit(ref: string): string | undefined;
    /** Every commit reachable from `commit` (`git rev-list`); undefined when Git fails. */
    ancestorsOf(commit: string): ReadonlySet<string> | undefined;
    /**
     * Object metadata at each `<commit>:<path>` from one `git cat-file --batch-check`, read before
     * any content so sizes can be bounded first. `null` where Git has no such object.
     */
    objectInfo(specs: readonly BlobSpec[]): (ObjectInfo | null)[] | undefined;
    /**
     * Length and SHA-256 of each `<commit>:<path>` blob from one `git cat-file --batch` whose output
     * may not exceed `maxOutputBytes`; contents are hashed and dropped, never returned. `null` where
     * there is no blob; undefined when the read failed, overran the budget or was malformed.
     */
    blobDigests(specs: readonly BlobSpec[], maxOutputBytes: number): (BlobDigest | null)[] | undefined;
}
export interface BlobSpec {
    readonly commit: string;
    readonly path: string;
}
export interface ObjectInfo {
    readonly type: string;
    readonly size: number;
}
export interface BlobDigest {
    readonly size: number;
    readonly sha256: string;
}
/**
 * Git object access that needs binary-safe stdin/stdout; injectable so tests and hosts can
 * control it. Callers validate both spec fields first: the batch protocol is line based.
 */
export interface ObjectReader {
    info(specs: readonly BlobSpec[]): (ObjectInfo | null)[] | undefined;
    digests(specs: readonly BlobSpec[], maxOutputBytes: number): (BlobDigest | null)[] | undefined;
}
export declare function defaultObjectReader(root: string): ObjectReader;
/** Parses `--batch-check=%(objecttype) %(objectsize)` output; `<spec> missing` lines are `null`. */
export declare function parseBatchCheck(out: string, count: number): (ObjectInfo | null)[] | undefined;
/**
 * Hashes `git cat-file --batch` output (`<oid> <type> <size>\n<bytes>\n` or `<spec> missing\n`)
 * without copying contents. Truncated or malformed output is undefined, never a partial answer.
 */
export declare function digestCatFileBatch(out: Uint8Array, count: number): (BlobDigest | null)[] | undefined;
/**
 * Blob contents by object id, for the security engine's commit and index snapshots: sizes from
 * one `git cat-file --batch-check`, contents from `git cat-file --batch` in bounded chunks. One
 * process per chunk instead of two per file.
 */
export interface BlobReader {
    /** Object sizes; `null` for a missing object; undefined when Git failed. */
    sizes(shas: readonly string[]): (number | null)[] | undefined;
    /** Contents of each blob; undefined when Git failed or the output was malformed. */
    contents(shas: readonly string[]): Map<string, Uint8Array> | undefined;
}
export declare function defaultBlobReader(root: string): BlobReader;
export declare function defaultGitRunner(root: string): GitRunner;
/** Parses `git diff --cached --name-status -M -z`. */
export declare function parseStaged(stdout: string): StagedChange[];
export interface RepositoryOptions {
    readonly git?: GitRunner;
    /** Overrides `git diff --cached` (tests, or a host that already knows the change). */
    readonly staged?: readonly StagedChange[];
    /** Overrides how archived objects are read (tests, or a host with its own object store). */
    readonly objects?: ObjectReader;
}
export declare function openRepository(root: string, options?: RepositoryOptions): Repository;
