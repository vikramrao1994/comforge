# Blind review: Task lifecycle, concurrency and security

Reviewed commit `c3df6a49293e824974f63000a35eebb929fa9c96`. An independent subagent on the owner's subscription (no paid API), read-only, briefed with the scope and files only, not with the author's conclusions. Recorded verbatim; only local paths are replaced by `<checkout>`, `<scratch>` and `<home>`. What was done about each finding: [the report](../../../docs/reports/mcp-modernization-001.md#revision-2-owner-revision-comment-of-2026-12-14).

---

Review of the MCP Tasks extension at commit c3df6a49293e824974f63000a35eebb929fa9c96 (<checkout>)

I worked read-only: nothing was edited, committed or pushed, and no network service was contacted. All paths below are relative to that checkout.

**Tests and reproductions**
- `bun test --isolate packages/mcp/test/tasks.test.ts`: 13 pass, 0 fail, 54 expect() calls.
- I wrote one multi-process lock-race reproduction in the scratchpad: <scratch>/lockrace/child.ts and <scratch>/lockrace/run.sh. It is the evidence for Finding 1.

## Findings

### 1. MEDIUM: Taking over a stale lock breaks mutual exclusion between processes
- **Where:** packages/mcp/src/tasks.ts:135-154 (`acquire`). Both `exclusive` (store.lock) and every per-task `withLock` use it.
- **Code:** after `mkdirSync(lock)` fails, a waiter calls `statSync(lock)`. If the lock is older than 30 s, it calls `renameSync(lock, stale)` and then `rmSync`. Nothing ties the rename to the lock instance that was stat'ed, so this is a check-then-act race.
- **Failure sequence:**
  1. A writer crashes holding a lock (it is now stale). Waiters W1 and W2 both stat it as stale.
  2. W1 renames it away. W3, or W1 after its 5 ms sleep, mkdirs a fresh lock and enters.
  3. W2 then runs its own `renameSync(lock, …)`. That renames away W3's live lock, and W2 removes it.
  4. W2 mkdirs and enters too. Two holders are now inside the critical section.
- **Reproduced:** a pre-aged `store.lock` (touch -t 2020…) and 6 `bun` processes entering `store.exclusive` at the same instant, which hold it 300 ms and check for other holders. 5 of 15 rounds printed `OVERLAP <pid> <pid>`.
- **Consequences:**
  - For `exclusive`: the per-store and per-principal limits can be overrun, and two identical submissions can each create a task, which is the documented guarantee in tasks.ts:559-561 and docs/reference/mcp.md "Submission is one exclusive step".
  - For a per-task lock: two read-modify-writes interleave. Example: `finish` writes `completed`, then a heartbeat whose read happened earlier writes `working` with a new lease. `transitionAllowed` (tasks.ts:205) checks each writer's own stale read, so both pass. The completed result is lost, and the task later reads as `worker-lost`.
- **Related:** `release` (155-160) correctly refuses to remove another holder's lock, but by then exclusion is already broken.
- **Fix:**
  - Make the takeover conditional on the instance you judged stale. One way: read the `owner` token and mtime, rename to a unique name, then confirm the renamed directory still has that token. If it does not, rename it back or treat the attempt as failed and retry. Better still, write `{pid, hostname, token}` into the lock, judge staleness by holder liveness (same host: `process.kill(pid, 0)`), and only then fall back to age.
  - Alternatively use an fcntl/flock-based lock, or a lockfile library with compare-and-swap takeover.
  - Add a multi-process stale-lock test.

### 2. MEDIUM: The reference worker drops the host's HostServices, so a task does not run "exactly as a synchronous call does"
- **Where:** packages/mcp/src/taskWorker.ts:49-58 and 75-83. The worker builds `runtime = defaultRuntime() + cwd`, calls `createLifecycleServices({ runtime, repository })`, and registers the tools with `host: { runtime }` only.
- **What the synchronous path uses instead:**
  - `options.host.runtime(binding)` (server.ts:609).
  - `c.host.credentials`, `c.host.state` and `c.host.hostPolicy` (tools.ts:149-158).
  - The CLI's verify reads `ctx.host.validation`, which replaces the configured commands, and `ctx.host.prepares`/`prepareCheckout`/`remove`, which hand the checkout to a worker user (packages/cli/src/commands/lifecycle.ts:1196, 1232-1235, 1348).
- **Scenario:** an embedder serving stdio (`serveStdio`/`createComforgeMcpServer` are exported, as is `createThreadTaskWorker`) supplies any of these:
  - A `hostPolicy` with a validation policy and a privilege-separated checkout preparer. `comforge_verify` as a task then runs the repository's own configured commands, as the server user, without that preparation. The result also lacks `policy: "host"`. That is a different validation policy and a weaker sandbox than the synchronous call.
  - A custom `runtime(binding)`, for example a wrapped or sandboxed runner or a narrowed env. The task path bypasses it and uses `defaultRuntime()`.
  - A `state(binding)` store. The worker's `brief` reads the default `.git/comforge` state. It fails as `head-unknown` (fail-closed), or, if both stores hold the initiative, records evidence in the wrong store.
  - `credentials`. The worker falls back to the configuration's credential source.
- **Scope:** `bin.ts` passes `host: { runtime }` only (bin.ts:133), so the executable itself is unaffected. No test exercises tasks with `state`, `hostPolicy` or `credentials`; harness.ts:197 `host()` defaults them away.
- **Fix:** either pass the host's services into the worker, or refuse at construction. Concretely, refuse `createThreadTaskWorker` when `options.host` has `state`, `hostPolicy` or `credentials`, or a runtime other than the default (the same pattern as server.ts:335). Alternatively let the host give the worker a factory: `createThreadTaskWorker({ hostModule })`, which the thread imports so it gets the same HostServices. Document on `TaskWorker` that a worker must apply the host's runtime, state, hostPolicy and credentials.

### 3. MEDIUM: Over HTTP, task execution bypasses the IsolationProvider; isolation is a self-declared flag, and task results skip `hideHostPaths`
- **Isolation:**
  - The synchronous HTTP path runs every executing tool under `isolatedRuntime(isolation, binding, principal)` (server.ts:607-608), which validates the runtime it returns.
  - The task path never calls the IsolationProvider. The only gate is `options.tasks.worker.kind === "isolated"` (server.ts:335, http.ts:123), a string the host object asserts.
  - The repository's own test relabels the local thread worker: `const isolated = { kind: "isolated" as const, start: thread.start }` (tasks.test.ts:372).
  - A host that already configured an IsolationProvider can therefore get unisolated local execution of candidate code over HTTP with one spread, `{ ...createThreadTaskWorker(), kind: "isolated" }`, believing the provider still applies.
  - This is not new authority for a caller (offerTasks still requires `executionAvailable`, i.e. a provider, server.ts:337-338), but the provider's attestation is no longer what governs the commands.
- **Host paths:**
  - The synchronous HTTP path removes host paths from results with `hideHostPaths(shaped, binding)` (server.ts:667).
  - `tasks/get` returns the stored `r.result` as-is (tasks.ts:421, 683-688).
  - The reference worker registers with `transport: "stdio"` (taskWorker.ts:82), so it never applies `hideHostPaths`.
  - Any failure text that carries the checkout path reaches an HTTP caller through a task but not through a synchronous call. Example: `git-failed` messages include up to 400 chars of git stderr (packages/cli/src/runtime.ts:105-110), and git stderr commonly names absolute paths.
  - The HTTP test checks only the PASS path for `world.root` (tasks.test.ts:416).
- **Fix:**
  - Over HTTP, give the worker the provider's runtime: compute `isolatedRuntime(...)` at submission and pass it in the job, or require `TaskHost.worker` to be built from the `IsolationProvider`.
  - Or make the reference worker refuse when `transport === "http"`, however it is labelled. For example, set a non-enumerable brand on the object `createThreadTaskWorker` returns and reject it over HTTP.
  - Apply `hideHostPaths(result, ctx.binding(r.repository))` in `tasks/get` when the server's transport is HTTP. The binding is already resolved in `visible()`.

### 4. MEDIUM/LOW: The join identity ignores the head, so a resubmission after a new commit returns a result for the old commit
- **Identity:** `inputDigest = sha256(canonical({tool, input}))` (tasks.ts:558). The join matches on `principal.id + inputDigest + !cancelRequested` (575-578).
- **Where the head is fixed:** only in the worker, when it starts (taskWorker.ts:59-65, 87-90). The digest does not include it.
- **Scenario:**
  1. The agent submits `comforge_verify {repository, initiative}`, and it starts at commit A.
  2. The agent commits B and calls verify again with identical arguments.
  3. It joins the A task and receives `completed`/PASS at A. The wire form omits `head` (`wire()`, tasks.ts:412-424).
  - Only `result.structuredContent.data.commit` shows A. A client that treats "verify returned PASS" as "my current head passed" is misled.
  - The synchronous call would have verified B.
  - The same applies to tdd red/green: `head` is recorded, but tdd is not pinned to it (taskWorker.ts:89 pins only verify).
- **Other parts of identity:**
  - It includes the repository *id* (the input field) and the principal *id*.
  - It does not include the binding root, the principal's profiles, or the server configuration/hostPolicy. Two servers sharing a store with different bindings for the same id would join each other's tasks.
- **Fix:**
  - Read the checkout head at submission, in the server, and include it in the identity: join only when `r.head === currentHead`, or put the head in the digest.
  - Pass it in the job and have the worker refuse (`stale`) if the head moved before it started. That also binds the result to the commit the task was *submitted* for; today it is bound to the commit at *worker start*.
  - Expose `head` (or `_meta` with it) on the wire.

### 5. LOW: A timeout or stop reports `failed` and frees the slot while the command keeps running; a result already in flight is discarded
- **Where:** tasks.ts:321-326 and 344-353, with `thread.terminate()`.
- **Why the command keeps running:** commands run through `spawnSync` (packages/cli/src/runtime.ts:31-38). `Worker.terminate()` cannot interrupt that; the child runs until the command's own timeout: `validation.timeoutSeconds`, default 900 s, or the TDD runner's 3600 s (packages/cli/src/config.ts:169, 420).
- **Consequences:**
  - The task is `failed`/`task-timeout` immediately, so its per-principal slot is free. A resubmission can start a second validation in the same checkout while the orphan still runs; in non-snapshot mode `runDir === checkout` (lifecycle.ts:1220). Real concurrent work therefore exceeds `maxWorking`/`maxWorkingPerPrincipal`.
  - Termination stops JS without running `finally`, so the verify/tdd scratch directories (`comforge-verify-*`, including a snapshot clone, and `comforge-tdd-*`, lifecycle.ts:1217-1219, tdd.ts:280) are leaked in tmpdir.
  - If the timer fires after the worker posted its `outcome` message but before the main thread handled it, `end()` has already settled `failed` and the result is dropped (tasks.ts:322). Yet `ctx.state.update` has already recorded the validation (lifecycle.ts:1366). The task is reported failed after its side effects completed.
- **Fix:**
  - Run commands asynchronously (`spawn`) in the worker, track child PIDs, and kill the process group on terminate.
  - Or keep the slot counted (e.g. a `stopping` sub-state that still counts as working) until the thread's `exit` event.
  - Settle with the received outcome if one is already queued; check by awaiting `thread.terminate()` and draining messages first.
  - Have the CLI's scratch removal tolerate termination, or sweep it at the next start.

### 6. LOW: Another instance can mark a still-running task `worker-lost`; the owner's completed result is then discarded
- **Where:** `visible()` (tasks.ts:492) and the submission sweep (569-570). They mark lost when `leaseUntil < now()` and the run is not in *this* process's `runner.runs`.
- **How it happens:** heartbeat failures are swallowed (`.catch(() => {})`, 654), and the per-task lock can stay busy for over 10 s (Finding 7). If heartbeats fail for longer than `leaseMs` (30 s), or clocks differ by more than the lease across hosts sharing a store (`leaseUntil` is the owner's absolute clock, 608 and 649), the task is marked lost.
- **Consequences:**
  - The owner's run continues and records its evidence. `finish` then sees `status !== "working"` and keeps `failed: worker-lost`, whose message says "nothing was retried" (tasks.ts:467) although the work completed.
  - The owner never stops the run, so a resubmission runs concurrently.
  - Also, `runner.runs.delete` happens before `finish` is stored (666-667). With a small `leaseMs` and a slow `finish` lock, a `tasks/get` in the same process can mark it lost in between.
- **Fix:**
  - Delete from `runs` after `finish` resolves.
  - When the owner's heartbeat sees the task is no longer `working`, cancel or terminate the run.
  - Record a distinct code such as `worker-lost-result-discarded` if `finish` arrives after `lost`.
  - Use a monotonic or lease-relative scheme (owner + lastHeartbeat compared on the reader's clock with a skew margin).

### 7. LOW: Lock waiters give up before a stale lock can be taken over
- **Where:** tasks.ts:150 (gives up after more than 2000 attempts × 5 ms, about 10-12 s) vs 144 (stale only after 30 s).
- **Scenario:** a process crashes holding `store.lock`. For roughly the next 20 s, every `tools/call` submission throws `the task store is locked`. A crash holding a per-task lock makes every update to that task throw (heartbeat, cancel, finish). A `finish` that throws leaves the task working, and it later becomes `worker-lost` (Finding 6).
- **Fix:** make the retry budget longer than the stale threshold, or judge staleness by holder liveness (Finding 1).

### 8. LOW: Crash consistency of writes
- **Where:** tasks.ts:119-131. `writeFileSync(tmp)` and `renameSync` with no fsync of the file or the directory.
- **Scenario:** after an OS crash or power loss a renamed file can be empty or truncated. `read()` swallows the parse error and returns `null` (128-130), so the task silently disappears: `list()` filters it out (215), and `tasks/get` says `unknown task` instead of reporting failure truthfully. `read()` also trusts any JSON in the directory without checking `schema === TASK_RECORD_SCHEMA` or the field types (the directory is 0700, so this is info-level).
- **Fix:** fsync the temp file before the rename and fsync the directory after it. On a parse failure, surface the task as `failed` (e.g. `record-corrupt`) rather than unknown. Validate the schema on read.

### 9. LOW: Retention and shutdown are only partly enforced
- **Retention:**
  - Expired terminal records are deleted only during a *submission* (tasks.ts:564-567); `visible()` merely hides them.
  - A working record whose owner died is marked lost only when someone reads it or submits.
  - A store that receives no new submissions keeps finished results (the full tool result envelope) on disk indefinitely.
  - `delete` runs without the per-task lock (217-219). A concurrent `update` on a terminal task rewrites it unconditionally (`write(next)` even when unchanged, 207), so it can resurrect a just-deleted file. This is harmless but untidy.
- **Shutdown:** `stopTasks` is exported but never called by `bin.ts` or `serveStdio` (grep finds no caller). On SIGTERM the threads die with the process, records stay `working` until the lease lapses (truthful afterwards), and `spawnSync` children are orphaned.
- **Fix:** sweep on a timer or on `tasks/get` as well. Skip the write when `next === current`. Take the task lock in `delete`. Call `stopTasks` from the stdio close path and the signal handlers in `bin.ts`.

### 10. INFO: Execution-time authorization re-check uses the submission snapshot
- The worker re-runs `permitted` and `resolveBinding` against `job.principal` (taskWorker.ts:48, 82). That is the principal as it was at submission, so the re-check cannot detect revocation between submission and execution or during a long run.
- The `tasks/get` and `tasks/cancel` paths do re-check against the current server's principal: owner id, `listed.includes(tool)` and `binding(repository)` (tasks.ts:480-490). That part is correct.
- **Fix, if wanted:** a host hook (`authorize(job)`) that the worker or the heartbeat calls, stopping the run on denial.

### 11. INFO: Cancellation and joining allow concurrent runs on one initiative
- A working task with `cancelRequested` is excluded from the join (tasks.ts:577). A resubmission therefore creates a second task while the first may still be inside its last command, which cannot be cancelled. That first task will complete and record evidence (correctly labelled `completed`).
- Distinct inputs on the same initiative (verify with and without `with`, verify plus tdd green) also run concurrently in the same checkout.
- **Fix:** serialize per (repository, initiative). Refuse with a retryable code while any working task exists for that initiative, or join only when the inputs are identical.

### 12. INFO: Limit values are not validated
- `limitsOf` (tasks.ts:406-409) accepts 0, negative or NaN values for every field.
- The heartbeat interval is `max(50, min(leaseMs/3, 5000))` (656), so a `leaseMs` under 50 expires between heartbeats and other instances mark healthy tasks lost.
- Instances sharing a store with different limits each enforce their own.
- **Fix:** validate at construction (integers, `leaseMs >= 3 × heartbeat`, `max* >= 1`).

### 13. INFO: Store errors can surface raw Node fs messages
- `store.exclusive`, `create` and `update` can throw Node fs errors whose message contains the absolute task-store path (e.g. ENOSPC or EACCES during `writeFileSync`, tasks.ts:122).
- These propagate out of the `tools/call` middleware and the `tasks/*` handlers as JSON-RPC errors, and over HTTP that discloses the store path.
- This is reasoned from the code; I did not reproduce it.
- **Fix:** catch inside `submit` and the handlers and map to fixed messages or codes, as the worker already does (tasks.ts:331-336, taskWorker.ts:104).

### 14. INFO: The worker's `env` option narrows only the runtime environment
- `createThreadTaskWorker({ env })` sets only `rt.env` (taskWorker.ts:51).
- The `Worker` is created without an `env` option (tasks.ts:313-315), so the thread's `process.env` is still a full copy of the server's, including any tokens.
- The CLI's commands use `rt.env` and drop credential variables (runtime.ts:76-83, lifecycle.ts:1239-1243, tdd.ts:288-289), so this is not a leak today. A host relying on `env` to keep secrets out of the thread does not get that.
- **Fix:** pass `env: options.env` to `new Worker`, and consider `resourceLimits`.

### 15. INFO: The extension is advertised to 2025-era clients
- Server capabilities advertise the extension to a 2025-era client (asserted in tasks.test.ts:179).
- Calls still fall back to synchronous because the middleware requires the 2026 `_meta` envelope declaration (tasks.ts:710-722).
- I did not verify whether the SDK lifts an envelope for 2025-era requests. If it does, a 2025-era client sending that `_meta` key would receive a `resultType: "task"` answer it cannot decode. This is a correctness issue only, not a security one.
- **Fix:** also check the negotiated protocol version.

## Behaviors checked and found correct

- **Cancel never relabels a finished call:**
  - The worker returns `cancelled` only if the result `isError`, the signal is aborted, and the code is `cancelled` (taskWorker.ts:95-100). That code comes only from `ctx.checkpoint()` (packages/cli/src/context.ts:74-79).
  - Every checkpoint in verify (lifecycle.ts:1211, 1254, 1314) and in tdd red/green (tdd.ts:284) precedes the evidence write (lifecycle.ts:1366; tdd.ts:438 `updateCycle`). No checkpoint follows a write.
  - So `cancelled` implies no evidence was recorded, and a call that ran past its last checkpoint is `completed`.
  - `finish` writes only from `working` (tasks.ts:504), and `transitionAllowed` forbids leaving a terminal state (107-109).
  - Test "cancelling never labels a finished validation cancelled" passes; it ties `completed` to a recorded validation.
- **The cancel flag reaches a blocked thread:** `SharedArrayBuffer` plus the Proxy `aborted` getter (taskWorker.ts:33-40). A cancel through another instance propagates via `cancelRequested` and the owner's heartbeat (tasks.ts:651-653).
- **Cross-principal and cross-repository denial:**
  - `visible()` uses one `unknown task` refusal for an unknown id, another principal's task, an expired task, a tool the principal no longer holds, and a repository no longer allowed (tasks.ts:480-490).
  - The join requires the same principal id (577).
  - Test "another principal cannot read or cancel a task" passes.
- **No automatic re-execution:** `attempt: 1` is fixed. A lost task becomes `failed`/`worker-lost` and is never restarted (tasks.ts:460-470, 492-497, 569-570). On restart, a new instance id means an empty `runner.runs`, so old working tasks become `worker-lost` once their lease lapses. Tests "a task whose worker is gone fails" and "submission sweeps lost tasks" pass.
- **Limits under single-process concurrency:** submission is serialized by `exclusive`. Test "concurrent identical calls create one task; distinct calls respect the limit" passes. Within one process the file lock's stat-then-rename runs in one synchronous tick, so Finding 1 needs several processes.
- **Fallback is synchronous:** without the declaration, for 2025-era clients, for non-eligible tools or TDD actions, and for invalid input or a repository not allowed, the middleware calls `next()` (tasks.ts:715-727). The input is parsed with the same `INPUTS` schema. Test "without the client's declaration…" passes, and no task is stored.
- **Offered only where execution is possible:** `offerTasks` requires a task host, `executionAvailable` and a listed verify/tdd (server.ts:334-338). A local worker over HTTP is a construction error (server.ts:335; http.ts:123). Test "advertised only with a task host…" passes.
- **Task ids cannot traverse paths:** `TASK_ID` regex in `file()`, `get`, `update` and `delete` (tasks.ts:110, 115-117, 197, 200, 218). Files are created 0600 and the directory 0700 (114, 122); 0700 applies only when the directory is new.
- **No inputs or secrets in the store:** only `inputDigest` is stored; the result is the already-redacted envelope. The test asserts the stored record does not contain the command text.
- **Worker failure text is fixed and never path-bearing:** tasks.ts:331-336 and taskWorker.ts:103-106. An unreadable head fails as `head-unknown` before anything runs (taskWorker.ts:66-72); test passes.
- **Verify is pinned to the head read at worker start:** `commit: head` is injected (taskWorker.ts:87-90), and the CLI refuses with `stale` if the checkout moved (lifecycle.ts:1176-1180). This guarantees the commit at *start*, not at *submission* (see Finding 4).
- **Output bounds:** `spawnSync` maxBuffer is 64 MiB per command (runtime.ts:38). Command output is not placed in verify results, and result envelopes pass through `bound()` as in the synchronous path (tools.ts:986, 1021).
- **No new GitHub or write authority:** `taskEligible` covers only verify and tdd red/green (tasks.ts:55-58). Credential variables are dropped from validation and runner children (lifecycle.ts:1239-1243, tdd.ts:288-289) in the task path as well.
