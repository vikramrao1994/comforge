# Blind review: Performance and public contracts (final)

Reviewed commit `4264d49a6abe520e27e75bca40c5d582b9fee323`. An independent subagent on the owner's subscription (no paid API), read-only, briefed with the scope and files only, not with the author's conclusions. Recorded verbatim; only local paths are replaced by `<checkout>`, `<scratch>` and `<home>`. What was done about each finding: [the report](../../../docs/reports/mcp-modernization-001.md#revision-2-owner-revision-comment-of-2026-12-14).

---

## Review: @comforge/mcp 0.16.0, performance and public contracts (commit 4264d49 against base ca6a918)

**Scope note.** While I was reviewing, the working tree changed with uncommitted edits that I did not review: `docs/reference/mcp.md`, the report, `http.ts` (batch weighting, bounded body read), `tasks.ts` (a store-directory ownership check) and the View sources. Every finding and measurement below is for commit 4264d49. I re-ran all measurements against a `git archive` copy of that commit in the scratchpad, and they matched the earlier runs. Some of the uncommitted edits may already address items here.

Measurements were taken with Node 26.3.0 on macOS arm64, in process, using the scratch scripts in `<scratch>/review-final-perf/` (`h_prof.ts`, `h_bench.ts`, `h_store.ts`, `h_ret.ts`, `bundle.mjs`).

### Findings

1. **Medium (performance): output schemas are rebuilt for every request, and that is most of the per-request construction cost.**
   - Where: `packages/mcp/src/server.ts:161` (`const output = (tool) => z.object(...)`), called from `registerOne` at `server.ts:564`.
   - The schemas depend only on the tool name, but over HTTP every request builds a server and so builds all of them again.
   - Measured, building a server for an all-profiles principal with isolation:
     - full schemas: 0.52 ms p50
     - `compactDiscovery`: 0.024 ms
     - building the 23 output zod objects on their own: 0.43 ms
   - For the whole request (`handle()`), a `comforge_capabilities` call takes 0.46–0.75 ms p50. Roughly 60–80% of the "about 0.5–0.6 ms more per request" in the report is this rebuild.
   - Fix: memoise `output(name)` in a module-level `Map<ToolName, ZodObject>`, as `INPUTS` already is. It is bounded at 26 entries and changes no behaviour.
   - Related, info: `tools/list` still costs 1.2–2.4 ms p50 (12 and 23 tools), because the SDK converts the zod schemas to JSON Schema on each listing (`standardSchemaToJsonSchema`, uncached). `discoveryCacheTtlMs` helps only 2026-07-28 clients.

2. **Medium (performance): every stdio task submission runs a full lifecycle `brief()` synchronously on the server thread.**
   - Where: `server.ts:396-405` (`headOf`).
   - `brief` (`packages/cli/src/commands/lifecycle.ts:915`) runs `loadInitiative` (trusted config through git), then `rev-parse`, `status --porcelain`, `rev-list --count`, a trailer `git log` and another `git log`. All of them go through `spawnSync` (`packages/cli/src/runtime.ts:31`).
   - On this 1,905-file worktree those commands take about 136 ms. `git rev-parse HEAD` alone takes about 15 ms. `git status` grows with the size of the checkout.
   - The stdio event loop is blocked for that time on every eligible `tools/call`, which partly undoes what Tasks were added for. The worker thread then runs the same `brief` again (`taskWorker.ts:52-61`).
   - The report's "call returning in 1 to 3 ms" was measured at revision 1, before `headOf` existed (b226c48), so it is stale.
   - Fix: read only the record's checkout path and `git rev-parse HEAD`, ideally with an async spawn. Then re-measure and update the report.

3. **Medium (performance / resource bound): the file task store scans every record twice, synchronously and under the global lock, on each submission, and nothing limits how many records it holds.**
   - Where: `tasks.ts:744` (`sweep()` → `store.list()`), `tasks.ts:746` (a second `store.list()`), `createFileTaskStore.list` at `tasks.ts:313`. `list()` uses `readdirSync` plus `readFileSync` and `JSON.parse` of every record, including the stored results. `exclusive` also runs `sweepLeftovers()`, which does another `readdirSync`.
   - Records that finished stay for `ttlMs` (1 h). The only limits are on working tasks (8 per store, 2 per principal); nothing caps stored records.
   - A client whose tasks fail fast (for example `head-moved` or `head-unknown`) can therefore pile up thousands of records an hour.
   - Measured, with roughly 8 KB results per record:

     | Records | `list()` p50 | Submission's locked section p50 | `create()` |
     |---|---|---|---|
     | 100 | 4 ms | 7.5 ms | about 6 ms per record |
     | 1,000 | 43 ms | 73 ms | about 6 ms per record |
     | 5,000 | 191 ms | 430 ms | about 6 ms per record |

     All of it blocks the server thread. `tasks/get` also waits on the same lock for its 60 s sweep.
   - Fix: cap the records kept per principal and per store (evict the oldest finished, or refuse with `task-limit`). Keep working tasks in their own index or subdirectory so the limit check reads only those. Sweep expiry from file mtime or name, without parsing results. Use `fs/promises`.

4. **Low (performance): every store write does two synchronous fsyncs on the server thread, lease renewals included.**
   - Where: `tasks.ts:172-183` (`write`: file fsync plus directory fsync), and the heartbeat at `tasks.ts:838`, which fires every `min(leaseMs/3, 5 s)` for each working task.
   - About 6 ms per write on macOS, so with 8 working tasks the heartbeats alone block the loop for about 50 ms every 5 s.
   - Fix: async writes, and skip the directory fsync for lease-only updates (the rename is already durable once the record exists).

5. **Medium (bundle size / claim): the 426 KB View is bundled into single-file bundles even when Apps is off.**
   - Where: `apps.ts:68` uses `await import("./apps/reviewDashboardView.ts")`, which is lazy at runtime in Node. But esbuild without `splitting` inlines the target of a dynamic import, which is how the workerd test and the Worker bundle (`tests/mcp/workerRuntime.test.ts:26-38`).
   - Measured with the test's own esbuild settings: bundle 2,367,435 B, of which the View is 425,186 B (18%). The knowledge Worker never enables Apps.
   - The report's "The bundle is 1.92 MB" (line 213; `benchmarks.json` `workerdFixtureBundleBytes` 1,919,290) does not match the current build.
   - Fix: move the HTML behind a separate subpath export or a host-supplied loader, or state the bundle cost in the docs. Re-measure and correct the figure.

6. **Medium (evidence): the report and evidence predate revision 2.**
   - The report was last committed at c3df6a4. b226c48 then added head binding, `initiative-busy`, the store rewrite, stop on shutdown and View changes, and the report has no revision 2 section or review record.
   - So "Tested head: the head this report is committed in" no longer names the code that is shipped.
   - Stale figures:

     | Item | Report | Current |
     |---|---|---|
     | Hand-written source lines | 6,471 | 6,783 (`tasks.ts` went from 748 to 959 lines) |
     | View size | 430,813 B | 426,286 B |
     | Tarball | 199,433 B (revision 1) | not re-measured (note: plain `npm pack` gives 299,621 B with tests, so it is not comparable) |
     | Tasks latency | 1 to 3 ms | predates `headOf`, see finding 2 |
     | Worker bundle | 1.92 MB | see finding 5 |

   - The Benchmarks section says Tasks and Apps were off. There is no figure for listing size with them on (measured in item 3 of the next list).
   - Fix: add a revision 2 section, re-run `benchmarks.json` at the final head, and name that head explicitly.

7. **Low (contract consistency): the `legacy` option has a different spelling on each transport, and the entry-points table is incomplete.**
   - `StdioOptions.legacy` is `"serve" | "reject"` (`stdio.ts:44`). `HttpOptions.legacy` and `PrincipalServingOptions.legacy` are `"stateless" | "reject"` (`http.ts:90`, `perRequest.ts:38`).
   - A host that passes `"stateless"` to `serveStdio` gets an exception at launch.
   - The table in `docs/reference/mcp.md` ("Programmatic entry points", around line 215) lists only `legacy` and `discoveryCacheTtlMs` for `createHttpHandler`, leaving out `tasks` and `apps`. It does not mention `legacy` or `transport` on `serveStdio`.
   - Fix: accept both spellings on both transports, or document the difference, and complete the table.

8. **Low (Tasks contract): over HTTP a retried call can never join its working task, and a client that lost the task id has no way to recover it.**
   - Over HTTP, `headOf` is absent, so `head` is always null. Under `tasks.ts:749` (`head !== null && ...`), identical calls are then never joined.
   - The retry gets `initiative-busy` (`tasks.ts:757`) with no `detail`, and there is no `tasks/list`.
   - On stateless HTTP, a client that disconnects after submitting cannot get its `taskId` back, so the initiative is blocked until the task finishes or times out (up to 30 min).
   - Fix: when the working task belongs to the same principal, put its `taskId` in `detail` of the `initiative-busy` refusal, and document that joining is stdio-only.

9. **Low (audit gap): refused task submissions never reach `host.audit`.**
   - Task-path refusals (`task-limit`, `initiative-busy`, through `refusal()` at `tasks.ts:620` and the return at `tasks.ts:959`) and store failures are not audited. The same refusal on a synchronous call is (`server.ts`, audit in `registerOne`).
   - Fix: call `ctx.audit` with `outcome: "refused"` on those paths.

10. **Low (shutdown contract over HTTP): closing the HTTP handler does not stop running tasks.**
    - `createHttpHandler().close()` (`http.ts`, `close: () => serving.close()`) does not call `stopTasks`. The shutdown row of the Tasks table in `mcp.md` names only stdio and SIGINT/SIGTERM.
    - An HTTP host's tasks therefore become `worker-lost` after 30 s instead of `task-stopped`, unless the host calls the exported `stopTasks(host)` itself.
    - Fix: call `stopTasks` in `close()` when `options.tasks` is set, or document the duty.

11. **Info (listing size with Tasks and Apps).** Tasks adds nothing to `tools/list`. Apps adds `_meta.ui.visibility: ["model"]` to every tool other than the View's reads, plus the View `_meta` on `comforge_pr`. Measured, model-visible tools JSON:

    | Principal | Without Apps | With Apps | Increase |
    |---|---|---|---|
    | read-only, 12 tools | 17,718 B | 18,181 B | +463 B (+2.6%) |
    | all profiles with isolation, 23 tools | 39,323 B | 40,226 B | +903 B (+2.3%) |

    The construction cost of the extensions is negligible: 0.45 → 0.49 ms p50.

12. **Info (behaviour change, not declared).** `registerComforgeTools` collision errors now name only the first colliding tool (`server.ts:550`); 0.15.0 listed all of them. It is also stricter: a registrar whose `registerTool` returns no handle with `remove()` is now refused, which the minor intent covers only as "all or nothing". Message text is probably not a contract, but the changelog could say so.

13. **Info.** `planTools` runs twice per server (`server.ts:338` and `server.ts:520`), so `KnowledgeHost.source()` is called twice per binding. Before, that happened once per session; now it happens on every HTTP request. It is cheap with `createCheckoutKnowledge`, and a host's `source()` should be cheap too, or be documented as needing to be.

14. **Info (error contract).** The `HINTS` entries for the task-only codes (`results.ts`, `worker-lost`, `task-timeout`, `head-*`) are never used: these codes appear only as `error.data.code` of a failed task, which carries no `hint` or `retryable`. The remedies in `errors.md` are therefore not on the wire. `task-stopped` and `worker-failed` have no `HINTS` entry at all. Either add `hint` and `retryable` to the failed task's `error.data`, or drop the dead hints.

### Checked and found sound

- **Exports and API.** No export was removed from `src/index.ts`, only added: Apps constants, `createPrincipalServing`, the task APIs, `ToolRegistrar`, `StdioServing`. `docs/reference/inventory/api.md` matches. `registerComforgeTools` takes a structural `ToolRegistrar`, so a v1 `McpServer` still type-checks.
- **Breaking changes are declared.** All of them appear in `packages/mcp/CHANGELOG.md`, in the two major intents (`2026-12-13-mcp-sdk-v2-*.json`) and in "Upgrading to SDK v2": the `serveStdio` return type, the v2 `McpServer`, HTTP session removal (404/403/503/400 gone, 405 for GET/DELETE, SSE bodies), ignored `maxSessions`/`sessionIdleMs` (marked `@deprecated`), `sessions()` always 0, unknown tool → `-32602`, `listChanged: false`, JSON Schema 2020-12, no `execution.taskSupport`, the dropped `MCP error -32602:` prefix, the dependency swap, and cache headers.
- **CLI flags.** `bin.ts`'s `--tasks DIR` and `--apps` are in the usage text and in `inventory/mcp-tools.md`.
- **Error codes.** All 8 new codes are in `MCP_CODES`, `inventory/mcp-errors.md` and `errors.md`, with descriptions that match. Retryable is set for `task-limit` and `initiative-busy` and documented.
- **The View loads lazily at runtime.** Only `apps.ts:68` imports it, dynamically. Tests and `boundary.test.ts` pin that, and nothing else in `src` imports it. The bundle-time caveat is finding 5.
- **No retention.** With one shared long-lived caller signal and Tasks plus Apps on, 1,500 `tools/call` requests changed the heap by −2.4 MB (2026-07-28) and −3.5 MB (2025 era). The existing retention fixture covers only 2025-era `tools/list`; this extends it to calls in both eras. `http.test.ts` and `protocol.test.ts` pass (27 tests, `bun test --isolate`).
- **Per-request serving.** `perRequest.ts` aborts the exchange signal in `finally`, removes the caller listener, and holds the concurrency slot until `onCall` promises settle. Buffering each answer up to the largest result (5 MB image) with no process-wide cap is documented under "What a request costs".
- **Report claims checked against `benchmarks.json`.** These all hold:
  - server time +0.55 to +0.61 ms p50, p95 up to +1.24 ms
  - discovery −2.0% (18,078 → 17,718)
  - retention 21 → 1 MB per 1,000 on Node 26.3.0
  - installed consumer 101 packages / 29.3 MB → 10 packages / 22.4 MB
  - task timings: 6–13 ms for `tools/list`, 1–3 ms for the call, about 150 ms extra (145–175 ms)

  My server-time figures reproduce them: `comforge_capabilities` at 0.46–0.50 ms p50 for the read-only principal. The staleness after revision 2 is finding 6.
- **Stdio.** The SDK's `serveStdio` calls the factory once per connection (`stdio.mjs:401`), so there is no per-message build on stdio.
