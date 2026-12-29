# Changelog

## 0.10.0

- A client starts behind a gate that opens after its process was recorded under the lease, and ends with all it started. An owner's command writes only what it looked at. A start time is in UTC, on Linux the kernel's count: stop older dispatchers on the ledger before updating.
- An agent starts only under a lease renewed right before, and gets its prompt once its process is recorded. recover, reconcile and automatic recovery never complete a job over newer or uncommitted work in its checkout; reconcile takes confirm when it cannot be compared.

## 0.9.0

- An authorization can bind a launch's model, effort and token limits; attempts keep the usage their client reported, and `estimate` forecasts from comparable launches. A held job can be taken over by a person and returned: nothing launches meanwhile, and its head is verified as usual.
- Issue #216 revision: a takeover writes the verified specification beside the checkout and the prompt names it; work returned without an outcome can be described later without a launch; an interrupted launch is never forecast as a total; OpenCode's reasoning tokens count as output.

## 0.8.0

- `reconcileDelivered()` completes a held job on the lifecycle's record of its publication at the verified head; `approval` per job; grants may defer declared checks to the owner (draft only); a running watch takes on a safe configuration between jobs; readiness matches Claude Code's rules.
- Attempts keep the MCP tool use the proxy observed (`attempt.tools`), checked against the policy. `mcpServers()` reads each client's MCP settings; `mcpProbe()` runs the owner's tools/list handshake. Readiness gains MCP servers and opt-in network and browser probes.
- MCP calls go through a broker in the dispatcher (records with assurance; agentPolicy.evidence: protected). Remote Streamable HTTP servers with bearer or OAuth auth by name. toolUseSummary in status and events; opt-in report line; staged readiness probes.
- Readiness and capabilities before authorization; `prepare()` derives the policy-bound unsigned grant for a job, recording nothing; prepared records bind `policy` and `followUp`; the preflight refuses declared programs missing from the agent's PATH; a result refused on delivery is redone.

## 0.7.0

- Issue #198: a grant without a policy launches nothing (policy-unbound). Delivered heads' checks are classified; an owner-signed follow-up budget lets CI corrections and trusted review rounds run, one per head, each with a derived grant; follow-up stops or resumes it.
- Issue #198: agentPolicy.research (web search, URL fetch) for clients that enforce it; repositories.<key>.tdd for new initiatives; an authorization binds each agent's policy digest, and a job whose policy changed is held (policy-changed).
- Pins @comforge/core 0.6.0.

## 0.6.0

- Issue #181: request details signed with a dispatcher Ed25519 key that openInterventionDetail checks against pinned keys; JobSummary.intervention.head; exact and space-wildcard policy rules, doctor warns on `:*` rules; benign model and telemetry env keys allowed.
- Issue #181 revision: the detail-signing key is refused in any checkout, governed worktree or Git work tree (by path components), as a link, or when it matches any owner key authorization reads, including committed owner-grant keys; unreadable owner keys refuse it.
- Issue #181: events always fit the receiver's contract; a refused delivery blocks with its stage and code; a retry refused for a spent grant restates the job's reason; retrying a verification or delivery stop needs no launch; doctor and preflight check verification's prerequisites.

## 0.5.0

- Issue #178: agentPolicy.secrets puts named development credentials in the agent's own environment, per repository, approved by a grant's secret scope (names and digest, never values); control-plane credentials refused by name, alias and value; secrets-missing, -refused, -unapproved.
- Secret phases: agent, verify or both, bound into the scope digest and grants (secrets.verify). Dispatcher-run verification gets an environment without secret-looking, control-plane or policy-named variables, plus the approved verify values; it resumes without relaunching.

## 0.4.0

