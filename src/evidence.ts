/**
 * The line between reading and citing. A working-tree index is allowed to show modified,
 * staged and untracked documents, because that is what an author needs; none of that text
 * is committed, so none of it may stand as verified evidence in a report or a completion.
 */
import { type DocumentProvenance, EVIDENCE_FRESHNESS, type Freshness } from "./contracts.ts";

export class NotCommittedEvidenceError extends Error {
  readonly reason: "working-tree-content" | "index-not-current";
  readonly path: string;
  constructor(reason: "working-tree-content" | "index-not-current", path: string) {
    super(`${path} cannot be cited as committed evidence: ${reason}`);
    this.name = "NotCommittedEvidenceError";
    this.reason = reason;
    this.path = path;
  }
}

/** True only for committed content answered from an index that vouches for its revision. */
export function isCommittedEvidence(
  document: Pick<DocumentProvenance, "committed">,
  freshness: Pick<Freshness, "status" | "indexedHead">,
): boolean {
  return (
    document.committed &&
    freshness.indexedHead !== null &&
    EVIDENCE_FRESHNESS.includes(freshness.status)
  );
}

/** Returns the `{ path, commit }` a completion may cite, or throws with the reason. */
export function assertCommittedEvidence(
  document: Pick<DocumentProvenance, "committed" | "path">,
  freshness: Pick<Freshness, "status" | "indexedHead">,
): { path: string; commit: string } {
  if (!document.committed)
    throw new NotCommittedEvidenceError("working-tree-content", document.path);
  if (freshness.indexedHead === null || !EVIDENCE_FRESHNESS.includes(freshness.status))
    throw new NotCommittedEvidenceError("index-not-current", document.path);
  return { path: document.path, commit: freshness.indexedHead };
}
