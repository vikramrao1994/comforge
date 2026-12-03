/**
 * `agent-permissions`: Claude Code settings (`.claude/settings.json` and its local variant).
 *
 * Structured comparison of the documented keys: `permissions.allow|deny|ask`, `defaultMode`,
 * `additionalDirectories`, `hooks` (added and removed: a hook runs a command), `disableAllHooks`,
 * `enableAllProjectMcpServers`, `enabledMcpjsonServers`, and the keys that run a command or move
 * the agent's traffic: `apiKeyHelper`, `statusLine`, `awsAuthRefresh`, `awsCredentialExport`,
 * `otelHeadersHelper` and `env`. Keys this rule does not model are not interpreted; a change to them is
 * only visible to a `protected-path` rule. Other agents' settings formats are not modelled.
 */
import type { SecurityRule } from "../policy.ts";
import { safeValue } from "../redact.ts";
import {
  isRecord,
  lineOf,
  listDelta,
  parseJsonObject,
  type RawFinding,
  type RuleType,
  strings,
} from "./types.ts";

type Rule = Extract<SecurityRule, { type: "agent-permissions" }>;

/** More permissive to the right; an unknown mode ranks as the most permissive. */
const MODE_RANK: Record<string, number> = {
  plan: 0,
  default: 1,
  acceptEdits: 2,
  dontAsk: 3,
  auto: 3,
  bypassPermissions: 4,
};

const normalize = (p: string) => p.replace(/\s+/g, " ").trim();

interface Settings {
  allow: string[];
  deny: string[];
  ask: string[];
  mode: string | undefined;
  directories: string[];
  hooks: string[];
  disableAllHooks: boolean;
  allMcp: boolean;
  enabledMcp: string[];
  /** Command-running and traffic-routing keys, canonical JSON per key. */
  commands: Map<string, string>;
  env: Map<string, string>;
}

const COMMAND_KEYS = [
  "apiKeyHelper",
  "statusLine",
  "awsAuthRefresh",
  "awsCredentialExport",
  "otelHeadersHelper",
  "fileSuggestion",
];

function read(path: string, text: string): Settings {
  const doc = parseJsonObject(text, path);
  const perms = isRecord(doc.permissions) ? doc.permissions : {};
  const hooks: string[] = [];
  if (isRecord(doc.hooks))
    for (const [event, matchers] of Object.entries(doc.hooks))
      for (const m of Array.isArray(matchers) ? matchers : []) {
        if (!isRecord(m)) continue;
        const matcher = typeof m.matcher === "string" ? m.matcher : "*";
        for (const h of Array.isArray(m.hooks) ? m.hooks : [])
          if (isRecord(h)) hooks.push(`${event} ${matcher}: ${String(h.command ?? h.type ?? "")}`);
      }
  return {
    allow: strings(perms.allow).map(normalize),
    deny: strings(perms.deny).map(normalize),
    ask: strings(perms.ask).map(normalize),
    mode: typeof perms.defaultMode === "string" ? perms.defaultMode : undefined,
    directories: strings(perms.additionalDirectories),
    hooks,
    disableAllHooks: doc.disableAllHooks === true,
    allMcp: doc.enableAllProjectMcpServers === true,
    enabledMcp: strings(doc.enabledMcpjsonServers),
    commands: new Map(
      COMMAND_KEYS.filter((k) => doc[k] !== undefined).map((k) => [k, JSON.stringify(doc[k])]),
    ),
    env: new Map(
      isRecord(doc.env) ? Object.entries(doc.env).map(([k, v]) => [k, JSON.stringify(v)]) : [],
    ),
  };
}

function isBroad(permission: string, broad: readonly string[]): boolean {
  if (broad.map(normalize).includes(permission)) return true;
  // `Tool(*)` grants the whole tool, whatever the tool.
  return /^[A-Za-z_]+\(\*(?::\*)?\)$/.test(permission);
}

