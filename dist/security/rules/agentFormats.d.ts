/**
 * The agent configuration formats the agent rules read besides Claude Code's: which file is
 * which client's, and the parsers for them. Codex: `.codex/config.toml` (TOML, read by the strict
 * reader) and `.codex/hooks.json` (the same JSON hook shape as Claude Code). OpenCode:
 * `opencode.json(c)` and `.opencode/opencode.json(c)` (JSON with comments), and the plugin source
 * files under `.opencode/plugins/` (code that OpenCode loads without asking).
 */
import { type TomlTable } from "../toml.ts";
export type AgentFormat = "claude" | "codex-hooks" | "codex-config" | "opencode" | "opencode-plugin";
export declare function agentFormat(path: string): AgentFormat;
/**
 * JSON with comments and trailing commas, as OpenCode reads it. The CLI's installer carries the
 * same small reader: the packages share no runtime dependency.
 */
export declare function parseJsoncObject(text: string, what: string): Record<string, unknown>;
export declare function parseCodexConfig(text: string, what: string): TomlTable;
/** MCP server entries of a Codex or OpenCode configuration, normalized to the shared shape. */
export declare function agentMcpEntries(path: string, text: string): {
    name: string;
    entry: Record<string, unknown>;
}[] | null;
