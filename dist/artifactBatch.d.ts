import { type Authorized } from "./authorization.ts";
import type { ComforgeConfig } from "./config.ts";
import type { Repository } from "./repository.ts";
import type { Runtime } from "./runtime.ts";
/** An attachment's destination (structurally `@comforge/artifacts`' `Target`). */
export interface BatchTarget {
    kind: "issue" | "pull-request";
    number: number;
}
/** One planned file, as the exchange's dry run reports it (its `PlannedFile`). */
export interface BatchFile {
    id: string;
    filename: string;
    mime: string;
    bytes: number;
    sha256: string;
    provider: string;
    access: string;
    deletable: boolean;
}
/** The schema of the digest a `publish-artifacts` grant binds (`batch`). */
export declare const ARTIFACT_BATCH_SCHEMA = "comforge-artifact-batch/v1";
/**
 * The digest of one exact attachment: destination, operation, publication options and every
 * planned file (name, type, size, SHA-256, storage and visibility). Recomputed from the plan at
 * execution, so changed bytes, an added file or a different storage is a different batch.
 */
export declare function artifactBatchDigest(repository: string, target: BatchTarget, request: {
    purpose: string;
    commit: string | null;
    note?: string | undefined;
    expiresAt: string | null;
    supersedes: string | null;
    native: boolean;
    deletable: boolean;
    audience: "writers" | "readers";
}, plan: {
    operation: string;
    files: readonly BatchFile[];
}): string;
/**
 * The owner-grant side of an attachment: verified live state for `publish-artifacts`. An issue
 * target must be a published, unmodified specification; a pull request must be open and on the
 * branch of the grant's ticket, whose specification issue is verified the same way. A dry run
 * returns the unsigned template; an execution returns the spent authorization.
 */
export declare function artifactAttachGrant(rt: Runtime, repo: Repository | null, trusted: ComforgeConfig, target: BatchTarget, batch: string, options: {
    execute: boolean;
    grantFile?: string;
}): Promise<{
    template?: Record<string, unknown> | null;
    authorization?: Authorized;
    reason?: string;
}>;
