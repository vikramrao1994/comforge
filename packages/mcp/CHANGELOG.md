# Changelog

## 0.26.0

- comforge_context takes orient with a task: the CLI's bounded orientation, also for a repository served without a checkout, where every local fact is named as unavailable.
- Reads that use a credential follow the CLI's rule for the trusted base, and a base the owner confirmed in the clone. Local reads work as before in a clone that does not know its remote's default branch.
- Depends on @comforge/cli 0.32.0.

## 0.25.0

- comforge_artifact_content reads reports about a repository's own verification models as claims, with their bounds and guards. Still nothing is started over MCP. Uses @comforge/cli 0.31.0.
- Depends on @comforge/cli 0.31.0.

## 0.24.0

- comforge_artifact_content reads a comforge verification report among the artifacts as a claim of a file: its answers, its commit and, with expectHead, whether that is the one asked about. Only where verification.engine is enabled; nothing is run.
- Pins @comforge/cli 0.30.0 and takes dispatch 0.10.0 as its optional peer.

## 0.23.1

- Pins @comforge/cli 0.29.0 and takes @comforge/dispatch 0.9.0 as its optional peer.

## 0.23.0

- An `authorize` request of the dispatch control may carry `prepared`, the grant `comforge dispatch prepare` derived: signed unchanged after a check that it binds exactly the job asked for and a policy digest for every agent.
- Pins @comforge/cli 0.28.0 and takes @comforge/dispatch 0.8.0 as its peer; a prepared record of the dispatch control now binds the approved policy and follow-up budget, so a stored record cannot disagree with its payload.

## 0.22.0

- Issue #198: comforge_artifacts_attach accepts an owner-signed grant in owner-grant repositories served with a checkout: the dry run returns the batch digest and grant template, execution needs the grant for that exact batch. Remote (checkout-free) servers still refuse owner-grant artifact writes.
- Issue #198: the dispatch control signs the job's policy digests (policy) and an optional bounded follow-up budget (followUp) into an authorization; a request without policy is refused by dispatch 0.7.0 (policy-unbound).
- Issue #198 revision: pins @comforge/github 0.9.0, the release the CLI it serves pins.
- Pins @comforge/cli 0.27.0, @comforge/core 0.6.0 and @comforge/github 0.8.1, and takes @comforge/dispatch 0.7.0 as its peer.

## 0.21.2

