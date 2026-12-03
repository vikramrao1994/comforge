/**
 * The artifact transport's only network path. Trust boundary:
 * - requests go to a fixed set of GitHub origins; the URL of every request is built by this
 *   package from fixed templates, never taken from a caller or from text read back from GitHub,
 *   except attachment URLs, which must match GitHub's one attachment spelling;
 * - redirects are followed by hand, at most `MAX_REDIRECTS`, and only to GitHub's documented
 *   download hosts; the token is sent to the first origin only and never to a redirect target
 *   (signed download URLs carry their own short-lived authorization);
 * - bodies are read with a byte bound and hashed while streaming; nothing is buffered past the
 *   limit and nothing is executed, rendered or decompressed.
 */
export declare class ArtifactError extends Error {
    readonly code: ArtifactErrorCode;
    readonly detail: Record<string, unknown>;
    constructor(code: ArtifactErrorCode, message: string, detail?: Record<string, unknown>);
}
export declare const ARTIFACT_ERROR_CODES: readonly ["invalid-input", "unsafe-name", "denied-type", "too-large", "not-found", "unauthorized", "forbidden", "unapproved-host", "integrity", "expired", "revoked", "conflict", "unsupported", "rate-limited", "network", "uncertain"];
export type ArtifactErrorCode = (typeof ARTIFACT_ERROR_CODES)[number];
export interface HttpOptions {
    token: () => Promise<string>;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    userAgent?: string;
}
export interface Downloaded {
    bytes: Uint8Array;
    sha256: string;
    contentType: string | null;
}
export interface GitHubHttp {
    json(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, apiVersion?: string, 
    /** Default `application/vnd.github+json`; `application/vnd.github.full+json` adds `body_html`. */
    accept?: string): Promise<unknown>;
    upload(path: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
    download(url: string, maxBytes: number, accept?: string): Promise<Downloaded>;
}
export declare function createGitHubHttp(options: HttpOptions): GitHubHttp;
