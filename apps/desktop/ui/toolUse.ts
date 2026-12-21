/**
 * Issue #206 R4 §2: an attempt's tool use, as the dispatcher's MCP proxy observed it (dispatch
 * 0.8.0+, `attempt.tools`). Read loosely: an older record has none, and the window then says
 * nothing was recorded, never "not used". What an agent says it used is never shown as use.
 */
import type { Label } from "./model.ts";

export interface ToolRow {
  tool: string;
  label: Label;
  /** Calls, e.g. "2 succeeded · 1 failed"; empty for a tool never called. */
  counts: string;
  authorized: boolean;
}

export interface ServerRows {
  server: string;
  coverage: Label;
  why: string;
  tools: ToolRow[];
}

export interface ToolUseView {
  /** What the record is worth (dispatch 0.8.0, R5): never shown as more than it is. */
  assurance: Label & { why: string };
  servers: ServerRows[];
  /** Lines in the record that did not match the policy: shown, never counted. */
  discarded: number;
  truncated: boolean;
}

interface Use {
  tool?: unknown;
  succeeded?: unknown;
  failed?: unknown;
  refused?: unknown;
}
const n = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

export function toolUseOf(tools: unknown): ToolUseView | null {
  const t = tools as
    | { schema?: unknown; servers?: unknown; discarded?: unknown; truncated?: unknown }
    | null
    | undefined;
  if (!t || t.schema !== "comforge-tool-evidence/v1" || !Array.isArray(t.servers)) return null;
  const servers = t.servers.flatMap((raw): ServerRows[] => {
    const s = raw as { server?: unknown; coverage?: unknown; authorized?: unknown; used?: unknown };
    if (typeof s.server !== "string") return [];
    const authorized = Array.isArray(s.authorized)
      ? s.authorized.filter((x): x is string => typeof x === "string")
      : [];
    const observed = s.coverage === "observed";
    if (!observed)
      return [
        {
          server: s.server,
          coverage: { text: "Not observed", tone: "neutral" },
          why: "Nothing between the agent and this server records its calls (it is not behind the dispatcher's proxy, or this agent is not held to the policy). Whether a tool was used is unknown.",
          tools: authorized.map((tool) => ({
            tool,
            label: { text: "Unknown", tone: "neutral" },
            counts: "",
            authorized: true,
          })),
        },
      ];
    const used = (Array.isArray(s.used) ? (s.used as Use[]) : []).filter(
      (u): u is Use & { tool: string } => typeof u.tool === "string",
    );
    const rows: ToolRow[] = [];
    for (const tool of new Set([...authorized, ...used.map((u) => u.tool)])) {
      const u = used.find((x) => x.tool === tool);
      const ok = n(u?.succeeded);
      const bad = n(u?.failed);
      const refused = n(u?.refused);
      const counts = [
        ok && `${ok} succeeded`,
        bad && `${bad} failed`,
        refused && `${refused} refused`,
      ]
        .filter(Boolean)
        .join(" · ");
      const label: Label = !u
        ? { text: "Not used", tone: "neutral" }
        : ok > 0
          ? { text: "Used", tone: "ok" }
          : bad > 0
            ? { text: "Called · failed", tone: "warn" }
            : { text: "Refused", tone: "error" };
      rows.push({ tool, label, counts, authorized: authorized.includes(tool) });
    }
    return [
      {
        server: s.server,
        coverage: { text: "Mediated", tone: "ok" },
        why: "Each call went through the dispatcher's MCP broker, which recorded it. Calls made around the broker are not seen. Arguments and results are never kept.",
        tools: rows,
      },
    ];
  });
  const a = (t as { assurance?: unknown }).assurance;
  const assurance: ToolUseView["assurance"] =
    a === "protected"
      ? {
          text: "Protected record",
          tone: "ok",
          why: "The agent ran under another OS identity: it could not reach the dispatcher that kept this record.",
        }
      : a === "same-user"
        ? {
            text: "Same-user record · not tamper-resistant",
            tone: "warn",
            why: "The agent ran as the dispatcher's own user. No file could be forged, but an agent with an unrestricted shell could still interfere with the dispatcher. Use a dedicated user or a container for a protected record.",
          }
        : {
            text: "Agent-writable telemetry",
            tone: "warn",
            why: "Recorded in a file the agent's user could write (before dispatch 0.8.0's broker): telemetry, not evidence.",
          };
  return { assurance, servers, discarded: n(t.discarded), truncated: t.truncated === true };
}
