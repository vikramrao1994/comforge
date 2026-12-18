# 0013 — Both MCP protocol eras from one server, and stateless Streamable HTTP

Status: accepted.

Extends [0001](0001-deterministic-governance.md): neither the protocol era nor anything a client
sends grants anything. Leaves [0009](0009-remote-knowledge-on-workers.md) in force. Adopted by
this repository's harness and by the hosted knowledge Worker at `@comforge/mcp` 0.16.0, the
release they adopted ([self-adoption-002](../reports/self-adoption-002.md)); the harness has since
moved to 0.20.0 under the same decision. Both followed the adoption
contract in the [report](../reports/mcp-modernization-001.md#consumers).

## Context

MCP protocol revision 2026-07-28 removes the `initialize` handshake and the session. Every request
instead carries a `_meta` envelope, and `server/discover` is optional. The TypeScript SDK v2
(`@modelcontextprotocol/server`, stable since 2.0.0 on 2026-07-27) serves that revision and the
2025 revisions from one factory. `@comforge/mcp` 0.15.0 was built on SDK 1.32.2. On stdio it spoke
only the 2025 revisions. Its HTTP handler kept per-principal sessions: created by `initialize`,
bound to the principal, idle-expired and held in one process. A multi-instance deployment
therefore needed sticky routing.

Most clients in use still speak the 2025 revisions. Issue #149 asked for the 2026-07-28 revision
without breaking them, and without weakening the per-principal authorization, the per-call
checks or the evidence semantics.

## Options considered

- *Stay on SDK 1.x.* It cannot serve 2026-07-28; clients would keep falling back. Refused.
- *SDK v2 for the modern era, and a sessionful 2025 leg kept behind `isLegacyRequest`.* This
  preserves the session table and its affinity requirement and doubles the HTTP code. The
  per-request legacy leg is spec-conformant for the 2025 revisions (a session id is optional, and
  `GET`/`DELETE` may answer 405). It passed every client tested here, including the unchanged v1
  consumer example. Refused.
- *Chosen: SDK v2, stateless for both eras.* One factory builds a server for the principal each
  request authenticated as.

## Decision

1. `@comforge/mcp` depends on `@modelcontextprotocol/server` (exact pin). stdio uses the SDK's
   `serveStdio(factory)`; the connection's opening decides its era once.
2. `createHttpHandler` keeps its checks in front (Host, Origin, method, size, authentication, rate,
   concurrency). It then serves both eras through one SDK `createMcpHandler`, wrapped by
   `createPrincipalServing`, the package's single per-request path, which hosts with their own
   front end use too. SDK 2.5.0 leaves a once-only teardown listener on each request's signal and
   never removes it, and a runtime may keep that signal alive (Node 26.13 shares one between
   requests; an in-process client passes one long-lived signal). So each exchange gets its own
   signal, which follows the caller's and is aborted once the answer is complete. That runs and
   removes the listener on any runtime. (Revised by the first revision of issue #149: routing
   2025-era requests around the built-in leg had only moved the listener.)
3. The principal reaches the factory only through an `AuthInfo` object that the handler created
   and holds in a `WeakMap`. Nothing a client sends can produce one. A request that did not pass
   authentication builds no server.
4. Every answer is `Cache-Control: private, no-store` with `Vary: Authorization`. A 2026-07-28
   `tools/list` and `server/discover` may carry a private cache lifetime the host chooses
   (`discoveryCacheTtlMs`, default 0), never a public scope. A cached listing is never authority,
   because every call is checked again.
5. No change-notification streams (`maxSubscriptions: 0`). A server's tools never change during
   its one request.
6. Tasks (`io.modelcontextprotocol/tasks`) runs `comforge_verify` and `comforge_tdd` red/green on
   a host worker, bound to principal, repository, initiative, input digest and checkout head, and
   never retried. MCP Apps (`io.modelcontextprotocol/ui`) puts a read-only View on `comforge_pr`.
   Both are opt-in, 2026-era, and grant nothing: every call they cause is checked as an ordinary
   call ([MCP reference](../reference/mcp.md#tasks)). (Revised: the first version of this decision
   deferred both.)
7. `registerComforgeTools` registers through the public `registerTool` only, all or nothing,
   removing what it registered when a later registration fails; it no longer reads the SDK's
   private tool registry.

## Consequences

- No session table: any instance can answer any request of either era without affinity. Rate and
  concurrency limits stay per process, and writes from several processes still need the shared
  durable operation store.
- A changed or revoked principal takes effect on its next request. Before, a changed role ended
  the session; now there is no session to end.
- A 2025-era `notifications/cancelled` over HTTP reaches a fresh server and is ignored, which the
  2025 revisions allow. On stdio, and for 2026-07-28 clients (closing the stream), cancellation
  reaches the call.
- A call to a tool the server does not list is a JSON-RPC `-32602` error, not an `isError`
  result. This is SDK v2 behavior and the spec's recommendation; nothing is executed in either
  case.
- `serveStdio` resolves to `{ close() }`. `createComforgeMcpServer` returns the v2 `McpServer`.
  `registerComforgeTools` accepts a v1 `McpServer` too, so composing hosts can migrate later.
  These breaking changes need a minor version below 1.0.0; the migration steps are in the
  [MCP reference](../reference/mcp.md#upgrading-to-sdk-v2).
