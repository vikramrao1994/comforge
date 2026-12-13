# MCP modernization 001: protocol 2026-07-28 on the TypeScript SDK v2 (issue #149)

`@comforge/mcp` moves from `@modelcontextprotocol/sdk` 1.32.2 to `@modelcontextprotocol/server`
2.5.0. One server now speaks MCP 2026-07-28 and the 2025 revisions, over stdio and over Streamable
HTTP. HTTP is stateless for both eras: every request is authenticated and authorized again, and any
instance can answer it. The first revision (owner comments on #149) added the Tasks extension for
verify and TDD red/green, an opt-in MCP Apps review dashboard, one package-owned per-request
serving path, and the release preparation of `@comforge/mcp` 0.16.0. Tools, profiles, toolsets,
result envelopes, refusal codes and the governance checks are unchanged. Specification: issue
#149 and its two owner revision comments, executed at the owner's request. Base: `ca6a918`.
Tested head: the head this report is committed in.

| State | `@comforge/mcp` 0.16.0 |
|---|---|
| candidate | yes: version commit, changelog, campaign `releases/campaigns/comforge-mcp-modernization-001.json`, rehearsal PASS on this head |
| merged | no: the owner merges the pull request |
| published | no: the release workflow publishes after the owner's signed authorization and npm approval |
| adopted | no: harness pins, examples, the hosted knowledge Worker and the private consumer follow the readback |

Nothing here is published until the release is read back from npm and its Git tag. Decision:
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

Published 0.15.0 against the packed final candidate (0.16.0), both installed from tarballs, on the
same machine with the same fixture and clients: three alternating rounds on Node 26.3.0, with
medians across the rounds (`evidence/mcp-modernization-001/benchmarks.json`). Tasks and Apps are
off in these runs.

| Measure | 0.15.0 | 0.16.0, 2025 era | 0.16.0, 2026-07-28 |
|---|---|---|---|
| Server time, `comforge_status` p50 / p95 | 0.17 / 0.26 ms | 0.72 / 1.10 ms | 0.71 / 0.86 ms |
| Server time, `comforge_capabilities` p50 / p95 | 0.17 / 0.28 ms | 0.78 / 1.52 ms | 0.72 / 1.48 ms |
| Server time, `tools/list` p50 / p95 | 0.90 / 1.27 ms | 1.37 / 2.22 ms | 1.32 / 1.95 ms |
| `tools/list`, read-only, full schemas: model-visible bytes | 18,078 | 17,718 | 17,718 |
| same, wire bytes | 18,122 | 17,785 | 17,909 |
| stdio spawn to first listing, p50 | 204 ms | 205 ms | 402 ms (client probe, F-10) |
| Server heap per 1,000 `tools/list`, 2025 era, Node 26.3.0 / 26.13.1 | about 21 / 1 MB | about 1 / 1 MB | |
| Installed consumer | 101 packages, 29.3 MB | 10 packages, 22.4 MB | |
| Tarball | 67,824 B | 199,433 B | |
| `packages/mcp/src` lines (hand-written) | 5,195 | 6,471 | |

The cost: each request builds its server, about 0.5 to 0.6 ms more server time per request in
either era (p95 up to about 1.2 ms more). In exchange there is no session table and no affinity.
The tarball triples, almost entirely because of the MCP Apps View (430,813 B of HTML, loaded only
when its resource is read). The installed footprint is still smaller, because the v1 SDK's 90
dependencies are gone. Discovery is about 2% smaller (the v2 SDK's JSON Schema output); no token
saving is claimed from it. The end-to-end client round trip also includes the client SDK's own
work (F-9), so it is in the evidence file but not used to compare servers.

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
a token. The bundle is 1.92 MB.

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
