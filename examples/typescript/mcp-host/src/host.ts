// The integration code: what your own server runs. Mount `handler.handle` on any web-standard
// Request → Response host (Bun.serve, Deno.serve, a Next.js or Hono route, node:http with an
// adapter). Authentication, the repository allowlist and the profiles are yours.
// #region host
import { defaultRuntime } from "@comforge/cli";
import { createCheckoutKnowledge, createHttpHandler, type Principal } from "@comforge/mcp";

export async function createMcpHost(root: string) {
  // The repositories this server serves: allowlisted ids, never a path a caller sends.
  const repositories = [{ id: "widgets", root, owner: "acme", name: "widgets" }];
  const runtime = () => ({ ...defaultRuntime(), cwd: root });
  // Lexical knowledge search over the committed Markdown (needs @comforge/knowledge installed).
  const knowledge = await createCheckoutKnowledge({ repositories, runtime });

  // Your identity layer. Here: one static token. In production: verify an OAuth access token or
  // a session, and return null for anything else (the handler then answers 401).
  const principals: Record<string, Principal> = {
    "Bearer reader-token": { id: "reader", profiles: ["read-only"], repositories: ["widgets"] },
  };

  const handler = createHttpHandler({
    repositories,
    host: { runtime },
    ...(knowledge ? { knowledge } : {}),
    authenticate: (request) => principals[request.headers.get("authorization") ?? ""] ?? null,
    allowedHosts: ["mcp.acme.example"], // exact Host values; X-Forwarded-* is never read
    allowedOrigins: [],
  });
  return {
    handle: (request: Request) => handler.handle(request),
    async close() {
      await handler.close();
      knowledge?.close();
    },
  };
}
// #endregion host
