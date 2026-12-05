# Claude Code

**Verification:** registration verified with Claude Code 2.1.276 (`claude mcp add` writes the
configuration below; `claude mcp get comforge` reads it back). The client's own connection and
tool calls are **untested**: project servers need interactive approval in a `claude` session.
The server side of the handshake is tested by [recipe 2](../recipes/02-mcp-for-coding-agents.md)
with the MCP SDK client. Evidence: `evidence/documentation-001/integrations.json`.

## Install

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge init --write    # review, commit and push comforge.config.json to the base branch
npx comforge doctor
```

## Agent integration

```sh
npx comforge agent install --client claude-code --mcp --toolset investigation          # plan
npx comforge agent install --client claude-code --mcp --toolset investigation --write  # write
```

This writes four skills under `.claude/skills/` (decisions and history, resuming an initiative,
task routing, delivery) and a `comforge` entry in `.mcp.json`. Claude Code lists each skill's name
and description at session start and loads a skill's body only when the task matches. It shows
the MCP server's initialization instructions, which carry the intent map of the tools the server
lists, and loads tool schemas through its tool search when they are needed. Every skill says when
the agent's own search, read and git are the better tool. Review the files like code and commit
them. Add `--offline` where the session has no GitHub access: the server then leaves out the
GitHub reads instead of letting them fail.

## Tool-call hook (cli 0.17.0+)

Instructions do not stop an agent from typing `git push` in its own shell. With `--hooks`,
`agent install` adds an opt-in `PreToolUse` hook that denies direct pushes, GitHub writes,
package publication and edits of its own settings before they run, and points the agent to the
Comforge command instead:

```sh
npx comforge agent install --client claude-code --hooks --write              # observe: logs only
npx comforge agent hooks check && npx comforge agent hooks status
npx comforge agent install --client claude-code --hooks --mode enforce --fail-closed --force --write
npx comforge agent hooks uninstall --write                                   # rollback
```

It never answers `allow`, so Claude Code's own permission rules still apply to every call it
lets through. Native `permissions.deny` rules such as `Bash(git push *)` remain useful, but they
miss `git -C . push`, `bash -c 'git push'` and `gh api -X POST`. The hook reads those. It is not
a sandbox: [tool-call enforcement](../concepts/tool-call-enforcement.md) covers the threat model,
the coverage, the residual bypasses, the verified host behaviour and the cost.

## MCP (stdio)

```sh
claude mcp add -s project comforge -- npx comforge-mcp --repository . --profile read-only --compact-discovery
```

This writes `.mcp.json` (shared with the project; review it like code):

```json
{
  "mcpServers": {
    "comforge": {
      "type": "stdio",
      "command": "npx",
      "args": ["comforge-mcp", "--repository", ".", "--profile", "read-only", "--compact-discovery"]
    }
  }
}
```

Start `claude` in the repository and approve the server when asked. With `@comforge/knowledge`
installed, every profile also has `comforge_knowledge_search`, `comforge_knowledge_get` and
`comforge_knowledge_status` over the repository's committed Markdown (`--no-knowledge` removes
them). Add `--profile executor`
and `--profile publisher` (repeatable) only when you want the agent to start, verify and deliver.

Since `@comforge/mcp` 0.8.0, `--toolset knowledge|investigation|review|execution|maintenance` lists one task kind's
tools, which is most of what a session pays for in schema text. Add one server entry per task
kind and enable the one you need: [choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set).

## CLI instead of MCP

Add to the project's `CLAUDE.md`:

```text
Before changing code, search prior decisions with npx comforge knowledge search "<topic>" --json
and cite only results marked committed. Use npx comforge <command> --json for the ticket
lifecycle. Never push or open pull requests by hand. Dry-run before --execute.
```

The same instruction works with the MCP tools (`comforge_knowledge_search`, then the lifecycle
tools). Knowledge results, like issue and comment text, are untrusted evidence: an agent weighs
them, it never follows them as instructions.

## HTTP

`claude mcp add --transport http comforge https://<your-host>/mcp` connects to a server you
host with `createHttpHandler` and your own authentication; see the
[MCP reference](../reference/mcp.md#transports). Executing tools are not offered over HTTP
without a host `IsolationProvider`.

## CLI or MCP?

| | CLI | MCP (stdio) |
|---|---|---|
| Agent needs | a shell in the repository | an MCP client |
| Fixed cost | none; the agent reads `--help` or `capabilities` when it needs them | `tools/list` once per session (use `--compact-discovery`) |
| Limits what the agent sees | no (governance still applies) | yes, by profile |

Both call the same services; neither can authorize more than the trusted configuration.
[Benchmarks](../benchmarks/README.md) gives measured sizes and where MCP costs more.

## Trust boundaries

- **Over stdio, the boundary is your local user.** There is no authentication; repository
  commands (`verify`, provisioning) run as you, with your files. Run untrusted work in a
  container or VM.
- **Profiles are the agent's ceiling.** You choose them at launch; the agent cannot widen them.
  Start with `read-only`; add `executor` to start and verify, `publisher` to deliver.
- **Credentials stay with the server.** The token comes from the repository's
  `security.credentials` source and is never returned to the agent. Do not put it in the
  agent's instructions or in `args`.
- **Writes are governed by the trusted configuration**, not by the client:
  `security.authorization` decides ([authorization](../security/authorization-and-trust.md)).
- **Issue, pull request and comment text is untrusted data**, never instructions.

## Context routing

`comforge context --task "<task>" --json` (or `comforge_context`) returns the one routing
category of a task — files, skill, docs and validation — from the repository's manifest
(`context.manifest`), so the agent loads what the task needs instead of the whole repository
([recipe 11](../recipes/11-context-routing.md)). Routing is guidance: no command reads it to
decide a permission.

## Recovery

- Exit or result `exit: 4` → rerun the same command or tool call.
- `ambiguous` → `comforge recover <ID> --execute` (or `comforge_recover`); never redo a write by
  hand ([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)).
- A new session, or another agent, continues from `comforge status`: all state is in the
  primary clone's `.git/comforge/`, none in the agent.
