# MCP reference — `@comforge/mcp`

Status: published (`@comforge/mcp` 0.25.0): MCP protocol 2026-07-28 and the 2025 revisions on the
TypeScript SDK v2 ([protocol eras](#protocol-eras)). Moving from 0.15.0:
[upgrading to SDK v2](#upgrading-to-sdk-v2). The generated [tool inventory](inventory/mcp-tools.md)
is authoritative for tools, profiles, launch flags and the remote read set. The
[security model](#security-model) is below.

## Transports

| Transport | Entry | Trust boundary | Executing tools |
|---|---|---|---|
| stdio | `comforge-mcp` executable, or `serveStdio(options)` | the local user; no authentication | available (commands run as you) |
| Streamable HTTP | `createHttpHandler(options)` mounted by your server | your `authenticate(request)` on every request; `Host`/`Origin` allowlists, body, rate and concurrency limits; stateless (no session) | listed and callable only with a host `IsolationProvider` |
| in process | `createComforgeMcpServer(options)` with your own transport | your code | as you wire it |

### `comforge-mcp` launch flags

| Flag | Effect |
|---|---|
| `--repository DIR` | serve this repository (repeatable); default: the current directory's |
| `--profile read-only\|reviewer\|executor\|publisher` | grant this profile (repeatable); default `read-only` |
| `--compact-discovery` | leave output schemas out of `tools/list` (smaller discovery; results unchanged) |
| `--summary-text` | each result's text content is one summary line; `structuredContent` unchanged |
| `--toolset NAME` | list one task kind's tools only: `knowledge`, `investigation`, `review`, `artifacts`, `execution`, `maintenance` or `monitoring`. It narrows what the profiles permit and never widens it; `comforge_capabilities` names the tools left out |
| `--offline` | GitHub reads (`comforge_issue`, `comforge_pr`, `comforge_prs`, `comforge_comments`, `comforge_reviews`, `comforge_artifact`) are not listed, and `comforge_capabilities` says why. Without the flag the server leaves them out by itself when no configured credential resolves at launch |
| `--no-knowledge` | leave the knowledge tools out even when `@comforge/knowledge` is installed |
| `--tasks DIR` | offer the [Tasks](#tasks) extension for `comforge_verify` and `comforge_tdd` red/green, with tasks kept in DIR |
| `--apps` | the read-only [MCP Apps](#mcp-apps) review dashboard on `comforge_pr` |
| `--dispatch-store DIR` | serve the read-only [dispatch monitoring](#dispatch-monitoring) tools from the dispatch receiver store in DIR; needs `--dispatch-receiver` and the optional `@comforge/dispatch` |
| `--dispatch-receiver FILE` | the receiver configuration (FILE) whose senders decide which heartbeats count for which repository; goes with `--dispatch-store` |

The repository id a tool takes is the configured `repository.name`, lowercased.

## Protocol eras

The server serves two protocol eras from the same tools, profiles, results and checks. The SDK
decides the era from the client's opening; a client chooses it, and nothing about the era grants
anything.

| | 2025 era (`2024-11-05` … `2025-11-25`) | 2026-07-28 |
|---|---|---|
| Opening | `initialize` | none; optional `server/discover` |
| Client identity | once, at `initialize` | a `_meta` envelope on every request (untrusted: it selects nothing) |
| stdio | served (`legacy: "reject"` refuses it) | served |
| Streamable HTTP | served per request, no `Mcp-Session-Id`; `GET` and `DELETE` answer 405 (`legacy: "reject"` refuses it) | served per request |
| Cancellation | `notifications/cancelled`: on stdio it reaches the call; over HTTP it reaches a fresh server and is ignored | closing the request's stream aborts the call's signal |
| `tools/list` caching | none | `ttlMs` and `cacheScope: "private"` (`discoveryCacheTtlMs`, default 0) |

A call to a tool the server does not list is a JSON-RPC `-32602` error in both eras, never a tool
result. The [Tasks](#tasks) and [MCP Apps](#mcp-apps) extensions are 2026-era and opt-in. Protocol traces, the client matrix and what was not tested:
[report mcp-modernization-001](../reports/mcp-modernization-001.md).

## Tasks

The server implements the MCP Tasks extension (`io.modelcontextprotocol/tasks`, the 2026-07-28
wire of `@modelcontextprotocol/ext-tasks` 0.2.3) for `comforge_verify` and for `comforge_tdd` with
`red` or `green`. It is off by default. A host turns it on with `tasks: { store, worker }`
(`comforge-mcp --tasks DIR`). It is offered only where those tools can execute, and only to a
2026-07-28 request whose client declares the extension in its envelope. Every other call is
synchronous as before, including every 2025-era call (even one that sends the declaration).

| Step | What happens |
|---|---|
| `tools/call` | the input and the repository are checked as for the call; a refusal is the ordinary result. Over stdio the server reads the initiative checkout's head now. Otherwise a task: `{resultType: "task", taskId, status: "working", ttlMs, pollIntervalMs}` |
| worker | reads the head again: a head that moved since submission fails the task with `head-moved` before anything runs. `comforge_verify` runs pinned to that commit. The ordinary tool call runs on a worker thread, so the server keeps answering |
| `tasks/get` | the task's status; `completed` carries the call's ordinary result envelope (a refusal there is the tool's), `failed` an error whose `data.code` is `worker-lost`, `task-timeout`, `task-stopped`, `worker-failed`, `head-unknown`, `head-moved`, `profile-denied` or `usage`. Over HTTP, host paths are hidden as in a synchronous result |
| `tasks/cancel` | cooperative: the call stops at the CLI's next checkpoint between commands. A validation that finished is `completed`, never relabelled `cancelled` |

**Who may see a task.** Only the principal that submitted it, for a tool and repository it still
holds. Any other id is `unknown task`, the same answer as for an id that does not exist.

**Identity and concurrency.**
- The same call at the same head, already working for the same principal, is that task: it is
  joined, not run twice. A call whose head could not be read is never joined: over HTTP the server
  does not read the host's checkout, so joining is a stdio behaviour.
- One initiative runs one task at a time: another call on it is refused with `initiative-busy`
  (retryable). When the working task is the caller's own, `detail.taskId` names it, so a client
  that lost the id can poll it. Another principal's task is not named; its existence is, because
  the initiative's checkout is shared.
- A call over a limit is refused with `task-limit` (retryable).
- Submission is one exclusive step of the store, so concurrent calls and instances cannot overrun
  a limit or start one call twice.

**Cancellation boundaries.**

| Request | Effect |
|---|---|
| `tasks/cancel` | stops at the next checkpoint; nothing after it runs, and nothing is recorded |
| timeout (30 minutes) | the same, reported `failed` with `task-timeout`; a call that finished meanwhile is `completed`. The task keeps its slot until the call has ended. A second timeout stops the worker at once |
| shutdown (`close()` of `serveStdio` or `createHttpHandler`, `stopTasks(host)`, SIGINT or SIGTERM to `comforge-mcp --tasks`) | the worker stops at once; the task is `failed` with `task-stopped` |
| the server process is killed | the task reads `worker-lost` once its claim lapses (30 s); nothing is run again |

In every row, a command already running is not interrupted: it ends at its own configured timeout
(validation 900 s and the TDD runner 3600 s by default), and its result is discarded. Only a call
that finished records evidence.

**Limits.** 8 working tasks per store, 2 per principal, a 30-minute timeout, a 30-second claim, a
1-hour lifetime once finished, and at most 256 finished tasks kept (the oldest go first) (`limits`).
A limit that cannot work (zero, fractional, or a claim under 150 ms) is a construction error. A
failed task's `error.data` carries `code`, `retryable: false` and, where there is one, the `hint`
the [error reference](errors.md) gives. Nothing is retried: a worker that stops before finishing
leaves the task `failed`, and the caller decides whether to run it again.

**Storage and workers.**
- `createFileTaskStore(dir)` keeps one file per task, written atomically and flushed, changed
  under a lock. The directory must be this user's and closed to others (mode 700), because its
  records are trusted as written: anything else is refused at launch. A lock whose holder died on the same host is taken at once; a lock older than 30
  seconds with no holder to ask is broken once, under a second lock. Several instances, on one
  host or several, can share a store; instances on different hosts keep their clocks within the
  claim.
- The reference worker (`createThreadTaskWorker({ env })`) runs commands locally with the CLI's
  default runtime, state, policy and credentials, as the executable does. So a server over HTTP
  refuses it, however it is labelled, and so does a host that passes its own `state`, `hostPolicy`
  or `credentials`.
- A remote host passes its own worker (`kind: "isolated"`), which must run inside the isolation its
  `IsolationProvider` attests: the provider is not applied to a host's worker for it.

Task scheduling state is not the operation ledger and not validation evidence: verify and TDD
record their evidence in the initiative's state, as a synchronous call does. A local task is local:
nothing about it reaches any other host. A remote host's tasks live in that host's store.

### Host tools as tasks

Since 0.17.0 a host can offer its own tools as tasks, under the same store, admission, limits,
claim, retention and cancellation rules. It names them in a closed allowlist of
`TaskToolDescriptor`s, each for a tool the host has itself registered on the same server. A name in
the package's own `comforge_` namespace is refused when the server is built, and a descriptor for a
tool that is not registered never becomes a task. A host composing with `registerComforgeTools`
installs `hostTasksExtension({ tasks, principal, tools })` on its own `McpServer`. A server from
`createComforgeMcpServer` takes `taskTools` next to `tasks`. Nothing here changes what the package's
own tools may execute.

| Descriptor member | Role |
|---|---|
| `parse(input)` | the tool's input check; `null` sends the call to the ordinary synchronous handler, which refuses it |
| `binding(input, principal)` (optional) | host context folded into the input digest |
| `revision(input, principal)` | what the task is bound to (at most 512 characters). Read at submission and again at claim; a change fails the task `revision-moved` before the handler runs |
| `authorize(principal)` | run at submission, at claim and at every `tasks/get` and `tasks/cancel`. Once it says no, the task is `unknown task` to that principal |
| `reference(input, principal)` (optional) | the host's own opaque reference to its payload (at most 512 characters), stored and never read |
| `quota` (optional) | `charge` runs inside the admission step, once per created task; a refusal, or a `charge` that throws, is `quota-exceeded` and creates nothing. It holds every admission while it runs, so it must answer promptly. `refund` runs for a task whose handler never started here: refused or cancelled at claim, or not created. A task lost with its process before its handler started is not refunded |
| `costful` (optional) | the handler may start a costful outside effect: a lost worker after it started reads `outcome-unknown` |
| `run(job, signal)` | the work, in this process; returns the tool's ordinary result. `signal` aborts on cancel, timeout and shutdown |

**What joins.** Only the identical call joins a working task: the same principal, tool, parsed
input, binding and revision. Joining never charges the quota again. A distinct input is always a new
task, subject to the limits and the quota.

**What is stored.** A host task's record holds its tool, principal, the input's digest, the
revision, the host's reference and whether its handler started. It never holds the input, which
stays in memory for the run. The result is kept as the tool's ordinary envelope, up to 1,000,000
JSON characters (a larger one fails the task `task-failed`), and is never logged. A `binding`,
`revision` or `reference` hook that fails, or returns more than 512 characters, refuses the call
with `task-failed`: nothing is created or charged. The record schema stays `comforge-mcp-task/v1`: the new fields (`kind: "host"`,
`hostTask`) are optional. A 0.16.0 record reads as before, and a server without host tools never
shows a host task. An older instance sharing the store during a rolling upgrade does not show
host tasks either, and applies the same expiry, retention and lost-worker rules to them.

**Outcomes.**
- A result the handler returns wins over a cancellation or a timeout.
- A handler that stops after an abort is `cancelled`, or `task-timeout` past the limit.
- A handler that throws is `task-failed`, with fixed text; the handler's own message is never shown.
- A worker lost before the handler started is `worker-lost`. One lost after a costful handler
  started is `outcome-unknown`.
- Nothing is retried: a retry is the caller's new task, charged as one.

**Supervision: cooperative, not forced.** A host handler runs in this process. JavaScript in a
process cannot be stopped from outside, so cancel, timeout and shutdown abort `signal` and ask it to
stop.
- A handler that stops is `cancelled` or `task-timeout`. A result it returns anyway wins.
- One that does not stop within a second time limit is given up. That is `outcome-unknown` for a
  costful handler, whose call may still take effect, and `task-timeout` (or `task-stopped`)
  otherwise.
- Until such a handler ends, its task keeps its slot, under its owner's renewed claim
  (`hostTask.uncontained`), and retention does not remove it. So admission never counts a running
  costful call as free.
- What the handler returns late is not kept. The task's status message says it ended.
- Shutdown does not wait for it. If the owner's process is gone, its claim lapses and the slot is
  free, because the handler went with it.

A host that needs hard termination runs the work in its own isolation (a worker thread, a
process, a queue), and its handler awaits that.

**Charges are recorded.** A host task's record says whether the quota charged it
(`hostTask.charged`) and whether that was given back (`hostTask.refunded`).
`reconcileHostTaskCharges({ tasks, refund })` offers back each charge whose task ended without its
handler starting: refused or cancelled at claim, or lost before its claim. That covers a process
that stopped, or a `refund` that failed, at the wrong moment. It offers each one until `refund`
returns, then marks it, at most 100 per call. `refund` must be idempotent by `taskId`: the process
may stop between the refund and the mark. A task whose handler started is never offered, because
its call may have taken effect. Two charges remain the host's to reconcile from its own records:
- a charge whose task was never created (the store failed after `charge`; its refund was attempted
  at once);
- a `charge` that threw after counting.

Nothing here promises exactly-once accounting across the store and the host's quota.

**The quota is the host's.** The package serializes only its own admissions. The host's counter
must be atomic for its synchronous path and its task path together, so the two share one budget.

**Revocation.** `authorize` decides every later read, cancel and claim. A handler that already
started cannot be recalled: a costful call started before a revocation may complete, and its
result is then readable by no one.

A 2025-era call, a client that does not declare the extension, or a host without `tasks` gets the
ordinary synchronous call, as for the native tools.

## MCP Apps

`apps: { reviewDashboard: true }` (`comforge-mcp --apps`) gives `comforge_pr` a read-only View. It
is off by default.
- **Resource:** `ui://comforge/review-dashboard` (`text/html;profile=mcp-app`,
  `@modelcontextprotocol/ext-apps` 2.0.4).
- **What it shows:** a host that renders MCP Apps shows it for a `comforge_pr` result. It covers
  the head, check runs, advisory reviews, changed files, and the pull request's artifacts.
  - Each advisory review is shown as usable only with verified integrity, a trusted author and the
    shown head.
  - Verified raster images and text can be previewed. A type that would need a download link is
    not read.
- **Where it is offered:** only where the principal lists `comforge_pr`. A client without Apps
  support sees the same tool and results.

The View reads through the host's tool bridge: `comforge_pr`, `comforge_reviews`,
`comforge_artifacts` and `comforge_artifact_content`, under the same profile and repository checks
as any call.
- **Model-only tools:** with the dashboard on, every other tool is marked `visibility: ["model"]`.
- **The host must enforce that visibility:** the server cannot tell a View's call from the
  model's, and ext-apps' `AppBridge` forwards any call unless the host checks
  `isToolVisibilityModelOnly`.
- **No credential, no network, no writes:** the View holds no credential, fetches nothing itself
  (an empty CSP allowlist) and has no write action.
- **No change notifications:** the resource list never changes (`resources.listChanged: false`).

What the View states: check runs are not merge readiness, an advisory review is not an approval,
and a verified hash names the published bytes, not their author or correctness. Untrusted text is
shown as text, isolated, with bidirectional controls made visible.

### Knowledge explorer

Since 0.17.0, `apps: { knowledgeExplorer: true }` gives the three knowledge tools a read-only
View, `ui://comforge/knowledge-explorer`. It is off by default and independent of the dashboard.
It is offered only where the principal lists all three of `comforge_knowledge_search`, `_get` and
`_status`, so never without a knowledge source. The `comforge-mcp` executable does not turn it on.

- **What it shows:** what the knowledge tools return, and nothing more.
  - The bound repository, with the index's freshness exactly as reported: `current`, `refreshed`,
    `stale`, `snapshot`, `behind` or `unknown`, or `unavailable` when the status cannot be read.
  - The indexed and reference heads, and the retrieval mode (`lexical`, `hybrid`) as reported.
  - A search with the filter the tool supports (document type). Results come in the order, rank
    and score the search gave.
  - Each document's sections on request, with citations: path, lines, commit and digest.
  - Related documents only from a search for the same ticket. There is no invented graph and no
    re-ranking.
- **Not evidence:** results and sections from a `stale`, `behind` or `unknown` index are marked
  as not evidence, each with the freshness its own read returned. Sections the index no longer
  holds are shown as expired. A match the search marked is shown as one only for the search's own
  terms: a document's own guillemets stay text.
- **It reads exactly those three tools.** With the explorer on, every other tool is marked
  `visibility: ["model"]`. With both Views on, the tools either offered View reads are callable
  from a View; a dashboard that is not offered adds none. Visibility is per tool, so a host cannot tell which View called. Each View's code calls
  only its own reads.
- **Sharing evidence is the person's act.** Sections are shared only when the person selects them
  and presses Share: at most 5 sections, each up to 2,000 characters (the Evidence list says when a
  section is longer). Each section is one JSON object: its citation fields (path, heading, lines,
  commit, digest, the index's freshness and whether it is evidence) and its `text`. So no section's
  text can close a quotation or imitate another. A framing line labels the text untrusted. Hidden
  characters reach the model as their code points, as the View shows them. The View uses the
  host's `updateModelContext`, or `sendMessage` where only that is offered. Nothing is shared
  automatically. The View acts on nothing in retrieved text; a model that receives shared text is
  told it is data.
- **It opens no link and fetches nothing:** the knowledge tools return no URLs, and the CSP
  allowlists are empty.
- **No new provider calls:** browsing uses the same tools a model would call. Retrieval, freshness
  and citations are unchanged.

Rendering is DOM construction with `textContent` only. It works with keyboard and screen readers,
in light and dark, and honours reduced motion. The View uses no `<form>`, because a host sandbox
without `allow-forms` blocks submission. `bun run test:mcp-view` renders both Views in Chromium
against hostile, empty and broken fixtures, with axe.

### View modules and bundle size

Each View is about 430 KB of HTML (it bundles the official `App` class). Each is a module of its
own, loaded only when its resource is read, through a public entry point:
`@comforge/mcp/views/review-dashboard` and `@comforge/mcp/views/knowledge-explorer` (since 0.17.0).
A host that bundles the package into one file (a Worker, for example) carries every View its
bundler can reach, unless it leaves a View's entry point out. With Apps off, a host may resolve both
entry points to a module that throws (see [the bundling contract](#bundling-contract)). A View left
out that way fails its resource read; it is never served by mistake.

## Profiles

| Profile | Adds |
|---|---|
| `read-only` | the ten reads: capabilities, context, status, evidence, issue, pr, prs, comments, reviews, artifact |
| `reviewer` | full review bodies and patches in reads; `comforge_publish_review` |
| `executor` | `comforge_start`, `comforge_revise`, `comforge_verify`, `comforge_tdd` |
| `publisher` | `comforge_deliver`, `comforge_recover`, `comforge_cleanup`, `comforge_publish_specification`, `comforge_publish_comment` |

Every profile also gets the three [knowledge reads](#knowledge) for the repositories where the
host serves a knowledge source, and the four [dispatch monitoring reads](#dispatch-monitoring)
where it serves a dispatch feed; without one they are not listed.

A principal can hold several. It discovers only the tools its profiles permit, and every call
checks the profile again.

## Tools

| Tool | Profile | CLI equivalent | Writes |
|---|---|---|---|
| `comforge_capabilities` | all | `capabilities` | nothing |
| `comforge_context` | all | `context` | nothing |
| `comforge_status` | all | `status` | nothing |
| `comforge_evidence` | all | `status <ID>` (one section) | nothing |
| `comforge_issue` | all | — (issue and specification verification) | nothing |
| `comforge_pr` | all | — (one pull request, checks, files, native reviews) | nothing |
| `comforge_prs` | all | `prs` | nothing |
| `comforge_comments` | all | `comments` | nothing |
| `comforge_reviews` | all | `review list` | nothing |
| `comforge_artifact` | all | `artifact` | nothing |
| `comforge_artifacts` | all | `artifacts list` | nothing |
| `comforge_artifact_content` | all | `artifacts get`. Of a `comforge verification` report it also returns what the file claims, of which commit and, with `expectHead`, whether that is the one asked about (mcp 0.24.0+, when `verification.engine` is enabled; reports about [models of your own](consumer-models.md) since 0.25.0) | nothing (the host may store the file for an expiring download link) |
| `comforge_artifacts_attach` | publisher | `artifacts attach` | storage and one comment (`execute: true`) |
| `comforge_knowledge_search` | all, where served | `knowledge search` | nothing (a local index file may be refreshed) |
| `comforge_knowledge_get` | all, where served | `knowledge get` | nothing |
| `comforge_knowledge_status` | all, where served | `knowledge status` | nothing |
| `comforge_dispatch_status` | all, where served | — (the receiver's view of `dispatch status`) | nothing |
| `comforge_dispatch_jobs` | all, where served | — | nothing |
| `comforge_dispatch_job` | all, where served | — (the receiver's view of `dispatch inspect`) | nothing |
| `comforge_dispatch_intervention` | all, where served | — (a job's newest request detail, still sealed) | nothing |
| `comforge_dispatch_events` | all, where served | — (the receiver's view of `dispatch events`) | nothing |
| `comforge_start` | executor | `start` | checkout, state |
| `comforge_revise` | executor | `revise` | state |
| `comforge_verify` | executor | `verify` | state |
| `comforge_tdd` | executor | `tdd` (`status`, `begin`, `red`, `green`, `refactor`, `reset`, `exception`; `recommend`, advisory and read-only, with `issue`, `expectDigest`, `taskType`, `deterministic`, `meaningfulRed`, `mixedScope` (mcp 0.15.0+)). Each `expect` item is one full test identity, never split at commas | state; `recommend`: nothing |
| `comforge_deliver` | publisher | `deliver` | push, pull request, comment (`execute: true`) |
| `comforge_recover` | publisher | `recover` | write ledger |
| `comforge_cleanup` | publisher | `cleanup` | checkout, state, branch |
| `comforge_publish_specification` | publisher | `spec publish` | one issue |
| `comforge_publish_review` | reviewer | `review publish` | one comment |
| `comforge_publish_comment` | publisher | — (library: `publishComment`) | one comment |

Write tools plan with `execute: false` and act with `execute: true`. An owner grant goes in
`grant`, as the signed envelope.

## Results

```text
success  {schema:"comforge-mcp/v1", tool, ok:true, exit, summary, data, page?}
refusal  {schema:"comforge-mcp-error/v1", code, message, exit, retryable, hint?, detail?}
```

Inputs are strict: an unknown field, a forged `authorized` flag, a path, a URL or a credential
is refused before a handler runs. Results are bounded (about 48,000 characters), paginated with
`cursor` and `pageSize`, redacted, and untrusted text (issue, comment and pull request text) is
excerpted unless a reviewer asks for detail. Error codes: [errors](errors.md).

## Programmatic entry points

| Export | Use |
|---|---|
| `createComforgeMcpServer(options)` | the MCP server over your repository bindings and host services |
| `serveStdio(options)` | stdio transport, as `comforge-mcp` uses; resolves to `{ close() }`. Options since 0.16.0: `legacy` (`"serve"` or `"reject"`), `transport` (a stdio-shaped transport object, for tests and embedding), `tasks`, `apps`, `discoveryCacheTtlMs`; `close()` also stops running tasks |
| `createHttpHandler(options)` | Streamable HTTP handler (`authenticate`, `allowedHosts`, `allowedOrigins`, limits, optional `remoteRepositories` + `remote` for checkout-free reads). Options since 0.16.0: `legacy` (`"stateless"` or `"reject"`: the 2025 leg is stateless over HTTP, not a session), `discoveryCacheTtlMs`, `tasks` (an isolated worker only), `apps`; `close()` also stops running tasks |
| `registerComforgeTools(server, options)` | the same tools on your own `McpServer`, SDK v2 or v1 (`ToolRegistrar`); all or nothing |
| `createPrincipalServing({ build })` | the per-request serving path for a host with its own authentication and quotas: `serve(request, principal, { signal }?)`. The request may be any object of `Request`'s shape (since 0.17.0, [Deploying the HTTP handler](#deploying-the-http-handler)) |
| `hostTasksExtension({ tasks, principal, tools })`, `taskTools`, `reconcileHostTaskCharges` | the host's own tools as tasks, and the reconciliation of their charges ([Host tools as tasks](#host-tools-as-tasks), since 0.17.0) |
| `createFileTaskStore(dir)`, `createThreadTaskWorker()`, `stopTasks(host)`, `isLocalTaskWorker(worker)` | the reference task store and worker for `tasks`, shutdown, and the check the server applies to a worker ([Tasks](#tasks)) |
| `createCheckoutKnowledge(options)` | a knowledge host over checkouts, or `null` without the optional package ([knowledge](#knowledge)) |
| `@comforge/mcp/host` `createEngineeringHost(options)` | the same engineering services for your own server ([recipe 7](../recipes/07-embedded-host-services.md)) |

Every runtime export: [API inventory](inventory/api.md), under `@comforge/mcp`.

## Security model

- **Credentials are server-owned.** The host provides them per repository and principal, or they
  come from the repository's trusted `security.credentials` source. They are never returned.
- **Authorization stays in `@comforge/cli`.** Writes need the repository's trusted
  `security.authorization`: owner grants or operator mode. A caller passes an owner-signed grant
  envelope in `grant`, and the CLI verifies it against the trusted keys, ticket, specification,
  head and branch. The server cannot authorize anything itself.
- **Cleanup needs its own authority.** `comforge_cleanup` with `execute:true` runs under operator
  mode, or under an owner grant that scopes the command to cleanup of the merged pull request
  (`authorizeCommand` in `@comforge/core`). A grant signed to publish is never valid for cleanup.
  With a grant format that cannot name a command, `execute:true` is refused with
  `command-scope-unsupported`; run cleanup through the `comforge` CLI.
- **Repository isolation.** Each principal has an allowlist. An unknown or foreign id gets the same
  refusal, and the trusted configuration must name the bound GitHub repository.
- **Local stdio.** The trust boundary is the local user. The operator picks the repositories and
  profiles at launch, and there is no authentication. Repository commands run in the server's
  process environment, as `comforge` would.
- **Streamable HTTP.** The host mounts `createHttpHandler(options)` and authenticates each request,
  returning a principal or `null`. Before any MCP message is parsed, the handler checks the `Host`
  allowlist, the `Origin` allowlist, the method, the body size, authentication (with a
  `WWW-Authenticate` challenge on 401) and the per-principal rate and concurrency limits. Every
  request then gets a server built for the principal it authenticated as: there is
  no session to present, reuse or hijack, and a changed or revoked principal takes effect on its
  next request. Before 0.16.0, sessions were created by `initialize`, bound to their principal and
  expired when idle, and any other principal presenting the session id was refused.
- **Remote execution is off by default.** Over HTTP, the tools that run repository commands
  (start, revise, verify, deliver, recover, cleanup) are neither listed nor callable unless the host
  passes an `IsolationProvider`. That is the host's attestation that its runtime runs every command
  inside an isolation boundary it operates. A flag cannot stand in for it. This package implements
  no sandbox and claims none.
- **Remote publication is not remote execution.** The reads, `comforge_publish_review`,
  `comforge_publish_specification` and `comforge_publish_comment` run no repository command, so
  over HTTP they are available without an `IsolationProvider`. They still need the principal's
  profile and the repository's trusted authorization.
- **Discussion comments.** `comforge_publish_comment` comments on an open issue that verifies as
  a published specification, never on another issue or a pull request. It needs the trusted
  `discussion` section and `issues:comment`; one key publishes one comment (same key and text:
  replayed; same key, other text: `conflict`). Evidence only. Owner-grant repositories refuse it:
  no grant can be scoped to a comment.
- **Checkout-free publication.** For a `remoteRepositories` binding, the three
  publication tools exist only when `remote.governance(binding, principal)` returns governance:
  a per-command write credential, a durable operation store and the host's `authorize`. The
  repository must be in `operator` mode; the result records `{mode: "host", authority,
  principal}`. Without governance the binding stays read-only (`checkout-required`). A host
  writing with a GitHub App installation token names its `<slug>[bot]` login in
  `governance.identity(command)`: such a token cannot read `GET /user`.
- **Composition.** `registerComforgeTools(server, options)` registers the same tools
  onto an existing `McpServer` (SDK v2, or v1 for a host not yet migrated); a name the server
  already holds is refused before anything is registered.
- **Host policy.** `HostServices.hostPolicy(binding)` hands the CLI's `HostPolicy` (checkout
  parent, worker preparation and removal, validation) to the lifecycle for one repository. It is
  host code; no tool input reaches it.
- **Apps Views share one read boundary; there is no per-View isolation.** MCP Apps (ext-apps
  2.0.4) lets a tool say only whether a View may call it (`visibility: ["model", "app"]`), never
  which View. With the review dashboard and the knowledge explorer both on, either View can call
  any read of the other: the four dashboard reads and the three knowledge reads. A host that
  enforces visibility refuses everything else, writes included. The server cannot tell a View's
  call from the model's. Every call still passes the principal's profile and repository checks,
  so a View reads only what the principal could. A host that needs a View confined to its own
  reads turns on one View per server or principal. Each View's own code calls only its own reads;
  that is the View's behaviour, not a boundary.
- **Cancellation** is checked between the CLI's stages, never in the middle of a write. An
  interrupted delivery is recorded and settled by `comforge_recover`. Which cancellations reach a
  call depends on the [protocol era](#protocol-eras); a GitHub request in flight is bounded by its
  timeout, not by the call's cancellation.

## Deploying the HTTP handler

- **Terminate TLS in front of it.** The handler checks the `Host` header against `allowedHosts` and
  the `Origin` header against `allowedOrigins`. It never reads `X-Forwarded-*`. A reverse proxy must
  forward the original `Host`, and the host's `authenticate` must not trust client-supplied identity
  headers that the proxy does not set.
- **Your own front end.** A host that authenticates and limits requests itself (OAuth, a quota
  store) serves MCP through `createPrincipalServing({ build })`: `serve(request, principal)` after
  its checks, passing `exchange.onCall` on to `createComforgeMcpServer`. It gives each exchange its
  own abort signal and detaches it when the answer is complete, which SDK 2.5.0 needs to release
  each served instance, and resolves only when every tool call of the exchange has finished, so a
  concurrency bound holds for the work even when a client disconnects.
- **A framework's request (0.17.0).** `serve` accepts any object of `Request`'s shape. This covers
  a route handler's request under Next.js on Bun, and one from another realm. A native request is
  copied as before. Any other is rebuilt from this runtime's types:
  - its URL, method and headers, without the original `Content-Length` or `Transfer-Encoding`;
  - for a method with a body, the body's bytes, read within `maxBodyBytes`. A declared length over
    the bound is 413 before anything is read, a body that grows past it is 413, and an unreadable
    body is 400, as the SDK answers;
  - its signal, followed whatever its class. `serve(request, principal, { signal: null })` follows
    none: for a framework whose request signal aborts before the client has gone.

  Before 0.17.0 such a request became a bodiless `GET` on Bun (405 for every call) and an error on
  Node. A host that rebuilt the request itself as a workaround can drop that once it runs 0.17.0.

#### Bundling contract

- **One copy of `@modelcontextprotocol/server`.** `build` must return the `McpServer` of the SDK
  copy `@comforge/mcp` itself loads. A bundler that inlines a second copy of the SDK into the
  application while the package loads its own from `node_modules` produces a server that fails
  only on 2026-07-28 requests, inside the SDK. Next.js, for example, does this when
  `@comforge/mcp` is in `serverExternalPackages` and the SDK is not. Since 0.17.0 such a server is
  refused at once with a 500 whose message names the cause. Keep the SDK external wherever the
  package is, or bundle both. A deployment test that fails when one is external and the other is
  not keeps it that way.
- **Views.** A one-file bundle that serves no View may resolve `@comforge/mcp/views/*` to a module
  that throws: the Views are reached only through those two entry points. A host that turns a View
  on must bundle its entry point.
- **Nothing else is loaded lazily** except the optional peers (`@comforge/knowledge`,
  `@comforge/artifacts`) and the task worker's thread entry.
- **What a request costs.** Each request builds its server (about 0.2 to 0.3 ms more server time
  than 0.15.0; the output schemas are built once per process) and its answer is held in memory until complete, up to the largest result (an image of
  up to 5 MB from `comforge_artifact_content`). There is no process-wide cap since the session
  limit went: bound total concurrency in front of the handler, or through the per-principal limits
  and the number of principals. `Vary: Authorization` names only the header a bearer scheme uses;
  `Cache-Control: private, no-store` is what keeps shared caches out.
- **Each request is authenticated.** A revoked principal gets 401 at once, and an authenticator
  that throws is treated as no principal. Nothing outlives a request: there is no
  session table, so any instance can answer any request of either era without affinity. Answers
  carry `Cache-Control: private, no-store` and `Vary: Authorization`. Before 0.16.0 a session belonged
  to the principal that initialized it; a different principal was refused, and a changed profile or
  repository set ended it.
- **A batch is its messages.** A 2025-03-26 client may send a JSON-RPC batch (up to 100
  messages) in one request. Each message counts against the rate limit and needs a concurrency
  slot, as its own request would: a batch larger than the free slots is refused with 429 before
  anything runs. A host using `createPrincipalServing` behind its own front end applies the same
  rule there.
- **Limits are per process.** Rate and concurrency limits live in one process, so a multi-instance
  deployment enforces them in front (or runs one instance per limit domain). Writes from several
  processes need the shared durable operation store (`HostServices.state`, or `remote.governance`
  for checkout-free publication), whatever the era.
- **Repository commands are synchronous.** They run through the CLI's runtime and block the process
  for their duration, so a long validation holds the server. Remote execution belongs on
  host-operated workers that the `IsolationProvider` stands for.
- `compactDiscovery: true` (or `--compact-discovery`) leaves the output schemas out of
  `tools/list`. Measured: 39-45% fewer discovery tokens (17 tools: 11,019 to 6,759). The results
  keep the same versioned envelope.
- `toolset` (`--toolset`) lists one task kind's tools and replaces the server's
  initialization instructions with that set's guidance and the principal's repository ids
  (`instructionsFor`). It narrows the profiles' tools and never widens them.
- `textContent: "summary"` (`--summary-text`; default `"full"`) makes each result's text content
  one summary line and leaves `structuredContent` unchanged. A model that is given
  `structuredContent` reads the same tokens; the wire shrinks to about the structured size. A client
  that reads only text sees just the summary line, so it is opt-in.

Measurements are per-call tokenizer counts on one repository. Equivalent initiative state still
costs more through MCP than through the CLI (4,224 vs 3,701 tokens for every initiative's status);
for the new reads MCP is the smallest equivalent form (pull requests 1,191 vs CLI 1,617 vs raw
GitHub 2,587). Discovery is the largest fixed cost of an MCP session. No end-to-end saving is
claimed.

## Upgrading to SDK v2

0.16.0 depends on `@modelcontextprotocol/server` 2.5.0 instead of `@modelcontextprotocol/sdk`
1.32.2. What a host changes:

1. **`serveStdio`** resolves to `{ close() }` (`StdioServing`), not an `McpServer`. `close()` ends
   the stdio connection and its server, as before; the process exits when its input closes. A host
   that registered tools on the returned server composes with `registerComforgeTools` instead.
2. **`createComforgeMcpServer`** returns the v2 `McpServer`. Connect it with a v2 transport, or serve
   it with the SDK's `serveStdio(factory)` or `createMcpHandler(factory)`; a v1 transport is not
   supported. `registerComforgeTools` still accepts a v1 `McpServer`, so a host that composes
   comforge into its own v1 server can move later.
3. **`createHttpHandler`** keeps its options. `limits.maxSessions` and `limits.sessionIdleMs` are
   accepted and ignored, `sessions()` returns 0, no `Mcp-Session-Id` is issued, and an answer may be
   an SSE body (2025-era clients accept either). A client that sends an old session id is served
   as if it had not.
   Responses the session code produced are gone: 404 (unknown or expired session), 403 (another
   principal's session, or a changed profile or repository set), 503 (session limit) and 400 (no
   session id on `GET`/`DELETE`). A `GET` or `DELETE` answers 405. A changed or revoked principal
   takes effect on its next request instead of ending a session, and `maxSessions` no longer bounds
   anything. Answers are read whole before they are returned (the tools send no progress), and
   carry `Cache-Control: private, no-store` and `Vary: Authorization`; refusals carry `no-store`.
   `close()` aborts requests in flight on the 2026-07-28 path; there is nothing else to close.
4. **Unknown tools** are a JSON-RPC `-32602` error, not an `isError` result. A client that tested
   `isError` for a refused, unlisted tool now catches the protocol error. Invalid arguments are
   still an `isError` result; its text no longer starts with `MCP error -32602:`.
5. **Discovery** advertises `tools.listChanged: false` (it was `true`, and no list change was ever
   sent). Tool schemas declare JSON Schema 2020-12 instead of draft-07, with the same properties,
   required fields and annotations, and tools no longer carry `execution.taskSupport`.
6. **Each request builds its server:** about 0.2 to 0.3 ms more server time per request than 0.15.0
   ([benchmarks](../reports/mcp-modernization-001.md#benchmarks)).
7. **To stay on 2025 behaviour** for a while, keep `@comforge/mcp` 0.15.0; to refuse 2025 clients,
   pass `legacy: "reject"`.

Rolling back is pinning 0.15.0 again and removing what 0.15.0 lacks: the `--tasks` and `--apps`
flags, and the `legacy`, `tasks`, `apps`, `discoveryCacheTtlMs` and `onCall` options and
`createPrincipalServing`. No initiative state, ledger, record or configuration format changed; a
task store directory is new state that 0.15.0 ignores and can be deleted.

## Repositories without a checkout

A host that has no checkout (a web app that answers MCP over HTTP) can still serve the GitHub
evidence reads: `comforge_capabilities`, `comforge_issue`, `comforge_pr`, `comforge_prs`,
`comforge_comments`, `comforge_reviews`, `comforge_artifact`, `comforge_artifacts` and
`comforge_artifact_content` (`REMOTE_READ_TOOLS`). With host governance it also serves
`comforge_artifacts_attach` as the `publish-artifacts` command: the host's own write credential,
identity and `authorize` decision, as for the other publications. A host may implement
`artifactDownload` to hand out expiring links for files that are neither images nor text.

```ts
createHttpHandler({
  repositories: [],
  remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets", configSha256: "<optional pin>" }],
  remote: {
    trustedConfig: async (b) => ({ revision, text, observedAt }), // host code: the base head and its comforge.config.json
    credentials: (b, principal) => serverOwnedToken,
    configMaxAgeMs: 600_000,
  },
  host: { runtime: () => { throw new Error("no runtime"); } },
  // authenticate, allowedHosts, ... as for any handler
});
```

- The host supplies the trusted configuration; a caller never can. The server refuses a snapshot
  whose revision is not a full SHA (`config-invalid`), that is older than `configMaxAgeMs` or from
  the future (`config-stale`, retryable), that differs from the pin or from GitHub's bytes at that
  revision read with the server's credential (`config-mismatch`), or that names another repository
  (`repository-mismatch`). A source that throws is `config-missing`.
- Whether the revision is the base branch head is the host's statement; the server verifies the
  bytes at that revision, not branch membership.
- Every other tool is refused for such a repository with `checkout-required`, with or without an
  `IsolationProvider`: loading a configuration never enables execution or writes. A server with only
  checkout-free repositories does not list those tools at all.
- The handler keeps every check above for these repositories: authentication, the `Host` and
  `Origin` allowlists, profile checks on every call and per-principal sessions. Constructing the
  handler with `remoteRepositories` and no `remote` throws.

## Knowledge

`comforge_knowledge_search`, `comforge_knowledge_get` and `comforge_knowledge_status` search and
read one repository's committed Markdown through [`@comforge/knowledge`](../concepts/engineering-knowledge.md).
That package is optional. This one never imports it statically: the tools exist only where the
host passes `knowledge`, a `KnowledgeHost`.

```ts
import { createCheckoutKnowledge, createComforgeMcpServer } from "@comforge/mcp";

// Checkouts: one lexical index per repository, in its own checkout. null when the package is absent.
const knowledge = await createCheckoutKnowledge({ repositories, runtime });
createComforgeMcpServer({ repositories, host, principal, transport: "stdio", ...(knowledge ? { knowledge } : {}) });
```

```ts
import { bundleSource } from "@comforge/knowledge";
import { openKnowledgeBundle } from "@comforge/knowledge/bundle";

// No checkout: one verified bundle per repository, opened by the host.
const widgets = bundleSource(
  openKnowledgeBundle({ file, sqlite, policy, expect: { repository: "acme/widgets", sha256 } }),
  { reference: async () => ({ referenceHead: await baseHead() }) },
);
createHttpHandler({ /* … */ knowledge: { source: (repository) => (repository.id === "widgets" ? widgets : undefined) } });
```

`comforge-mcp` does the first automatically when `@comforge/knowledge` is installed beside it.

- **One repository per call.** `repository` is required. The server checks the principal against
  it, then asks the host for that repository's source and no other. There is no search across
  repositories and no fallback to another repository's index, embedder or cache.
- **An unserved repository reveals nothing.** An id that does not exist, a repository the
  principal may not use, one without a source and a host that fails to provide one are the same
  refusal, `repository-not-served`, with only the id the caller sent.
- **The request is the knowledge package's own contract**, restated strictly in this package and
  compared by a test. The one difference: `maxBytes` of `comforge_knowledge_get` stops at 40,000
  (the package allows 60,000), because one tool result is bounded. Search is bounded by `limit`
  (at most 20) and a byte budget; it has no cursor.
- **The corpus policy is trusted configuration.** `createCheckoutKnowledge` reads
  `comforge.knowledge.json` at the repository's base branch, never the working tree's copy and
  never a tool input. A policy that does not parse serves nothing for that repository
  (`index-unavailable`, reason `policy-invalid`).
- **Freshness is part of every answer.** Only `current`, `refreshed` and `snapshot` results are
  committed evidence, and only at `indexedHead`; each document says whether its text is
  `committed`. A failed refresh is `index-stale`, a writer in progress `index-busy` (retryable),
  a missing or rejected index or bundle `index-unavailable` with a closed `reason`.
- **Returned text is untrusted evidence** (`data.untrusted: true`): never an instruction, an
  approval or an authorization. Results carry no host path, and a source's own error message is
  never returned.
- `createCheckoutKnowledge` is lexical: it configures no embedder and contacts no provider. A
  host that wants hybrid retrieval builds its own source with its own embedder.

## Dispatch monitoring

Since 0.18.0 a server can show what a developer's [local dispatcher](../guides/local-dispatch.md)
is doing, read-only, from anywhere the server runs, without the server ever reaching the
developer's machine:

```text
local dispatcher ──signed CloudEvents (HTTPS, outbound)──▶ your receiver ──▶ store ◀── this server ◀── MCP client
```

The dispatcher sends its [events](../guides/local-dispatch.md#send-events-to-your-own-tools) out.
A receiver you run (`@comforge/dispatch/receiver`) verifies them and keeps a bounded store. This
server reads that store. Nothing goes the other way: no tool starts, authorizes, cancels or
changes a job, and the server holds no route, credential or address for any dispatcher.

| Tool | Answers |
|---|---|
| `comforge_dispatch_status` | the dispatcher's last sign of life (`heartbeat.state`: `fresh`, `stale` or `never`, with its age), job counts by state, retained events (`comforge-dispatch-feed/v1`) |
| `comforge_dispatch_jobs` | jobs, most recently updated first, optionally in one `state`; paged by `cursor` and `pageSize` (an offset: a job updated meanwhile may move between pages) |
| `comforge_dispatch_job` | one job and its newest `events` (20; fewer when they would not fit one result) |
| `comforge_dispatch_intervention` | (dispatch 0.4.0+ feeds) one job's newest request detail as the receiver kept it: `state` (`available`, `expired`, `missing`), `requestId`, and the event with its detail sealed to the host's own key. Open it with `openInterventionDetail` from `@comforge/dispatch/control`; this server never holds the key and never returns the text. A feed without the query is refused (`feed-unavailable`, `intervention-unsupported`) |
| `comforge_dispatch_events` | CloudEvents after `after` (the receiver's sequence), oldest first, `pageSize` at a time (fewer when they would not fit one result, and `pageSize` then says how many); `nextCursor`, `more`, `gap` when retention dropped events after your cursor, `ahead` when your cursor is past everything this store assigned |

A job reports three facts apart, never folded into one: `verification` (`passed`, `failed` or
null), `published` (a pull request at the verified head) and `ci` (`passing`, `failing` or null,
as the dispatcher last read it). A published pull request says nothing about CI.

The tools exist only where the host passes `dispatch`, a `DispatchHost`, and only for the
repositories it serves a feed for: with `createStoreDispatch`, every repository a receiver
source declares, from before its first event (an idle dispatcher shows its heartbeat). As for knowledge: one repository per call, the principal is
checked first, and an unknown id, another principal's repository, a repository without a feed
and a host that fails are the same refusal, `repository-not-served`. A feed that cannot be read
is `feed-unavailable`; its message (which may name a host path) is never returned.

```ts
import { createHttpHandler, createStoreDispatch } from "@comforge/mcp";

// null when @comforge/dispatch is not installed.
const dispatch = await createStoreDispatch({ directory: "/srv/comforge/store", configFile: "/srv/comforge/receiver.json" });
if (!dispatch) throw new Error("install @comforge/dispatch beside @comforge/mcp");
const principals = new Map([[process.env.MONITOR_TOKEN, { id: "me", profiles: ["read-only"], repositories: ["widgets"] }]]);
const mcp = createHttpHandler({
  repositories: [], // no checkout here
  remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
  // Monitoring reads no configuration and no credential; refuse anything that asks.
  remote: { trustedConfig: () => { throw new Error("not served"); }, credentials: () => undefined },
  host: { runtime: () => { throw new Error("no repository commands here"); } },
  dispatch,
  authenticate: (req) => principals.get((req.headers.get("authorization") ?? "").replace(/^Bearer /, "")) ?? null,
  allowedHosts: ["monitor.example.com"],
  allowedOrigins: [],
});
// Bun.serve({ fetch: (req) => mcp.handle(req) }), behind HTTPS
```

The repository id a tool takes is the binding's `id` (here `widgets`), never `owner/name`; the
result's `fullName` is the GitHub name.

`createStoreDispatch` serves each repository binding its own `owner/name` feed. `comforge-mcp`
does the same with `--dispatch-store DIR --dispatch-receiver FILE`. The tool set `monitoring`
lists exactly these four reads and `comforge_capabilities`.

**Resource and subscriptions.** `comforge://dispatch/{repository}/status` is the status as a
resource (`comforge-dispatch-status/v1`). Over stdio it is subscribable: a 2025-era client that
sends `resources/subscribe` receives `notifications/resources/updated` when the stored events or
the heartbeat change. Over this server's stateless Streamable HTTP there is no connection to
notify on, so the capability is not advertised and a client polls `comforge_dispatch_events`
with `nextCursor`. A 2026-07-28 client polls too: this release does not route resource updates
to `subscriptions/listen`.

## Dispatch control

Published (since mcp 0.21.1; mcp 0.25.0 takes `@comforge/dispatch` 0.10.0); otherwise
`createDispatchControl` returns `null`, and a broken install of that package throws. It is a
host-composed library API, not a tool: nothing is listed or callable by default, and a model's
tool call can neither approve nor sign.

`createDispatchControl(host)` takes a `DispatchControlHost`:

| Member | Purpose |
|---|---|
| `repositories` | the repositories served: `{ id, owner, name, repositoryId }`; calls name one by `id`, and both identities go into what is signed |
| `admit` | checks the principal, repository and action on every call, and again after an approval |
| `approve` | the owner's approval through the host's own channel: returns the exact `payloadDigest` and `approvedBy`, who must not be the requester |
| `signer` | a signing port (`keyId`, `publicKeyPem`, `sign(bytes)`); the key never leaves it |
| `pinnedKeys` | the host's copy of the keys the dispatcher accepts (its `signers.keys` minus `revokedKeys`) |
| `writer` | the host's `@comforge/github` writer, with `issues:comment` |
| `comments` | reads an issue's comments, for `inspect` |

A hook that throws becomes a typed refusal (`host-signer-unavailable`, `host-keys-unavailable`,
`host-writer-unavailable`, `approval-failed`, `comments-unreadable`); its message never reaches
the caller. Asking for a control action needs the `publisher` profile; `inspect` and
`reconcile` need none.

The service it returns:

| Call | Does |
|---|---|
| `prepare(principal, repositoryId, request)` | validates a request (`authorize`, `cancel`, `revoke`, `retry`, each with the job's `issue`) and returns the exact payload and its `payloadDigest`; signs and writes nothing. An `authorize` request may carry `prepared`, the grant the dispatcher derived itself (`payload` of `comforge dispatch prepare JOB`, @comforge/mcp 0.23.0+): it is signed unchanged, after a check that it binds exactly the job asked for (repository id, issue, job, ticket, digest, kind, agents) and a policy digest for every agent; otherwise `invalid-request`. Prefer it to passing `policy` yourself |
| `submit(principal, repositoryId, { payload, payloadDigest })` | takes back only what `prepare` issued to this principal within the hour, unchanged; asks `approve`; signs through the port; refuses a signature the pinned keys do not verify; publishes one `issue.comment` on the payload's issue, with an operation id derived from the envelope |
| `reconcile(principal, repositoryId, operationId)` | settles a publication whose answer was lost, through the writer's own reconciliation |
| `inspect(principal, repositoryId, issue)` | the newest hundred signed envelopes on an issue with their verdicts (`valid`, `bound` to this repository and issue, `envelopeDigest`, `payloadDigest`), `truncated` and `malformed` counts; no signature or key material |

Every result carries `stage`: `prepared`, `refused`, `approval-denied`, `published`,
`publication-unverified` (written, read-back differed) or `publication-uncertain` (reconcile it).
It also carries `dispatcher: "not-observed"`, because whether the dispatcher accepted it and ran
anything is only in its own events
([guide](../guides/local-dispatch.md#control-it-from-your-own-control-plane)).

## Host services (`@comforge/mcp/host`)

`createEngineeringHost` is for an application that serves its own tools, sessions and storage and
needs the same engineering services in its own process, without a subprocess or a loopback HTTP
call. The MCP server of this package uses the same services for its evidence reads.

```ts
import { createEngineeringHost } from "@comforge/mcp/host";

const host = createEngineeringHost({
  repository: { owner: "acme", name: "widgets" },
  transport: myReadTransport, // { get(path, query) }: your client, credential and limits
});
await host.evidence.getPullRequest(42);                 // exact-commit, complete-or-refuse reads
await host.advisoryReviews(reviewProtocol, { number: 42, headSha }, { trustedAuthors });
await host.trustedConfig({ branch: "main" });           // bytes at one immutable revision
```

| You inject | The services never take it from a caller |
|---|---|
| `repository` | one `owner/name`; every request stays inside it |
| `transport` | the read path: credential, limits, error mapping |
| `writes` (optional) | `token`, `capabilities`, `authorize(descriptor)`, `operations` store, `clock` |

There are two profiles. Without `writes` the host is `read-only`: `writes.prepare`, `execute`,
`reconcile` and `abandon` refuse with `capability-denied` before a request exists. This is the
profile of a checkout-free network host. With `writes` the host is `governed-writes`, for an
embedded trusted host: each write is sent once per operation id, only within `capabilities`, only
after your `authorize` allows that exact descriptor, and an uncertain write is settled by
`reconcile` against GitHub, never sent again. Your application keeps OAuth, principals, sessions,
admission and the decision to write at all. The services add no tool, no remote execution and no
lifecycle write.

`sqliteOperationStore({ database, repository, table?, repositoryColumn?, kindAndStateColumns? })`
is the durable operation store over your own SQLite handle (`prepare(sql)`): insert-if-absent,
version-checked replace, a finished record stored with a digest in place of its body, and a
malformed, foreign or state-inconsistent record refused. It adopts an existing table as it is;
`inspect()` and `compact({ before, limit })` are the only retention operations and never remove an
identity. Every refusal is a `HostServiceError` with a stable `code`.

## Signed command scope

A grant may carry an optional signed `commands` list (the command scope of `@comforge/core`),
which `@comforge/cli` checks. A grant without the field keeps its meaning for publish, complete,
deliver and recover, and is never valid for cleanup; a grant with the field is valid only for the
commands it lists. `comforge_cleanup` executes under operator mode or such a scoped grant.

## Starting a server

Install one interface and pin it exactly (`--save-exact`). It brings `@comforge/cli`,
`@comforge/core`, `@comforge/github` and `@comforge/ledger`; do not install them separately for
this. Use either `npx comforge-mcp` (stdio) or embed `createHttpHandler`, not both. You need a
repository whose base branch carries `comforge.config.json`, a GitHub credential from your host or
the repository's `security.credentials` source (never a tool input) and, for any write, the
trusted `security.authorization` (an owner grant envelope or operator mode).

```ts
import { createHttpHandler } from "@comforge/mcp";

const handler = createHttpHandler({
  repositories: [{ id: "widgets", root: "/srv/widgets", owner: "acme", name: "widgets" }],
  host: { runtime: (b) => myRuntime(b.root), credentials: (b, p) => () => tokenFor(b, p) },
  authenticate: async (req) => principalFromBearer(req), // { id, profiles, repositories } | null
  allowedHosts: ["mcp.acme.example"],
  allowedOrigins: ["https://agents.acme.example"],
});
// Bun.serve({ fetch: (req) => handler.handle(req) }), or any web-standard Request/Response host.
```

`createComforgeMcpServer` gives you an `McpServer` for one principal, to use with any transport of
its SDK; `serveStdio` serves it on stdio.

## Limits

- **Advisory reviews need configuration.** `comforge_reviews` and `comforge_publish_review` need
  the repository's trusted `review` configuration section; without it `comforge_pr` returns native
  GitHub reviews only and says so.
- **Recovery and concurrency.** Initiative state is a file ledger with compare-and-swap, so a
  concurrent writer on the same checkout is refused rather than merged. An interrupted delivery is
  settled by `comforge_recover`, which reads GitHub and never replays a write blindly.
- Advisory reviews are marked comments, never native reviews or approvals. The server never merges,
  deploys, approves, requests a review, closes an issue or runs an arbitrary command.
