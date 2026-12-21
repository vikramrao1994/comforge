import path from "node:path";
import type { EffectiveMcpServer } from "./policy.ts";

/**
 * 0.8.0 (issue #206 R4 §1): the MCP servers the agent clients on this account are configured
 * with, read from their own files, so an owner can choose which to give a repository's policy.
 *
 * Reading is all it does: nothing is imported, trusted, launched or probed. What it reports is
 * bounded and never a secret: the alias, the transport, the command (an absolute path or a
 * bare name), each argument only when it looks like a plain flag, word or path (otherwise
 * hidden), the names of environment variables (never values) and a URL's host only.
 *
 * Read per client, never merged: Claude Code (`~/.claude.json`, user and this checkout's local
 * scope; `<checkout>/.mcp.json`), Codex (`~/.codex/config.toml`) and OpenCode
 * (`~/.config/opencode/opencode.json`, `<checkout>/opencode.json`). Only a Claude Code stdio
 * server with an absolute (or resolvable) command can be held to a policy; the others are
 * listed with why not.
 */
export type McpClient = "claude-code" | "codex" | "opencode";

export interface DiscoveredMcpServer {
  client: McpClient;
  /** user: the account's settings; local: this checkout in the user file; project: the checkout. */
  scope: "user" | "local" | "project";
  /** The file, with the home directory shown as `~`. */
  source: string;
  alias: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  command: string | null;
  /** The command found on PATH when it was a bare name. */
  resolvedCommand: string | null;
  /** Each argument, or null where it was hidden (it might be a secret). */
  args: (string | null)[];
  envNames: string[];
  /** A remote server's host only. */
  host: string | null;
  /**
   * 0.8.0 (R5): a remote server's URL as a policy would name it: origin and path only, and only
   * when every path segment is plainly not a secret; null otherwise. Never its query or headers.
   */
  url: string | null;
  enabled: boolean;
  /** Whether a repository policy can hold it, and if not why. */
  compatibility:
    | { ok: true }
    | {
        ok: false;
        reason:
          | "client-not-enforceable"
          | "not-stdio"
          | "legacy-sse"
          | "hidden-url"
          | "command-not-found"
          | "hidden-arguments"
          | "unreadable-entry";
      };
  /** The policy server it matches (same command and arguments), if any. */
  inPolicy: string | null;
}

export interface PolicyServerState {
  alias: string;
  /**
   * present: its command exists; command-missing: stale (removed or moved); remote (0.8.0, R5):
   * a Streamable HTTP server, whose reachability is the owner's probe.
   */
  state: "present" | "command-missing" | "remote";
  /** A client server with the same alias whose command or arguments differ (drift). */
  differsFrom: string[];
}

export interface McpDiscovery {
  schema: "comforge-mcp-discovery/v1";
  servers: DiscoveredMcpServer[];
  /** Files that exist but could not be read or parsed (never their content). */
  unreadable: string[];
  policy: PolicyServerState[];
}

export interface DiscoveryHost {
  home: string;
  read(file: string): string | null;
  exists(file: string): boolean;
  executable(file: string): boolean;
  pathDirs: string[];
}

const ALIAS = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_ARG = /^[A-Za-z0-9_@./:=+,~-]{0,200}$/;
const SECRETISH =
  /(token|secret|passw|bearer|api[-_]?key|auth|sk-|ghp_|gho_|github_pat_|xox[abp]-|AKIA)/i;

/** An argument shown as is only when it is plainly not a secret. */
export function shownArg(a: unknown): string | null {
  if (typeof a !== "string" || !SAFE_ARG.test(a) || SECRETISH.test(a)) return null;
  // A long run without separators reads like a key: hidden.
  if (/[A-Za-z0-9_-]{32,}/.test(a) && !a.includes("/")) return null;
  return a;
}

const hostOf = (url: unknown): string | null => {
  if (typeof url !== "string") return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
};

