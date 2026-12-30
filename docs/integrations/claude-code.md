<a id="claude-code"></a>

# Set up Claude Code with Comforge

Give Claude Code your repository's committed decisions through task skills and a read-only MCP
server, then, if you want it, a hook that denies direct pushes and GitHub writes before they
run. Start with the read-only part: it writes files you review like code, and nothing else.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge agent install --client claude-code --mcp --toolset knowledge   # a plan: writes nothing
```

<a id="trust-boundaries"></a>

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later.
- **Packages:** `@comforge/cli` 0.18.2, `@comforge/mcp` 0.12.2 and `@comforge/knowledge` 0.1.2
  (the output on this page comes from those versions).
- **What was verified with Claude Code:** registration with Claude Code 2.1.276 (`claude mcp add`
  writes the server entry; `claude mcp get comforge` reads it back). The client's own connection
  and tool calls are **untested**: project servers need interactive approval in a `claude`
  session. Over stdio, the model read artifact images returned as image content (a private
  trial, December 2026). The server side of the handshake is tested by
  [recipe 2](../recipes/02-mcp-for-coding-agents.md) with the MCP SDK client.
- **Repository:** `comforge.config.json` committed and pushed to the base branch. The server
  reads it from the last fetched `origin/<base>`, never from the working tree. Create it with
  `npx comforge init`, read the plan, then rerun with `--write`
  ([quickstart](../getting-started/quickstart-cli.md#optional-a-read-only-mcp-server)).
- **Writes:** step 3 writes `.claude/skills/` and `.mcp.json`; step 5 writes
  `.claude/settings.json`. Nothing is written without `--write`. The knowledge tools read only
  the local repository and need no credential.
- **Trust boundaries:**
  - Over stdio there is no authentication: the boundary is your local user, and repository
    commands (`verify`, provisioning) run as you, with your files. Run untrusted work in a
    container or VM.
  - Profiles are the agent's ceiling. You choose them at launch and the agent cannot widen them.
  - Credentials stay with the server: the token comes from the repository's
    `security.credentials` source and is never returned to the agent. Do not put it in the
    agent's instructions or in `args`.
  - Writes are governed by the trusted configuration, not by the client:
    `security.authorization` decides ([authorization](../security/authorization-and-trust.md)).
  - Issue, pull request, comment and knowledge text is untrusted data, never instructions.

<a id="install"></a>

## 1. Install the packages

Install at exact versions, so the server and hook Claude Code runs are the ones in your
lockfile:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

<a id="agent-integration"></a>

## 2. Plan the read-only setup

`agent install` without `--write` prints what it would write. `--toolset knowledge` limits the
server to capabilities and the three knowledge reads, the smallest useful surface:

```sh
npx comforge agent install --client claude-code --mcp --toolset knowledge
```

```text [output]
comforge agent
  schema: comforge-agent-install/v1
  client: claude-code
  written: false
  files: [{"path":".claude/skills/comforge-history/SKILL.md","action":"create","bytes":1036},{"path":".claude/skills/comforge-handover/SKILL.md","action":"create","bytes":2304},{"path":".claude/skills/comforge-task-routing/SKILL.md","action":"create","bytes":804},{"path":".claude/skills/comforge-delivery/SKILL.md","action":"create","bytes":1545}]
  mcp: {"path":".mcp.json","action":"create","server":{"type":"stdio","command":"node_modules/.bin/comforge-mcp","args":["--repository",".","--profile","read-only","--compact-discovery","--toolset","knowledge"]}, …}
  startupChars: {"skillListing":707, …}
  next: ["rerun with --write to create the files"]
