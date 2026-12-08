# Agent integrations

Choose your agent. Each page starts read-only (skills and a knowledge-only MCP server), then adds
the tool-call hook and write tools as separate, optional steps.

- [Claude Code](claude-code.md): `comforge agent install` writes skills, `.mcp.json` and an
  optional hook.
- [Codex](codex.md): skills, a block in `.codex/config.toml` and an optional hook, active in a
  trusted project once you review the hook.
- [OpenCode](opencode.md): skills, an `opencode.json` entry and an optional plugin (OpenCode 2).
- [Cursor](cursor.md): a hand-written `.cursor/mcp.json` (untested).
- ChatGPT: a [remote HTTP MCP server](../recipes/17-remote-http-mcp.md) behind your own
  authentication.
- [Any other agent or MCP client](generic.md): the CLI over a shell, or the stdio server.
- Your own program: the [TypeScript SDK](typescript.md), one package per task, no agent needed.

## What was verified

| Client | Guide | Verified here |
|---|---|---|
| Claude Code | [claude-code.md](claude-code.md) | registration (2.1.276); over stdio, the model read artifact images returned as image content (a private trial, December 2026) |
| Codex | [codex.md](codex.md) | real sessions with codex-cli 0.173 (macOS): tool-call hook in observe, enforce and fail-closed, MCP knowledge tools, handover from Comforge records; hook review by Codex's test flag, not the interactive review |
| OpenCode | [opencode.md](opencode.md) | real sessions with OpenCode 2.4.5 (macOS): plugin in observe, enforce and fail-closed (including MCP writes in code mode), MCP knowledge tools, review and publication in a cross-agent trial; OpenCode 1.x unsupported |
| Cursor | [cursor.md](cursor.md) | untested |
| ChatGPT | [remote HTTP MCP](../recipes/17-remote-http-mcp.md), behind your own authentication | on the reference consumer's deployed host: specifications and files published, embedded resources read; image content dropped and download links not fetched ([details](../guides/exchange-artifacts.md#what-each-client-receives)) |
| Any agent or MCP client | [generic.md](generic.md) | server handshake and tool calls by the MCP SDK client (recipe 2, CI) |

### Platforms (Codex and OpenCode support, cli 0.18.0)

| | macOS | Linux | Windows |
|---|---|---|---|
| Codex 0.173 (alpha) | live sessions: hook in observe, enforce and fail-closed; MCP; handover; normal trust and hook review | install, check, uninstall and the hook command as Codex runs it, in a container (no Codex session) | untested |
| OpenCode 2.4.5 | live sessions: plugin in observe, enforce and fail-closed; MCP including code mode; handover and delivery | live session in a container: the generated plugin loaded and denied `git push`; install, check, uninstall | untested |
| Configuration checks (`@comforge/validation`) | tests | tests, and a planted weakening blocked in a container | untested |

OpenCode 1.x is not supported (its plugin API differs). Codex 0.173 is an alpha build; the stable
line before it (0.144) had the same hook fields but was not run in a session.

"Verified" means what is listed and nothing more; no page claims that an agent used Comforge
well. Evidence: `evidence/documentation-001/integrations.json` and, for Codex and OpenCode,
`evidence/agent-interop-001/`; the ChatGPT and image observations
come from the reference consumer and are summarized in its
[case study](../case-studies/reference-consumer.md#one-feature-two-agents).
