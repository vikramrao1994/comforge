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

/**
 * The exchange-lifecycle seam. `/__test/gate` (POST `{ hold }`) holds every snapshot read until
 * the test lets them go, so "work still running" is a state the test sets, not a timing guess;
 * GET reports how many reads entered, are waiting and finished. `/__test/limiter?user=N` reports
 * how many leases that GitHub user's principal acquired, had refused and released. The production
 * handler, limiter and snapshot run unchanged: only the bindings it is given are wrapped.
 */
const gate = { held: false, entered: 0, finished: 0, waiters: [] as (() => void)[] };
const leases = new Map<string, { acquired: number; refused: number; released: number }>();

function leaseCount(principal: string) {
  const c = leases.get(principal) ?? { acquired: 0, refused: 0, released: 0 };
  leases.set(principal, c);
  return c;
}

async function gated(read: () => Promise<unknown>): Promise<unknown> {
  gate.entered += 1;
  if (gate.held) await new Promise<void>((resolve) => gate.waiters.push(resolve));
  try {
    return await read();
  } finally {
    gate.finished += 1;
  }
}

function instrumented(env: Env): Env {
  const snapshot = env.SNAPSHOT;
  const limiter = env.LIMITER;
  return {
    ...env,
    SNAPSHOT: {
      getByName(name: string) {
        const stub = snapshot.getByName(name);
        return {
          search: (input: unknown) => gated(() => stub.search(input as never)),
          get: (input: unknown) => gated(() => stub.get(input as never)),
          status: () => gated(() => stub.status()),
        };
      },
    } as unknown as Env["SNAPSHOT"],
    LIMITER: {
      getByName(principal: string) {
        const stub = limiter.getByName(principal);
        const count = leaseCount(principal);
        return {
          async acquire(weight?: number) {
            const acquired = await stub.acquire(weight);
            if (acquired.ok) count.acquired += 1;
            else count.refused += 1;
            return acquired;
          },
          async release(lease: string) {
            count.released += 1;
            return stub.release(lease);
          },
        };
      },
    } as unknown as Env["LIMITER"],
  };
}

async function testRoutes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/__test/gate") {
    if (request.method === "POST") {
      gate.held = Boolean(((await request.json()) as { hold?: unknown }).hold);
      if (!gate.held) for (const release of gate.waiters.splice(0)) release();
    }
    return Response.json({
      held: gate.held,
      entered: gate.entered,
      waiting: gate.waiters.length,
      finished: gate.finished,
    });
  }
  if (url.pathname === "/__test/limiter") {
    const principal = await pseudonym(env.AUDIT_PEPPER, `github:${url.searchParams.get("user")}`);
    return Response.json(leaseCount(principal));
  }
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
    const wrapped = instrumented(env);
    return providerFor(wrapped, testRoutes).fetch(request, wrapped, ctx);
  },
};
