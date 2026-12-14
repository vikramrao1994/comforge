# Blind review: Security (final)

Reviewed commit `4264d49a6abe520e27e75bca40c5d582b9fee323`. An independent subagent on the owner's subscription (no paid API), read-only, briefed with the scope and files only, not with the author's conclusions. Recorded verbatim; only local paths are replaced by `<checkout>`, `<scratch>` and `<home>`. What was done about each finding: [the report](../../../docs/reports/mcp-modernization-001.md#revision-2-owner-revision-comment-of-2026-12-14).

---

Security review of @comforge/mcp 0.16.0, commit 4264d49 compared with ca6a918. Scope: packages/mcp, tooling/apps, .github/workflows/ci.yml and tooling/ci. This was a read-only review: I edited and committed nothing. I wrote one probe test at <scratch>/review-final-security/batch.test.ts. I ran it, and packages/mcp/test/{http,tasks,apps,protocol}.test.ts, with `bun test --isolate`. The four suites pass: 57 tests, 0 failures.

## Findings

1. **Medium: a 2025-era JSON-RPC batch bypasses the per-principal rate and concurrency limits.**
   - Where: packages/mcp/src/http.ts:195-201 and packages/mcp/src/perRequest.ts:58-72, 103. The batch is accepted by the SDK's legacy stateless transport (node_modules/@modelcontextprotocol/server/dist/index.mjs:515-521, `MAX_BATCH_SIZE = 100`).
   - Cause: `rateLimited()` and `inflight` count HTTP requests, not tool calls. With `legacy: "stateless"` (the default), a POST whose body is a JSON array goes to the legacy transport, which accepts up to 100 messages. It needs no `initialize` and runs every `tools/call` in that one exchange.
   - Probe result: a handler set to `requestsPerMinute: 1, maxConcurrentPerPrincipal: 1` accepted one POST with 50 `tools/call` messages (header `mcp-protocol-version: 2025-03-26`). It answered 200, and the audit hook recorded 50 tool calls. The answer was 191 KB, all held in memory by `response.arrayBuffer()` (perRequest.ts:111).
   - Impact: an executor principal on a host with isolation can start up to 100 `comforge_verify` or `comforge_tdd` runs per request, and 4 such requests at once (400 runs). That defeats the documented per-principal bound and multiplies memory use.
   - Not new: the base http.ts had no array refusal either, so this probably predates the branch (I did not test the base). It falls in scope because the handler was rewritten and its header claims per-principal limits.
   - Fix, either of:
     - In `createPrincipalServing`, before `handler.fetch`, read a bounded clone of the body and refuse an array with 400 (batching was removed in protocol 2025-06-18); or count `array.length` against the rate limit and the concurrency slots.
     - Or make `legacy: "reject"` the recommended HTTP setting.
   - Add a test that sends a batch.

2. **Low: a failed task's error text from a host worker reaches the client without host-path hiding or redaction.**
   - Where: packages/mcp/src/tasks.ts:686-691 (`finish` stores `outcome.message` as both `statusMessage` and `error.message`) and :871-874 (`present`, which is `hideHostPaths` over HTTP, is applied only to a `completed` result).
   - Scenario: the HTTP worker is the host's (`kind: "isolated"`). If it reports `{kind:"failed", message: String(err)}`, such as "ENOENT … /srv/checkouts/acme/…", the remote principal sees host paths in `tasks/get`. The reference worker uses fixed messages (taskWorker.ts:111-113, tasks.ts:462-476), but nothing in the TaskWorker contract requires a host worker to do the same.
   - The same gap applies to a completed result's secrets: tasks.ts never calls `redact()` and relies on the worker doing it (the reference worker does, through `registerComforgeTools`).
   - Fix:
     - Over HTTP, pass `statusMessage` and `error.message` through `present`, or map the message from `outcome.code` using `MCP_CODES` instead of storing the worker's text.
     - State in the `TaskWorker` documentation that results must already be redacted.

3. **Low: the file task store trusts a directory that already exists; anyone who can write to it can forge or replace task results.**
   - Where: packages/mcp/src/tasks.ts:146 (`mkdirSync(directory, { recursive: true, mode: 0o700 })` sets the mode only when it creates the directory) and :175-187 (`read` checks only schema, id, status and that `principal` is a string). Also packages/mcp/src/bin.ts:64 and :140 (`--tasks DIR`, principal id always `"local"`).
   - Scenario: an operator runs `comforge-mcp --tasks /tmp/comforge-tasks`, and another local user created that directory first with group or other write access. That user can rename a record over `task_<id>.json` with `status:"completed"` and an arbitrary `result`, for example a passing `comforge_verify` envelope. The agent's `tasks/get` then returns the forged result.
   - The stdio principal is always `"local"`, so the principal check gives no protection here. Lock directories can also be pre-created, causing "task store is locked" refusals for 30-45 s.
   - Fix: after `mkdirSync`, check the directory with `lstat`: same uid as `process.getuid()`, not a symlink, and `(mode & 0o077) === 0`. Refuse to start otherwise, and do the same in the `bin.ts` launch check.

4. **Low (cross-principal information): the `initiative-busy` refusal shows that another principal is running a task on that initiative.**
   - Where: packages/mcp/src/tasks.ts:742-748. The busy check spans all principals; the join at :733-739 is correctly per principal.
   - Scenario: principal B, who has access to the repository, submits `comforge_verify` for initiative X and learns that some other principal has a task working there. The task itself stays hidden (`visible()`, :651-655).
   - Impact: small, because B already has access to the repository and the initiative state.
   - Fix: accept this as a design decision (one checkout per initiative requires it) and document it, or use a neutral message.

5. **Info: `isLocalTaskWorker` can be bypassed by a host that wraps the reference worker.**
   - Where: packages/mcp/src/tasks.ts:401-405.
   - Scenario: `{ kind: "isolated", start: (j, e) => createThreadTaskWorker().start(j, e) }` passes both checks, http.ts:124 and server.ts:341. HTTP tasks would then run in the server's own process environment, with `transport: "stdio"` semantics inside the worker (taskWorker.ts:89).
   - This is host code, so it is trusted, but the guard is weaker than its comments suggest ("however it is labelled").
   - Fix: document that `kind: "isolated"` is a claim the host makes, or mark the thread worker with an unforgeable brand that survives wrapping (a WeakSet of job tokens the reference `start` registers, checked when a run is accepted).

6. **Info: task submissions that are refused are not audited.**
   - Where: packages/mcp/src/tasks.ts:743-759 and :936. The `task-limit` and `initiative-busy` refusals return before any `ctx.audit` call, while the matching synchronous refusals are audited (server.ts:711-721).
   - Fix: send the refusal to `ctx.audit` with `outcome: "refused"`.

7. **Info: the SDK `onerror` is not passed in, so internal serving errors are dropped silently.**
   - Where: packages/mcp/src/perRequest.ts:58-72.
   - The client gets a generic 500, so nothing leaks, but factory misconfiguration and exceptions inside the SDK are invisible to the host's audit.
   - Fix: expose `onError` on `PrincipalServingOptions` and pass it through.

## Checked and found sound

- **Authentication and principal binding.** The principal reaches `build` only through a `WeakMap` keyed by an `AuthInfo` object the module creates (perRequest.ts:55-63, 97-100). A missing principal throws, and the SDK answers 500 with its text hidden. The legacy fallback passes `authInfo` to the factory (SDK index.mjs:856-859). An authenticator that throws, or one whose principal fails `PrincipalSchema`, gives 401 (http.ts:181-193).
- **Order of checks.** Host is checked before Origin, method, declared Content-Length and authentication (http.ts:169-193). An `Origin: null` is refused unless it is listed.
- **Body size.** The SDK enforces `maxRequestBodySize` on the streamed body as well as on Content-Length (index.mjs:61-66, 964-965), so chunked bodies are bounded. A body already read is refused with 400 (perRequest.ts:76-91).
- **Discovery and profile checks.**
  - Listing: tools are listed only when a profile permits them, execution is available, and knowledge or a checkout applies (server.ts:179-199).
  - Toolset: it can only narrow the list (:487-490).
  - Every call re-checks the profile, execution and the repository allowlist (:592-645).
  - Over HTTP, an executing tool gets a runtime only from the isolation provider and never falls back to another runtime (:214-241, :649-651).
- **Cache poisoning.** Discovery cache hints are always `cacheScope: "private"` with a bounded TTL (server.ts:326-334). Every HTTP answer carries `Cache-Control: private, no-store` and `Vary: authorization` (perRequest.ts:115-117). The 4xx answers carry `no-store`.
- **Change-notification streams.** `maxSubscriptions: 0` refuses `subscriptions/listen` (listenRouter `open.size >= 0`). `listChanged: false` is advertised.
- **Host paths on synchronous HTTP results.** They are hidden after redaction (server.ts:708-709, 813-831). Completed task results are hidden through `present` (server.ts:407-412, tasks.ts:871-874).
- **Task store.**
  - Paths: every path goes through `TASK_ID = /^task_[0-9a-f]{32}$/` (tasks.ts:124, 147-149, 287, 290, 304, 309), so traversal is impossible. Ids are 128-bit random.
  - Writes: temporary file, fsync, then rename. Transitions are restricted to `working` → terminal.
  - Visibility: tasks are visible only to the same principal id, for an unexpired record, a repository the principal is still bound to, and a tool still listed. An unknown id and another principal's task get the same refusal; tests at tasks.test.ts:219 cover this.
- **Task limits and isolation.**
  - Tasks are offered only when execution is available and the tool is listed (server.ts:353-354, tasks.ts:915-929).
  - Input is parsed with the tool's own schema, and the binding is resolved for this principal.
  - The global and per-principal working limits are checked under `exclusive`.
  - Over HTTP, the reference worker is refused (http.ts:124-125, server.ts:341-342).
  - A host with its own state, policy or credentials cannot use the reference worker (server.ts:345-352).
- **Reference worker.** It registers the tools again with the job's principal, so the profile and repository checks run a second time (taskWorker.ts:82-93). It refuses to run when the head moved or is unknown (:68-79). Its error texts are fixed.
- **The View** (packages/mcp/views/review-dashboard/view.ts):
  - Rendering uses `createElement` and `textContent` only. There is no `innerHTML`, `eval` or `window.open`.
  - Bidirectional control characters are shown in escaped form.
  - Images are shown only for allowlisted raster MIME types, as data URLs set through `setAttribute`, and only when the manifest's sha256 matches.
  - It calls only `comforge_pr`, `comforge_reviews`, `comforge_artifacts` and `comforge_artifact_content` (lines 252, 389-424).
  - The resource CSP lists no connect or resource domains (apps.ts:44).
  - Every other tool is marked `visibility: ["model"]` when the dashboard is on (server.ts:565-573). Enforcing that is the host's duty, as documented (apps.ts:25-30), and the test host enforces it (tooling/apps/hostPage.ts:74-83).
  - Inline script and style are escaped against `</script` and `<!--` (buildViews.ts:39-42).
- **tooling/apps.**
  - The test host listens on 127.0.0.1 only (viewHost.ts:442).
  - `/call` checks the same origin, a 64 KB body limit and the read allowlist (:410-424).
  - It uses fake GitHub and no real credential.
- **CI job `mcp-view`** (.github/workflows/ci.yml:421-457):
  - Triggers are `pull_request`, not `pull_request_target`, and workflow permissions are `contents: read`.
  - Every action is pinned to a commit SHA, and checkout uses `persist-credentials: false`.
  - No `${{ }}` expression from untrusted input appears in a `run` step.
  - Installs use `--frozen-lockfile`, and playwright 1.65.2 and @axe-core/playwright 4.14.1 are pinned in package.json and bun.lock, so `bunx playwright` resolves the locked version.
  - It holds no secrets. It uploads only the fixture screenshots and results.
  - The gate and impact wiring adds `mcp-view` consistently (tooling/ci/gate.ts:31, 65, 117-119; impact.ts:411-415, 590).
