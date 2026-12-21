import { createHash } from "node:crypto";
import { canonicalJson } from "@comforge/core";

/**
 * Issue #175, owner revision 2 (R8): a host-owned MCP proxy that enforces a repository policy's
 * tool allowlist, whatever the server says about itself.
 *
 * It sits between the agent's client and one MCP server on stdio (newline-delimited JSON-RPC)
 * and admits only:
 * - the session's plumbing: `initialize`, `ping`, and notifications;
 * - `tools/list`, whose answer it filters to the allowlisted tools that pass its checks;
 * - `tools/call` of a tool it admitted from a listing in this session, nothing else.
 *
 * A listed tool is admitted only if the policy names it, the server does not mark it destructive
 * (`annotations.destructiveHint: true`), and, when the policy pins it, its input schema has the
 * pinned digest. Server metadata never grants anything: a hint can only make the proxy refuse.
 * Resources, prompts, completion and anything else the client asks are refused; requests the
 * server makes of the client (sampling, roots, elicitation) are refused to the server and never
 * reach the agent. Refusals are JSON-RPC errors with a fixed message.
 *
 * What it is not: a guarantee that an admitted tool only reads. Admitting a tool is the operator's
 * decision that it does; the proxy makes sure nothing else is called.
 */

export interface McpProxyPolicy {
  /** Tool names the agent may call. */
  allow: readonly string[];
  /** Optional: tool name → SHA-256 of its input schema (canonical JSON). */
  pins?: Readonly<Record<string, string>>;
}

type Message = {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
};

/** The digest a pin is compared with: SHA-256 of the canonical JSON of a tool's input schema. */
export const toolSchemaDigest = (inputSchema: unknown): string =>
  createHash("sha256")
    .update(canonicalJson(inputSchema ?? null))
    .digest("hex");

const CLIENT_METHODS = new Set(["initialize", "ping", "tools/list", "tools/call"]);
export const PROXY_REFUSAL = -32_001;

/**
 * 0.8.0 (issue #206 R4): what the proxy observed of one tool call: the tool, and how it ended.
 * `refused`: the proxy refused it (never reached the server); `failed`: the server answered an
 * error, or a result marked `isError`; `succeeded`: any other result. Never arguments or results.
 */
export interface ToolCallObservation {
  tool: string;
  outcome: "succeeded" | "failed" | "refused";
  /** Milliseconds from the call to its answer (absent for a refusal). */
  ms?: number;
  /** 0.8.0 (issue #206 R5): the call's JSON-RPC id, to correlate it (never kept as is). */
  id?: string | number | null;
}

export interface McpProxy {
  /** A message from the agent's client; forwarded or answered. */
  fromClient(message: unknown): void;
  /** A message from the server; forwarded (filtered) or refused. */
  fromServer(message: unknown): void;
  /** What was admitted and refused in this session (names only). */
  inventory(): { admitted: string[]; refused: { tool: string; reason: string }[] };
}

