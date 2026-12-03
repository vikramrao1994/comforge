import { z } from "zod";
/**
 * The artifact manifest: what was exchanged, by whom, bound to which issue, pull request, comment
 * and commit, where its bytes live and how long they may be kept. Bytes are immutable: a change is
 * a new artifact that names the one it supersedes, never an edit of the stored bytes.
 *
 * A manifest is evidence, never authority. Publishing one authorizes nothing (not an
 * implementation, an approval, a merge or a deployment), and every field read back from GitHub is
 * untrusted until `verifyBytes` has matched the bytes against `sha256` and `bytes`.
 */
export declare const ARTIFACT_MANIFEST_SCHEMA: "comforge-artifact/v1";
export declare const PURPOSES: readonly ["input", "output", "evidence", "review", "reference"];
export type Purpose = (typeof PURPOSES)[number];
export declare const PROVIDERS: readonly ["github-attachment", "github-issue-artifact", "github-release-asset", "local"];
export type ProviderId = (typeof PROVIDERS)[number];
/** `owner/name`, GitHub's spelling rules; never a URL or a path. */
export declare const RepositorySlug: z.ZodString;
export declare const ArtifactId: z.ZodString;
export declare const AssociationSchema: z.ZodObject<{
    kind: z.ZodEnum<{
        issue: "issue";
        "pull-request": "pull-request";
    }>;
    number: z.ZodNumber;
    commentId: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>;
export type Association = z.infer<typeof AssociationSchema>;
export declare const StorageRefSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    provider: z.ZodLiteral<"local">;
    key: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    provider: z.ZodLiteral<"github-attachment">;
    url: z.ZodNullable<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    provider: z.ZodLiteral<"github-issue-artifact">;
    issue: z.ZodNumber;
    artifactNumber: z.ZodNumber;
    version: z.ZodNullable<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    provider: z.ZodLiteral<"github-release-asset">;
    releaseId: z.ZodNumber;
    assetId: z.ZodNumber;
    audience: z.ZodDefault<z.ZodEnum<{
        readers: "readers";
        writers: "writers";
    }>>;
    name: z.ZodString;
}, z.core.$strict>], "provider">;
export type StorageRef = z.infer<typeof StorageRefSchema>;
export declare const ManifestSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-artifact/v1">;
    id: z.ZodString;
    filename: z.ZodString;
    mime: z.ZodString;
    bytes: z.ZodNumber;
    sha256: z.ZodString;
    createdAt: z.ZodString;
    publisher: z.ZodString;
    repository: z.ZodString;
    association: z.ZodObject<{
        kind: z.ZodEnum<{
            issue: "issue";
            "pull-request": "pull-request";
        }>;
        number: z.ZodNumber;
        commentId: z.ZodNullable<z.ZodNumber>;
    }, z.core.$strict>;
    commit: z.ZodNullable<z.ZodString>;
    purpose: z.ZodEnum<{
        evidence: "evidence";
        input: "input";
        output: "output";
        reference: "reference";
        review: "review";
    }>;
    storage: z.ZodDiscriminatedUnion<[z.ZodObject<{
        provider: z.ZodLiteral<"local">;
        key: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        provider: z.ZodLiteral<"github-attachment">;
        url: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        provider: z.ZodLiteral<"github-issue-artifact">;
        issue: z.ZodNumber;
        artifactNumber: z.ZodNumber;
        version: z.ZodNullable<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        provider: z.ZodLiteral<"github-release-asset">;
        releaseId: z.ZodNumber;
        assetId: z.ZodNumber;
        audience: z.ZodDefault<z.ZodEnum<{
            readers: "readers";
            writers: "writers";
        }>>;
        name: z.ZodString;
    }, z.core.$strict>], "provider">;
    access: z.ZodObject<{
        visibility: z.ZodEnum<{
            local: "local";
            repository: "repository";
            writers: "writers";
        }>;
    }, z.core.$strict>;
    retention: z.ZodObject<{
        expiresAt: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
    supersedes: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type ArtifactManifest = z.infer<typeof ManifestSchema>;
export declare function sha256Hex(bytes: Uint8Array | string): string;
/**
 * A stable id scoped to repository, association, purpose and content: the same bytes published
 * twice for the same purpose on the same thread get the same id (deduplication), the same bytes
 * on another thread or repository never collide with it. The filename is part of the identity, so
 * a rename is a new artifact.
 */
export declare function artifactId(input: {
    repository: string;
    association: {
        kind: Association["kind"];
        number: number;
    };
    purpose: Purpose;
    sha256: string;
    filename: string;
    commit: string | null;
}): string;
/**
 * A manifest read back from text. The filename is checked again here, not only on attach: a
 * reader writes files under it, and a marker may have been written by anyone.
 */
export declare function parseManifest(value: unknown): ArtifactManifest | null;
export type ByteVerdict = {
    verified: true;
} | {
    verified: false;
    reason: "size-mismatch" | "digest-mismatch";
    actual: {
        bytes: number;
        sha256: string;
    };
};
/** The only way bytes become trusted: their size and SHA-256 equal the manifest's. */
export declare function verifyBytes(manifest: Pick<ArtifactManifest, "bytes" | "sha256">, bytes: Uint8Array): ByteVerdict;
/** Whether an artifact's retention has run out at `now`. An artifact without an expiry never expires. */
export declare function isExpired(manifest: Pick<ArtifactManifest, "retention">, now: Date): boolean;
