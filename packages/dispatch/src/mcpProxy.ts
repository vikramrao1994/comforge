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
  io: { toClient(message: unknown): void; toServer(message: unknown): void },
): McpProxy {
  const allow = new Set(policy.allow);
  const admitted = new Set<string>();
  const refused = new Map<string, string>();
  // Ids of the client's tools/list requests: only those answers are filtered.
  const listing = new Set<string>();
  const key = (id: unknown) => JSON.stringify(id ?? null);
  const refuse = (to: (m: unknown) => void, id: unknown, why: string) =>
    to({
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: PROXY_REFUSAL, message: `refused by the repository's MCP policy: ${why}` },
    });

  return {
    fromClient(raw) {
      const m = raw as Message;
      if (!m || typeof m !== "object") return;
      // A response to a server request: none is forwarded (the proxy refused them all).
      if (m.method === undefined) return;
      // Notifications (no id) carry no capability: forwarded.
      if (m.id === undefined) {
        if (typeof m.method === "string" && m.method.startsWith("notifications/")) io.toServer(m);
        return;
      }
      if (!CLIENT_METHODS.has(m.method))
        return refuse(io.toClient, m.id, `${m.method} is not allowed`);
      if (m.method === "tools/list") listing.add(key(m.id));
      if (m.method === "tools/call") {
        const name = (m.params as { name?: unknown } | undefined)?.name;
        if (typeof name !== "string" || !admitted.has(name))
          return refuse(
            io.toClient,
            m.id,
            `tool ${typeof name === "string" ? name.slice(0, 64) : "?"} is not admitted`,
          );
      }
      io.toServer(m);
    },
    fromServer(raw) {
      const m = raw as Message;
      if (!m || typeof m !== "object") return;
      // The server asks the client for something (sampling, roots, elicitation): refused.
      if (typeof m.method === "string" && m.id !== undefined)
        return refuse(io.toServer, m.id, `${m.method} is not allowed`);
      if (typeof m.method === "string") {
        // A notification: the tool list may have changed; what was admitted is checked again
        // on the next listing, and nothing is admitted until then.
        if (m.method === "notifications/tools/list_changed") admitted.clear();
        io.toClient(m);
        return;
      }
      if (listing.has(key(m.id))) {
        listing.delete(key(m.id));
        const result = m.result as { tools?: unknown[]; nextCursor?: unknown } | undefined;
        const tools: unknown[] = [];
        for (const t of Array.isArray(result?.tools) ? result.tools : []) {
          const tool = t as {
            name?: unknown;
            inputSchema?: unknown;
            annotations?: { destructiveHint?: unknown };
          };
          if (typeof tool.name !== "string") continue;
          let why: string | null = null;
          if (!allow.has(tool.name)) why = "not-allowlisted";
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
        io.toClient({ ...m, result: { ...(result ?? {}), tools } });
        return;
      }
      io.toClient(m);
    },
    inventory: () => ({
      admitted: [...admitted].sort(),
      refused: [...refused.entries()]
        .map(([tool, reason]) => ({ tool, reason }))
        .sort((a, b) => a.tool.localeCompare(b.tool)),
    }),
  };
}
