import type { GitState } from "./contracts.ts";
import type { KnowledgePolicy } from "./policy.ts";
import { type HeadState } from "./repository.ts";
export type ExclusionReason = "not-markdown" | "outside-allowlist" | "excluded-directory" | "generated" | "environment-file" | "invalid-path" | "symlink" | "not-a-file" | "oversized" | "unreadable" | "deleted-in-worktree";
export interface Candidate {
    path: string;
    bytes: Uint8Array;
    contentOid: string;
    headOid: string | null;
    gitState: GitState;
    isArchive: boolean;
}
export interface Snapshot {
    head: HeadState;
    candidates: Candidate[];
    exclusions: Record<string, number>;
    /** Stable digest of (head, paths, oids, states): equal digests mean nothing to index. */
    digest: string;
}
/** Rejects absolute paths, traversal, control characters and backslashes. */
export declare function isSafeRelativePath(p: string): boolean;
/** The allowlist predicate. Returns null when eligible, else the exclusion reason. */
export declare function classifyPath(p: string, policy: KnowledgePolicy): ExclusionReason | null;
export declare function isArchivePath(p: string, policy: KnowledgePolicy): boolean;
export declare function scanRepository(root: string, policy: KnowledgePolicy): Snapshot;
