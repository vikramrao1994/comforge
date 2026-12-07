/**
 * Worker entry: the OAuth provider in front of everything. `/mcp` reaches `handleMcp` only with a
 * valid access token for this resource; every other path goes to `handleDefault` (sign-in,
 * `/health`, 404). The provider serves discovery (`/.well-known/oauth-authorization-server`,
 * `/.well-known/oauth-protected-resource`), `/oauth/token` (with revocation) and
 * `/oauth/register` (dynamic registration, restricted to allowlisted redirect URIs).
 */
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { handleDefault, registrationPolicy, tokenPolicy } from "./auth.ts";
import { parseConfig } from "./config.ts";
import type { Env } from "./env.ts";
import { handleMcp, type McpContext, SCOPE } from "./mcp.ts";

export { PrincipalLimiter } from "./limiter.ts";
export { KnowledgeSnapshot } from "./snapshotStore.ts";

/** Token lifetimes: one hour of access; refresh only while used weekly, at most 30 days. */
export const TOKEN_TTL = { access: 3600, refresh: 30 * 86_400, refreshIdle: 7 * 86_400 } as const;

let provider: { origin: string; value: OAuthProvider<Env> } | null = null;

export function providerFor(
  env: Env,
  extraDefault?: (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response | null>,
): OAuthProvider<Env> {
  const config = parseConfig(env);
  if (provider?.origin === config.origin && !extraDefault) return provider.value;
  const value = new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: {
      fetch: (request, handlerEnv, ctx) =>
        handleMcp(request, handlerEnv as Env, ctx as unknown as McpContext),
    },
    defaultHandler: {
      fetch: async (request, handlerEnv, ctx) =>
        (await extraDefault?.(request, handlerEnv as Env, ctx)) ??
        handleDefault(request, handlerEnv as Env),
    },
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: [SCOPE],
    requiredScopes: [SCOPE],
    resourceMetadata: {
      resource: config.resource,
      authorization_servers: [config.origin],
      bearer_methods_supported: ["header"],
      resource_name: "Comforge engineering knowledge (private, read-only)",
    },
    accessTokenTTL: TOKEN_TTL.access,
    refreshTokenTTL: TOKEN_TTL.refresh,
    refreshTokenIdleTTL: TOKEN_TTL.refreshIdle,
    clientRegistrationTTL: 90 * 86_400,
    allowTokenExchangeGrant: false,
    clientRegistrationCallback: registrationPolicy(() => parseConfig(env).allowedRedirects),
    tokenExchangeCallback: tokenPolicy(() => parseConfig(env).allowedUsers),
  });
  if (!extraDefault) provider = { origin: config.origin, value };
  return value;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let oauth: OAuthProvider<Env>;
    try {
      oauth = providerFor(env);
    } catch {
      return new Response("service unavailable", { status: 503 });
    }
    return oauth.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
