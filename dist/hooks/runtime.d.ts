import { type McpIdentities, type Mode, type Outcome, type ToolCall } from "./policy.ts";
export declare const MAX_EVENT_BYTES: number;
export interface HookOptions {
    mode: Mode;
    failClosed: boolean;
    /** Owner-declared MCP server identities, fixed by the hook's own configuration. */
    servers: McpIdentities;
}
/**
 * Parses the hook's arguments, which the owner's configuration fixes: nothing in an event, the
 * environment or the repository can change the mode or the declared server identities.
 */
export declare function parseHookArgs(argv: readonly string[]): HookOptions | {
    error: string;
};
export declare const telemetryFile: (commonDir: string) => string;
/**
 * The outcome for one client tool call, which may hold several policy calls (a patch that
 * touches several files): the most severe denial wins, otherwise the first outcome. Records the
 * decision like the single-call path.
 */
export declare function decideEvent(client: string, tool: string, calls: readonly ToolCall[], projectDir: string, options: HookOptions, started: number, now: () => number): Outcome;
export { gitCommonDir, worktreeRoot } from "./paths.ts";
export { patchTargets } from "./policy.ts";
