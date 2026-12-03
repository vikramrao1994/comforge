import { createHash } from "node:crypto";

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

export class ArtifactError extends Error {
  readonly code: ArtifactErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: ArtifactErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "ArtifactError";
    this.code = code;
    this.detail = detail;
  }
}

export const ARTIFACT_ERROR_CODES = [
  "invalid-input",
  "unsafe-name",
  "denied-type",
  "too-large",
  "not-found",
  "unauthorized",
  "forbidden",
  "unapproved-host",
  "integrity",
  "expired",
  "revoked",
  "conflict",
  "unsupported",
  "rate-limited",
  "network",
  "uncertain",
] as const;
export type ArtifactErrorCode = (typeof ARTIFACT_ERROR_CODES)[number];

const API = "https://api.github.com";
const UPLOADS = "https://uploads.github.com";

/** Hosts GitHub redirects downloads to. Anything else is refused, whatever GitHub answers. */
const DOWNLOAD_HOSTS: readonly RegExp[] = [
  /^release-assets\.githubusercontent\.com$/,
  /^objects\.githubusercontent\.com$/,
  /^private-user-images\.githubusercontent\.com$/,
  /^github-production-user-asset-[0-9a-f]{6}\.s3\.amazonaws\.com$/,
  /^github-production-release-asset-[0-9a-f]{6}\.s3\.amazonaws\.com$/,
];
const MAX_REDIRECTS = 3;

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

function classify(status: number, body: string): ArtifactError {
  if (status === 401) return new ArtifactError("unauthorized", "GitHub refused the credential");
  if (status === 403 && /rate limit/i.test(body))
    return new ArtifactError("rate-limited", "GitHub rate limit");
  if (status === 429) return new ArtifactError("rate-limited", "GitHub throttled the request");
  if (status === 403)
    return new ArtifactError("forbidden", "GitHub refused the operation for this credential");
  if (status === 404)
    return new ArtifactError("not-found", "not found, or not visible to this credential");
  if (status === 409 || status === 422)
    return new ArtifactError("conflict", `GitHub refused the request (${status})`, {
      body: body.slice(0, 500),
    });
  return new ArtifactError("network", `GitHub answered ${status}`);
}

async function readBounded(
  res: Response,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; sha256: string }> {
  const declared = Number(res.headers.get("content-length") ?? "NaN");
  if (Number.isFinite(declared) && declared > maxBytes)
    throw new ArtifactError(
      "too-large",
      `the response is ${declared} bytes; the limit is ${maxBytes}`,
    );
  const hash = createHash("sha256");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(0), sha256: hash.digest("hex") };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ArtifactError("too-large", `the response exceeds ${maxBytes} bytes`);
    }
    hash.update(value);
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.byteLength;
  }
  return { bytes, sha256: hash.digest("hex") };
}

export interface GitHubHttp {
  json(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    apiVersion?: string,
    /** Default `application/vnd.github+json`; `application/vnd.github.full+json` adds `body_html`. */
    accept?: string,
  ): Promise<unknown>;
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
  download(url: string, maxBytes: number, accept?: string): Promise<Downloaded>;
}

const PATH_RE =
  /^\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(issues|releases|pulls)(\/[A-Za-z0-9._/-]*)?(\?[A-Za-z0-9=&%._-]*)?$/;

