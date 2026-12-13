/**
 * A Workers fixture with the hosted knowledge server's composition (the Worker in this repository's knowledge host app)
 * on the candidate `@comforge/mcp`, wired as that Worker would be after adopting it: its own
 * checks in front (here a bearer token and the Host header; the Worker adds OAuth, scope and a
 * Durable Object rate limit), then the package's `createPrincipalServing`, which builds one server
 * for the authenticated principal with the `knowledge` toolset over one checkout-free
 * repository bound in code. The knowledge source is an in-memory stand-in for the deployed
 * snapshot. tests/mcp/workerRuntime.test.ts bundles it as the Worker is bundled and drives it in
 * workerd (`wrangler dev`) with 2026-07-28 and 2025-era clients.
 */
import { createComforgeMcpServer, createPrincipalServing, type KnowledgeHost, type Principal } from "@comforge/mcp";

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

const serving = createPrincipalServing({
  maxBodyBytes: 64 * 1024,
  build: (principal, exchange) =>
    createComforgeMcpServer({
      onCall: exchange.onCall,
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
    }),
});

const READER: Principal = { id: "github:1001", profiles: ["read-only"], repositories: ["comforge"] };

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return new Response("not found", { status: 404 });
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.get("host") ?? "")) return new Response("host not served", { status: 421 });
    if (request.headers.get("authorization") !== "Bearer reader") return new Response(null, { status: 401, headers: { "www-authenticate": "Bearer" } });
    return serving.serve(request, READER);
  },
};
