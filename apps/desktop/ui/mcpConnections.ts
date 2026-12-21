/**
 * Issue #206 R4 §1: MCP connections. What the engine discovered in each agent client's own
 * settings (`dispatch mcp`), what an owner's handshake listed (`dispatch mcp-probe`), and how a
 * chosen server becomes one entry of the repository's policy. Nothing here imports, trusts or
 * starts a server: the owner chooses, the handshake is confirmed natively, the save is reviewed.
 */
import type { Label } from "./model.ts";
import type { McpPolicyServer, McpRemoteAuth } from "./permissions.ts";

export type McpClient = "claude-code" | "codex" | "opencode";
export type McpScope = "user" | "local" | "project";

export interface DiscoveredServer {
  client: McpClient;
  scope: McpScope;
  source: string;
  alias: string;
  transport: string;
  command: string | null;
  resolvedCommand: string | null;
  args: (string | null)[];
  envNames: string[];
  host: string | null;
  /** dispatch 0.8.0 (R5): a remote server's URL as a policy names it (origin and path), or null. */
  url?: string | null;
  enabled: boolean;
  compatibility: { ok: true } | { ok: false; reason: string };
  inPolicy: string | null;
}

export interface PolicyServerState {
  alias: string;
  state: "present" | "command-missing" | "remote";
  differsFrom: string[];
}

export interface Discovery {
  servers: DiscoveredServer[];
  unreadable: string[];
  policy: PolicyServerState[];
}

export interface ProbedTool {
  name: string;
  readOnlyHint: boolean | null;
  destructiveHint: boolean | null;
  pin: string;
}

export interface Probe {
  ok: boolean;
  server: { name: string | null; version: string | null };
  tools: ProbedTool[];
  failure: "timeout" | "exited" | "protocol" | null;
  truncated: boolean;
}

export const CLIENT_NAME: Record<McpClient, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
};
export const SCOPE_NAME: Record<McpScope, string> = {
  user: "your settings",
  local: "this checkout, in your settings",
  project: "the checkout's .mcp.json",
};

const REASON: Record<string, string> = {
  "client-not-enforceable":
    "This client cannot be given exactly a repository's servers: a job there gets none.",
  "not-stdio": "Not a transport the dispatcher's broker speaks.",
  "legacy-sse": "Legacy SSE transport: not supported. Use the server's Streamable HTTP endpoint.",
  "hidden-url":
    "Its URL path looks like it holds a secret: add it by hand with a credential reference.",
  "command-not-found": "Its command is not installed where the dispatcher runs.",
  "hidden-arguments": "An argument looks like a secret: enter the server by hand instead.",
  "unreadable-entry": "Written in a form that is not read; nothing is guessed.",
};

export function compatibilityOf(s: DiscoveredServer): Label & { why: string } {
  if (s.inPolicy)
    return { text: "In this policy", tone: "ok", why: `Allowed here as ${s.inPolicy}.` };
  if (s.compatibility.ok)
    return {
      text: "Can be added",
      tone: "ok",
      why:
        s.transport === "http"
          ? "A remote server (Streamable HTTP) the dispatcher's broker can reach for this repository."
          : "A local server this repository's policy can hold.",
    };
  return {
    text: "Cannot be held",
    tone: "neutral",
    why: REASON[s.compatibility.reason] ?? "Not supported.",
  };
}

export function readDiscovery(v: unknown): Discovery | null {
  const d = (v as { discovery?: unknown } | null)?.discovery as Partial<Discovery> | undefined;
  if (!d || !Array.isArray(d.servers)) return null;
  return {
    servers: d.servers as DiscoveredServer[],
    unreadable: Array.isArray(d.unreadable) ? d.unreadable : [],
    policy: Array.isArray(d.policy) ? d.policy : [],
  };
}

export function readProbe(v: unknown): Probe | null {
  const p = (v as { probe?: unknown } | null)?.probe as Partial<Probe> | undefined;
  if (!p || !Array.isArray(p.tools)) return null;
  return {
    ok: p.ok === true,
    server: p.server ?? { name: null, version: null },
    tools: p.tools as ProbedTool[],
    failure: p.failure ?? null,
    truncated: p.truncated === true,
  };
}

export const PROBE_FAILURE: Record<NonNullable<Probe["failure"]>, string> = {
  timeout: "The server did not answer within 10 seconds. It was stopped.",
  exited: "The server stopped before it listed its tools. It may need a value it was not given.",
  protocol: "The server answered, but not with a list of tools.",
};

/** A tool the proxy would refuse whatever the policy says: never offered. */
export const refusedTool = (t: ProbedTool) => t.destructiveHint === true;

/** A policy alias from a client's alias: lower case, letters, digits and dashes. */
export function aliasFor(alias: string, taken: readonly string[]): string {
  const base =
    alias
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^[^a-z]+/, "")
      .replace(/-+$/, "")
      .slice(0, 28) || "server";
  let out = base;
  for (let i = 2; taken.includes(out); i++) out = `${base}-${i}`;
  return out;
}

/**
 * The policy entry for a discovered server and the tools the owner chose, each pinned to the
 * schema the handshake saw. Null when it cannot be held, or nothing was chosen.
 */
