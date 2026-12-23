import { OUTCOME_JSON_SCHEMA } from "../model.js";
import { asInterrupted, claudeUsage, codexUsage, opencodeUsage, } from "../usage.js";
import { COMMON_PROVIDER_PATTERNS, firstSemver, outcomeFromText, providerFailureIn, validOutcome, } from "./adapter.js";
/**
 * A failed run's own error text: stderr only. Standard output carries the agent's words and the
 * output of the commands it ran, which are never read for a provider failure.
 */
const fromStderr = (result) => {
    const kind = providerFailureIn(result.stderr.slice(-8192), COMMON_PROVIDER_PATTERNS);
    return kind ? { kind, evidence: "text" } : null;
};
/** A run ended from outside, or whose output was cut, reported less than it used. */
const usageOf = (result, read) => {
    const u = read(result.stdout);
    return result.timedOut || result.cancelled
        ? asInterrupted(u, "the run was ended before it finished")
        : u;
};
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
export const CLAUDE_DEFAULT_TOOLS = [
    "Read",
    "Glob",
    "Grep",
    "Edit",
    "Write",
    "MultiEdit",
    "NotebookEdit",
    "TodoWrite",
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(git show:*)",
    "Bash(git add:*)",
    "Bash(git commit:*)",
    "Bash(comforge context:*)",
    "Bash(comforge status:*)",
    "Bash(comforge artifacts list:*)",
    "Bash(comforge artifacts pull:*)",
    "Bash(comforge review get:*)",
    "Bash(comforge complete --template:*)",
];
/**
 * 0.4.0: Claude Code's allowlist under an enforced repository policy: file tools, the Git and
 * Comforge commands every job needs, the policy's commands (each as `Bash(<words>)` and
 * `Bash(<words> *)`: the command alone, or with arguments; issue #181 (6): the legacy `:*` form
 * never matches a command whose words contain a colon, `bun run test:affected` for one), and the
 * policy's MCP tools. Nothing from `agents.clients.claude-code.allowedTools`.
 */
