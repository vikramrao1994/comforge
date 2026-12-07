/**
 * Sign-in for MCP clients: this Worker is the OAuth 2.1 authorization server
 * (`@cloudflare/workers-oauth-provider`: PKCE, exact redirect matching, RFC 8414 and RFC 9728
 * discovery, hashed and encrypted token storage, refresh rotation and revocation), and GitHub is
 * the identity step only.
 *
 * Flow: GET /authorize validates the request (registered client, allowlisted redirect, resource
 * is this server, scope is `engineering:read`) and shows a consent page bound to the browser →
 * POST /authorize approves and redirects to GitHub with PKCE and a browser-bound state →
 * GET /callback exchanges the code, reads the GitHub user id, deletes the GitHub token at once
 * (this host never calls GitHub as the user), and completes the grant only for an allowlisted
 * user id. Nothing a caller sends chooses the user, the scope beyond `engineering:read`, or the
 * repository.
 */
import {
  type AuthRequest,
  authorizationErrorRedirect,
  type ClientRegistrationCallbackOptions,
  type ClientRegistrationCallbackResult,
  OAuthError,
  type TokenExchangeCallbackOptions,
} from "@cloudflare/workers-oauth-provider";
import { audit, pseudonym } from "./audit.ts";
import { type HostConfig, parseConfig, redirectAllowed } from "./config.ts";
import type { Env } from "./env.ts";
import { SCOPE } from "./mcp.ts";

const GITHUB_AUTHORIZE = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
const GITHUB_USER = "https://api.github.com/user";
const GITHUB_TIMEOUT_MS = 8_000;

const htmlEscape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function plain(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function redirect(location: string, headers = new Headers()): Response {
  headers.set("location", location);
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 302, headers });
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Refuses a registration whose redirect URIs are not all allowlisted. */
export function registrationPolicy(
  allowedRedirects: () => readonly string[],
): (options: ClientRegistrationCallbackOptions) => ClientRegistrationCallbackResult | undefined {
  return ({ clientMetadata }) => {
    const uris = clientMetadata.redirect_uris;
    let patterns: readonly string[];
    try {
      patterns = allowedRedirects();
    } catch {
      return { code: "invalid_client_metadata", description: "registration is unavailable" };
    }
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > 10 ||
      !uris.every((u) => typeof u === "string" && redirectAllowed(u, patterns))
    )
      return {
        code: "invalid_redirect_uri",
        description: "a redirect URI is not approved for this server",
      };
    return undefined;
  };
}

/**
 * On every code exchange and refresh: the grant must still belong to an allowlisted user, or it
 * is revoked (invalid_grant), so removing a user ends their refresh tokens too.
 */
export function tokenPolicy(
  allowedUsers: () => ReadonlySet<number>,
): (options: TokenExchangeCallbackOptions<Env>) => undefined {
  return ({ props }) => {
    const id = (props as { githubUserId?: unknown } | undefined)?.githubUserId;
    let users: ReadonlySet<number>;
    try {
      users = allowedUsers();
    } catch {
      throw new OAuthError("temporarily_unavailable", {
        description: "the service is misconfigured",
        statusCode: 503,
      });
    }
    if (typeof id !== "number" || !users.has(id))
      throw new OAuthError("invalid_grant", { description: "this user is no longer allowed" });
    return undefined;
  };
}

function scopeProblem(request: AuthRequest, config: HostConfig): string | null {
  if (request.resource !== undefined && request.resource !== config.resource)
    return "invalid_target";
  if (request.scope.some((s) => s !== SCOPE && s !== "offline_access")) return "invalid_scope";
  return null;
}

