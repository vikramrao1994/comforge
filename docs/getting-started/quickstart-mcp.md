<a id="mcp-quickstart"></a>

# Run the MCP server with the tools your agent needs

Give an agent client Comforge's tools over MCP, limited to the profiles and the one task kind a
session needs. At the end your client starts the installed `comforge-mcp` from `.mcp.json`, and
you have checked which tools it lists.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline           # preview
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline --write   # skills and .mcp.json
```

## Before you begin

- **Packages:** `@comforge/mcp` 0.15.0 (published) with `@comforge/cli` 0.21.0, and
  `@comforge/knowledge` 0.1.2 for the knowledge tools. The output on this page comes from those
  versions, on Node.js 26.3.
- **Tools:** the server exposes 19 lifecycle and evidence tools in four profiles, plus 3
  knowledge tools in every profile when `@comforge/knowledge` is installed. A principal sees only
  the tools its profiles permit.
- **Repository:** a `comforge.config.json` ([quickstart](quickstart-cli.md), step 5). The server
  reads it only from the base branch, so you commit and push it in step 2.
- **Credentials:** the knowledge tools need none. GitHub reads (issues, pull requests, reviews)
  use the credential the configuration names; when none resolves at launch, or with `--offline`,
  they are not listed. The server never returns the credential to the agent.
- **Writes:** step 4 writes `.mcp.json` (and the four skills, if they are missing). With the
  `read-only` profile the server writes nothing; it never merges, approves, deploys, or runs a
  lifecycle write without the repository's authorization mode allowing it.
- **Launch the installed executable.** Do not launch it with `npx -y` or a version range in a
  trusted workflow: that runs whatever the registry serves at launch, outside your lockfile and
  `comforge consumer verify`.

## 1. Install the packages

Install at exact versions, in the repository the server will serve:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/mcp @comforge/knowledge
```

## 2. Put the configuration on the base branch

The server trusts the configuration only on the base branch: it reads `comforge.config.json` from
the last fetched `origin/<base>`, never from your working tree, and exits until it is there. The
push uses your normal Git credentials:

```sh
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
```

<a id="choose-a-tool-set"></a>

## 3. Choose profiles and a tool set

Start with `read-only`. Add `executor` (start, revise, verify) and `publisher` (deliver,
recover, cleanup, publish a specification) only for a principal that should write. `reviewer`
publishes advisory reviews.

A session pays for every listed tool's schema on every model call. `--toolset` lists one task
kind's tools, chosen before the session starts. It only narrows what the profiles permit; a tool
outside the set is not registered, and `comforge_capabilities` names what was left out. Without
the flag everything the profiles permit is listed.

| Task | Flags after `--repository DIR` | Tools |
|---|---|---|
| Look up committed knowledge | `--toolset knowledge --compact-discovery` | capabilities and the three knowledge reads |
| Investigate | `--toolset investigation --compact-discovery` | every read: issues, pull requests, reviews, artifacts, initiative state, knowledge |
| Review a pull request | `--profile reviewer --toolset review --compact-discovery` | the review reads and `comforge_publish_review` |
| Implement and deliver | `--profile executor --profile publisher --toolset execution --compact-discovery` | context, issue, start, revise, verify, deliver, recover |
| Clean up after a merge | `--profile executor --profile publisher --toolset maintenance --compact-discovery` | context, status, evidence, pull requests, recover, cleanup |

In a client that lets you register several MCP servers, add one entry per task kind
(`comforge-knowledge`, `comforge-delivery` and so on) and enable the one the session needs. A
server started with a set also tells the client, at initialization, which repositories it serves
and how to use that set, so the session needs no `comforge_capabilities` call first. Nothing
selects a set automatically and nothing changes during a session: to reach a tool outside the
set, start a server with another set or none.

## 4. Register the server with your client

`comforge agent install` writes the client entry for you. Without `--write` it prints the plan:

```sh
npx comforge agent install --client claude-code --mcp --toolset knowledge --offline
```

```text [output]
comforge agent
  schema: comforge-agent-install/v1
  client: claude-code
  written: false
  …
  mcp: {"path":".mcp.json","action":"create","server":{"type":"stdio","command":"node_modules/.bin/comforge-mcp",
    "args":["--repository",".","--profile","read-only","--compact-discovery","--toolset","knowledge","--offline"]},
    "executable":{"command":"node_modules/.bin/comforge-mcp","version":"0.12.2","verifiedBy":"installed-version"}}
  …
  next: ["rerun with --write to create the files"]
```

