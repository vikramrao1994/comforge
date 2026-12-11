#!/usr/bin/env node
/**
 * `comforge-hook <client> --mode off|observe|enforce [--tdd-mode off|observe|enforce] [--fail-closed]
 * [--github-server NAME]…`:
 * the tool-call policy as a command hook for Claude Code (`claude-code`) or Codex (`codex`). A
 * separate executable from `comforge` so each tool call loads only the policy, not the whole
 * CLI. It reads one event on stdin and never runs, expands or evaluates its contents. OpenCode
 * runs the policy in-process from its plugin instead (`@comforge/cli/hooks/opencode`).
 */
import { readFileSync } from "node:fs";
import { HOOK_CLIENT, type HookResult, runClaudeCodeHook } from "./hooks/claudeCode.ts";
import { CODEX_CLIENT, runCodexHook } from "./hooks/codex.ts";
import { parseHookArgs } from "./hooks/runtime.ts";

const CLIENTS = [HOOK_CLIENT, CODEX_CLIENT];
const [client, ...rest] = process.argv.slice(2);
if (!CLIENTS.includes(client ?? "")) {
  process.stderr.write(`comforge-hook: the first argument is the client (${CLIENTS.join(", ")})\n`);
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
} catch {}
try {
  const result: HookResult =
    client === CODEX_CLIENT
      ? runCodexHook(stdin, options)
      : runClaudeCodeHook(stdin, options, process.env);
  if (result.stdout) process.stdout.write(`${result.stdout}\n`);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  process.exit(result.exit);
} catch (error) {
  // An evaluator failure is an unchecked call: blocking (2) only when the hook is fail-closed.
  process.stderr.write(
    `comforge-hook: internal error, this call was not checked: ${String((error as Error)?.message ?? error).slice(0, 200)}\n`,
  );
  process.exit(options.failClosed ? 2 : 1);
}
