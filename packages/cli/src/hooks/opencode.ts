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
import {
  decideEvent,
  type HookOptions,
  hookActive,
  mayFailClosed,
  patchTargets,
} from "./runtime.ts";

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
  /** The TDD rules' own mode; omitted, they follow `mode`. */
  tddMode?: Mode;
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

/**
 * How an OpenCode MCP tool name (`<server>_<tool>`) is judged. A server name may hold `_`, so
 * every `_` is a candidate boundary. The candidates are the prefixes that can be a server: with
 * the configured server names (the plugin reads them from OpenCode), only those; without them,
 * every prefix. Then:
 *
 * - `github`: every candidate that reads as GitHub's (declared with `githubServers`, or GitHub's
 *   by name), each with the tool name that remains. The call is judged under every such reading
 *   and the most severe answer wins, so no other name, longer or shorter, can hide a GitHub
 *   server. Without configured names, only the shortest GitHub-by-name prefix counts (longer
 *   ones also contain it), and not when it lies inside a longer declared other server (`gh` in
 *   `gh_docs`): the owner's declaration names the server.
 * - otherwise `pass` when a candidate is a declared other server or Comforge's own;
 * - otherwise neither: an unidentified server (only a pull request write is then denied).
 */
export function resolveOpenCodeServer(
  tool: string,
  ids: HookOptions["servers"],
  configured?: readonly string[],
): { github: { server: string; rest: string }[]; pass: boolean } {
  const lower = tool.toLowerCase();
  const prefixes: number[] = [];
  for (let i = tool.indexOf("_"); i > 0; i = tool.indexOf("_", i + 1)) prefixes.push(i);
  const forms = new Set((configured ?? []).map(asOpenCodeName));
  const configuredHere = prefixes.filter((i) => forms.has(lower.slice(0, i)));
  // Configured names narrow the candidates only when the tool belongs to one of them.
  const known = configuredHere.length > 0;
  const candidates = known ? configuredHere : prefixes;
  const declaredOther = (n: string) => ids.other.includes(n);
  const byName = (i: number) => {
    const n = lower.slice(0, i);
    return !declaredOther(n) && isGithubServer(n);
  };
  // Declared GitHub servers always count. Configured: every configured server that is GitHub's
  // by name. Otherwise only the shortest GitHub-by-name prefix (every longer one also contains
  // it, and its tool words would be read as a server name), unless a longer declared other
  // server holds it.
  const shortest = prefixes.find(byName);
  const github = candidates.filter((i) => {
    const n = lower.slice(0, i);
    if (ids.github.includes(n)) return true;
    if (known) return byName(i);
    return i === shortest && !prefixes.some((j) => j > i && declaredOther(lower.slice(0, j)));
  });
  if (github.length > 0)
    return {
      github: github.map((i) => ({ server: lower.slice(0, i), rest: tool.slice(i + 1) })),
      pass: false,
    };
  const pass = candidates.some((i) => {
    const n = lower.slice(0, i);
    return declaredOther(n) || n === "comforge";
  });
  return { github: [], pass };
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
  if (r.github.length > 0)
    // Judged as GitHub under every reading; the policy sees each server as a declared GitHub one.
    return {
      tool,
      calls: r.github.map((g) => ({ kind: "mcp" as const, server: g.server, tool: g.rest })),
      servers: {
        ...options.servers,
        github: [...options.servers.github, ...r.github.map((g) => g.server)],
      },
    };
  if (r.pass) return null;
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
  if (o.tddMode !== undefined && !(MODES as readonly string[]).includes(o.tddMode))
    throw new Error(`comforge: tddMode must be one of ${MODES.join(", ")}`);
  if (o.failClosed && !mayFailClosed(o))
    throw new Error("comforge: failClosed applies to enforce only (mode or tddMode)");
  const options: HookOptions = {
    mode: o.mode,
    ...(o.tddMode !== undefined ? { tddMode: o.tddMode } : {}),
    failClosed: o.failClosed === true,
    servers: openCodeIdentities({
      github: [...(o.githubServers ?? [])],
      other: [...(o.otherServers ?? [])],
    }),
  };
  return (event, configured) => {
    const started = now();
    if (!hookActive(options)) return;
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
