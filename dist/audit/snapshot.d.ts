import { type Runtime } from "../runtime.ts";
export interface TreeEntry {
    mode: string;
    sha: string;
    size: number;
}
export interface Snapshot {
    /** The directory the files are in (its real path). */
    readonly dir: string;
    readonly commit: string;
    readonly tree: string;
    readonly entries: ReadonlyMap<string, TreeEntry>;
    /** Regular files, sorted. */
    readonly files: readonly string[];
    /** Files too large to copy (or past the total): a check that needs one is incomplete. */
    readonly skipped: readonly string[];
    /** Whether a path (a file or a directory) exists in the commit. */
    has(p: string): boolean;
    text(p: string): string | null;
    /** This runtime with every process started in the snapshot answered from the repository. */
    runtime: Runtime;
    /** The Git runner the validation engines read facts through. */
    gitRunner(args: readonly string[]): {
        status: number | null;
        stdout: string;
    };
    /**
     * Removes what could run code in a tool (Cargo and toolchain settings) and what looks like a
     * credential file. Called before an analyzer that starts a tool, and before any agent.
     */
    restrict(): readonly string[];
    dispose(): void;
}
export declare const withheld: (p: string) => boolean;
export declare function resolveCommit(rt: Runtime, root: string, ref: string): {
    commit: string;
    tree: string;
};
export declare function readTree(rt: Runtime, root: string, commit: string): Map<string, TreeEntry>;
export declare function openSnapshot(rt: Runtime, root: string, at: {
    commit: string;
    tree: string;
}, options?: {
    parent?: string;
}): Snapshot;