export const CLAUDE_PROTECTED = [
    "Edit(.claude/**)",
    "Write(.claude/**)",
    "MultiEdit(.claude/**)",
    "Edit(.mcp.json)",
    "Write(.mcp.json)",
    "MultiEdit(.mcp.json)",
];
export function claudePolicyTools(policy) {
    // 0.7.0 (issue #198): the research tools the repository allows, and no others.
    const research = policy.research?.enforcement === "enforced"
        ? [
            ...(policy.research.webSearch ? ["WebSearch"] : []),
            ...(policy.research.webFetch ? ["WebFetch"] : []),
        ]
        : [];
    const rules = [
        ...CLAUDE_DEFAULT_TOOLS,
        ...research,
        ...policy.commands.allowed.flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]),
        ...policy.mcp.servers.flatMap((s) => s.tools.length > 0 ? s.tools.map((t) => `mcp__${s.id}__${t}`) : [`mcp__${s.id}`]),
    ];
    return [...new Set(rules)];
}
/** 0.8.0 (issue #206 R4): the scratch file the MCP proxy appends observed tool calls to. */
/** Before 0.8.0's broker (issue #206 R4): the proxy's own record file. No longer written. */
export const MCP_CALLS = "mcp-calls.jsonl";
/** The `--mcp-config` file of an enforced policy: exactly its servers (possibly none). */
export function claudeMcpConfig(policy, env = {}, proxy, 
/** 0.8.0 (issue #206 R4): the file each proxied server appends its observed calls to. */
record, 
/** 0.8.0 (issue #206 R5): the attempt's broker; when given, proxied servers relay to it. */
broker) {
    const mcpServers = Object.fromEntries(policy.mcp.servers.map((s) => [
        s.id,
        {
            type: "stdio",
            // Proxied (revision 2, R8): the dispatcher's proxy starts the server and filters it.
            ...(s.mode === "proxied" && broker?.tokens[s.id]
                ? {
                    command: proxy?.executable,
                    args: [proxy?.script, "--broker", broker.socket, "--server", s.id],
                }
                : s.mode === "proxied"
                    ? {
                        command: proxy?.executable ??
                            (() => {
                                throw new Error("a proxied MCP server needs the dispatcher's MCP proxy");
                            })(),
                        args: [
                            proxy?.script,
                            ...(record ? ["--record", record, "--server", s.id] : []),
                            "--allow",
                            s.tools.join(","),
                            // Only these variables reach the server (not the agent's whole environment).
                            ...s.env.flatMap((n) => ["--env", n]),
                            ...Object.entries(s.pins).flatMap(([t, d]) => ["--pin", `${t}=${d}`]),
                            "--",
                            s.command,
                            ...s.args,
                        ],
                    }
                    : { command: s.command, args: s.args }),
            // Relayed: the client holds the relay's token only; the server's variables stay with
            // the broker, in the dispatcher.
            env: s.mode === "proxied" && broker?.tokens[s.id]
                ? { COMFORGE_MCP_BROKER_TOKEN: broker.tokens[s.id] }
                : Object.fromEntries(s.env.flatMap((n) => (typeof env[n] === "string" ? [[n, env[n]]] : []))),
        },
    ]));
    return `${JSON.stringify({ mcpServers }, null, 2)}\n`;
}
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
export const claudeCode = {
    id: "claude-code",
    title: "Claude Code",
    command: "claude",
    minVersion: "2.1.276",
    capabilities: {
        auth: "inspectable",
        structuredOutput: true,
        prompt: "stdin",
        hooks: "always",
        cancellation: "process-group",
        interactive: false,
        intervention: "checkpoint",
        // `--allowedTools` with `dontAsk`, `--strict-mcp-config`, `--setting-sources project`.
        policy: {
            commands: "allowlist",
            mcp: "strict-config",
            userSettings: "excludable",
            // 0.7.0 (issue #198): WebSearch and WebFetch are on its allowlist, or denied.
            research: "allowlist",
        },
        // 0.5.0 (issue #178): its sign-in stays the subscription's; Anthropic's variables would change it.
        secrets: { clientLogin: ["^ANTHROPIC_", "^CLAUDE_"] },
        // 0.9.0 (issue #216): `--model` and `--effort`, and its documented per-response limits.
        profile: {
            model: true,
            aliases: ["fable", "opus", "sonnet", "haiku"],
            efforts: ["low", "medium", "high", "xhigh", "max"],
            budget: {
                maxOutputTokens: "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
                maxThinkingTokens: "MAX_THINKING_TOKENS",
            },
        },
    },
    versionArgs: ["--version"],
    parseVersion: firstSemver,
    authArgs: ["auth", "status", "--json"],
    defaultAuthMethods: ["claude.ai"],
    judgeAuth(result, accepted) {
        if (result.code !== 0)
            return { ok: false, method: null, reason: "agent-auth-missing" };
        let status;
        try {
            status = JSON.parse(result.stdout);
        }
        catch {
            return { ok: false, method: null, reason: "agent-auth-missing" };
        }
        // Only these two fields are read; the rest (account, organization) is never kept.
        const method = typeof status.authMethod === "string" ? status.authMethod : null;
        if (status.loggedIn !== true)
            return { ok: false, method, reason: "agent-auth-missing" };
        if (!method || !accepted.includes(method))
            return { ok: false, method, reason: "agent-auth-unaccepted" };
        return { ok: true, method };
    },
    launch(input) {
        const enforce = input.policy?.mode === "enforce" ? input.policy : null;
        // Enforced: the repository's policy is the whole list, whatever the global client settings say.
        const tools = enforce
            ? claudePolicyTools(enforce)
            : (input.entry.allowedTools ?? [...CLAUDE_DEFAULT_TOOLS]);
        const mcp = enforce
            ? claudeMcpConfig(enforce, input.mcpEnv ?? {}, input.mcpProxy, input.mcpBroker ? undefined : `${input.scratch}/${MCP_CALLS}`, input.mcpBroker)
            : null;
        return {
            args: [
                "-p",
                "--output-format",
                "json",
                "--permission-mode",
                "dontAsk",
                "--permission-prompts",
                "none",
                "--no-session-persistence",
                "--json-schema",
                JSON.stringify(OUTCOME_JSON_SCHEMA),
                ...(input.entry.model ? ["--model", input.entry.model] : []),
                ...(input.profile?.effort ? ["--effort", input.profile.effort] : []),
                // Enforced: the project's settings (the base's own, checked unchanged; its hooks run),
                // never the user's or a local file's; exactly the policy's MCP servers, none of the
                // checkout's or the user's.
                ...(enforce
                    ? [
                        "--setting-sources",
                        "project",
                        "--mcp-config",
                        `${input.scratch}/mcp.json`,
                        "--strict-mcp-config",
                        // The agent cannot rewrite what its own client loads mid-run.
                        "--disallowedTools",
                        ...CLAUDE_PROTECTED,
                    ]
                    : []),
                // Variadic: last, so it consumes only the rules.
                "--allowedTools",
                ...tools,
            ],
            stdin: input.prompt,
            ...(mcp ? { files: { "mcp.json": mcp } } : {}),
        };
    },
    readOutcome(result) {
        try {
            const parsed = JSON.parse(result.stdout);
            const structured = validOutcome(parsed.structured_output);
            if (structured)
                return structured;
            if (typeof parsed.result === "string")
                return outcomeFromText(parsed.result);
        }
        catch {
            // Not the JSON result (truncated, or the client failed): look for the outcome line.
        }
        return outcomeFromText(result.stdout);
    },
    classifyFailure(result) {
        // The client's own error envelope (`is_error`) is structured evidence; otherwise stderr.
        try {
            const parsed = JSON.parse(result.stdout);
            if (parsed.is_error === true && typeof parsed.result === "string") {
                const kind = providerFailureIn(parsed.result.slice(0, 2048), COMMON_PROVIDER_PATTERNS);
                if (kind)
                    return { kind, evidence: "structured" };
            }
        }
        catch {
            // Not the JSON result.
        }
        return fromStderr(result);
    },
    readUsage: (result) => usageOf(result, claudeUsage),
};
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
export const codex = {
    id: "codex",
    title: "Codex CLI",
    command: "codex",
    minVersion: "0.175.0",
    capabilities: {
        auth: "inspectable",
        structuredOutput: false,
        prompt: "stdin",
        hooks: "trusted-only",
        cancellation: "process-group",
        interactive: false,
        intervention: "checkpoint",
        // Its own OS sandbox (`workspace-write`), no per-command list; its MCP and user config apply.
        policy: { commands: "sandbox", mcp: "none", userSettings: "always" },
        // 0.5.0 (issue #178): OpenAI's and Codex's own variables could replace its ChatGPT sign-in.
        secrets: { clientLogin: ["^OPENAI_", "^CODEX_"] },
        // 0.9.0 (issue #216): `--model`, and the reasoning effort its `exec` help names. No limits.
        profile: { model: true, aliases: [], efforts: ["low", "medium", "high"], budget: {} },
    },
    versionArgs: ["--version"],
    parseVersion: firstSemver,
    authArgs: ["login", "status"],
    defaultAuthMethods: ["chatgpt"],
    judgeAuth(result, accepted) {
        const text = `${result.stdout}\n${result.stderr}`;
        if (result.code !== 0 || !/logged in/i.test(text))
            return { ok: false, method: null, reason: "agent-auth-missing" };
        const method = /chatgpt/i.test(text)
            ? "chatgpt"
            : /api key/i.test(text)
                ? "api-key"
                : "unknown";
        if (!accepted.includes(method))
            return { ok: false, method, reason: "agent-auth-unaccepted" };
        return { ok: true, method };
    },
    launch(input) {
        return {
            args: [
                "exec",
                "--sandbox",
                "workspace-write",
                "--cd",
                input.cwd,
                "--output-last-message",
                `${input.scratch}/last-message.json`,
                "--json",
                "--color",
                "never",
                // A linked worktree's index, objects and refs live outside it: writable for commits only.
                ...(input.gitWritable ?? []).flatMap((dir) => ["--add-dir", dir]),
                ...(input.entry.model ? ["--model", input.entry.model] : []),
                ...(input.profile?.effort
                    ? ["-c", `model_reasoning_effort="${input.profile.effort}"`]
                    : []),
                "-",
            ],
            stdin: input.prompt,
        };
    },
    readOutcome(result, readScratch) {
        const last = readScratch("last-message.json");
        if (last) {
            try {
                const structured = validOutcome(JSON.parse(last));
                if (structured)
                    return structured;
            }
            catch {
                // Fall through to the outcome line.
            }
            const line = outcomeFromText(last);
            if (line)
                return line;
        }
        return outcomeFromText(result.stdout);
    },
    classifyFailure: fromStderr,
    readUsage: (result) => {
        const u = usageOf(result, codexUsage);
        return result.truncated ? asInterrupted(u, "part of the output was not kept") : u;
    },
};
/**
 * OpenCode, headless (`opencode run`). Its sign-in can only be listed by a command that also
 * lists credentials, so the dispatcher does not run it: an OpenCode agent is refused unless the
 * configuration accepts its sign-in explicitly (`acceptUnverifiedAuth`). Permissions are
 * OpenCode's own configuration; `--auto` (approve everything not denied) is never passed, so an
 * action that would ask is not approved, and the dispatcher's timeout ends a run that waits.
 * The prompt is an argument (OpenCode reads no prompt on stdin); it is the fixed template.
 */
