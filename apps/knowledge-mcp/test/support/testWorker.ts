/**
 * TEST ONLY. Never built into dist/worker.js (test/build.test.ts checks the production bundle).
 *
 * The production Worker plus one route, `/__test/authorize`, that stands in for the GitHub step:
 * it parses a real authorization request with the provider, then completes it for the GitHub
 * user id in `x-test-github-user`, so the integration tests exchange a real code at the real
 * token endpoint (PKCE, resource binding, refresh, revocation) and call /mcp with a real token.
 * The allowlist is still enforced: a user outside ALLOWED_GITHUB_USER_IDS is refused here too.
 */

import { pseudonym } from "../../src/audit.ts";
import { parseConfig } from "../../src/config.ts";
import type { Env } from "../../src/env.ts";
import { SCOPE } from "../../src/mcp.ts";
import { providerFor } from "../../src/worker.ts";

export { KnowledgeSnapshot, PrincipalLimiter } from "../../src/worker.ts";

async function testRoutes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/__test/authorize") return null;
  const id = Number(request.headers.get("x-test-github-user"));
  const config = parseConfig(env);
  if (!config.allowedUsers.has(id)) return new Response("principal refused", { status: 403 });
  const auth = await env.OAUTH_PROVIDER.parseAuthRequest(
    new Request(`${config.origin}/authorize${url.search}`),
  );
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: auth,
    userId: await pseudonym(env.AUDIT_PEPPER, `github:${id}`),
    metadata: {},
    scope: auth.scope.includes(SCOPE) ? [SCOPE] : auth.scope,
    props: { githubUserId: id },
  });
  return new Response(null, { status: 302, headers: { location: redirectTo } });
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return providerFor(env, testRoutes).fetch(request, env, ctx);
  },
};
