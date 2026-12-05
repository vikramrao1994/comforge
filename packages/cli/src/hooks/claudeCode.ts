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
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import {
  decide,
  fingerprint,
  MAX_COMMAND_BYTES,
  MODES,
  type Mode,
  type Outcome,
  POLICY_VERSION,
  type ToolCall,
} from "./policy.ts";

export const HOOK_CLIENT = "claude-code";
export const MAX_EVENT_BYTES = 1024 * 1024;
const TELEMETRY_CAP_BYTES = 1024 * 1024;

export interface HookOptions {
  mode: Mode;
  failClosed: boolean;
}

export function parseHookArgs(argv: readonly string[]): HookOptions | { error: string } {
  let mode: string | undefined;
  let failClosed = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--mode") mode = argv[++i];
    else if (a.startsWith("--mode=")) mode = a.slice(7);
    else if (a === "--fail-closed") failClosed = true;
    else return { error: `unknown argument ${JSON.stringify(a.slice(0, 40))}` };
  }
  if (!(MODES as readonly string[]).includes(mode ?? ""))
    return { error: `--mode takes ${MODES.join(", ")}` };
  return { mode: mode as Mode, failClosed };
}

type Event =
  | { ok: true; relevant: false }
  | { ok: true; relevant: true; call: ToolCall; tool: string; projectDir: string }
  | { ok: false; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const FILE_TOOLS: Record<string, string> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

export function readEvent(stdin: string, env: Record<string, string | undefined>): Event {
  if (Buffer.byteLength(stdin) > MAX_EVENT_BYTES) return { ok: false, reason: "event too large" };
  let doc: unknown;
  try {
    doc = JSON.parse(stdin);
  } catch {
    return { ok: false, reason: "event is not JSON" };
  }
  if (!isRecord(doc)) return { ok: false, reason: "event is not an object" };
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
    const rest = tool.slice(5);
    const cut = rest.indexOf("__");
    const declared =
      isRecord(doc.mcp_server) && typeof doc.mcp_server.name === "string"
        ? doc.mcp_server.name
        : null;
    const server = declared ?? (cut > 0 ? rest.slice(0, cut) : rest);
    const name = cut > 0 ? rest.slice(cut + 2) : "";
    return {
      ok: true,
      relevant: true,
      tool,
      projectDir,
      call: { kind: "mcp", server, tool: name },
    };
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

/** The repository's Git directory shared by its worktrees, found without running git. */
export function gitCommonDir(start: string): string | null {
  let dir = path.resolve(start || ".");
  for (let i = 0; i < 64; i++) {
    const dotgit = path.join(dir, ".git");
    if (existsSync(dotgit)) {
      try {
        if (statSync(dotgit).isDirectory()) return dotgit;
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotgit, "utf8"));
        if (!m) return null;
        const gitdir = path.resolve(dir, (m[1] as string).trim());
        const common = path.join(gitdir, "commondir");
        return existsSync(common)
          ? path.resolve(gitdir, readFileSync(common, "utf8").trim())
          : gitdir;
      } catch {
        return null;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

export const telemetryFile = (commonDir: string) =>
  path.join(commonDir, "comforge", "hook-decisions.jsonl");

/**
 * One redacted line per decision in the repository's Git directory: never the command, the
 * file path or an argument, only a short hash and length of the call. Local only; nothing is
 * sent anywhere. Bounded: past 1 MiB the file is rotated once.
 */
function record(projectDir: string, entry: Record<string, unknown>): void {
  try {
    const common = gitCommonDir(projectDir);
    if (!common) return;
    const file = telemetryFile(common);
    mkdirSync(path.dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > TELEMETRY_CAP_BYTES)
      renameSync(file, `${file}.1`);
    appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    // Telemetry never changes a decision.
  }
}

export interface HookResult {
  exit: number;
  stdout: string;
  stderr: string;
  outcome: Outcome | null;
}

export function runClaudeCodeHook(
  stdin: string,
  options: HookOptions,
  env: Record<string, string | undefined>,
  now: () => number = () => performance.now(),
): HookResult {
  const started = now();
  if (options.mode === "off") return { exit: 0, stdout: "", stderr: "", outcome: null };
  const event = readEvent(stdin, env);
  if (!event.ok) {
    const message = `comforge-hook: this call was not checked (${event.reason})`;
    return options.failClosed
      ? {
          exit: 2,
          stdout: "",
          stderr: `${message}; blocked because the hook is fail-closed`,
          outcome: null,
        }
      : { exit: 1, stdout: "", stderr: message, outcome: null };
  }
  if (!event.relevant) return { exit: 0, stdout: "", stderr: "", outcome: null };
  const outcome = decide(event.call, options.mode);
  const d = outcome.decision;
  if (options.mode === "observe" || d.action === "deny")
    record(event.projectDir, {
      schema: "comforge-hook-decision/v1",
      policy: POLICY_VERSION,
      at: new Date().toISOString(),
      client: HOOK_CLIENT,
      mode: options.mode,
      tool: event.call.kind === "mcp" ? `mcp:${event.call.server}` : event.tool,
      decision: outcome.effect === "deny" ? "deny" : d.action === "deny" ? "would-deny" : "pass",
      ...(d.action === "deny" ? { code: d.code, class: d.class, matched: d.matched } : {}),
      call: fingerprint(event.call),
      ms: Math.round((now() - started) * 100) / 100,
    });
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
