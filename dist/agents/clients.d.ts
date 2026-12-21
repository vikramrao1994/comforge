import type { EffectivePolicy } from "../policy.ts";
import { type AgentAdapter } from "./adapter.ts";
/**
 * The three clients' headless contracts, as their installed command-line help documents them.
 * Verified against Claude Code 2.1.276, Codex CLI 0.175.0 and OpenCode 2.4.5; an older client is
 * refused (`agent-unsupported-version`), never driven with flags it may not honour.
 */
/**
 * Tools Claude Code may use without asking when the configuration lists none: file tools, and
 * only the Git and Comforge commands a job needs. Not unrestricted `Bash`: a repository adds its
 * own build and test commands (`"Bash(bun test *)"`) to `agents.clients.claude-code.allowedTools`.
 * Issue #181 (6): the space-wildcard form. `Bash(bun run test:*)` matches `bun run test` and
 * `bun run test <args>`, never `bun run test:affected`; a script with a colon in its name needs
 * its own rule (`Bash(bun run test:affected)`, `Bash(bun run test:affected *)`).
 */
export declare const CLAUDE_DEFAULT_TOOLS: readonly ["Read", "Glob", "Grep", "Edit", "Write", "MultiEdit", "NotebookEdit", "TodoWrite", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", "Bash(git add:*)", "Bash(git commit:*)", "Bash(comforge context:*)", "Bash(comforge status:*)", "Bash(comforge artifacts list:*)", "Bash(comforge artifacts pull:*)", "Bash(comforge review get:*)", "Bash(comforge complete --template:*)"];
/**
 * 0.4.0: Claude Code's allowlist under an enforced repository policy: file tools, the Git and
 * Comforge commands every job needs, the policy's commands (each as `Bash(<words>)` and
 * `Bash(<words> *)`: the command alone, or with arguments; issue #181 (6): the legacy `:*` form
 * never matches a command whose words contain a colon, `bun run test:affected` for one), and the
 * policy's MCP tools. Nothing from `agents.clients.claude-code.allowedTools`.
 */
export declare const CLAUDE_PROTECTED: readonly ["Edit(.claude/**)", "Write(.claude/**)", "MultiEdit(.claude/**)", "Edit(.mcp.json)", "Write(.mcp.json)", "MultiEdit(.mcp.json)"];
export declare function claudePolicyTools(policy: EffectivePolicy): string[];
/** 0.8.0 (issue #206 R4): the scratch file the MCP proxy appends observed tool calls to. */
/** Before 0.8.0's broker (issue #206 R4): the proxy's own record file. No longer written. */
export declare const MCP_CALLS = "mcp-calls.jsonl";
/** The `--mcp-config` file of an enforced policy: exactly its servers (possibly none). */
export declare function claudeMcpConfig(policy: EffectivePolicy, env?: Readonly<Record<string, string | undefined>>, proxy?: {
    executable: string;
    script: string;
}, 
/** 0.8.0 (issue #206 R4): the file each proxied server appends its observed calls to. */
record?: string, 
/** 0.8.0 (issue #206 R5): the attempt's broker; when given, proxied servers relay to it. */
broker?: {
    socket: string;
    tokens: Readonly<Record<string, string>>;
}): string;
/**
 * Claude Code, headless (`-p`), signed in with the person's own Claude subscription.
 *
 * - `--permission-mode dontAsk` with `--permission-prompts none`: a tool the allowlist and the
 *   repository's settings do not allow is denied, never asked; the repository's hooks (installed
 *   by `comforge agent install`) still run on every call and deny pushes, merges and publication.
 * - `--json-schema`: the final answer is validated against the outcome schema.
 * - The prompt arrives on stdin, not in the argument list.
 * - The sign-in is the client's own: `ANTHROPIC_API_KEY` and similar are never in the agent's
 *   environment, and `auth status` must report a subscription method (`claude.ai`).
 */
export declare const claudeCode: AgentAdapter;
/**
 * Codex CLI, headless (`codex exec`), signed in with the person's ChatGPT account.
 *
 * - `--sandbox workspace-write`: commands may write only in the checkout (and temp); no
 *   `--dangerously-bypass-approvals-and-sandbox`, no `--dangerously-bypass-hook-trust`: hooks run
 *   only when the person trusted them in this project, as Codex requires.
 * - `--output-last-message`: the final message is kept in a private file, and the outcome is
 *   read from its `COMFORGE-OUTCOME` line. No `--output-schema`: the outcome has optional fields,
 *   which a strict structured-output schema cannot express.
 * - The prompt arrives on stdin (`-`).
 */
export declare const codex: AgentAdapter;
/**
 * OpenCode, headless (`opencode run`). Its sign-in can only be listed by a command that also
 * lists credentials, so the dispatcher does not run it: an OpenCode agent is refused unless the
 * configuration accepts its sign-in explicitly (`acceptUnverifiedAuth`). Permissions are
 * OpenCode's own configuration; `--auto` (approve everything not denied) is never passed, so an
 * action that would ask is not approved, and the dispatcher's timeout ends a run that waits.
 * The prompt is an argument (OpenCode reads no prompt on stdin); it is the fixed template.
 */
export declare const opencode: AgentAdapter;
export declare const BUILT_IN_AGENTS: readonly [AgentAdapter, AgentAdapter, AgentAdapter];
