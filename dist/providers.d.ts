import { type GitHubHttp } from "./http.ts";
import { type ProviderId, type StorageRef } from "./manifest.ts";
import type { Classification } from "./policy.ts";
/**
 * Where bytes live. A provider stores and returns opaque bytes; it never decides who may read them
 * (the repository's own permissions do, for every GitHub provider) and never interprets them.
 */
export interface StoreInput {
    /** Release assets only: who may read them (default `writers`). */
    audience?: ReleaseAudience;
    id: string;
    filename: string;
    mime: string;
    bytes: Uint8Array;
    sha256: string;
    issue: number;
}
/**
 * The artifact a revocation is for. A provider deletes only storage that is provably this
 * artifact's own (its own name in its own place), never whatever a manifest happens to point at.
 */
export interface RevokeOwner {
    id: string;
    filename: string;
    sha256: string;
    target: {
        kind: "issue" | "pull-request";
        number: number;
    };
}
export interface Provider {
    readonly id: ProviderId;
    /** Stores bytes and returns where they are; storing the same bytes again returns the same place. */
    put?(input: StoreInput): Promise<StorageRef>;
    /** `commentId`: the comment that references the artifact (attachments read through it). */
    get(ref: StorageRef, maxBytes: number, context?: {
        commentId: number | null;
    }): Promise<Uint8Array>;
    /** Removes the stored bytes. `unsupported` when the provider has no documented delete. */
    revoke(ref: StorageRef, owner: RevokeOwner): Promise<"revoked" | "already-gone" | "unsupported">;
    /**
     * Where a person with access opens the stored file in a browser: a durable GitHub URL, never a
     * signed or expiring one, so a comment can carry it. Null when there is none (local storage).
     */
    link?(ref: StorageRef): Promise<string | null>;
}
/** A browser URL on this repository's GitHub pages, with nothing a Markdown link could break on. */
export declare function isSafeRepoLink(href: string, repo: {
    owner: string;
    name: string;
}): boolean;
/**
 * Which provider stores a file. Native GitHub storage first, where its documented interface
 * carries the format byte-exact; a draft-release asset for everything else.
 * - Raster images and videos: native attachments (the GitHub CLI's documented `--attach`), so a
 *   person sees them inline in the comment. They cannot be deleted through any documented API.
 * - Markdown and HTML documents on an issue: native issue artifacts (versioned, deletable).
 * - Anything else, or when a native path is unavailable: a draft-release asset.
 */
export declare function chooseProvider(c: Classification, filename: string, bytes: number, available: ReadonlySet<ProviderId>): ProviderId;
/** GitHub's documented attachment limit for images (10 MB); videos above it are stored as assets. */
export declare const ATTACHMENT_MAX_BYTES: number;
/** Undocumented by GitHub; kept well below a comment-sized body until measured otherwise. */
export declare const ISSUE_ARTIFACT_MAX_BYTES: number;
/** A content-addressed directory for local workflows and tests: no network, no account. */
export declare function createLocalProvider(root: string): Provider;
interface Repo {
    owner: string;
    name: string;
}
/** Release asset names GitHub keeps verbatim: ASCII letters, digits, dot, dash, underscore. */
/** An issue artifact's name: the artifact id, then the filename without characters GitHub refuses. */
export declare function issueArtifactName(id: string, filename: string): string;
export declare function assetName(id: string, filename: string): string;
/** Who may read a release-asset artifact on GitHub. */
export type ReleaseAudience = "writers" | "readers";
/**
 * Arbitrary binaries as release assets, in one of two Comforge releases:
 * - `writers` (default): a **draft** release. GitHub shows drafts and their assets only to people
 *   and tokens with push access (`contents: write`); a read-only collaborator or read-only token is
 *   refused (measured: 403 on the asset). Narrowest; creates no tag and fires no event.
 * - `readers`: a **published prerelease** (`make_latest: false`). Readable by anyone who can read
 *   the repository, with `contents: read`. Creating it once creates its tag and fires GitHub's
 *   `release` events for repositories that listen to them.
 * Assets in both are deletable, so revocation deletes the bytes.
 */
export declare function createReleaseAssetProvider(http: GitHubHttp, repo: Repo, tags?: {
    writers?: string;
    readers?: string;
}): Provider;
/**
 * Markdown and HTML documents as GitHub issue artifacts (public preview, REST
 * `/issues/{n}/artifacts`). Bodies round-trip byte-exact (CRLF, trailing space and emoji tested);
 * every edit is a version, and each version is addressable, so a manifest names the exact version.
 */
export declare function createIssueArtifactProvider(http: GitHubHttp, repo: Repo): Provider;
/**
 * Native attachments, read side. Upload happens when the GitHub CLI creates the comment
 * (`--attach`), because GitHub documents no upload API of its own; this package never calls the
 * CLI's upload endpoint directly.
 *
 * Reading: a user token reads the attachment URL directly. GitHub App installation tokens are
 * refused there whatever their permissions (measured: 404 with contents read or write), so the
 * fallback reads the comment that references it as `application/vnd.github.full+json` and follows
 * the short-lived signed image URL GitHub renders into `body_html`. That needs only read access to
 * the comment; nothing is broadened. Videos are not rendered that way, so an App-token reader gets
 * a clear refusal for them.
 *
 * No documented API deletes an attachment: `revoke` reports `unsupported`, and the bytes stay
 * reachable to people with repository read access who hold the URL.
 */
export declare function createAttachmentProvider(http: GitHubHttp, repo?: Repo): Provider;
export {};
