import { createHash } from "node:crypto";
import { z } from "zod";
import { checkFilename } from "./policy.ts";

/**
 * The artifact manifest: what was exchanged, by whom, bound to which issue, pull request, comment
 * and commit, where its bytes live and how long they may be kept. Bytes are immutable: a change is
 * a new artifact that names the one it supersedes, never an edit of the stored bytes.
 *
 * A manifest is evidence, never authority. Publishing one authorizes nothing (not an
 * implementation, an approval, a merge or a deployment), and every field read back from GitHub is
 * untrusted until `verifyBytes` has matched the bytes against `sha256` and `bytes`.
 */
export const ARTIFACT_MANIFEST_SCHEMA = "comforge-artifact/v1" as const;

export const PURPOSES = ["input", "output", "evidence", "review", "reference"] as const;
export type Purpose = (typeof PURPOSES)[number];

export const PROVIDERS = [
  "github-attachment",
  "github-issue-artifact",
  "github-release-asset",
  "local",
] as const;
export type ProviderId = (typeof PROVIDERS)[number];

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Sha40 = z.string().regex(/^[0-9a-f]{40}$/);
const Positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Iso = z.string().datetime({ offset: true });
/** `owner/name`, GitHub's spelling rules; never a URL or a path. */
export const RepositorySlug = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/)
  .refine((s) => !s.split("/")[1]?.match(/^\.+$/), "not a repository name");
export const ArtifactId = z.string().regex(/^art_[0-9a-f]{24}$/);

export const AssociationSchema = z
  .object({
    kind: z.enum(["issue", "pull-request"]),
    number: Positive,
    /** The comment that carries the reference, once published. */
    commentId: Positive.nullable(),
  })
  .strict();
export type Association = z.infer<typeof AssociationSchema>;

export const StorageRefSchema = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("local"), key: Sha256 }).strict(),
  z
    .object({
      provider: z.literal("github-attachment"),
      /**
       * `https://github.com/user-attachments/assets/<uuid>`, the only accepted spelling. `null` in
       * the comment marker itself: GitHub assigns the URL while the comment is created, so a
       * reader resolves it from the comment's image whose alt text starts with the artifact id.
       */
      url: z
        .string()
        .regex(/^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/)
        .nullable(),
    })
    .strict(),
  z
    .object({
      provider: z.literal("github-issue-artifact"),
      issue: Positive,
      artifactNumber: Positive,
      /** GitHub's version number of these bytes in the artifact's edit history (1 = first saved). */
      version: Positive.nullable(),
    })
    .strict(),
  z
    .object({
      provider: z.literal("github-release-asset"),
      releaseId: Positive,
      assetId: Positive,
      /** `writers`: the draft release (push access); `readers`: the published prerelease. */
      audience: z.enum(["writers", "readers"]).default("writers"),
      name: z.string().min(1).max(255),
    })
    .strict(),
]);
export type StorageRef = z.infer<typeof StorageRefSchema>;

export const ManifestSchema = z
  .object({
    schema: z.literal(ARTIFACT_MANIFEST_SCHEMA),
    id: ArtifactId,
    filename: z.string().min(1).max(255),
    mime: z.string().min(3).max(127),
    bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sha256: Sha256,
    createdAt: Iso,
    /** The GitHub login (or local principal) that published it: a claim checked against the comment author. */
    publisher: z.string().min(1).max(100),
    repository: RepositorySlug,
    association: AssociationSchema,
    commit: Sha40.nullable(),
    purpose: z.enum(PURPOSES),
    storage: StorageRefSchema,
    /**
     * Who can read the stored bytes on GitHub: `repository` (anyone with read access: attachments,
     * issue artifacts, assets of the readers' prerelease), `writers` (push access only: assets of
     * the draft release), `local` (the local store). Set from the storage, never from a request.
     */
    access: z.object({ visibility: z.enum(["repository", "writers", "local"]) }).strict(),
    retention: z.object({ expiresAt: Iso.nullable() }).strict(),
    supersedes: ArtifactId.nullable(),
  })
  .strict();
export type ArtifactManifest = z.infer<typeof ManifestSchema>;

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A stable id scoped to repository, association, purpose and content: the same bytes published
 * twice for the same purpose on the same thread get the same id (deduplication), the same bytes
 * on another thread or repository never collide with it. The filename is part of the identity, so
 * a rename is a new artifact.
 */
export function artifactId(input: {
  repository: string;
  association: { kind: Association["kind"]; number: number };
  purpose: Purpose;
  sha256: string;
  filename: string;
  commit: string | null;
}): string {
  const key = [
    ARTIFACT_MANIFEST_SCHEMA,
    input.repository.toLowerCase(),
    input.association.kind,
    String(input.association.number),
    input.purpose,
    input.sha256,
    input.filename,
    input.commit ?? "-",
  ].join("\n");
  return `art_${sha256Hex(key).slice(0, 24)}`;
}

/**
 * A manifest read back from text. The filename is checked again here, not only on attach: a
 * reader writes files under it, and a marker may have been written by anyone.
 */
export function parseManifest(value: unknown): ArtifactManifest | null {
  const r = ManifestSchema.safeParse(value);
  if (!r.success) return null;
  return checkFilename(r.data.filename).ok && r.data.filename === r.data.filename.normalize("NFC")
    ? r.data
    : null;
}

export type ByteVerdict =
  | { verified: true }
  | {
      verified: false;
      reason: "size-mismatch" | "digest-mismatch";
      actual: { bytes: number; sha256: string };
    };

/** The only way bytes become trusted: their size and SHA-256 equal the manifest's. */
export function verifyBytes(
  manifest: Pick<ArtifactManifest, "bytes" | "sha256">,
  bytes: Uint8Array,
): ByteVerdict {
  const actual = { bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
  if (actual.bytes !== manifest.bytes) return { verified: false, reason: "size-mismatch", actual };
  if (actual.sha256 !== manifest.sha256)
    return { verified: false, reason: "digest-mismatch", actual };
  return { verified: true };
}

/** Whether an artifact's retention has run out at `now`. An artifact without an expiry never expires. */
export function isExpired(manifest: Pick<ArtifactManifest, "retention">, now: Date): boolean {
  const at = manifest.retention.expiresAt;
  return at !== null && Date.parse(at) <= now.getTime();
}
