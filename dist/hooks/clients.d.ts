/**
 * The clients the tool-call policy has an adapter for, and one entry point that answers an event
 * the way each client's hook would: used by `comforge agent hooks evaluate` and `hooks check`,
 * never by the hook itself (which loads only its own adapter).
 */
import { type HookResult } from "./claudeCode.ts";
import { type HookOptions } from "./runtime.ts";
export declare const HOOK_CLIENTS: readonly ["claude-code", "codex", "opencode"];
export type HookClient = (typeof HOOK_CLIENTS)[number];
export declare function evaluateHookEvent(client: HookClient, text: string, options: HookOptions, projectDir: string): HookResult;
