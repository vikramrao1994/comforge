# Agent integrations

| Client | Guide | Verified here |
|---|---|---|
| Claude Code | [claude-code.md](claude-code.md) | registration (2.1.276); over stdio, the model read artifact images returned as image content (a private trial, December 2026) |
| Codex | [codex.md](codex.md) | registration (codex-cli 0.144.6); session untested |
| Cursor | [cursor.md](cursor.md) | untested |
| ChatGPT | [remote HTTP MCP](../recipes/17-remote-http-mcp.md), behind your own authentication | on the reference consumer's deployed host: specifications and files published, embedded resources read; image content dropped and download links not fetched ([details](../guides/exchange-artifacts.md#what-each-client-receives)) |
| Any agent or MCP client | [generic.md](generic.md) | server handshake and tool calls by the MCP SDK client (recipe 2, CI) |

"Verified" means what is listed and nothing more; no page claims that an agent used Comforge
well. Evidence: `evidence/documentation-001/integrations.json`; the ChatGPT and image observations
come from the reference consumer and are summarized in its
[case study](../case-studies/reference-consumer.md#one-feature-two-agents).
