/**
 * Claude Code adapter for the tool-call policy: a PreToolUse command hook. It reads one event
 * from stdin, maps it to a `ToolCall`, and answers in Claude Code's documented hook contract:
 *
 * - pass-through: exit 0, no output. The call continues to Claude Code's own permission checks;
 *   the hook never answers "allow", so it can never widen what the native rules permit.
 * - deny (enforce): exit 0 with `hookSpecificOutput.permissionDecision: "deny"` and the reason,
 *   which Claude Code shows the agent before the tool runs.
 * - an event the hook cannot check: exit 1 with a message on stderr (Claude Code reports it and
 *   lets the call proceed), or with `--fail-closed` exit 2 (Claude Code blocks the call). A
 *   timeout, a crash or a missing executable are the host's to handle: they block only when the
 *   hook entry sets `onFailure: "block"` and the Claude Code version honours it.
 *
 * The mode comes only from this process's arguments, which the settings file fixes; nothing in
 * the event, the environment or the repository can change it.
 */
import path from "node:path";
import { MAX_COMMAND_BYTES, type Outcome, type ToolCall } from "./policy.ts";
import { decideEvent, type HookOptions, hookActive, MAX_EVENT_BYTES } from "./runtime.ts";

export {
  gitCommonDir,
  type HookOptions,
  MAX_EVENT_BYTES,
  parseHookArgs,
  telemetryFile,
} from "./runtime.ts";

export const HOOK_CLIENT = "claude-code";

export type Event =
  | { ok: true; relevant: false }
  | { ok: true; relevant: true; call: ToolCall; tool: string; projectDir: string }
  | { ok: false; reason: string };

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const FILE_TOOLS: Record<string, string> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** `mcp__<server>__<tool>`, the MCP tool name Claude Code and Codex share. */
export function mcpCall(tool: string, declaredServer: string | null): ToolCall {
  const rest = tool.slice(5);
  const cut = rest.indexOf("__");
  const server = declaredServer ?? (cut > 0 ? rest.slice(0, cut) : rest);
  const name = cut > 0 ? rest.slice(cut + 2) : "";
  return { kind: "mcp", server, tool: name };
}

/** The parsed hook event document, or why it is not one. */
export function parseEventDocument(
  stdin: string,
): { ok: true; doc: Record<string, unknown> } | { ok: false; reason: string } {
  if (Buffer.byteLength(stdin) > MAX_EVENT_BYTES) return { ok: false, reason: "event too large" };
  let doc: unknown;
  try {
    doc = JSON.parse(stdin);
  } catch {
    return { ok: false, reason: "event is not JSON" };
  }
  if (!isRecord(doc)) return { ok: false, reason: "event is not an object" };
  return { ok: true, doc };
}

export function readEvent(stdin: string, env: Record<string, string | undefined>): Event {
  const parsed = parseEventDocument(stdin);
  if (!parsed.ok) return parsed;
  const doc = parsed.doc;
  if (doc.hook_event_name !== "PreToolUse") return { ok: true, relevant: false };
  const tool = doc.tool_name;
  const input = doc.tool_input;
  if (typeof tool !== "string" || !isRecord(input))
    return { ok: false, reason: "PreToolUse event without tool_name and tool_input" };
  const cwd = typeof doc.cwd === "string" ? doc.cwd : "";
  const projectDir = env.CLAUDE_PROJECT_DIR || cwd;
  if (tool === "Bash") {
    if (typeof input.command !== "string")
      return { ok: false, reason: "Bash call without a command" };
    if (Buffer.byteLength(input.command) > MAX_COMMAND_BYTES)
      return { ok: false, reason: "command too large" };
    return {
      ok: true,
      relevant: true,
      tool,
      projectDir,
      call: { kind: "shell", command: input.command },
    };
  }
  if (tool.startsWith("mcp__")) {
    const declared =
      isRecord(doc.mcp_server) && typeof doc.mcp_server.name === "string"
        ? doc.mcp_server.name
        : null;
    return { ok: true, relevant: true, tool, projectDir, call: mcpCall(tool, declared) };
  }
  const key = FILE_TOOLS[tool];
  if (key) {
    const target = input[key];
    if (typeof target !== "string") return { ok: false, reason: `${tool} call without ${key}` };
    const abs = path.isAbsolute(target) ? target : path.resolve(cwd || projectDir, target);
    return {
      ok: true,
      relevant: true,
      tool,
      projectDir,
      call: { kind: "file-write", path: abs, projectDir },
    };
  }
  return { ok: true, relevant: false };
}

export interface HookResult {
  exit: number;
  stdout: string;
  stderr: string;
  outcome: Outcome | null;
}

/** The answer to an event the hook could not check: reported, and blocking only when fail-closed. */
export function uncheckedResult(reason: string, options: HookOptions): HookResult {
  const message = `comforge-hook: this call was not checked (${reason})`;
  return options.failClosed
    ? {
        exit: 2,
        stdout: "",
        stderr: `${message}; blocked because the hook is fail-closed`,
        outcome: null,
      }
    : { exit: 1, stdout: "", stderr: message, outcome: null };
}

/** The PreToolUse deny answer, which Claude Code and Codex both read. */
export function denyResult(outcome: Outcome): HookResult {
  if (outcome.effect !== "deny") return { exit: 0, stdout: "", stderr: "", outcome };
  return {
    exit: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: outcome.message,
      },
    }),
    stderr: "",
    outcome,
  };
}

export function runClaudeCodeHook(
  stdin: string,
  options: HookOptions,
  env: Record<string, string | undefined>,
  now: () => number = () => performance.now(),
): HookResult {
  const started = now();
  if (!hookActive(options)) return { exit: 0, stdout: "", stderr: "", outcome: null };
  const event = readEvent(stdin, env);
  if (!event.ok) return uncheckedResult(event.reason, options);
  if (!event.relevant) return { exit: 0, stdout: "", stderr: "", outcome: null };
  return denyResult(
    decideEvent(HOOK_CLIENT, event.tool, [event.call], event.projectDir, options, started, now),
  );
}
