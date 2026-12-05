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
import { type RuleType } from "./types.ts";
type Rule = Extract<SecurityRule, {
    type: "mcp-servers";
}>;
/** True when `url` falls under a policy entry: an `https://host[/path]` prefix or `*.domain`. */
export declare function isTrustedEndpoint(url: string, trusted: readonly string[]): boolean;
export declare const mcpServers: RuleType<Rule>;
export {};
