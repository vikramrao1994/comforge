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

/** A server name in the form OpenCode gives it in tool names (`my.gh` → `my_gh`), lower case. */
export const asOpenCodeName = (n: string) => n.replace(/[^A-Za-z0-9_-]/g, "_").toLowerCase();

/**
 * Declared server names in OpenCode's form. Two declarations that become the same name there
 * (`my.gh` as GitHub, `my_gh` as other) cannot be told apart in a tool name: refused, so a
 * misconfigured plugin fails at load instead of resolving either way.
 */
export function openCodeIdentities(servers: HookOptions["servers"]): HookOptions["servers"] {
  const github = servers.github.map(asOpenCodeName);
  const other = servers.other.map(asOpenCodeName);
  const both = github.filter((g) => other.includes(g));
  if (both.length > 0)
    throw new Error(
      `comforge: ${both[0]} is declared both as a GitHub server and as another server in OpenCode's naming`,
    );
  return { github, other };
}

type Reading = "github" | "other" | "comforge";

/**
 * Which server an OpenCode MCP tool name (`<server>_<tool>`) belongs to. A server name may hold
 * `_`, so every `_` is a candidate boundary, resolved deterministically:
 *
 * 1. With the configured server names (the plugin reads them from OpenCode), the longest one
 *    whose OpenCode form prefixes the tool name is the server. Configured names that collide in
 *    OpenCode's form resolve to the governed reading when any of them is GitHub's.
 * 2. Without them: the longest declared (or Comforge's own) name, unless a GitHub-by-name
 *    prefix is longer, in which case the governed reading wins: a shorter pass-through name
 *    never hides a longer GitHub one, and a longer declared name is not overridden by a shorter
 *    name that merely looks like GitHub's.
 * 3. Otherwise the server is unidentified (only a pull request write is then denied).
 */
export function resolveOpenCodeServer(
  tool: string,
  ids: HookOptions["servers"],
  configured?: readonly string[],
): { server: string; rest: string; reading: Reading | null } {
  const readingOf = (name: string): Reading | null => {
    const n = name.toLowerCase();
    if (ids.github.includes(n)) return "github";
    if (ids.other.includes(n)) return "other";
    if (isGithubServer(n, ids)) return "github";
    if (n === "comforge") return "comforge";
    return null;
  };
  const lower = tool.toLowerCase();
  if (configured && configured.length > 0) {
    const byForm = new Map<string, string[]>();
    for (const c of configured) {
      const form = asOpenCodeName(c);
      byForm.set(form, [...(byForm.get(form) ?? []), c]);
    }
    const match = [...byForm.keys()]
      .filter((f) => lower.startsWith(`${f}_`))
      .sort((a, b) => b.length - a.length)[0];
    if (match !== undefined) {
      const names = byForm.get(match) as string[];
      const readings = names.map((n) => readingOf(n) ?? readingOf(match));
      const reading = readings.includes("github")
        ? "github"
        : readings.every((r) => r === readings[0])
          ? (readings[0] ?? null)
          : null;
      return { server: tool.slice(0, match.length), rest: tool.slice(match.length + 1), reading };
    }
  }
  // D: the longest exact identity (declared, or Comforge's own). G: the shortest prefix that is
  // GitHub's by name (every longer prefix also contains it). D wins when it is at least as long
  // as G; otherwise the governed reading does.
  const exact = (n: string): Reading | null => {
    const l = n.toLowerCase();
    if (ids.github.includes(l)) return "github";
    if (ids.other.includes(l)) return "other";
    return l === "comforge" ? "comforge" : null;
  };
  let d: { at: number; reading: Reading } | null = null;
  let g: number | null = null;
  for (let i = tool.indexOf("_"); i > 0; i = tool.indexOf("_", i + 1)) {
    const prefix = tool.slice(0, i);
    const reading = exact(prefix);
    if (reading) d = { at: i, reading };
    if (g === null && isGithubServer(prefix.toLowerCase())) g = i;
  }
  if (d && (g === null || d.at >= g))
    return { server: tool.slice(0, d.at), rest: tool.slice(d.at + 1), reading: d.reading };
  if (g !== null) return { server: tool.slice(0, g), rest: tool.slice(g + 1), reading: "github" };
  return { server: "", rest: tool, reading: null };
}

/** The policy calls one OpenCode tool event holds; null when the event cannot be checked. */
export function openCodeCalls(
  event: unknown,
  projectDir: string,
  options: HookOptions,
  configured?: readonly string[],
):
  | { calls: ToolCall[]; tool: string; servers?: HookOptions["servers"] }
  | { error: string }
  | null {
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
  const r = resolveOpenCodeServer(tool, options.servers, configured);
  if (r.reading === "other" || r.reading === "comforge") return null;
  if (r.reading === "github") {
    // Judged as GitHub whatever the name: the policy sees it as a declared GitHub server.
    const servers = {
      ...options.servers,
      github: [...options.servers.github, r.server.toLowerCase()],
    };
    return {
      tool,
      calls: [{ kind: "mcp", server: r.server.toLowerCase(), tool: r.rest }],
      servers,
    };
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
): (event: unknown, configured?: readonly string[]) => void {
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
  return (event, configured) => {
    const started = now();
    if (options.mode === "off") return;
    let mapped: ReturnType<typeof openCodeCalls>;
    try {
      mapped = openCodeCalls(event, projectDir, options, configured);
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
      mapped.servers ? { ...options, servers: mapped.servers } : options,
      started,
      now,
    );
    if (outcome.effect === "deny") throw new ComforgeToolDenied(outcome.message);
  };
}
