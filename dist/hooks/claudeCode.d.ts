import { type Mode, type Outcome, type ToolCall } from "./policy.ts";
export declare const HOOK_CLIENT = "claude-code";
export declare const MAX_EVENT_BYTES: number;
export interface HookOptions {
    mode: Mode;
    failClosed: boolean;
}
export declare function parseHookArgs(argv: readonly string[]): HookOptions | {
    error: string;
};
type Event = {
    ok: true;
    relevant: false;
} | {
    ok: true;
    relevant: true;
    call: ToolCall;
    tool: string;
    projectDir: string;
} | {
    ok: false;
    reason: string;
};
export declare function readEvent(stdin: string, env: Record<string, string | undefined>): Event;
/** The repository's Git directory shared by its worktrees, found without running git. */
export declare function gitCommonDir(start: string): string | null;
export declare const telemetryFile: (commonDir: string) => string;
export interface HookResult {
    exit: number;
    stdout: string;
    stderr: string;
    outcome: Outcome | null;
}
export declare function runClaudeCodeHook(stdin: string, options: HookOptions, env: Record<string, string | undefined>, now?: () => number): HookResult;
export {};
