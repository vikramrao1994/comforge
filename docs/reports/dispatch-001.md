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

## Release and adoption

- **Intents.** `@comforge/dispatch` minor (first release, 0.0.0 to 0.1.0) and `@comforge/cli`
  minor (0.21.0 to 0.22.0: the command, the hook rule and the optional peer). `release:plan`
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
2. Create the `npm-dispatch` environment and the rulesets above, then release `@comforge/dispatch`
   and `@comforge/cli` in one round with the CLI's peer pin raised.
3. Decide whether and where to enable it: a host you isolate, operator mode for unattended
   delivery, and which agents and repositories the configuration allows.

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

## Limits

- Not a sandbox: agents run as the person, inside their own permissions and the repository's
  hooks. Unattended use needs host isolation.
- Unattended delivery needs operator mode. Under owner grants, the dispatcher stops at verified
  work.
- macOS and Linux; Windows is refused (the file ledger needs hard links and POSIX permissions). The
  real-client runs were on macOS only.
- At most one active attempt per job on one machine; exactly-once is not claimed. Several machines
  sharing one state directory are not supported.
- No webhook ingress, no remote start and no MCP view in this release. Ingress needs its own HMAC
  and replay design first.
