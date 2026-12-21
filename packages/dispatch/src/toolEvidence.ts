import type { EffectivePolicy } from "./policy.ts";

/**
 * 0.8.0 (issue #206 R4 §2): what an attempt's tool use was, as a trusted boundary saw it.
 *
 * The only boundary that sees an MCP tool call is the dispatcher's MCP proxy, and only for a
 * `proxied` server that the client was held to (`mcp.enforcement` `enforced`). For every other
 * server, and for every other kind of tool, nothing observes the call: its coverage is
 * `unobserved`, never "not used". What the agent says it used is not evidence and is not read.
 *
 * Kept: the server alias, the tool name and counts per outcome. Never arguments, results,
 * paths or secrets. The record file is written by the proxy, which runs as the agent's user:
 * a line that does not match the policy (an unknown server, a tool that could not have been
 * admitted, a malformed line) is discarded and counted, so tampering shows as `discarded`.
 */
export interface ToolUse {
  tool: string;
  succeeded: number;
  failed: number;
  /** Refused by the proxy: not on the allowlist, destructive or a changed pinned schema. */
  refused: number;
}

export interface ServerToolEvidence {
  server: string;
  /** observed: behind the proxy under an enforced policy; unobserved: nothing saw its calls. */
  coverage: "observed" | "unobserved";
  /** The tools the policy allows on it (what was authorized). */
  authorized: string[];
  /** Observed calls, per tool. Empty while observed means none of its tools was used. */
  used: ToolUse[];
}

export interface ToolEvidence {
  schema: "comforge-tool-evidence/v1";
  servers: ServerToolEvidence[];
  /** Record lines that did not match the policy or the format, and were not counted. */
  discarded: number;
  /** True when the record held more lines than are read: the counts are a lower bound. */
  truncated: boolean;
}

export const TOOL_EVIDENCE_MAX_LINES = 2000;
const OUTCOMES = new Set(["succeeded", "failed", "refused"]);
const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Builds the evidence for one attempt from the proxy's record (null: no record was written). */
export function toolEvidence(
  policy: Pick<EffectivePolicy, "mcp">,
  record: string | null,
): ToolEvidence | null {
  const servers = policy.mcp.servers;
  if (servers.length === 0) return null;
  const enforced = policy.mcp.enforcement === "enforced";
  const observed = new Map(
    servers
      .filter((s) => enforced && s.mode === "proxied")
      .map((s) => [s.id, new Map<string, ToolUse>()]),
  );
  let discarded = 0;
  const lines = (record ?? "").split("\n").filter((l) => l.trim().length > 0);
  const truncated = lines.length > TOOL_EVIDENCE_MAX_LINES;
  for (const line of lines.slice(0, TOOL_EVIDENCE_MAX_LINES)) {
    let m: unknown;
    try {
      m = JSON.parse(line);
    } catch {
      discarded += 1;
      continue;
    }
    const r = m as { schema?: unknown; server?: unknown; tool?: unknown; outcome?: unknown };
    const tools = typeof r.server === "string" ? observed.get(r.server) : undefined;
    const allowed = servers.find((s) => s.id === r.server)?.tools ?? [];
    if (
      r.schema !== "comforge-mcp-call/v1" ||
      !tools ||
      typeof r.tool !== "string" ||
      !NAME.test(r.tool) ||
      typeof r.outcome !== "string" ||
      !OUTCOMES.has(r.outcome) ||
      // The proxy forwards only allowlisted tools: a carried call to any other tool is forged.
      (r.outcome !== "refused" && !allowed.includes(r.tool))
    ) {
      discarded += 1;
      continue;
    }
    const use = tools.get(r.tool) ?? { tool: r.tool, succeeded: 0, failed: 0, refused: 0 };
    use[r.outcome as "succeeded" | "failed" | "refused"] += 1;
    tools.set(r.tool, use);
  }
  return {
    schema: "comforge-tool-evidence/v1",
    servers: servers.map((s) => {
      const tools = observed.get(s.id);
      return {
        server: s.id,
        coverage: tools ? ("observed" as const) : ("unobserved" as const),
        authorized: [...s.tools],
        used: tools ? [...tools.values()].sort((a, b) => a.tool.localeCompare(b.tool)) : [],
      };
    }),
    discarded,
    truncated,
  };
}

/** The status of one authorized tool, from the evidence: never inferred where nothing observed. */
export type ToolStatus = "succeeded" | "failed" | "denied" | "not-used" | "unobserved";

export function toolStatus(server: ServerToolEvidence, tool: string): ToolStatus {
  if (server.coverage === "unobserved") return "unobserved";
  const use = server.used.find((u) => u.tool === tool);
  if (!use) return "not-used";
  if (use.succeeded > 0) return "succeeded";
  if (use.failed > 0) return "failed";
  return "denied";
}