Rerun it with `--write`. It writes this entry to `.mcp.json`, pointing at the installed
executable:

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
        "knowledge",
        "--offline"
      ]
    }
  }
}
```

Without `--toolset` and `--offline`, the entry's arguments are
`--repository . --profile read-only --compact-discovery`. Review the file like code and commit
it. `--client codex` writes `.codex/config.toml` and `--client opencode` writes `opencode.json`;
Cursor and other clients take the same command and arguments ([integrations](../integrations/README.md)).

## Verify the tools the server lists

Start the server the way the client will, send it an MCP `initialize` and `tools/list`, and
print the tool names:

```sh
node_modules/.bin/comforge-mcp --repository . --profile read-only --compact-discovery --toolset knowledge --offline <<'JSON' | grep -o '"name":"comforge_[a-z_]*"'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
JSON
```

```text [output]
"name":"comforge_capabilities"
"name":"comforge_knowledge_search"
"name":"comforge_knowledge_get"
"name":"comforge_knowledge_status"
```

Four tools means the server found the configuration on the base branch and the knowledge
package, and listed only the knowledge set. Without `--toolset`, `read-only` with `--offline`
lists seven: the same four plus `comforge_context`, `comforge_status` and `comforge_evidence`.
In your client, call `comforge_capabilities` to see the same list and what was left out.

## Read efficiently

**Which read, when.**
- `comforge_context` with `initiative`: resuming, or before `verify` and `deliver`. One read
  returns the stage, the checkout head, every blocker, the commit trailer and completion values
  the repository requires, and the next step.
- `comforge_status`: the list of initiatives, or one initiative's stored summary when you need
  nothing about its checkout. It is smaller than the brief.
- `comforge_evidence`: one section of an initiative's history, page by page, only when the
  history itself is the question.

**`known`.** The brief and `comforge_knowledge_get` return a `digest`. Pass it back as `known`
only while you still hold that answer's text: the reply is then a short marker when nothing
changed. A digest is not the content. After a new session, a compacted context or a lost
reference, read without `known` to get the full answer again. The server computes and
authorizes the answer on every call; nothing is cached.

Measured sizes and their limits: [efficiency-001](../benchmarks/efficiency-001.md).

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| the server exits 2: "… has no comforge.config.json on its base branch" | the configuration is not on the last fetched `origin/<base>` | commit and push it (step 2), then `git fetch` |
| GitHub reads (`comforge_issue`, `comforge_pr`, …) are not listed | `--offline`, or no configured credential resolved at launch | set the credential the configuration names where the server runs, and drop `--offline` |
| a tool you need is not listed | outside the `--toolset`, or not permitted by the profiles | start a server with another set, or none; add the profile only for a principal that should have it |
| no knowledge tools | `@comforge/knowledge` is not installed, or `--no-knowledge` | install it at an exact version |
| `profile-denied` | the tool needs a profile the server was not launched with | relaunch with that `--profile` |
| `unknown-repository` | the `repository` id is not one the server serves | use the configured `repository.name`, lowercased |
| `authorization-required` | a write tool ran without `security.authorization` in the trusted configuration | an owner decision ([authorization](../security/authorization-and-trust.md)) |

Without the server, everything it offers is also a `comforge` command, and an agent's own
search, reads and Git remain the fallback. Every other code: [errors](../reference/errors.md#mcp-error-codes).

## Next steps

- Per client, with hooks and write profiles: [integrations](../integrations/README.md).
- Every tool, flag and profile: [MCP reference](../reference/mcp.md).
- Serve principals over HTTP from your own host with `createHttpHandler`, which authenticates
  them itself: [MCP reference](../reference/mcp.md#deploying-the-http-handler) and
  [host services](../concepts/host-services.md); tested end to end with two principals and a
  checkout-free repository in [recipe 17](../recipes/17-remote-http-mcp.md).
- The end-to-end script CI runs for this task, with what an agent sees per profile:
  [recipe 2](../recipes/02-mcp-for-coding-agents.md).
