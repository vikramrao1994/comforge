# MCP quickstart

Status: published (`@comforge/mcp` 0.12.2). The server exposes 19 lifecycle and evidence tools in four
profiles, plus 3 knowledge tools in every profile when `@comforge/knowledge` is installed; a
principal sees only the tools its profiles permit.

Install it in the repository at an exact version (`npm install --save-dev --save-exact
@comforge/cli @comforge/mcp`), push `comforge.config.json` to the base branch, and point the
client at the **installed** executable. `comforge agent install --client claude-code --mcp
--write` writes this entry for Claude Code:

```json
{
  "mcpServers": {
    "comforge": {
      "type": "stdio",
      "command": "node_modules/.bin/comforge-mcp",
      "args": ["--repository", ".", "--profile", "read-only", "--compact-discovery"]
    }
  }
}
```

Do not launch it with `npx -y` or a version range in a trusted workflow: that runs whatever the
registry serves at launch, outside your lockfile and `comforge consumer verify`. Without the
server, everything it offers is also a `comforge` command, and an agent's own search, reads and
Git remain the fallback.

Start with `read-only`; add `executor` (start, revise, verify) and `publisher` (deliver, recover,
cleanup, publish a specification) only for a principal that should write. `reviewer` publishes
advisory reviews. Discover what is available with the `comforge_capabilities` tool.

## Choose a tool set

A session pays for every listed tool's schema on every model call. `--toolset` lists one task
kind's tools, chosen before the session starts. It only narrows what the profiles permit; a tool
outside the set is not registered, and `comforge_capabilities` names what was left out. Without
the flag everything the profiles permit is listed, as before.

| Task | Flags after `--repository DIR` | Tools |
|---|---|---|
| Look up committed knowledge | `--toolset knowledge --compact-discovery` | capabilities and the three knowledge reads |
| Investigate | `--toolset investigation --compact-discovery` | every read: issues, pull requests, reviews, artifacts, initiative state, knowledge |
| Review a pull request | `--profile reviewer --toolset review --compact-discovery` | the review reads and `comforge_publish_review` |
| Implement and deliver | `--profile executor --profile publisher --toolset execution --compact-discovery` | context, issue, start, revise, verify, deliver, recover |
| Clean up after a merge | `--profile executor --profile publisher --toolset maintenance --compact-discovery` | context, status, evidence, pull requests, recover, cleanup |

One server entry per task kind works in a client that lets you register several MCP servers: name them `comforge-knowledge`,
`comforge-delivery` and so on, and enable the one the session needs. A server started with a set
also tells the client, at initialization, which repositories it serves and how to use that set,
so the session needs no `comforge_capabilities` call first. Nothing selects a set automatically
and nothing changes during a session: to reach a tool outside the set, start a server with
another set or none.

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

The HTTP handler (`createHttpHandler`) is for a host that authenticates principals itself. Tested end to end, with two principals and a checkout-free repository: [recipe 17](../recipes/17-remote-http-mcp.md). See also
[host services](../concepts/host-services.md) and the [MCP reference](../reference/mcp.md#deploying-the-http-handler).
The server never merges, approves, deploys, or runs a lifecycle write without the repository's
authorization mode allowing it.

Tested in CI, with what an agent sees per profile: [recipe 2](../recipes/02-mcp-for-coding-agents.md).
Per client: [integrations](../integrations/README.md). Every tool and flag: [MCP reference](../reference/mcp.md).
