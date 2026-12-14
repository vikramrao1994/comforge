# Self-adoption 002: MCP 0.16.0 in the published harness and the hosted knowledge Worker (issue #151)

Comforge's own adoption of the MCP modernization ([mcp-modernization-001](mcp-modernization-001.md),
#149, pull request #150). The published `@comforge/mcp` 0.16.0 already governed this repository
through the harness; this initiative moves the hosted knowledge Worker (`apps/knowledge-mcp`) from
`@comforge/mcp` 0.12.2 on `@modelcontextprotocol/sdk` 1.32.2 to 0.16.0 on
`@modelcontextprotocol/server` 2.5.0. It serves MCP 2026-07-28 and the 2025 revisions with the
same four read-only tools. It also fixes two limiter defects found on the way, leaves the unused
Apps View out of the Worker bundle, and evidences the cause of the `unknown` freshness.
Specification: issue #151, executed at the owner's request.
Base: `b818cfb`. Tested head: the head this report is committed in. Raw results:
`evidence/self-adoption-002/`.

| State | Worker on `@comforge/mcp` 0.16.0 |
|---|---|
| candidate | yes: this branch; every Worker gate passes on its head |
| merged | no: the owner's decision |
| published | not applicable: the Worker is never published; `@comforge/mcp` 0.16.0 is (below) |
| adopted | harness, both examples and the Worker source pin 0.16.0 |
| deployed | no: production is still version `875d768e…` (`2cf4a63`, 0.12.2). The main-only knowledge deployment job activates the merge commit; nothing here deploys |

No package changes, so there is no release intent, campaign or version bump.

## Audit

Read on 2026-12-14 at `b818cfb`. Verified observations, not report claims:

| Item | Observed | Evidence |
|---|---|---|
| `@comforge/mcp` 0.16.0 on npm | published with provenance. Readback of tag `mcp/v0.16.0` (`cb6b195`): registry and tarball integrity, 40 files equal to the release, provenance binding tarball, workflow, tag and commit | `npm-readback.json` (rerun here); `releases/records/mcp/0.16.0/` |
| Harness | `@comforge/cli` 0.21.0, `@comforge/mcp` 0.16.0, `@comforge/knowledge` 0.1.2, `@comforge/validation` 0.7.0, `@comforge/artifacts` 0.2.1, `@modelcontextprotocol/client` 2.5.0, exact, frozen lockfile (`f7a60f9`) | `harness/package.json` |
| Agent registrations | Claude Code (`.mcp.json`), Codex (`.codex/config.toml`) and OpenCode (`opencode.json`) start `harness/node_modules/.bin/comforge-mcp` (read-only, knowledge toolset, offline), so they run 0.16.0; hooks unchanged | the three files |
| Examples | `examples/typescript/mcp-host` and `examples/mcp-consumer` pin 0.16.0; the consumer keeps SDK 1.32.2 as its own 2025-era client | their `package.json` |
| The Worker | `@comforge/mcp` 0.12.2 and `@modelcontextprotocol/sdk` 1.32.2; one SDK import, `src/mcp.ts` (`WebStandardStreamableHTTPServerTransport`) | `apps/knowledge-mcp` |
| Production | version `875d768e…`, 100 %, tag `2cf4a63`, activated by CI run 49261781856; previous `4af4062a…` (`39af493`); health 200, anonymous `POST /mcp` 401 with the resource-metadata challenge | `production-readback.json` |

Unchanged on purpose: the CLI 0.21.0 and every other package (no change is needed), the harness
pins (already 0.16.0), the hooks and every policy file.

### Findings

