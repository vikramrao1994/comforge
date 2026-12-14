# MCP follow-up 001: portable HTTP serving, host tools as tasks, the knowledge explorer (issue #158)

One initiative for three requests made against `@comforge/mcp` 0.16.0:

- #155: `createPrincipalServing` answered 405 to every call under `next start` on Bun.
- #153: a host could not offer its own tools as MCP Tasks.
- #154: the knowledge tools had no View.

All three are implemented in one candidate for `@comforge/mcp` 0.17.0. The release planner chose
0.17.0 from the registry's 0.16.0 and three minor intents. Specification: issue #158, executed at
the owner's request; #153, #154 and #155 stay open until the owner closes them.
Base: `efa671b`. Tested head: the head this report is committed in.

| State | `@comforge/mcp` 0.17.0 (candidate) |
|---|---|
| candidate | yes: this branch |
| merged | no: the owner's decision |
| published | no: after merge, through the trusted release workflow and its protected environment |
| adopted | no: the harness, examples and hosted Worker adopt only the published, read-back release, in a later pull request under #158 |
| deployed | not applicable: nothing here deploys |

## Audit

- **Baseline.** npm lists `@comforge/mcp` 0.13.0 to 0.16.0; `latest` is 0.16.0, which this
  repository's harness and hosted Worker pin. Its source matches main at `efa671b`: the planner
  finds no library change since the 0.16.0 source except this branch. Its runtime dependency is
  `@modelcontextprotocol/server` 2.5.0, and its Apps View uses `@modelcontextprotocol/ext-apps`
  2.0.4.
- **#151 and pull request #156** (self-adoption 002) are merged. Their only overlap with this
  initiative is the Worker's exclusion of the unused View from its bundle. That exclusion resolved
  a private file path. This initiative gives it a public entry point to resolve instead. The Worker
  adopts that entry point after publication.
