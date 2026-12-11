import { type McpIdentities, type Mode, type Outcome, type ToolCall } from "./policy.ts";
export declare const MAX_EVENT_BYTES: number;
export interface HookOptions {
    mode: Mode;
    /**
     * The mode for the phase-aware TDD rules alone; omitted, they follow `mode`. Lets a repository
     * keep the general rules in observe while preventing out-of-phase writes of an enforce task.
     * It never lowers a general denial: the general rules are decided first, by `mode` only.
     */
    tddMode?: Mode;
    failClosed: boolean;
    /** Owner-declared MCP server identities, fixed by the hook's own configuration. */
    servers: McpIdentities;
}
/** The mode the TDD rules run under: `--tdd-mode`, or the general mode when it is omitted. */
export declare const effectiveTddMode: (o: Pick<HookOptions, "mode" | "tddMode">) => Mode;
/** Whether the hook evaluates anything: off for both the general and the TDD rules is a no-op. */
export declare const hookActive: (o: Pick<HookOptions, "mode" | "tddMode">) => boolean;
/** `--fail-closed` needs something that enforces: the general rules or the TDD rules. */
export declare const mayFailClosed: (o: Pick<HookOptions, "mode" | "tddMode">) => boolean;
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
