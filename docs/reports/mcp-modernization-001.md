# MCP modernization 001: protocol 2026-07-28 on the TypeScript SDK v2 (issue #149)

`@comforge/mcp` moves from `@modelcontextprotocol/sdk` 1.32.2 to `@modelcontextprotocol/server`
2.5.0. One server now speaks MCP 2026-07-28 and the 2025 revisions, over stdio and over Streamable
HTTP. HTTP becomes stateless for both eras: every request is authenticated and authorized again,
and any instance can answer it. Tools, profiles, toolsets, result envelopes, refusal codes and
the governance checks are unchanged. Specification: issue #149, executed at the owner's request. Base: `ca6a918`. Tested
head: the head this report is committed in.

**State: implemented, not released.** The release intent is
`release-intents/2026-12-13-mcp-sdk-v2-protocol-2026.json` (a breaking change below 1.0.0, so a
minor version). The pull request carries no version step. Publication, the adoption of the
hosted knowledge Worker and the change in the private reference consumer are owner actions that follow it.
Decision: [0013](../decisions/0013-mcp-protocol-eras-and-stateless-http.md). Upgrade guide:
[MCP reference](../reference/mcp.md#upgrading-to-sdk-v2). Raw results:
`evidence/mcp-modernization-001/`.

## Audit

Pinned on 2026-12-13 from the npm registry and the SDK repository:

| Item | Pinned |
|---|---|
| Specification | MCP 2026-07-28 (modelcontextprotocol.io/specification/2026-07-28) |
| Server SDK | `@modelcontextprotocol/server` 2.5.0 (2026-12-08), tag `v2.5.0`, commit `afbf9de8303246c7af7a60fa5baa5c85fe6e20db`, Apache-2.0 |
| Its dependencies | `@modelcontextprotocol/core` 2.5.0, `@opentelemetry/api` ~1.9.0 (Apache-2.0), `zod` ^4.2.0 |
| Client SDK (tests and trials) | `@modelcontextprotocol/client` 2.5.0 |
| Earlier line, kept for 2025-era tests | `@modelcontextprotocol/sdk` 1.32.2 (MIT) |
| Stable v2 line | 2.0.0 on 2026-07-27, then 2.1.0 to 2.5.0; no prerelease was used |

The SDK's docs at that tag (`docs/migration/`, `docs/protocol-versions.md`,
`docs/serving/{http,legacy-clients,sessions-state-scaling,web-standard}.md`) were read, along with
its type declarations. The codemod and the published migration skill were not run. The migration
touches four source files and was written by hand.

What the baseline was, read at `ca6a918`:

| Surface | 0.15.0 |
|---|---|
| SDK imports | `server.ts` (`McpServer`), `stdio.ts` (`StdioServerTransport`), `http.ts` (`WebStandardStreamableHTTPServerTransport`), nothing else |
| Protocol | the 2025 revisions only. Codex 0.175.0 probes `server/discover`, gets `-32601` and falls back to `initialize` 2025-06-18 (`client-trials.json`) |
| HTTP state | per-principal sessions in one process: `initialize` creates one, idle sessions expire after 15 minutes, at most 32; a second instance needs affinity |
| Tools | 26 contracts. The listing per principal is decided by profile, transport, isolation, toolset, knowledge source and tracker availability |
| Consumers in this repository | `examples/mcp-consumer` and `examples/typescript/mcp-host` (both on published 0.15.0); the hosted knowledge Worker (`@comforge/mcp` 0.12.2, its own lockfile); the harness (0.15.0) |

### Findings

