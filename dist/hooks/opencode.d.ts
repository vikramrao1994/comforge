import { type Mode, type ToolCall } from "./policy.ts";
import { type HookOptions } from "./runtime.ts";
export declare const OPENCODE_CLIENT = "opencode";
export interface OpenCodeHookOptions {
    mode: Mode;
    /** The TDD rules' own mode; omitted, they follow `mode`. */
    tddMode?: Mode;
    failClosed?: boolean;
    githubServers?: readonly string[];
    otherServers?: readonly string[];
}
/** A server name in the form OpenCode gives it in tool names (`my.gh` → `my_gh`), lower case. */
export declare const asOpenCodeName: (n: string) => string;
/**
 * Declared server names in OpenCode's form. Two declarations that become the same name there
 * (`my.gh` as GitHub, `my_gh` as other) cannot be told apart in a tool name: refused, so a
 * misconfigured plugin fails at load instead of resolving either way.
 */
export declare function openCodeIdentities(servers: HookOptions["servers"]): HookOptions["servers"];
/**
 * How an OpenCode MCP tool name (`<server>_<tool>`) is judged. A server name may hold `_`, so
 * every `_` is a candidate boundary. The candidates are the prefixes that can be a server: with
 * the configured server names (the plugin reads them from OpenCode), only those; without them,
 * every prefix. Then:
 *
 * - `github`: every candidate that reads as GitHub's (declared with `githubServers`, or GitHub's
 *   by name), each with the tool name that remains. The call is judged under every such reading
 *   and the most severe answer wins, so no other name, longer or shorter, can hide a GitHub
 *   server. Without configured names, only the shortest GitHub-by-name prefix counts (longer
 *   ones also contain it), and not when it lies inside a longer declared other server (`gh` in
 *   `gh_docs`): the owner's declaration names the server.
 * - otherwise `pass` when a candidate is a declared other server or Comforge's own;
 * - otherwise neither: an unidentified server (only a pull request write is then denied).
 */
export declare function resolveOpenCodeServer(tool: string, ids: HookOptions["servers"], configured?: readonly string[]): {
    github: {
        server: string;
        rest: string;
    }[];
    pass: boolean;
};
/** The policy calls one OpenCode tool event holds; null when the event cannot be checked. */
export declare function openCodeCalls(event: unknown, projectDir: string, options: HookOptions, configured?: readonly string[]): {
    calls: ToolCall[];
    tool: string;
    servers?: HookOptions["servers"];
} | {
    error: string;
} | null;
/** Thrown to OpenCode so the call fails before it runs; the message is what the agent reads. */
export declare class ComforgeToolDenied extends Error {
    name: string;
}
/**
 * Builds the `execute.before` handler. Throws on an invalid option so a misconfigured plugin
 * fails at load, where OpenCode reports it, not on a tool call.
 */
export declare function createOpenCodeHook(o: OpenCodeHookOptions, projectDir: string, now?: () => number): (event: unknown, configured?: readonly string[]) => void;