- Per-repository `publishers` policy (enforce, observe or disabled; ids preferred to logins) weighed at every specification read, refusing as `publisher-untrusted`. /control adds `comforge-dispatch-prepared/v1` with exportPrepared and a non-mutating restorePrepared.
- Issue #175: signed backlog approvals; one effective grant (authorization-conflict, explicit replace); scan-and-run and attended watch; pulse heartbeat; checkout-unsafe links; repository fence; doctor keys; launches and tail; opt-in post-merge cleanup; lifecycle events.
- The dispatcher exposes policies() (each repository's effective agent policy per allowed client) and doctor reports policy:KEY:ID and requires:KEY:ID checks.
- Issue #175 revision: repository agent policies (enforce/inherit, policies()), a typed launch preflight that spends nothing, grant receipts, intervention requests and owner answers (answer(), /control answer helpers), observeMerge port, actionable status and poll health.
- Revision 2 of #175: produced streams with explicit gaps; refused lifecycle actions as their own opt-in event type; an MCP proxy enforcing tool allowlists; request details sealed to a host's pinned key, sealed answers, host open and feed query.
- Review fixes: stale cleanup claims retaken and outcomes bound to their claim; cleanup only from automatic reconciles and bound to approved steps; unlaunchable grants not live; boundary walks packages; progress-gated heartbeat; lifecycle delivery by delivered ids; RepositoryFeed.tail optional.
- status reports launches.remaining as what can still launch: the grant's budget, never more than limits.maxAttempts allows (found on real GitHub).
- Lifecycle delivery never resends a fact past the retention or at the floor's instant; bounded delivered ids. Review fixes: enforced settings keys, protected client files, MCP argument roots, answers bound to head and time, one receipt per observed grant, honest poll health.
- Review fixes: the MCP proxy forwards single well-formed messages, resets inventories, contains its server; details owned by the job's dispatcher and fully bound; gaps by identity; fair stream budgets; every stream in status.
- Depends on @comforge/core 0.5.0, whose provenance contract the publisher gate weighs.

## 0.3.0

- Remote signed control: per-repository pinned dispatch keys; signed authorizations and cancel/revoke/retry commands read by the existing poll and applied once; authorizations may bind job id and exact artifact inputs, staged read-only after verification; host contracts at /control.
- Signed commands are journaled on their job and applied exactly once across crashes, restarts and concurrent pollers; control polling is fair across issues (25 per poll), reads every comment page with a watermark, and rechecks a signed authorization's key before launch and delivery.
- Cancel and revoke need no prior grant and are never late; grants follow them in the poll; settled nonces; launch and delivery re-checks in the same write; inputs run alone, with an allowlist, link-safe staging and cleanup; root-owned configuration accepted.
- A candidate the tracker cannot read is reported on its own; the rest of the scan goes on and the poll cursor waits for it, instead of the whole repository's scan stopping.

## 0.2.0

- @comforge/dispatch/receiver: createFeedReader serves a receiver's feed over any store's read side (FeedStorePort), so a consumer keeping events in its own database reuses the package's projection; a reader no longer calls the newest cursor ahead after an append.

## 0.1.0

- First release: an optional local dispatcher. Owner-authorized issues and revisions queue in a compare-and-swap job ledger; Claude Code, Codex and OpenCode run headless without permission bypasses; verify and delivery go through lifecycle ports; ambiguous steps are reconciled, never rerun.
- Opt-in bounded recovery: failure classes, backoff and budgets, continuation launches, deliveries resumed only after the remote is read back, provider cooldown and agent switching, declared adapters, and an isolation gate for unattended watch.
- The agent receives its verified specification, review and completion template as files in the checkout Git directory (it holds no credential to read GitHub); a commit whose ticket is not a trailer gets one corrective launch.
- Events for chosen consumers: the journal as CloudEvents 1.0, cursor subscription, signed webhooks delivered at least once, and a heartbeat in status. From the real-repository run: GitHub ids past 1e9, the lifecycle states a completion's identity, completion-invalid is repairable.
- README: events for chosen consumers (CloudEvents, subscribe, signed webhooks, verifyWebhook, the heartbeat).
- One event contract (parseDispatchEvent) and a producer interface (CloudEventProducer); senders pass over permanent refusals; the receiver store is keyed by name, repairs torn writes, refuses damaged state and enforces age retention.
- @comforge/dispatch/receiver: a webhook receiver and bounded store for the dispatcher's signed events, with declared senders per repository, contract checks, dedupe, retention gaps and job projections (verification, publication and CI apart).
- A receiver's RepositoryFeed is assignable to @comforge/mcp's DispatchFeed: jobs takes any state string.
- A completion an agent nested inside its outcome is unwrapped before the contract judges it; a top-level contract issue is named root in the corrective launch.
- The receiver's job projection counts a completion reached through recovery as published.
- A delivery completed by recovery records its pull request in the completed event, as a direct delivery does.
- An owner retry of a job recovered at its verified head resumes its delivery instead of launching the agent again.
- Review fixes: event cursors with a lookback and seen ids, bounded webhook passes, exclusive state writes, whsec_ keys, the checkout head as sourceRevision, and stricter completion-invalid.
