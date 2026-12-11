/**
 * The clients the tool-call policy has an adapter for, and one entry point that answers an event
 * the way each client's hook would: used by `comforge agent hooks evaluate` and `hooks check`,
 * never by the hook itself (which loads only its own adapter).
 */
import { runClaudeCodeHook, uncheckedResult } from "./claudeCode.js";
import { runCodexHook } from "./codex.js";
import { openCodeCalls, openCodeIdentities } from "./opencode.js";
import { decideEvent, hookActive } from "./runtime.js";
export const HOOK_CLIENTS = ["claude-code", "codex", "opencode"];
/**
 * OpenCode's answer: a denial is a thrown error with the message (shown here on stderr with
 * exit 2), an unchecked event blocks only when fail-closed, everything else passes.
 */
function runOpenCodeEvent(text, given, projectDir) {
    const options = { ...given, servers: openCodeIdentities(given.servers) };
    if (!hookActive(options))
        return { exit: 0, stdout: "", stderr: "", outcome: null };
    let event;
    try {
        event = JSON.parse(text);
    }
    catch {
        return uncheckedResult("event is not JSON", options);
    }
    const mapped = openCodeCalls(event, projectDir, options);
    if (mapped === null)
        return { exit: 0, stdout: "", stderr: "", outcome: null };
    if ("error" in mapped)
        return uncheckedResult(mapped.error, options);
    const started = performance.now();
    const outcome = decideEvent("opencode", mapped.tool, mapped.calls, projectDir, mapped.servers ? { ...options, servers: mapped.servers } : options, started, () => performance.now());
    return outcome.effect === "deny"
        ? { exit: 2, stdout: "", stderr: outcome.message, outcome }
        : { exit: 0, stdout: "", stderr: "", outcome };
}
export function evaluateHookEvent(client, text, options, projectDir) {
    if (client === "codex")
        return runCodexHook(text, options);
    if (client === "opencode")
        return runOpenCodeEvent(text, options, projectDir);
    return runClaudeCodeHook(text, options, { CLAUDE_PROJECT_DIR: projectDir });
}