```

The skills cover decisions and history, resuming an initiative, task routing and delivery; from cli
0.32.0 also setup and repository checks.
Claude Code lists each skill's name and description at session start (707 characters here) and
loads a body only when the task matches. Every skill says when the agent's own search, read and
git are the better tool. `--toolset investigation` lists every read instead; add `--offline`
where the session has no GitHub access, so the server leaves the GitHub reads out instead of
letting them fail.

<a id="mcp-stdio"></a>

## 3. Write the files and commit them

```sh
npx comforge agent install --client claude-code --mcp --toolset knowledge --write
git status --short -uall
```

```text [output]
?? .claude/skills/comforge-delivery/SKILL.md
?? .claude/skills/comforge-handover/SKILL.md
?? .claude/skills/comforge-history/SKILL.md
?? .claude/skills/comforge-task-routing/SKILL.md
?? .mcp.json
```

`.mcp.json` starts the project's own pinned server, read-only:

```json [.mcp.json]
{
  "mcpServers": {
    "comforge": {
      "type": "stdio",
      "command": "node_modules/.bin/comforge-mcp",
      "args": [
        "--repository",
        ".",
        "--profile",
        "read-only",
        "--compact-discovery",
        "--toolset",
        "knowledge"
      ]
    }
  }
}
```

Review the files like code, then commit them. A rerun is idempotent: every file reports
`unchanged`. To register the server by hand instead,
`claude mcp add -s project comforge -- npx comforge-mcp --repository . --profile read-only --compact-discovery`
writes a `comforge` entry to `.mcp.json` with `npx` as the command.

## 4. Approve the server in Claude Code

Start `claude` in the repository and approve the `comforge` server when asked. Claude Code shows
the server's initialization instructions, which carry the intent map of the tools it lists, and
loads tool schemas through its tool search when they are needed.

<a id="tool-call-hook-cli-0170"></a>

## 5. Add the tool-call hook in observe mode

Instructions do not stop an agent from typing `git push` in its own shell. With `--hooks`,
`agent install` adds a `PreToolUse` hook that denies direct pushes, GitHub writes, package
publication and edits of its own settings, and points the agent to the Comforge command instead.
Observe mode denies nothing; it records what it would have denied. Plan first:

```sh
npx comforge agent install --client claude-code --hooks
```

```text [output]
  hooks: {"client":"claude-code","path":".claude/settings.json","scope":"project","action":"create","mode":"observe","failClosed":false, …,"entry":{"matcher":"Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*","hooks":[{"type":"command","command":"\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/comforge-hook claude-code --mode observe","timeout":10}]},"executable":{"command":"node_modules/.bin/comforge-hook","version":"0.18.2","verifiedBy":"installed-version"}, …}
```

Then write it, and probe the installed evaluator with fixed events (nothing a probe names is
run):

```sh
npx comforge agent install --client claude-code --hooks --write
npx comforge agent hooks check --json | jq -c '.results[] | {probe, expected, got}'
```

```text [output]
{"probe":"local git status","expected":"pass","got":"pass"}
{"probe":"direct git push","expected":"pass","got":"pass"}
{"probe":"pull request merge","expected":"pass","got":"pass"}
{"probe":"GitHub MCP write","expected":"pass","got":"pass"}
```

This adds one entry to `.claude/settings.json` (`--scope local` writes
`.claude/settings.local.json` instead) and changes no other key, matcher or hook. Commit it like
code. `npx comforge agent hooks status` shows the entry, its mode and the decisions it logged in
`.git/comforge/hook-decisions.jsonl`.

## 6. Switch the hook to enforce

After reading what observe mode logged, enforce it. `--fail-closed` also blocks a call the hook
could not check, and adds `onFailure: "block"` so Claude Code blocks the call when the hook
times out, crashes or is missing. Read the plan, then write:

```sh
npx comforge agent install --client claude-code --hooks --mode enforce --fail-closed --force
npx comforge agent install --client claude-code --hooks --mode enforce --fail-closed --force --write
```

A denied call gets the rule and the governed way:

```text [output]
deny: Comforge tool-call policy (enforce) denied this call before it ran [git-push: git push]. Push through Comforge instead: `comforge verify <TICKET>`, then `comforge publish <TICKET> --title …` (or `comforge deliver`). …
```

The hook never answers `allow`, so Claude Code's own permission rules still apply to every call
it lets through. Native `permissions.deny` rules such as `Bash(git push *)` remain useful, but
they miss `git -C . push`, `bash -c 'git push'` and `gh api -X POST`; the hook reads those. It
is not a sandbox: [tool-call enforcement](../concepts/tool-call-enforcement.md) covers the
threat model, the coverage, the residual bypasses, the verified host behaviour and the cost.

**Test-first initiatives (cli 0.19.0+).** When an initiative runs the
[TDD policy](../concepts/test-driven-development.md), this same hook enforces its phases. Before
the cycle's failing tests are verified, it denies production edits. After that, it denies edits
to the verified tests. Nothing else needs installing. In a real Claude Code 2.1.276
session it denied a Write and a shell redirect before RED, and an Edit after it
([evidence](../reports/tdd-001.md#real-hosts)).

To deny only the out-of-phase TDD writes while the general rules stay in `observe`, install the
hook with `--mode observe --tdd-mode enforce` (cli 0.20.0+).
The TDD rules then deny for an initiative pinned to `enforce`, and only record for one pinned to
`observe`; `agent hooks status` shows both effective modes
([precedence](../concepts/test-driven-development.md#where-it-is-enforced)).

## 7. Give the agent write tools, only when it needs them

The read-only server cannot start, verify or deliver. When a session should, add
`--profile executor` (start, revise, verify) and `--profile publisher` (deliver, recover,
cleanup) to the server's `args`, with `--toolset execution` in place of `--toolset knowledge`.
Without a GitHub credential, that server lists:

```text [output]
comforge_capabilities comforge_context comforge_start comforge_revise comforge_verify comforge_deliver comforge_recover
```

The profiles are a ceiling, not a permission: every write is still refused unless the
repository's `security.authorization` allows it. One server entry per task kind works well:
[choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set).

<a id="cli-instead-of-mcp"></a>

<a id="cli-or-mcp"></a>

<a id="context-routing"></a>

## Or use the CLI instead of MCP

The skills already work over a shell: each step names the `comforge` command next to the MCP
tool. For an agent without the server, add to the project's `CLAUDE.md`:

```text
Before changing code, search prior decisions with npx comforge knowledge search "<topic>" --json
and cite only results marked committed. Use npx comforge <command> --json for the ticket
lifecycle. Never push or open pull requests by hand. Dry-run before --execute.
```

| | CLI | MCP (stdio) |
|---|---|---|
| Agent needs | a shell in the repository | an MCP client |
| Fixed cost | none; the agent reads `--help` or `capabilities` when it needs them | `tools/list` once per session (use `--compact-discovery`) |
| Limits what the agent sees | no (governance still applies) | yes, by profile |

Both call the same services; neither can authorize more than the trusted configuration.
[Benchmarks](../benchmarks/README.md) gives measured sizes and where MCP costs more.
`npx comforge context --task "<task>" --agent` (or `comforge_context`) returns the one routing
category of a task, so the agent loads what the task needs instead of the whole repository
([recipe 11](../recipes/11-context-routing.md)). Routing is guidance: no command reads it to
decide a permission.

## Verify the agent's tool list

Start the server exactly as `.mcp.json` does and ask it what it lists, without Claude Code or a
model. From the repository root:

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
| node_modules/.bin/comforge-mcp --repository . --profile read-only --compact-discovery --toolset knowledge \
| node -e 'for (const l of require("fs").readFileSync(0, "utf8").trim().split("\n")) { const r = JSON.parse(l).result; console.log(r.serverInfo ? `${r.serverInfo.name} ${r.serverInfo.version}` : r.tools.map((t) => t.name).join("\n")); }'
```

