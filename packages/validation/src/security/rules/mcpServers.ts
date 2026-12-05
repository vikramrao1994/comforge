/**
 * `mcp-servers`: MCP client configuration (`.mcp.json`, `.cursor/mcp.json`: `mcpServers`;
 * `.vscode/mcp.json`: `servers`; Codex `.codex/config.toml`: `mcp_servers`; OpenCode
 * `opencode.json(c)`: `mcp.servers`, or `mcp` in OpenCode 1).
 *
 * Reports servers a change adds and endpoints it changes, and, in any state, remote endpoints that
 * are not HTTPS or not on the policy's trusted list, package runners without a pinned version, and
 * literal credentials. A trusted endpoint is a reviewed decision, not a property this rule can
 * verify about the server.
 */
import type { SecurityRule } from "../policy.ts";
import { detectSecrets, safeValue } from "../redact.ts";
import { agentMcpEntries } from "./agentFormats.ts";
import {
  isRecord,
  lineOf,
  parseJsonObject,
  type RawFinding,
  type RuleType,
  strings,
} from "./types.ts";

type Rule = Extract<SecurityRule, { type: "mcp-servers" }>;

interface Server {
  readonly name: string;
  /** Every remote URL the entry names (`url`, `serverUrl`): clients differ in which they read. */
  readonly urls: string[];
  readonly command?: string;
  readonly args: string[];
  /** Header and environment values, for credential detection only. */
  readonly values: string[];
  /** The whole entry, key-sorted: any change to it (env, headers, cwd, type) is a change. */
  readonly definition: string;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/**
 * Both tables are read (`mcpServers`: Claude Code, Cursor; `servers`: VS Code), because which one
 * a client loads is the client's choice, not the file's. A name in both is reported from both.
 */
function read(path: string, text: string): Server[] {
  const agent = agentMcpEntries(path, text);
  const doc = agent ? {} : parseJsonObject(text, path);
  const entries: [string, unknown][] = agent ? agent.map((e) => [e.name, e.entry]) : [];
  for (const table of ["mcpServers", "servers"] as const)
    if (isRecord(doc[table]))
      for (const [name, v] of Object.entries(doc[table] as Record<string, unknown>))
        entries.push([
          table === "servers" && isRecord(doc.mcpServers) ? `servers.${name}` : name,
          v,
        ]);
  return entries
    .filter(([, v]) => isRecord(v))
    .map(([name, v]) => {
      const s = v as Record<string, unknown>;
      const values = [
        ...(isRecord(s.headers) ? Object.values(s.headers) : []),
        ...(isRecord(s.env) ? Object.values(s.env) : []),
      ].filter((x): x is string => typeof x === "string");
      const urls = [s.url, s.serverUrl].filter((u): u is string => typeof u === "string");
      return {
        name,
        urls: [...new Set(urls)],
        ...(typeof s.command === "string" && { command: s.command }),
        args: strings(s.args),
        values,
        definition: canonical(s),
      };
    });
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True when `url` falls under a policy entry: an `https://host[/path]` prefix or `*.domain`. */
export function isTrustedEndpoint(url: string, trusted: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (LOOPBACK.has(parsed.hostname)) return true;
  if (parsed.username || parsed.password) return false;
  const target = `${parsed.protocol}//${parsed.host}${parsed.pathname}`.toLowerCase();
  return trusted.some((entry) => {
    const e = entry.toLowerCase();
    if (e.startsWith("*.")) {
      const domain = e.slice(2);
      return (
        parsed.protocol === "https:" &&
        (parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))
      );
    }
    let base: URL;
    try {
      base = new URL(e);
    } catch {
      return false;
    }
    const prefix = `${base.protocol}//${base.host}${base.pathname}`;
    if (base.pathname === "/") return target.startsWith(prefix) || target === prefix.slice(0, -1);
    return target === prefix || target.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
  });
}

const RUNNERS: Record<string, number> = { npx: 0, bunx: 0, uvx: 0, pnpx: 0 };

/** The package a runner (`npx -y pkg@1.2.3`) starts, when it has no exact version. */
function unpinnedPackage(server: Server): string | undefined {
  if (!server.command) return undefined;
  const base = server.command.split("/").pop() ?? server.command;
  let args = server.args;
  if (base === "pnpm" || base === "yarn") {
    if (args[0] !== "dlx") return undefined;
    args = args.slice(1);
  } else if (!(base in RUNNERS)) return undefined;
  const pkg = args.find((a) => !a.startsWith("-"));
  if (!pkg) return undefined;
  const at = pkg.lastIndexOf("@");
  const version = at > 0 ? pkg.slice(at + 1) : "";
  return /^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/.test(version) || /^==?\d/.test(version) ? undefined : pkg;
}

const endpointOf = (s: Server) =>
  [...s.urls, [s.command ?? "", ...s.args].join(" ").trim()].filter(Boolean).join(" | ");

export const mcpServers: RuleType<Rule> = {
  inspect(path, text, _rule, env) {
    const out: RawFinding[] = [];
    for (const s of read(path, text)) {
      const line = lineOf(text, `"${s.name}"`);
      if (s.urls.length > 1)
        out.push({
          code: "ambiguous-endpoint",
          path,
          line,
          subject: s.name,
          message: `MCP server "${safeValue(s.name)}" names two URLs (url and serverUrl); clients disagree on which they use`,
          confidence: "semantic",
          remediation: "Keep one URL key.",
        });
      if (s.urls.length > 0 && s.command)
        out.push({
          code: "ambiguous-endpoint",
          path,
          line,
          subject: `${s.name} command`,
          message: `MCP server "${safeValue(s.name)}" has both a URL and a command; a client may run the command`,
          confidence: "semantic",
          remediation: "Keep either the URL or the command.",
        });
      for (const url of s.urls) {
        let parsed: URL | undefined;
        try {
          parsed = new URL(url);
        } catch {
          parsed = undefined;
        }
        const loopback = parsed !== undefined && LOOPBACK.has(parsed.hostname);
        if (parsed?.protocol !== "https:" && !loopback)
          out.push({
            code: "insecure-endpoint",
            path,
            line,
            subject: `${s.name} ${safeValue(url)}`,
            message: `MCP server "${safeValue(s.name)}" uses ${safeValue(url)}, which is not HTTPS`,
            confidence: "semantic",
          });
        else if (!isTrustedEndpoint(url, env.trustedEndpoints))
          out.push({
            code: "untrusted-endpoint",
            path,
            line,
            subject: `${s.name} ${safeValue(url)}`,
            message: `MCP server "${safeValue(s.name)}" connects to ${safeValue(url)}, which is not in the policy's trustedEndpoints`,
            confidence: "semantic",
            remediation:
              "Point the server at a reviewed endpoint, or add the endpoint to trustedEndpoints in the trusted policy.",
          });
      }
      const pkg = unpinnedPackage(s);
      if (pkg)
        out.push({
          code: "unpinned-package",
          path,
          line,
          subject: `${s.name} ${safeValue(pkg)}`,
          message: `MCP server "${safeValue(s.name)}" runs ${safeValue(pkg)} without an exact version: whatever is published next runs with the agent's access`,
          confidence: "semantic",
          remediation: "Pin an exact version (pkg@1.2.3).",
        });
      if (s.values.some((v) => detectSecrets(v, 1).length > 0))
        out.push({
          code: "literal-credential",
          path,
          line,
          subject: s.name,
          message: `MCP server "${safeValue(s.name)}" has a literal credential in its headers or env`,
          confidence: "semantic",
          remediation:
            "Reference an environment variable instead of a literal value, and rotate the credential.",
        });
    }
    return out;
  },
  compare(path, beforeText, afterText) {
    if (afterText === undefined) return [];
    const after = read(path, afterText);
    const before = new Map(
      (beforeText === undefined ? [] : read(path, beforeText)).map((s) => [s.name, s]),
    );
    const out: RawFinding[] = [];
    for (const s of after) {
      const prior = before.get(s.name);
      const line = lineOf(afterText, `"${s.name}"`);
      if (!prior)
        out.push({
          code: "server-added",
          path,
          line,
          subject: s.name,
          message: `MCP server "${safeValue(s.name)}" added: ${safeValue(endpointOf(s))}`,
          confidence: "semantic",
          evidence: { after: safeValue(endpointOf(s)) },
        });
      else if (prior.definition !== s.definition)
        out.push({
          code: "endpoint-changed",
          path,
          line,
          subject: s.name,
          message: `MCP server "${safeValue(s.name)}" changed: its endpoint, command, arguments, environment or headers`,
          confidence: "semantic",
          evidence: { before: safeValue(prior.definition), after: safeValue(s.definition) },
        });
    }
    return out;
  },
};
