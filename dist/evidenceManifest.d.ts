/**
 * Evidence manifests: a committed record of files removed from the working tree whose original
 * bytes stay recoverable from Git, and the verification that lets a document keep citing them.
 *
 * Trust boundary: a manifest is repository data and may be wrong or hostile. An entry counts as
 * evidence only after its bytes were read from Git at the exact recorded commit and path, its
 * length and SHA-256 match, and that commit is reachable from HEAD. Membership in a manifest, a
 * plausible hash or some other ref proves nothing. When Git cannot answer (unavailable, shallow
 * history, a failed read) the result is `incomplete`, never verified. Nothing here fetches,
 * writes or restores: recovery instructions are printed, never executed.
 */
import { z } from "zod";
import type { Repository } from "./repository.ts";
export declare const EVIDENCE_MANIFEST_SCHEMA = "comforge-evidence-manifest/v1";
/** Largest original an entry may name; larger evidence belongs in a separate, reviewed store. */
export declare const MAX_EVIDENCE_BYTES: number;
export declare const EvidenceManifestEntry: z.ZodObject<{
    path: z.ZodString;
    commit: z.ZodString;
    sha256: z.ZodString;
    bytes: z.ZodNumber;
    kind: z.ZodString;
    retention: z.ZodEnum<{
        archived: "archived";
        duplicate: "duplicate";
        ephemeral: "ephemeral";
    }>;
    report: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const EvidenceManifest: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-evidence-manifest/v1">;
    batch: z.ZodString;
    entries: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        commit: z.ZodString;
        sha256: z.ZodString;
        bytes: z.ZodNumber;
        kind: z.ZodString;
        retention: z.ZodEnum<{
            archived: "archived";
            duplicate: "duplicate";
            ephemeral: "ephemeral";
        }>;
        report: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type EvidenceManifestEntry = z.infer<typeof EvidenceManifestEntry>;
export type EvidenceManifest = z.infer<typeof EvidenceManifest>;
/** The one canonical serialization: fixed key order, entries sorted by path, 2-space JSON. */
export declare function serializeEvidenceManifest(manifest: EvidenceManifest): string;
export type ManifestProblemCode = "manifest-unreadable" | "manifest-malformed" | "manifest-noncanonical" | "manifest-conflict" | "entry-outside-roots" | "entry-still-present" | "entry-unrecoverable" | "entry-mismatch" | "entry-unreachable" | "entry-not-retained";
export interface ManifestProblem {
    readonly code: ManifestProblemCode;
    /** The manifest file the problem is in. */
    readonly manifest: string;
    /** The entry path, for entry-level problems. */
    readonly entry?: string;
    readonly message: string;
}
export type EntryState = "verified" | "failed" | "unverified";
/**
 * Which history an archived commit must be reachable from.
 * - `"head"`: local only. A commit on a feature branch passes and can later be lost by a squash or
 *   rebase merge plus branch deletion; use it for local checks, not for durable archives.
 * - `{ remote, branch }`: durable. The commit must be an ancestor of the retained base, read from
 *   the local remote-tracking ref `refs/remotes/<remote>/<branch>` (or a trusted caller-supplied
 *   immutable `retainedBase`). If that anchor cannot be resolved the result is incomplete; it never
 *   falls back to HEAD.
 */
export type ArchiveAnchor = "head" | {
    readonly remote: string;
    readonly branch: string;
};
export interface ArchiveLimits {
    /** Largest single object verified. Default 64 MiB. */
    readonly objectBytes: number;
    /** Largest `git cat-file --batch` output held at once. Default 64 MiB. */
    readonly batchBytes: number;
    /** Total content read per verification. Default 1 GiB. */
    readonly totalBytes: number;
}
export declare const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits;
export interface VerifyOptions {
    readonly anchor: ArchiveAnchor;
    /** A trusted, immutable retained-base commit from the caller; overrides the ref of a durable anchor. */
    readonly retainedBase?: string;
    readonly limits?: Partial<ArchiveLimits>;
}
export declare const isSafeRefPart: (value: string) => boolean;
export interface ManifestVerification {
    /** Every entry path across the manifests, with its state; conflicting paths are `failed`. */
    readonly entries: ReadonlyMap<string, {
        manifest: string;
        state: EntryState;
    }>;
    readonly problems: readonly ManifestProblem[];
    /** Why some entries could not be verified; non-empty means the result is incomplete. */
    readonly reasons: readonly string[];
}
/**
 * Verifies every entry of the given manifests against Git. `roots` bounds where an entry may
 * point: an entry outside every root is refused, so a manifest cannot vouch for arbitrary paths.
 */
export declare function verifyEvidenceManifests(repo: Repository, manifests: readonly string[], roots: readonly string[], options: VerifyOptions): ManifestVerification;