- Depends on @comforge/cli 0.26.1 (issue #188: verify counts only an initiative's own commits), so a consumer installs one copy of the CLI.

## 0.21.1

- Dispatch control types follow @comforge/dispatch 0.6.0 (issue #181): a job summary's intervention carries the head its request was made at, and request details may carry the dispatcher's signature.
- Depends on @comforge/cli 0.26.0 and peers @comforge/dispatch 0.6.0 (issue #181: typed delivery stops, verification prerequisites, signed request details).

## 0.21.0

- Dispatch control: an authorize request may name the job's secret scope (secrets: { scope, names }), signed into the authorization so the owner approves exactly which development credentials the agent may have; never a value.
- Dispatch control: an authorize request's secrets may name the verification phase (secrets.verify), signed into the authorization the owner approves.
- Depends on @comforge/cli 0.25.0, whose verify takes the dispatcher's scoped verification environment.
- Depends on @comforge/cli 0.24.1, and its optional @comforge/dispatch peer is 0.5.0, the first dispatcher that accepts an authorization naming a secret scope.

## 0.20.0

- Durable dispatch-control approvals: an optional host-owned PreparedStore persists the exact preparation, a read-only restore verifies it after a restart, and submit accepts it through the unchanged approval, signing and publication path. In-process preparation stays the default.
- comforge_dispatch_events takes `order: "newest"` (never with `after`): the feed's newest events first with `resumeAfter` for a later replay; a host feed without `tail` is refused as `feed-unavailable` (`tail-unsupported`).
- comforge_dispatch_intervention: a job's newest request detail from the host's feed, still sealed to the host's own key (never the text); refused as feed-unavailable (intervention-unsupported) for a feed without the query.
- comforge_dispatch_events: lifecycle event types are selectable, and a newest-first page shrinks to fit one result like an oldest-first one.
- Depends on @comforge/cli 0.24.0, @comforge/core 0.5.0 and @comforge/github 0.8.0, and peers @comforge/dispatch 0.4.0 (durable prepared approvals and lifecycle-aware dispatch events).

## 0.19.0

- createDispatchControl: host-composed remote dispatch control (authorize, cancel, revoke, retry, read-only inspect) over host admission, owner approval of the exact digest, a signing port, pinned keys and the GitHub writer. No default tool. Needs @comforge/dispatch 0.3.0.
- createDispatchControl binds repository identity, profile, issue and prepared payloads; approvals name an approver other than the requester; no caller text in comments; typed host refusals; reconcile; robust inspect.
- Depends on @comforge/cli 0.23.0 and peers @comforge/dispatch 0.3.0 (remote signed control).

## 0.18.1

- Depends on @comforge/cli 0.22.1 and peers @comforge/dispatch 0.2.0 (the receiver's feed port).

## 0.18.0

- Read-only dispatch monitoring: comforge_dispatch_status, _jobs, _job and _events over a receiver's store (createStoreDispatch, --dispatch-store), the monitoring tool set, a status resource subscribable on stdio, and the feed-unavailable error code.
- Dispatch monitoring: a job's events shrink to fit one result, a resource read hides a feed's error, the events summary names a cursor past a replaced store, and a broken @comforge/dispatch install is reported.
- Depends on the released @comforge/cli 0.22.0; the optional @comforge/dispatch peer pins 0.1.0.

## 0.17.0

- Hardening after review: bounded, cancellable reads of a rebuilt request; host task refunds that cannot stall a task; explorer evidence shared as one JSON value per section. TaskRecord.tool is now string (host tasks), which narrows nothing a JavaScript caller sees.
- Covers the follow-up's transport and host-task fixes (brand check for native requests, bounded cancellable rebuilt bodies, host task refunds), and documents each generated View export.
- createPrincipalServing serves a request that is not the runtime's own (Next.js on Bun, another realm) instead of a bodiless GET answered 405 (#155); serve takes an optional { signal }; a server built with a second copy of the MCP SDK is refused with a 500 that names the cause.
- Host tasks: a handler that does not stop keeps its slot until it ends and a costful one fails outcome-unknown; charges are recorded on the task, and reconcileHostTaskCharges gives back those whose handler never started.
- Host tools as tasks: hostTasksExtension and the taskTools option offer a host's own registered, allowlisted tools as MCP Tasks under the existing store, limits, lease and retention, with revision and authorization rechecked at claim, a shared quota hook, and no stored input.
- The opt-in, read-only knowledge explorer View (apps: { knowledgeExplorer: true }, ui://comforge/knowledge-explorer) over the three knowledge reads, and each View as a public entry point (@comforge/mcp/views/review-dashboard, /knowledge-explorer) a one-file bundle may leave out.

## 0.16.0

- **Breaking:** MCP protocol 2026-07-28 alongside the 2025 revisions, on the TypeScript SDK v2 (@modelcontextprotocol/server 2.5.0): one server for both eras on stdio and HTTP; stateless HTTP that re-authorizes every request; optional private discovery caching; legacy: "reject". serveStdio resolves to { close() } (StdioServing) instead of the SDK v1 McpServer. createComforgeMcpServer returns the SDK v2 McpServer: a host that connects it must use v2 transports or serveStdio/createMcpHandler. createHttpHandler issues no Mcp-Session-Id, answers a 2025-era GET or DELETE with 405 and may answer with an SSE body; HttpLimits.maxSessions and sessionIdleMs are accepted and ignored, and sessions() is always 0. A call to a tool the server does not list is a JSON-RPC -32602 error, not an isError result. A 2025-era notifications/cancelled no longer reaches a running call over HTTP. registerComforgeTools still accepts an SDK v1 McpServer. Migration: docs/reference/mcp.md#upgrading-to-sdk-v2.
- **Breaking:** Completes the SDK v2 change notes: discovery and HTTP wire details a client or host can observe. createHttpHandler no longer answers 404 (unknown or expired session), 403 (another principal's session, or changed profiles or repositories), 503 (session limit) or 400 (no session id on GET/DELETE); a changed or revoked principal takes effect on its next request instead of ending a session. Answers carry Cache-Control: private, no-store and Vary: Authorization, refusals no-store. Discovery advertises tools.listChanged false (was true), tool schemas declare JSON Schema 2020-12 (was draft-07) with the same properties, and tools no longer carry execution.taskSupport. Invalid-argument results lose their 'MCP error -32602:' text prefix. A host that imported @modelcontextprotocol/sdk through this package's dependency must depend on it directly. Migration: docs/reference/mcp.md#upgrading-to-sdk-v2.
- MCP Tasks (comforge_verify, comforge_tdd red/green; --tasks DIR) and an opt-in read-only MCP Apps review dashboard (--apps); createPrincipalServing for hosts; HTTP retains no served instance; registerComforgeTools registers all or nothing.

## 0.15.0

- comforge_tdd gains the advisory, read-only recommend action (issue, expectDigest, taskType, deterministic, meaningfulRed, mixedScope inputs), matching the CLI's result; expect items are documented as whole test identities, never split at commas.
- Pins @comforge/cli 0.21.0 (advisory tdd recommend and literal --expect-test identities behind comforge_tdd), released in the same round.

## 0.14.0

- comforge_tdd: `abandon` (reset of a cycle with no accepted evidence), `expect` and `allowMissing` on reset correct an unverified cycle, and an explicit `allowMissing: false` is passed through instead of dropped. Needs the @comforge/cli release that adds them.
- Pins @comforge/cli 0.20.0 (tdd cycle recovery, focused selection and the hook's TDD mode behind comforge_tdd; onboarding), released in the same round.

## 0.13.0

- comforge_tdd accepts an owner-signed grant envelope for a verified-cycle reset, an exception or acceptDirty, passed to the @comforge/cli tdd service, which verifies it as a tdd-exception command grant.
- Adds comforge_tdd (executor profile, execution toolset): an initiative's test-driven cycle through the @comforge/cli tdd service. Needs the @comforge/cli release that adds the tdd service.
- Pins @comforge/cli 0.19.0 (the tdd service), @comforge/core 0.4.0 and @comforge/github 0.7.1, released in the same round.

## 0.12.4

- Pins @comforge/cli 0.18.4 (architecture help for Go and fail-closed required coverage; optional @comforge/validation 0.6.0), released in the same round.

## 0.12.3

- Pins @comforge/cli 0.18.3 and @comforge/ledger 0.1.1, released in the same round.

## 0.12.2

- Pins @comforge/cli 0.18.2 (a version literal, so a bundled host such as a Cloudflare Worker can import it) and the optional @comforge/knowledge peer at 0.1.2 (IN lists chunked at 100 values), released in the same round.

## 0.12.1

- Depends on @comforge/cli 0.18.1 (cleanup accepts clean base-update merges) and pins the @comforge/artifacts 0.2.1 peer, released in the same round.

## 0.12.0

- comforge_context accepts expand: ["specification"] for an initiative's resume brief.
- Depends on @comforge/cli with Codex and OpenCode support, so one install carries one cli version.

## 0.11.3

- Depends on @comforge/cli 0.17.0 (agent install --hooks: the opt-in Claude Code tool-call hook); one CLI version per consumer install.

## 0.11.2

- Pin @comforge/cli 0.16.2: lifecycle commands in an isolated checkout name the primary, artifacts pull names --dir, complete --template shows the evidence shape.

## 0.11.1

- Peer @comforge/artifacts 0.2.0, which links and previews published artifacts and gives providers link().
- Pin @comforge/cli 0.16.1, which peers @comforge/artifacts 0.2.0.

## 0.11.0

- comforge_artifact_content takes delivery image|resource|link (embedded resource or download link for clients that drop image content) and every result names the file's durable GitHub browser link (web).

## 0.10.0

- Artifact exchange over MCP: comforge_artifacts (metadata), comforge_artifact_content (verified bytes as native image content, bounded text or a host download link) and comforge_artifacts_attach (a governed publish-artifacts write); an artifacts toolset.
- Artifact exchange: deletion guarantees by routing (expiry or deletable never use native attachments), release-asset audience (writers or readers) recorded per manifest, attachment reads for installation tokens, and metadata-only archive reports.
- Artifacts follow-up: a login read without an answer is a retryable github-failed, logins are cached per credential, and the retrieval hint names --dir.
- Artifact exchange hardening after an adversarial review: stricter trust (whole unedited publications), publisher-only revocation of provably own storage, read-side name checks, signature-checked media types and fail-closed listings.
- Pin @comforge/cli 0.16.0, which carries comforge artifacts and the artifacts:write capability the artifact tools use.

## 0.9.7

- Depends on @comforge/cli 0.15.1 (comforge security and verification.security, with the @comforge/validation 0.3.0 peer); one CLI version per consumer install.

## 0.9.6

- Documentation only: a plain-language README for npm, with current links and facts. No code or API change.
- Pin @comforge/cli 0.14.2 and require the optional @comforge/knowledge 0.1.1 peer; documentation-only patch releases, versioned with the CLI.

## 0.9.5

- Depends on @comforge/cli 0.14.1 (optional @comforge/validation 0.2.0 peer with evidence-manifest reference resolution); one CLI version per consumer install.

## 0.9.4

- Depends on @comforge/cli 0.14.0 (specification preflight before writes, spec adopt, adopt, governed bootstrap); one CLI version per consumer install.

## 0.9.3

- Depends on @comforge/cli 0.13.1, whose comforge consumer can read back and verify @comforge/validation; one CLI version per consumer install.

## 0.9.2

- Depends on @comforge/cli 0.13.0 (comforge hygiene and comforge architecture over the optional @comforge/validation); one CLI version per consumer install.

## 0.9.1

- Depends on @comforge/cli 0.12.0: the server's lifecycle tools get the state-free migrate fix and the CLI's fail-closed review and completion selection; one CLI version per consumer install.

## 0.9.0

- Initialization instructions carry the intent map of the listed tools and when not to use them; key descriptions lead with when to use the tool. GitHub reads are unlisted when no credential resolves or with --offline (trackerReads). Audit events add toolset and route.
- comforge_context with task passes the server's own listing to the routing, so a session is not sent to knowledge or GitHub reads the server does not serve.
- comforge_context with task computes availability through the CLI's sessionAvailability when the installed CLI provides it, and otherwise routes with every need unknown.
- Depends on @comforge/cli 0.11.0, whose sessionAvailability() and intent routing comforge_context's task recommendation needs.

## 0.8.0

- comforge_context takes initiative for the resume brief (needs a CLI with brief()); the brief and comforge_knowledge_get accept known and return a digest; a toolset option and --toolset list one task kind's tools, narrowing the profiles' tools only.
- A server started with a tool set sends that set's guidance and the principal's repository ids as its initialization instructions. The comforge_knowledge_get digest no longer covers the freshness: an unchanged document returns the marker with the current freshness.
- Depends on @comforge/cli 0.10.0, whose brief() the comforge_context resume brief needs; with 0.9.0 the brief answers unavailable.

## 0.7.2

- Checkout-bound reads (comforge_issue, comforge_prs, comforge_pr and the other evidence tools) use the trusted configuration's repository.apiOrigin instead of always api.github.com. The deliver tool's result description and llms.txt name the commit trailer, the checkout and the result's fields.

## 0.7.1

- Depends on @comforge/cli 0.9.0, so a host that installs cli 0.9.0 (comforge consumer) next to the mcp server gets one copy of the CLI.

## 0.7.0

- Depends on @comforge/cli 0.8.0, @comforge/core 0.3.0 and @comforge/github 0.7.0, so a host installs one copy of each.
- comforge_knowledge_search, _get and _status over the optional @comforge/knowledge, listed only where the host passes knowledge. One repository per call; an unserved one is repository-not-served. createCheckoutKnowledge; comforge-mcp --no-knowledge.

## 0.6.0

- comforge_pr checks report an explicit aggregate (state, ok = passing, counts); a read refused for the server's credential is credential-rejected/credential-forbidden, not unauthorized; RemoteGovernanceHost.commands limits a repository's publications.

## 0.5.0

- Depends on @comforge/cli 0.7.0, whose checkout-free governance takes the writer's identity (RemoteGovernanceHost.identity).
- RemoteGovernanceHost.identity(command) names the login each write credential acts as, for GitHub App installation tokens that cannot read GET /user. Needs the next @comforge/cli minor.

## 0.4.0

- Depends on @comforge/cli 0.6.0, the release whose checkout-free governance (createRemoteGovernance) the server's remote publication tools call.
- registerComforgeTools composes the native tools into an existing McpServer (collisions refused before anything is registered). RemoteHost.governance serves publish_specification, publish_review and the new publish_comment without a checkout. Needs the next @comforge/cli minor.
- package.json names the package's directory in the Comforge repository (repository.directory), its README (homepage) and the issue tracker (bugs).

## 0.3.0

- New subpath @comforge/mcp/host: createEngineeringHost (evidence reads, advisory reviews, trusted configuration, governed writes; read-only without injected writes) and sqliteOperationStore; the server's reads use the same services. Depends on @comforge/cli 0.5.0 and @comforge/ledger 0.1.0.
- serverInfo reports the package version (it said 0.1.0 in 0.2.0); createHttpHandler forwards remoteRepositories and remote, so checkout-free repositories can be served over HTTP with the same read-only, profile and session rules.

## 0.2.0

- Checkout-free repositories (remoteRepositories + remote host): GitHub evidence reads under a host-supplied trusted configuration verified against GitHub's bytes, pin, age and identity; reviews carry authorAssociation, commentUrl, updatedAt.

## 0.1.0

- Depends on @comforge/core 0.2.0, @comforge/github 0.5.0 and @comforge/cli 0.3.0; textContent summary option (--summary-text) so structured results are not sent twice.
- First release: comforge-mcp, the @comforge/cli lifecycle as an MCP server: intent-oriented tools (eighteen as of 0.2.0), four profiles, a repository allowlist, strict versioned schemas, stdio and Streamable HTTP; no remote execution without host isolation; cleanup plans only.
- New tools over @comforge/cli 0.3.0 services: comforge_prs, comforge_comments, comforge_reviews (advisory, never approvals), comforge_artifact, comforge_publish_review (reviewer), comforge_publish_specification (publisher); comforge_cleanup executes under a cleanup-scoped grant; host policy hook.
- Before the first release: sessions bound to the principal's fingerprint (role change ends a session, revocation and authenticator errors are 401), isolation providers validated and failing closed, comforge_issue lists issues, compactDiscovery option.
- comforge_artifact inherits the CLI's trusted-base artifact policy: non-canonical paths and an uncommitted wider configuration are refused before any contents request (regression tests over stdio and Streamable HTTP).
