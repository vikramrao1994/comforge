import { type Outcome, type ToolCall } from "./policy.ts";
import { type HookOptions } from "./runtime.ts";
export { gitCommonDir, type HookOptions, MAX_EVENT_BYTES, parseHookArgs, telemetryFile, } from "./runtime.ts";
export declare const HOOK_CLIENT = "claude-code";
export type Event = {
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
export declare const isRecord: (v: unknown) => v is Record<string, unknown>;
/** `mcp__<server>__<tool>`, the MCP tool name Claude Code and Codex share. */
export declare function mcpCall(tool: string, declaredServer: string | null): ToolCall;
/** The parsed hook event document, or why it is not one. */
export declare function parseEventDocument(stdin: string): {
    ok: true;
    doc: Record<string, unknown>;
} | {
    ok: false;
    reason: string;
};
export declare function readEvent(stdin: string, env: Record<string, string | undefined>): Event;
export interface HookResult {
    exit: number;
    stdout: string;
    stderr: string;
    outcome: Outcome | null;
}
/** The answer to an event the hook could not check: reported, and blocking only when fail-closed. */
export declare function uncheckedResult(reason: string, options: HookOptions): HookResult;
/** The PreToolUse deny answer, which Claude Code and Codex both read. */
export declare function denyResult(outcome: Outcome): HookResult;
export declare function runClaudeCodeHook(stdin: string, options: HookOptions, env: Record<string, string | undefined>, now?: () => number): HookResult;
