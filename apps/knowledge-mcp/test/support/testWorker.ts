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
import { embeddedManifest } from "../../src/embedded.ts";
import type { Env } from "../../src/env.ts";
import { SCOPE } from "../../src/mcp.ts";
import { providerFor } from "../../src/worker.ts";

export { KnowledgeSnapshot, PrincipalLimiter } from "../../src/worker.ts";

/**
 * A stand-in for GitHub's `GET /repos/{repo}/commits/main`, so freshness is deterministic and the
 * suite never reaches the network. The production freshness code (src/freshness.ts) runs
 * unchanged inside the snapshot Durable Object; only the global `fetch` it calls is answered
 * here, for that one URL. `/__test/github` sets the next answers (POST) or reports how many
 * lookups arrived (GET). Default: the snapshot's own revision (`snapshot`).
 */
interface GithubAnswer {
  /** 200 with this body; "@revision" is the embedded snapshot's revision. */
  body?: string;
  status?: number;
  headers?: Record<string, string>;
}
const GITHUB_HEAD = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/commits\/main$/;
const github: { answer: GithubAnswer; lookups: number; authorized: number } = {
  answer: { body: "@revision" },
  lookups: 0,
  authorized: 0,
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!GITHUB_HEAD.test(url)) return realFetch(input, init);
  github.lookups += 1;
  if (new Headers(init?.headers).has("authorization")) github.authorized += 1;
  const body =
    github.answer.body === "@revision" ? embeddedManifest().revision : (github.answer.body ?? "");
  return new Response(body, {
    status: github.answer.status ?? 200,
    headers: github.answer.headers ?? {},
  });
}) as typeof fetch;

async function testRoutes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/__test/github") {
    if (request.method === "POST") github.answer = (await request.json()) as GithubAnswer;
    return Response.json({ lookups: github.lookups, authorized: github.authorized });
  }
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
