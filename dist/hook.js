#!/usr/bin/env node
/**
 * `comforge-hook <client> --mode off|observe|enforce [--fail-closed]`: the tool-call policy as an
 * agent hook. A separate executable from `comforge` so each tool call loads only the policy, not
 * the whole CLI. It reads one event on stdin and never runs, expands or evaluates its contents.
 */
import { readFileSync } from "node:fs";
import { HOOK_CLIENT, parseHookArgs, runClaudeCodeHook } from "./hooks/claudeCode.js";
const [client, ...rest] = process.argv.slice(2);
if (client !== HOOK_CLIENT) {
    process.stderr.write(`comforge-hook: the first argument is the client (${HOOK_CLIENT})\n`);
    process.exit(1);
}
const options = parseHookArgs(rest);
if ("error" in options) {
    process.stderr.write(`comforge-hook: ${options.error}; this call was not checked\n`);
    process.exit(1);
}
let stdin = "";
try {
    stdin = readFileSync(0, "utf8");
}
catch { }
try {
    const result = runClaudeCodeHook(stdin, options, process.env);
    if (result.stdout)
        process.stdout.write(`${result.stdout}\n`);
    if (result.stderr)
        process.stderr.write(`${result.stderr}\n`);
    process.exit(result.exit);
}
catch (error) {
    // An evaluator failure is an unchecked call: blocking (2) only when the hook is fail-closed.
    process.stderr.write(`comforge-hook: internal error, this call was not checked: ${String(error?.message ?? error).slice(0, 200)}\n`);
    process.exit(options.failClosed ? 2 : 1);
}