| # | Severity | Finding | Outcome |
|---|---|---|---|
| A-1 | high | The Worker cannot serve 2026-07-28: a pinned SDK v2 client fails negotiation (`ERA_NEGOTIATION_FAILED`) | fixed: published `createPrincipalServing` |
| A-2 | medium | A 2025-03-26 JSON-RPC batch was one request to the limiter: a batch of 5 passed the bound of 4 in flight, and 15 batches of 4 spent 15 of 60 a minute | fixed: charged per message, all or nothing |
| A-3 | medium | A deadline answer (504) released the concurrency lease while the read still ran | fixed: the lease follows the exchange's work |
| A-4 | low | Answers said `no-store` without `private` or `Vary: Authorization`; an empty batch was answered 200 | fixed (the package's serving path) |
| A-5 | low | The bundle carried the 436 KB Apps View, which the Worker never serves | fixed: excluded at build time, fail-closed |
| A-6 | — | Freshness `unknown`: `GITHUB_READ_TOKEN` is not a Worker secret | evidenced; owner action |
| A-7 | info | `docs/contributing/reuse.md`, `docs/reference/compatibility.md`, decision 0013 and the Worker README stated the old pins or adoption state | corrected |

Each fix (A-1 to A-5) has a test that failed on the base code first.

## The Worker on SDK v2

Before and after (`src/mcp.ts`):

```text
before  OAuth ─▶ Host ─▶ Origin ─▶ POST ─▶ size ─▶ scope ─▶ allowlist ─▶ limiter(1/request)
          ─▶ read body ─▶ new McpServer + SDK 1.32.2 transport per request (JSON, 2025 only)

after   OAuth ─▶ Host ─▶ Origin ─▶ POST ─▶ size ─▶ scope ─▶ allowlist ─▶ read body (≤ 64 KB)
          ─▶ limiter(1/JSON-RPC message, all or nothing)
          ─▶ module-level createPrincipalServing.serve(request, verified principal)
               └─ build: createComforgeMcpServer (toolset knowledge, trackerReads off, no Tasks, no Apps)
          ─▶ 15 s deadline; the lease is released when the exchange's work has settled
```

The adoption contract of the modernization report, step by step:

| Contract | Done |
|---|---|
| Pin the release and the server SDK; drop SDK v1 | `@comforge/mcp` 0.16.0 and `@modelcontextprotocol/server` 2.5.0 exact; SDK 1.32.2 only as a test client (development dependency) |
| Every check in front; one module-level `createPrincipalServing({ build })`; `serve(request, principal)` with the verified principal; no SDK wiring | yes. The per-request context (audit id, environment, bindings) is keyed by the principal object `handleMcp` creates, which the package hands to `build`; a client cannot produce one |
| `toolset: "knowledge"`, `trackerReads` unavailable | unchanged |
| `GET` refused or 405 | 405 from the Worker, as before |
| Unit, integration, `hosting:check`; deployment the owner's | below |

Compatibility, as tested in workerd with official clients:

| | 2026-07-28 (SDK v2 client, pinned) | 2025 (SDK v2 client) | 2025 (SDK v1 client) | raw HTTP |
|---|---|---|---|---|
| Era | `modern` | `legacy` | 2025 | `initialize` echoes 2024-11-05 to 2025-11-25, anything else gets 2025-11-25 |
| Tools | the four knowledge tools | same | same | same |
| status, search, get | ok | ok | ok | ok |
| Another repository | `repository-not-served` | same | same | same |
| A publishing tool | `-32602`, not listed, never run | same | same | same |
| Tasks, UI extension, `ui://` resources | none | none | none | none |
| Answer | JSON | SSE, one result | SSE, one result | SSE for 2025-era requests |

Over 2025-era HTTP every answer is now an SSE stream with one result; clients must accept both,
and the official ones do. Known limits that remain: a 2025-era cancellation over HTTP is not
honoured (the SDK's), and a 2026-07-28 client that closes its stream does not stop the read, which
still holds its lease until it finishes.

One observable change for existing 2025-era clients: a call to a tool that is not listed (any
write, GitHub or execution tool) was a tool result with `isError` and is now the JSON-RPC error
`-32602`. Nothing runs in either case.

## Bundle

The package loads its review dashboard View with a dynamic import, and esbuild without splitting
inlines it. Splitting was not taken: it still uploads the module and would turn the deployment's
one-file artifact, checksum and readback into several. `build.ts` instead resolves that one import
to a module that refuses to load, because Apps are off. The build fails if the pinned package no
longer has the View or the build never meets its import, and the bundle test checks the View is
absent. No public API changed and nothing replaces the official Apps bridge; a host that turns
Apps on needs the View and must not use this exclusion.

| Worker bundle, same snapshot | bytes | gzip |
|---|---|---|
| base: 0.12.2, SDK 1.32.2 | 4,186,866 | 1,025,051 |
| 0.16.0 with the View | 4,587,527 | — |
| 0.16.0, View excluded (this change) | 4,160,491 | 1,034,844 |

## Benchmarks

Same snapshot (140 documents at this branch), same workerd (`wrangler dev --local` 4.171.0) and
machine, three fresh runs per build, alternating. Local runtime, not the Cloudflare network; no
production performance is claimed (`benchmarks.json`).

| Median of 3 runs | base (0.12.2) | candidate (0.16.0) |
|---|---|---|
| Frozen evaluation cases (`evaluation/queries.json`), structured answers | — | identical to base in every case and run |
| Search, 80 warm calls: p50 / p95 (ms) | 17.98 / 23.62 | 17.51 / 22.84 |
| Get, 80 warm calls: p50 (ms) | 4.86 | 4.46 |
| Cold snapshot import, first read (ms) | 181.3 | 183.7 |
| First read after a runtime restart (ms) | 58.5 | 52.6 |
| 16 concurrent searches, 4 principals (ms) | 152.4 | 145.7 |
| 2025 `initialize` / `tools/list` (bytes) | 896 / 6,544 JSON | 922 / 6,449 SSE |
| 2026-07-28 `server/discover` / `tools/list` (bytes) | refused (negotiation fails) | 1,016 / 6,571 |
| Refusals: no token, bad token, `GET`, `DELETE`, foreign Origin, other repository | 401, 401, 405, 405, 403, not served | identical |

No regression was observed: answers are identical and latency stays within run-to-run spread.
Three runs a side is too few for a firm p95, and there is no base for 2026-07-28 latency. Transport bytes are not token
savings and none are claimed. Not measured here: resident memory. The benchmark's probe found no
`workerd` process and read zero, so it is not reported. Retention under the same composition is
bounded by the package's workerd test (`tests/mcp/workerRuntime.test.ts`, 3,000 2025-era
requests), which this change does not alter. The Worker's own rate limit (60 messages a minute per
principal) keeps a Worker-level soak below that size.

