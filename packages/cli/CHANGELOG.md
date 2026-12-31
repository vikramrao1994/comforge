# Changelog

## 0.32.0

- One reviewed setup plan (onboarding inspect, plan, apply), a bounded start for agents (orient), agent skills status|update|uninstall, two more skills, and intents for setup and assurance. Fixed: ticket ids of several parts; the hygiene scaffold named a policy that was not proposed.
- A plan ends with a status and one next command; onboarding apply also takes the plan's digest (--expect-digest), and plan --from a receipt of another session. Kinds of tasks are placed by a fixed table of word weights beside the phrases.
- One trusted base for every command: the remote this clone came from is asked for its default branch before a credential is used or governed work starts. Where a checkout names another base, commands refuse (BASE_AMBIGUOUS, BASE_UNKNOWN); a release branch with a base of its own is confirmed once in the clone: git config --local --add comforge.confirmedBase origin/BRANCH.
- artifacts refuse where repository.apiOrigin is not github.com; gh is asked for the login of the configured host; doctor --offline asks neither gh nor the network.

## 0.31.0

- comforge verification for models of your own: list, check --scope consumer or --model, and build, which makes their engine and registers nothing. --scope all stays Comforge's models. Needs @comforge/verification 0.2.0.
- Its optional peer is @comforge/verification 0.2.0.

## 0.30.0

- comforge verification compares what was read with the commit's own contents, claims only the rules that were asked, says what the policy let pass and what contained the engine, and ends the engine with the command.
- dispatch reconcile --confirm: the owner's word that a checkout that cannot be compared with the published head holds nothing newer (dispatch 0.10.0).
- comforge verification doctor, check and compare (optional, experimental @comforge/verification): off by default, advisory, exit 4 for whatever is not a proof. A new optional setting, verification.engine.
- Takes validation 0.8.0, dispatch 0.10.0 and verification 0.1.0 as its optional peers.

## 0.29.0

- `comforge audit` reads one commit's health as findings with evidence and coverage, never a score; `--mode deep` adds an agent limited to a snapshot reader. `dispatch options`, `estimate`, `handoff`, `takeover` and `return` choose a launch's model and continue a held job by hand.
- Takes @comforge/dispatch 0.9.0 as its optional peer.

## 0.28.0

- `dispatch reconcile`; `verify --defer` and `dispatch authorize|prepare --defer` for checks declared `defer: owner` (never PASS, draft only); `watch` takes on a safe saved configuration between jobs and reports the paths that need a restart.
- `dispatch mcp` lists the MCP servers each agent client is configured with and whether a policy can hold them; `dispatch mcp-probe` runs the owner's tools/list handshake; `dispatch readiness --probe` checks the network and a browser runtime.
- `dispatch readiness`, `capabilities` and `prepare`; validation commands may declare `requires`; an inconsistent completion result is redone, not resent; the heartbeat names its writer and configuration; a failed `consumer update` names its step, exit, masked output and checked rollback.
- Takes @comforge/dispatch 0.8.0 as its peer, for readiness, capabilities and prepare.

## 0.27.0

- Issue #198: artifacts attach in owner-grant mode. The dry run prints the batch digest and a publish-artifacts grant template; --grant FILE --execute verifies it and spends one attempt, reused by a retry of the same batch. Revoke and prune stay operator-only.
- Issue #198: dispatch authorize --follow-up ci|reviews with --follow-up-rounds, -launches, -hours and -reviewers; dispatch follow-up JOB --stop|--resume; the dispatcher reads check runs with ids and commit statuses, and a trusted review's author.
- Issue #198: artifactBatchDigest and artifactAttachGrant live in a module of their own with structural types, so a consumer without the optional @comforge/artifacts still type-checks against the declarations.
- Issue #198: the dispatcher's lifecycle port passes the repository's configured test-first mode to start (--tdd), which can only raise the committed mode.
- Issue #198 revision: pins @comforge/github 0.9.0, whose check runs carry ids and whose commit-status read the dispatcher's CI classification uses.
- Pins @comforge/core 0.6.0 and @comforge/github 0.8.1, and takes @comforge/dispatch 0.7.0 as its peer.

