/**
 * The MCP endpoint (`/mcp`), reached only with an access token the OAuth provider verified
 * (issuer, audience/resource, expiry, revocation). Checks, in order, before any MCP message is
 * handled:
 *
 *   configuration valid → Host is the served host (DNS rebinding) → Origin, when sent, is
 *   allowlisted → POST only (stateless: no session, no server stream) → body size →
 *   scope `engineering:read` → the principal is still allowlisted (a removed user loses access
 *   on the next request, whatever their token) → per-principal rate and concurrency
 *   (a Durable Object, so the limit holds across isolates).
 *
 * Then one published `@comforge/mcp` server per request, stateless, with the `knowledge` toolset:
 * `comforge_capabilities` and the three knowledge reads, and nothing else (no checkout, no GitHub
 * reads, no writes, no execution). Its tool schemas, handlers and refusal codes are the package's.
 * The only repository is `comforge`, bound in code; a caller names it and cannot name anything
 * else. Every read goes to the deployed snapshot's Durable Object.
 */
import { insufficientScope, type OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import { type AuditEvent, createComforgeMcpServer, type KnowledgeHost } from "@comforge/mcp";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { audit, pseudonym } from "./audit.ts";
import { type HostConfig, parseConfig } from "./config.ts";
import { embeddedManifest } from "./embedded.ts";
import type { Env } from "./env.ts";
import { REPOSITORY, REPOSITORY_ID } from "./snapshotFormat.ts";
import type { ReadResult } from "./snapshotStore.ts";

export const SCOPE = "engineering:read";

export const HTTP_LIMITS = {
  /** A knowledge request is a few hundred bytes; the published input bounds are far below this. */
  maxBodyBytes: 64 * 1024,
  /** Above the published per-result bound (LIMITS.maxResultChars) with room for the envelope. */
  maxResponseBytes: 512 * 1024,
  deadlineMs: 15_000,
} as const;

export interface McpProps {
  githubUserId: number;
}

export type McpContext = ExecutionContext & { props: McpProps; auth: OAuthResourceAuth };

const [OWNER, NAME] = REPOSITORY.split("/") as [string, string];

function jsonError(status: number, message: string, headers: Record<string, string> = {}) {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }),
    {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
    },
  );
}

