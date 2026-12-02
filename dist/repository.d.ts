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
}
export declare function defaultGitRunner(root: string): GitRunner;
/** Parses `git diff --cached --name-status -M -z`. */
export declare function parseStaged(stdout: string): StagedChange[];
export interface RepositoryOptions {
    readonly git?: GitRunner;
    /** Overrides `git diff --cached` (tests, or a host that already knows the change). */
    readonly staged?: readonly StagedChange[];
}
export declare function openRepository(root: string, options?: RepositoryOptions): Repository;
