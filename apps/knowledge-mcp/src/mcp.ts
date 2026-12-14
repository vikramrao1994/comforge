/**
 * The MCP endpoint (`/mcp`), reached only with an access token the OAuth provider verified
 * (issuer, audience/resource, expiry, revocation). Checks, in order, before any MCP message is
 * handled:
 *
 *   configuration valid → Host is the served host (DNS rebinding) → Origin, when sent, is
 *   allowlisted → POST only (stateless: no session, no server stream) → body size →
 *   scope `engineering:read` → the principal is still allowlisted (a removed user loses access
 *   on the next request, whatever their token) → per-principal rate and concurrency, charged per
 *   JSON-RPC message (a Durable Object, so the limit holds across isolates).
 *
 * Then the published `@comforge/mcp` serving path (`createPrincipalServing`, one per isolate, at
 * module scope) with the principal verified here: both protocol eras (2026-07-28 and the 2025
 * revisions, statelessly), the SDK's request lifetime, and `private, no-store` answers are the
 * package's, never wired here. Its `build` makes one server per request with the `knowledge`
 * toolset: `comforge_capabilities` and the three knowledge reads, and nothing else (no checkout,
 * no GitHub reads, no writes, no execution, no Tasks, no Apps). Its tool schemas, handlers and
 * refusal codes are the package's. The only repository is `comforge`, bound in code; a caller
 * names it and cannot name anything else. Every read goes to the deployed snapshot's Durable
 * Object.
 */
import { insufficientScope, type OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import {
  type AuditEvent,
  createComforgeMcpServer,
  createPrincipalServing,
  type KnowledgeHost,
  type Principal,
} from "@comforge/mcp";
import { answerFrom } from "./answer.ts";
import { audit, pseudonym } from "./audit.ts";
import { type HostConfig, parseConfig } from "./config.ts";
import { embeddedManifest } from "./embedded.ts";
import type { Env } from "./env.ts";
import { LIMITS } from "./limitState.ts";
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

/**
 * The number of JSON-RPC messages in a body: a 2025-03-26 client may send a batch, and each of its
 * messages is charged as its own request would be. Anything unparsable counts as one (the
 * serving path refuses it).
 */
export function messageCount(body: string): number {
  try {
    const parsed = JSON.parse(body) as unknown;
    return Array.isArray(parsed) ? Math.max(1, parsed.length) : 1;
  } catch {
    return 1;
  }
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

/** What one request's server needs that the principal does not carry. */
interface Exchange {
  env: Env;
  requestId: string;
  environment: HostConfig["environment"];
}

/**
 * The per-request context, keyed by the principal object `handleMcp` creates for that request and
 * hands to `serve`: the package passes that same object to `build`, and nothing a client sends
 * can produce one.
 */
const exchanges = new WeakMap<Principal, Exchange>();

const serving = createPrincipalServing({
  maxBodyBytes: HTTP_LIMITS.maxBodyBytes,
  build: (principal, { onCall }) => {
    const exchange = exchanges.get(principal);
    if (!exchange)
      throw new Error("knowledge host: a request reached the server without its checks");
    return createComforgeMcpServer({
      // Holds the per-request work until it settles, so the concurrency lease covers it.
      onCall,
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
            requestId: exchange.requestId,
            principal: principal.id,
            tool: event.tool,
            repository: event.repository,
            outcome: event.outcome,
            code: event.code,
            durationMs: event.durationMs,
            environment: exchange.environment,
          }),
      },
      knowledge: knowledgeHost(exchange.env),
      principal,
      transport: "http",
      toolset: "knowledge",
      trackerReads: { available: false, reason: "this host serves committed knowledge only" },
    });
  },
});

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

  // The body is read (bounded) before the limiter, so a batch is charged per message.
  const body = await boundedText(request, HTTP_LIMITS.maxBodyBytes);
  if (body === null) {
    record("too-large", 413, { principal: principalId });
    return jsonError(413, "request too large");
  }
  const described = describe(body);
  const weight = messageCount(body);

  const limiter = env.LIMITER.getByName(principalId);
  const acquired = await limiter.acquire(weight);
  if (!acquired.ok) {
    record(acquired.reason === "rate" ? "rate-limited" : "concurrency-limited", 429, {
      principal: principalId,
      ...described,
    });
    // A batch larger than the concurrency bound can never be served: no retry is invited.
    const never = acquired.reason === "concurrency" && weight > LIMITS.maxConcurrent;
    return jsonError(
      429,
      acquired.reason === "rate"
        ? "rate limit"
        : never
          ? `a batch of ${weight} messages is more than the ${LIMITS.maxConcurrent} concurrent requests allowed`
          : "too many concurrent requests",
      never ? {} : { "retry-after": String(acquired.retryAfterSeconds) },
    );
  }
  // The lease is released exactly once, when the exchange's work has ended: after the answer, after
  // a deadline answer while a read still runs, or after the client went away. `serve` settles only
  // once it has read the whole answer and every tool call it started has settled (the package's
  // contract), so `end(served)` waits for exactly that work. It is registered now, before anything
  // can throw or the client can disconnect, so no path skips it; calling `end` again is a no-op.
  let end: (work: Promise<unknown>) => void = () => undefined;
  const over = new Promise<unknown>((resolve) => {
    end = resolve;
  });
  ctx.waitUntil(
    over.then(
      () => limiter.release(acquired.lease),
      () => limiter.release(acquired.lease),
    ),
  );
  let status = 500;
  let outcome = "error";
  try {
    const principal: Principal = {
      id: principalId,
      profiles: ["read-only"],
      repositories: [REPOSITORY_ID],
    };
    exchanges.set(principal, { env, requestId, environment: config.environment });
    // The body was decoded and is sent again as text: its length is the new body's, not the header's.
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    const forwarded = new Request(request.url, { method: "POST", headers, body });
    const served = serving.serve(forwarded, principal);
    end(served);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), HTTP_LIMITS.deadlineMs);
    });
    let response: Response | "deadline";
    try {
      response = await Promise.race([served, deadline]);
    } finally {
      clearTimeout(timer);
    }
    if (response === "deadline") {
      status = 504;
      outcome = "deadline";
      return jsonError(504, "deadline exceeded");
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > HTTP_LIMITS.maxResponseBytes) {
      status = 502;
      outcome = "response-too-large";
      return jsonError(502, "response too large");
    }
    status = response.status;
    outcome = response.ok ? "ok" : "refused";
    return answerFrom(bytes, response);
  } catch {
    // Anything the serving path throws is this host's fixed 500, never the runtime's or a message.
    status = 500;
    outcome = "error";
    return jsonError(500, "internal error");
  } finally {
    // A no-op once `serve` began; if something threw before it, nothing runs and the lease goes now.
    end(Promise.resolve());
    record(outcome, status, { principal: principalId, ...described });
  }
}