/** Reads at most `limit` bytes of the body; null when it is larger. */
async function boundedText(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** JSON-RPC method names and the called tool, for audit. Never params. */
function describe(body: string): { methods: string[]; tool?: string } {
  try {
    const parsed = JSON.parse(body) as unknown;
    const messages = (Array.isArray(parsed) ? parsed : [parsed]).slice(0, 20) as {
      method?: unknown;
      params?: { name?: unknown };
    }[];
    const methods = messages
      .map((m) =>
        typeof m?.method === "string" && /^[a-z/_]{1,64}$/i.test(m.method) ? m.method : "?",
      )
      .slice(0, 20);
    const call = messages.find((m) => m?.method === "tools/call");
    const name = call?.params?.name;
    return {
      methods,
      ...(typeof name === "string" && /^comforge_[a-z_]{1,40}$/.test(name) ? { tool: name } : {}),
    };
  } catch {
    return { methods: ["?"] };
  }
}

/** Rethrows a Durable Object refusal under the names the published tool handlers map. */
function unwrap(result: ReadResult): unknown {
  if (result.ok) return result.value;
  if (result.kind === "usage")
    throw Object.assign(new Error("the request does not match the knowledge contract"), {
      name: "ZodError",
      issues: result.issues.map((i) => ({ path: i.path.split("."), message: i.message })),
    });
  throw Object.assign(new Error(`knowledge snapshot unavailable: ${result.refusal}`), {
    name: "KnowledgeBundleUnavailableError",
    refusal: result.refusal,
  });
}

function unavailable(refusal: string): never {
  throw Object.assign(new Error(`knowledge snapshot unavailable: ${refusal}`), {
    name: "KnowledgeBundleUnavailableError",
    refusal,
  });
}

/** The one knowledge source: the deployed snapshot's Durable Object, for `comforge` only. */
export function knowledgeHost(env: Pick<Env, "SNAPSHOT">): KnowledgeHost {
  return {
    source(repository, principal) {
      if (repository.id !== REPOSITORY_ID || repository.owner !== OWNER || repository.name !== NAME)
        return undefined;
      if (principal.repositories !== "*" && !principal.repositories.includes(REPOSITORY_ID))
        return undefined;
      const stub = () => {
        let sha: string;
        try {
          sha = embeddedManifest().snapshot.sha256;
        } catch (error) {
          return unavailable((error as Error).message);
        }
        return env.SNAPSHOT.getByName(`snapshot:${sha}`);
      };
      return {
        search: async (input) => unwrap(await stub().search(input)),
        get: async (input) => unwrap(await stub().get(input)),
        status: async () => unwrap(await stub().status()),
      };
    },
  };
}

export async function handleMcp(request: Request, env: Env, ctx: McpContext): Promise<Response> {
  const started = Date.now();
  const requestId = crypto.randomUUID();
  let config: HostConfig;
  try {
    config = parseConfig(env);
  } catch {
    return jsonError(503, "service misconfigured");
  }
  const record = (outcome: string, status: number, extra: Record<string, unknown> = {}) =>
    audit({
      type: "mcp-request",
      at: new Date().toISOString(),
      requestId,
      principal: null,
      outcome,
      status,
      durationMs: Date.now() - started,
      environment: config.environment,
      ...extra,
    });

  if (request.headers.get("host") !== config.host) {
    record("host-refused", 421);
    return jsonError(421, "host not served");
  }
  const origin = request.headers.get("origin");
  if (origin !== null && !config.allowedOrigins.includes(origin)) {
    record("origin-refused", 403);
    return jsonError(403, "origin not allowed");
  }
  if (request.method !== "POST") {
    record("method-refused", 405);
    return jsonError(405, "method not allowed: this server is stateless and offers no stream", {
      allow: "POST",
    });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > HTTP_LIMITS.maxBodyBytes) {
    record("too-large", 413);
    return jsonError(413, "request too large");
  }
  if (!ctx.auth.scope.includes(SCOPE)) {
    record("scope-refused", 403);
    return insufficientScope(ctx.auth, [SCOPE]);
  }
  const userId = ctx.props?.githubUserId;
  if (!Number.isSafeInteger(userId) || !config.allowedUsers.has(userId)) {
    record("principal-refused", 403);
    return jsonError(403, "this principal is not allowed");
  }
  const principalId = await pseudonym(env.AUDIT_PEPPER, `github:${userId}`);

  const limiter = env.LIMITER.getByName(principalId);
  const acquired = await limiter.acquire();
  if (!acquired.ok) {
    record(acquired.reason === "rate" ? "rate-limited" : "concurrency-limited", 429, {
      principal: principalId,
    });
    return jsonError(
      429,
      acquired.reason === "rate" ? "rate limit" : "too many concurrent requests",
      {
        "retry-after": String(acquired.retryAfterSeconds),
      },
    );
  }
  let status = 500;
  let outcome = "error";
  let described: { methods: string[]; tool?: string } = { methods: [] };
  try {
    const body = await boundedText(request, HTTP_LIMITS.maxBodyBytes);
    if (body === null) {
      status = 413;
      outcome = "too-large";
      return jsonError(413, "request too large");
    }
    described = describe(body);
    const server = createComforgeMcpServer({
      repositories: [],
      remoteRepositories: [{ id: REPOSITORY_ID, owner: OWNER, name: NAME }],
      // Knowledge reads never ask for a configuration or a credential; nothing else is listed.
      remote: {
        trustedConfig: () => {
          throw new Error("not served by this host");
        },
        credentials: () => undefined,
      },
      host: {
        runtime: () => {
          throw new Error("this host runs no repository commands");
        },
        audit: (event: AuditEvent) =>
          audit({
            type: "mcp-tool",
            at: new Date().toISOString(),
            requestId,
            principal: principalId,
            tool: event.tool,
            repository: event.repository,
            outcome: event.outcome,
            code: event.code,
            durationMs: event.durationMs,
            environment: config.environment,
          }),
      },
      knowledge: knowledgeHost(env),
      principal: { id: principalId, profiles: ["read-only"], repositories: [REPOSITORY_ID] },
      transport: "http",
      toolset: "knowledge",
      trackerReads: { available: false, reason: "this host serves committed knowledge only" },
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const forwarded = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<Response>((resolve) => {
      timer = setTimeout(
        () => resolve(jsonError(504, "deadline exceeded")),
        HTTP_LIMITS.deadlineMs,
      );
    });
    let response: Response;
    try {
      response = await Promise.race([transport.handleRequest(forwarded), deadline]);
    } finally {
      clearTimeout(timer);
      await transport.close().catch(() => {});
    }
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > HTTP_LIMITS.maxResponseBytes) {
      status = 502;
      outcome = "response-too-large";
      return jsonError(502, "response too large");
    }
    status = response.status;
    outcome = response.ok ? "ok" : "refused";
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    return new Response(text, { status: response.status, headers });
  } finally {
    ctx.waitUntil(limiter.release(acquired.lease));
    record(outcome, status, { principal: principalId, ...described });
  }
}