## Freshness

`unknown` in production now has a proven cause: the Worker has no `GITHUB_READ_TOKEN` secret. Its
three secrets are `AUDIT_PEPPER`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (names read with
the owner's Wrangler login; values are never returned). Without it, every lookup is anonymous, from
Cloudflare's shared addresses, within GitHub's 60 an hour per address.

Ruled out:
- a stale build: the active version is the CI activation of the then-current `main`;
- an upstream failure: the Worker's exact request answers 200 with the head of `main`.

Not observed: the reason code of a production lookup. That needs a signed-in read with
`wrangler tail` running, and only an allowlisted person can sign in
(`freshness-diagnostics.json`).

`src/freshness.ts` was reviewed and is unchanged. It keeps `unknown` on every failed lookup and
never serves a head past its minute. It shares one lookup and backs off to 5 minutes, and it logs
a closed set of keys. The 900 s gate and every other threshold are unchanged.

## Review

Two independent read-only reviewers (subscription subagents, the explorer role), one for
security, transport and freshness, one for contracts, performance and documentation. The first
attempt could not read the initiative checkout (the role reads the primary checkout only) and
reported nothing; the role was not widened. The second attempt got the base from the primary
checkout and the changed code pasted into the brief, without this report's conclusions. Neither
found a high-severity issue.

| Review | Finding | Done |
|---|---|---|
| security, low | an error thrown by the serving path left `handleMcp` as the runtime's 500, without `no-store` | caught: the host's fixed 500 with `no-store` |
| security, low | the body is read before the limiter, so an allowlisted principal's slow upload is outside the concurrency bound | kept: the weight needs the body; it is bounded to 64 KB, after authentication and the allowlist |
| security, info | a batch larger than the bound was told `retry-after: 1` | no `retry-after` for a batch that can never be served; tested |
| security, info | the forwarded request kept the original `content-length` for a re-encoded body | dropped; the length is the body's |
| security, low | a stuck exchange's lease expires after 30 s while its work may run on | kept: the read's own deadline is 15 s and Workers bounds `waitUntil` |
| security, low | the View exclusion is tied to the package's import specifier | kept: it fails the build, not the Worker |
| contracts, medium | the weight must be capped and validated | already so: all or nothing against the remaining budget, anything but a positive integer counts as 1; unit tests |
| contracts, medium | the unlisted-tool error changed for 2025-era clients | documented here and in the Worker README |
| contracts, low | no proof that no SDK v1 code ships | bundle test: no `@modelcontextprotocol/sdk` module, `@modelcontextprotocol/server` present |
| contracts, low | "parity" overstates three runs | reworded |
| contracts, medium | decision 0009 still says SDK 1.32.2 | kept: 0009 is superseded and describes its time |
| contracts, low | the body is parsed three times, the answer copied twice | kept: 64 KB in, 512 KB out, negligible next to the read |

## Owner actions

1. **Merge** after review; CI's main-only `knowledge-deploy` job then activates the merge commit.
2. **Freshness token.** Create a fine-grained token for this repository only, Contents: read, and
   set it with `wrangler secret put GITHUB_READ_TOKEN --env production`
   ([runbook step 4](../../apps/knowledge-mcp/README.md#operator-runbook-owner-only)).
3. **Smoke test after activation**, recording each output:
   - the deployment record says `activated`, with the merge commit as tag and `indexedHead`;
   - `/health` answers `ok`; an anonymous `POST /mcp` answers 401 with the challenge;
   - signed in, a 2026-07-28 client (for example `@modelcontextprotocol/client` 2.5.0 pinned to
     it) and a 2025-era client list the four tools;
   - a search for `self-adoption-002` returns this report; a call to a publishing tool is refused;
   - `comforge_knowledge_status` says `snapshot`, with `referenceHead` and `indexedHead` equal to
     the head of `main` (after step 2);
   - one `knowledge-freshness` log line, with `token: present`.
4. **Rollback**: activate version `875d768e…` (`2cf4a63`, the Worker on `@comforge/mcp` 0.12.2)
   with `wrangler versions deploy`, or revert the merge. Package pins: `@comforge/mcp` 0.12.2 and
   `@modelcontextprotocol/sdk` 1.32.2 in `apps/knowledge-mcp`.

## Validation

On the tested head: `bun run lint`, `bun run typecheck`, `bun run validate`, `bun run test`; in
`apps/knowledge-mcp`, CI's sequence (`bun install --frozen-lockfile`, `typecheck`, `test`,
`snapshot`, `build`, `hosting:check`, `test:integration`): 87 unit and 46 workerd tests. The
benchmark used a disposable script outside the repository; only its results are kept.

## Limits

- Not deployed, so nothing here describes production on 0.16.0. Every Worker result is from
  local workerd.
- No real client was shown to use Tasks or Apps natively. Both are off in the Worker.
- The freshness reason code in production is unobserved (above).
- Resident memory of the Worker was not measured (above).
- The View exclusion depends on the package's internal file name; it fails the build, not the
  Worker, when that changes.