## 0.26.1

- Issue #188: verify (and the resume brief) count only an initiative's own commits for the commit trailer, leaving out commits on the trusted base branch as fetched from the remote, so a branch that took in its base branch can be verified; a moved local ref exempts nothing.

## 0.26.0

- Issue #181: the dispatch lifecycle port reports where and why a delivery stopped and what verification needs; ignored .claude files count as settings only where Claude Code reads them; dispatch authorize takes --execute or --write.
- Peers @comforge/dispatch 0.6.0 and @comforge/validation 0.7.1, whose lifecycle port, signed request details and fix hints the dispatch and security commands use.

## 0.25.0

- verify takes an embedder's environment (also for snapshot provisioning) and values to mask in its kept reason, note, summary and security result; the dispatcher's lifecycle port passes both. dispatch policy names the verification phase.
- Its optional @comforge/dispatch peer is 0.5.0, whose agentPolicy.secrets and job secret scope the dispatch commands show.
- dispatch policy and authorize show the secret names a repository passes to its agent (agentPolicy.secrets), never their values.

## 0.24.0

- dispatch: authorize --replace, run --once --scan, watch --attended, doctor --repository, events --lifecycle, a repository fence, and the cleanup port; cleanup names stepIds; start records startedAt and cleanup mergeObservedAt; lifecycleFacts.
- dispatch policy and dispatch answer; the dispatcher's lifecycle port reports validation commands and records an observed merge (verified on its own, removing nothing); lifecycle events project it; the producer projects once per delivery pass.
- Refused and failed lifecycle actions are audited at the service boundary under the initiative they resolved, apart from its record; StateStore gains audit and recordAudit; dispatch events --lifecycle-refusals and a refusal producer for delivery.
- The dispatch tracker reports who GitHub authenticated as a specification issue's author, so a repository's pinned `publishers` policy has an identity to weigh. Identity only, read from the API; no command, flag or output changed.
- cleanup takes allowSteps and expectInitiative (embedder options, refused before a step runs); every writing dispatch action is fenced; events --lifecycle refuses --deliver and --format journal; the delivery plan counts lifecycle events; lifecycle facts key settled writes anew.
- Depends on @comforge/core 0.5.0 and @comforge/github 0.8.0, and peers @comforge/dispatch 0.4.0, whose hardening, cleanup port and lifecycle events the dispatch command uses.

## 0.23.0

- dispatch: a job's authorized artifact inputs are read through a read-only, verified @comforge/artifacts exchange, and each scan reports the signed authorizations and commands it applied or refused. Takes effect with @comforge/dispatch 0.3.0.
- dispatch: the tracker reads issue comments since the dispatcher's watermark and returns each comment's updatedAt, so control polling reads every page without re-reading the whole thread.
- dispatch: a repository without a review section has no trusted review, so open pull requests are not revision work, instead of failing the dispatcher's scan.
- dispatch: the artifact port passes the exchange's sniffed type, which the dispatcher checks against an input's name.
- Peers @comforge/dispatch 0.3.0 (remote signed control and verified artifact handoff).

## 0.22.1

