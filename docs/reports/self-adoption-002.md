# Self-adoption 002: MCP 0.16.0 in the published harness and the hosted knowledge Worker (issue #151)

Comforge's own adoption of the MCP modernization ([mcp-modernization-001](mcp-modernization-001.md),
#149, pull request #150). The published `@comforge/mcp` 0.16.0 already governed this repository
through the harness; this initiative moves the hosted knowledge Worker (`apps/knowledge-mcp`) from
`@comforge/mcp` 0.12.2 on `@modelcontextprotocol/sdk` 1.32.2 to 0.16.0 on
`@modelcontextprotocol/server` 2.5.0. It serves MCP 2026-07-28 and the 2025 revisions with the
same four read-only tools. It also fixes two limiter defects found on the way, leaves the unused
Apps View out of the Worker bundle, and narrows down the `unknown` freshness. A revision round
answered the advisory review of pull request #156 ([revision](#revision-the-advisory-review)) and
added the homepage phase the owner requested on #151 ([homepage](#homepage-what-mcp-adds)).
Specification: issue #151, executed at the owner's request.
Base: `b818cfb`. Tested head: the head this report is committed in. Raw results:
`evidence/self-adoption-002/`.

| State | Worker on `@comforge/mcp` 0.16.0 |
|---|---|
| candidate | yes: this branch; every Worker gate passes on its head |
| merged | no: the owner's decision |
| published | not applicable: the Worker is never published; `@comforge/mcp` 0.16.0 is (below) |
| adopted | harness, both examples and the Worker source pin 0.16.0 |
| deployed | no: production is version `b62d83d0…` (`b818cfb`, 0.12.2), read at 18:17Z. The main-only knowledge deployment job activates the merge commit; nothing here deploys |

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
| Production | at 10:31Z: version `875d768e…`, 100 %, tag `2cf4a63`, activated by CI run 49261781856. At 18:17Z: version `b62d83d0…`, tag `b818cfb` (the base), activated at 13:24Z by CI run 49292839522, previous `875d768e…`; snapshot 140 documents, 1,164 sections. Both: health 200, anonymous `POST /mcp` 401 with the resource-metadata challenge | `production-readback.json` |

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
| A-6 | — | Freshness was reported `unknown`; `GITHUB_READ_TOKEN` is not a Worker secret, so lookups are anonymous | the absent secret is verified; the cause is a hypothesis ([freshness](#freshness)) |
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

The exchange's lifetime, after the revision:
- **What `serve` waits for.** The published `createPrincipalServing` reads the whole answer into
  memory and waits for every tool call it started (`onCall`) before it resolves, also after the
  client went away (`dist/perRequest.js`). The Worker's later `arrayBuffer()` copies a buffer
  already read, so the 15 s deadline and the 512 KB bound cover the work and the answer.
- **The lease.** Its release is registered with `waitUntil` right after it is acquired and runs
  once, when `serve` has settled: after the answer, after a 504 while the read still runs, or
  after a disconnect. Before, it was registered in `finally`, which a cancelled handler might
  never reach; the lease would then have waited for its 30 s expiry.
- **Bodyless answers.** A notification gets a 202 without a body, in both eras. The Worker now
  rebuilds an empty answer, or a 204, 205 or 304, without a body; Fetch refuses a body for those,
  which would have become the host's 500. The SDK's only 204 is its OAuth metadata `OPTIONS`
  answer, which never reaches `/mcp`, so this is hardening (`src/answer.ts`, unit-tested).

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
principal) keeps a Worker-level soak below that size. Memory is deferred, not measured: `wrangler
dev` exposes no per-isolate figure, and the process's resident size would mix wrangler's own;
production metrics need the owner's account.

## Freshness

Verified, and only this: the production Worker has no `GITHUB_READ_TOKEN` secret, at both reads
(before 13:24Z and at 18:17Z). Its secrets are `AUDIT_PEPPER`, `GITHUB_CLIENT_ID` and
`GITHUB_CLIENT_SECRET`, read as names with the owner's Wrangler login; values are never returned.
So every freshness lookup is anonymous.

Observed later: at 17:55Z the advisory review read the hosted status as `snapshot`, with
`indexedHead` and `referenceHead` both `b818cfb`, 140 documents and 1,164 sections. That is the
version CI activated at 13:24Z, whose snapshot is the head of `main`. Anonymous lookups therefore
do succeed, at least some of the time. This initiative holds no session for the host and did not
re-read the status itself (`freshness-diagnostics.json`).

Hypothesis, not proven: the earlier `unknown` came from anonymous lookups refused under GitHub's
limit of 60 an hour per address, from Cloudflare's shared addresses. No production lookup's reason
code was observed.

Ruled out:
- a stale build: each active version is the CI activation of the then-current `main`;
- an upstream failure: the Worker's exact request answers 200 with the head of `main`.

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

## Revision: the advisory review

The advisory review of pull request #156 at `9b20433` recommended a revision. Each finding and what
was done:

| # | Finding | Done |
|---|---|---|
| M1 | Linux Node 24 tests and the CI gate failed | Read the job log. From 15:02:27 a `bun` child running the installed validation CLI hung with no output, and from then on every test that spawned a process timed out (26 cases in 11 unrelated files: validation tarball, agent hooks, architecture engine, role guard, security policy). The job then hit its 30-minute limit and the gate failed on the missing job. The same head passed the other five test jobs, Node 22 and 26 on Linux included, in 2.5 to 7 minutes. None of those tests reads anything this branch changes, and they ran with `apps/**` excluded. The first stalled files pass locally at the head (51 tests). No test or gate was changed. The revision's push reruns CI; its result is recorded on the pull request |
| M2 | Deadline and lease coverage depends on the adapter's contract | Read the published adapter: `serve` resolves only after the whole answer is read and every tool call has settled ([the exchange's lifetime](#the-worker-on-sdk-v2)). The release is now registered at acquisition, once. New workerd cases, with a test-only gate on snapshot reads and per-principal lease counts: a delayed read holds its lease until it ends and releases it exactly once; past the deadline the answer is 504 while the read still holds its lease, freed once when it ends; a client disconnect frees nothing early; notification-only requests get a bodyless 202 in both eras. The previous code passes the four cases as well in local workerd: they pin a contract that held, and the earlier registration guards against a cancelled handler, which local workerd does not reproduce. A null body status is unit-tested |
| M3 | Batch tests depend on earlier cases | Every case that spends a window or holds a slot has a principal of its own (test users 1004–1030) and seeds the control state it needs. New: the full 60-message minute in batches; refused batches spend nothing; a batch that does not fit the rest of the minute is refused whole. The touched cases pass run alone (`-t`) and in the full suite. While making them pass alone, two cases from the first round turned out to depend on the order too (interoperability, protocol negotiation); fixed the same way |
| M4 | The freshness cause was overstated | [Freshness](#freshness) now separates the verified absent secret from the hypothesis, and records the later status and the 13:24Z activation. The token is optional until a log line shows `rate_limited` ([owner actions](#owner-actions)) |
| L1 | The View exclusion couples the Worker to the package's file layout | Kept, with its build failure and bundle test. Upstream proposal, not implemented here: a supported way to leave Apps out of a bundle (an Apps-free entry point, or a build-time exclusion the package documents) |
| L2 | The body is read before the limiter | Kept and assessed. The read comes after authentication and the allowlist, and is bounded to 64 KB. Waiting on a slow upload spends no CPU time, and Cloudflare's front end bounds how long a request body may take. Residual risk: an allowlisted principal can hold a few isolates waiting. Upstream opportunity: a weighted admission and deadline helper next to `createPrincipalServing`, so hosts do not repeat it |
| L3 | The memory probe read zero | Deferred as unmeasured ([benchmarks](#benchmarks)); no memory figure is reported |

## Homepage: what MCP adds

The owner asked on #151 for the MCP server's value to be visible on the homepage, within the
existing design. Design inputs: four SVG concept wireframes, a copy and placement brief, a claim
matrix and an acceptance list, attached to #151 and verified on pull.

**Placement.** Two options from the brief were compared. A new chapter would repeat the four-layer
taxonomy and push the lifecycle down. Links added to the existing capability rows would bury the
opt-in limits. The change instead adds a module at the end of "How it fits together"
(`#capabilities`, anchor `#mcp`), after the proof strip. It is a heading inside the section, not
a chapter. It reuses the page's hairline list, type scale and link rows: no new component, glyph,
motion or dependency. The hero, the single primary action, the evidence band, the lifecycle, the
eight capabilities, the four layers and every anchor are unchanged. The copy lives in
`utils/homepage.ts` (`MCP`), and the homepage rules in `docs/contributing/website-frontend.md`
name it.

**Copy.** Four uses, each linked to the reference section that qualifies it. The shipped uses come
first: connect your agents, review with evidence, build it into your own server. The two opt-in
extensions share one item that carries their caveat. A boundary line follows, linking known
limitations and the client trials. No version, protocol date or figure is typed into the copy (a
unit test refuses one).

| Claim on the page | Source | Boundary kept |
|---|---|---|
| Local, or HTTP behind your own sign-in | `docs/reference/mcp.md#transports` | the host authenticates |
| Older and newer MCP clients see the same tools | `mcp.md#protocol-eras`; [mcp-modernization-001](mcp-modernization-001.md) | per protocol era; a host may refuse the older with `legacy: "reject"` (in the linked reference) |
| Pull requests, check runs, advisory reviews and verified artifacts as tool results | `mcp.md#tools` | profile checks on every call |
| A library as well as a server; a write still needs the repository's authorization | `mcp.md#programmatic-entry-points`, `#security-model` | the host's sign-in and quotas decide who connects and with which profile, not what a write may do |
| Review Dashboard (`--apps`), Tasks (`--tasks`), both off by default | `mcp.md#mcp-apps`, `#tasks` | Tasks need a host that may run checks and a 2026-07-28 client that declares them |
| No client tried has used either; verified with the official libraries, the dashboard also in a browser | mcp-modernization-001, M3 client matrix; known limitations | no claim of support in any named client |
| No tool takes a command from the caller; not a sandbox | `mcp.md#limits`, `#security-model`; known limitations | the repository's own checks run as the user, or in the host's isolation |

**Measured**, the same static build served locally before and after, Chromium, reduced motion:

| | before | after |
|---|---|---|
| Homepage document, gzip (ceiling 35,000 B) | 17,668 B | 18,562 B |
| All client JavaScript, gzip (ceiling 900,000 B) | 611,825 B | 612,765 B |
| Largest chunk, gzip (ceiling 250,000 B) | 184,329 B | 184,333 B |
| Page height at 320 / 390 / 1440 px | 16,068 / 14,436 / 8,769 | 17,370 / 15,614 / 9,373 |
| Horizontal overflow, 320–1440 px, both themes | none | none |
| Layout shift (CLS), all widths and themes | 0 | 0 |
| Requests to other hosts | none | none |

LCP stayed between 52 and 100 ms across the runs on both builds, which is local run-to-run noise, not a
measured change. The module adds 604 px at 1,440 px and 1,302 px at 320 px.

**Review.** Blind readers (subscription subagents) read the rendered text only and answered the
acceptance questions. A claim auditor checked each sentence against the docs. Each round changed
the copy:

| Round | Found | Changed |
|---|---|---|
| reader 1 | jargon ("Streamable HTTP", "2025 protocol revisions", "reference host"); "serve it from your own server" unclear; how to opt in missing | plain words; the flags named; "build it into your own server, a library as well as a server" |
| claim audit | Tasks are not only local; their condition omitted the 2026-07-28 declaration; "your policy decides who may call which tool" overstated the host; "runs no arbitrary remote commands" was ambiguous; the compatibility table was a weak target; known limitations still said "no MCP Apps UI" | each reworded to the reference's own terms; the boundary links the client trials; the stale line removed |
| reader 2 | all eight answers right; two of four uses advertised untried extensions | shipped uses first; the extensions in one opt-in item with the caveat |
| reader 3 | all eight answers right; still dense with protocol terms ("profile", "host", "newest protocol"); "wherever your agents work" read as broad next to an untested client in the strip | the opt-in item in plain words ("two extras, off by default", "a long check runs in the background"); the heading is the owner's brief and stays |

First-impression clarity, as the readers rated the section: 2.5, 2.5 and 2 of 5. They still found
it dense with protocol terms, and the page does not say which clients render Apps. Both are deliberate limits: the section links the reference rather than
repeating it, and no client has been shown to render Apps.

## Owner actions

1. **Merge** after review; CI's main-only `knowledge-deploy` job then activates the merge commit.
2. **Freshness, optional.** When a signed-in status reads `unknown`, read the
   `knowledge-freshness` log line (`wrangler tail --env production --search knowledge-freshness`).
   If its reason is `rate_limited`, create a fine-grained token for this repository only,
   Contents: read, and set it with `wrangler secret put GITHUB_READ_TOKEN --env production`
   ([runbook step 4](../../apps/knowledge-mcp/README.md#operator-runbook-owner-only)).
3. **Smoke test after activation**, recording each output:
   - the deployment record says `activated`, with the merge commit as tag and `indexedHead`;
   - `/health` answers `ok`; an anonymous `POST /mcp` answers 401 with the challenge;
   - signed in, a 2026-07-28 client (for example `@modelcontextprotocol/client` 2.5.0 pinned to
     it) and a 2025-era client list the four tools;
   - a search for `self-adoption-002` returns this report; a call to a publishing tool is refused;
   - `comforge_knowledge_status` says `snapshot`, with `referenceHead` and `indexedHead` equal to
     the head of `main`, or `unknown` with its reason in the log (step 2).
4. **Rollback**: activate the version that is active before the merge, read again then: at
   18:17Z it was `b62d83d0…` (`b818cfb`, the Worker on `@comforge/mcp` 0.12.2). Use
   `wrangler versions deploy`, or revert the merge. Package pins: `@comforge/mcp` 0.12.2 and
   `@modelcontextprotocol/sdk` 1.32.2 in `apps/knowledge-mcp`.

## Validation

On the tested head: `bun run lint`, `bun run typecheck`, `bun run validate`, `bun run test`; in
`apps/knowledge-mcp`, CI's sequence (`bun install --frozen-lockfile`, `typecheck`, `test`,
`snapshot`, `build`, `hosting:check`, `test:integration`): 89 unit and 51 workerd tests; in
`apps/website`, `sync:check`, `check:design`, `test` (227), `typecheck`, `generate`,
`check:output` and `test:e2e` (203 passed, 14 skipped as before). The benchmark and the page
captures used disposable scripts outside the repository; only their results are kept, and no
screenshot is committed.

## Limits

- Not deployed, so nothing here describes production on 0.16.0. Every Worker result is from
  local workerd.
- No real client was shown to use Tasks or Apps natively. Both are off in the Worker, and the
  homepage says so.
- The Linux Node 24 stall (M1) was not reproduced; its cause is not known beyond the log.
- The freshness reason code in production is unobserved (above).
- Resident memory of the Worker was not measured (above).
- The View exclusion depends on the package's internal file name; it fails the build, not the
  Worker, when that changes.
