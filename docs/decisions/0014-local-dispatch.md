# 0014 — A native, optional local dispatcher, authorized per job

Status: accepted.

Extends [0001](0001-deterministic-governance.md): deterministic code decides whether a job may run,
and nothing an agent, an issue, a comment or a review says changes that. Leaves
[0002](0002-published-harness.md) and [0008](0008-agent-hooks-from-the-harness.md) in force: the
dispatcher drives the published lifecycle, and the agents it starts run under the repository's
hooks. Implemented in `@comforge/dispatch` and `comforge dispatch` (issue #157,
[report](../reports/dispatch-001.md)).

## Context

A specification is published and reviewed remotely, but its execution starts only when a person
opens an agent session on their machine and runs `start`. The same is true for each revision an
advisory review asks for. Issue #157 asked to close that gap without a hosted agent platform, a
remote shell or a mandatory external service. It should use the coding agents already installed and
signed in with their own subscriptions (Claude Code first), and keep every existing gate:
specifications verified by digest, exact-head verification, governed delivery, and owner-only
merge, release and deployment.

Three facts from the audit shaped the decision:

- The lifecycle already offers everything the run needs as services (`createLifecycleServices`:
  `start`, `revise`, `verify`, `deliver`, `status`). A dispatcher needs no lifecycle code of its
  own.
- `@comforge/ledger` already provides a versioned compare-and-swap record per identity on a
  local filesystem without locks (immutable versions, exclusive hard links). A claim, a fencing
  token and a replay record are each one compare-and-swap.
- A published specification and an advisory review are evidence, never authorization.
  `ADVISORY_REVIEW_NOTICE` says a review is "not an authorization to implement a revision". The
  existing owner grants authorize GitHub writes bound to a candidate commit, which a dispatcher
  cannot know before the agent has run.

## Options considered

- *A cron script around `claude -p`.* No durable identity, no deduplication, no fencing, no
  recovery from a crash between launch and record, and the authorization stays implicit. Refused.
- *An n8n (or other workflow engine) flow as the dispatcher.* A mandatory external service, and its
  "Execute Command" nodes put a shell between untrusted trigger data and the host. Refused as the
  dispatcher; kept as a trigger through a typed enqueue request (below).
- *A hosted runner, or a remote endpoint that starts work.* Moves the agent's credentials off the
  person's machine and adds an inbound execution surface. Refused for this release; no network
  listener exists.
- *Extend the existing owner grant with a "dispatch" mode.* A grant's meaning is bound to a
  candidate commit and a GitHub write; giving one mode a different shape would change what
  historical grants can mean. Refused.
- *Chosen: a separate optional package, a separate authorization record, and the published
  lifecycle as the only write path.*

## Decision

1. **Package boundary.** `@comforge/dispatch` depends on `@comforge/core` (canonical JSON, key
   ids) and `@comforge/ledger` only. GitHub reads and the lifecycle reach it through typed ports
   (`TrackerPort`, `LifecyclePort`, `TriggerSource`, `EventSink`, `ProcessPort`). The CLI loads it
   as an optional peer for `comforge dispatch` and implements the ports with its own services.
   Nothing reaches `@comforge/mcp` or the read-only Worker, and their dependencies are unchanged.