function consentPage(
  details: { clientName: string; redirectHost: string; local: boolean },
  handle: string,
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Comforge knowledge: sign in</title>
<meta name="viewport" content="width=device-width,initial-scale=1"></head><body>
<h1>Allow ${htmlEscape(details.clientName)} to read Comforge engineering knowledge?</h1>
<p>It will be able to search and read the committed engineering documents of one repository
(<code>engineering:read</code>). It cannot write, run anything or read any other repository.</p>
<p>Access will be sent to <strong>${htmlEscape(details.redirectHost)}</strong>${details.local ? " (an application on this computer)" : ""}.
You will sign in with GitHub next; only approved accounts are accepted.</p>
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${htmlEscape(handle)}">
<button type="submit" name="decision" value="approve">Allow</button>
<button type="submit" name="decision" value="deny">Deny</button>
</form></body></html>`;
}

async function authorizeGet(request: Request, env: Env, config: HostConfig): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  let auth: AuthRequest;
  try {
    auth = await oauth.parseAuthRequest(request);
  } catch (error) {
    // The library sets redirectTo only when the redirect URI was validated; otherwise render.
    const to = (error as { redirectTo?: string }).redirectTo;
    return to ? redirect(to) : plain(400, "invalid authorization request");
  }
  if (!redirectAllowed(auth.redirectUri, config.allowedRedirects))
    return plain(400, "this redirect is not approved for this server");
  const problem = scopeProblem(auth, config);
  if (problem)
    return redirect(
      authorizationErrorRedirect(
        auth,
        problem as "invalid_scope",
        "this server grants engineering:read only",
      ),
    );
  const details = await oauth.describeConsent(auth);
  const consent = await oauth.beginConsent(auth);
  consent.headers.set("content-type", "text/html; charset=utf-8");
  consent.headers.set("cache-control", "no-store");
  consent.headers.set(
    "content-security-policy",
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
  );
  return new Response(
    consentPage(
      {
        clientName: details.clientName,
        redirectHost: details.redirectHost,
        local: details.redirectIsLoopback,
      },
      consent.handle,
    ),
    { headers: consent.headers },
  );
}

async function authorizePost(request: Request, env: Env, config: HostConfig): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "approve") {
    try {
      const denied = await oauth.denyConsent(request, handle);
      return redirect(denied.redirectTo, denied.headers);
    } catch {
      return plain(400, "this consent request is no longer valid");
    }
  }
  let approved: Awaited<ReturnType<typeof oauth.approveConsent>>;
  try {
    approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
  } catch {
    return plain(400, "this consent request is no longer valid");
  }
  const verifier = randomVerifier();
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier },
    headers: approved.headers,
  });
  const target = new URL(GITHUB_AUTHORIZE);
  target.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  target.searchParams.set("redirect_uri", `${config.origin}/callback`);
  target.searchParams.set("state", state);
  target.searchParams.set("code_challenge", await s256(verifier));
  target.searchParams.set("code_challenge_method", "S256");
  target.searchParams.set("allow_signup", "false");
  // No GitHub scope: the public profile (the numeric user id) is all this host reads.
  return redirect(target.toString(), headers);
}

async function githubUserId(
  env: Env,
  config: HostConfig,
  code: string,
  verifier: string,
): Promise<number | null> {
  const exchange = await fetch(GITHUB_TOKEN, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${config.origin}/callback`,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
  const token = exchange.ok
    ? ((await exchange.json()) as { access_token?: unknown }).access_token
    : undefined;
  if (typeof token !== "string" || token.length === 0) return null;
  try {
    const user = await fetch(GITHUB_USER, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "user-agent": "comforge-knowledge-mcp",
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    const id = user.ok ? ((await user.json()) as { id?: unknown }).id : undefined;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
  } finally {
    // The GitHub token is not kept: delete it now (best effort; it also expires unused).
    await fetch(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
        accept: "application/vnd.github+json",
        "user-agent": "comforge-knowledge-mcp",
        "content-type": "application/json",
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    }).catch(() => {});
  }
}

async function callback(request: Request, env: Env, config: HostConfig): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  let resumed: Awaited<ReturnType<typeof oauth.finishUpstream<{ verifier: string }>>>;
  try {
    resumed = await oauth.finishUpstream<{ verifier: string }>(request);
  } catch {
    return plain(400, "this sign-in is no longer valid; start again from your client");
  }
  const { request: original, data, headers } = resumed;
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  const deny = (reason: string) => {
    audit({
      type: "auth",
      at: new Date().toISOString(),
      requestId: crypto.randomUUID(),
      principal: null,
      outcome: reason,
      environment: config.environment,
    });
    return redirect(authorizationErrorRedirect(original, "access_denied"), headers);
  };
  if (params.get("error") || !code) return deny("upstream-declined");
  let id: number | null;
  try {
    id = await githubUserId(env, config, code, data.verifier);
  } catch {
    id = null;
  }
  if (id === null) return deny("upstream-failed");
  if (!config.allowedUsers.has(id)) return deny("principal-refused");
  const subject = await pseudonym(env.AUDIT_PEPPER, `github:${id}`);
  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: subject,
    metadata: {},
    scope: [SCOPE],
    props: { githubUserId: id },
  });
  audit({
    type: "auth",
    at: new Date().toISOString(),
    requestId: crypto.randomUUID(),
    principal: subject,
    outcome: "granted",
    environment: config.environment,
  });
  return redirect(redirectTo, headers);
}

/** Everything that is not the MCP API: sign-in pages, a coarse health answer, and 404. */
export async function handleDefault(request: Request, env: Env): Promise<Response> {
  let config: HostConfig;
  try {
    config = parseConfig(env);
  } catch {
    return plain(503, "service unavailable");
  }
  if (request.headers.get("host") !== config.host) return plain(421, "host not served");
  const { pathname } = new URL(request.url);
  if (pathname === "/health" && request.method === "GET") return plain(200, "ok");
  if (pathname === "/authorize" && request.method === "GET")
    return authorizeGet(request, env, config);
  if (pathname === "/authorize" && request.method === "POST")
    return authorizePost(request, env, config);
  if (pathname === "/callback" && request.method === "GET") return callback(request, env, config);
  return plain(404, "not found");
}
