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
  /** 0.8.0 (R5): forwarded, and the session ended before an answer came back. */
  interrupted?: number;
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

/**
 * How the record was made, and what it is worth (issue #206 R5):
 * - `protected`: the dispatcher's broker mediated each call, and the agent runs under another OS
 *   identity (a `dedicated-user` or `container` deployment): it cannot reach the record.
 * - `same-user`: the broker mediated each call, but the agent runs as the dispatcher's own user:
 *   no file to forge, yet an agent with an unrestricted shell could tamper with the process.
 *   Not tamper-resistant.
 * - `agent-writable`: a record file the agent's user can write (before the broker): telemetry.
 */
export type EvidenceAssurance = "protected" | "same-user" | "agent-writable";

export interface ToolEvidence {
  schema: "comforge-tool-evidence/v1";
  /** 0.8.0 (R5): absent on a record from before the broker: read as `agent-writable`. */
  method?: "broker" | "proxy-file";
  assurance?: EvidenceAssurance;
  /** The attempt and the policy digest the calls were made under. */
  attempt?: number;
  policy?: string;
  /** Broker sessions refused (a wrong token, an unknown server). */
  refusedSessions?: number;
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
    method: "proxy-file",
    assurance: "agent-writable",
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

/**
 * 0.8.0 (issue #206 R5): the evidence of one attempt from its broker's records. Every record is
 * a call the broker carried or refused; only the policy's own servers and tools are counted.
 */
export function brokerEvidence(input: {
  policy: Pick<EffectivePolicy, "mcp" | "digest">;
  attempt: number;
  records: readonly {
    attempt: number;
    server: string;
    tool: string;
    outcome: "succeeded" | "failed" | "refused" | "interrupted";
  }[];
  assurance: "protected" | "same-user";
  refusedSessions: number;
  truncated?: boolean;
}): ToolEvidence | null {
  const servers = input.policy.mcp.servers;
  if (servers.length === 0) return null;
  const enforced = input.policy.mcp.enforcement === "enforced";
  const used = new Map<string, Map<string, ToolUse>>();
  let discarded = 0;
  for (const r of input.records) {
    const server = servers.find((s) => s.id === r.server);
    // A record of another attempt, or of a server this policy does not hold, is not this one's.
    if (r.attempt !== input.attempt || !server || !NAME.test(r.tool)) {
      discarded += 1;
      continue;
    }
    const tools = used.get(r.server) ?? new Map<string, ToolUse>();
    const u = tools.get(r.tool) ?? { tool: r.tool, succeeded: 0, failed: 0, refused: 0 };
    if (r.outcome === "interrupted") u.interrupted = (u.interrupted ?? 0) + 1;
    else u[r.outcome] += 1;
    tools.set(r.tool, u);
    used.set(r.server, tools);
  }
  return {
    schema: "comforge-tool-evidence/v1",
    method: "broker",
    assurance: input.assurance,
    attempt: input.attempt,
    policy: input.policy.digest,
    refusedSessions: input.refusedSessions,
    servers: servers.map((s) => {
      const brokered = enforced && s.mode === "proxied";
      return {
        server: s.id,
        coverage: brokered ? ("observed" as const) : ("unobserved" as const),
        authorized: [...s.tools],
        used: brokered
          ? [...(used.get(s.id)?.values() ?? [])].sort((a, b) => a.tool.localeCompare(b.tool))
          : [],
      };
    }),
    discarded,
    truncated: input.truncated === true,
  };
}

/**
 * 0.8.0 (issue #206 R5): the portable summary of one attempt's tool use, for status, events,
 * the MCP dispatch control and, when the repository opts in, the completion report. Counts and
 * names only: never arguments, results, URLs or credentials. What it does not say: whether a
 * tool's answer was right.
 */
export interface ToolUseSummary {
  schema: "comforge-tool-use-summary/v1";
  attempt: number | null;
  /** The head the job verified, when it has one: the summary is bound to that delivery. */
  head: string | null;
  policy: string | null;
  method: "broker" | "proxy-file";
  assurance: EvidenceAssurance;
  /** full: every server was mediated; partial: some were not; none: nothing was mediated. */
  coverage: "full" | "partial" | "none";
  calls: { succeeded: number; failed: number; refused: number; interrupted: number };
  servers: {
    server: string;
    coverage: "observed" | "unobserved";
    tools: {
      tool: string;
      status: ToolStatus | "interrupted";
      succeeded: number;
      failed: number;
      refused: number;
      interrupted: number;
    }[];
  }[];
  discarded: number;
  refusedSessions: number;
}

export function toolUseSummary(ev: ToolEvidence, head: string | null = null): ToolUseSummary {
  const calls = { succeeded: 0, failed: 0, refused: 0, interrupted: 0 };
  const servers = ev.servers.map((s) => ({
    server: s.server,
    coverage: s.coverage,
    tools: [...new Set([...s.authorized, ...s.used.map((u) => u.tool)])].map((tool) => {
      const u = s.used.find((x) => x.tool === tool);
      const row = {
        succeeded: u?.succeeded ?? 0,
        failed: u?.failed ?? 0,
        refused: u?.refused ?? 0,
        interrupted: u?.interrupted ?? 0,
      };
      calls.succeeded += row.succeeded;
      calls.failed += row.failed;
      calls.refused += row.refused;
      calls.interrupted += row.interrupted;
      const status =
        s.coverage === "observed" &&
        !u?.succeeded &&
        !u?.failed &&
        !u?.refused &&
        row.interrupted > 0
          ? ("interrupted" as const)
          : toolStatus(s, tool);
      return { tool, status, ...row };
    }),
  }));
  const observed = ev.servers.filter((s) => s.coverage === "observed").length;
  return {
    schema: "comforge-tool-use-summary/v1",
    attempt: ev.attempt ?? null,
    head,
    policy: ev.policy ?? null,
    method: ev.method ?? "proxy-file",
    assurance: ev.assurance ?? "agent-writable",
    coverage: observed === 0 ? "none" : observed === ev.servers.length ? "full" : "partial",
    calls,
    servers,
    discarded: ev.discarded,
    refusedSessions: ev.refusedSessions ?? 0,
  };
}

const ASSURANCE_WORDS: Record<EvidenceAssurance, string> = {
  protected: "protected record",
  "same-user": "same-user record, not tamper-resistant",
  "agent-writable": "agent-writable telemetry",
};

/** One bounded, redacted line for a completion report (at most `max` characters). */
export function toolUseLine(s: ToolUseSummary, max = 600): string {
  const parts = s.servers.map((sv) =>
    sv.coverage === "unobserved"
      ? `${sv.server}: not observed`
      : `${sv.server}: ${
          sv.tools
            .filter((t) => t.succeeded + t.failed + t.refused + t.interrupted > 0)
            .map(
              (t) =>
                `${t.tool} ${[t.succeeded && `${t.succeeded} ok`, t.failed && `${t.failed} failed`, t.refused && `${t.refused} refused`, t.interrupted && `${t.interrupted} interrupted`].filter(Boolean).join("/")}`,
            )
            .join(", ") || "no tool called"
        }`,
  );
  const line = `Tool use (dispatcher ${s.method === "broker" ? "broker" : "proxy file"}, ${ASSURANCE_WORDS[s.assurance]}, attempt ${s.attempt ?? "?"}${s.head ? ` at ${s.head.slice(0, 12)}` : ""}): ${parts.join("; ")}. A successful call does not mean its answer was right.`;
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}