export const opencode = {
    id: "opencode",
    title: "OpenCode",
    command: "opencode",
    minVersion: "2.4.5",
    capabilities: {
        auth: "unverifiable",
        structuredOutput: false,
        prompt: "argument",
        hooks: "plugin",
        cancellation: "process-group",
        interactive: false,
        intervention: "checkpoint",
        // 0.9.0 (issue #216): `--model provider/model`; it documents no effort or limit option here.
        profile: { model: true, aliases: [], efforts: [], budget: {} },
    },
    versionArgs: ["--version"],
    parseVersion: firstSemver,
    authArgs: null,
    defaultAuthMethods: [],
    judgeAuth() {
        return { ok: false, method: null, reason: "agent-auth-unaccepted" };
    },
    launch(input) {
        return {
            args: [
                "run",
                "--format",
                "json",
                ...(input.entry.model ? ["--model", input.entry.model] : []),
                "--",
                input.prompt,
            ],
        };
    },
    readOutcome(result) {
        // JSON events: the outcome line is inside a text part.
        for (const line of result.stdout.split(/\r?\n/).reverse()) {
            try {
                const event = JSON.parse(line);
                const text = typeof event.part?.text === "string" ? event.part.text : event.text;
                if (typeof text === "string") {
                    const found = outcomeFromText(text);
                    if (found)
                        return found;
                }
            }
            catch {
                // Not an event line.
            }
        }
        return outcomeFromText(result.stdout);
    },
    classifyFailure: fromStderr,
    readUsage: (result) => {
        const u = usageOf(result, opencodeUsage);
        return result.truncated ? asInterrupted(u, "part of the output was not kept") : u;
    },
};
export const BUILT_IN_AGENTS = [claudeCode, codex, opencode];