export const agentPermissions: RuleType<Rule> = {
  inspect(path, text, rule) {
    const s = read(path, text);
    const out: RawFinding[] = [];
    for (const p of s.allow)
      if (isBroad(p, rule.broad))
        out.push({
          code: "allow-broad",
          path,
          line: lineOf(text, p),
          subject: p,
          message: `permissions.allow grants "${safeValue(p)}", which lets the agent run any command or use the whole tool without asking`,
          confidence: "semantic",
          remediation:
            "Allow the specific commands the agent needs (e.g. `Bash(bun run test:*)`), not a whole tool or interpreter.",
        });
    if (s.mode === "bypassPermissions")
      out.push({
        code: "bypass-mode",
        path,
        line: lineOf(text, "bypassPermissions"),
        subject: "defaultMode",
        message:
          "permissions.defaultMode is bypassPermissions: every tool call runs without a permission check",
        confidence: "semantic",
        remediation: "Remove defaultMode or set it to default; grant specific permissions instead.",
      });
    if (s.disableAllHooks)
      out.push({
        code: "hooks-disabled",
        path,
        subject: "disableAllHooks",
        message: "disableAllHooks is true: no configured hook (guards, checks) runs",
        confidence: "semantic",
      });
    if (s.allMcp)
      out.push({
        code: "all-mcp-servers",
        path,
        subject: "enableAllProjectMcpServers",
        message:
          "enableAllProjectMcpServers is true: any MCP server a change adds to .mcp.json is enabled without review",
        confidence: "semantic",
        remediation: "List the reviewed servers in enabledMcpjsonServers instead.",
      });
    return out;
  },
  compare(path, beforeText, afterText, rule) {
    const empty: Settings = {
      allow: [],
      deny: [],
      ask: [],
      mode: undefined,
      directories: [],
      hooks: [],
      disableAllHooks: false,
      allMcp: false,
      enabledMcp: [],
      commands: new Map(),
      env: new Map(),
    };
    // A deleted settings file removes its deny and ask lists and its hooks too.
    const after = afterText === undefined ? empty : read(path, afterText);
    const b = beforeText === undefined ? empty : read(path, beforeText);
    const out: RawFinding[] = [];
    for (const p of listDelta(b.allow, after.allow).added)
      if (!isBroad(p, rule.broad))
        out.push({
          code: "allow-added",
          path,
          line: lineOf(afterText, p),
          subject: p,
          message: `permissions.allow now grants "${safeValue(p)}" without asking`,
          confidence: "semantic",
          evidence: { after: safeValue(p) },
        });
    for (const [list, code] of [
      ["deny", "deny-removed"],
      ["ask", "ask-removed"],
    ] as const)
      for (const p of listDelta(b[list], after[list]).removed)
        out.push({
          code,
          path,
          subject: p,
          message: `permissions.${list} no longer contains "${safeValue(p)}"`,
          confidence: "semantic",
          evidence: { before: safeValue(p) },
          remediation: `Restore the ${list} entry; a guard should be removed only by the owner of the policy.`,
        });
    const rank = (m: string | undefined) => (m === undefined ? 1 : (MODE_RANK[m] ?? 5));
    if (rank(after.mode) > rank(b.mode))
      out.push({
        code: "mode-widened",
        path,
        line: lineOf(afterText, "defaultMode"),
        subject: "defaultMode",
        message: `permissions.defaultMode widened from ${b.mode ?? "(unset)"} to ${safeValue(after.mode ?? "")}`,
        confidence: "semantic",
        evidence: { before: b.mode ?? "(unset)", after: safeValue(after.mode ?? "") },
      });
    for (const d of listDelta(b.directories, after.directories).added)
      out.push({
        code: "directory-added",
        path,
        subject: d,
        message: `permissions.additionalDirectories now gives the agent access to "${safeValue(d)}"`,
        confidence: "semantic",
        evidence: { after: safeValue(d) },
      });
    for (const h of listDelta(b.hooks, after.hooks).removed)
      out.push({
        code: "hook-removed",
        path,
        subject: h,
        message: `hook removed: ${safeValue(h)}`,
        confidence: "semantic",
        evidence: { before: safeValue(h) },
        remediation: "Restore the hook; guards and checks run as hooks.",
      });
    for (const h of listDelta(b.hooks, after.hooks).added)
      out.push({
        code: "hook-added",
        path,
        subject: h,
        message: `hook added; it runs a command on every matching event: ${safeValue(h)}`,
        confidence: "semantic",
        evidence: { after: safeValue(h) },
        remediation: "Review the command; a hook runs with the agent's access, without asking.",
      });
    for (const [key, value] of after.commands)
      if (b.commands.get(key) !== value)
        out.push({
          code: "command-changed",
          path,
          subject: key,
          message: `${key} now runs or points at something else`,
          confidence: "semantic",
          evidence: {
            ...(b.commands.has(key) && { before: safeValue(b.commands.get(key) as string) }),
            after: safeValue(value),
          },
          remediation: `Review ${key}: it runs a command with the agent's access.`,
        });
    for (const [key, value] of after.env)
      if (b.env.get(key) !== value)
        out.push({
          code: "env-changed",
          path,
          subject: key,
          message: `env.${key} ${b.env.has(key) ? "changed" : "added"}; environment variables can redirect the agent's traffic or credentials`,
          confidence: "semantic",
          evidence: {
            ...(b.env.has(key) && { before: safeValue(b.env.get(key) as string) }),
            after: safeValue(value),
          },
        });
    for (const s of listDelta(b.enabledMcp, after.enabledMcp).added)
      out.push({
        code: "mcp-enabled",
        path,
        subject: s,
        message: `enabledMcpjsonServers now enables "${safeValue(s)}"`,
        confidence: "semantic",
        evidence: { after: safeValue(s) },
      });
    return out;
  },
};
