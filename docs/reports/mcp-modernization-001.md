# MCP modernization 001: protocol 2026-07-28 on the TypeScript SDK v2 (issue #149)

`@comforge/mcp` moves from `@modelcontextprotocol/sdk` 1.32.2 to `@modelcontextprotocol/server`
2.5.0. One server now speaks MCP 2026-07-28 and the 2025 revisions, over stdio and over Streamable
HTTP. HTTP is stateless for both eras: every request is authenticated and authorized again, and any
instance can answer it. The first revision (owner comments on #149) added the Tasks extension for
verify and TDD red/green, an opt-in MCP Apps review dashboard, one package-owned per-request
serving path, and the release preparation of `@comforge/mcp` 0.16.0. Tools, profiles, toolsets,
result envelopes, refusal codes and the governance checks are unchanged. Specification: issue
#149 and its two owner revision comments, executed at the owner's request. Base: `ca6a918`.
Revision 2 (owner comment of 2026-12-14) hardened Tasks and the dashboard after five blind reviews
and measured both extensions. Tested head: the head this report is committed in.

| State | `@comforge/mcp` 0.16.0 |
|---|---|
| candidate | yes: version commit, changelog, campaign `releases/campaigns/comforge-mcp-modernization-001.json`, rehearsal PASS on this head |
| merged | yes: pull request #150, merge commit `2cf4a63` |
| published | yes: on npm with provenance, tag `mcp/v0.16.0` at `cb6b195`, read back file by file and recorded in `releases/records/mcp/0.16.0/` |
| adopted | in part: the harness and both examples pin 0.16.0; the hosted knowledge Worker and the private consumer follow, with the contracts under [Consumers](#consumers) |

The state rows after "candidate" were updated when the release was recorded; the rest of the
report describes the merged head. Decision:
[0013](../decisions/0013-mcp-protocol-eras-and-stateless-http.md). Upgrade guide:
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
| F-2 | high | SDK 2.5.0 registers a once-only teardown listener on each request's `AbortSignal` and never removes it; where the signal outlives the request (Node 26.13 shares one between requests; an in-process client passes one long-lived signal) every served instance stays reachable, about 240 KB a request with comforge's tools. Bun does not show it | fixed in revision 1 (first attempt, routing around the built-in leg, passed Node 26.3 and failed CI's Node 26.13.1): each exchange gets its own signal, aborted when its answer is complete. Upstream, not reported (an external write) |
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
- **HTTP:** our checks first, then `createPrincipalServing`, the one per-request path: the SDK's
  `createMcpHandler` serves both eras (its built-in stateless 2025 leg, or `legacy: "reject"`).
  Each exchange gets its own abort signal, which follows the caller's and is aborted once the
  answer is complete (F-2). The principal reaches the factory only through an `AuthInfo` object
  that the handler made (a `WeakMap` key). Each answer is read whole, and the concurrency slot is
  held until every tool call's work has settled. Historical: the first fix for F-2 routed 2025-era
  requests to `legacyStatelessFallback`. That passed on Node 26.3 and failed on CI's Node 26.13.1,
  because it only moved the listener (revision 1, below).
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
| The hosted knowledge Worker's composition in workerd (`wrangler dev --local`), modern and two legacy clients, and a bound on resident memory growth | `tests/mcp/workerRuntime.test.ts` |
| Heap retention under Node with the caller's own and with one shared signal | `http.test.ts`, `fixtures/retention.ts` |
| Tasks: asynchronous verify, TDD red, joins, limits, cross-principal refusal, lost worker, cancellation, HTTP with two instances, the executable's `--tasks` | `tasks.test.ts`, `stdio.test.ts` |
| MCP Apps: bundle reproducibility and static safety, metadata and resource in both eras, the official AppBridge | `apps.test.ts` |
| All-or-nothing registration on v1, v2 and custom registrars | `composition.test.ts` |
| Byte-exact artifact delivery in both eras; cache authority | `artifacts.test.ts`, `protocol.test.ts` |
| A candidate's files compared with its record in one order | `tests/release/release.test.ts` |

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

Published 0.15.0 against the packed final candidate (0.16.0 at revision 2's head), both installed
from tarballs, on the same machine with the same fixture and clients: three alternating rounds on
Node 26.3.0, with medians across the rounds (`evidence/mcp-modernization-001/benchmarks.json`,
`revision2`; revision 1's figures are kept there under `results`). Tasks and Apps are off in these
runs; their cost is measured separately ([revision 2, M3](#m3-interoperability-and-the-cost-of-the-extensions)).

| Measure | 0.15.0 | 0.16.0, 2025 era | 0.16.0, 2026-07-28 |
|---|---|---|---|
| Server time, `comforge_status` p50 / p95 | 0.18 / 0.32 ms | 0.38 / 0.63 ms | 0.39 / 0.61 ms |
| Server time, `comforge_capabilities` p50 / p95 | 0.20 / 0.40 ms | 0.46 / 0.82 ms | 0.40 / 0.70 ms |
| Server time, `tools/list` p50 / p95 | 0.95 / 1.36 ms | 1.14 / 1.64 ms | 1.11 / 1.65 ms |
| `tools/list`, read-only, full schemas: model-visible bytes | 18,078 | 17,718 | 17,718 |
| same, wire bytes | 18,122 | 17,785 | 17,909 |
| stdio spawn to first listing, p50 | 240 ms | 239 ms | 475 ms (client probe, F-10) |
| Server heap per 1,000 `tools/list`, 2025 era, Node 26.3.0 / 26.13.1 | about 21 / 1 MB | about 1 / 1 MB | |
| Installed consumer | 101 packages, 29.3 MB | 10 packages, 22.5 MB | |
| Tarball | 67,824 B | 207,722 B | |
| `packages/mcp/src` lines (hand-written) | 5,195 | 6,928 | |

The cost: each request builds its server, about 0.2 to 0.3 ms more server time per request in
either era (p95 up to about 0.4 ms more). Revision 1 measured 0.5 to 0.6 ms; building the output
schemas once per process removed most of it. In exchange there is no session table and no
affinity. The tarball triples, almost entirely because of the MCP Apps View (426,279 B of HTML,
loaded only when its resource is read). The installed footprint is still smaller, because the v1
SDK's 90 dependencies are gone. Discovery is about 2% smaller (the v2 SDK's JSON Schema output); no
token saving is claimed from it. The end-to-end client round trip also includes the client SDK's
own work (F-9), so it is in the evidence file but not used to compare servers.

## Consumers

**The hosted knowledge Worker** (`@comforge/mcp` 0.12.2, its own lockfile) cannot take an
unpublished package, so it is not changed here. Its adoption contract is proven in workerd by
`tests/mcp/fixtures/knowledgeWorker.ts`:

1. Pin the published candidate and `@modelcontextprotocol/server` 2.5.0; drop
   `@modelcontextprotocol/sdk`.
2. Keep every check in front (configuration, Host, Origin, size, scope, allowlist, Durable Object
   limits). Then call one module-level `createPrincipalServing({ build })` and
   `serve(request, principal)` with the verified principal. Do not wire the SDK directly: the
   adapter carries the request-lifetime fix (F-2).
3. The factory calls `createComforgeMcpServer` with `toolset: "knowledge"` and
   `trackerReads: { available: false, … }`, exactly as today.
4. Allow `GET` only to answer 405, or keep refusing it (unchanged). The Worker's audit reads
   methods from the body as today.
5. Run its unit and integration tests and `hosting:check`; deployment stays behind its existing
   gate and is the owner's.

The fixture's results: the same four tools for a 2026-07-28 client and both 2025-era clients,
`repository-not-served` for any other repository, `-32602` for a publishing tool, and 401 without
a token. The bundle is 2.37 MB, of which the View is 428 KB: esbuild without splitting inlines a
dynamic import, so a Worker carries the View even with Apps off (revision 2 measurement).

**The private reference consumer** (a Next.js application, [recipe 17](../recipes/17-remote-http-mcp.md#in-production))
is outside this repository and was not changed. Its downstream specification, ready to publish
as an issue there:

> **Adopt `@comforge/mcp` on SDK v2.** Pin the published release and
> `@modelcontextprotocol/server` 2.5.0, replacing `@modelcontextprotocol/sdk`.
> (1) The Next.js MCP route builds one `createPrincipalServing({ build })` at module scope and
> calls `serve(request, principal)` after its own OAuth 2.1 or owner-session check; the principal
> never comes from a request field. Do not wire the SDK's handler directly: the adapter carries
> the request-lifetime fix for SDK 2.5.0 (F-2).
> (2) `build` returns the application's `McpServer` for that principal and calls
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

## Revision 1 (owner revision comments on #149)

**H1, CI.** At `65b9c8b` the Node 26 jobs (Ubuntu and macOS) failed the new retention test:
363 MB over 1,500 2025-era requests. Reproduced with Node 26.13.1 (CI's) against 26.3.0 (local,
passing). A heap snapshot showed one internal `AbortSignal`, held by Node's own request-signal
registry, carrying every exchange's `teardown` listener. Routing around the SDK's built-in legacy
leg had only moved the listener. The fix gives each exchange its own signal and aborts it at the
end, which runs and removes the listener. Measured after the fix: 0.5 MB on Node 24, 26.3.0 and
26.13.1, and with one long-lived caller signal (the in-process case). Both modes are permanent
tests run under the Node on PATH, which CI's matrix varies.

**M1, one serving path.** `createPrincipalServing({ build })` is the package's per-request path:
the principal reaches the SDK factory only through an `AuthInfo` the adapter made, answers are read
whole and marked private, and the per-request signal is detached. `createHttpHandler` and the
workerd fixture use it, and the Worker and the private consumer adopt it instead of copying the
workaround. In workerd, resident memory after warm-up moved between -95 MB and +134 MB over 3,000
requests in either era. That cannot resolve small costs, and the test only bounds growth to
350 MB (retention would be about 700 MB). `registerComforgeTools` no longer reads the SDK's private
registry: it registers through the public `registerTool` and removes what it registered on any
failure. Fail-closed cases are tested on v1, v2 and custom registrars.

**M2, artifacts and caching.** Byte-exact round trips in both eras (image, embedded resource,
Markdown text, PDF, spreadsheet and archive links, SHA-256 compared with the stored bytes); an
archive with a traversal entry is inspected, never extracted. A narrowed principal is refused a
tool its private cached listing still names. No option yields a public cache scope. Rate windows
are pruned and idle concurrency entries removed (F-13).

**H3, Tasks.** Server-side tasks through the SDK's extension API (`tools/call` middleware, explicit
`tasks/get` and `tasks/cancel` handlers): the SDK keeps both names on 2026-07-28 connections and
treats `resultType: "task"` as a result family. Wire shapes are `ext-tasks` 0.2.3 `core/v2`;
`input_required` and `tasks/update` are not used. Tested on the real wire: an asynchronous verify
at the pinned head with the ordinary envelope, TDD red recording verified evidence, joins,
limits, cross-principal refusal, a lost worker becoming `failed` and not rerun, cooperative
cancellation that never mislabels a recorded validation, two HTTP instances sharing one store,
and the executable's `--tasks`. Cancellation is a shared-memory flag that the CLI reads at its
next checkpoint between commands. The worker thread is usually blocked in a command, so a message
would not arrive until that command ended, and a command already running is never interrupted. Measured (in process, a 2 s validation, `tools/list` sent 1 s in,
3 repetitions): synchronous verify answered that `tools/list` at about 2.1 s; as a task within
6 to 13 ms, the call returning in 1 to 3 ms and the result about 150 ms later than synchronously
(thread start and polling). Not offered for deliver, recover or cleanup: they write to GitHub, and
the CLI already settles their uncertain writes.

**H4, MCP Apps.** See the [MCP reference](../reference/mcp.md#mcp-apps). Tested with the official
`AppBridge` and `App` in both eras (metadata, resource and CSP, the bridge's calls refused for
another repository and for unlisted tools), and in Chromium through `tooling/apps/viewHost.ts`.
In light and dark themes at 1280 and 390 px: no dialog from the hostile title or Markdown, no
external request, no console error, and no axe violation, with axe reaching 194 nodes inside the
sandboxed frame. The browser run found a defect the bridge tests could not: the View read the result
envelope instead of its `data`. It is fixed. Screenshots are attached to the pull request, not
committed. In that harness the advisory-review section shows a refusal: the two GitHub fakes keep
separate comment threads, so no review could be published there. Review rendering is covered by
the data-path tests only. No client tried declared MCP Apps (`client-trials.json`).

**H2, release.** One package changes its published contract: `@comforge/mcp`, 0.15.0 to 0.16.0
(breaking below 1.0.0 is a minor). The CLI, core, ledger and the others are unchanged and held at
their recorded releases. The rehearsal first failed on a release-tooling defect: a candidate's
files were compared with its record in two different orders, and this is the first release with a
file and a directory of one stem (`src/apps.ts`, `src/apps/`). It is fixed and tested. A second
defect appeared intermittently: the dry run's patch of the release commit (1.09 MB, the View twice)
overflowed the default 1 MiB buffer of the release tooling's `git` helper. The buffer is raised,
with a test that reads more than 3 MB, and two consecutive full rehearsals passed. The rehearsal
then passed: two byte-identical builds, the approval refusals, npm staging of 40 files,
and a fake-registry readback that refuses a substituted tarball. Owner actions that follow: merge,
the signed release authorization and npm approval in the release workflow, the readback and
release record, then adoption.

**Clients (revision).** With the 0.16.0 candidate over stdio, Claude Code 2.1.276 and Codex 0.175.0
both negotiated 2026-07-28 and saw the Tasks extension advertised. Neither declared Tasks or
Apps, so both received ordinary results.

## Revision 2 (owner revision comment of 2026-12-14)

The owner accepted the protocol migration, the per-request adapter, the release preparation and
the Tasks and Apps direction, and asked for evidence or fixes on four points (M1 to M4). Each area
was audited first: by me, and by independent blind subagents on the owner's subscription (no paid
API) that were given the scope and the files, never my conclusions. Two reviewed `c3df6a4` (Tasks;
the App's security and accessibility) and three the first fixed head `4264d49` (security;
performance and contracts; the App's screenshots). Their reports are in
`evidence/mcp-modernization-001/reviews/`, verbatim. Every finding is listed below with what was
done. Tested head: this report's commit.

### M1, Tasks

What the tests show on the real 2026-07-28 wire (`packages/mcp/test/tasks.test.ts`, 22 tests):

| Behaviour | Test |
|---|---|
| verify as a task at the submitted head, with the ordinary envelope; the server answers meanwhile | `runs on the worker while the server answers` |
| TDD red and green as tasks: frozen identity (`adds`, then `test/sum.test.ts::adds`), green refused before the implementation, verified evidence, every task bound to the commit | `red and green run the pinned test runner` |
| synchronous for a client without the declaration, for a 2025-era client, even one that sends it, and without a task host | `without the client's declaration`, `a 2025-era call that carries the declaration anyway` |
| join only for the same call at the same head; one task per initiative (`initiative-busy`, naming the caller's own task); the per-principal limit | `the same call at the same head joins` |
| a head that moves between submission and start: `head-moved`, nothing runs | `a head that moves between submission and start` |
| another principal cannot read or cancel; an unknown id is the same refusal | `another principal cannot read or cancel` |
| cancellation never labels a finished validation cancelled | `cancelling never labels` |
| timeout and shutdown codes; no task left working | `a timeout and a shutdown` |
| a real server process killed mid-task: the next one reports `worker-lost`, the command was not run again, no evidence was recorded; running it again is the caller's choice and passes | `a server killed mid-task` |
| six processes and a crashed writer's lock: never two holders (3 rounds); a dead local holder's lock taken at once | `a stale lock is broken once`, `a lock whose holder died` |
| retention: the oldest finished tasks beyond `maxStored` go first | `finished tasks beyond maxStored` |
| the store directory must be closed to others; the reference worker is refused over HTTP when relabelled, and where the host has its own state, policy or credentials; limits that cannot work | `a store directory others can write to`, `the reference worker is refused`, `what a task host cannot be configured to do` |
| two HTTP instances sharing one store, host paths hidden in task results | `a host-isolated worker serves tasks` |

Cancellation boundaries are a table in the [reference](../reference/mcp.md#tasks): a cancel or a
timeout stops at the CLI's next checkpoint, shutdown stops the worker at once, a killed server's
task reads `worker-lost` after its claim, and in every case a command already running ends at its
own configured timeout and only a finished call records evidence.

Findings of the Tasks review and what was done:

| # | Finding | Done |
|---|---|---|
| 1 | taking over a stale lock could give two holders across processes (reproduced 5 of 15 rounds) | fixed: a lock records its holder (token, pid, host); a stale one is broken under a second lock and only if it still has the owner judged stale; a dead local holder's lock is taken at once. The same reproduction: 0 of 15; a permanent six-process test |
| 2 | the reference worker ignores the host's state, policy, credentials and runtime | fixed by refusal: the server refuses the reference worker where the host passes its own state, policy or credentials; a custom runtime cannot be detected, so the worker contract is documented |
| 3 | over HTTP, isolation is a self-declared flag; task results skip host-path hiding | the reference worker relabelled `isolated` is refused; a host's own wrapper is the host's claim (documented). Everything a task shows over HTTP passes the synchronous path's host-path hiding |
| 4 | joining ignores the head | fixed: the head is read at submission and is part of the identity; the worker refuses a moved head; verify runs at the submitted commit |
| 5 | a timeout frees the slot while the command runs; a result can be lost to the timeout; scratch directories leak | fixed: a timeout stops at the next checkpoint (the CLI cleans up), keeps the slot until the call ends, and a finished result wins |
| 6 | another instance can mark a running task lost; the run is forgotten before its finish is stored | fixed: removed only after the finish is stored; a run whose task another instance gave up on is stopped. Clocks of instances sharing a store must agree within the claim (documented) |
| 7 | waiters gave up before a lock could go stale | fixed: waiting (45 s) outlasts staleness (30 s), and a dead local holder's lock goes at once |
| 8 | writes were not flushed; any JSON was trusted | fixed: file flushed before the rename, the directory on creation; only records of the schema are read |
| 9 | retention only on submission; `stopTasks` unused | fixed: swept on `tasks/get` too, at most `maxStored` finished tasks; `stopTasks` runs on `close()` of both transports and on SIGINT/SIGTERM of the executable |
| 10 | execution re-checks the submission's principal | accepted: reads and cancels check the current principal; a revocation during a run is not stopped (recorded as a limitation) |
| 11 | two runs on one initiative could share its checkout | fixed: `initiative-busy` |
| 12 | limits were not validated | fixed: a construction error |
| 13 | store errors could carry the store's path | fixed: a fixed internal error |
| 14 | the worker's `env` did not reach the thread | fixed |
| 15 | a 2025-era request with the declaration could get a task | fixed: the request's protocol version must be 2026-07-28; tested |

Subprocesses: the CLI runs commands with `spawnSync`, output bounded at 64 MiB, credential
variables dropped from validation and test commands (unchanged, and the same for tasks). No new
remote execution authority: over HTTP tasks need a host's isolated worker, and are offered only
where an isolation provider already allows execution.

### M2, the review dashboard

The View is checked in Chromium on every change to `@comforge/mcp` (CI job `mcp-view`,
`bun run test:mcp-view`): the built bundle, hosted by the official `AppBridge`, against fixtures
put in place by comforge's own tools and then altered as GitHub can be:
- four advisory reviews: usable at the head, the same author at an older head, a tampered copy,
  and a verbatim copy by an untrusted user;
- check runs passed, skipped, pending, queued, and one completed without a conclusion (counted
  failing);
- file names with markup, a bidirectional override and no break;
- ten artifacts:
  - a verified PNG and a superseded version of it under the same name;
  - Markdown and SVG with script;
  - a corrupt PNG, an image over the preview bound and a binary;
  - one at an older commit, an expired one and one whose bytes are gone;
- an empty pull request, and one whose head moves after the opening result.

Per theme and width it asserts:
- only the View's own elements exist, and every untrusted field is isolated;
- each review's state, reason and colour;
- each preview, by keyboard, with focus following;
- what is not read;
- no dialog, console error, outside request or overflow;
- the live announcement, and axe (WCAG 2.2 A and AA).

The host derives the CSP from the resource's metadata and enforces tool visibility. Results:
`view-browser-checks.json`. Screenshots (desktop and narrow, light and dark, the preview errors,
the empty and moved-head cases) are attached to the pull request, bound to the tested commit.

Findings of the two App reviews and what was done:

| Review | Finding | Done |
|---|---|---|
| security, 1 | the official AppBridge forwards any View call, so a View could reach write tools | every tool but the View's four reads is `visibility: ["model"]`; the host's duty to enforce it is documented; a test drives a publisher's View through an enforcing host, and the test host enforces it |
| security, 2 | only the 10 oldest reviews shown | pages of 50 up to 4, newest first, "N of M shown" |
| security, 3 / visual, 1–2 | a review that cannot be used looked green | one state per review: "usable" (verified, trusted author, shown head) or "not usable: tampered / untrusted author / other head", tampering in the error colour; integrity green only for a usable review; an unusable review's verdict reads "claims" and is muted |
| security, 4 | the preview live region read out a whole file | a status line says what is shown; the content is not live |
| security, 5 | `show()` had no generation guard; previews read the latest tool input | a generation guard; each dashboard keeps its own target |
| security, 6 | Preview of a binary minted a download link | types that would need a link are not read |
| security, 7 | a corrupt image showed a broken icon labelled verified | "the verified bytes are not a decodable image" |
| security, 8 | truncation without notes; checks note; colours; labels; "current" ambiguous | notes for every cap; "commit statuses and required checks are not read"; `unreadable` and `revoked` coloured; untrusted text one treatment; artifacts show their commit relation and "not superseded" |
| security, 9 | the View could call reads it does not need | model-only, as row 1 |
| security, 10 | overflow at narrow widths; bidi spoofing | `overflow-wrap: anywhere`; names isolated left to right, hidden characters shown as elements (`U+202E`) |
| security, 11 | pressed state, button borders, focus, announcements | `aria-pressed` with a fill; borders 3:1; focus styles; one live region announcing the load |
| security, 12 | inline script escaping case-sensitive | any letter case and `<!--`, tested |
| security, 13 | test host: hard-coded CSP, unguarded parse, open origin | CSP from the resource metadata; guarded parse, 64 KB bound, same origin required |
| visual, 3 | untrusted fields unmarked | one dotted underline for all untrusted text, with a legend; the label as strong as the text |
| visual, 4 | artifacts' relation to the head unclear | a badge: shown head, other commit, commit unknown |
| visual, 5 | superseded versions shared a name; focus restore by name | names carry the hash and state; focus restored by artifact id |
| visual, 6 | the preview appears far from its button | focus moves to a shown preview |
| visual, 7 | a missing artifact is described as a draft only writers can read | not changed: GitHub answers 404 for both, and `@comforge/artifacts` (held in this round) reports the draft case; a limitation below |
| visual, 8 | status changes not announced | one persistent live region |
| visual, 9–10 | no repository in the title; "verified" for unrelated facts | the repository leads the title; trust pills neutral; "head claim unchecked" |
| visual, 11 | natural RTL text and invisible characters | names read left to right; invisible characters shown; escapes are elements, so text cannot imitate them |
| visual, 12–13 | pressed looked focused; counts; wording | pressed is a fill; counts from the server's totals; "read at …, not updated live" |
| visual, 14 | gaps in the browser checks | added: badge classes per row, an element allowlist, per-field isolation, escapes, the host's theme over the browser's scheme, axe and dark theme for the empty and moved-head cases, the announcement, focus. Not covered: review pagination beyond 50, a failing reviews or artifacts read, an untrusted or revoked artifact |

The visual review's contrast table (every text and badge pair at least 4.55:1 light, 5.29:1 dark)
and its "checked and found sound" list are in its report.

### M3, interoperability and the cost of the extensions

**Clients.** The final head, with Tasks and Apps on and `comforge_pr` listed, so both extensions
are offered (`extension-trials.json`; subscription sign-ins; each prompted to call
`comforge_capabilities` once). Each row is per transport, and Tasks and Apps are recorded
separately:

| Client | Transport | Base protocol negotiated | Tasks | Apps |
|---|---|---|---|---|
| Claude Code 2.1.276 | stdio | 2026-07-28 in 1 of 3 runs, 2025-11-25 in 2 (the client's choice; the server offers both) | offered, not declared: ordinary results | offered, the View named on `comforge_pr`; not declared, the resource never read |
| Claude Code 2.1.276 | HTTP | 2026-07-28 | not offered (HTTP tasks need a host's isolated worker) | offered; not declared, never read |
| Codex 0.175.0 | stdio | 2026-07-28 (3 of 3) | offered, not declared (it declares only `codex/connection-lease`) | offered; not declared, never read |
| Codex 0.175.0 | HTTP | 2025-06-18 | not offered | offered; not declared, never read |
| official SDK client 2.5.0 + ext-tasks client extension | in process | 2026-07-28 | declared and used (`tasks.test.ts`) | |
| official ext-apps 2.0.4 `AppBridge` + `App` | in process and in Chromium | both | | rendered and exercised (`apps.test.ts`, `view-browser-checks.json`) |
| OpenCode 2.4.5 | | not run: its model provider could not be confirmed as a subscription | | |
| Cursor | | not installed | | |
| ChatGPT connector | | not run: it needs a public HTTPS deployment | | |

So no available real client uses either extension yet. Tasks and Apps are verified against the
official SDK client and reference host, not as client support. One observation from the trials
was fixed: with the dashboard on, the SDK advertised `resources.listChanged: true`, and Claude Code
held three `subscriptions/listen` streams open for it over HTTP. The resource list never changes,
so it is now `false`, and the streams are gone. In one Codex run over HTTP, Codex answered from a
connector of the signed-in account instead of the trial server. That run is not evidence; the
repeat named the server and is the one recorded.

**What the extensions cost** (`extension-benchmarks.json`, in process on Bun 1.4.1):

| Measure | Off | Tasks on | Apps on | Both |
|---|---|---|---|---|
| `tools/list` bytes (16 tools) | 25,629 | 25,629 | 26,252 | 26,252 |
| capabilities bytes | 31 | 81 | 153 | 188 |
| `tools/list` p50 / p95 | 0.63 / 1.81 ms | 0.58 / 1.02 ms | 0.55 / 1.21 ms | 0.55 / 0.87 ms |

Listing latency does not differ beyond noise. The View resource is 426,279 B of HTML (436,204 B as
JSON, 119,943 B gzipped). The first read in a process takes 3.8 to 8.1 ms, because it imports the
module; later reads take 0.05 ms p50. In Chromium, the dashboard renders, including its four
reads, 130 to 273 ms after navigation.

A real test workload: `comforge_verify` whose validation is `bun test` over CPU-bound tests (about
2 s), three repetitions:

| | Synchronous | As a task |
|---|---|---|
| a `tools/list` sent right behind the call answered at | 2.11 to 2.24 s | 13 to 14 ms |
| the call returns | 2.11 to 2.24 s | 14 to 16 ms (reading the head first) |
| the result | 2.11 to 2.24 s | 2.36 to 2.37 s (worker start and 100 ms polling) |
| `tools/list` while it runs, p50 / p95 | blocked | 1.3 to 1.6 / 1.7 to 2.2 ms |
| `tasks/get` p50 | | 0.24 to 0.31 ms |
| process RSS peak above the start | 0 to 4 MB | up to 56 MB (a worker thread) |

At the limit, eight 3-second tasks submitted at once: all accepted, each submission 21 ms p50 and
29 ms max, and a ninth refused with `task-limit`. While the eight ran, `tools/list` took 4.8 ms
p50 and 13 ms max, and peak RSS rose by 273 MB, about 34 MB a task. Eight is the default store
limit, so that is the default bound on memory.

**The View's size.**
- **What it is made of:** 426 KB of HTML, of which the View's own code is about 7 KB. The rest is
  the official `App` class and what it pulls in: zod (about 280 KB), the MCP client protocol
  (75 KB) and ext-apps (30 KB).
- **Rejected reduction:** replacing zod's JSON Schema converters with stubs (49 KB less) looked
  safe from the source, since the `App` uses them only for tools a View registers itself. The
  browser check showed it is not: the View never finished its handshake. That reduction was
  dropped.
- **Remaining option:** a hand-written bridge instead of the official `App` would save about
  400 KB, at the cost of conformance with the official SDK. It was not done.
- **Costs today:**
  - the tarball, 207,722 B (revision 1: 199,433 B);
  - single-file bundles that do not split dynamic imports (the Worker fixture: 2.37 MB, the View
    428 KB of it);
  - nothing for a client that does not read the resource.

### M4, documentation and release

**Design as built.** One per-request path, `createPrincipalServing`. Each exchange gets its own
abort signal, aborted once the answer is complete, which runs and removes the SDK's teardown
listener. The first attempt (routing 2025-era requests to `legacyStatelessFallback`) only moved
the listener and is recorded as history in [Decisions](#decisions) and
[decision 0013](../decisions/0013-mcp-protocol-eras-and-stateless-http.md).

**Configuration and defaults.** Both extensions are off unless the host turns them on:
`tasks: { store, worker }` (`comforge-mcp --tasks DIR`) and `apps: { reviewDashboard: true }`
(`--apps`). Defaults, storage and worker ownership, isolation and cancellation are in the
[reference](../reference/mcp.md#tasks).

**Local Tasks against remote Tasks.**
- A local task runs on the user's own machine, in the `comforge-mcp` process its client started,
  with its store in the directory the user named. Nothing about it reaches another host.
- A remote host's tasks run in that host's isolated worker and live in that host's store.
- Neither sees the other. A user's local Claude Code activity is not mirrored to a remote host
  (such as a hosted knowledge server): that would need a shared store or an event
  bridge of its own. This initiative builds neither.

**Clients.** No client tried declares either extension (M3): they receive ordinary results.

**Rollback.**
- Turn the extensions off with the options or the flags: nothing else changes.
- Leaving 0.16.0 is a pin to 0.15.0 and the upgrade notes read backwards.
- A task store directory can be deleted when no server uses it; it holds scheduling state only,
  never evidence.

**Release.** `@comforge/mcp` 0.16.0, version commit and changelog as in revision 1. Revision 2's
package change is covered by a `none` intent, so the release stays 0.16.0. The other packages are
held. At the final head:
the release plan reports `@comforge/mcp` release-ready (version and changelog match the
accepted intents); the packed tarball installs as a consumer installs it, and the workerd fixture
passes. The full release rehearsal runs on this head before delivery, and its result is in the
pull request.
Nothing is released until it is read back from npm and its tag. Adoption of the published version
in the knowledge host and the private consumer stays as specified.

### Final handback

**Reviews.** Five blind reviews on the owner's subscription, recorded verbatim in
`evidence/mcp-modernization-001/reviews/`:
- the task lifecycle (15 findings);
- the App's security and accessibility (13);
- security (7);
- performance and contracts (14);
- the App's screenshots (14).

Security and performance findings at `4264d49`, and what was done:

| Review | Finding | Done |
|---|---|---|
| security, 1 (medium) | a 2025-era JSON-RPC batch ran up to 100 calls past the per-principal rate and concurrency limits | each message is charged as a request; a batch larger than the free slots is refused with 429 before anything runs; tested |
| security, 2 | a host worker's failure text over HTTP | everything a task shows over HTTP is presented as a synchronous result; the worker contract requires redacted results and fixed messages |
| security, 3 | a task store directory others can write to | refused unless owned by the user and mode 700; tested |
| security, 4 | `initiative-busy` reveals another principal's task on that initiative | accepted and documented: the checkout is shared, and only the caller's own task is named |
| security, 5 | wrapping the reference worker passes the HTTP check | documented: `isolated` is the host's claim |
| security, 6 / perf, 9 | refused task submissions not audited | audited |
| security, 7 | the SDK's `onerror` not passed through | not changed: clients get a generic 500 and nothing leaks; noted |
| perf, 1 | output schemas rebuilt for every request | built once per process |
| perf, 2 | a full lifecycle `brief` on the server thread per task submission | the state record plus one asynchronous `git rev-parse` |
| perf, 3 | two full scans per submission; nothing bounded stored records | one scan, at most 256 finished tasks kept |
| perf, 4 | two flushes per heartbeat | the directory is flushed only when a record is created |
| perf, 5 | single-file bundlers inline the 425 KB View | measured and documented; not split, since a host that bundles and enables Apps needs it |
| perf, 6 | report and evidence predated revision 2 | this section; measurements repeated at the final head |
| perf, 7 | `legacy` spelt differently per transport; entry-points table incomplete | documented; table completed |
| perf, 8 | over HTTP a retried call cannot join, and a lost id blocks the initiative | `initiative-busy` names the caller's own task; joining documented as stdio-only |
| perf, 10 | the HTTP handler's `close()` did not stop tasks | it does |
| perf, 12–13 | registration error text; `planTools` twice per server | not changed (no contract; cheap) |
| perf, 14 | hints of task-only codes never reached the wire | a failed task's `error.data` carries `retryable` and `hint` |

**CI.** The supported matrix is unchanged: the tests run on Linux and macOS, each under Node 22,
24 and 26 with Bun, alongside lint, types, the validators and security. Also:
- a release rehearsal;
- the second-user host-policy job;
- the knowledge host (because `docs/` changed);
- the new `mcp-view` job, the dashboard in Chromium.

The website and examples jobs are skipped as jobs, because no website source or example changed;
the gate checks that a skip matches the routing decision. Only two checks are required for merge,
`Lint, types, repository validators, security` and `CI gate`. A green check run is evidence that
the job did its work, not merge readiness: the branch rules and the owner decide that.

**Limitations that remain.**
- No real client tried declares Tasks or Apps: both are verified with the official SDK client and
  reference host only.
- A command already running is not interrupted by a cancel, a timeout, a shutdown or a killed
  server: it ends at its own configured timeout, and only a finished call records evidence.
- A principal revoked while its task runs is not stopped; its reads and cancels are refused.
- Over HTTP, a call is not joined to its working task (the host's worker binds the head when it
  starts); `initiative-busy` names the caller's own task instead.
- Instances sharing a task store must keep their clocks within the 30-second claim.
- A deleted artifact on a draft release reads as "stored for writers": GitHub answers 404 for
  both, and `@comforge/artifacts`, held in this round, reports the draft case.
- The View is 426 KB, and bundlers that do not split dynamic imports carry it.
- The browser checks do not cover review pagination past 50, a failing reviews or artifacts read,
  or an untrusted or revoked artifact.
- A 2025-era cancellation over HTTP is ignored (revision 1).
- Claude Code's stdio era varies between runs.

## Deferred extensions

- **Tasks for deliver, recover and cleanup.** They write to GitHub; the CLI's ledger already
  settles an uncertain write, and a task layer would duplicate that side-effect handling.
- **Multi-round-trip requests (`input_required`, `tasks/update`).** No tool needs to ask the client
  anything, and credentials are never solicited.
- **Change notifications.** Not served: a listing is fixed per request (F-4).
- **Apps in a chat client.** No client tried declared Apps support; rendering in Claude or ChatGPT
  needs a deployment this initiative does not make.

## Migration and rollback

The migration steps for a host are in the
[MCP reference](../reference/mcp.md#upgrading-to-sdk-v2). Rollback is pinning 0.15.0. No record,
state or configuration format changed, and the CLI and the operation ledger are untouched.

## Review

**First delivery.** Two independent read-only reviewers were given the source diff, the release
intent and the upgrade guide, but not this report. Their role could not read the initiative
checkout, so the code was pasted into their briefs. Accepted: F-11, F-12 and a v2 collision test.
Checked and rejected: that a 2025-era answer ends before its tool does (the SSE body ends after
the result message), that a 2026-07-28 `GET` could hold a stream open (it answers 405), and that
v2's tool registry is shaped differently (it is a plain object keyed by tool name).

**Revision 1.** Four independent reviewers, one per area, read the worktree directly
(read-only) with exact sources and no rationale. Accepted and fixed:
- **Tasks:**
  - submission was check-then-act, so concurrent calls could overrun limits or start one call
    twice (now one exclusive store step);
  - a cancel message could not reach a thread blocked in a command (now a shared flag);
  - unhandled rejections;
  - timeout and shutdown shared one label;
  - lost tasks stayed `working` until polled;
  - stale-lock takeover could race;
  - an unknown head ran unpinned.
- **Transport:**
  - a 2026-07-28 client that disconnected freed its concurrency slot while the tool still ran
    (now held until the work settles, `onCall`);
  - `serveStdio` did not validate `legacy`;
  - a closed handler threw instead of answering.
- **App:**
  - a stale preview could replace a later one;
  - the whole dashboard was a live region;
  - preview buttons had no per-artifact name;
  - write tools were callable from the View under the default visibility (now model-only);
  - the CSP was missing from the read content;
  - untrusted labels were CSS-only;
  - the reference host forwarded any tool.
- **Contracts:**
  - task error codes were missing from the error contract;
  - the benchmark and size figures were stale (re-measured above);
  - the rollback note, the per-request cost and the README's client claim overstated.

Each fix has a test. Kept as is: a callback context without a signal is treated as never
cancelled. `esbuild` is a root development dependency for the workerd test and the View build.

## Validation

`bun run lint`, `bun run typecheck`, `bun run validate`, `bun run test` (including
`test:stdio`), the MCP suite again with `COMFORGE_MCP_TEST_ERA=modern`, and
`tests/mcp/consumerInstall.test.ts` and `tests/mcp/workerRuntime.test.ts`, all on the tested
head. The client trials and the benchmark used disposable scripts outside the repository; only
their results are kept.
