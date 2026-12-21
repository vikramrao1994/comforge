import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * 0.8.0 (issue #206 R5): a remote MCP server over Streamable HTTP, reached by the dispatcher's
 * broker only. The agent never gets its URL's credentials, a token or a session id: its relay
 * talks to the broker, and the broker talks to the server.
 *
 * Bounds: HTTPS only (plain HTTP to a loopback address only when the policy allows loopback,
 * for a local test server); no redirect is followed; a host that resolves to a private,
 * loopback or link-local address is refused unless the policy allows it; each request has a
 * deadline and a response-size cap; at most four requests at once. A 401 is retried once after
 * refreshing an OAuth token (the server refused it before running anything); nothing else is
 * retried, so a tool call is never sent twice.
 */
export type RemoteAuth =
  | { kind: "none" }
  /** A bearer token held in the dispatcher's environment under this name. */
  | { kind: "bearer"; secret: string }
  /** An OAuth refresh-token grant: the refresh token (and a client secret) by variable name. */
  | {
      kind: "oauth";
      tokenUrl: string;
      clientId: string;
      refreshSecret: string;
      clientSecret?: string;
      scope?: string;
    };

export interface RemoteServer {
  id: string;
  url: string;
  auth: RemoteAuth;
  /** The owner's explicit choice: a private or loopback destination may be reached. */
  allowPrivate?: boolean;
}

export type RemoteRefusal =
  | "url-not-https"
  | "destination-private"
  | "destination-unresolved"
  | "redirect-refused"
  | "auth-missing"
  | "auth-expired"
  | "auth-refresh-failed"
  | "response-too-large"
  | "timeout"
  | "http-error"
  | "protocol";

export class RemoteMcpError extends Error {
  readonly reason: RemoteRefusal;
  constructor(reason: RemoteRefusal, message: string) {
    super(message);
    this.reason = reason;
  }
}

const MAX_RESPONSE = 4 * 1024 * 1024;
const MAX_INFLIGHT = 4;

/** Private, loopback, link-local, unspecified, CGNAT and unique-local ranges. */
export function privateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number) as [number, number];
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith("::ffff:")) return privateAddress(v6.slice(7));
  return (
    v6 === "::1" ||
    v6 === "::" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe80")
  );
}

/** Whether a URL may be reached under the policy; the reason when not. */
export async function checkDestination(
  server: Pick<RemoteServer, "url" | "allowPrivate">,
  resolve: (host: string) => Promise<string[]> = async (h) =>
    (await lookup(h, { all: true })).map((a) => a.address),
): Promise<RemoteRefusal | null> {
  let u: URL;
  try {
    u = new URL(server.url);
  } catch {
    return "url-not-https";
  }
  if (u.username || u.password) return "url-not-https";
  // Plain HTTP only to a private address the owner allowed: refused here, before any lookup.
  if (u.protocol !== "https:" && !(u.protocol === "http:" && server.allowPrivate))
    return "url-not-https";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
  if (addresses.length === 0) return "destination-unresolved";
  const anyPrivate = addresses.some(privateAddress);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && server.allowPrivate && anyPrivate))
    return "url-not-https";
  if (anyPrivate && !server.allowPrivate) return "destination-private";
  return null;
}

/** Messages in an SSE body: each event's `data` lines joined. */
function sseMessages(body: string): unknown[] {
  const out: unknown[] = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {}
  }
  return out;
}