- **#157** (dispatcher) is not touched: no dispatcher, no remote execution.
- **#155, observed versus assumed.** The report saw 405 on every authenticated POST under
  `next start` on Bun, with 0.16.0. Its diagnosis was that the route's request is not Bun's own
  `Request`. A later downstream note added a foreign body and signal, a framework signal that
  aborts early (unproven), and two copies of the SDK in one bundle (a 500 on every 2026-07-28
  request, reproduced on a local production build). This audit reproduced the 405 on a
  production-shaped build ([transport](#transport-155)) and found a cause that differs from the
  diagnosis.

## Transport (#155)

The copy `new Request(request, { signal })` is the defect. On Bun, an object that is not a real
`Request` becomes a bodiless `GET`. Node throws for the same object, and both runtimes refuse a
foreign signal (reproduced in a script). The fix comes in two steps.

1. **A request is native only by its brand.** Under `next start` on Bun the route's request
   passes `instanceof Request`: it has `Request.prototype` in its chain. But Bun's own `method`
   getter refuses it, and Bun copies it as a `GET`. A first fix that tested `instanceof` still
   answered 405 in the production-shaped build. The second fix checks the brand.
2. **Anything else is rebuilt from this runtime's types.**
   - The URL, method and headers are copied, without `Content-Length` or `Transfer-Encoding`.
   - For a method with a body, the body's bytes are read through its reader, within
     `maxBodyBytes`. A declared length over the bound is 413 before anything is read, more bytes
     than the bound is 413, and a read failure is 400. These are the SDK's own answers.
   - Its signal is followed, whatever its class, and its listener is removed afterwards.
     `serve(request, principal, { signal: null })` follows none.

A server whose `build` returns another SDK copy's `McpServer` is now refused with a 500 that
names the cause. The 0.16.0 failure was a TypeError inside the SDK, on 2026-07-28 requests only.
This guard detects the hazard. It does not make two SDK copies work. The bundling contract in the
MCP reference says to keep one copy.

| Check | 0.16.0 | candidate |
|---|---|---|
| `next build` (standalone) and `bun .next/standalone/server.js`, 2025 client: list and call | 405 | 200 (202 for the notification) |
| the same, 2026-07-28 client | 405 | 200 |
| the same build, oversize body, then `GET` | not reached | 413, then 405 |
| the same build under `node server.js`, both eras | (not run) | call succeeds |
| packed tarball under Node and Bun: a structural foreign request | Node throws, Bun 405 | 200 |
| workerd (`wrangler dev --local`), the hosted Worker's composition, both eras (`tests/mcp/workerRuntime.test.ts`) | passes | passes |

Regression tests (`packages/mcp/test/perRequest.test.ts`, 19) send native, structural,
cross-realm (`node:vm`) and unbranded requests through real SDK clients in both eras. They also
cover:

- delayed and chunked bodies, and a stale or missing length;
- GET and DELETE, and a notification;
- both 413 cases, an unreadable body and a consumed body;
- signal cleanup, an aborted caller signal, and `signal: null`;
- 16 concurrent principals, a relative URL, and a foreign SDK copy.

Everything but the native cases failed before the change. The Next.js build is a disposable
reproduction (Next.js 16.5.1, Bun 1.4.1, Node 26.3.0); it is not kept in the repository.

A host that rebuilt the request itself as a workaround can drop that once it runs a verified
0.17.0. Until then it should keep the workaround: nothing here is published.

## Host tools as tasks (#153)

`hostTasksExtension({ tasks, principal, tools })` is for a host that composes with
`registerComforgeTools`. The `taskTools` option on `createComforgeMcpServer` does the same. Either
one offers a closed allowlist of the host's own registered tools as tasks. They reuse the existing
task store, exclusive admission, limits, lease, timeout, retention, lost-worker rule and
finished-result-wins rule. Nothing about native `comforge_verify` and `comforge_tdd` tasks
changes. `TaskHost` keeps its required worker.

| Requirement | Where it holds |
|---|---|
| allowlist of registered host tools; never `comforge_*` | `checkTaskTools`; tool must be registered (`toolInputSchemaJson`), else the ordinary call |
| input digest over parsed input plus host binding; revision read at submission and claim | `submitHost`; `revision-moved` before the handler runs |
| authorization at submission, claim, every `tasks/get` and `tasks/cancel` | `authorized`; a revoked principal sees `unknown task` |
| quota shared with the synchronous path, charged once per created task, inside admission | `quota.charge` in `store.exclusive`; a join is not charged; `refund` only when refused at claim |
| only the identical call joins | principal, tool, input, binding and revision in the digest |
| no stored input; bounded host reference | the record holds digest, revision, reference (≤ 512 characters) and whether the handler started |
| cooperative abort; the finished result wins | `run(job, signal)`; a result returned after abort is `completed` |
| lost costful call never replayed | `outcome-unknown` after a costful handler started, `worker-lost` before; retry is a new task |
| synchronous fallback | 2025 era, an undeclared extension, no `tasks`, or an input `parse` rejects |

New codes: `task-unauthorized`, `quota-exceeded`, `revision-moved`, `outcome-unknown`,
`task-failed`. The record schema stays `comforge-mcp-task/v1`, with two optional fields. Tests
(`packages/mcp/test/hostTasks.test.ts`, 15) run over real 2026-07-28 wire, in process and through
`createPrincipalServing`. The host under test is a fake with two costful tools: no provider, no
write. The quota's atomicity across a host's own instances is the host's to provide. Revocation
cannot recall a started call (documented).

## Knowledge explorer (#154)

`apps: { knowledgeExplorer: true }` names `ui://comforge/knowledge-explorer` on the three
knowledge reads. It is independent of the review dashboard, and it is offered only where all
three reads are listed.

- **What it shows:** the freshness and retrieval mode as reported, results in the search's own
  order, and sections with path, lines, commit and digest citations. It marks expired sections,
  and marks non-evidence states as not evidence. Related documents come only from a ticket search.
- **Sharing:** evidence reaches the model only when the person selects sections and presses
  Share. At most 5 sections of 2,000 characters are shared, each labelled untrusted and cited.
- **No network:** it opens no link and fetches nothing.
- **Visibility:** with both Views on, the reads of either View are visible to the app. Visibility
  is per tool, so the host cannot tell the Views apart; each View's code calls only its own reads.

The Chromium check (`tooling/apps/explorerCheck.ts`) runs through the official AppBridge host in
light and dark, at desktop and narrow widths, using only the keyboard, with axe. It covers hostile
text, `empty`, `behind`, `unavailable` and `expired` fixtures, and reduced motion. It found two
defects, both fixed:
- A `<form>`: a sandbox without `allow-forms` blocks its submission, Enter included, so the
  search never ran.
- A focus move on the opening render: it needs user activation.

The wire tests (`packages/mcp/test/knowledgeExplorer.test.ts`) cover:
- listing per principal, and model-only marking;
- the union of reads, and cross-repository denial;
- visibility enforced by the host, and sharing.

Retrieval is unchanged: this branch does not touch `@comforge/knowledge`. The downstream 30-query
knowledge benchmark is not in this repository and was not replayed. No parity is claimed for it.

## Packaging

Each View is a generated module and a public entry point: `@comforge/mcp/views/review-dashboard`
and `@comforge/mcp/views/knowledge-explorer`. The package loads each by that name, only when its
resource is read. A one-file bundle can leave a View out by its public specifier. Under Node and
Bun, the packed tarball resolves both entry points through the package's self-reference.

| esbuild one-file bundle of the packed tarball (`tests/mcp/consumerInstall.test.ts`) | bytes |
|---|---|
| with both Views | 2,804,677 |
| both Views left out by their public specifier | 1,945,593 |

`appsExtension()` without options is still the 0.16.0 dashboard. No export was removed. The new
`serve` parameter is optional.

## Benchmarks

One machine (macOS, Bun 1.4.1), in process. No production performance is claimed, and transport
bytes are not token savings.

| Measure | value |
|---|---|
| `serve`, a 2025-era `tools/call`, native request: p50 / p95 (ms, 500 runs) | 0.062 / 0.118 |
| the same, rebuilt foreign request | 0.049 / 0.083 |
| knowledge toolset `tools/list`, Apps off: 2025 / 2026-07-28 (bytes) | 6,447 / 6,571 |
| the same, explorer on | 6,928 / 7,052 |

Not measured: resident memory, cold start of a Worker with each View, and task admission under
load. The task tests bound admission and limits; they do not time them.

## Verification

- `bun run lint`, `bun run typecheck`, and the `@comforge/mcp` suite in both eras (342 each),
  plus stdio. `bun run test:mcp-view` covers both Views in Chromium. The consumer-install test
  runs the packed tarball under Node and Bun. The workerd test also passes.
- `bun run validate` and `bun run test` pass in full: CLI 918, MCP 342 in each era, the other
  packages 1,259, stdio 7, repository 703 and benchmarks 71, with no failures. `comforge verify`
  records the head.
- Independent review: [below](#independent-review).
- Clients: no named agent client was driven against the candidate. The official SDK clients and
  the official AppBridge are the reference hosts. No client is claimed to render the explorer or
  to use host tasks.

## Independent review

Four blind, read-only reviewers were briefed with the area and the code, not with conclusions.
They covered transport, host tasks, the View, and packaging and release. Their role may read only
the primary checkout. The first run found the branch only in the initiative's worktree and read
nothing. Its reports said so, and none was counted. The reviews ran again on the pushed head
`d85edef`. Every finding below was checked against the code. The revision fixes each one it marks
fixed, with a test that fails on the previous code except where noted.

| Area | Finding | Disposition |
|---|---|---|
| transport | a stalled foreign body never ends | fixed: each read races the exchange signal, and the reader is cancelled |
| transport | an `arrayBuffer()`-only body is read past the bound | fixed: read only with a declared length within the bound; 411 otherwise |
| transport | a throwing `cancel` turns a 413 into a 400 | fixed |
| transport | a method Fetch refuses throws out of `serve` | fixed: a 405 envelope (the test passed before too: Bun accepts these methods) |
| transport | hop-by-hop headers and `Content-Encoding` reach the copy | fixed |
| transport | a 204, 205 or 304 answer with a body object throws | fixed (it was already in 0.16.0); no test, because the SDK produces no such answer |
| packaging | the SDK-copy guard refused 2025 requests that 0.16.0 served | fixed: only a failure is named; tested with a real second copy of the SDK |
| packaging | `maxBodyBytes` validation stricter than 0.16.0 | fixed: the SDK's own rule |
| packaging | `ServeOptions` not exported | fixed |
| packaging | `TaskRecord.tool` widened to `string` | kept; stated in the release intent |
| packaging | self-reference with two installed versions unverified | verified: a hoisted copy without the entry point, the candidate nested under a host; Node and Bun both load the View from the nested copy |
| packaging | Next.js and webpack resolution of the self-reference untested | verified in revision 2: a standalone Next.js build with each View configuration ([below](#revision-2-the-advisory-review-at-be53628)) |
| packaging | README and `llms.txt` do not mention 0.17.0 | fixed |
| host tasks | a synchronously throwing refund leaves the task working, with an unhandled rejection | fixed |
| host tasks | a task cancelled before its claim is charged | fixed: refunded; it is never marked started |
| host tasks | a failing or oversized hook reads as a store outage | fixed: `task-failed` refusal, nothing charged |
| host tasks | a handler result is stored without a bound | fixed: over 1,000,000 JSON characters fails the task |
| host tasks | a slow `charge` holds admission; a throwing charge or a lost task before claim is not refunded | documented |
| View | shared text can break out of its quotation through a newline or `>>>` | fixed: one JSON object per section |
| View | hidden and tag characters reach the model unseen | fixed: a wider set, shown and shared as code points |
| View | the 2,000-character cut is invisible and splits surrogates | fixed: cut by code point, shown in the Evidence list |
| View | the opening render can overwrite a newer search | fixed: generation guard |
| View | freshness of sections and of the share is stale or missing | fixed: each section carries the freshness its read returned |
| View | Remove loses focus; repeated announcements are silent | fixed |
| View | a section read lands after a newer search | fixed |
| View | an opened document reads sections with no ids | fixed: reads the document whole, within the bound |
| View | the related search leaves the old query in the box | fixed |
| View | a re-read section with new content keeps the old selection | fixed: the selection key includes the digest |
| View | a document's own guillemets forge matches | fixed: only the search's terms are marked |
| View | the explorer could reach reads of a dashboard that is not offered | fixed defensively; no tested configuration lists those reads without `comforge_pr` |

The View fixes are checked in Chromium. The browser check now asserts that the shared text parses
as one JSON object per section, and that a planted tag character arrives as `[U+E0041]`.

## Revision 2: the advisory review at `be53628`

The owner asked to execute the advisory review of #159 at `be53628` (verdict: revision
recommended). The review is advisory; the owner's request authorizes the work. Each finding was
checked against the code and the CI logs.

**H1, CI.** Three checks failed at `be53628`; their logs gave the causes.
- *Release rehearsal:* the planner refused three commits that changed `@comforge/mcp` without an
  intent of their own. That rule is right. A new intent covers them, and the committed intents are
  unchanged. The rehearsal now passes locally for every package: the candidate `@comforge/mcp` 0.17.0
  tarball is packed, read back from a fake registry with integrity and provenance, and a
  substituted tarball is refused.
- *Knowledge MCP host:* the Worker's build test asserted that the bundle never contains the names
  `REVIEW_DASHBOARD_SHA256` and "Generated by tooling/apps/buildViews.ts". The Worker bundles a
  knowledge snapshot of these docs, and the regenerated API inventory names the public View
  entry points. The test now asserts the View's code (the constant's assignment and the View's
  own `<title>`), which only a bundled View contains, so it is no weaker. The generator documents
  each export. The Worker's 89 unit tests pass locally.
- *CI gate:* failed because those two did.

**M1, a handler that does not stop.** A host handler runs in this process. It can be asked to
stop but not forced.
- A handler still running past the second time limit is given up: `outcome-unknown` if it is
  costful, `task-timeout` or `task-stopped` otherwise.
- Until it ends, it keeps its slot under a renewed claim, and retention keeps its record.
- What it returns late is not kept.
- Shutdown does not wait for it. A lapsed claim (the process is gone) frees the slot.
- Tests cover never settling, a late result and a late error, a non-costful handler, a cancel
  with a handler that finishes anyway, a crashed owner's record, and shutdown.

**M2, charges.** A host task's record says whether it was charged and whether it was refunded.
- `reconcileHostTaskCharges` gives back charges of tasks whose handler never started. It is
  idempotent by `taskId` and bounded per call. A task whose handler started is never offered.
- Tests cover a crash before and after the started mark, a refund that fails and is retried, a
  store that fails after the charge, and identical concurrent calls charged once.
- The reference states what remains the host's to reconcile. Exactly-once accounting across two
  stores is not claimed.
- The fake costful host stays a generic fixture.

**M3, bundlers with Views on.** The packed candidate is installed into a `next build` standalone
app, served by `server.js`, and driven by the official clients in both eras.

| Apps | under Bun and Node: resources listed and read | app-visible tools |
|---|---|---|
| neither | none; no extension advertised | 12 of 12 |
| dashboard | `review-dashboard` | 4 |
| explorer | `knowledge-explorer` | 3 |
| both | both | 7 |

The traced standalone output carries the package's View modules as files. Each is loaded only
when its resource is read (`@comforge/mcp` stays external, with the SDK external beside it).

| Same fixture (`tests/mcp/fixtures/knowledgeWorker.ts`), workerd conditions, one file | bytes | gzip |
|---|---|---|
| 0.16.0, View bundled | 2,362,461 | 501,964 |
| 0.16.0, View left out (private path, as the Worker does today) | 1,934,535 | 383,218 |
| candidate, both Views bundled | 2,827,045 | 629,082 |
| candidate, Views left out by public specifier | 1,966,665 | 390,489 |

Unpacked package: 775,844 bytes in 40 files at 0.16.0; 1,258,609 bytes in 41 files for the
candidate, nearly all of the difference being the explorer View. The production workaround and
the hosted Worker's published pins stay until release readback and adoption.

**M4, Views share one read boundary.** MCP Apps can mark a tool for Views, not for one View. The
security model, the known limitations and a test now state the boundary: with both Views on,
either View can call the other's reads. A visibility-enforcing host still refuses writes and
unrelated reads, and principal checks apply. No per-View isolation is claimed.

**L1, measurements and clients.** One macOS machine, Bun 1.4.1, in process.

| Measure | memory store | file store |
|---|---|---|
| host task admission p50 / max (ms) | 0.12 / 1.65 | 2.29 / 4.68 |
| refusal over the limit (ms) | 0.63 | 1.0 |
| `tools/list` p50 idle → with 8 tasks working (ms) | 0.12 → 0.05 | 0.12 → 0.07 |

- *View modules:* extension setup takes 0.05 ms and loads no View. The first read of either View
  takes 1.6–1.7 ms (module load); a warm read takes 0.003 ms.
- *Retention:* heap after full collection, 3,000 2025-era calls per batch, grows about 1.15 MB per
  batch on the native path, the rebuilt path and the SDK's own `createMcpHandler` alone (about
  1.17 MB). The growth is in the SDK, or the runtime, not in this package. It is recorded for
  the SDK, not fixed here.
- *Real clients:* Claude Code 2.1.276 and Codex 0.175.0 were pointed, on their own subscription
  logins in a scratch directory, at a probe server that advertises both Apps and Tasks.
  - Both negotiated 2026-07-28 through `server/discover`.
  - Neither declared `io.modelcontextprotocol/ui` or `io.modelcontextprotocol/tasks`. Claude Code
    declared `roots` and `elicitation`; Codex declared `elicitation` and its own `codex/*` entries.
  - So today the explorer is not rendered, and host tools run synchronously, in both.
- *Not done:*
  - OpenCode 2.4.5 was not tried: writing its project config is refused by this repository's
    tool-call policy, which is the owner's to change.
  - The downstream 30-query knowledge benchmark is not in this repository and was not replayed;
    retrieval code is unchanged and no parity is claimed.
  - No Worker deployment was measured.

## Release and adoption (#158 G)

The intents in `release-intents/2026-12-14-mcp-*.json` ask for a minor release of `@comforge/mcp`
alone: 0.16.0 to 0.17.0. No other package changes. After the owner merges:

1. The version pull request, rehearsal, pack and install from tarball, and publication run through
   the trusted workflow and its protected environment.
2. Registry, tarball, tag and provenance readback follow, and the release records are written.
3. A follow-up pull request under #158 then adopts the published 0.17.0:
   - the harness pin;
   - the examples;
   - the hosted Worker, which moves its View exclusion to the public specifier. The Worker stays
     read-only, with Apps off.

#158 stays open until that readback and adoption are recorded, or an owner gate stops them.
Downstream hosts adopt from the published release on their own. For them:
- drop a request-rebuilding workaround only after verifying 0.17.0;
- keep the SDK external wherever `@comforge/mcp` is;
- offer host tools with `hostTasksExtension`;
- turn on the explorer with `apps: { knowledgeExplorer: true }`.
