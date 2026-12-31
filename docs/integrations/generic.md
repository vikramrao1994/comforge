<a id="any-agent-or-mcp-client"></a>

# Connect any agent or MCP client to Comforge

Give an agent that has a shell the `comforge` CLI, or give any MCP client that launches stdio
servers the read-only `comforge-mcp` server. Use this page when your agent has no page of its
own in [integrations](README.md).

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge capabilities --json   # what the CLI does, its exit and error codes, what it never does
```

<a id="cli-or-mcp"></a>

<a id="trust-boundaries"></a>

## Before you begin

- **Verification:** the server is exercised by an MCP SDK client in
  [recipe 2](../recipes/02-mcp-for-coding-agents.md) (CI). A specific client is untested unless
  its own page says otherwise.
- **Runtime and packages:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later;
  `@comforge/cli` 0.18.2, `@comforge/mcp` 0.12.2 and `@comforge/knowledge` 0.1.2 (the output on
  this page comes from those versions).
- **Repository:** `comforge.config.json` committed and pushed to the base branch. The server
  reads it from the last fetched `origin/<base>`, never from the working tree. Create it with
  `npx comforge init`, read the plan, then rerun with `--write`.
- **Writes:** none on this page. Your client's own configuration file is yours to write.
- **CLI or MCP:**

  | | CLI | MCP (stdio) |
  |---|---|---|
  | Agent needs | a shell in the repository | an MCP client |
  | Fixed cost | none; the agent reads `--help` or `capabilities` when it needs them | `tools/list` once per session (use `--compact-discovery`) |
  | Limits what the agent sees | no (governance still applies) | yes, by profile |

  Both call the same services; neither can authorize more than the trusted configuration.
  [Benchmarks](../benchmarks/README.md) gives measured sizes and where MCP costs more.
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

Install at exact versions, so the agent runs the project's pinned copies:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

<a id="over-a-shell-the-cli"></a>

## 2. Give a shell agent the CLI

Tell the agent to read the CLI's contract once, then the state:

```sh
npx comforge capabilities --json
npx comforge status --json --summary
```

```text [output]
{
  "authorization": "security.authorization: none refuses every GitHub write; owner-grant needs an owner-signed grant per write; operator is an explicit owner choice",
  "commands": [
    {
      "dryRunByDefault": true,
      "name": "init",
…
{
  "initiatives": {
    "count": 0
  },
  "summary": true
}
```

`capabilities` lists every command, the exit codes, the error codes and what Comforge never does
(merge, deploy, approve, force-push and more). Every command prints deterministic JSON with
`--json`. Have the agent branch on `error` codes ([errors](../reference/errors.md)) and dry-run
before `--execute`.

<a id="over-mcp-comforge-mcp"></a>

## 3. Or launch the MCP server from your client

Any client that launches a stdio server takes this command, run from the repository root:

```text
command: npx
args:    comforge-mcp --repository <dir> --profile read-only [--profile executor] [--profile publisher] [--compact-discovery] [--summary-text]
```

Start with `--profile read-only --compact-discovery --toolset knowledge`: capabilities and the
three knowledge reads. Add `--profile executor` and `--profile publisher` only when the agent
should start, verify and deliver ([choose a tool set](../getting-started/quickstart-mcp.md#choose-a-tool-set)).

`--summary-text` makes each result's text one summary line and leaves `structuredContent`
unchanged: use it only with a client that passes `structuredContent` to the model, or the model
sees just the summary. For a remote client, host `createHttpHandler` behind your own
authentication ([MCP reference](../reference/mcp.md)).

<a id="context-routing"></a>

## 4. Route each task before starting it

`comforge orient --task "<task>"` (cli 0.32.0+; over MCP `comforge_context` with `task` and `orient`,
mcp 0.26.0+) returns one bounded orientation: the kind of task, pointers to decisions and files, what may
be written, what is missing and a handoff block. Without a checkout, local facts are listed as missing.
`comforge context --task "<task>"` (or `comforge_context`) returns the one routing category of a
task, so the agent loads what the task needs instead of the whole repository:

```sh
npx comforge context --task "why was the five minute cache decided" --agent
```

```text [output]
{"alternatives":[],"ambiguous":[],"fallback":[],"intent":{"ambiguous":[],"class":"history","components":[],"confidence":"high","fallback":"Use the agent's own search, read and git tools; Comforge is optional for this task.", … "recommendation":{ … "id":"history","ifUnavailable":[],"label":"Decisions and history", … "start":["comforge knowledge search \"<topic>\" (MCP: comforge_knowledge_search)","comforge knowledge get --path P --section H (MCP: comforge_knowledge_get, mode sections)"]}, …}
```

Routing is deterministic phrase matching. With a manifest (`context.manifest`) it also names the
files, skill, docs and validation of the task
([recipe 11](../recipes/11-context-routing.md)). It is guidance: no command reads it to decide a
permission.

## Verify the server answers

Start the server and ask what it lists, without a client or a model. From the repository root:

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

The server found the configuration on the base branch and lists four read-only tools. Without
`--toolset`, a read-only server with no GitHub credential lists seven: these four plus
`comforge_context`, `comforge_status` and `comforge_evidence`. `comforge_capabilities` names the
GitHub reads it left out and why.

<a id="recovery"></a>

## Set up from any client

A client with a shell uses the same three commands as every other: `onboarding inspect`, `onboarding plan` and, after
your yes, the `apply` command that the plan prints ([one reviewed plan](../getting-started/onboarding.md#one-reviewed-plan),
cli 0.32.0+). Name `--agents none` for a client that Comforge writes no files for.

A client with only the MCP server can read an orientation (`comforge_context` with `task` and `orient`) and cannot
set anything up: no MCP tool writes a setup. A remote server has no checkout either, and answers with the commands to
run where one is. No client but Claude Code, Codex and OpenCode was tested with the setup plan.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `comforge-mcp: … has no comforge.config.json on its base branch` (exit 2) | the configuration is not on the fetched `origin/<base>` | commit and push `comforge.config.json`, then `git fetch` |
| no issue or pull request tools listed | no GitHub credential resolves for the repository | provide the credential the configuration names, where the server runs |
| the model sees only one-line results | `--summary-text` with a client that drops `structuredContent` | remove `--summary-text` |
| a result has `exit: 4` | the result is incomplete | rerun the same command or tool call |
| a write is `ambiguous` | the write may or may not have happened | `comforge recover <ID> --execute` (or `comforge_recover`); never redo a write by hand ([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)) |

A new session, or another agent, continues from `comforge status`: all state is in the primary
clone's `.git/comforge/`, none in the agent. Every other code: [errors](../reference/errors.md).

<a id="embedded"></a>

## Next steps

- A program that is its own agent host calls `createLifecycleServices` and
  `createEngineeringHost` in process ([recipe 7](../recipes/07-embedded-host-services.md)).
- Every tool and launch flag: [MCP reference](../reference/mcp.md).
- The end-to-end script CI runs for the server: [recipe 2](../recipes/02-mcp-for-coding-agents.md).
