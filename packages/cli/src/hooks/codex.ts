/**
 * Codex adapter for the tool-call policy: a `PreToolUse` command hook in the project's
 * `.codex/hooks.json`. Codex sends the same event fields and reads the same deny answer as
 * Claude Code (observed with codex-cli 0.173), so this adapter differs only in what it reads:
 *
 * - `Bash` (shell and unified exec): `tool_input.command`, a string, or an argv list on older
 *   shell tools.
 * - `apply_patch`: `tool_input.command` holds the patch; every file it adds, updates, deletes or
 *   moves to is checked as a file write.
 * - `mcp__<server>__<tool>`: as Claude Code.
 *
 * Codex has no project-directory variable: the project is the working tree above the event's
 * `cwd`. Codex runs a project hook only in a trusted project and after the user has reviewed
 * that hook (its startup hooks review): an unreviewed hook does not run at all, silently. A
 * failing hook (non-0/2 exit, timeout, crash) lets the call proceed unless the entry sets
 * `onFailure: "block"`; exit 2 with a reason on stderr blocks the call.
 */
import path from "node:path";
import {
  denyResult,
  type HookResult,
  isRecord,
  mcpCall,
  parseEventDocument,
  uncheckedResult,
} from "./claudeCode.ts";
import { inDirectory, MAX_COMMAND_BYTES, type ToolCall } from "./policy.ts";
import {
  decideEvent,
  type HookOptions,
  hookActive,
  patchTargets,
  worktreeRoot,
} from "./runtime.ts";

export const CODEX_CLIENT = "codex";

type CodexEvent =
  | { ok: true; relevant: false }
  | { ok: true; relevant: true; calls: ToolCall[]; tool: string; projectDir: string }
  | { ok: false; reason: string };

/** An argv list as one command line, quoting what a shell would split or expand. */
export function joinArgv(argv: readonly string[]): string {
  return argv
    .map((a) => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`))
    .join(" ");
}

const FILE_TOOLS = new Set(["Edit", "Write"]);

export function readCodexEvent(stdin: string): CodexEvent {
  const parsed = parseEventDocument(stdin);
  if (!parsed.ok) return parsed;
  const doc = parsed.doc;
  if (doc.hook_event_name !== "PreToolUse") return { ok: true, relevant: false };
  const tool = doc.tool_name;
  const input = doc.tool_input;
  if (typeof tool !== "string" || !isRecord(input))
    return { ok: false, reason: "PreToolUse event without tool_name and tool_input" };
  const cwd = typeof doc.cwd === "string" && doc.cwd ? doc.cwd : "";
  if (!cwd || !path.isAbsolute(cwd)) return { ok: false, reason: "event without an absolute cwd" };
  const projectDir = worktreeRoot(cwd) ?? cwd;
  const command = input.command;
  const text =
    typeof command === "string"
      ? command
      : Array.isArray(command) && command.every((c) => typeof c === "string")
        ? joinArgv(command as string[])
        : null;
  if (tool === "Bash") {
    if (text === null) return { ok: false, reason: "Bash call without a command" };
    if (Buffer.byteLength(text) > MAX_COMMAND_BYTES)
      return { ok: false, reason: "command too large" };
    return {
      ok: true,
      relevant: true,
      tool,
      projectDir,
      calls: [
        {
          kind: "shell",
          command: inDirectory(
            text,
            typeof input.workdir === "string" ? input.workdir : cwd,
            projectDir,
          ),
        },
      ],
    };
  }
  if (tool === "apply_patch" || FILE_TOOLS.has(tool)) {
    const patch = text ?? (typeof input.patch === "string" ? input.patch : null);
    if (patch === null) return { ok: false, reason: `${tool} call without a patch` };
    if (Buffer.byteLength(patch) > MAX_COMMAND_BYTES)
      return { ok: false, reason: "patch too large" };
    const targets = patchTargets(patch);
    if (targets.length === 0) return { ok: false, reason: `${tool} patch names no file` };
    return {
      ok: true,
      relevant: true,
      tool,
      projectDir,
      calls: targets.map((t) => ({
        kind: "file-write",
        path: path.isAbsolute(t) ? t : path.resolve(cwd, t),
        projectDir,
      })),
    };
  }
  if (tool.startsWith("mcp__"))
    return { ok: true, relevant: true, tool, projectDir, calls: [mcpCall(tool, null)] };
  return { ok: true, relevant: false };
}

export function runCodexHook(
  stdin: string,
  options: HookOptions,
  now: () => number = () => performance.now(),
): HookResult {
  const started = now();
  if (!hookActive(options)) return { exit: 0, stdout: "", stderr: "", outcome: null };
  const event = readCodexEvent(stdin);
  if (!event.ok) return uncheckedResult(event.reason, options);
  if (!event.relevant) return { exit: 0, stdout: "", stderr: "", outcome: null };
  return denyResult(
    decideEvent(CODEX_CLIENT, event.tool, event.calls, event.projectDir, options, started, now),
  );
}