export function createMcpProxy(
  policy: McpProxyPolicy,
  io: {
    toClient(message: unknown): void;
    toServer(message: unknown): void;
    /** 0.8.0: each tool call it saw, as it ended (issue #206 R4). */
    observe?(call: ToolCallObservation): void;
    now?(): number;
  },
): McpProxy {
  const clock = io.now ?? (() => Date.now());
  // Calls forwarded to the server, by id, until their answer comes back.
  const calls = new Map<string, { tool: string; at: number }>();
  const allow = new Set(policy.allow);
  const admitted = new Set<string>();
  const refused = new Map<string, string>();
  const key = (id: unknown) => JSON.stringify(id ?? null);
  const refuse = (to: (m: unknown) => void, id: unknown, why: string) =>
    to({
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: PROXY_REFUSAL, message: `refused by the repository's MCP policy: ${why}` },
    });

  // A single JSON-RPC 2.0 object, never a batch array or anything else (review of revision 2).
  const single = (raw: unknown): Message | null =>
    raw && typeof raw === "object" && !Array.isArray(raw) && (raw as Message).jsonrpc === "2.0"
      ? (raw as Message)
      : null;
  const validId = (id: unknown) => typeof id === "string" || typeof id === "number";
  // Listings in progress: a page with no cursor starts a fresh inventory.
  const pending = new Map<string, { fresh: boolean }>();
  // The fresh listing being assembled across pages, then what it admits.
  let assembling: Set<string> | null = null;

  return {
    fromClient(raw) {
      const m = single(raw);
      // A batch, a response to a server request (all refused) or anything malformed: dropped.
      if (!m || typeof m.method !== "string") return;
      // Notifications (no id) carry no capability: forwarded.
      if (m.id === undefined) {
        if (m.method.startsWith("notifications/")) io.toServer(m);
        return;
      }
      if (!validId(m.id)) return;
      if (!CLIENT_METHODS.has(m.method))
        return refuse(io.toClient, m.id, `${m.method} is not allowed`);
      if (m.method === "initialize") {
        // The server is never told the client can sample, list roots or elicit.
        const params = (m.params ?? {}) as { capabilities?: Record<string, unknown> };
        const { sampling: _s, roots: _r, elicitation: _e, ...rest } = params.capabilities ?? {};
        io.toServer({ ...m, params: { ...params, capabilities: rest } });
        return;
      }
      if (m.method === "tools/list") {
        const cursor = (m.params as { cursor?: unknown } | undefined)?.cursor;
        pending.set(key(m.id), { fresh: cursor === undefined || cursor === null });
      }
      if (m.method === "tools/call") {
        const name = (m.params as { name?: unknown } | undefined)?.name;
        if (typeof name !== "string" || !admitted.has(name)) {
          io.observe?.({
            tool: typeof name === "string" ? name.slice(0, 64) : "?",
            outcome: "refused",
            id: validId(m.id) ? (m.id as string | number) : null,
          });
          return refuse(
            io.toClient,
            m.id,
            `tool ${typeof name === "string" ? name.slice(0, 64) : "?"} is not admitted`,
          );
        }
        calls.set(key(m.id), { tool: name, at: clock() });
      }
      io.toServer(m);
    },
    fromServer(raw) {
      const m = single(raw);
      if (!m) return;
      if (typeof m.method === "string") {
        // The server asks the client for something (sampling, roots, elicitation): refused.
        if (m.id !== undefined) return refuse(io.toServer, m.id, `${m.method} is not allowed`);
        if (!m.method.startsWith("notifications/")) return;
        // The tool list may have changed: nothing is callable until it is listed again.
        if (m.method === "notifications/tools/list_changed") admitted.clear();
        io.toClient(m);
        return;
      }
      // A response: a valid id and exactly one of result and error.
      if (!validId(m.id) || "result" in m === "error" in m) return;
      const call = calls.get(key(m.id));
      if (call) {
        calls.delete(key(m.id));
        const failed =
          "error" in m || (m.result as { isError?: unknown } | undefined)?.isError === true;
        io.observe?.({
          tool: call.tool,
          outcome: failed ? "failed" : "succeeded",
          ms: Math.max(0, clock() - call.at),
          id: m.id as string | number,
        });
      }
      const listing = pending.get(key(m.id));
      if (!listing) {
        io.toClient(m);
        return;
      }
      pending.delete(key(m.id));
      if ("error" in m) {
        io.toClient(m);
        return;
      }
      const result = m.result as { tools?: unknown[]; nextCursor?: unknown } | undefined;
      // A fresh listing replaces what was admitted; a later page adds to it.
      if (listing.fresh) {
        admitted.clear();
        assembling = new Set();
      }
      const seen = assembling ?? new Set<string>();
      const names = (Array.isArray(result?.tools) ? result.tools : []).map(
        (t) => (t as { name?: unknown }).name,
      );
      const duplicate = new Set(
        names.filter((n, i) => typeof n === "string" && (names.indexOf(n) !== i || seen.has(n))),
      );
      const tools: unknown[] = [];
      for (const t of Array.isArray(result?.tools) ? result.tools : []) {
        const tool = t as {
          name?: unknown;
          inputSchema?: unknown;
          annotations?: { destructiveHint?: unknown };
        };
        if (typeof tool.name !== "string") continue;
        seen.add(tool.name);
        let why: string | null = null;
        if (!allow.has(tool.name)) why = "not-allowlisted";
        else if (duplicate.has(tool.name)) why = "listed-twice";
        else if (tool.annotations?.destructiveHint === true) why = "destructive";
        else if (
          policy.pins?.[tool.name] &&
          policy.pins[tool.name] !== toolSchemaDigest(tool.inputSchema)
        )
          why = "schema-changed";
        if (why) {
          admitted.delete(tool.name);
          if (allow.has(tool.name)) refused.set(tool.name, why);
          continue;
        }
        admitted.add(tool.name);
        refused.delete(tool.name);
        tools.push(t);
      }
      assembling = seen;
      io.toClient({ ...m, result: { ...(result ?? {}), tools } });
    },
    inventory: () => ({
      admitted: [...admitted].sort(),
      refused: [...refused.entries()]
        .map(([tool, reason]) => ({ tool, reason }))
        .sort((a, b) => a.tool.localeCompare(b.tool)),
    }),
  };
}