export function createGitHubHttp(options: HttpOptions): GitHubHttp {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const ua = options.userAgent ?? "comforge-artifacts";
  async function token(): Promise<string> {
    let t: string;
    try {
      t = await options.token();
    } catch {
      throw new ArtifactError("unauthorized", "the token provider failed; nothing was sent");
    }
    if (typeof t !== "string" || !t)
      throw new ArtifactError("unauthorized", "no token; nothing was sent");
    return t;
  }
  async function send(url: URL, init: RequestInit, mayHaveApplied: boolean): Promise<Response> {
    try {
      return await fetchImpl(url, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ArtifactError(
        mayHaveApplied ? "uncertain" : "network",
        `no answer from ${url.host}: ${(e as Error).message}`,
      );
    }
  }
  return {
    async json(
      method,
      path,
      body,
      apiVersion = "2022-11-28",
      accept = "application/vnd.github+json",
    ) {
      if (!/^application\/vnd\.github(\.full)?\+json$/.test(accept))
        throw new ArtifactError("invalid-input", "unsupported media type");
      const pathname = path.split("?")[0] as string;
      if (pathname.split("/").some((seg) => seg === "." || seg === ".." || /%2e/i.test(seg)))
        throw new ArtifactError("invalid-input", "a dot segment in an API path");
      if (!PATH_RE.test(path.split("#")[0] as string))
        throw new ArtifactError("invalid-input", "not a supported API path");
      const url = new URL(`${API}${path}`);
      if (url.origin !== API) throw new ArtifactError("unapproved-host", "unapproved origin");
      const res = await send(
        url,
        {
          method,
          headers: {
            authorization: `Bearer ${await token()}`,
            accept,
            "x-github-api-version": apiVersion,
            "user-agent": ua,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        method !== "GET",
      );
      const text = new TextDecoder().decode((await readBounded(res, 20 * 1024 * 1024)).bytes);
      if (res.status === 204) return null;
      if (res.status >= 300) {
        if (method !== "GET" && res.status >= 500)
          throw new ArtifactError(
            "uncertain",
            `GitHub answered ${res.status}; the write may have applied`,
          );
        throw classify(res.status, text);
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new ArtifactError(
          method === "GET" ? "network" : "uncertain",
          "GitHub answered with unreadable JSON",
        );
      }
    },
    async upload(path, bytes, contentType) {
      if (
        !/^\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/releases\/[0-9]+\/assets\?name=[A-Za-z0-9._%-]+$/.test(
          path,
        )
      )
        throw new ArtifactError("invalid-input", "not a supported upload path");
      const url = new URL(`${UPLOADS}${path}`);
      const res = await send(
        url,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${await token()}`,
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            "user-agent": ua,
            "content-type": contentType,
            "content-length": String(bytes.byteLength),
          },
          body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
        },
        true,
      );
      const text = new TextDecoder().decode((await readBounded(res, 1024 * 1024)).bytes);
      if (res.status >= 500)
        throw new ArtifactError("uncertain", `upload answered ${res.status}; the asset may exist`);
      if (res.status >= 300) throw classify(res.status, text);
      return JSON.parse(text);
    },
    async download(raw, maxBytes, accept = "application/octet-stream") {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new ArtifactError("invalid-input", "not a URL");
      }
      const first =
        (url.origin === API && PATH_RE.test(url.pathname)) ||
        (url.origin === "https://github.com" &&
          /^\/user-attachments\/(assets\/[0-9a-f-]{36}|files\/[0-9]{1,20}\/[^/]{1,255})$/.test(
            url.pathname,
          ));
      // A signed URL GitHub rendered for this credential (an image in `body_html`) is fetched as
      // it is: it authorizes itself, so it never carries the token either.
      const signed =
        url.protocol === "https:" &&
        url.hostname === "private-user-images.githubusercontent.com" &&
        url.searchParams.has("jwt");
      if ((!first && !signed) || url.username || url.password || url.port)
        throw new ArtifactError("unapproved-host", `refused to fetch ${url.host}`);
      let res = await send(
        url,
        {
          headers: signed
            ? { "user-agent": ua }
            : { authorization: `Bearer ${await token()}`, accept, "user-agent": ua },
        },
        false,
      );
      for (let hop = 0; res.status >= 300 && res.status < 400; hop++) {
        const loc = res.headers.get("location");
        if (!loc || hop >= MAX_REDIRECTS)
          throw new ArtifactError("network", "too many or empty redirects");
        const next = new URL(loc, url);
        if (
          next.protocol !== "https:" ||
          !DOWNLOAD_HOSTS.some((h) => h.test(next.hostname)) ||
          next.port
        )
          throw new ArtifactError("unapproved-host", `refused a redirect to ${next.hostname}`);
        url = next;
        // The signed URL authorizes itself: the GitHub token never leaves GitHub's API origin.
        res = await send(url, { headers: { "user-agent": ua } }, false);
      }
      if (res.status !== 200) throw classify(res.status, "");
      const { bytes, sha256 } = await readBounded(res, maxBytes);
      return { bytes, sha256, contentType: res.headers.get("content-type") };
    },
  };
}
