# Dispatch 001: a native local dispatcher for authorized work (issue #157)

An owner-authorized specification issue, or a revision a trusted review asks for, can now be run
without a person opening an agent session. A dispatcher on the owner's machine queues the work. It
starts the coding agent the owner is already signed in to (Claude Code, Codex or OpenCode) in the
governed checkout, then verifies and delivers through the published lifecycle. The new optional
package is `@comforge/dispatch`, behind `comforge dispatch` in `@comforge/cli`. Specification:
issue #157 (specification digest `c180af49…`), executed at the owner's request. The
design inputs are the nine artifacts attached to the issue. Base: `7e72361`. Tested head: the head
this report is committed in. Decision: [0014](../decisions/0014-local-dispatch.md). Raw results:
`evidence/dispatch-001/`.

| State | `@comforge/dispatch` 0.1.0 and `@comforge/cli` (next minor) |
|---|---|
| candidate | yes: this branch |
| merged | no: the owner's decision |
| published | no: after merge, through the release workflow; `@comforge/dispatch` first needs its GitHub environment and rulesets ([owner actions](#owner-actions)) |
| adopted | no: this repository's harness adopts only a published, read-back release; a downstream consumer decides for itself |
| enabled | no: nothing is enabled anywhere; the dispatcher is off until a local configuration says `enabled: true` |

## Audit

- **Baseline.** The harness pins `@comforge/cli` 0.21.0 and `@comforge/mcp` 0.16.0. The release
  records give core 0.4.0, ledger 0.1.1 and cli 0.21.0. The dispatcher depends on the published
  core 0.4.0 and ledger 0.1.1 contracts only.
- **Reuse.** The lifecycle already exposes `start`, `revise`, `verify`, `deliver` and `status` as
  services (`createLifecycleServices`), so the dispatcher needs no lifecycle code of its own. The
  `@comforge/ledger` file adapter offers versioned compare-and-swap without locks. That is enough
  for the job ledger, fencing, concurrency slots and replay records. The GitHub reads (issues with
  their specification digest, pull requests, the latest verified trusted advisory review, comments)
  exist in `@comforge/github` and the CLI's governance commands.
- **Authority.** A published specification and an advisory review are evidence: core's
  `ADVISORY_REVIEW_NOTICE` says a review is "not an authorization to implement a revision". The
  owner grant binds a GitHub write to a candidate commit, which no one knows before the agent has
  run. A dispatch authorization is therefore a separate record, and `deliver` keeps the grant or
  operator check it already has.
- **Related work.** MCP Tasks (#153) and the knowledge explorer (#154) are untouched: no job id
  is an MCP task id, and nothing here depends on unreleased MCP code. The hosted Worker and
  `@comforge/mcp` gain no dependency.
- **Clients.** The headless contracts were read from the installed clients' own help (Claude
  Code 2.1.276, Codex CLI 0.175.0, OpenCode 2.4.5) and then exercised for real
  ([real clients](#real-clients)). Claude Code's `auth status --json` reports `loggedIn` and
  `authMethod` without a secret, and `codex login status` names the method. OpenCode's only
  sign-in listing also lists credentials, so the dispatcher never runs it.
- **Design inputs.** The attached state machine, example configuration, integration contracts,
  threat model and verification matrix shaped the result: a `discovered` state, the
  configuration's shape (`sources` with `bootstrap: "preview"`, `limits`, `delivery.autoMerge:
  false`, `events.includePrompts: false`), the event envelope (event id, sequence, attempt id,
  repository id, ticket, reason code, duration; no host path), and the queue and job-detail
  layouts of `status` and `inspect`. Where the shipped names differ from the inputs, which call
  them illustrative, the reference documents the shipped contract.

## Design

[Decision 0014](../decisions/0014-local-dispatch.md) records the options and the choice. In short:

- **Package.** `@comforge/dispatch` depends on core and ledger. Its seams are typed ports:
  `TrackerPort` (GitHub reads), `LifecyclePort`, `TriggerSource`, `EventSink` and `ProcessPort`.
  The CLI loads it as an optional peer and implements the ports with its own services, so the
  dispatcher adds no write path.
- **Authorization.** One authorization per job, bound to the repository's name and numeric id, the
  ticket, the issue and the specification digest, plus the pull request, reviewed head and review
  digest for a revision. Its scope names the agents, launches, delivery and expiry. It is either an
  Ed25519-signed `comforge-dispatch-authorization/v1` checked against the repository's committed
  owner keys, or a local `dispatch authorize` with `--expect-digest` or `--expect-head`. Each
  nonce is accepted once. It is checked again before the launch and before the delivery.
- **Jobs.** The job id is a hash of the job's identity. A claim is a compare-and-swap whose
  version is the fencing token; concurrency slots are reserved by compare-and-swap; nothing
  ambiguous is repeated.
- **Agents.** Each client runs headless with prompts denied, never a bypass. The executable is
  resolved outside every checkout. The environment is an allowlist without credentials, the
  prompt a fixed template, and the supervisor owns the process group, timeout, output bounds and
  redaction.
- **Completion.** The agent's word is evidence. A job completes only with a new, clean head,
  `verify` passing at that head, `deliver` complete, and the lifecycle's record read back as
  published.

## Verification

| Matrix item (issue artifact 08) | Where it is proven |
|---|---|
| End to end, initial and revision | `packages/dispatch/test/dispatcher.test.ts` ("an initial specification, end to end", "revisions"); `packages/cli/test/dispatch.test.ts` on a real Git fixture: `start`'s checkout, a real agent process that commits, the real `verify`, `deliver` to the fake GitHub, the lifecycle record read back |
| Authorization negatives | dispatcher tests: none, wrong digest, tampered, untrusted key, expired, issued in the future, other digest, repository or kind, replayed nonce, disallowed agent, revoked and expired before launch, edited specification, moved head, plain comment text, forks, untrusted or non-actionable reviews, closed pull requests |
| Persistence and concurrency | two stores racing for one claim; six OS processes racing on the file ledger (`units.test.ts`); limits; lease expiry (claim back to ready, later stages uncertain, the old holder fenced); a crash between the recorded launch and the process identity; recovery with a live process (pid and start time) |
| Process | a timeout ends the whole process tree; bounded, redacted output; abort; missing executable; exit, timeout, blocked, no commit, dirty tree, no outcome; API-key sign-in and old versions refused before any checkout exists; no bypass flag in any adapter's arguments |
| Git fixtures | the real-Git CLI test; the primary checkout stays clean; the agent's environment carries no GitHub token |
| Delivery | draft versus ready (both the authorization and the configuration must allow ready); none leaves it to the owner; refused is blocked, ambiguous or unread back is uncertain, never retried |
| Owner controls | pause, cancel (queued, and running: the process group ends), retry bounded by launches, events with a cursor, enqueue refusing anything but typed identifiers, watch draining |
| Hook | `packages/cli/test/toolPolicy.test.ts`: 19 spellings of steering the dispatcher denied (`npx`, `bunx`, the harness entry file, `node …/cli.js`, flags before the action), read-only actions passed |

Review regressions are in `packages/dispatch/test/review.test.ts` and the CLI's adversarial
real-Git cases (an agent that loosens its own settings, an agent that plants a Git `fsmonitor`).
Totals at the tested head: 81 tests in the dispatch package and the CLI's dispatch tests, 241 in
the tool policy, and the full suite (see [validation](#validation)).

## Real clients

Each installed client ran once, isolated: a local Git fixture, the in-process fake GitHub, a
specification asking for one committed file, delivery `none`, and the client's own subscription
sign-in. No real remote was involved and no paid API was called (`evidence/dispatch-001/smoke.json`).

| Client | Result | What the run found |
|---|---|---|
| Claude Code 2.1.276 (`haiku`) | completed in 20 s; `verify` PASS at the agent's commit | The structured outcome arrives through `--json-schema`. With `USER` and `LOGNAME` absent, `auth status` reports not signed in: the macOS keychain lookup needs them. The guide's scheduler unit now sets them. With `Bash` limited to `git`, the agent could not read its brief and reported `blocked`; the job stopped there, as designed. |
| Codex CLI 0.175.0 | completed in 21 s; `verify` PASS | **Defect, fixed.** `workspace-write` keeps Git metadata read-only, so the commit was refused, `codex exec` rejected the approval request, and the job ended `blocked`. Codex now gets `--add-dir` for exactly the checkout's Git directory and the shared objects, refs and logs. |
| OpenCode 2.4.5 | completed in 50 s; `verify` PASS | **Defect, fixed.** `opencode v2.4.5` did not parse, so the client was refused as an unsupported version. Its sign-in had to be accepted explicitly (`acceptUnverifiedAuth`). |

Not verified for real: delivery to a real GitHub repository (the fake GitHub covers it in the CLI
test), Linux and Windows hosts, and Node as the runtime of the real-client runs.

## Benchmarks

**Method.** A disposable script, not kept in the repository, drove the dispatcher with fake
tracker, lifecycle and agent ports over the real file ledger in a local temp directory. It ran on
macOS 26.5.1, an Apple M2 Pro and Bun 1.4.1, with 200 specification issues and one run. It covered
a first scan with recording, a steady-state scan, a local authorization per job, `runOnce` per job
through the full pipeline, the same port calls made directly without the dispatcher, reading every
event, retention one day later, 8 OS processes racing to claim 64 ready jobs, and 10 s idle. Raw
numbers: `evidence/dispatch-001/benchmark.json`.

| Measure | Result |
|---|---|
| Dispatcher overhead per job (`runOnce`, fake ports) | p50 33.7 ms, p95 38.4 ms (direct port calls: 0.05 ms). Almost all of it is the ledger's fsynced writes, about 15 per job; an agent run takes minutes |
| Local authorization | p50 1.1 ms |
| First scan, 200 issues | 2.1 s (each queueing reads the index: quadratic, bounded by `maxQueued`, at most 1000) |
| GitHub reads per scan | first scan: 1 listing and 200 specification reads; steady state: 1 listing (the cursor filters unchanged issues). Repository identity: once per five minutes in the CLI |
| Duplicate launches over 200 jobs | 0 |
| 8 processes × 64 jobs racing to claim | 64 claims, 0 duplicates, 0 unclaimed, 0.43 s |
| Disk | queued: 2.0 MB; after 200 runs: 14.2 MB (3,801 files); after retention: 1.7 MB (about 8.7 KB per finished job). Identities are never deleted |
| Events | 2,400 read in 41 ms with cursor paging |
| Idle | 36 ms CPU over 10 s; RSS 133 MB, measured in the benchmark process after the workload, so an upper bound |

Not measured: token use (no paid calls were made, and nothing is claimed about tokens), GitHub
rate-limit behaviour against the real API, and Linux or Node.

## Independent review

Four reviewers ran blind, read-only and on subscription models only. Each saw the code and the
specification but not this report or decision 0014: security; lifecycle and recovery;
architecture and the adapter API; UX and docs. They found 45 defects, and 40 are fixed with a
regression test (`packages/dispatch/test/review.test.ts`, the CLI's `dispatch.test.ts` and
`toolPolicy.test.ts`). Five are recorded as limits or follow-ups.

| Finding | Severity | Disposition |
|---|---|---|
| SEC-1 a flag before `dispatch` hid the control word from the hook | high | fixed: the rule is position-free and denies `dispatch` followed anywhere by a control word |
| SEC-2 `bun run harness -- dispatch …`, the CLI source entry and `--record=true` passed the hook | medium | fixed for every runner and spelling found; a command built from a shell variable stays opaque (a hook limit) |
| SEC-3 Git in the agent's checkout ran with the dispatcher's environment and the checkout's own config (`core.fsmonitor`) | high | fixed: credential-free environment, fsmonitor and hooks off, and a Git config or hook fingerprint before and after the run. Proven on a real Git fixture: a planted fsmonitor never runs |
| SEC-4 an agent can edit the dispatcher's configuration and state; the default was unrestricted `Bash` | medium | narrowed: the hook denies writes to both, and the default tools are an explicit list. Same-user editing through a shell the hook cannot read remains a stated limit, so unattended use needs host isolation |
| SEC-5 in a revision, the agent's client settings came from the pull request head | medium | fixed: settings must equal the base before the launch and after the run |
| SEC-6 dispatcher-side secrets were not masked in captured output | low | fixed, and any `_KEY` variable now counts as secret |
| SEC-7 the configuration was checked, then read again by path | low | fixed: read from the checked descriptor, no link followed, directory checked |
| SEC-8 signed authorizations in comments can be crowded out (last 200 comments) | info | limit: denial of service only; pass the file instead |
| LC-1 a crash between creating and indexing a job stranded it | high | fixed: indexed first, repaired on rediscovery |
| LC-2 an owner's cancel was lost when the holder died | high | fixed: reconciliation cancels it |
| LC-3 recover plus retry could start a second agent after an unrecorded launch or an ambiguous delivery | high | fixed: `confirm-required` until the owner's `--confirm` or the lifecycle's published record |
| LC-4 cancel bypassed uncertain | medium | fixed: refused; recover first |
| LC-5 retention dropped retriable failed jobs | medium | fixed: terminal states only |
| LC-6 cancel decided outside its compare-and-swap | medium | fixed |
| LC-7 an uncertain job released its slot while its agent might run | medium | fixed: the slot is kept until recovery |
| LC-8 a dispatcher shutdown made work terminal; abort was not checked before launch or delivery | medium | fixed: retriable `failed`, checked at both points. The lifecycle's own steps take no signal, as before |
| LC-9 one held-back job stalled the queue; own stale slots were kept | low | fixed |
| LC-10 watch leaked listeners | low | fixed |
| LC-11 a descendant holding stdout could hang a run | low | fixed: settles 5 s after the agent exits |
| LC-12 a crash after spending a nonce voided the authorization | low | fixed, without ever resetting a job's launches |
| LC-13 wall-clock jumps shift leases and slot freshness | low | limit, documented in decision 0014 |
| LC-14 a late SIGKILL could reach a reused pid | low | fixed |
| ARC-1 a third-party adapter could not be written or configured | high | fixed: `AgentEntry`, `firstSemver` and `validOutcome` are exported, and adapter settings live in `options`. The CLI runs only the built-in adapters; another adapter needs an embedding program |
| ARC-2 inert capabilities, an unverified `hooks: true` | medium | fixed: `hooks` says when hooks run, and `doctor` reports it |
| ARC-3 a second copy of signed-envelope verification | medium | follow-up: a shared primitive in `@comforge/core` needs a core release |
| ARC-4 records read without tolerance for newer versions | medium | fixed: an unknown state is a typed refusal, and the prompt checks only the fields it uses |
| ARC-5 a wide API surface; signing in the runtime entry | medium | fixed: internals unexported, signing at `@comforge/dispatch/sign`. Named result interfaces are a follow-up |
| ARC-6 lifecycle errors mapped to the wrong codes and exits | medium | fixed: codes pass through with their exit class |
| ARC-7 flags of other actions were silently ignored | low | fixed: refused (`usage`) |
| ARC-8 the CLI copied the specification marker | low | fixed: the configured namespace |
| ARC-9 type-only peer import | low | accepted, as with artifacts; the peer pin is raised in the version PR |
| ARC-10 MCP bundle externals | low | no change: the MCP server never loads dispatch |
| UX-1 to UX-13 | high to low | fixed: `doctor` diagnoses a missing configuration; the guide's flow matches `bootstrap: "preview"` (authorize by name with the digest the scan prints); outputs re-recorded, and the unreleased status stated; the configuration keys and job reasons are referenced; `status` and `inspect` follow the mockups (source, last scan, authorization, full digest or head, the exact next command); the dry run is shown first; the systemd unit is fixed |

After the fixes, the Claude Code smoke run was repeated on the final head ([real clients](#real-clients)).

## Revision 2: unattended recovery

The owner's revision of pull request #161 (issue #157, 2026-12-15, reviewed head `fdaf161`) asked
for the merge blockers to be fixed and for the dispatcher to recover by itself, within bounds,
from failures, crashes and provider outages. This section reports that work. Everything above
describes the first delivery and still holds, except where this section says otherwise.

### Merge blockers

The three failing checks had two causes, and neither was in the dispatch package:

| Check | Cause | Fix |
|---|---|---|
| Release rehearsal | the run was on a tree from before `main` recorded the `@comforge/mcp` 0.17.0 release; the rehearsal built 0.17.0 from it and was refused (`version-reused`). Nothing in this branch causes it | none needed in the branch: CI runs on the merge with the current `main`. The branch conflicted with `main` in one place (the report list in `docs/README.md`), which would have stopped CI from running at all; the list entry moved so the merge is clean. On that merged tree the rehearsal passes locally for all nine packages |
| Website | the architecture page's diagram source changed with the new package, but its rendered assets and the package-count claim (8) were the old ones | both regenerated from their sources; every website step passes locally, 215 end-to-end tests |
| CI gate | it reports the two above | follows them |

`main` is not merged into the branch: the lifecycle requires every commit of a governed branch to
carry its ticket, and `verify` refuses a branch that contains the base's commits. The owner's
"Update branch" before merging is the accepted way to bring it up to date.

The repository's required checks, read from its rulesets, are `Lint, types, repository validators,
security` and `CI gate`. The checks at the delivered head are GitHub's to report: this report does
not claim them.

### What was added

- **A failure taxonomy** (`recovery.ts`): every job reason is transient, repairable,
  provider-unavailable, permanent, security-sensitive or ambiguous. Only the first three are acted
  on automatically; an ambiguous one only after the actual state was read back.
- **Durable recovery state** on the job: a checkpoint, the class and reason, the next step and
  when, the automatic count, the candidate head, the remote as last read, the last verification
  result and the verified head. All additive, optional fields of `comforge-dispatch-job/v1`.
- **Bounds.** Capped exponential backoff with jitter; `recovery.maxAutomatic` steps and
  `recovery.giveUpAfterHours` per job, on top of `limits.maxAttempts` and the authorization's
  launches (at most 3). Authorization, pause, cancel and the lease are checked before every step.
- **Corrective launches** continue in the same checkout with a continuation prompt of typed
  identifiers. A dirty tree, earlier commits and a failed verification stay; the dispatcher never
  resets, discards or commits.
- **Delivery reconciliation.** An uncertain delivery is read back: the remote branch and pull
  request must be the job's own at the verified head, and the lifecycle's write ledger must have
  no unknown write. Then the lifecycle's own idempotent `deliver` resumes. The dispatcher adds no
  write path and never forces a push.
- **Continuity across providers.** A usage limit, lost sign-in or outage rests the agent. The job
  waits or, with `recovery.switchAgents`, continues on the next agent its authorization names.
  The handoff is the checkout and typed facts: no client session, no words of the first agent.
- **Declared adapters**: a third-party client as a validated data contract in the trusted local
  configuration, registered with `comforge dispatch adapter`. Never code, never from a Git work
  tree, never a shell or interpreter.
- **An isolation gate**: `dispatch watch` is refused unless `isolation.deployment` declares a
  dedicated user or a container and its checks hold.
- **Checks of a delivered pull request** are read and reported (`recovery.ciWatchHours`). They
  start nothing: a correction is a revision job with its own authorization. Nothing merges.

Recovery is off by default (`recovery.enabled: false`), and so is unattended `watch`
(`isolation.deployment: "attended"`).

### Revision 2 evidence

**Fault injection** (`packages/dispatch/test/recovery.test.ts`, 84 tests, and the CLI's
`dispatch.test.ts`, 12 tests, 8 of them new, on a real Git fixture with the GitHub fake's queued
faults). Each row asserts no duplicate launch, at most one pull request, no launch beyond the
authorization, and no lost work.

| Area | Covered |
|---|---|
| Agent | timeout, failed exit, no commit, dirty tree, no completion result, blocked, malicious output (a refusal's words in a successful run and in standard output) |
| Verification | fails once, never passes, could not run |
| Provider | usage limit, lost sign-in before and during a run, outage; wait, switch, per-agent budget, an agent the authorization does not name |
| Delivery | failed before the push; pushed without a pull request; pull request opened and the answer lost; read-back failed; branch diverged (also on real Git: never pushed over); pull request at another head; unknown writes; remote unreadable; plan failed; GitHub offline at the recheck; a revision whose own push moved the pull request |
| Crash and restart | after the claim, the prepared checkout, the recorded launch (process never recorded), the recorded process (alive, then gone), the agent's exit, verification, the push, the pull request |
| Authority | expired and revoked authorization, pause across a restart, cancel while waiting and while running, disabled dispatcher, changed specification, tampered Git configuration, changed agent settings (committed and uncommitted) |
| Concurrency | two dispatchers on one due recovery and on one ambiguous delivery |

**Simulation** (`evidence/dispatch-001/recovery.json`). 26 fault scenarios on the package's test
world, one job each, simulated time, an agent run costing 600 simulated seconds. Each was played
with recovery off, with an owner who runs `recover` and `retry` at once, and with recovery on:

| | Recovery off, no owner | Recovery off, owner at the keyboard | Recovery on, no owner |
|---|---|---|---|
| Completed, of 26 | 2 | 22 | 22 |
| Completed without an owner command | 2 | 2 | 22 |
| Owner commands | 0 | 44 | 0 |
| Left for the owner | 24 | 4 | 4 |
| Agent launches | 25 | 47 | 37 |
| Mean simulated time of completed jobs | 1,051 s | 1,350 s | 1,627 s |
| Most pull requests for one job | 1 | 1 | 1 |
| Launches beyond the authorization | 0 | 0 | 0 |

How to read it. The four jobs recovery leaves for the owner are the four it must: a verification
that never passes (stopped at the attempt limit), a tampered checkout, a diverged remote and a
launch whose process was never recorded. Recovery is slower than an owner who acts at once,
because it waits out backoffs, cooldowns and a lease; it needs no owner. It also used fewer
launches than the owner's retries did, because it resumes verification or delivery where no new
launch is needed, and it completed the dirty-tree case, which a plain retry refuses. These are
simulated scenarios chosen to exercise each path, not a sample of real work: they say nothing
about how often such faults happen, and they are not a productivity claim.

**A real handoff between clients** (`evidence/dispatch-001/handoff.json`). On a local fixture (a
bare remote, the in-process GitHub fake, a specification asking for two committed files), launch 1
was the real Claude Code 2.1.276 (43 s; it committed both files). A shim then replaced its result
with an injected usage-limit error, so the provider failure is simulated while the work and the
second client are real. Launch 2 was the real Codex CLI 0.175.0 (27 s), given the continuation
prompt. It reviewed the commit, ran the validation and reported completed; `verify` passed at
that head. Two launches were spent, as authorized. One run, on macOS.

**Not done, and not claimed:**

- **A real GitHub delivery.** No disposable repository was named for it, and creating and
  deleting one in the owner's account is the owner's act. Delivery, reconciliation and the
  remote read-back were exercised against real Git with a local bare remote and against the
  GitHub fake's faults, not against github.com.
- **Platforms.** Run locally on macOS (arm64, Bun 1.4.1). Linux and the Node versions are CI's
  matrix at the delivered head. Windows is refused by design and was not run. The container
  deployment's checks are unit-tested with injected host facts; no container was started.
- **Real provider failures.** The clients' real usage-limit, sign-in and outage errors were not
  provoked. The patterns come from the clients' documented wording and are a heuristic.

### Revision 2 review

Four reviewers ran blind and read-only, on subscription models: security; recovery correctness;
the adapter contract; operator usability. Each got the code and the intent, not this report.
They reported 46 findings. 37 are fixed, most with a regression test named after the finding
(`recovery.test.ts`, "revision 2 review", and the CLI's `dispatch.test.ts`); 9 are recorded here.

| Finding | Severity | Disposition |
|---|---|---|
| SEC-1 a continuation ran under agent settings an earlier launch left uncommitted | high | fixed: settings are compared against the working tree, untracked and ignored files included |
| SEC-2 Git ran in a resumed checkout before its configuration was compared | medium | fixed: the Git directories are recorded at the first launch and compared before any Git command on a resume and before the remote read; the digest covers `info/attributes` |
| SEC-3, ADP-1 ordinary failing output was read as a provider refusal, and one line rested the agent for every job | medium, high | fixed: phrases from the client's error envelope or standard error only, no bare status codes, never the agent's output; only the envelope rests an agent for other jobs |
| SEC-4, ADP-2 a declared adapter could name a shell or a bypass the list did not know | medium | narrowed: shells, interpreters and launchers are refused, the executable carries the command's name, more bypass forms and fewer legitimate flags match. The list is stated as advisory: the owner reads the launch line |
| SEC-5, ADP-11 a FIFO or link as the outcome file hung the dispatcher | medium | fixed: regular files of bounded size only; with `outcome: file` the output is never read. The outcome line may still appear mid-line in a built-in client's output (it is evidence only; the lifecycle validates the completion) |
| SEC-6 the isolation gate passed on weak evidence | low | fixed: more stores, the account's own home, an unreadable directory is not an empty one, a container with credentials or the Docker socket is refused. Still one check at `watch` start |
| SEC-7, REC-8 an ambiguous `start` was repeated without a read-back | low | fixed: resumed only into a recorded checkout, otherwise left for the owner |
| SEC-8 an uncertain job could not be cancelled; reconciliation ignored the authorization | low | fixed |
| REC-1 an owner's cancel was dropped and the job relaunched | high | fixed: the request survives into every waiting state and every automatic move honours it |
| REC-2 a revision's resumed delivery was superseded by its own push | high | fixed: a pull request at the job's verified head is its own; launched work is never silently superseded |
| REC-3 a remote branch at any ancestor counted as the job's own | medium-high | fixed: absent, at the verified head, or (a revision) at the reviewed head with the job's own pull request; same-repository pull requests only |
| REC-4 the recovery deadline was checked only when a step was scheduled | medium | fixed for the deadline. A job that waits for a resting agent is bounded by `limits.deadlineHours`, not by `maxAutomatic` |
| REC-5 a lease that ran out was taken as proof its holder stopped | medium | fixed: nothing automatic for one more lease, within which a stalled holder is fenced |
| REC-6 decisions on a stale snapshot | low | fixed: the write requires the job's sequence |
| REC-7 a crash right after the agent's exit lost what the exit said | low | fixed |
| ADP-3 only primary checkouts were refused as an adapter's source | medium | fixed: any Git work tree |
| ADP-4 re-registering replaced a live agent's launch in one step | medium | fixed: refused while the id is allowed |
| ADP-5 an unknown agent could be chosen | medium | fixed. A preferred agent that is missing or too old still blocks the job rather than switching: a configuration error, shown by `doctor` |
| ADP-6 an exhausted per-agent budget read as an authorization mismatch | low | fixed: `max-attempts`, `scope: agent` |
| ADP-7 a cooldown could not be cleared | low | fixed: the owner's `retry` asks the agent again |
| ADP-8 provider wording that was missed | low | fixed for the phrases reported |
| ADP-9 placeholder gaps | low | partly: `modelArgs` take only `{model}`, hidden and direction characters are refused. A placeholder is still a whole argument (`--cwd={cwd}` cannot be said), by design |
| ADP-10 the first version-like string decides the version | low | recorded: a client that prints another program's version first is refused or accepted wrongly; no such client is built in |
| ADP-12 the registration's write path | low | partly: the checked file is the one read, a failed write is cleaned up, a leftover temporary file is a clear refusal. The configuration is rewritten at mode 0600 and without a lock: do not edit it during a registration |
| ADP-13 an agent id could be an inherited property name | low | fixed |
| ADP-14 comments that claimed more than the code did | low | fixed |
| ADP-15 two meanings of one exported name | low | fixed: `failureClassOf` for a reason's class. The pattern helpers stay exported for adapter authors and are part of the heuristic's contract |
| ADP-16 a launch was spent before its prompt was built | low | fixed |
| USE-1 `doctor` exited 0 with a failed check | high | fixed |
| USE-2 the guide's scheduler unit restarted into the isolation refusal | high | fixed: the message says what to set, the unit does not restart on a refusal |
| USE-3 `inspect` told the owner to retry while a recovery was scheduled | high | fixed |
| USE-4 cooldowns were invisible | high | fixed: `status` lists resting agents and a waiting job says until when |
| USE-5 four launch budgets whose defaults undercut each other | high | narrowed: `doctor` prints the effective figure, `--launches` above 3 is refused instead of capped. The four keys remain |
| USE-6 `doctor` hid why a configuration was invalid | medium | fixed |
| USE-7 `doctor` said "signed in" for a sign-in it never checked | medium | fixed |
| USE-8 an adapter registration's plan and result looked the same | medium | fixed |
| USE-9 `recovery.deadlineHours` beside `limits.deadlineHours` | medium | fixed: `recovery.giveUpAfterHours` |
| USE-10 `watch` prints nothing per cycle | medium | recorded: `dispatch status` and the event stream show progress; a per-cycle line is a follow-up |
| USE-11 no summary of what needs the owner; recovery events are notes | medium | partly: `status` counts the jobs that wait for the owner. Recovery steps stay `note` and `transition` events with reason codes; typed recovery events are a follow-up |
| USE-12 `dedicated-user` passed without saying what was checked | medium | fixed |
| USE-13 reason-code naming | low | partly: the misleading lines are gone. `max-attempts` keeps its name (a compatibility contract) |
| USE-14 errors are JSON without `--json`; no dry run of `watch`'s gate | low | recorded: `doctor` is the dry run of the gate |

### Revision 2 validation

Run locally on macOS, on the branch merged with `main` as it was on 2026-12-15 (the tree CI
tests), before the documentation's last edits:

- `bun run lint`, `bun run typecheck` (11 projects) and `bun run validate` (every check) pass.
- `bun run test`, package suites: 967 passing of 973 (6 skipped), 364, 364 (the modern MCP era),
  1,420 and 7 (stdio). The dispatch package is 161 tests, 84 of them the recovery suite; the
  CLI's dispatch tests are 12.
- `bun run test`, repository suites: 703 and 71 passing of 90 (19 skipped).
- `bun run release:rehearse` passes for all nine packages; `bun run release:plan` accepts the
  intents.
- The website's steps (sync, design rules, unit tests, static build, typecheck, output check,
  hosting dry run, diagrams, 215 end-to-end and accessibility tests) passed after the merge
  blocker fix; sync and diagrams were rerun after the documentation changes.
- `comforge verify` (lint, typecheck, validate, test) runs on the branch itself at the delivered
  head: the pull request's evidence. GitHub's checks at that head are not claimed here.

### Owner decisions this revision leaves open

1. **`recovery.abandonUnfoundWrites` is off by default.** With it off, a delivery that pushed the
   branch but lost the pull request write stays `uncertain` until the owner runs `comforge recover
   TICKET --execute --abandon`. Turning it on lets the dispatcher do that after two complete
   searches find no copy. The safer default was chosen; unattended reliability argues for on.
2. **The isolation gate changes `dispatch watch`.** It was allowed in the first delivery and is
   now refused until a deployment is declared. Nothing was released with the old behaviour.
3. **A real GitHub delivery test** needed a disposable repository: done in revision 3 (see
   [real end-to-end delivery](#real-end-to-end-delivery)).

## Revisions 3 to 5: real GitHub, events and the release round

Revision 3 asked for real end-to-end delivery on a disposable GitHub repository, revision 4 for
events that the owner's own tools can consume, and revision 5 for the coordinated release of every
affected package in this pull request. All three were done on this branch, 2026-12-15 to 16.

### What the real repository found

The fakes had passed every scenario below. The real repository, the real CLI and real agents found
six defects, each fixed here with a regression test (most of them on the real Git fixture):

| Found | Effect | Fix |
|---|---|---|
| GitHub ids past `1e9` | every real repository refused as `config-invalid` (the fixture's id is 1,498,458,467; comment ids are several billion) | `GitHubId`, bounded by `Number.MAX_SAFE_INTEGER` |
| the agent could not read its specification | `comforge context` and `comforge artifacts` read GitHub, and a dispatched agent holds no credential; in its checkout the lifecycle state is not there either | the dispatcher writes the verified specification, a revision's verified review and the completion shape as files in the checkout's Git directory and names them in the prompt |
| the agent stated the completion's identity | a model invented the shape, and delivery was refused | the lifecycle port sets contract, issue, ticket, digest, head and runner; the agent gives only the narrative |
| the ticket was not a trailer | Claude Code appended its co-author paragraph after `Ticket:`, or a model wrote prose and trailers in one paragraph; `verify` refused | the prompt names the one final trailer block; a missing trailer is `verify-failed` with `problem: trailer`, repairable by one launch that rewords its own commits |
| a completion that failed its contract | permanent `delivery-refused` | `completion-invalid`, repairable, the launch told only the field paths; a nested outcome is unwrapped; the template shows each list's element type |
| an owner's retry after a confirmed recovery | the agent was launched again for work already verified | the retry resumes at the delivery |

### Real end-to-end delivery

On `vikramrao1994/comforge-dispatch-e2e` (private, created for this, retained), with the candidate
CLI at `fc1fedd`, Claude Code 2.1.276 on Sonnet and Codex CLI 0.175.0, on macOS: eleven scenarios
in 839 seconds of wall time, each with its own dispatcher ledger
([e2e.json](../../evidence/dispatch-001/e2e.json)). Faults were injected only at the CLI's own
boundaries: its git child processes and its `fetch`. GitHub was not disrupted. Every dispatcher
cycle was its own process, so an injected crash was a real process death.

| Scenario | Result | Agent launches | Pull request | Owner commands besides `authorize` |
|---|---|---|---|---|
| success | delivered | 1 | #71 | none |
| push fails before it runs | retried, delivered | 1 | #73 | none |
| pull request write fails after the push | `uncertain`; owner gives the write up, confirms, retries; delivered | 1 (at `c68f893`; 2 at `fc1fedd`, which led to the retry fix) | #90 (#75) | 3 |
| pull request created, answer lost | read back, delivered | 1 | #77 | none |
| read-back fails (502) | retried, delivered | 1 | #79 | none |
| crash right after the push | not delivered: the agent could not run the repository's validation and said so, and the completion was refused | 1 | none | cancel |
| crash right after the pull request was created | restarted, reconciled, delivered | 1 | #82 | none |
| branch moved by someone else first | push rejected, never forced; `uncertain`, recovery stopped `remote-diverged` | 1 | none | left to the owner, by design |
| authorization expires after a crash | (at `c68f893`) recovery stopped `authorization-expired`; nothing written after it | 1 | none | left to the owner |
| a delivered head whose CI fails | delivered; the check read back as `failing`; nothing started | 1 | #86 | none |
| handoff: Claude Code (usage limit simulated), then Codex | delivered by Codex in the same checkout | 2 | #88 | none |

Across all of them: at most one pull request per job, every pull request at the job's verified
head, no force push, and no write after an expired authorization. The crash after the push was
delivered in the previous full run; here it shows the other edge: an agent that could not run
`sh check.sh` (its client denied the command despite the fixture's allowlist) reported the
validation as skipped, and the contract refused a `completed` result without validation, while the
dispatcher's own `verify` had passed. That is the right refusal, and the reason to allowlist the
repository's validation in a form the client honours.

**Events, on the same run.** A local receiver verified every webhook delivery: 202 requests, 202
verified, 0 rejected, every one of the 177 journal events received (with 25 heartbeats).

**Earlier runs**, summarized in the same file. Haiku at `b0ed405` failed on its own commit trailers
and completion shapes and then stalled the shared ledger; Sonnet at `b0ed405` and `0dd4080`
delivered most scenarios and exposed the nested completion, the list element type, and the
handoff's dependence on the cooldown outlasting the backoff (with `providerCooldownSeconds` at its
minimum the original agent was rested no longer and was chosen again; the default 1,800 seconds
switches as designed). No productivity claim follows from these runs: they measure whether the
dispatcher recovers, not how much it saves.

**The container.** The `watch` gate ran in a real Linux container (Docker 29.4, no network): clean,
it allows `watch`; with an SSH key in the home directory or the Docker socket mounted, it refuses;
on the macOS host, declaring `container` is refused
([container.json](../../evidence/dispatch-001/container.json)). No agent ran inside it.

**Not done.** Windows (refused by design). Real provider errors (the handoff's usage limit is
simulated). An agent inside the container. A corrective revision after a CI failure: the dispatcher
reports CI and starts nothing, by design; a correction is a revision job with its own
authorization.

### Events for chosen consumers

The jobs' journal as CloudEvents 1.0, delivered to webhooks the owner configures, signed in the
Standard Webhooks form, at least once from a per-target cursor with a 15-minute lookback; `subscribe`
for cursor polling; `verifyWebhook` for receivers; a heartbeat in `status`
([reference](../reference/cli.md#dispatch-events),
[guide](../guides/local-dispatch.md#send-events-to-your-own-tools)). Decided in
[decision 0014](../decisions/0014-local-dispatch.md#amendment-events-for-chosen-consumers-and-what-an-agent-is-given):
inside `@comforge/dispatch` rather than a new events package (no extra first publish for one
package's journal), outbound only, nothing a consumer answers read as a command. MCP resources for
events were not built: polling by cursor is what an MCP client without subscriptions falls back to,
and the CLI and `subscribe` already give it. The proposed events-watch command is
`comforge dispatch events --since CURSOR --format cloudevents`.

### Revisions 3 to 5 review

Two independent reviews of the changes since the last delivered head (`fda8c2f`), each given the
code and the threat model, not conclusions: correctness and recovery (13 findings) and security (7
findings, none high). Both found the same most serious issue: a cursor ordered by event time could
pass an event committed late by a concurrent job, so a consumer could miss a `blocked` or `failed`
transition. Fixed with the lookback and seen ids, with a test of a late commit. Also fixed: a slow
receiver could stall `watch` (a pass is now bounded), one target's error starved the others, the
state and heartbeat files were written through predictable temporary names (now exclusive and
validated on read), `whsec_` secrets did not interoperate with Standard Webhooks libraries, short
secrets were accepted, an array header threw, links above the input file were followed,
`sourceRevision` could name another head, a refusal as unsafe was relaunched for, a revision
without its review file was told to run a command it cannot, and the input-path check refused
ordinary paths. Recorded, not changed: the per-job journal cap (100 events) can drop events a
target was too long down for (documented), two simultaneous delivery passes on one target can send
duplicates (at least once holds), and the two lifecycle messages the CLI port classifies by wording
are pinned by the real-fixture tests, not by a contract.

### Release round (revision 5)

| Package | npm today | This branch | Planned | Why |
|---|---|---|---|---|
| `@comforge/dispatch` | not published | new package, 7 intents | 0.1.0 (minor) | first release |
| `@comforge/cli` | 0.21.0 | `comforge dispatch`, its ports, the hook rule; 8 intents | 0.22.0 (minor) | new commands; its optional peer is raised to the planned `@comforge/dispatch` 0.1.0 in the round |
| `@comforge/mcp` | 0.17.0 | unchanged | a patch is recommended | it pins `@comforge/cli` 0.21.0 exactly; raising that pin avoids two CLI versions in a consumer using both |
| core, github, ledger, knowledge, validation, artifacts | as published | unchanged | none | nothing shipped changes |

- **Rehearsal.** On a throwaway merge of this branch with `main`: `release:plan` exit 0 and
  `release:rehearse` PASS for all nine packages (dispatch 0.1.0 and cli 0.22.0 versioned, staged,
  packed, read back with integrity and provenance from a fake registry, a substituted tarball
  refused).
- **Clean consumer.** The packed dispatch 0.1.0 and cli 0.22.0 (with the raised peer pin, as the
  round ships it) installed into an empty npm project with their other dependencies from the
  registry, on Node 26.3.0: one copy of dispatch, both entry points present, a TypeScript consumer
  type-checks, signed webhooks delivered and verified by a `node:http` receiver, and the installed
  CLI's `dispatch doctor`, `events --format cloudevents` and `status` run
  ([consumer.json](../../evidence/dispatch-001/consumer.json)).
- **Publication is not done, and cannot be from this pull request.** The process publishes from
  `main` after the owner merges: one version PR for the round (dispatch, then cli with the pin, then
  mcp if chosen), the owner's approval of the release runs, CI's publication, and a records PR
  after read-back. `@comforge/dispatch` also needs, first, what only the owner can create (listed
  under [owner actions](#owner-actions)). Nothing here is published, and no package is described
  as released.

## Revision 6: remote status, final validation and overhead

Revision 6 (2026-12-16) asked for four things before release:

- a read-only remote status and event surface over MCP;
- a final real-GitHub validation on the final implementation;
- a whole job run inside a container;
- measured event overhead and reliability, with blind reviews.

It also asked for the release round to cover any package that changes. Three phrases are kept
apart throughout this section:

- **pull request published**: the dispatcher reported a pull request at the verified head;
- **local verification passed**: `comforge verify` passed on that head;
- **CI passing**: GitHub's checks on that head, as the dispatcher last read them.

### Remote status without reaching the machine

```text
local dispatcher ──signed CloudEvents (outbound)──▶ developer-owned receiver ──▶ store ◀── MCP server ◀── client
```

- **`@comforge/dispatch/receiver`** (new). It receives deliveries from declared senders. Each
  sender has its own secret and the repositories it may report. The receiver:
  - checks every field against the one contract (`parseDispatchEvent`, beside `toCloudEvent`);
  - pins a repository's id to its name, and keeps one file per name;
  - deduplicates, and answers 2xx only after an fsync;
  - retains a bounded history by count and age;
  - answers a reader whose cursor fell behind with a `gap`, and a cursor from a replaced store
    with `ahead`.

  Each job is projected with `verification`, `published` and `ci` as separate facts.
- **`@comforge/mcp`** (minor):
  - the reads `comforge_dispatch_status`, `comforge_dispatch_jobs`, `comforge_dispatch_job` and
    `comforge_dispatch_events`, for every profile;
  - the `monitoring` tool set;
  - the resource `comforge://dispatch/{repository}/status`;
  - `createStoreDispatch`, and `--dispatch-store` with `--dispatch-receiver` on the stdio
    server.

  The resource is subscribable on stdio for 2025-era clients. Over the stateless Streamable HTTP
  transport, and for 2026-07-28 clients, a client polls `comforge_dispatch_events` by cursor.
  Nothing in it writes, starts, authorizes or reaches a dispatcher. Every reason a feed is
  missing gets the same refusal, `repository-not-served`.
- **Producers.** `CloudEventProducer` is the producer interface, and `journalProducer` its one
  implementation. The existing `EventSink` stays the in-process seam for the journal. Lifecycle,
  validation, security and artifact producers are documented as future work in
  [decision 0014](../decisions/0014-local-dispatch.md#amendment-seeing-a-dispatcher-from-elsewhere-without-reaching-it).
  None is built.
- **Copy-paste recipe**: [See it from somewhere else](../guides/local-dispatch.md#see-it-from-somewhere-else),
  and the [MCP reference](../reference/mcp.md#dispatch-monitoring) with a complete HTTP handler.

**The remote path, run for real** (`evidence/dispatch-001/remote.json`, candidate `11dfb2d`):
the eleven real-GitHub ledgers of the e2e run below, delivered by the CLI
(`dispatch events --deliver --execute`) to a receiver on Node 26.3.0; its store read by an MCP
server over Streamable HTTP (Bun 1.4.1), with a bearer token per tenant; queried by Claude Code
2.1.276 as the MCP client.

- **The real client.** Claude Code called `comforge_dispatch_status` and `comforge_dispatch_jobs`
  with the fixture tenant's token and answered: dispatcher `fresh`, 11 jobs, 9 completed, 1 with
  CI failing. All of that matches the run. With the other tenant's token, asked for the fixture's
  jobs, it got `repository-not-served`. The server's audit log shows exactly those three calls,
  for the right principals.
- **A defect the client found.** Claude Code counted 8 published pull requests where there were 9.
  The job completed by recovery (the lost-response scenario) had no pull request in its events,
  because both recovery paths set it after building the `completed` transition. The receiver's
  projection was too strict about it as well. Both are fixed (`efd0b04`, `d7e1b2e`), with
  regression tests. The ledgers used here were written before the fix.
- **Cursor and replay.** 183 events paged in 4 pages by `nextCursor`. Delivering every ledger
  again stored nothing new (183 before, 183 after).
- **Tenancy.** The other tenant's sender, writing the fixture's repository, was refused 403. Its
  own repository was accepted. Its principal read its own jobs and was refused the fixture's.
- **A revoked token** (one the server does not hold) got 401 on its next request: there is no
  session.
- **Stale heartbeat.** With `staleAfterSeconds` at 60, the status said `stale` 114 s after the
  last sign of life.
- **Subscriptions.** Over HTTP the server advertises resources without `subscribe`: the polling
  fallback. Stdio subscriptions are covered by tests.
- **Offline receiver.** Not meaningful here, because every ledger was already caught up; it is
  measured below.

**Deployment blocker.** Here, "remote" means separate processes on one machine, connected over
loopback. A public deployment needs three things the owner has not chosen: a host, a TLS
endpoint, and the principals' tokens. The recipe covers the code; the hosting is the
developer's.

### Real GitHub, on the final dispatcher

**Setup.** All 11 scenarios ran again against the owner-authorized private fixture
`vikramrao1994/comforge-dispatch-e2e`:

- candidate `cd3a2c7`, with Claude Code 2.1.276 (Sonnet) and Codex CLI 0.175.0;
- 810 s of wall time, on 2026-12-16 (`evidence/dispatch-001/e2e-r6.json`).

**Changes after the candidate.** The later commits change the receiver, the MCP server and
documentation. In the dispatcher's own path they touch only event delivery, which now passes
over a permanent refusal, plus two status fields and the durability of state files. No delivery
or recovery code changed.

**Credential.** The operator's `gh` login. It reaches more than this repository. A fine-grained
token for the fixture alone (Contents, Pull requests and Issues: read and write) is the owner's
to create; none existed.

| Scenario | Result | PR (head) | Agent launches | Owner commands after the grant | Proof |
|---|---|---|---|---|---|
| success | completed | #93 at the verified head | 1 | 0 | one push, one PR create |
| failure before the push | completed | #95 | 1 | 0 | injected failure, then one real push |
| after push, before the PR | completed | #99 | 1 | 3 (`recover --abandon`, `dispatch recover --confirm`, `dispatch retry`) | no second agent launch; `abandonUnfoundWrites` stays `false`, so the unknown PR write is the owner's |
| lost PR response | completed (`recovered`) | #101 | 1 | 0 | GitHub created #101 and the answer was lost; read back, never created twice |
| read-back failure | completed | #103 | 1 | 0 | a 502 on the read-back, then reconciled |
| restart after push | completed | #105 | 1 | 0 | the process died with exit 137 right after a push that exited 0; the remote branch was already at the verified head `bed22ca`, with no PR; the restart opened exactly one PR there |
| restart after the PR | completed | #107 | 1 | 0 | died after GitHub created #107; the restart reused it |
| remote divergence | `uncertain`, recovery stopped `remote-diverged` | none | 1 | 1 (cancel at the end) | another clone moved the branch; no force push |
| expired authorization | `uncertain`, recovery stopped `authorization-expired` | none | 1 | 1 (cancel at the end) | no write after the expiry |
| CI failure | completed, CI `failing` | #111 | 1 | 0 | the fixture's CI failed on the published head and the dispatcher read that; it started nothing |
| handoff | completed | #113 | 2 (Claude Code, then Codex) | 0 | below |

**Across every scenario:**

- at most one PR per job, always at the verified head;
- no force push;
- every injected failure counted apart from the writes that succeeded;
- webhooks: all 183 journal events arrived (211 requests, all verified, 0 rejected).

**Automatic and manual recovery.** Nine scenarios ended without an owner command. One, the
failure after the push and before the PR, needed the documented owner steps: its write is
genuinely unknown, and recovery is deliberately conservative. Two stopped by design.

**The handoff, made genuinely unfinished.** The task was eight files and an index, committed
together. Claude Code had three turns and then a simulated usage limit. It wrote all nine files
but committed nothing, validated nothing and reported no completion. Codex continued from the
recorded state: it committed, validated and completed. At the delivered head, every file and
the index have the required content. The provider failure is simulated; no outage was
provoked.

**CI correction is read-only here.** The dispatcher detects failing CI and starts nothing. A
correction is a revision job, and a revision is queued only by a verified review from a trusted
reviewer at the pull request's head. The fixture has one identity, which also authored the
pull requests. `review publish` refuses to review one's own pull request, so no head-bound
correction could be authorized. The safe recipe for the operator:

1. Read the failing check.
2. A reviewer other than the pull request's author publishes an advisory review asking for the
   fix at that head.
3. The owner runs `dispatch authorize --pr N --expect-head SHA`.

### A whole job inside a container

A job ran end to end inside a Linux container, from publication to delivery, and delivered
fixture PR #98 in 26 s (`e2e-r6.json`, `container`):

- the specification was published; the job was authorized, run, verified and delivered;
- uid 1000, read-only root, tmpfs home, all capabilities dropped, `no-new-privileges`;
- no Docker socket, no `.ssh`, and read-only mounts only;
- the doctor's isolation check passed;
- the dispatcher held its GitHub credential by environment variable;
- the agent saw seven environment variables, none a credential, and could not read the remote;
- the container and its checkout were removed with it.

The agent was a scripted stand-in, not a model. No provider sign-in could be given to the
container by a supported mechanism in this session: `ANTHROPIC_API_KEY`,
`CLAUDE_CODE_OAUTH_TOKEN` and `OPENAI_API_KEY` were unset, and copying a credential file was
ruled out. To run a real agent there, the owner provides one of:

- `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`;
- `codex login` inside the container.

Production unattended use is therefore not claimed.

### Event overhead and reliability

On the dispatcher's test rig: a scripted agent and lifecycle, so the numbers are the
dispatcher's own cost, never an agent's. The rig ran on real wall time, with a real receiver
process on loopback, 50 jobs and 600 journal events per run. Each figure is the median of 3
runs on candidate `c1e39d8`, on an Apple-silicon Mac; the benchmark shared the machine with other
work (`evidence/dispatch-001/benchmark-events.json`).

| Mode | Wall | Cycle p50 / p95 | CPU | Peak RSS | Delivery |
|---|---|---|---|---|---|
| events off | 93 ms | 1.3 / 2.5 ms | 143 ms | 90 MB | none |
| receiver healthy | 768 ms | 11.9 / 18 ms | 662 ms | 118 MB | latency p50 10 ms, p95 about 110 ms (265 ms in one run); 0 events missed, 0 duplicates; store 429 KB |
| receiver offline | 94 ms | 1.3 / 2.5 ms | 143 ms | 95 MB | backlog of 600, nothing lost; jobs unaffected |
| offline, back halfway | 125 ms | 1.3 / 2.5 ms | 147 ms | 95 MB | caught up 30.7 s after the receiver returned (the first backoff); 0 missed, 0 duplicates |

- **The regression is real.** With a healthy receiver, each cycle costs about 10 ms more, and the
  same run takes about 8 times the wall time and 4.6 times the CPU. Delivery runs inline after
  each cycle: one loopback POST, the receiver's fsync, and the target's state file written
  durably. A real job's cycle takes minutes of agent time, so the per-cycle cost is negligible
  there. It does sit on the dispatcher's path: a slow receiver can hold a cycle for up to the
  pass bound (30 s), never longer.
- **A down receiver costs nothing.** The target waits out its backoff without trying, so an
  offline receiver costs about what having no events does.
- **Recovery is bounded by the backoff, not by the backlog.** The first retry comes 30 s after
  the first failure; a longer outage waits up to an hour between tries.
- **Duplicates and replay.** Across every run none was stored twice. A captured delivery
  replayed after the tolerance is refused, and one replayed just after a trim is still a
  duplicate (tests).
- **Covered by tests.** Crash windows (a torn tail, a damaged state, recovery without a state),
  lookback, retention gaps, an `ahead` cursor, signature replay, scoped access and the HTTPS-only
  target rule are each covered in `packages/dispatch/test/receiver.test.ts` and `events.test.ts`.
- **What was not measured:** many targets at once, a receiver on another host, and a journal
  larger than one run. The lookback re-reads up to 15 minutes of the journal on each pass.

### Revision 6 review

Four blind subagent reviews ran on `577e338`: architecture, security, reliability and developer
experience. Each had the code and the diff, and none was given my conclusions. They found:

| Finding | Severity | Status |
|---|---|---|
| a torn last line after a crash merged with the next event, so an acknowledged event became unreadable | high | fixed: the tail is cut off on open, and a failed append is truncated back |
| an unreadable `state.json` restarted sequences and lost dedupe and identities | high | fixed: the writer refuses to start; identities, sequences and dedupe are recovered from the files |
| a second copy of the contract in the receiver: any disagreement stalled the sender for good | high | fixed: one contract beside `toCloudEvent`, using the dispatcher's own definitions; a test runs every outcome's journal through it |
| a permanent refusal blocked every later event to that target | medium | fixed: 409, 410, 413 and 422 are passed over and counted (`rejected`, `lastRejected`); 401 and 403 are retried |
| a sender claiming another tenant's repository id first locked the real owner out | medium | fixed: files are keyed by repository name; the id is pinned per name |
| age retention never applied below the count bound | medium | fixed: applied on open, on each event and on each heartbeat |
| no reusable producer interface | high (against the request) | `CloudEventProducer` and `journalProducer`; other producers documented as future |
| an idle dispatcher was invisible, and stdio never listed the tools | medium | fixed: a declared repository has a feed from the start |
| a subscription was never told that the dispatcher went stale | medium | fixed: the version includes the freshness |
| writes not fsynced before rename; a lock takeover race; an empty lock left forever | low | fixed |
| a replay right after a trim was stored again | low | fixed: recently dropped ids stay duplicates for 20 minutes |
| an unbounded body without `Content-Length`; heartbeats ordered across two clocks; a cursor past a replaced store; a job's events too large for one result | low | fixed |
| the guide's retention, ordering, repository-id, secret, HTTPS, `types` and stdio-clone gaps; an incomplete HTTP snippet | docs | fixed |
| per-source heartbeats count for every repository the source lists; jobs paging is an offset over a changing order; cursor formats differ between the CLI and MCP | low | recorded, not changed |
| `registerDispatchResources` takes over `resources/subscribe` on a host's own server; the subscribe capability is not gated by protocol era | medium | documented; not changed |
| one producer only: the receiver refuses types it does not know | design | recorded |
| (real client) a delivery completed by recovery had no pull request in its event | medium | fixed (`d7e1b2e`), with the receiver's stricter `published` (`efd0b04`) |
| (clean consumer) the documented host one-liner did not type-check | low | fixed (`2073b66`) |

Two findings were the reviewers' reading of the tree before the intents were committed: missing
release intents. The intents were committed afterwards.

### Release round (revision 6)

- **The changed package graph.** Three packages change; the other six have nothing to release
  (`release:plan --all --registry` on a throwaway merge of this branch with `main`):
  - `@comforge/dispatch` 0.0.0 → 0.1.0, its first release; this revision adds `/receiver`, the
    producer interface and the event contract, plus five fixes;
  - `@comforge/cli` 0.21.0 → 0.22.0, unchanged in this revision;
  - `@comforge/mcp` 0.17.0 → 0.18.0, a minor for dispatch monitoring. It depends on the CLI, and
    the version PR raises its CLI pin to 0.22.0 and its optional dispatch peer to 0.1.0.
- **Intents.** Each new commit to a shipped package has its own intent: six for dispatch and two
  for mcp in this revision.
- **Rehearsal.** `release:rehearse` passes for all nine packages on the merged tree. Dispatch
  0.1.0, CLI 0.22.0 and MCP 0.18.0 are each versioned, staged and packed, then read back from a
  fake registry with integrity and provenance; a substituted tarball is refused.
- **Clean external consumer** (`evidence/dispatch-001/consumer-r6.json`, packages at `e092acd`).
  The three packed tarballs were installed into an empty npm project on Node 26.3.0; npm
  `overrides` stand in for the version PR's pin raises.
  - The install holds one copy of each package.
  - From the installed packages, the remote path ran end to end: the journal producer, the signed
    deliveries (both 200), the receiver's store, `createStoreDispatch`, the MCP server over
    Streamable HTTP with a bearer token, and the official SDK client. The four tools were listed;
    the job read back `completed`, published, PR 7.
  - A strict TypeScript consumer of the new public types type-checks.
  - The first attempt found that the documented host one-liner did not type-check:
    `RepositoryFeed` was not assignable to `DispatchFeed`. It is fixed (`2073b66`) and pinned by a
    test.
- **Versioned in this pull request, at the owner's request.** At the owner's request, the round
  is versioned here rather than in a separate version PR. The commits are the release tooling's
  own version step (`release:version-pr`, run on a throwaway merge with `main` so that it
  reads `main`'s release records), carried onto this branch unchanged, with the `Ticket:` trailer
  added to the same trailer block:
  - `@comforge/dispatch` 0.0.0 → 0.1.0 (`Release-Plan: sha256:95ae6982…`);
  - `@comforge/cli` 0.21.0 → 0.22.0 (`Release-Plan: sha256:ac0a2426…`), after a covered change
    that raises its optional `@comforge/dispatch` peer to 0.1.0.

  On `main`'s view after the merge, the planner reports both `release-ready`.
- **MCP waits one round.** The planner refuses `@comforge/mcp` (`dependency-drifted`): it pins
  CLI 0.21.0, whose source changed after that release. A dependent is released only after its
  sibling is released and recorded. So MCP 0.18.0 (dispatch monitoring) follows in the next
  round: raise its CLI pin to 0.22.0 and its dispatch peer to 0.1.0 once CLI 0.22.0 is recorded,
  then version it. Its intents are already committed. Until then it builds against the published
  CLI 0.21.0, as its pin says. The release workflow does not select a refused package, so
  nothing here blocks the other two.
- **What merging does, and what it does not.** Merging starts `release.yml` once CI is green on
  `main`. It selects dispatch and CLI and builds their candidates. Each then waits in the
  `comforge-release` environment for the owner's approval of that run: an approval cannot be
  given ahead of time, by design, because the workflow reads that run's approval back from
  GitHub. Only after it does a package's release branch and tag get pushed, and the tag start its
  npm workflow. A records PR follows read-back. Nothing is published by this pull request, and no
  package is described as released.
- **Dispatch's first publish.** Trusted Publishing cannot be configured for a package that does
  not exist on npm yet. Unless the owner has published a first `@comforge/dispatch` and added its
  trusted publisher, the dispatch npm job fails at publication. The CLI does not wait for it: it
  only names dispatch as an optional peer.

## Release and adoption

- **Intents.** `@comforge/dispatch` minor (first release, 0.0.0 to 0.1.0) and `@comforge/cli`
  minor (0.21.0 to 0.22.0: the command, the hook rule and the optional peer). Revision 2 adds one
  intent for each package, covering its commits; the planned versions are unchanged. `release:plan`
  reports both as `version-pr-due`. The first intents were longer than the planner allows; they
  were replaced by new files that cover the earlier package commits, because intents are
  immutable once committed. The CLI's peer pin and the example's pin are `0.0.0` until the
  version PR raises them in the same round.
- **First release.** It needs the owner's GitHub setup before the release job can publish:
  environment `npm-dispatch` limited to tags `dispatch/v*`, rulesets protecting
  `releases/dispatch` and `dispatch/v*`, and npm Trusted Publishing once the owner has
  bootstrapped the first version.
- **Adoption.** This repository's harness adopts the published, read-back release in a later pull
  request; until then nothing here runs the dispatcher. Self-adoption is opt-in: a local
  configuration naming this repository, with `enabled: true`, on a machine the owner chooses.
  Nothing is enabled by this change. A downstream consumer adopts it on its own decision.
- **Disable and roll back.** `comforge dispatch pause` stops new work at once. `enabled: false`,
  or removing the configuration, turns it off. Uninstalling `@comforge/dispatch` leaves every
  other command unchanged. Running agents end with their process group; the ledger stays readable
  for `status` and `inspect`. There is no state migration: v1 records are new.

## Owner actions

1. Review and merge this pull request (the dispatcher never merges).
2. Done 2026-12-16, at the owner's request: the environment `npm-dispatch` (deployable only from
   tags `dispatch/v*`, no reviewer) and the rulesets `protect-dispatch-releases` (deletion, force
   push) and `protect-dispatch-version-tags` (deletion, update), mirroring the other packages.
3. Bootstrap npm: `@comforge/dispatch` does not exist on npm, so Trusted Publishing cannot be
   configured for it until a first version exists. Publish that first version by the documented
   first-release path ([release governance](../contributing/release-governance.md)), then add the
   trusted publisher (this repository, `release.yml`, environment `npm-dispatch`).
4. After merging, approve each `comforge-release` run: dispatch 0.1.0 and CLI 0.22.0, which are
   versioned in this pull request. Then a records PR follows read-back. Next round: MCP 0.18.0,
   with its CLI pin raised to 0.22.0 and its dispatch peer to 0.1.0. Until a run is approved and
   published, no version is released and none is claimed.
5. Decide whether and where to enable the dispatcher: a host you isolate, operator mode for
   unattended delivery, the agents and repositories it may use, and any webhook targets.
6. Review the architecture policy's new edge, `mcp` may import `dispatch` (an optional peer loaded
   dynamically, as knowledge and artifacts are): the policy says a new edge is the owner's to
   accept.
7. For a least-privilege rerun, create a fine-grained token for the fixture alone (Contents, Pull
   requests and Issues: read and write) and export it as `FIXTURE_GITHUB_TOKEN`; this run used the
   operator's `gh` login. For a real agent in a container, provide its sign-in by a supported
   mechanism (`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `codex login` inside it).
8. The fixture `vikramrao1994/comforge-dispatch-e2e` is kept for reproducibility, with the driver
   that produced the revision 6 evidence on its `main` at `f60ecdb` (`e2e/run.ts`,
   `e2e/receiver.ts`). All 31 of its test pull requests (21 from revision 3, 10 from revision 6)
   are closed, none merged; its 82 specification issues stay open. Delete it whenever you no
   longer want it.

## Validation

- `bun run lint`, `bun run typecheck` (11 projects) and `bun run validate` (every check) pass.
- `bun run test`, package suites: 959, 364, 364 (the modern MCP era), 1,336 and 7 (stdio) tests,
  all passing.
- `bun run test`, repository suites: 703 and 71, all passing. The registry, dependency-graph,
  release-order and tarball-install expectations were updated deliberately for the new package.
- After the last shipped change, the CLI's consumer and dispatch tests and the dispatch package
  were rerun: 89, all passing.
- `release:plan`: `@comforge/dispatch` 0.0.0 to 0.1.0 and `@comforge/cli` 0.21.0 to 0.22.0, both
  `version-pr-due`.
- `bun run examples` was not run for the new consumer: it installs from npm, where
  `@comforge/dispatch` does not exist yet. The example ran against the workspace source
  instead, and completes its synthetic run.
- `comforge verify` runs at the delivered head (the pull request's evidence).
- Revisions 3 to 5, on a throwaway merge of this branch with `main`: lint, typecheck and validate
  pass; `bun run test` 971, 364, 364, 1,444 and 7 package tests and 703 and 71 repository tests,
  all passing; `release:plan` and `release:rehearse` pass; the website's `sync:check` passes. The
  dispatch package (201 tests with the CLI's dispatch tests) passed after each change since.
- Revision 6, on a throwaway merge of this branch (`e773214`) with `main`: lint, typecheck (11
  projects) and validate pass. `bun run test` passes: package tests 971, 378, 378 (the 2026 MCP
  era), 1,480 and 7; repository tests 708 and 71. `release:plan --all --registry` and
  `release:rehearse` pass, with dispatch 0.1.0, cli 0.22.0 and mcp 0.18.0 rehearsed, and the
  website's `sync:check` passes. (Before the version commits: since then `release:plan --all`
  stops at MCP's `dependency-drifted` refusal by design, and reports dispatch and CLI
  `release-ready`.) One retrieval case, decision 0003, became a near-tie with the
  release governance guide after this revision's documents. It is widened to `within 2`, with a
  note, as an earlier near-tie was; the documents were not tuned.

## Limits

- Not a sandbox: agents run as the person, inside their own permissions and the repository's
  hooks. Unattended use needs host isolation.
- Unattended delivery needs operator mode. Under owner grants, the dispatcher stops at verified
  work.
- macOS and Linux; Windows is refused (the file ledger needs hard links and POSIX permissions). The
  real-client runs were on macOS only.
- At most one active attempt per job on one machine; exactly-once is not claimed. Several machines
  sharing one state directory are not supported.
- Events leave by outbound webhooks and polling only: no ingress to the dispatcher and no remote
  start. Remote reads go through a receiver the developer runs and an MCP server over its store;
  the status resource is subscribable on stdio only (2025-era clients), and everywhere else a
  client polls by cursor. Ingress to the dispatcher would need its own design first.
- Only the dispatcher's journal produces events; lifecycle, validation, security and artifact
  producers are future work (`CloudEventProducer` is the interface they would implement).
- A real agent inside a container was not run: a scripted stand-in did the container job, for
  want of a supported provider sign-in there. Production unattended use is not claimed.
- A dispatched agent holds no GitHub credential: it is given the specification, a revision's review
  and the completion shape, and cannot pull issue artifacts.
