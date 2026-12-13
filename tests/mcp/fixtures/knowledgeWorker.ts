/**
 * A Workers fixture with the hosted knowledge server's composition (the Worker in this repository's knowledge host app)
 * on the candidate `@comforge/mcp`, wired as that Worker would be after adopting SDK v2: its own
 * checks in front (here a bearer token and the Host header; the Worker adds OAuth, scope and a
 * Durable Object rate limit), then the SDK's per-request `createMcpHandler`, whose factory builds
 * one server for the authenticated principal with the `knowledge` toolset over one checkout-free
 * repository bound in code. The knowledge source is an in-memory stand-in for the deployed
 * snapshot. tests/mcp/workerRuntime.test.ts bundles it as the Worker is bundled and drives it in
 * workerd (`wrangler dev`) with 2026-07-28 and 2025-era clients.
 */
import { createComforgeMcpServer, type KnowledgeHost, type Principal } from "@comforge/mcp";
import { type AuthInfo, createMcpHandler } from "@modelcontextprotocol/server";

const DOC = { id: "decisions/0001", title: "Deterministic governance", text: "Code decides." };
const knowledge: KnowledgeHost = {
  source: (repository) =>
    repository.id === "comforge"
      ? {
          search: () => ({ results: [{ id: DOC.id, title: DOC.title }], total: 1 }),
          get: () => ({ document: DOC }),
          status: () => ({ freshness: "unknown" }),
        }
      : undefined,
};

const principals = new WeakMap<AuthInfo, Principal>();
const mcp = createMcpHandler(({ authInfo }) => {
  const principal = authInfo ? principals.get(authInfo) : undefined;
  if (!principal) throw new Error("unauthenticated request reached the factory");
  return createComforgeMcpServer({
    repositories: [],
    remoteRepositories: [{ id: "comforge", owner: "acme", name: "comforge" }],
    remote: {
      trustedConfig: () => {
        throw new Error("no GitHub in the knowledge fixture");
      },
      credentials: () => undefined,
    },
    host: {
      runtime: () => {
        throw new Error("no repository runtime in a Worker");
      },
    },
    knowledge,
    principal,
    transport: "http",
    toolset: "knowledge",
    trackerReads: { available: false, reason: "this host serves committed knowledge only" },
  });
});

const READER: Principal = { id: "github:1001", profiles: ["read-only"], repositories: ["comforge"] };

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return new Response("not found", { status: 404 });
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.get("host") ?? "")) return new Response("host not served", { status: 421 });
    if (request.headers.get("authorization") !== "Bearer reader") return new Response(null, { status: 401, headers: { "www-authenticate": "Bearer" } });
    const authInfo: AuthInfo = { token: "", clientId: READER.id, scopes: ["engineering:read"] };
    principals.set(authInfo, READER);
    const response = await mcp.fetch(request, { authInfo });
    const headers = new Headers(response.headers);
    headers.set("cache-control", "private, no-store");
    return new Response(response.body, { status: response.status, headers });
  },
};
