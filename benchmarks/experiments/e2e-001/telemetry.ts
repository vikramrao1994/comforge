/**
 * Cost: none — reads a client's stream-json transcript after the fact; never starts a model
 *
 * Per-turn usage and a sanitized trace for one session, so an interrupted session still has
 * what the provider reported before it stopped. The frozen collector (benchmarks/collectors.ts)
 * takes totals only from the terminal `result` line; a session killed on a soft limit has none,
 * and its totals stay null there. This module adds, without changing that collector:
 *
 *  - observed usage: one entry per provider message (`message.id`), summed across messages. A
 *    message's content blocks arrive as several `assistant` lines that repeat the same usage;
 *    each field is taken once per message, at its largest value, so nothing is counted twice.
 *    Without a `result` line the sums are a lower bound (`complete: false`): a turn cut off
 *    mid-message, and anything the client did not stream, are missing. Never imputed.
 *  - reconciliation: with a `result` line, the observed sums next to the result's totals.
 *  - a trace: turns, tool calls (name, a redacted input preview), tool results (error flag, a
 *    refusal code when the result is a comforge error, size), retries, compactions and the
 *    result, each with its arrival time. Model prose is never kept, only its length.
 *
 * Traces hold synthetic-world material only (the fixture repository, the synthetic tracker);
 * they are redacted with the same context as result records and checked with assertRedacted
 * before they are written. The runner keeps them in the owner's run directory, outside Git.
 */
import { assertRedacted, type RedactionContext, redactDeep } from "../../redact.ts";

export interface UsageFields {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}

export interface ObservedUsage extends UsageFields {
  /** Distinct provider messages that carried usage. */
  messages: number;
  /** Σ per message of input + cache creation + cache read: what was processed, turn by turn. */
  contextCumulative: number;
  /** The largest single message's context. */
  peakContext: number | null;
  /** True only when the client's terminal result line was seen. */
  complete: boolean;
  /** Why the sums are not complete, when they are not. */
  incomplete: ("no-result-line" | "truncated-line" | "message-without-usage")[];
}

export interface ResultTotals extends UsageFields {
  numTurns: number | null;
  isError: boolean | null;
}

export interface Reconciliation {
  /** result − observed, per field; positive means the stream showed less than the result. */
  delta: UsageFields;
  /** The result's totals, when it carried usage. */
  result: ResultTotals;
}

export type TraceEvent =
  | {
      t: number | null;
      kind: "init";
      tools: number | null;
      mcp: { name: string; status: string }[];
    }
  | {
      t: number | null;
      kind: "turn";
      n: number;
      usage: UsageFields | null;
      textChars: number;
      toolCalls: { id: string; name: string; input: string }[];
    }
  | {
      t: number | null;
      kind: "tool-result";
      id: string;
      name: string | null;
      isError: boolean;
      code: string | null;
      chars: number;
    }
  | { t: number | null; kind: "retry"; category: string }
  | { t: number | null; kind: "compaction" }
  | {
      t: number | null;
      kind: "result";
      subtype: string | null;
      isError: boolean | null;
      numTurns: number | null;
    };

export interface SessionTelemetry {
  observed: ObservedUsage;
  reconciliation: Reconciliation | null;
  retries: number;
  compactions: number;
  trace: TraceEvent[];
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const fields = (u: Record<string, unknown> | undefined): UsageFields | null => {
  if (!u) return null;
  const f = {
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheCreationTokens: n(u.cache_creation_input_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
  };
  if (Object.values(f).every((v) => v === null)) return null;
  return {
    inputTokens: f.inputTokens ?? 0,
    outputTokens: f.outputTokens ?? 0,
    cacheCreationTokens: f.cacheCreationTokens ?? 0,
    cacheReadTokens: f.cacheReadTokens ?? 0,
  };
};
const zero = (): UsageFields => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
});
const KEYS = ["inputTokens", "outputTokens", "cacheCreationTokens", "cacheReadTokens"] as const;

/** The refusal code of a comforge MCP or CLI error result, if the text is one. */
function refusalCode(text: string): string | null {
  const m = text.match(/"schema":"comforge-(?:mcp-)?error\/v1"[^}]*?"code":"([a-z0-9-]+)"/);
  if (m) return m[1] as string;
  const c = text.match(/^\{"ok":false,"error":"([a-z0-9-]+)"/);
  return c ? (c[1] as string) : null;
}

/** What a tool call did, short and redacted later: the command, path or argument names. */
function inputPreview(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const pick =
    typeof i.command === "string"
      ? i.command
      : typeof i.file_path === "string"
        ? i.file_path
        : typeof i.pattern === "string"
          ? i.pattern
          : name.startsWith("mcp__")
            ? JSON.stringify(
                Object.fromEntries(
                  Object.entries(i).map(([k, v]) => [
                    k,
                    typeof v === "object" && v !== null ? `{${Object.keys(v).join(",")}}` : v,
                  ]),
                ),
              )
            : Object.keys(i).join(",");
  return pick.length > 240 ? `${pick.slice(0, 240)}…` : pick;
}

/**
 * Telemetry for one session from its stream-json text. `lineTimes[i]` is the arrival time (ms
 * from session start) of the i-th non-empty line, when the supervisor recorded it.
 */
