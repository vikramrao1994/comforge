import { type Runtime } from "../runtime.ts";
import { type FileDigests, type PathClass, type TddPolicy } from "./policy.ts";
/** `sha256:<hex>`, `symlink:<hex of the link target>`, `deleted`, or `other` (a directory, a submodule). */
export declare function digestFile(root: string, rel: string): string;
/** Every file Git would see: tracked (even if deleted on disk) and untracked-but-not-ignored. */
export declare function listFiles(rt: Runtime, root: string): string[];
/** Files that differ from `commit` on disk: modified, staged, deleted, renamed or untracked. */
export declare function changedSince(rt: Runtime, root: string, commit: string): string[];
/** Digests of the changed files of one class (for example production) since `commit`. */
export declare function changedOfClass(rt: Runtime, root: string, commit: string, policy: TddPolicy, classes: readonly PathClass[]): FileDigests;
/** Digests of every test, support and runner configuration file. */
export declare function protectedFiles(rt: Runtime, root: string, policy: TddPolicy): FileDigests;
/**
 * The state of the whole checkout as one digest: the HEAD commit plus the digest of every file
 * that differs from it. Two equal digests mean the same files on disk (for Git-visible files).
 */
export declare function workspaceDigest(rt: Runtime, root: string): {
    head: string;
    digest: string;
};
/** Files that differ from `commit`, each marked deleted when it is no longer on disk. */
export declare function changedWithState(rt: Runtime, root: string, commit: string): {
    path: string;
    deleted: boolean;
}[];
/** Trusted runner files (`workflow.tdd.runner.trustedFiles`) that differ from `base`. */
export declare function runnerFilesChanged(rt: Runtime, root: string, base: string, policy: TddPolicy): string[];
/**
 * What `verify` judges the TDD evidence against, on a clean checkout at the commit being verified:
 * the protected files now, and the production files that differ from the initiative's base.
 */
export declare function finalFacts(rt: Runtime, checkout: string, base: string, policy: TddPolicy): {
    protectedNow: FileDigests;
    production: FileDigests;
    runnerChanged: string[];
};
