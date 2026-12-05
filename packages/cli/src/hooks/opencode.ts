/**
 * OpenCode adapter for the tool-call policy, run inside OpenCode (2.x) by the generated plugin
 * `.opencode/plugins/comforge/index.ts` from its `tool.hook("execute.before")`. It maps each
 * tool call to a `ToolCall`; on a denial it throws, which OpenCode turns into a failed tool call
 * whose message the agent sees before anything runs (observed with OpenCode 2.4.5). Otherwise it
 * returns without touching the event, so the call continues to OpenCode's own permissions and
 * policies: it never rewrites the input or the tool name and never answers a permission request.
 *
 * Tools: `shell` (`command`), `edit` and `write` (`path`; OpenCode 1 named it `filePath`),
 * `patch` (`patchText`, the apply_patch format). An MCP tool is named `<server>_<tool>`; as a
 * server name may itself hold `_`, a name is judged as GitHub's when any `_` prefix is a GitHub
 * server (by name, or declared with `githubServers`), and otherwise only for an unidentified
 * pull request write. OpenCode's other built-in tools pass.
 *
 * Imports only the policy and the shared runtime, never the CLI, so a tool call loads no more
 * than the decision needs.
 */
import path from "node:path";
import {
  inDirectory,
  isGithubServer,
  MAX_COMMAND_BYTES,
  MODES,
  type Mode,
  type ToolCall,
} from "./policy.ts";
import { decideEvent, type HookOptions, patchTargets } from "./runtime.ts";

export const OPENCODE_CLIENT = "opencode";

/** OpenCode's built-in tools that change nothing the policy governs. */
const PASSING_TOOLS = new Set([
  "read",
  "list",
  "glob",
  "grep",
  "webfetch",
  "websearch",
  "todo",
  "todowrite",
  "todoread",
  "question",
  "skill",
  "subagent",
  "task",
  "execute",
  "lsp",
  "plan",
]);

export interface OpenCodeHookOptions {
  mode: Mode;
  failClosed?: boolean;
  githubServers?: readonly string[];
  otherServers?: readonly string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Declared server names in the form OpenCode gives them in tool names. */
export function openCodeIdentities(servers: HookOptions["servers"]): HookOptions["servers"] {
  const asOpenCode = (n: string) => n.replace(/[^A-Za-z0-9_-]/g, "_").toLowerCase();
  return { github: servers.github.map(asOpenCode), other: servers.other.map(asOpenCode) };
}

/** The policy calls one OpenCode tool event holds; null when the event cannot be checked. */
export function openCodeCalls(
  event: unknown,
  projectDir: string,
  options: HookOptions,
): { calls: ToolCall[]; tool: string } | { error: string } | null {
  if (!isRecord(event) || typeof event.tool !== "string") return { error: "event without a tool" };
  const tool = event.tool;
  const input = isRecord(event.input) ? event.input : {};
  const resolve = (p: string) => (path.isAbsolute(p) ? p : path.resolve(projectDir, p));
  if (tool === "shell" || tool === "bash") {
    if (typeof input.command !== "string") return { error: "shell call without a command" };
    if (Buffer.byteLength(input.command) > MAX_COMMAND_BYTES) return { error: "command too large" };
    const workdir = typeof input.workdir === "string" ? resolve(input.workdir) : undefined;
    return {
      tool,
      calls: [{ kind: "shell", command: inDirectory(input.command, workdir, projectDir) }],
    };
  }
  if (tool === "edit" || tool === "write" || tool === "multiedit") {
    const target = typeof input.path === "string" ? input.path : input.filePath;
    if (typeof target !== "string") return { error: `${tool} call without a path` };
    return { tool, calls: [{ kind: "file-write", path: resolve(target), projectDir }] };
  }
  if (tool === "patch" || tool === "apply_patch") {
    const text = typeof input.patchText === "string" ? input.patchText : input.patch;
    if (typeof text !== "string") return { error: "patch call without a patch" };
    if (Buffer.byteLength(text) > MAX_COMMAND_BYTES) return { error: "patch too large" };
    const targets = patchTargets(text);
    if (targets.length === 0) return { error: "patch names no file" };
    return {
      tool,
      calls: targets.map((t) => ({ kind: "file-write", path: resolve(t), projectDir })),
    };
  }
  if (PASSING_TOOLS.has(tool)) return null;
  // `<server>_<tool>`: every `_` is a candidate boundary. OpenCode rewrites a server name's
  // characters other than letters, digits, `_` and `-` to `_`, so declared names are compared in
  // that form. A GitHub prefix anywhere decides first; only then do Comforge's own server and a
  // declared other server pass; otherwise the whole name is judged as a tool of an unidentified
  // server.
  const ids = openCodeIdentities(options.servers);
  const prefixes: [string, string][] = [];
  for (let i = tool.indexOf("_"); i > 0; i = tool.indexOf("_", i + 1))
    prefixes.push([tool.slice(0, i), tool.slice(i + 1)]);
  for (const [server, rest] of prefixes)
    if (isGithubServer(server.toLowerCase(), ids))
      return { tool, calls: [{ kind: "mcp", server, tool: rest }] };
  for (const [server] of prefixes) {
    const lower = server.toLowerCase();
    if (lower === "comforge" || ids.other.includes(lower)) return null;
  }
  return { tool, calls: [{ kind: "mcp", server: "", tool }] };
}

/** Thrown to OpenCode so the call fails before it runs; the message is what the agent reads. */
export class ComforgeToolDenied extends Error {
  override name = "ComforgeToolDenied";
}

/**
 * Builds the `execute.before` handler. Throws on an invalid option so a misconfigured plugin
 * fails at load, where OpenCode reports it, not on a tool call.
 */
export function createOpenCodeHook(
  o: OpenCodeHookOptions,
  projectDir: string,
  now: () => number = () => performance.now(),
): (event: unknown) => void {
  if (!(MODES as readonly string[]).includes(o.mode))
    throw new Error(`comforge: mode must be one of ${MODES.join(", ")}`);
  if (o.failClosed && o.mode !== "enforce")
    throw new Error("comforge: failClosed applies to enforce only");
  const options: HookOptions = {
    mode: o.mode,
    failClosed: o.failClosed === true,
    servers: openCodeIdentities({
      github: [...(o.githubServers ?? [])],
      other: [...(o.otherServers ?? [])],
    }),
  };
  return (event) => {
    const started = now();
    if (options.mode === "off") return;
    let mapped: ReturnType<typeof openCodeCalls>;
    try {
      mapped = openCodeCalls(event, projectDir, options);
    } catch (error) {
      mapped = { error: String((error as Error)?.message ?? error).slice(0, 200) };
    }
    if (mapped === null) return;
    if ("error" in mapped) {
      if (options.failClosed)
        throw new ComforgeToolDenied(
          `Comforge tool-call policy could not check this call (${mapped.error}); blocked because the plugin is fail-closed.`,
        );
      return;
    }
    const outcome = decideEvent(
      OPENCODE_CLIENT,
      mapped.tool,
      mapped.calls,
      projectDir,
      options,
      started,
      now,
    );
    if (outcome.effect === "deny") throw new ComforgeToolDenied(outcome.message);
  };
}
