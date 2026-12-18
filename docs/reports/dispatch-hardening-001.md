# Dispatch hardening 001: from the first real consumer run to a repeatable operator flow (issue #175)

The first real run of a downstream consumer's approval through a signed control, a local
dispatcher and an agent ([#174](https://github.com/vikramrao1994/comforge/issues/174)'s E2E) did
not end in a governed pull request. The cause was not one bug. The approval was never applied,
the operator had no supported loop, the feed batched its events and counted launches twice, and
setup problems were found only after a launch. This change turns that run's findings, and the
owner's follow-up (post-merge cleanup and lifecycle events), into generic library contracts.
Specification: issue #175 (digest `6c912c1d…`) and its owner follow-up comment (G, H). The input
artifacts on the issue were pulled and verified byte-exact before the work began.

| State | candidate versions: `@comforge/core` 0.5.0, `@comforge/github` 0.8.0, `@comforge/dispatch` 0.4.0, `@comforge/cli` 0.24.0, `@comforge/mcp` 0.20.0 — unreleased (one round with #174's candidates) |
|---|---|
| candidate | yes: this branch, with a release intent per affected package and the round's version commits |
| merged | no: the owner's decision |
| published | no: `release.yml` publishes only a CI-proved `main` commit, after the owner approves the `comforge-release` environment |
| adopted | no: this repository's harness adopts only a published, read-back release |
| enabled | no: cleanup needs `repositories.<key>.cleanup`; lifecycle delivery needs `lifecycle: true` on a webhook target and a receiver source; attended watch needs `--attended` at a terminal |

## Audit

Checked against this branch's base (`3f8885a`, which already holds #174's U4/U5 as PR #176) and
the published dispatch 0.3.0, CLI 0.23.0 and MCP 0.19.0, before any change. "Confirmed" means
read in the source; "hypothesis" means consistent with the consumer's report but not proven
from its logs, which were not available to this change.

| Finding | Status | Where |
|---|---|---|
| A signed approval on an issue that predates the first scan is never applied: the preview scan queues nothing and the control poll reads only issues of open jobs | confirmed; that this is what happened to the consumer's 17:27 approval is a hypothesis (it fits an approval published before or at the first scan) | `scan`, `pollControl` |
| `run --once` never scans; `watch` is refused under the `attended` deployment, so an operator is left with a hand-written loop | confirmed | `runOnce`, `watch` |
| A second grant silently replaces the first and restarts its budget (`launchesUsed: 0`) | confirmed; consistent with "signed `maxLaunches` 1, local grant allowed two" | `attach` |
| Heartbeat and webhook delivery run only after `runJob` returns under `run --once`: events batched after the agent, heartbeat stale during it | confirmed; the reported 19:11 last heartbeat is consistent with it, not proven by it | `runOnce`, `afterCycle` |
| The feed's `attempts` counts `agent.attempt` events, two per launch: two launches read `attempts=4` | confirmed root cause | `receiver.ts` `summarize` |
| Setup failures before the launch record spend nothing; an unstartable spawn still spends one | confirmed (the second is kept: fail closed) | `runJob` |
| No check of links inside the governed checkout: a linked `.env` passes | confirmed | `validateCheckout` |
| Two state directories for one repository each keep their own nonce ledger | confirmed | `store.ts` (per directory by design) |
| `doctor` says nothing about keys | confirmed | `doctor` |
| Completion means a published pull request; the dispatcher never observes a merge or cleans up | confirmed | model, `reconcile` |
| No lifecycle event producer: `journalProducer` is the only `CloudEventProducer` | confirmed (ADR 0014 says so) | `events.ts` |
| No intervention (clarification or permission) request contract | confirmed | — |

## What changed

### Authorization and the operator's loop (A)

- **Backlog approvals.** The first `preview` scan reads each backlog issue's thread and queues an
  item only when an owner-signed authorization verifies for exactly it (key, repository, ticket,
  issue, digest, kind, expiry, revocation, allowed agents, unspent nonce). The control poll then
  applies it after the thread's cancels and revokes, as for any new job. The rest of the backlog
  stays unqueued.
- **One effective grant.** A different grant is refused (`authorization-conflict`) while the
  job's grant can still launch: bound to the job's current work, unexpired, unrevoked, a launch
  and an attempt left, an allowed agent. It is checked before the nonce is spent and again in the
  compare-and-swap. `authorize({ replace })` (`dispatch authorize --replace`) supersedes it
  explicitly, and the `authorized` event records what it replaced. Budgets are never merged.
  `status` names the effective grant: source, id, signer key id, used, authorized and remaining
  launches.
- **One supported cycle.** `runOnce({ scan })` (`run --once --scan`) scans, with the control
  poll, before it runs. `watch({ attended })` (`watch --attended`) runs the loop under the
  `attended` deployment only with consent at an interactive terminal. It never relaxes a
  declared deployment whose checks fail, and SIGHUP drains it.
- **One state directory per repository.** A per-account registry, one exclusively created file per
  repository id, refuses a second state directory before any writing action
  (`repository-owned-elsewhere`).
- **Diagnosis.** `doctor` names each repository's trusted keys by id and source, warns when there
  are none, and fails when a key id is ambiguous; the configuration is read once, so a key change
  needs a restart. It also lists the primary checkout's `.env` files by name. `--repository`
  scopes it.

### Preflight and isolation (B)

- **Checkout boundary.** Before a launch is spent, the governed checkout is walked, installed
  packages included, up to 200,000 entries; past that the scan fails closed. A link that resolves
  outside the checkout blocks the job as `checkout-unsafe` (`security-sensitive`, never retried),
  with only the link's name recorded. This checkout (32,156 entries, 764 links) scans clean in
  0.6 s.

### Runtime and events (C)

- **The pulse.** The heartbeat and a webhook delivery pass run on their own single-flight timer
  while an agent runs or the loop sleeps. The heartbeat is written only after recent progress (a
  cycle stage, a running job's lease renewal) or during an announced sleep, so a loop stuck on a
  hung read goes stale, and a dead process never looks alive.
- **Launches.** `JobSummary.launches` counts distinct attempt ids. `attempts` keeps its released
  meaning, now documented as an event count.
- **Tail.** `RepositoryFeed.tail()` (optional on the interface) reads newest first and returns
  `resumeAfter`. The oldest-first replay cursor is unchanged. MCP `comforge_dispatch_events`
  takes `order: "newest"`, never together with `after`. A feed without `tail` is refused
  (`tail-unsupported`), never re-sorted.

### Cleanup after the owner's merge (G)

- **Opt-in per repository.** `repositories.<key>.cleanup.mode`: absent, nothing is watched;
  `manual` observes and waits; `plan` records the lifecycle's exact steps; `execute` runs the
  lifecycle's own `cleanup`.
- **Allowed steps.** Only the dispatcher's own steps (checkout, local branch, cleaned mark) run
  unless the configuration also allows `remoteBranch` or `primary`. The run is bound to the
  approved steps and to the job's initiative: `cleanup`'s `allowSteps` and `expectInitiative`
  refuse anything else before a step runs.
- **What blocks or skips it.** A merge at another head than the published one (`head-changed`),
  closed without a merge (`skipped`), an active revision, a delivered revision (which takes the
  cleanup over), or the lifecycle's refusal.
- **Its own record.** The job stays `completed`; the cleanup state is a separate record,
  journaled as notes, and it is claimed by compare-and-swap with a token. It runs only from an
  automatic reconcile, is retried at most five times, and is watched for at most
  `min(watchDays, retention.days)`.

### Lifecycle events (H)

- **Contract.** `io.comforge.lifecycle.recorded.v1`: closed steps and outcomes, `origin`
  (`local-action` or `observed-external`), identifiers only (absolute paths refused). The id is
  hashed from repository, initiative, attempt and record entry, so it is stable across restarts.
  The order is time, then the step's place in the lifecycle. `parseLifecycleEvent` recomputes the
  id.
- **Projection.** The CLI's `lifecycleFacts` projects every attempt of an initiative record:
  start, adoption, revisions, verifications, delivery start and finish, publications,
  completions, host writes (a settled write is a new fact), the observed merge, cleanup steps and
  cleaned. `start` records `startedAt` and cleanup records `mergeObservedAt`. A fact without a
  recorded time is left out, never invented.
- **Read, deliver, receive.** `dispatch events --lifecycle` reads them, initiatives run by hand
  included. A webhook target with `lifecycle: true` is sent every in-scope id not yet delivered,
  with no time cursor (a late or unreadable repository is never skipped), and a refusal holds the
  stream with backoff. A receiver source with `lifecycle: true` accepts them under the same scope
  and identity pins, and keeps them out of the job projection.

## Verification

Every result in this section is from deterministic test doubles, plus a real-Git fixture with a
fake GitHub for the CLI. The [real run on GitHub](#real-github) follows. Commands run at this branch's head: `bun run lint`, `bun run typecheck`,
`bun run validate`, and the dispatch, CLI and MCP suites (`bun test --isolate`; 1,830 tests,
0 failing, before the version commits).

| Suite | Rows | What it covers |
|---|---|---|
| `packages/dispatch/test/hardening.test.ts` (45) | AUTH-02, AUTH-06, AUTH-07, OPS-01, OPS-02, RUN-01, SEC-01, G, H | first-scan backlog approval, its negatives (wrong issue, digest or key; comments off; idempotent rescans); conflict, explicit replace, spent and unlaunchable grants; status of the effective grant; scan-and-run; attended consent with and without a terminal and never over a failed declared deployment; heartbeat and delivery mid-run; a stuck scan going stale; `.env` links at the top and inside packages; the fence (claim before creation, rename, release, a damaged entry); doctor keys and `.env` names; cleanup in every mode and outcome, stale and live claims, plan-only recover, a cleaned job never claimed again, delivered revisions; lifecycle delivery in scope, once, after an outage, late facts, held refusals |
| `packages/dispatch/test/receiver.test.ts` (+6) | RUN-02, EVT-03, H | launches against duplicates; tail versus replay; lifecycle events opted in, refused when not, out of scope, identity mismatch, forged id |
| `packages/dispatch/test/lifecycle.test.ts` (4) | H | id stability, the consumer contract, forged or free-text fields, same-instant order |
| `packages/cli/test/lifecycleEvents.test.ts` (7) | H | the projection of a record: order, no free text or host path, no invented start, merge and cleanup facts, uncertain and settled writes, attempts, every fact passes the contract |
| `packages/cli/test/dispatch.test.ts` (+3) | OPS-01, AUTH-07, G, H | `--attended` refused without a terminal; flag placement; the fence across two configurations and on an owner command; **on a real Git fixture**: delivered, awaiting merge, merged by a person, cleaned by the lifecycle's own cleanup, the primary untouched, and the initiative's lifecycle timeline read back, identical from a new process |
| `packages/cli/test/cleanup.test.ts` (+2) | G | `allowSteps` and `expectInitiative` refuse before anything is removed |
| `packages/mcp/test/dispatch.test.ts` (+3) | EVT-03 | newest first with `resumeAfter`; never with `after`; a feed without a tail; lifecycle types; shrinking pages |

Existing tests changed where the contract changed on purpose: two re-authorizations of a job
whose first grant was still live now say `replace: true`.

**Test-first.** This repository configures no `workflow.tdd` runner, so no TDD gate was pinned.
Each slice's tests were written and run failing before the implementation. The exceptions are
the lifecycle contract module (`lifecycle.test.ts`) and the CLI fence test, which were written
alongside or after their code; mutation checks cover them.

**Mutation checks.** Each critical check was removed in a private clone and the suite that
should catch it was run. All 24 real mutants were killed. Three single-line mutants survived and
were each shown to be equivalent: the code guards the same outcome twice, and removing both
guards was killed.

| Removed | Result |
|---|---|
| backlog approval check; live-grant conflict; `liveGrant`'s attempts check | killed |
| pulse in `runOnce`; progress gate on the heartbeat | killed |
| checkout boundary; walking installed packages | killed |
| attended interactivity | killed |
| cleanup head binding, step allowlist, manual mode, plan-only recover, revision takeover, the claim token (attempts and `claimedAt` together), `allowSteps` in the lifecycle | killed |
| fence (library and CLI) | killed |
| launches as distinct ids | killed |
| receiver lifecycle opt-in; lifecycle id recomputation; delivery scope; held refusal (both halves) | killed |
| no free text in facts; a sending write reported as succeeded | killed |

**Independent reviews.** Three blind subagent reviews (authorization and security; recovery and
concurrency; runtime, events and API) read only the diff. Every finding below was reproduced by
a failing test and fixed in this branch:

- a stale `cleaning` claim was never retaken;
- a plan-only `recover` ran an executing cleanup;
- a claim could overwrite a finished cleanup;
- the cleanup run was not bound to its approved steps or its initiative;
- the boundary scan skipped package contents;
- the heartbeat stayed fresh while the loop was stuck;
- a grant that could not launch still blocked a new one;
- the lifecycle cursor could skip late facts;
- a settled write was never re-sent;
- a refused stream was drained;
- one damaged record stalled the stream;
- some step keys broke the contract;
- MCP could not select lifecycle types;
- `--lifecycle` was silently combined with `--deliver`;
- `validate` failed.

The findings accepted as limits are listed below.

## Real GitHub

On the owner's authorization (2026-12-18), on the disposable repository
`vikramrao1994/comforge-dispatch-e2e` (private, operator mode), with the candidate at `daac35c`
([e2e-real.json](../../evidence/dispatch-hardening-001/e2e-real.json)).

- **Real:** GitHub; the candidate CLI, dispatcher and MCP server; `comforge_publish_comment` as
  the owner's host; Claude Code 2.1.276 on its subscription sign-in; a signed-webhook receiver in
  its own process.
- **Not real:** the owner's approval. It was signed with a test key that the driver made and
  pinned only in this run's configuration, not on a hosted approval screen.
- **The linked `.env`:** made by a machine-level Git template hook. It stands in for a host's
  checkout setup, because the fixture's committed configuration was not changed.

| Row | On GitHub | Launches | Result |
|---|---|---|---|
| AUTH-02 | two issues published and approved before this dispatcher's first scan (one with the pinned key, one with an unknown key), with 95 older open issues; the first command was `run --once --scan --execute` | 1 | pass: the approved issue was found, authorized and delivered (draft PR #146, completion recorded); none of the backlog was queued; the unknown key's issue never launched |
| AUTH-01 | a new issue, approved, then `run --once --scan --execute` | 1 | pass: delivered (draft PR #148) |
| RUN-01 | the receiver's arrival times during each agent run (about 32 s each) | — | pass: job, attempt, lifecycle and heartbeat events arrived 16.3 s and 16.9 s after the agent started, while it ran (pulse every 20 s with `staleAfterSeconds` 60). 57 requests, 0 rejected, 0 duplicates |
| AUTH-07 | a second state directory for the same repository: `scan` and `run` | 0 | pass: both refused (`policy-denied`); nothing was written to the second directory |
| OPS-02 | `doctor --repository` with a missing agent executable | 0 | pass: `agent:claude-code` fails (`agent-unavailable`) |
| SEC-01 | a checkout whose setup links `.env` to a file outside it holding a canary value | 0 | pass: blocked `checkout-unsafe` (`env-link`, name only) before a launch was spent; the canary is in no file the run wrote. `doctor` named the primary checkout's `.env` |
| OPS-01 | `watch --execute --attended` outside a terminal | 0 | pass: refused (`attended-not-interactive`) before any cycle |
| H | `events --lifecycle` and delivery with `lifecycle: true` | — | pass: each delivered initiative's timeline (started, verified, delivery started, PR published, completion recorded, delivery finished) in order; 13 lifecycle events delivered, all accepted |
| AUTH-06 | two valid grants for one job | 0 | **not shown on GitHub**: the first scan read only the first grant. The owner's revoke of it was read before the second, which then applied as a new grant (a revoked grant never blocks a new one). The refusal is covered by the deterministic tests only |

Overhead (command time minus agent time): 86 s for the first command, which also read the
95-issue backlog's threads; 24.5 s for the next, including verification and delivery.

The run found one bug, fixed in `e0c5a39` with a regression test: `status` showed
`launches.remaining` 3 for a grant of 3 under `limits.maxAttempts` 2. It now never reports more
than the limit allows. Two scenarios did not go as written:

- **SEC-01 ran on another job.** `run --once --scan` chose the job left ready by the AUTH-06
  scenario, so that job's checkout got the link and was the one blocked. The scenario's own issue
  was left ready and never launched; its grant expires.
- **The unknown key's issue was queued later.** A later scan queued it as
  `awaiting_authorization` (`authorization-missing`). It was never launched.

## The owner's revision (R1 to R6)

The owner reviewed the partial completion at `daac35c` and asked for six items in the same pull
request and release round. Each was implemented in this branch. Its dispositions:

| Item | Disposition | What it is now |
|---|---|---|
| R1, repository-scoped agent policy | resolved (enforced by Claude Code; refused or acknowledged elsewhere) | `repositories.KEY.agentPolicy` in `inherit` (the 0.3.0 behaviour) or `enforce` mode: commands, read-only MCP servers, variables, PATH and required programs per repository. Under `enforce`, Claude Code gets the policy's allowlist, a strict MCP configuration, project settings only, and no edits to `.claude/` or `.mcp.json`. The committed settings may hold only `hooks` and `permissions` within the policy. Codex, OpenCode and declared adapters cannot enforce a command list or MCP set, so they are refused (`policy-unenforceable`) unless the operator acknowledges it per client. `dispatch policy` and `doctor` show the effective policy before a launch |
| R2, preflight and launch accounting | resolved | one typed preflight on the launch path, in the launch's context (its checkout, PATH and policy): required programs, project hooks, the repository's validation commands (present, and allowed by an enforced policy), allowed commands, MCP servers (program and arguments outside any checkout), provisioned `.env` files, widening settings. Each finding names its check, source, remediation and whether a retry can succeed. A failure spends nothing; the same grant runs after the fix. A spawn that never started refunds its launch and is no attempt |
| R3, portable intervention | resolved as checkpoint and answer (no live pause or resume: no client offers one) | typed requests in a `blocked` outcome, kept bound to job, specification, head and attempt with an expiry. Answers come from the owner locally or as signed envelopes (`comforge-dispatch-answer/v1`, a file or an issue comment). Each is verified, bound and used once. The work continues as a new launch only within the grant's remaining budget and the answer's own deadline, and only at the head the request was made at. An answer grants nothing. Hosts get prepare, sign and comment helpers in `@comforge/dispatch/control` |
| R4, audit stream and cleanup status | resolved for merges, grants, preflight, interventions and cleanup | the merge is recorded in the lifecycle in every cleanup mode, verified on its own and removing nothing. Grant receipts, preflight failures, intervention states and cleanup states (including a resumed stale claim) are journal events with stable ids. Recording a partial completion is kept apart from task success (`detail.completion`) |
| R5, observability and acknowledgements | resolved | grant receipts (`applied`, `refused`, `deferred`) in `status` and in the receiver's feed, so a host can tell published-not-observed from the rest. `nextAction` per job, bounded `activity` (never agent output), launches started versus attempts. Each repository's poll health is reported apart from the heartbeat and the webhooks |
| R6, bounds | resolved | the producer projects each record once per delivery pass, and only when its version changed. Lifecycle delivery has a floor: below the retention, or at or before the newest id trimmed from the bounded set (20,000), nothing is sent again. The floor survives restarts. Per-account fence: an accepted limit (below) |

The audit for R6 found a real defect, fixed with a failing test first: a fact older than the
retention had its delivered id pruned and was sent again on every pass.

**Tests.** `packages/dispatch/test/revision.test.ts` covers R1 to R6 and every review finding below.
Additions to `hardening.test.ts` (floor and ties), `receiver.test.ts` (failed spawns, receipts),
`packages/cli/test/dispatch.test.ts` (a real Git fixture each for `dispatch policy` with the
repository's own validation command denied, `dispatch answer` with the agent asking and continuing
under one grant, and the merge recorded in `manual` mode with a dirty checkout) and
`lifecycleEvents.test.ts`. At the revision's head: dispatch 443 tests, CLI dispatch and lifecycle
event suites 32, all passing.

**Test-first.** R3, R4's dispatcher side, R5's poll health, R6 and every review fix were written
failing first. R1 and R2 were written with their code and then checked by mutation.

**Mutation checks.** 31 guards were removed one at a time; 30 were killed:

- R1, R2 and R5 (16 of 16 killed): the policy refusal, enforced tools, strict MCP, setting
  sources, entryUnder, provisioned `.env`, denied validation, hooks, required programs, settings
  widening, MCP availability, the spawn refund, started attempts, grant observation and lasting
  conflict refusals. Two of these first survived, and the tests that kill them were added.
- R3 to R5 (14 of 15 killed): checkpoint negotiation, continuation within the grant, the head
  binding, single use, expiry, cancel precedence, the local policy, text redaction, single
  consumption, the merge observation, poll failures, the next-action remediation and receiver
  launches.
- The survivor is the answer's key lookup, which is redundant: the signature check refuses the
  same stranger with the same reason.

**Independent review.** Three blind subagent reviews read the revised code without the author's
conclusions: policy and preflight; intervention; audit, events and bounds. Every actionable
finding was reproduced by a failing test and fixed:

- the committed settings could widen an enforced policy through `env`, helper commands or plugins,
  or by being unreadable;
- the agent could edit its client's settings mid-run;
- an MCP server could take repository code as an argument;
- a hook parsed a shell built-in or a path with spaces wrongly;
- a hook name was unbounded in diagnostics;
- an error after a process started was refunded;
- an answer was dropped by a failed spawn;
- a continuation ignored a moved head;
- an answer had no deadline of its own, and a late one could never continue (the recovery clock);
- the journal held a guessable answer digest;
- signed answers ignored `authorization.signed`;
- a recorded answer showed a misleading reason;
- bidi controls passed;
- facts at the floor's instant were resent;
- the merge observation depended on unrelated cleanup checks;
- poll health said healthy when grants could not be read;
- one grant could get two receipts;
- a conflict refusal could age out.

Accepted, documented:

- Interpreter-style allowed commands (`bun test`, `sh check.sh`) run code the agent writes. A rule
  narrows the list; it does not confine the agent.
- The repository's own hooks run outside the list.
- PATH also holds the client's own and the system directories.
- `status` shows the agent's request text, sanitized and marked untrusted, on the dispatcher's
  machine only (events carry ids).
- Poll health is a last-writer-wins marker.

**Not repeated.** The real end-to-end run on GitHub ran at `daac35c`, before this revision. The
owner's revision asked not to repeat it, so R1 to R6 are proven by deterministic tests and real-Git
fixtures, not on GitHub.

## The owner's second revision (R7 to R10)

After the first revision (at `cbeedc2`), the owner asked for four more items, in the same pull
request and release round. Each was implemented in this branch:

| Item | Disposition | What it is now |
|---|---|---|
| R7, the question for a remote host | resolved (opt-in, outbound, sealed) | A pending request's detail (sanitized text, options, capability) is sealed to a host's pinned X25519 key (HKDF-SHA256, AES-256-GCM). It is bound to repository, job, request, kind, specification, head and expiry, and sent to that host's webhook target alone. Events, other targets and the default feed carry ids and states only. The host's receiver keeps a detail only from a source that opts in, and only from the source that sends that job's own events, for the request they say is pending. The feed query and `comforge_dispatch_intervention` return it still sealed; `openInterventionDetail` opens and checks it on the host. Answers keep the signed, owner-decided path and may be sealed to the dispatcher's own answer key, so their text is never in a comment in plain. No inbound port, no hosted Comforge service |
| R8, MCP authority | resolved for Claude Code; refused or acknowledged elsewhere | A server in an enforced policy is `proxied` by default. The dispatcher's own proxy admits only the listed tools from the server's own inventory. It refuses tools marked destructive, tools whose input schema differs from a pin, unlisted calls, resources, prompts, server requests and batches. The server runs outside any checkout with only its named variables. A server started as is must be `declared` and is shown as unverified. The guide states what each layer does and does not enforce (command rules, server selection, tool operations, OS isolation) |
| R9, refused lifecycle actions | resolved for actions through the lifecycle services (CLI and SDK) | A refused or failed action of a known initiative is recorded in a bounded audit beside the initiative's record, never in it, under the initiative the command resolved. It holds a closed command, code and outcome, with counts, and nothing caller-supplied. It is published as `io.comforge.lifecycle.refused.v1` to targets and receivers that opt in, and read with `dispatch events --lifecycle-refusals`. An unknown initiative and a usage error store nothing |
| R10, late facts and bounds | resolved, with an explicit gap rather than a complete history | Delivery runs through produced streams with per-target delivered ids, retention, a bound and a durable floor. A fact that turns up at or below the floor after an earlier pass is counted as a late arrival, by identity, and shown in `status`. A raised floor or a changed scope only rebaselines. The local record stays authoritative for reconciling. Each stream gets a share of a pass's budget, and `status` shows every stream's state |

**Measurement** (dispatcher side only, one machine, a stub receiver): one delivery pass over 5,000
lifecycle facts took 32 ms, and a repeat 10 ms. Over 20,000 it took 316 ms, and a repeat 140 ms.

**Tests.**
- `packages/dispatch/test/interventionRemote.test.ts`: sealing; two hosts' keys; wrong, stale or
  moved details; a planted detail; opt-in delivery and receipt; a host that sees only the feed
  reading the question and getting its signed answer applied; sealed answers.
- `packages/dispatch/test/mcpProxy.test.ts`: the proxy's messages, and its executable with a fake
  server that records what reached it.
- `packages/cli/test/lifecycleAudit.test.ts`.
- Additions to `revision.test.ts`, `hardening.test.ts`, `receiver.test.ts` and the MCP suite.

At the head: dispatch 475 tests, CLI 4 audit, 991 in the full CLI suite before revision 2's
review fixes, and 389 in MCP, all passing.

**Test-first.** Written failing first:
- R10's gap, R9's audit (CLI) and its event contract, R7's wiring and sealed answers;
- every review fix.

Written with their code, then mutation-checked:
- R8's proxy core;
- R7's sealing and detail contract.

**Mutation checks.** Of 21 guards removed one at a time, 18 were killed. Three are equivalent, each
covered by a second guard that refuses the same case:
- the detail producer's expiry (the stream's retention);
- the proxy's array check (the JSON-RPC version check);
- the sealed answer's key check (opening fails the same way).

Four first survived; their tests were added:
- a planted detail sent first;
- the detail opt-in;
- the opened payload's shape;
- the audit store's unknown initiative.

**Independent review.** Three blind subagent reviews read the code: remote intervention, MCP
authority, audit and retention. None found a way to call an unlisted tool, read a question in
plain text, or replay an answer. Each actionable finding was reproduced by a test and fixed:

- **Proxy:** server batches forwarded; stale admissions; duplicate names; error answers rewritten;
  the client's capabilities passed on; the server run in the checkout with the agent's whole
  environment; relative arguments; an unchecked proxy executable.
- **Remote intervention:** a detail could be planted by another source in the same repository, and
  the host's check did not require the head and digest; the payload was unchecked; the HKDF info
  lacked the recipient key; the answer key had a check-then-open race; `doctor` did not check the
  key type.
- **Audit:** phased initiatives were read under the wrong id; `revise`, `complete` and `cleanup`
  were never audited.
- **Delivery:** gaps were counted by number, not identity; one stream could starve another; held
  streams were hidden from `status`.

Accepted and documented:
- what a proxied server says (notifications, instructions, tool descriptions) still reaches the
  agent as untrusted text;
- another source scoped to the same repository can delay a detail by sending first, though it
  cannot make the host show its text;
- a refusal's `count` is as of its first send;
- a cursor reader can miss a refusal recorded a moment late (delivery cannot);
- the fence stays per account.

**Real GitHub.** The real run above is bound to `daac35c`: a test signing key pinned in the run's
configuration, no hosted owner approval, no merge or cleanup. Neither revision was run on GitHub,
as both asked.

## What was not run

- **The hosted owner screen and the rest of the real matrix.** The [real run](#real-github)
  used a pinned test key, not a hosted, Admin-only approval. Also not run on GitHub, so not
  passed:
  - AUTH-06's refusal of a second grant;
  - a merge and the post-merge cleanup (merging is the owner's);
  - kill windows and lost responses (deterministic tests only);
  - cross-host and TLS receiver latency;
  - Codex and OpenCode. No paid fallback was used.
- **The consumer.** Its production configuration, logs and `.env` link were not touched. Its
  checkout setup must stop linking `.env` before its next real run: from 0.4.0 the dispatcher
  refuses it (`checkout-unsafe`), and the guide's [Keep the agent inside its checkout](../guides/local-dispatch.md#keep-the-agent-inside-its-checkout)
  is the recipe.
- **Live pause and resume (R3).** No supported client offers a headless session that can pause and
  be resumed with a verified answer, so the contract is checkpoint and answer (see the revision
  above), not a live conversation.
- **OS isolation and egress control (R1, R2).** Policies and the preflight are checks in the
  client and on the launch path. Egress and filesystem confinement remain the `dedicated-user` or
  `container` deployment's.
- **The revision on real GitHub.** See the revision's last paragraph above.

## Limits

- **Same-user execution.** Attended mode, command allowlists and hooks are checks, not an
  operating-system sandbox; they do not confine the network. Only `container` or
  `dedicated-user` bounds what an agent's shell can read.
- **The boundary check sees links only.** Copies and hard links of a secret cannot be told from
  committed files. A terminal multiplexer counts as a terminal for attended consent.
- **The fence is per account.** Another account, another machine, or another `HOME` or
  `XDG_STATE_HOME` is not seen. One dispatcher per repository is a deployment requirement, and
  nothing claims exactly-once execution across hosts. An entry is released by deleting it.
- **A grant that loses the compare-and-swap after its nonce was reserved** keeps its reservation
  (denial of service only, never a launch).
- **Lifecycle events.**
  - Only what the lifecycle recorded becomes an event. Refusals write no lifecycle state; external
    changes appear once observed.
  - The first event a receiver stores under an id wins, so a sender holding that repository's
    secret could pre-empt an id.
  - Lifecycle and job events share the receiver's per-repository retention.
  - The producer reads each repository's lifecycle records on every pass, and projects only
    the changed ones. A host with thousands of initiatives pays a directory read per pass.
- **Cleanup.** A plan and an execute are two lifecycle calls. A base that changes between them is
  caught by `allowSteps`, not prevented.

## Next

1. Still owed on the fixture: a hosted Admin-only approval, AUTH-06 with both grants listed
   before the scan, and a merge followed by the cleanup.
2. Merge; approve the release runs; publish core, github, dispatch, cli and mcp in one campaign,
   core first; then the records pull request and the harness adoption.
3. Downstream: stop linking `.env`, adopt `run --once --scan` or `watch --attended`, and enable
   `cleanup` and lifecycle delivery where wanted.
4. Before enforcing a repository policy downstream, run `dispatch policy` and `doctor`. Add the
   repository's validation commands and the programs its hooks need.