export function policyServerFrom(
  s: DiscoveredServer,
  probe: Probe,
  chosen: readonly string[],
  /** A remote server's sign-in, chosen by the owner (dispatch 0.8.0, R5). */
  auth: McpRemoteAuth = { kind: "none" },
): McpPolicyServer | null {
  if (!s.compatibility.ok) return null;
  const tools = probe.tools.filter((t) => chosen.includes(t.name) && !refusedTool(t));
  if (tools.length === 0) return null;
  const pins = Object.fromEntries(tools.map((t) => [t.name, t.pin]));
  if (s.transport === "http") {
    if (!s.url?.startsWith("https://")) return null;
    return { url: s.url, auth, tools: tools.map((t) => t.name), readOnly: true, pins };
  }
  if (s.args.some((a) => a === null)) return null;
  const command = s.resolvedCommand ?? s.command;
  if (!command?.startsWith("/")) return null;
  return {
    command,
    args: s.args as string[],
    env: s.envNames,
    tools: tools.map((t) => t.name),
    readOnly: true,
    pins,
  };
}

/** How one policy server stands: stale, drifted, a pinned schema that changed, or in order. */
export function policyStateOf(
  alias: string,
  server: McpPolicyServer,
  state: PolicyServerState | undefined,
  probe: Probe | undefined,
): (Label & { why: string })[] {
  const out: (Label & { why: string })[] = [];
  if (state?.state === "command-missing")
    out.push({
      text: "Stale",
      tone: "error",
      why: `Its command ${server.command} is not there any more: a job cannot start it.`,
    });
  if (state?.differsFrom.length)
    out.push({
      text: "Differs from client settings",
      tone: "warn",
      why: `${state.differsFrom.map((x) => x.replace(/^(.*):(.*)$/, (_, c: string, sc: string) => `${CLIENT_NAME[c as McpClient] ?? c} (${sc})`)).join(", ")} also define ${alias}, started differently. The policy's own entry is what a job gets.`,
    });
  if (probe?.ok) {
    const changed = Object.entries(server.pins ?? {}).filter(
      ([t, pin]) => probe.tools.find((x) => x.name === t)?.pin !== pin,
    );
    const gone = server.tools.filter((t) => !probe.tools.some((x) => x.name === t));
    if (changed.length)
      out.push({
        text: "Pinned schema changed",
        tone: "warn",
        why: `The proxy will refuse ${changed.map(([t]) => t).join(", ")} until you review and pin again.`,
      });
    if (gone.length)
      out.push({
        text: "Tool gone",
        tone: "warn",
        why: `The server no longer lists ${gone.join(", ")}.`,
      });
  }
  if (server.mode === "declared")
    out.push({
      text: "Not behind the proxy",
      tone: "warn",
      why: "Started as is: its tool list and read-only claim are your word, and its calls are not observed.",
    });
  if (out.length === 0)
    out.push({ text: "In order", tone: "ok", why: "Its command is there and nothing differs." });
  return out;
}

/** A policy server in readiness (dispatch 0.8.0): its status, reasons and, when probed, the stage. */
export interface McpReadinessEntry {
  server: string;
  status: "ready" | "missing" | "unsupported" | "unverified";
  reasons: string[];
  env: string[];
  probe?: { stage: string; reason: string | null; tools: number; at: string };
}

export const MCP_STATUS: Record<McpReadinessEntry["status"], Label> = {
  ready: { text: "Ready", tone: "ok" },
  missing: { text: "Missing", tone: "error" },
  unsupported: { text: "Not for this agent", tone: "neutral" },
  unverified: { text: "Not behind the proxy", tone: "warn" },
};

const MCP_REASON: Record<string, string> = {
  "command-missing": "its command is not there",
  "env-missing": "a variable it needs is not set",
  "secret-env-withheld": "a secret-looking variable is never passed to it",
  "client-not-enforceable": "this agent cannot be given exactly these servers",
  "declared-unverified": "started as is: its tools are your word",
  "auth-missing": "its credential is not in the dispatcher's environment",
};
const STAGE: Record<string, string> = {
  ok: "answered and listed its tools",
  policy: "refused by the destination rules",
  dns: "its host did not resolve",
  connect: "could not be reached",
  auth: "refused the sign-in",
  handshake: "did not answer as an MCP server",
};
/** Results older than this are shown as stale: probe again. */
export const PROBE_STALE_MS = 10 * 60_000;

export function mcpReadinessText(m: McpReadinessEntry, now: number): string {
  const parts = m.reasons.map((r) => MCP_REASON[r] ?? r);
  if (m.env.length) parts.push(`names: ${m.env.join(", ")}`);
  if (m.probe) {
    const age = now - Date.parse(m.probe.at);
    parts.push(
      `probe ${STAGE[m.probe.stage] ?? m.probe.stage}${m.probe.stage === "ok" ? ` (${m.probe.tools} tools)` : ""}${age > PROBE_STALE_MS ? " · stale: probe again" : ""}`,
    );
  }
  return parts.join(" · ") || "nothing known stands in the way";
}
