# MCP host (TypeScript)

Mount the Comforge MCP server in your own web server, from TypeScript, with the Streamable HTTP
handler of `@comforge/mcp`: your authentication, your repository allowlist, least-privileged
profiles, and knowledge search over committed Markdown. The deployment guide (TLS, proxies,
checkout-free repositories): [recipe 17, remote HTTP MCP](../../../docs/recipes/17-remote-http-mcp.md);
the tools and profiles: [MCP reference](../../../docs/reference/mcp.md).

| | |
|---|---|
| Packages | `@comforge/mcp` 0.12.2, `@comforge/cli` 0.18.2 (`defaultRuntime`), `@comforge/knowledge` 0.1.2 (optional: the knowledge tools), all published |
| Runtime | Node.js ≥ 22.18 (type stripping) or Bun ≥ 1.4; Git on `PATH` |
| Side effects | a temporary Git repository with a local bare origin, removed at the end; no port is opened, no network, no credential |

```sh
npm install
npm run typecheck
npm start            # or: bun src/main.ts
```

| File | Role |
|---|---|
| [`src/host.ts`](src/host.ts) | the integration code you reuse: `createHttpHandler` with your `authenticate`, allowlists and knowledge |
| [`src/main.ts`](src/main.ts) | the scenario: an anonymous caller, then a read-only agent that lists tools, searches and is refused another repository |
| [`src/client.ts`](src/client.ts) | a minimal in-process MCP client for this example; a real agent uses its own MCP client against your URL |
| [`src/fixture.ts`](src/fixture.ts) | a synthetic, disposable repository with a committed `comforge.config.json`; not needed in a real deployment |

What the example shows, and what it does not:
- The handler answers `401` without a principal; your `authenticate` decides who is who.
- A `read-only` principal discovers read tools only. Over HTTP, tools that run repository commands
  are never listed unless you supply an `IsolationProvider` (not shown).
- Knowledge results are lexical (no embedder over MCP) and marked untrusted evidence.
- `tsconfig.json` includes the `DOM` library: the published type declarations of the MCP SDK
  that `@comforge/mcp` builds on reference `HeadersInit`, which `@types/node` alone does not declare.

Expected output: [`expected-output.txt`](expected-output.txt). CI runs this example against the
published packages and compares its output byte for byte (`bun run examples`).
