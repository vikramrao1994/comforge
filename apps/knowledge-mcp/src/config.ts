/**
 * The host's configuration, parsed strictly from the Worker's variables and secrets. A missing or
 * malformed value makes every protected route answer 503: the host never guesses an origin, an
 * allowlist or a key.
 */
import type { Env } from "./env.ts";

export interface HostConfig {
  origin: string;
  host: string;
  /** The MCP resource identifier (RFC 8707 / RFC 9728): `${origin}/mcp`. */
  resource: string;
  allowedUsers: ReadonlySet<number>;
  allowedRedirects: readonly string[];
  allowedOrigins: readonly string[];
  environment: Env["ENVIRONMENT"];
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const LOOPBACK = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

export function parseConfig(env: Env): HostConfig {
  const environment = env.ENVIRONMENT;
  if (!["development", "staging", "production"].includes(environment))
    throw new Error("ENVIRONMENT is invalid");
  let url: URL;
  try {
    url = new URL(env.PUBLIC_ORIGIN);
  } catch {
    throw new Error("PUBLIC_ORIGIN is invalid");
  }
  const origin = url.origin;
  if (origin !== env.PUBLIC_ORIGIN.replace(/\/$/, "")) throw new Error("PUBLIC_ORIGIN has a path");
  const httpsRequired = environment !== "development";
  if (url.protocol !== "https:" && !(environment === "development" && LOOPBACK.test(origin)))
    throw new Error("PUBLIC_ORIGIN must be https outside local development");
  if (httpsRequired && url.protocol !== "https:") throw new Error("PUBLIC_ORIGIN must be https");

  const allowedUsers = new Set<number>();
  for (const id of list(env.ALLOWED_GITHUB_USER_IDS)) {
    if (!/^[1-9][0-9]{0,15}$/.test(id)) throw new Error("ALLOWED_GITHUB_USER_IDS is invalid");
    allowedUsers.add(Number(id));
  }
  const allowedRedirects = list(env.ALLOWED_REDIRECT_URIS);
  for (const r of allowedRedirects)
    if (!isRedirectPattern(r)) throw new Error("ALLOWED_REDIRECT_URIS is invalid");
  const allowedOrigins = list(env.ALLOWED_ORIGINS);
  for (const o of allowedOrigins) {
    try {
      if (new URL(o).origin !== o) throw new Error();
    } catch {
      throw new Error("ALLOWED_ORIGINS is invalid");
    }
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET)
    throw new Error("GitHub OAuth app missing");
  if (!env.AUDIT_PEPPER || env.AUDIT_PEPPER.length < 32) throw new Error("AUDIT_PEPPER missing");
  return {
    origin,
    host: url.host,
    resource: `${origin}/mcp`,
    allowedUsers,
    allowedRedirects,
    allowedOrigins,
    environment,
  };
}

/**
 * A registrable redirect URI: an exact https URI, or a loopback URI for a native client, where
 * `*` may stand for the port and nothing else (`http://127.0.0.1:*\/callback`). No other wildcard.
 */
export function isRedirectPattern(pattern: string): boolean {
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::(?:\*|\d{1,5}))?\/[A-Za-z0-9/_.-]*$/;
  if (loopback.test(pattern)) return true;
  if (pattern.includes("*")) return false;
  try {
    const u = new URL(pattern);
    return u.protocol === "https:" && u.hash === "" && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/** Whether `uri` matches one allowlisted pattern exactly (the port wildcard aside). */
export function redirectAllowed(uri: string, patterns: readonly string[]): boolean {
  for (const pattern of patterns) {
    if (pattern === uri) return true;
    if (!pattern.includes(":*/")) continue;
    const [prefix, suffix] = pattern.split(":*/") as [string, string];
    const m = uri.match(/^(http:\/\/(?:localhost|127\.0\.0\.1)):(\d{1,5})\/(.*)$/);
    if (m && m[1] === prefix && Number(m[2]) > 0 && Number(m[2]) < 65536 && m[3] === suffix)
      return true;
  }
  return false;
}
