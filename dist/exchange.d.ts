import { type GitHubHttp } from "./http.ts";
import { type ArtifactManifest, type Association, type ProviderId, type Purpose } from "./manifest.ts";
import { type TransferPolicy } from "./policy.ts";
import { type Provider } from "./providers.ts";
import { type UnmanagedAttachment } from "./references.ts";
export interface Target {
    kind: Association["kind"];
    number: number;
}
export interface ThreadComment {
    id: number;
    author: string;
    body: string;
    createdAt: string;
    /** Set when GitHub reports the comment was edited after it was created. */
    updatedAt?: string;
}
/** Reads a thread: the issue or pull request description and its conversation comments. */
export interface ThreadReader {
    description(target: Target): Promise<{
        author: string;
        body: string;
    }>;
    comments(target: Target): Promise<ThreadComment[]>;
}
/**
 * A file to upload as a native attachment, referenced in the body as `./<as>`. The bytes are the
 * ones that were hashed, so what is uploaded is what the manifest describes.
 */
export interface AttachFile {
    bytes: Uint8Array;
    as: string;
}
/** Posts one comment. `attach` lists files to upload as native attachments (GitHub CLI only). */
export interface Commenter {
    readonly supportsAttachments: boolean;
    comment(target: Target, body: string, attach: readonly AttachFile[]): Promise<{
        id: number;
    } | null>;
}
/** Structurally a `@comforge/ledger` ledger: a durable write-ahead record per publication. */
export interface Journal {
    get(operationId: string): Promise<JournalRecord | null>;
    create(record: JournalRecord): Promise<boolean>;
    replace(operationId: string, expectedVersion: number, next: JournalRecord): Promise<boolean>;
}
export interface JournalRecord {
    operationId: string;
    version: number;
    state: "storing" | "commenting" | "published";
    commentId: number | null;
    manifests: string[];
}
export interface ExchangeOptions {
    /** `owner/name`. */
    repository: string;
    providers: Partial<Record<ProviderId, Provider>>;
    thread: ThreadReader;
    commenter: Commenter;
    /** The login this credential acts as: it publishes, and its own markers are trusted. */
    viewer: string;
    /** Other logins whose markers are trusted. Every other author's marker is reported untrusted. */
    trustedPublishers?: readonly string[];
    policy?: TransferPolicy;
    clock?: () => Date;
    journal?: Journal;
}
export interface FileInput {
    filename: string;
    bytes: Uint8Array;
}
export interface AttachInput {
    target: Target;
    files: readonly FileInput[];
    purpose: Purpose;
    commit?: string | null;
    note?: string;
    expiresAt?: string | null;
    supersedes?: string | null;
    /** Native first by default; `false` stores everything as release assets or local objects. */
    native?: boolean;
    /**
     * Store every file where deleting it deletes the bytes (never a native attachment, which no
     * documented API deletes). Implied by `expiresAt`: an expiry must be enforceable.
     */
    deletable?: boolean;
    /** Release assets: `writers` (draft release, push access; default) or `readers` (prerelease, read access). */
    audience?: "writers" | "readers";
    execute: boolean;
}
export interface PlannedFile {
    id: string;
    filename: string;
    mime: string;
    bytes: number;
    sha256: string;
    provider: ProviderId;
    presentation: "image" | "text" | "download";
    mismatch: boolean;
    /** Who can read the bytes on GitHub (see `ArtifactManifest.access`). */
    access: "repository" | "writers" | "local";
    /** Whether revoking deletes the bytes, or only withdraws the reference. */
    deletable: boolean;
}
export type AttachResult = {
    action: "plan";
    operation: string;
    files: PlannedFile[];
} | {
    action: "created" | "replayed";
    operation: string;
    commentId: number;
    manifests: ArtifactManifest[];
};
export interface Listed {
    manifest: ArtifactManifest;
    commentId: number;
    author: string;
    /** The marker's author is the viewer or a trusted publisher, and the marker's publisher claim matches. */
    trusted: boolean;
    expired: boolean;
    superseded: boolean;
    revoked: boolean;
    /** Why `trusted` is false: author, edited, thread, publisher or operation; null when trusted. */
    untrustedReason: string | null;
}
export interface Listing {
    target: Target;
    artifacts: Listed[];
    unmanaged: (UnmanagedAttachment & {
        source: "description" | number;
        author: string;
    })[];
    invalidMarkers: number;
}
export interface Retrieved {
    manifest: ArtifactManifest;
    bytes: Uint8Array;
    presentation: "image" | "text" | "download";
}
export declare function createExchange(options: ExchangeOptions): {
    plan: (input: AttachInput) => {
        files: PlannedFile[];
        op: string;
    };
    attach: (input: AttachInput) => Promise<AttachResult>;
    list: (target: Target) => Promise<Listing>;
    get: (target: Target, id: string, opts?: {
        maxBytes?: number;
        allowUntrusted?: boolean;
    }) => Promise<Retrieved>;
    verify: (target: Target, id: string) => Promise<{
        id: string;
        verified: true;
        bytes: number;
        sha256: string;
        code?: undefined;
        reason?: undefined;
    } | {
        bytes?: undefined;
        sha256?: undefined;
        id: string;
        verified: false;
        code: "conflict" | "denied-type" | "expired" | "forbidden" | "integrity" | "invalid-input" | "network" | "not-found" | "rate-limited" | "revoked" | "too-large" | "unapproved-host" | "unauthorized" | "uncertain" | "unsafe-name" | "unsupported";
        reason: string;
    }>;
    pull: (target: Target, dir: string, ids?: readonly string[]) => Promise<{
        id: string;
        file: string | null;
        verified: boolean;
        code?: string;
        reason?: string;
    }[]>;
    revoke: (target: Target, id: string, execute: boolean) => Promise<{
        bytes?: undefined;
        id: string;
        action: "plan";
        provider: "github-attachment" | "github-issue-artifact" | "github-release-asset" | "local";
        reference?: undefined;
    } | {
        provider?: undefined;
        id: string;
        action: "revoked";
        reference: "withdrawn";
        bytes: string;
    }>;
    prune: (target: Target, execute: boolean) => Promise<({
        bytes?: undefined;
        id: string;
        action: "plan";
        provider: "github-attachment" | "github-issue-artifact" | "github-release-asset" | "local";
        reference?: undefined;
    } | {
        provider?: undefined;
        id: string;
        action: "revoked";
        reference: "withdrawn";
        bytes: string;
    })[]>;
    getUnmanaged: (http: GitHubHttp, url: string, maxBytes?: number) => Promise<{
        url: string;
        bytes: Uint8Array<ArrayBufferLike>;
        sha256: string;
        contentType: string | null;
    }>;
};
export type Exchange = ReturnType<typeof createExchange>;
export declare function createGitHubThread(http: GitHubHttp, repository: string): ThreadReader & Commenter;
export type RunCommand = (cmd: string, args: readonly string[]) => Promise<{
    status: number;
    stdout: string;
    stderr: string;
}>;
/**
 * Posts through the GitHub CLI so images and videos become native attachments (`--attach`, the
 * documented interface). The body is passed as a file; arguments are an argv array, never a
 * shell string. Requires gh 2.99.0 or later.
 */
export declare function createGhCommenter(run: RunCommand, repository: string): Commenter;