export function sessionTelemetry(
  stdout: string,
  lineTimes: readonly number[] = [],
  redaction: RedactionContext = {},
): SessionTelemetry {
  const perMessage = new Map<string, UsageFields>();
  const trace: TraceEvent[] = [];
  const toolNames = new Map<string, string>();
  const incomplete = new Set<ObservedUsage["incomplete"][number]>();
  let result: Record<string, unknown> | null = null;
  let retries = 0;
  let compactions = 0;
  let turns = 0;
  const lines = stdout.split("\n").filter((l) => l.trim());
  lines.forEach((line, i) => {
    const t = lineTimes[i] ?? null;
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // Only the last line can be cut off by a kill; earlier ones are complete records.
      if (i === lines.length - 1) incomplete.add("truncated-line");
      return;
    }
    if (m.type === "system" && m.subtype === "init") {
      trace.push({
        t,
        kind: "init",
        tools: Array.isArray(m.tools) ? m.tools.length : null,
        mcp: Array.isArray(m.mcp_servers)
          ? (m.mcp_servers as { name?: unknown; status?: unknown }[]).map((s) => ({
              name: String(s.name),
              status: String(s.status),
            }))
          : [],
      });
    } else if (m.type === "system" && m.subtype === "api_retry") {
      retries++;
      const e = m.error as Record<string, unknown> | string | undefined;
      trace.push({
        t,
        kind: "retry",
        category: String(
          (typeof e === "object" && e ? (e.type ?? e.category) : e) ?? m.error_status ?? "unknown",
        ).slice(0, 60),
      });
    } else if (m.type === "system" && m.subtype === "compact_boundary") {
      compactions++;
      trace.push({ t, kind: "compaction" });
    } else if (m.type === "result") {
      result = m;
      trace.push({
        t,
        kind: "result",
        subtype: typeof m.subtype === "string" ? m.subtype : null,
        isError: typeof m.is_error === "boolean" ? m.is_error : null,
        numTurns: n(m.num_turns),
      });
    }
    const message = m.message as
      | { id?: string; usage?: Record<string, unknown>; content?: unknown }
      | undefined;
    const content = Array.isArray(message?.content)
      ? (message.content as Record<string, unknown>[])
      : [];
    if (m.type === "assistant" && message) {
      const id = typeof message.id === "string" ? message.id : `anon-line-${i}`;
      const u = fields(message.usage);
      const first = !perMessage.has(id);
      if (u) {
        const prev = perMessage.get(id) ?? zero();
        perMessage.set(
          id,
          Object.fromEntries(
            KEYS.map((k) => [k, Math.max(prev[k], u[k])]),
          ) as unknown as UsageFields,
        );
      } else if (first) incomplete.add("message-without-usage");
      const calls = content
        .filter((c) => c.type === "tool_use")
        .map((c) => {
          const callId = String(c.id ?? "");
          toolNames.set(callId, String(c.name));
          return { id: callId, name: String(c.name), input: inputPreview(String(c.name), c.input) };
        });
      const textChars = content
        .filter((c) => c.type === "text" || c.type === "thinking")
        .reduce((a, c) => a + String(c.text ?? c.thinking ?? "").length, 0);
      if (first) turns++;
      trace.push({ t, kind: "turn", n: turns, usage: u, textChars, toolCalls: calls });
    }
    if (m.type === "user")
      for (const c of content) {
        if (c.type !== "tool_result") continue;
        const v = c.content;
        const text = typeof v === "string" ? v : JSON.stringify(v ?? "");
        const id = String(c.tool_use_id ?? "");
        trace.push({
          t,
          kind: "tool-result",
          id,
          name: toolNames.get(id) ?? null,
          isError: c.is_error === true,
          code: refusalCode(text),
          chars: text.length,
        });
      }
  });
  const sums = zero();
  let contextCumulative = 0;
  let peak: number | null = null;
  for (const u of perMessage.values()) {
    for (const k of KEYS) sums[k] += u[k];
    const ctx = u.inputTokens + u.cacheCreationTokens + u.cacheReadTokens;
    contextCumulative += ctx;
    peak = Math.max(peak ?? 0, ctx);
  }
  if (!result) incomplete.add("no-result-line");
  const r = result as Record<string, unknown> | null;
  const ru = fields(r?.usage as Record<string, unknown> | undefined);
  const observed: ObservedUsage = {
    ...sums,
    messages: perMessage.size,
    contextCumulative,
    peakContext: peak,
    complete: r !== null && ru !== null,
    incomplete: [...incomplete],
  };
  const reconciliation: Reconciliation | null =
    r && ru
      ? {
          delta: Object.fromEntries(
            KEYS.map((k) => [k, ru[k] - sums[k]]),
          ) as unknown as UsageFields,
          result: {
            ...ru,
            numTurns: n(r.num_turns),
            isError: typeof r.is_error === "boolean" ? r.is_error : null,
          },
        }
      : null;
  const out = { observed, reconciliation, retries, compactions, trace };
  return redaction.env || redaction.roots ? redactDeep(out, redaction) : out;
}

/**
 * A run's usage across its sessions. Totals are the result lines' when every session has one
 * (the frozen collector's `totals`), otherwise the observed sums, labelled a lower bound.
 */
export function runUsage(sessions: readonly SessionTelemetry[]) {
  const complete = sessions.every((s) => s.observed.complete);
  const pick = (s: SessionTelemetry): UsageFields =>
    s.reconciliation ? s.reconciliation.result : s.observed;
  const total = zero();
  for (const s of sessions) for (const k of KEYS) total[k] += pick(s)[k];
  return {
    ...total,
    tokens: KEYS.reduce((a, k) => a + total[k], 0),
    complete,
    basis: complete ? ("result-lines" as const) : ("lower-bound" as const),
    sessionsComplete: sessions.filter((s) => s.observed.complete).length,
    sessions: sessions.length,
    peakContext: sessions.reduce<number | null>(
      (a, s) => (s.observed.peakContext === null ? a : Math.max(a ?? 0, s.observed.peakContext)),
      null,
    ),
  };
}

/** Throws when a trace holds a credential pattern, a home path or one of `forbidden`. */
export function scanTrace(trace: readonly TraceEvent[], forbidden: string[] = []): void {
  assertRedacted(trace, forbidden);
}
