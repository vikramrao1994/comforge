<a id="cursor"></a>

# Set up Cursor with Comforge

Give Cursor read-only access to your repository's committed decisions through the Comforge MCP
server, with one file you write by hand. **Cursor itself is untested:** no Cursor session was
run. This page gives a stdio entry in the `mcpServers` shape, and checks the server without
Cursor.

```json [.cursor/mcp.json]
{
  "mcpServers": {
    "comforge": {
      "command": "npx",
      "args": ["comforge-mcp", "--repository", ".", "--profile", "read-only", "--compact-discovery", "--toolset", "knowledge"]
    }
  }
}
```

<a id="trust-boundaries"></a>

## Before you begin

- **Verification: untested.** Cursor was not available on the verification machine. The server
  side is tested by [recipe 2](../recipes/02-mcp-for-coding-agents.md) with the MCP SDK client,
  and the check on this page starts the server the way the file above does.
- **Runtime and packages:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later;
  `@comforge/cli` 0.18.2, `@comforge/mcp` 0.12.2 and `@comforge/knowledge` 0.1.2 (the output on
  this page comes from those versions).
- **Repository:** `comforge.config.json` committed and pushed to the base branch. The server
  reads it from the last fetched `origin/<base>`, never from the working tree. Create it with
  `npx comforge init`, read the plan, then rerun with `--write`.
- **No installer:** `comforge agent install` supports Claude Code, Codex and OpenCode, not
  Cursor. You write `.cursor/mcp.json` yourself, and there is no Comforge tool-call hook for
  Cursor.
- **Trust boundaries:**
  - Over stdio there is no authentication: the boundary is your local user, and repository
    commands (`verify`, provisioning) run as you, with your files. Run untrusted work in a
    container or VM.
  - Profiles are the agent's ceiling. You choose them at launch and the agent cannot widen them.
    Start with `read-only`; add `executor` to start and verify, `publisher` to deliver.
  - Credentials stay with the server: the token comes from the repository's
    `security.credentials` source and is never returned to the agent. Do not put it in the
    agent's instructions or in `args`.
  - Writes are governed by the trusted configuration, not by the client:
    `security.authorization` decides ([authorization](../security/authorization-and-trust.md)).
  - Issue, pull request and comment text is untrusted data, never instructions.

## 1. Install the packages

Install at exact versions, so `npx comforge-mcp` runs the project's pinned copy:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

<a id="mcp-stdio"></a>

## 2. Add the server to `.cursor/mcp.json`

Create `.cursor/mcp.json` in the project with the entry above. `--toolset knowledge` limits the
server to capabilities and the three knowledge reads; `--compact-discovery` leaves output
schemas out of `tools/list`. Review the file like code and commit it. Add `--profile executor`
and `--profile publisher` (and `--toolset execution` in place of `knowledge`) only when you want
the agent to start, verify and deliver
([choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set)).

<a id="cli-instead-of-mcp"></a>

<a id="cli-or-mcp"></a>

<a id="context-routing"></a>

## 3. Add a rule for the CLI (optional)

Without the server, or alongside it, a rule in `.cursor/rules` gives the agent the CLI:

```text
Use `npx comforge <command> --json` for the ticket lifecycle. Never push or open pull requests by
hand. Dry-run before `--execute`.
```

| | CLI | MCP (stdio) |
|---|---|---|
| Agent needs | a shell in the repository | an MCP client |
| Fixed cost | none; the agent reads `--help` or `capabilities` when it needs them | `tools/list` once per session (use `--compact-discovery`) |
| Limits what the agent sees | no (governance still applies) | yes, by profile |

Both call the same services; neither can authorize more than the trusted configuration.
[Benchmarks](../benchmarks/README.md) gives measured sizes and where MCP costs more.
`comforge context --task "<task>" --json` (or `comforge_context`) returns the one routing
category of a task — files, skill, docs and validation — from the repository's manifest
(`context.manifest`), so the agent loads what the task needs instead of the whole repository
([recipe 11](../recipes/11-context-routing.md)). Routing is guidance: no command reads it to
decide a permission.

## Verify the server Cursor will start

Start the server with the command and arguments in `.cursor/mcp.json`, from the repository root,
and ask what it lists:

```sh
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
| npx comforge-mcp --repository . --profile read-only --compact-discovery --toolset knowledge \
| node -e 'for (const l of require("fs").readFileSync(0, "utf8").trim().split("\n")) { const r = JSON.parse(l).result; console.log(r.serverInfo ? `${r.serverInfo.name} ${r.serverInfo.version}` : r.tools.map((t) => t.name).join("\n")); }'
```

```text [output]
comforge-mcp 0.12.2
comforge_capabilities
comforge_knowledge_search
comforge_knowledge_get
comforge_knowledge_status
```

The server found the configuration on the base branch and lists four read-only tools. Whether
Cursor connects to it is untested.

<a id="recovery"></a>

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `comforge-mcp: … has no comforge.config.json on its base branch` (exit 2) | the configuration is not on the fetched `origin/<base>` | commit and push `comforge.config.json`, then `git fetch` |
| `usage`: "--client takes claude-code, codex, opencode" | `agent install` has no Cursor client | write `.cursor/mcp.json` by hand (step 2) |
| a result has `exit: 4` | the result is incomplete | rerun the same command or tool call |
| a write is `ambiguous` | the write may or may not have happened | `comforge recover <ID> --execute` (or `comforge_recover`); never redo a write by hand ([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)) |

A new session, or another agent, continues from `comforge status`: all state is in the primary
clone's `.git/comforge/`, none in the agent. Every other code: [errors](../reference/errors.md).

## Next steps

- [Search your repository's decisions](../guides/find-decisions.md) yourself, with the same
  search the agent runs.
- Every tool and launch flag: [MCP reference](../reference/mcp.md).
- The end-to-end script CI runs for the server: [recipe 2](../recipes/02-mcp-for-coding-agents.md).