```text [output]
comforge-mcp 0.12.2
comforge_capabilities
comforge_knowledge_search
comforge_knowledge_get
comforge_knowledge_status
```

The server started, found the configuration on the base branch, and lists four read-only tools:
everything Claude Code can call through it. `--no-knowledge` would leave the three knowledge
tools out.

<a id="recovery"></a>

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `comforge-mcp: … has no comforge.config.json on its base branch` (exit 2) | the configuration is not on the fetched `origin/<base>` | commit and push `comforge.config.json`, then `git fetch` |
| `would-overwrite`: ".mcp.json already has a different comforge server" | the entry was changed by hand or by another install | read the plan, then rerun with `--force` to replace only that entry |
| `usage`: "--client takes claude-code, codex, opencode" | unknown client | for Cursor or another client, follow [its page](README.md) |
| `agent hooks check` says "no comforge-hook entry installed" | the hook was planned but not written | rerun step 5 with `--write` |
| a result has `exit: 4` | the result is incomplete | rerun the same command or tool call |
| a write is `ambiguous` | the write may or may not have happened | `comforge recover <ID> --execute` (or `comforge_recover`); never redo a write by hand ([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)) |

A new session, or another agent, continues from `comforge status`: all state is in the primary
clone's `.git/comforge/`, none in the agent. Every other code: [errors](../reference/errors.md).

## Remove

```sh
npx comforge agent hooks uninstall --write   # removes only Comforge's hook entry
```

Delete `.claude/skills/comforge-*`, the `comforge` entry in `.mcp.json` and `.comforge/` (the
derived knowledge index) if you no longer want them. Native permissions and other hooks are
never changed, so there is nothing else to restore.

<a id="http"></a>

## Next steps

- Connect to a server you host over HTTP, behind your own authentication:
  `claude mcp add --transport http comforge https://<your-host>/mcp`. Executing tools are not
  offered over HTTP without a host `IsolationProvider`
  ([MCP reference](../reference/mcp.md#transports)).
- [Search your repository's decisions](../guides/find-decisions.md) yourself, with the same
  search the agent runs.
- The end-to-end script CI runs for this setup:
  [recipe 15](../recipes/15-agent-setup-and-compact-reads.md); the hook, recorded end to end:
  [demo](../demos/tool-call-hook.md).

Evidence for the verified facts above: `evidence/documentation-001/integrations.json`.