| # | Severity | Finding | Outcome |
|---|---|---|---|
| F-1 | high | SDK 1.x cannot serve 2026-07-28; clients fall back | fixed: SDK v2, both eras |
| F-2 | high | SDK 2.5.0 `createMcpHandler`'s built-in 2025-era leg registers each exchange's teardown on one handler-wide `AbortSignal` and never removes it. Under Node every served instance stays reachable: about 62 KB a request bare, about 233 KB with comforge's tools. Bun does not show it | fixed here: 2025-era requests are routed with `isLegacyRequest` to `legacyStatelessFallback`. Upstream, not reported (an external write) |
| F-3 | medium | A `Request` built on a long-lived caller signal (an in-process client transport passes one for every request) kept each exchange reachable through the SDK's abort listener | fixed: each request gets its own signal, which follows the caller's and is detached when the request ends |
| F-4 | medium | `tools.listChanged: true` was advertised although no server ever sends it. Over HTTP, Claude Code 2.1.276 then opened `subscriptions/listen`, was refused and retried | fixed: `listChanged: false` from `createComforgeMcpServer` |
| F-5 | medium | A 2025-era `notifications/cancelled` over stateless HTTP reaches a fresh server and is ignored (the 2025 revisions allow a receiver to ignore it) | accepted and pinned by a test. stdio and 2026-07-28 cancellation reach the call |
| F-6 | low, earlier | GitHub requests are bounded by `AbortSignal.timeout` (`packages/github/src/transport.ts`, `request.ts`), not by the call's signal; cancellation is checked between the CLI's stages | deferred: outside this package |
| F-7 | low | A call to an unlisted tool is a JSON-RPC `-32602` error, not an `isError` result (SDK v2, the spec's recommendation) | accepted; documented in the upgrade guide |
| F-8 | low, earlier | `HttpOptions` has no `toolset` or `trackerReads`, so the knowledge Worker composes `createComforgeMcpServer` itself | unchanged; the adoption contract below uses that composition |
| F-9 | low | The SDK clients compile output-schema validators on every `tools/list` (about 12 AJV `SchemaEnv` per listing); a client in the same process grows by about 75 MB per 1,000 list+call pairs, for 0.15.0 and the candidate alike | client-side, not ours; recorded so it is not mistaken for a server leak |
| F-10 | info | A v2 stdio client that pins or probes 2026-07-28 spawns a short-lived sibling for the probe: about 430 ms to the first listing instead of about 220 ms | client-side; the server's start is unchanged |
| F-11 | medium | Wire details beyond the first intent: removed session status codes, revocation on the next request, cache headers, `listChanged` false, JSON Schema 2020-12 instead of draft-07, no `execution.taskSupport`, invalid-argument text without its `MCP error -32602:` prefix (golden diff of `tools/list` and an invalid call, 0.15.0 against the candidate) | documented in a second release intent and the upgrade guide |
| F-12 | low | An authenticator that read the request body made the handler throw a `TypeError` | fixed: a 400 refusal before any server is built |
| F-13 | low, earlier | The per-principal rate and concurrency maps keep one small entry per principal id ever seen | unchanged; bounded by the host's identities |

## Decisions

The [decision record](../decisions/0013-mcp-protocol-eras-and-stateless-http.md) has the options.
In short:

- **stdio:** the SDK's `serveStdio(factory)`; the opening decides the era. `serveStdio` now
  resolves to `{ close() }`.
- **HTTP:** our checks first, then `createMcpHandler` for 2026-07-28 (`legacy: "reject"`), and
  `legacyStatelessFallback` for 2025-era requests (F-2). The principal reaches the factory only
  through an `AuthInfo` object that the handler made (a `WeakMap` key). Each answer is read whole
  before the concurrency slot is released, because a 2025-era answer is an SSE stream that
  resolves before the tool finishes.
- **Stateless 2025 leg instead of a kept session table:** the 2025 revisions allow it, and every
  client tried here (below) worked without a session. It removes the hijack, revocation and
  affinity problems instead of guarding them.
- **Composition:** `registerComforgeTools` takes a structural `ToolRegistrar`, so an SDK v1
  `McpServer` still works (tested) and no SDK type identity is in the signature.
- **Caching:** answers are `private, no-store` with `Vary: Authorization`. A 2026-07-28 listing
  carries `ttlMs` 0 and `cacheScope: "private"` unless the host sets `discoveryCacheTtlMs`.
  The scope is never public, because a listing is built for one principal, profile, toolset and
  configuration.

## Protocol traces

Recorded at the message level (method, protocol version, session headers, status), never with
parameters, in `evidence/mcp-modernization-001/client-trials.json`:

| Client | Transport | Against | Opening | Era | Session id | Result |
|---|---|---|---|---|---|---|
| Codex 0.175.0 | stdio | 0.15.0 | `server/discover` → `-32601`, then `initialize` | 2025-06-18 | n/a | `comforge_capabilities` ok |
| Codex 0.175.0 | stdio | candidate | `server/discover`, then `_meta` envelope per request | 2026-07-28 | n/a | ok |
| Codex 0.175.0 | HTTP | candidate | `initialize` | 2025-06-18 | none issued, none sent | ok (SSE answers) |
| Claude Code 2.1.276 | stdio | candidate | `initialize` | 2025-11-25 | n/a | ok |
| Claude Code 2.1.276 | HTTP | candidate | `server/discover` | 2026-07-28 | none | ok; no listen stream after F-4 |

A hand-written 2026-07-28 request without the `Mcp-Method` header is refused by the SDK with
`-32020` (headers and body disagree); without its `_meta` envelope it is refused with `-32602`.
Neither reaches a tool.

## Test matrix

Permanent tests (all credential-free and model-free):

| What | Where |
|---|---|
| The whole MCP suite in either era (`COMFORGE_MCP_TEST_ERA=modern`): every assertion is a legacy/modern parity check | `packages/mcp/test/harness.ts` |
| Real clients over HTTP: v2 pinned to 2026-07-28, v2 default, v1; same listing and result; auto negotiation; `legacy: "reject"` | `packages/mcp/test/protocol.test.ts` |
| Two instances with no affinity serving one client of each era | same |
| Interleaved principals on one instance; allowlists per principal; unlisted tools not callable | same |
| Cache fields per era; invalid lifetimes refused | same |
| Cancellation per era (F-5 pinned) | same |
| `listChanged: false` in both eras | same |
| Stateless HTTP: no session id, 405 for `GET`/`DELETE`, old ids ignored, revocation and role changes on the next request, cache headers | `http.test.ts`, `adversarial.test.ts`, `httpRemote.test.ts` |
| Heap does not grow with 2025-era request count, under Node (fails at 363 MB with the built-in leg, bound 25 MB) | `http.test.ts`, `fixtures/retention.ts` |
| Composition onto an SDK v1 server (v1 client) and onto an SDK v2 server in both eras | `composition.test.ts` |
| The `comforge-mcp` executable: a v1 client, and v2 clients pinned, auto and legacy | `stdio.test.ts` |
| The packed tarball installed from npm by the unchanged v1 consumer example, under Node and Bun (13 checks) | `tests/mcp/consumerInstall.test.ts` |
| The hosted knowledge Worker's composition in workerd (`wrangler dev --local`), modern and two legacy clients | `tests/mcp/workerRuntime.test.ts` |

Runtime matrix: macOS arm64 with Node 26.3.0 and Bun 1.4.1 locally; Linux through CI on the pull
request. Windows is not supported (unchanged).

Not tested: OpenCode 2.4.5 is installed but was not run, because its model provider could not be
confirmed as a subscription. Cursor is not installed. The ChatGPT remote connector needs a public
HTTPS deployment, which this initiative does not make. No real client ran 2026-07-28 against a
Worker.

## Security

| Concern | Control | Evidence |
|---|---|---|
| Cross-principal access | one server per request, built for the authenticated principal; no shared instance | interleaved-principal test |
| Session hijack, stale role | no session; a revoked principal gets 401 and a changed role is served as it is now | `adversarial.test.ts` |
| Untrusted request metadata | the `_meta` envelope and client capabilities select nothing; the principal comes only from `authenticate` | factory reads only the handler's `AuthInfo` |
| Header spoofing, DNS rebinding | `Host` and `Origin` allowlists before parsing (unchanged); SDK refuses header/body disagreement | `http.test.ts` |
| Oversized bodies | `Content-Length` check, then the SDK's `maxRequestBodySize` on streamed bodies | `adversarial.test.ts` |
| Cache poisoning | `private, no-store`, `Vary: Authorization`, private cache scope only | protocol and HTTP tests |
| Cross-instance | stateless; writes across processes still need the shared operation store | two-instance test |
| Quota | rate and concurrency per principal and per process (unchanged); no listen streams | `maxSubscriptions: 0` |
| Execution | executing tools still need a host `IsolationProvider`; no new merge, deploy or publish authority | unchanged tests |

Authentication stays the host's: no token, issuer or scope logic was added. The SDK's OAuth
helpers (issuer validation, step-up, DPoP) are client-side or host-side and were not adopted.

## Benchmarks

Published 0.15.0 against the packed candidate, both installed from tarballs, same machine,
fixture and clients, three alternating rounds; medians across rounds
(`evidence/mcp-modernization-001/benchmarks.json`):

| Measure | 0.15.0 | candidate, 2025 era | candidate, 2026-07-28 |
|---|---|---|---|
| Server time, `comforge_status` p50 / p95 | 0.19 / 0.31 ms | 0.77 / 1.24 ms | 0.80 / 1.11 ms |
| Server time, `tools/list` p50 / p95 | 0.95 / 1.35 ms | 1.44 / 2.43 ms | 1.45 / 2.43 ms |
| `tools/list`, read-only, full schemas: model-visible bytes | 18,078 | 17,718 | 17,718 |
| same, wire bytes | 18,122 | 17,785 | 17,909 |
| stdio spawn to first listing, p50 | 220 ms | 219 ms | 431 ms (client probe, F-10) |
| Server heap per 1,000 `tools/list`, 2025 era | about 21 MB | about 1 MB | about 1 MB |
| Installed consumer | 101 packages, 29.3 MB | 10 packages, 21.9 MB | |
| Tarball | 67,824 B | 65,814 B | |
| `packages/mcp/src` lines | 5,195 | 5,291 | |

The regression: each request now builds its server, which costs about 0.5 to 0.6 ms of server
time per request in either era. In exchange there is no session table and no affinity. Discovery
is about 2% smaller (the v2 SDK's JSON Schema output); no token saving is claimed from it. The
end-to-end client round trip also includes the client SDK's own work (F-9), so it is reported in
the evidence file but not used to compare servers.

## Consumers

**The hosted knowledge Worker** (`@comforge/mcp` 0.12.2, its own lockfile) cannot take an
unpublished package, so it is not changed here. Its adoption contract is proven in workerd by
`tests/mcp/fixtures/knowledgeWorker.ts`:

1. Pin the published candidate and `@modelcontextprotocol/server` 2.5.0; drop
   `@modelcontextprotocol/sdk`.
2. Keep every check in front (configuration, Host, Origin, size, scope, allowlist, Durable Object
   limits). Then call one module-level `createMcpHandler(factory)`, passing the verified principal
   through `fetch(request, { authInfo })`. Do not build a transport per request.
3. The factory calls `createComforgeMcpServer` with `toolset: "knowledge"` and
   `trackerReads: { available: false, … }`, exactly as today.
4. Allow `GET` only to answer 405, or keep refusing it (unchanged). The Worker's audit reads
   methods from the body as today.
5. Run its unit and integration tests and `hosting:check`; deployment stays behind its existing
   gate and is the owner's.

The fixture's results: the same four tools for a 2026-07-28 client and both 2025-era clients,
`repository-not-served` for any other repository, `-32602` for a publishing tool, and 401 without
a token. The bundle is 1.92 MB.

**The private reference consumer** (a Next.js application, [recipe 17](../recipes/17-remote-http-mcp.md#in-production))
is outside this repository and was not changed. Its downstream specification, ready to publish
as an issue there:

> **Adopt `@comforge/mcp` on SDK v2.** Pin the published release and
> `@modelcontextprotocol/server` 2.5.0, replacing `@modelcontextprotocol/sdk`.
> (1) The Next.js MCP route builds one `createMcpHandler(factory)` at module scope and calls
> `handler.fetch(request, { authInfo })` after its own OAuth 2.1 or owner-session check. The
> principal travels only in the `AuthInfo` the route made, never in a request field. Route
> 2025-era requests with `isLegacyRequest` to `legacyStatelessFallback(factory)` (SDK 2.5.0
> leak, F-2), and give each request its own `AbortSignal`.
> (2) The factory builds the application's `McpServer` per request and calls
> `registerComforgeTools` (or `createComforgeMcpServer`) for that principal: same registry,
> per-repository read credentials and knowledge bundles.
> (3) Checkout-free governance keeps its `remote.governance` host and its SQLite operation store.
> Stateless serving makes the store mandatory for every instance that writes.
> (4) Artifact delivery: unchanged formats (image, embedded resource, link). Clients that do not
> fetch links still do not.
> (5) Acceptance: a 2026-07-28 client and a 2025-era client list the same tools and get the same
> results; a second principal never sees the first's repositories; the feature flag still turns
> the endpoint off; no new credential store.
> (6) Rollback: pin 0.15.0 again.

**Independent examples** (`examples/mcp-consumer`, `examples/typescript/mcp-host`) stay on
0.15.0 until the release's adoption step. The first already runs unchanged against the candidate
tarball (above).

## Deferred extensions

- **Tasks.** `@modelcontextprotocol/ext-tasks` 0.2.3 (pre-1.0) is a requester and a receiver
  for sampling and elicitation. Nothing in it executes a server's tool as a task. A comforge
  implementation would need a host-owned task store bound to principal, repository and
  operation; a bounded queue; progress, poll and cancel; authorization re-checked when a result
  is read; and a worker that never retries an uncertain write (the CLI's ledger already settles
  those). Nothing here is long-running except `verify` and `deliver`, which need an isolation
  provider over HTTP anyway. Deferred until a client and a host need it; no fake asynchronous
  wrapping.
- **MCP Apps.** `@modelcontextprotocol/ext-apps` 2.0.4 (MIT, React peers). A read-only evidence
  viewer is feasible, but no consumer has asked for it, and it would add HTML the hosts must
  sandbox. Deferred.
- **Multi-round-trip requests.** No tool needs to ask the client anything. Credentials are never
  solicited.
- **Change notifications.** Not served (F-4); a listing is fixed per request.

## Migration and rollback

The migration steps for a host are in the
[MCP reference](../reference/mcp.md#upgrading-to-sdk-v2). Rollback is pinning 0.15.0. No record,
state or configuration format changed, and the CLI and the operation ledger are untouched.

## Review

Two independent read-only reviewers were given the source diff, the release intent and the
upgrade guide, but not this report. Their role could not read the initiative checkout, so the
code was pasted into their briefs. Accepted: F-11, F-12 and a v2 collision test for
`registerComforgeTools`. Checked and rejected: that a 2025-era answer ends before its tool does
(the SSE body ends after the result message), that a 2026-07-28 `GET` could hold a stream open (it
answers 405), and that v2's tool registry is shaped differently (it is a plain object keyed by
tool name). Kept as is: a callback context without a signal is treated as never cancelled.
`esbuild` is a root development dependency only for the workerd test, which bundles the way the
Worker does.

## Validation

`bun run lint`, `bun run typecheck`, `bun run validate`, `bun run test` (including
`test:stdio`), the MCP suite again with `COMFORGE_MCP_TEST_ERA=modern`, and
`tests/mcp/consumerInstall.test.ts` and `tests/mcp/workerRuntime.test.ts`, all on the tested
head. The client trials and the benchmark used disposable scripts outside the repository; only
their results are kept.
