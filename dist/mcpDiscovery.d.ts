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
    compatibility: {
        ok: true;
    } | {
        ok: false;
        reason: "client-not-enforceable" | "not-stdio" | "legacy-sse" | "hidden-url" | "command-not-found" | "hidden-arguments" | "unreadable-entry";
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
/** An argument shown as is only when it is plainly not a secret. */
export declare function shownArg(a: unknown): string | null;
/** Origin and path, when no part of the path reads like a secret (0.8.0, R5). */
export declare const policyUrl: (url: unknown) => string | null;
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
/**
 * Codex's `[mcp_servers.<alias>]` tables, read line by line: strings, single-line string
 * arrays, `[mcp_servers.<alias>.env]` keys and inline `env = { … }` keys. Any other form
 * marks that entry unreadable rather than guessing at it.
 */
export declare function codexServers(toml: string): RawServer[];
/**
 * What an owner's handshake starts for one discovered server: its resolved command and its
 * arguments as written (hidden ones included: they go to the process, never into a report).
 * Null unless it is a stdio server whose command resolves.
 */
export declare function discoveredLaunch(host: DiscoveryHost, checkout: string, which: {
    client: McpClient;
    scope: DiscoveredMcpServer["scope"];
    alias: string;
}): {
    command: string;
    args: string[];
} | null;
/**
 * 0.8.0 (issue #206 R5): a discovered remote server's URL as a policy would name it (origin and
 * path), for the owner's handshake. Null unless it is a Streamable HTTP server whose URL can be
 * shown. Its client's headers (where a credential would be) are never read.
 */
export declare function discoveredRemote(host: DiscoveryHost, checkout: string, which: {
    client: McpClient;
    scope: DiscoveredMcpServer["scope"];
    alias: string;
}): string | null;
/** Reads every client's MCP configuration for one repository checkout. */
export declare function discoverMcpServers(host: DiscoveryHost, checkout: string, policy: Pick<EffectiveMcpServer, "id" | "command" | "args" | "url">[]): McpDiscovery;
export {};
