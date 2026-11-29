/**
 * The line between reading and citing. A working-tree index is allowed to show modified,
 * staged and untracked documents, because that is what an author needs; none of that text
 * is committed, so none of it may stand as verified evidence in a report or a completion.
 */
import { type DocumentProvenance, type Freshness } from "./contracts.ts";
export declare class NotCommittedEvidenceError extends Error {
    readonly reason: "working-tree-content" | "index-not-current";
    readonly path: string;
    constructor(reason: "working-tree-content" | "index-not-current", path: string);
}
/** True only for committed content answered from an index that vouches for its revision. */
export declare function isCommittedEvidence(document: Pick<DocumentProvenance, "committed">, freshness: Pick<Freshness, "status" | "indexedHead">): boolean;
/** Returns the `{ path, commit }` a completion may cite, or throws with the reason. */
export declare function assertCommittedEvidence(document: Pick<DocumentProvenance, "committed" | "path">, freshness: Pick<Freshness, "status" | "indexedHead">): {
    path: string;
    commit: string;
};