async function boundedText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE) {
      await reader.cancel();
      throw new RemoteMcpError("response-too-large", "the server's answer is over 4 MiB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface RemoteSession {
  /** Sends one client message; the server's answers arrive through `onMessage`. */
  send(message: unknown): Promise<void>;
  close(): Promise<void>;
}

/**
 * Opens a session with a remote server. `env` holds the secret values by name: they are read
 * here, sent only to the server's own origin (and the token endpoint), and never returned.
 */
export async function openRemoteSession(opts: {
  server: RemoteServer;
  env: Readonly<Record<string, string | undefined>>;
  onMessage: (message: unknown) => void;
  timeoutMs?: number;
  fetch?: typeof fetch;
  resolve?: (host: string) => Promise<string[]>;
}): Promise<RemoteSession> {
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const refused = await checkDestination(opts.server, opts.resolve);
  if (refused) throw new RemoteMcpError(refused, `${opts.server.id}: ${refused}`);
  const auth = opts.server.auth;
  if (auth.kind === "oauth") {
    const tokenRefused = await checkDestination(
      { url: auth.tokenUrl, allowPrivate: opts.server.allowPrivate },
      opts.resolve,
    );
    if (tokenRefused)
      throw new RemoteMcpError(tokenRefused, `${opts.server.id}: token endpoint ${tokenRefused}`);
  }
  let sessionId: string | null = null;
  let protocol: string | null = null;
  let access: string | null = auth.kind === "bearer" ? (opts.env[auth.secret] ?? null) : null;
  if (auth.kind === "bearer" && !access)
    throw new RemoteMcpError("auth-missing", `${opts.server.id}: ${auth.secret} is not set`);
  let inflight = 0;
  const waiting: (() => void)[] = [];

  const refresh = async (): Promise<void> => {
    if (auth.kind !== "oauth")
      throw new RemoteMcpError("auth-expired", "the server refused the credential");
    const refreshToken = opts.env[auth.refreshSecret];
    if (!refreshToken) throw new RemoteMcpError("auth-missing", `${auth.refreshSecret} is not set`);
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: auth.clientId,
      ...(auth.clientSecret && opts.env[auth.clientSecret]
        ? { client_secret: opts.env[auth.clientSecret] as string }
        : {}),
      ...(auth.scope ? { scope: auth.scope } : {}),
    });
    const res = await f(auth.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => null);
    if (!res || res.status >= 300)
      throw new RemoteMcpError("auth-refresh-failed", "the token endpoint refused the refresh");
    const token = (JSON.parse(await boundedText(res)) as { access_token?: unknown }).access_token;
    if (typeof token !== "string" || token.length === 0)
      throw new RemoteMcpError("auth-refresh-failed", "the token endpoint gave no access token");
    access = token;
  };
  if (auth.kind === "oauth") await refresh();

  const post = async (message: unknown, retried: boolean): Promise<void> => {
    const res = await f(opts.server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(access ? { authorization: `Bearer ${access}` } : {}),
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(protocol ? { "mcp-protocol-version": protocol } : {}),
      },
      body: JSON.stringify(message),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e: unknown) => {
      throw new RemoteMcpError(
        (e as { name?: string })?.name === "TimeoutError" ? "timeout" : "http-error",
        "the server did not answer",
      );
    });
    if (res.status >= 300 && res.status < 400)
      throw new RemoteMcpError("redirect-refused", "the server redirected; not followed");
    if (res.status === 401 && !retried && auth.kind === "oauth") {
      await refresh();
      return post(message, true);
    }
    if (res.status === 401)
      throw new RemoteMcpError("auth-expired", "the server refused the credential");
    if (res.status === 202) return;
    if (res.status >= 400)
      throw new RemoteMcpError("http-error", `the server answered ${res.status}`);
    const sid = res.headers.get("mcp-session-id");
    if (sid && /^[\x21-\x7e]{1,256}$/.test(sid)) sessionId = sid;
    const text = await boundedText(res);
    const type = res.headers.get("content-type") ?? "";
    const messages = type.includes("text/event-stream")
      ? sseMessages(text)
      : text.trim()
        ? [JSON.parse(text)]
        : [];
    for (const m of messages) {
      const v = (m as { result?: { protocolVersion?: unknown } }).result?.protocolVersion;
      if (typeof v === "string" && /^[0-9-]{1,16}$/.test(v)) protocol = v;
      opts.onMessage(m);
    }
  };

  return {
    async send(message) {
      if (inflight >= MAX_INFLIGHT) await new Promise<void>((r) => waiting.push(r));
      inflight += 1;
      try {
        await post(message, false);
      } finally {
        inflight -= 1;
        waiting.shift()?.();
      }
    },
    async close() {
      if (!sessionId) return;
      await f(opts.server.url, {
        method: "DELETE",
        headers: {
          "mcp-session-id": sessionId,
          ...(access ? { authorization: `Bearer ${access}` } : {}),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
    },
  };
}