2. **Authorization per job.** A job runs only with an owner authorization bound to its exact
   identity: repository name and numeric id, ticket, issue, specification digest, and for a
   revision the pull request, reviewed head and review digest. Its scope also names the agents, a
   launch budget (at most 3), the delivery it allows (`none`, `draft`, `ready`) and an expiry (at
   most 7 days). There are two sources:
   - *signed* (`comforge-dispatch-authorization/v1`, Ed25519 over the canonical JSON, verified
     against the repository's committed owner keys), as a file or as a comment on the issue, where
     the signature and not the author counts;
   - *local* (`dispatch authorize` with `--expect-digest` or `--expect-head`), which is policy like
     operator mode: the hooks deny it to agents (`dispatch-control`).

   Each nonce is accepted once. Revocation is a local list (it only narrows). Expiry, revocation,
   identity, launches and the work's current state are checked at acceptance, before the launch
   and again before delivery. Delivery itself keeps the lifecycle's own authorization.
3. **Durable jobs.** A job's id is a hash of its identity: an initial job per specification digest,
   a revision job per reviewed head and review. A changed digest or head is new work and supersedes
   the old job. The states are `discovered`, `awaiting_authorization`, `ready`, `claimed`,
   `preparing`, `running`, `verifying`, `delivering`, then `completed`, `blocked`, `failed`,
   `cancelled`, `uncertain` or `superseded`. A claim is a compare-and-swap whose new version is
   the lease's fencing token; every later write by the holder must still find its token. A
   concurrency entry is reserved by compare-and-swap before the claim (global and per repository,
   default 1).
4. **Never repeat an ambiguous step.** The launch and its authorization spend are recorded before
   the spawn. A crash after that point, an expired lease after the claim, or an unknown delivery
   outcome makes the job `uncertain`. Only `dispatch recover` leaves that state, after reconciling
   the process (pid and start time) and the lifecycle record. It never reruns anything. A
   launch whose process was never recorded, or a delivery the lifecycle cannot show as
   published, is never assumed ended: the owner confirms it (`--confirm`), or `comforge recover`
   settles the delivery first. An uncertain job keeps its concurrency slot until then.
   Semantic failures (`failed`, `blocked`) wait for an explicit `retry`, which checks everything
   again.
5. **Agents.** Adapters for Claude Code, Codex and OpenCode were written against the installed
   clients' own headless contracts, each with a minimum verified version. They run headless, with
   prompts denied rather than asked (`--permission-mode dontAsk --permission-prompts none`;
   Codex's `workspace-write` sandbox; no OpenCode `--auto`), and never with a permission, sandbox,
   hook or sign-in bypass. Sign-in is checked without reading a credential, and only a
   subscription method is accepted by default. The executable must be a regular file, not
   writable by others, and outside every checkout. Its environment is an allowlist that never
   carries a GitHub or model API credential. The prompt is a fixed template of typed identifiers.
   The supervisor owns the process group, timeout, bounded and redacted output, and cancellation.
   Claude Code's default tools are the file tools and the Git and Comforge commands a job needs,
   never unrestricted `Bash`.
6. **The checkout an agent leaves is not trusted either.** Before the launch and after the run,
   the agent clients' settings in the checkout (`.claude/`, `.codex/`, `.opencode/`, `.mcp.json`)
   must equal the initiative's base: a pull request head cannot loosen the permissions or remove
   the hooks the next agent runs under. The dispatcher runs Git there without credentials and with
   `core.fsmonitor` and hooks disabled, and stops the job when the agent changed the Git
   configuration, hooks or worktree links, before `verify` runs any Git command there.
7. **The agent's word is evidence.** A run completes only if the checkout has a new, clean head,
   `verify` passes at that head, `deliver` reports complete, and the lifecycle's record reads back
   as published.
8. **Integration.** Polling is native, with bounded pages, cursor overlap and backoff with jitter.
   With `bootstrap: "preview"`, an existing backlog is never queued by discovery. External systems
   queue through `comforge-dispatch-enqueue/v1` (typed identifiers only). Events
   (`comforge-dispatch-event/v1`) carry identifiers only and are read with a cursor, or appended
   to a local JSON Lines file. No external delivery is enabled by default.

## Consequences

- Unattended delivery needs operator mode. Under owner grants the dispatcher stops at
  `delivery-refused` with verified work, and the owner delivers with a grant.
- The worktree is not a sandbox. The agent runs as the person, inside its own permission system
  and the repository's hooks. Unattended use needs host isolation (a separate account, VM or
  container) that this package cannot provide. A shell command the hooks cannot see, and a
  client's own permission settings, remain residual risks.
- A local approval is only as strong as the person's control of their terminal: the hooks keep
  agents from running it, or from writing the dispatcher's configuration and state, but they are
  not a sandbox. An agent running as the same user with a shell the hooks cannot read can still
  edit both; ledger records are not signed. Unattended use therefore needs a separate account or
  machine, which also keeps the owner's signing key out of reach.
- Signed-envelope verification is a second implementation next to core's grant verifier; moving a
  shared primitive into `@comforge/core` is a follow-up that needs a core release.
- Exactly-once execution is not claimed. At most one active attempt per job holds on one machine
  with a local POSIX filesystem and no clock jump past a lease; a jump only makes a job
  `uncertain`. Windows is refused until the ledger supports it.
- Job identities are never reused or deleted (the ledger's rule). Retention compacts the
  superseded versions of finished jobs and drops them from the index.
- Future webhook ingress needs its own HMAC and replay design before any inbound endpoint exists.
  A read-only MCP view of the queue is possible later; a remote start is not.

## Amendment: bounded recovery, declared adapters and the isolation gate

Added with the revision of pull request #161 (2026-12-15), before any release. The decision above
stands: a separate optional package, a per-job owner authorization, the published lifecycle as the
only write path. Three things it left to the owner are now also decided in code.

- **Recovery is opt-in and never widens an authorization.** "Never retry an ambiguous launch or
  write by itself" becomes: never without reading the actual state back first. A step is repeated
  only when its failure is completely observable (a timeout, a failed verification, a provider
  refusal) or, for a delivery, when the remote branch, the pull request and the lifecycle's write
  ledger show the job's own work at its verified head. Every automatic step counts against the
  authorization's launches, the attempt limit, a per-job budget and a deadline. Refused: retrying
  on a timer without reading back (it sends writes twice); a new state machine for recovery (the
  existing states and transitions carry it, with one added transition); a client session as the
  handoff between agents (proprietary, and it would promote an agent's words to instructions).
- **A third-party client is data, not code.** A declared adapter is a validated launch contract in
  the trusted local configuration. Refused: loading an adapter module (arbitrary code as the
  dispatcher), and reading a definition from a repository (the repository would choose the
  program that runs it). The flag list that refuses permission bypasses is a net, not a proof:
  the owner reads the launch line, and says so by allowing the adapter.
- **Unattended use fails closed.** `dispatch watch` needs a declared deployment whose checks hold.
  The residual risk stated under Consequences is unchanged and is now enforced as far as it can be
  observed: an agent with a shell reads what the dispatcher's user can read. What cannot be
  observed (whether the account is dedicated, how narrow the delivering credential is) stays the
  owner's, and `doctor` says so.

## Amendment: events for chosen consumers, and what an agent is given

Added with revisions 3 and 4 of pull request #161 (2026-12-16), before any release.

- **Events leave as facts, never as authority.** The jobs' journal, already durable in the ledger,
  is projected as CloudEvents 1.0 and delivered to webhooks the owner configures, signed, at least
  once, from a per-target cursor. Refused: a separate events package (one more first publish and
  owner setup for a projection of one package's journal), a mandatory hosted service, and any
  inbound endpoint on the dispatcher's machine (a consumer is reached outbound; nothing it answers
  is read as a command). MCP resources for events were left out: the CLI and `subscribe` already
  give cursor polling, which is what an MCP client without subscriptions would fall back to.
- **The agent is handed its inputs; it is not given a credential.** A dispatched agent cannot read
  GitHub, so it cannot read its own specification. The dispatcher, which verifies the
  specification's digest anyway, writes that text (and a revision's verified review, and the
  completion result's shape) as files in the checkout's own Git directory, and names them in the
  prompt. The prompt itself still carries no issue text. Refused: passing a read token to the
  agent (it would reach everything the token reaches), and placing the text in the prompt
  (the fixed template is what keeps untrusted text out of the instructions).
- **Identity is the lifecycle's to state.** A completion result's contract, issue, ticket,
  specification digest, verified head and runner are set from the lifecycle's record; the agent
  supplies only what it alone can say.

## Amendment: seeing a dispatcher from elsewhere, without reaching it

Added with revision 6 of pull request #161 (2026-12-16), before any release.

- **Remote status is a projection pushed out, never a connection in.** The previous amendment left
  MCP resources out; revision 6 asked for a remote, scoped read surface. It is built from what
  already leaves the machine: the signed webhooks go to a receiver the developer runs
  (`@comforge/dispatch/receiver`), which keeps a bounded store, and an MCP server reads that store
  (`comforge_dispatch_status`, `comforge_dispatch_jobs`, `comforge_dispatch_job` and
  `comforge_dispatch_events`, in the candidate `@comforge/mcp` 0.18.0). Refused: an MCP server or tunnel reaching the
  dispatcher's machine, a relay service Comforge would operate, and any tool that starts,
  authorizes or changes a job remotely. A remote reader learns what the dispatcher reported, as
  late as its last delivery, and nothing it sends reaches the dispatcher.
- **Tenancy is enforced where the data enters and where it leaves.** A receiver accepts an event
  only from a declared sender, for a repository that sender was given, with every field matching
  the published contract (identifiers only); a repository's GitHub id and name are pinned. The MCP
  server answers a principal only for its own repositories, with one refusal for every reason a
  feed is not there.
- **Subscriptions where the transport has a connection.** Over stdio the status is a subscribable
  resource; over the stateless Streamable HTTP this server uses, there is no connection to notify
  on, so clients poll by cursor. Pushing resource updates through a 2026-07-28
  `subscriptions/listen` stream is left for later.
- **One contract, one producer today.** The contract a receiver checks is defined once, beside
  `toCloudEvent`, from the dispatcher's own definitions (job ids, tickets, states), and a test
  runs every outcome's journal through it. A refusal the receiver will never reverse (409, 413,
  422) is recorded and passed over by the sender, so one event cannot block the stream; 401 and
  403 (a configuration fault) are retried. `CloudEventProducer` is the producer interface:
  `journalProducer` is its one implementation. The existing `EventSink` stays the in-process seam
  for the journal's own events. Lifecycle, validation, security and artifact records are durable
  records, not event streams, and none is projected yet:

  | Producer | Events | Status |
  |---|---|---|
  | dispatcher journal | `io.comforge.dispatch.job.discovered/authorized/transitioned/noted.v1`, `agent.attempt.v1`, `dispatcher.heartbeat.v1` | supported |
  | lifecycle (start, verify, deliver, recover) | none | future: a producer over the initiative ledger |
  | validation, security, hygiene | none | future: reports are records today |
  | artifacts | none | future: attachments are records today |

  A new producer follows the same rules (`io.comforge.<area>.<noun>.<verb>.v1`, a stable `id`,
  identifiers only); a receiver refuses types it does not know until it is upgraded.

## Amendment: development credentials the owner names

Added with issue #178 (2026-12-18), for dispatch 0.5.0. Point 5 above keeps every GitHub and model
API credential out of the agent's environment. That stays the default, and it stays absolute for
the dispatcher's own credentials. What changes: an owner may name, per repository, the development
credentials a dispatched agent is given, because live integration tests and existing developer
scripts (an LLM test, an AI-written commit message) cannot run without them.

- **Direct passthrough, chosen deliberately.** The named values go into the agent process's own
  environment, so the repository's scripts and hooks read `process.env` unchanged. Refused as a
  prerequisite: a broker or proxy that hides values from the agent's code (it needs every consumer
  changed, and the agent can still use the key through it), a trusted runner per command, and a
  provisioned `.env` in the checkout (the boundary check keeps refusing one). A broker may come
  later as an option; it is not needed for this path.
- **Named, scoped, approved.** Only names listed in the trusted local configuration
  (`agentPolicy.secrets`), with the operator's explicit acknowledgement that the agent reads them;
  never a wildcard, never inherited. A grant approves a scope digest (names and sources, never
  values); a changed scope needs a new grant, checked at acceptance and before each launch.
  Nothing read from a checkout, an issue, an agent, an answer or an MCP server is an input.
- **Never the control plane's.** GitHub and publication tokens, Comforge's variables, Git and SSH
  variables and webhook secrets are refused as names and as sources, and a value equal to one of
  the dispatcher's control-plane credentials is refused at launch. A client whose own sign-in a
  name would change is refused for it, and a client that cannot keep its own provider keys apart
  (OpenCode, declared adapters) is refused any.
- **What it does not claim.** The agent and everything it runs can read and send the values; a
  command allowlist is not a sandbox and does not confine the network. Exact values are masked in
  what the dispatcher keeps, which cannot catch encoded or deliberate leakage. The owner's
  mitigations are the key's own: development-only, least privilege, a provider spend limit, a short
  life.

## Amendment: follow-up after delivery, within a budget the owner signs

Issue #198, second revision ([report](../reports/desktop-permissions-001.md#follow-up-after-delivery),
[guide](../guides/local-dispatch.md#follow-up-after-delivery)). Until dispatch 0.7.0 a delivered
pull request's checks were read and reported, and started nothing; a correction was a revision
job with its own authorization, queued only by a trusted review at the pull request's head.

1. **Checks are classified, never trusted as text.** The check runs and commit statuses of the
   exact delivered head are read and classified: pending, passing, failing (an actionable
   failure), infrastructure (cancelled, timed out, an error status) or unknown. Skipped and
   neutral checks never pass. A head is complete only when every required check reported and the
   statuses were read; otherwise it is never called ready. Names and conclusions are data.
2. **A follow-up budget is part of one approval.** An initial job's grant may carry `followUp`:
   CI corrections, trusted reviews or both, at most 5 rounds and 10 launches, for at most 7 days,
   optionally only for named reviewers. It is signed with the grant (locally or by a signing
   host) and only a grant that binds its policy may carry one. A repository's `followUp` setting
   says whether rounds may run there and authorizes nothing.
3. **Each round has its own derived authorization.** A round is a revision job of the same pull
   request, bound to the exact head and evidence it corrects (the CI evidence digest, or the
   review's digest), with the root grant's agents, policy, secret scope and delivery, expiring
   with the budget. It is counted against the budget before it is authorized, and at most one
   round runs per head, whatever asked for it.
4. **What stops it.** The owner's stop, a revoked or replaced root grant, an expired or spent
   budget, a policy or secret scope other than the one approved, a moved head, a closed pull
   request. A queued round's grant is checked again at launch against all of these.
5. **What it never does.** Merge, approve, force-push, weaken a test or CI, add a secret or a
   permission, act on a plain comment or on a review by a reviewer the budget does not name, or
   treat a failure that is not the code's as one to correct.
6. **Old grants.** A grant issued before 0.7.0 binds no policy: it launches nothing
   (`policy-unbound`) until the job is authorized again. Its record and signature are kept.