/** Origin and path, when no part of the path reads like a secret (0.8.0, R5). */
export const policyUrl = (url: unknown): string | null => {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    if (u.username || u.password || (u.protocol !== "https:" && u.protocol !== "http:"))
      return null;
    const segments = u.pathname.split("/").filter(Boolean);
    if (segments.some((seg) => shownArg(decodeURIComponent(seg)) === null)) return null;
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
};

const namesOf = (env: unknown): string[] =>
  env && typeof env === "object" && !Array.isArray(env)
    ? Object.keys(env)
        .filter((k) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k))
        .sort()
    : [];

interface RawServer {
  alias: string;
  transport: DiscoveredMcpServer["transport"];
  command: unknown;
  args: unknown;
  env: unknown;
  url: unknown;
  enabled: boolean;
  unreadable?: boolean;
}

function fromClaude(entries: unknown): RawServer[] {
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return [];
  return Object.entries(entries as Record<string, Record<string, unknown>>).map(([alias, s]) => {
    const type = typeof s?.type === "string" ? s.type : s?.url ? "http" : "stdio";
    return {
      alias,
      transport: type === "stdio" || type === "http" || type === "sse" ? type : "unknown",
      command: s?.command,
      args: s?.args,
      env: s?.env,
      url: s?.url,
      enabled: true,
    };
  });
}

function fromOpenCode(entries: unknown): RawServer[] {
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return [];
  return Object.entries(entries as Record<string, Record<string, unknown>>).map(([alias, s]) => {
    const cmd = Array.isArray(s?.command) ? s.command : [];
    return {
      alias,
      transport: s?.type === "local" ? "stdio" : s?.type === "remote" ? "http" : "unknown",
      command: cmd[0],
      args: cmd.slice(1),
      env: s?.environment,
      url: s?.url,
      enabled: s?.enabled !== false,
    };
  });
}

/**
 * Codex's `[mcp_servers.<alias>]` tables, read line by line: strings, single-line string
 * arrays, `[mcp_servers.<alias>.env]` keys and inline `env = { … }` keys. Any other form
 * marks that entry unreadable rather than guessing at it.
 */