- Peers @comforge/dispatch 0.2.0 (the receiver's feed port).

## 0.22.0

- comforge dispatch over the optional @comforge/dispatch peer, with GitHub and lifecycle ports built on the existing services; the tool-call policy's new prohibited rule dispatch-control keeps agents from steering the dispatcher or writing its state.
- comforge dispatch: recovery state in status and inspect, dispatch adapter to register declared clients, doctor exits 1 on a failed check and reports isolation and the recovery budget, remote read-back and write reconciliation ports.
- The dispatcher ports return the verified specification text, the review content and a completion template without identity fields, and report a missing ticket trailer as trailer-missing.
- comforge dispatch events: --format cloudevents and --deliver (plan, or --execute) to signed webhooks; status shows the heartbeat and webhook delivery. The lifecycle port states a completion's identity and reports completion-invalid.
- comforge consumer knows the release identity of @comforge/dispatch (tag prefix, npm workflow, release branch), so verify and readback accept it once it is published.
- The optional @comforge/dispatch peer pins 0.1.0, the version released in the same round.
- A completion an agent nested inside its outcome is unwrapped before the contract judges it; a top-level contract issue is named root in the corrective launch.
- Tests: the owner recovery path for an unfound pull request write resumes delivery with one agent launch and one pull request.
- Review fixes: event cursors with a lookback and seen ids, bounded webhook passes, exclusive state writes, whsec_ keys, the checkout head as sourceRevision, and stricter completion-invalid.
- The completion template handed to a dispatched agent shows each list element type (a path for changedArtifacts, a note for limitations and nextSteps).

## 0.21.0

- tdd recommend: advisory, read-only TDD mode advice from trusted workflow.tddRecommendation rules (off by default); never lowers a trusted or pinned mode. tdd begin/reset --expect-test (repeatable) keeps a test title with commas whole; --expect A,B is unchanged; a refused RED hints at split titles.

## 0.20.0

- init: remote default branch, language and CI detection, Go defaults, merge-safe reruns, --policies scaffolds. doctor: onboarding state, trusted baseline, authorization guidance, capability statuses. verify --reason [--grant]: owner acceptance of policy-change findings for one head.
- TDD: `tdd reset` corrects (--expect, --allow-missing, --no-allow-missing) or abandons (--abandon) a cycle without accepted evidence; tdd actions refuse unread options; `{changed}` runs only changed test files; runner.trustedFiles; the hook's --tdd-mode. Omitted, behaviour is unchanged.
- init --tdd off|observe|enforce writes workflow.tdd only on that choice, with a {changed} Bun or Vitest runner or a fixed Go or pytest command; reruns keep the owner's policy. doctor reports three opt-in TDD capabilities and takes authorization from the trusted base.
- llms.txt describes the onboarding of this release: base-branch discovery, merge-safe reruns, --policies, the opt-in --tdd and doctor's capability statuses.
- init notes that checks run through npx skip a lockfile's integrity check; the policy-governance capability links to the security guide's policy-change section.
- Pins the optional @comforge/validation peer at 0.7.0 (policy scaffolds for init --policies, the policy-change rule), released in the same round.

## 0.19.0

- TDD excusals (verified-cycle reset, exception, accept-dirty) need an owner-signed tdd-exception grant for the exact request, with provenance recorded and listed apart from verified cycles; resets keep the baseline. Needs @comforge/core with tdd-exception.
- Opt-in TDD policy: trusted workflow.tdd (off by default) and start --tdd; comforge tdd runs each criterion's cycle, judging RED and GREEN from the pinned runner's structured results (Bun, Vitest, Pytest, Go); verify refuses uncovered commits; phase-aware hook codes; tdd service.
- Pins @comforge/core 0.4.0 (the tdd-exception grant scope) and @comforge/github 0.7.1, released in the same round.

## 0.18.4

- architecture help names the Go analyzer, Go symbol-usage and Rust qualified paths, and that an unconfigured required analyzer exits 4. The optional @comforge/validation peer pin is raised in the release round.
- Pins the optional @comforge/validation peer at 0.6.0 (fail-closed required coverage, Go symbol usage, Rust qualified paths), released in the same round.

## 0.18.3

- Pins @comforge/ledger 0.1.1 and the optional @comforge/validation peer at 0.5.0 (the Go analyzer), released in the same round.

## 0.18.2

- The optional @comforge/knowledge peer is pinned at 0.1.2 (IN lists chunked at 100 values), released in the same round.
- PACKAGE_VERSION is a literal set by the release tooling instead of a read of package.json when the module loads, so a bundled host without a package.json on disk (a Cloudflare Worker) can import the package.

## 0.18.1

- cleanup accepts a pull request updated with its base ("Update branch") before the merge when every later commit is a clean merge of the base, named in accepted; a conflict resolution, added change or other commit is still refused stale.
- The optional @comforge/artifacts peer is pinned at 0.2.1 (same-content migration selects the active copy), released in the same round.

## 0.18.0

- agent install --client codex|opencode: skills, MCP and the tool-call hook for Codex (.codex/hooks.json) and OpenCode (a generated plugin and the @comforge/cli/hooks/opencode adapter); --github-servers/--other-servers; protects every client's hook configuration.
- start keeps the verified specification beside the initiative state; the resume brief serves it, checked against its digest, when GitHub is out of reach (a sandbox without network). The handover skill reads review comments of a published pull request before delivering.
- context --initiative --expand specification returns the published specification while its digest matches; the brief lists reported commit subjects; the handover skill resumes in one read; OpenCode MCP names resolve to the configured or longest known server.
- artifacts pull creates the --dir it is given when that directory does not exist yet, instead of failing with an internal error, and a pull of everything lists what it withheld and why (untrusted, revoked, expired or superseded).
- An embedder that keeps initiative state in its own store gets no kept specification copy under .git/comforge.
- OpenCode: every GitHub reading of an MCP tool name is judged, so no configured name hides a GitHub server; the plugin registers its hook before anything can fail. Resume brief: only an unreachable GitHub falls back to the kept specification; the copy is private and never written through a symlink.

## 0.17.0

- agent install --hooks: an opt-in Claude Code PreToolUse hook (comforge-hook; modes off, observe, enforce) that denies direct git push, GitHub writes and package publication before they run; agent hooks status|check|evaluate|uninstall.

## 0.16.2

- A lifecycle command run in an isolated checkout names the primary checkout to run it from; artifacts pull refuses a non-id argument and names --dir; complete --template shows the evidence entry shape.

## 0.16.1

- Peer @comforge/artifacts 0.2.0, which links and previews published artifacts and gives providers link().

## 0.16.0

- comforge artifacts attach|list|pull|get|verify|revoke|prune|inspect over the optional @comforge/artifacts peer; the artifacts:write capability (never granted by default); the remote authorization request names publish-artifacts.
- Artifact exchange: deletion guarantees by routing (expiry or deletable never use native attachments), release-asset audience (writers or readers) recorded per manifest, attachment reads for installation tokens, and metadata-only archive reports.
- Artifacts follow-up: value flags (--purpose, --note, --expires, --supersedes, --output), unmanaged attachments named by content type, and the installed handover and delivery skills discover inputs and publish commit-bound evidence.
- Artifact exchange hardening after an adversarial review: stricter trust (whole unedited publications), publisher-only revocation of provably own storage, read-side name checks, signature-checked media types and fail-closed listings.

## 0.15.1

- Require the optional @comforge/validation 0.3.0 peer: comforge security needs its security engine, and 0.15.0 still named 0.2.1, which has none.

## 0.15.0

- comforge security check|validate|explain|doctor|baseline (optional @comforge/validation with the security engine), and verification.security: verify judges the initiative's commits by the base's security policy; a blocking finding is FAIL, an incomplete check UNAVAILABLE.

## 0.14.2

- Documentation only: a plain-language README for npm, with current links and facts. No code or API change.
- Require the optional peers @comforge/knowledge 0.1.1 and @comforge/validation 0.2.1, their documentation-only patch releases.

## 0.14.1

- The optional @comforge/validation peer is 0.2.0, whose reference-integrity rule can resolve removed targets through evidence manifests verified in Git.

## 0.14.0

- New `adopt <TICKET> --issue N --pr P --expect-head SHA`: an existing same-repository pull request joins the lifecycle in place (no GitHub write); earlier commits stay ungoverned; deliver updates that pull request; cleanup never deletes its branch.
- `init --governed` proposes the governance sections and lists the owner's capability and authorization choices without granting them; `doctor` adds `lifecycle` readiness and blockers; an empty or unpushed base branch is config-missing with bootstrap steps.
- New `spec adopt <TICKET> --issue N`: adopts a hand-written issue as the specification in place (title and text kept, provenance comment first); needs issues:update, executes only with the dry run's content digest, replays, and never replaces a specification.
- The installed comforge-delivery skill names the supported routes for work begun outside the lifecycle (spec adopt, adopt, cherry-pick -x) and tells agents to report a missing capability or authorization instead of relaxing it.
- The optional @comforge/validation peer is 0.1.1, which matches external packages, subpaths and built-in aliases and reports unmatchable targets.
- spec publish and spec adopt dry runs now refuse with config-invalid (exit 2) when the write they plan needs a capability the trusted configuration does not grant, instead of planning it; start on a hand-written issue names spec adopt.
- publish and deliver verify the initiative's specification and the capabilities their writes need before the first push or GitHub write (dry runs too) and at each write boundary; an edit racing a push stops before any pull request write and is reported as a partial effect.

## 0.13.1

- comforge consumer reads back, records and verifies @comforge/validation; 0.13.0 refused it as not a Comforge package, so no consumer could adopt it.

## 0.13.0

- comforge hygiene and comforge architecture (check, validate, plan, graph) over the optional @comforge/validation package.

## 0.12.0

- review get <PR> latest|<COMMENT> returns the review a caller may act on (verified, trusted author, current head); complete --template prints a result skeleton; complete --status lists an issue's completion records and the current one per ticket (trusted author, current PR head).
- comforge migrate --execute on a checkout with no legacy lifecycle directory creates it and writes the sentinel (an empty, recorded cutover) instead of failing with ENOENT; the dry run stays read-only.
- complete --status and review get latest fail closed: a truncated scan, an unreadable head or an unreadable newer trusted review leaves no current record and exits 4; only trusted, verified records trigger head lookups, once per pull request.

## 0.11.0

- context --task returns the task's intent: class, where to start, when that entry point is wrong, what to verify; deterministic, no model call, works without a manifest, extendable through the manifest's intents. New: agent install --client claude-code writes task skills and the MCP entry.
- Intent v2: patterns for paraphrased rationale, a mixed outcome for history plus code, and capability-aware entry points (state, tracker, knowledge) with fallbacks. agent install --mcp writes the project's own pinned comforge-mcp, verified before any write.
- context stays synchronous; sessionAvailability(rt, root, commonDir, task, known) computes what a task's recommendation may rely on, and context takes it as an option.

## 0.10.0

- --agent: --json --compact with the error on one line of stderr too; same content and exit statuses. knowledge get returns a digest and accepts --known: an identical answer returns a marker with the current freshness. llms.txt names one entry point per task instead of capabilities first.
- context --initiative returns one initiative's resume brief in one read (stage, checkout head, validation freshness, blockers, required literals, next step); --known answers only whether it changed. The services gain brief(). Reads only; no check of verify or deliver changes.

## 0.9.0

- comforge consumer verify|readback|update: a consumer proves its installed Comforge packages are the released ones (lock record, integrity, files, single copy, SLSA provenance), reads a version back before adoption, and updates pins atomically with restore. Never commits.

## 0.8.0

- Depends on @comforge/core 0.3.0, the release whose evidence contracts the report commands use, and on @comforge/github 0.7.0, which accepts that core.
- report observe, generate, manifest and verify: a report built from the lifecycle's recorded facts and verified at HEAD, never an approval. knowledge index, search, get, status and bundle through the optional @comforge/knowledge peer, loaded on first use only.

## 0.7.0

- createRemoteGovernance and createGitHubAccess take the login the write credential acts as (identity, login), so a GitHub App installation token, which cannot read GET /user, can publish; a malformed login is refused.

## 0.6.0

- Governance without a checkout: createRemoteGovernance publishes specifications, advisory reviews and discussion comments for a host that supplies the verified configuration, write credential, ledger and policy (operator mode only). New discussion section and publishComment; createGitHubAccess.
- package.json names the package's directory in the Comforge repository (repository.directory), its README (homepage) and the issue tracker (bugs).

## 0.5.0

- New subpaths: @comforge/cli/protocols (specification, review and completion protocols under an explicit versioned profile that cannot weaken the credential floor or reserved prefixes) and @comforge/cli/authority (execution grants and validation receipts, separate from lifecycle grants).

## 0.4.0

- Exports reviewProtocol and REVIEW_LIMITS (the advisory-review protocol a trusted configuration defines) and moves to @comforge/github 0.6.0.

## 0.3.0

- Depends on @comforge/core 0.2.0 (command scopes) and @comforge/github 0.5.0 (evidence reads); released only after both are published, read back and pinned.
- Opt-in --compact (one-line deterministic JSON) and --summary (bounded projection) output; default JSON unchanged. grant sign - signs governance command grants. Cleanup compares real paths, so checkouts under symlinked directories are recognised.
- Governance services and commands: spec publish (idempotent, read back), review publish/list (advisory comment bound to the reviewed head, never native, not one's own PR), comments, prs, artifact (trusted artifacts.readable). Owner-grant needs a scoped command grant; dry runs print its template.
- Trusted host policy for embedders (checkout parent, prepare and remove hooks, validation), start --reopen as a new attempt keeping earlier ones, writes authorized by @comforge/core command scopes (cleanup needs its own scoped grant), revokedGrants, grant template --command cleanup.
- StartResult declares the attempt number a reopened start returns (type only; the value was already returned).
- Trusted-policy commands refuse a working config naming another base than the base revision's; artifact paths and readable entries must be canonical and unique; moving evidence.reportDir under the default policy is a trusted change; snapshots use the host's prepare and remove hooks.

## 0.2.0

- cleanup proves the merge reached the base (stricter than 0.1.0), removes only an isolated, fully published clone, refuses unresolved writes, and runs journalled, resumable steps: leased remote branch deletion (branches:delete), local branch, primary fast-forward, after hooks.
- deliver records every attempt (running, complete, incomplete or uncertain) before its first side effect and completes only after reading back the completion record and the pull request link from GitHub.
- Host-adapter writes (pulls:ready, pulls:assign) are recorded before they run and settled by what GitHub shows, reconciling a dead run instead of retrying; a push is verified by reading the remote; ready requires the published head.
- comforge migrate imports an earlier lifecycle's state (state.legacy) with dry run, backup, journal, restart and guarded rollback; writes keep their identities in a shared ledger (state.writeLedgerDirectory); cancellable, injectable context.
- migrate fences the earlier lifecycle: after its sentinel it waits for registered writers to end (--wait), fails closed on live or foreign ones, takes its inventory only then, and checkpoints every stage; a grant spent on cleanup is never shared with a publication.
- publish runs trusted publication.checks before any push, can take its body from a trusted publication.bodyCommand (checked), adds --closes and a publication marker, and can create a draft then mark it ready with the pulls:ready host adapter.
- deliver fills issue, ticket and specification digest from the initiative and keeps pullRequest.reason (or publication.reportPullRequestReason) for report PRs; the completion-link block follows publication.linkMarkerNamespace and refuses ambiguous bodies.
- createLifecycleServices: the lifecycle as injected, transport-neutral services (repository, credential provider, state and write ledger, cancellation) returning typed values or structured errors; the CLI runs through them.
- verify can validate a fresh, provisioned clone of the exact commit (verification.snapshot), records UNAVAILABLE apart from FAIL, a size-bounded summary artifact, optional commands (--with) and --keep.
- Provisioning commands may report a checked comforge-provision-result/v1; start gains a remote preflight, a primary-checkout report and phase prerequisites; revise re-creates a missing checkout, fast-forwards only and reports divergence.
- A write another process still holds is refused as conflict (as in 0.1.0), an unresolved one as ambiguous.
- Lifecycle services never accept a caller-supplied authorization: it is always established from the trusted configuration inside the call.

## 0.1.0

- First release: the comforge executable for a governed agent lifecycle in any GitHub repository (init, doctor, start, revise, status, verify, publish, complete, deliver, recover, cleanup, context, capabilities, schema) on exact published core, github and ledger.
- Writes need an authorization in the trusted configuration (none refuses, owner-signed grants, or explicit operator mode); undone pull request updates take a new identity; explicit routing ambiguity; current-result selection.
- Owner-grant attempts are spent atomically across processes before the first remote side effect; recover verifies a grant without spending one; documented error codes and authorization contract.
- An update refused as stale in a race no longer blocks the same valid update later: a failed record without retry counts as finished when choosing the next identity.

## Unreleased

- First release candidate: `comforge` commands `init`, `doctor`, `start`, `revise`, `status`, `verify`, `publish`, `complete`, `deliver`, `recover`, `cleanup`, `context`, `capabilities` and `schema`, with a versioned, schema-validated `comforge.config.json`, trusted configuration from the base revision, stable exit codes and deterministic JSON.
