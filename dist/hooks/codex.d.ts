import { type HookResult } from "./claudeCode.ts";
import { type ToolCall } from "./policy.ts";
import { type HookOptions } from "./runtime.ts";
export declare const CODEX_CLIENT = "codex";
type CodexEvent = {
    ok: true;
    relevant: false;
} | {
    ok: true;
    relevant: true;
    calls: ToolCall[];
    tool: string;
    projectDir: string;
} | {
    ok: false;
    reason: string;
};
/** An argv list as one command line, quoting what a shell would split or expand. */
export declare function joinArgv(argv: readonly string[]): string;
export declare function readCodexEvent(stdin: string): CodexEvent;
export declare function runCodexHook(stdin: string, options: HookOptions, now?: () => number): HookResult;
export {};