export function codexServers(toml: string): RawServer[] {
  const out = new Map<string, RawServer>();
  let current: RawServer | null = null;
  let inEnv = false;
  const str = (v: string): string | null => {
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(v) ?? /^'([^']*)'$/.exec(v);
    return m ? (m[1] as string).replace(/\\(["\\])/g, "$1") : null;
  };
  for (const raw of toml.split("\n")) {
    const lineText = raw.replace(/^\s+|\s+$/g, "");
    if (lineText === "" || lineText.startsWith("#")) continue;
    const header = /^\[\s*mcp_servers\s*\.\s*("?)([A-Za-z0-9_-]+)\1\s*(\.\s*env\s*)?\]$/.exec(
      lineText,
    );
    if (header) {
      const alias = header[2] as string;
      current = out.get(alias) ?? {
        alias,
        transport: "stdio",
        command: undefined,
        args: [],
        env: {},
        url: undefined,
        enabled: true,
      };
      out.set(alias, current);
      inEnv = Boolean(header[3]);
      continue;
    }
    if (lineText.startsWith("[")) {
      current = null;
      continue;
    }
    if (!current) continue;
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(lineText);
    if (!kv) {
      current.unreadable = true;
      continue;
    }
    const [, key, value] = kv as unknown as [string, string, string];
    const v = value.replace(/\s+#.*$/, "");
    if (inEnv) {
      (current.env as Record<string, true>)[key] = true;
    } else if (key === "command" || key === "url") {
      const s = str(v);
      if (s === null) current.unreadable = true;
      else if (key === "command") current.command = s;
      else {
        current.url = s;
        current.transport = "http";
      }
    } else if (key === "args") {
      const m = /^\[(.*)\]$/.exec(v);
      const items = m ? ((m[1] as string).match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) ?? []) : null;
      if (!items) current.unreadable = true;
      else current.args = items.map((i) => str(i));
    } else if (key === "env") {
      const m = /^\{(.*)\}$/.exec(v);
      if (!m) current.unreadable = true;
      else
        for (const k of (m[1] as string).matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=/g))
          (current.env as Record<string, true>)[k[1] as string] = true;
    } else if (key === "enabled") {
      current.enabled = v !== "false";
    }
  }
  return [...out.values()];
}

interface Found {
  client: McpClient;
  scope: DiscoveredMcpServer["scope"];
  file: string;
  raw: RawServer;
}

const shownPath = (host: DiscoveryHost, file: string) =>
  host.home && file.startsWith(`${host.home}/`) ? `~${file.slice(host.home.length)}` : file;

function collect(host: DiscoveryHost, checkout: string): { found: Found[]; unreadable: string[] } {
  const shown = (file: string) => shownPath(host, file);
  const unreadable: string[] = [];
  const json = (file: string): unknown => {
    if (!host.exists(file)) return undefined;
    const text = host.read(file);
    try {
      if (text === null) throw new Error("unreadable");
      return JSON.parse(text);
    } catch {
      unreadable.push(shown(file));
      return undefined;
    }
  };
  const found: {
    client: McpClient;
    scope: DiscoveredMcpServer["scope"];
    file: string;
    raw: RawServer;
  }[] = [];
  const add = (
    client: McpClient,
    scope: DiscoveredMcpServer["scope"],
    file: string,
    raws: RawServer[],
  ) => {
    for (const raw of raws) if (ALIAS.test(raw.alias)) found.push({ client, scope, file, raw });
  };

  const userClaude = path.join(host.home, ".claude.json");
  const claude = json(userClaude) as
    | { mcpServers?: unknown; projects?: Record<string, { mcpServers?: unknown }> }
    | undefined;
  add("claude-code", "user", userClaude, fromClaude(claude?.mcpServers));
  add("claude-code", "local", userClaude, fromClaude(claude?.projects?.[checkout]?.mcpServers));
  const projectClaude = path.join(checkout, ".mcp.json");
  add(
    "claude-code",
    "project",
    projectClaude,
    fromClaude((json(projectClaude) as { mcpServers?: unknown } | undefined)?.mcpServers),
  );
  const codexFile = path.join(host.home, ".codex", "config.toml");
  if (host.exists(codexFile)) {
    const text = host.read(codexFile);
    if (text === null) unreadable.push(shown(codexFile));
    else add("codex", "user", codexFile, codexServers(text));
  }
  const userOpen = path.join(host.home, ".config", "opencode", "opencode.json");
  add("opencode", "user", userOpen, fromOpenCode((json(userOpen) as { mcp?: unknown })?.mcp));
  const projectOpen = path.join(checkout, "opencode.json");
  add(
    "opencode",
    "project",
    projectOpen,
    fromOpenCode((json(projectOpen) as { mcp?: unknown } | undefined)?.mcp),
  );
  return { found, unreadable };
}

function resolver(host: DiscoveryHost) {
  return (command: string): string | null => {
    if (path.isAbsolute(command)) return host.executable(command) ? command : null;
    if (command.includes("/")) return null;
    for (const dir of host.pathDirs) {
      const candidate = path.join(dir, command);
      if (path.isAbsolute(candidate) && host.executable(candidate)) return candidate;
    }
    return null;
  };
}

/**
 * What an owner's handshake starts for one discovered server: its resolved command and its
 * arguments as written (hidden ones included: they go to the process, never into a report).
 * Null unless it is a stdio server whose command resolves.
 */
export function discoveredLaunch(
  host: DiscoveryHost,
  checkout: string,
  which: { client: McpClient; scope: DiscoveredMcpServer["scope"]; alias: string },
): { command: string; args: string[] } | null {
  const hit = collect(host, checkout).found.find(
    (f) => f.client === which.client && f.scope === which.scope && f.raw.alias === which.alias,
  );
  if (!hit || hit.raw.unreadable || hit.raw.transport !== "stdio") return null;
  const command = typeof hit.raw.command === "string" ? resolver(host)(hit.raw.command) : null;
  const args = Array.isArray(hit.raw.args) ? hit.raw.args : [];
  if (!command || !args.every((a) => typeof a === "string")) return null;
  return { command, args: args as string[] };
}

/**
 * 0.8.0 (issue #206 R5): a discovered remote server's URL as a policy would name it (origin and
 * path), for the owner's handshake. Null unless it is a Streamable HTTP server whose URL can be
 * shown. Its client's headers (where a credential would be) are never read.
 */
export function discoveredRemote(
  host: DiscoveryHost,
  checkout: string,
  which: { client: McpClient; scope: DiscoveredMcpServer["scope"]; alias: string },
): string | null {
  const hit = collect(host, checkout).found.find(
    (f) => f.client === which.client && f.scope === which.scope && f.raw.alias === which.alias,
  );
  return hit && !hit.raw.unreadable && hit.raw.transport === "http" ? policyUrl(hit.raw.url) : null;
}

/** Reads every client's MCP configuration for one repository checkout. */
export function discoverMcpServers(
  host: DiscoveryHost,
  checkout: string,
  policy: Pick<EffectiveMcpServer, "id" | "command" | "args" | "url">[],
): McpDiscovery {
  const shown = (file: string) => shownPath(host, file);
  const { found, unreadable } = collect(host, checkout);
  const resolve = resolver(host);
  const same = (
    p: Pick<EffectiveMcpServer, "command" | "args">,
    resolved: string | null,
    args: (string | null)[],
  ) =>
    resolved === p.command &&
    args.length === p.args.length &&
    args.every((a, i) => a !== null && a === p.args[i]);

  const servers = found.map(({ client, scope, file, raw }): DiscoveredMcpServer => {
    const command = typeof raw.command === "string" ? raw.command.slice(0, 512) : null;
    const args = Array.isArray(raw.args) ? raw.args.slice(0, 64).map(shownArg) : [];
    const resolvedCommand = command ? resolve(command) : null;
    const remoteUrl = raw.transport === "http" ? policyUrl(raw.url) : null;
    const compatibility: DiscoveredMcpServer["compatibility"] = raw.unreadable
      ? { ok: false, reason: "unreadable-entry" }
      : client !== "claude-code"
        ? { ok: false, reason: "client-not-enforceable" }
        : raw.transport === "sse"
          ? { ok: false, reason: "legacy-sse" }
          : raw.transport === "http"
            ? remoteUrl
              ? { ok: true }
              : { ok: false, reason: "hidden-url" }
            : raw.transport !== "stdio"
              ? { ok: false, reason: "not-stdio" }
              : !resolvedCommand
                ? { ok: false, reason: "command-not-found" }
                : args.some((a) => a === null)
                  ? { ok: false, reason: "hidden-arguments" }
                  : { ok: true };
    return {
      client,
      scope,
      source: shown(file),
      alias: raw.alias,
      transport: raw.transport,
      command,
      resolvedCommand: resolvedCommand !== command ? resolvedCommand : null,
      args,
      envNames: namesOf(raw.env),
      host: raw.transport === "stdio" ? null : hostOf(raw.url),
      url: remoteUrl,
      enabled: raw.enabled,
      compatibility,
      inPolicy: policy.find((p) => same(p, resolvedCommand, args))?.id ?? null,
    };
  });

  return {
    schema: "comforge-mcp-discovery/v1",
    servers,
    unreadable,
    policy: policy.map((p) => ({
      alias: p.id,
      state: p.url ? "remote" : host.executable(p.command) ? "present" : "command-missing",
      differsFrom: servers
        .filter((s) => s.alias === p.id && s.inPolicy !== p.id && s.transport === "stdio")
        .map((s) => `${s.client}:${s.scope}`),
    })),
  };
}
