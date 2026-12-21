import { toolSchemaDigest } from "./mcpProxy.ts";

/**
 * 0.8.0 (issue #206 R4 §1): what one owner-initiated handshake with an MCP server found:
 * `initialize` then `tools/list`, nothing else, under a deadline. Never automatic.
 *
 * Kept: the server's own name and version, and per tool its name, its read-only and
 * destructive hints and its input-schema digest (the value a policy pin takes). Descriptions
 * and schemas themselves are server text and are not kept. Hints are the server's word, shown
 * as such: they never grant anything (the proxy refuses a destructive tool whatever the policy).
 */
export interface ProbedTool {
  name: string;
  readOnlyHint: boolean | null;
  destructiveHint: boolean | null;
  pin: string;
}

export interface McpProbe {
  schema: "comforge-mcp-probe/v1";
  ok: boolean;
  server: { name: string | null; version: string | null };
  tools: ProbedTool[];
  /** Why it did not complete: no answer in time, the server exited, or answered off-protocol. */
  failure: "timeout" | "exited" | "protocol" | null;
  /** True when the server listed more tools than are kept (200). */
  truncated: boolean;
}

export const PROBE_MAX_TOOLS = 200;
const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const text = (v: unknown, max = 64): string | null =>
  typeof v === "string" && v.length > 0 ? v.replace(/[^\x20-\x7e]/g, "").slice(0, max) : null;
const hint = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function probeResult(
  initialize: unknown,
  list: unknown,
  failure: McpProbe["failure"],
): McpProbe {
  const info = (initialize as { result?: { serverInfo?: { name?: unknown; version?: unknown } } })
    ?.result?.serverInfo;
  const raw = (list as { result?: { tools?: unknown } })?.result?.tools;
  const tools = Array.isArray(raw) ? raw : [];
  const kept = tools
    .filter(
      (t): t is { name: string; inputSchema?: unknown; annotations?: Record<string, unknown> } =>
        typeof (t as { name?: unknown })?.name === "string" &&
        NAME.test((t as { name: string }).name),
    )
    .slice(0, PROBE_MAX_TOOLS)
    .map((t) => ({
      name: t.name,
      readOnlyHint: hint(t.annotations?.readOnlyHint),
      destructiveHint: hint(t.annotations?.destructiveHint),
      pin: toolSchemaDigest(t.inputSchema),
    }));
  const listed = failure === null && Array.isArray(raw);
  return {
    schema: "comforge-mcp-probe/v1",
    ok: listed,
    server: { name: text(info?.name), version: text(info?.version, 32) },
    tools: kept,
    failure: failure ?? (listed ? null : "protocol"),
    truncated: tools.length > PROBE_MAX_TOOLS,
  };
}
