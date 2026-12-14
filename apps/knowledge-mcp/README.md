# Comforge knowledge MCP host

This is a private, read-only remote MCP endpoint for Comforge's own committed engineering
knowledge, on Cloudflare Workers. It is a separate Worker from the website, with its own lockfile,
configuration, CI job (`Knowledge MCP host`) and deployment. It is never published to npm. Why it is
built this way: [decision 0010](../../docs/decisions/0010-knowledge-host-continuous-delivery.md).

It serves `comforge_capabilities`, `comforge_knowledge_search`, `comforge_knowledge_get` and
`comforge_knowledge_status`, from the published `@comforge/mcp` 0.16.0 (on
`@modelcontextprotocol/server` 2.5.0) and `@comforge/knowledge` 0.1.2, bundled unchanged. It
speaks MCP 2026-07-28 and the 2025 revisions, statelessly. There is one repository (`comforge`),
bound in code. It has no GitHub reads, writes, execution, shell, checkout or model calls, and no
MCP Tasks or Apps.

## Architecture

```text
 push to main ──▶ CI (ci.yml) ── knowledge-build (no credential, exact commit) ──────────────────┐
                    │           scripts/snapshot.ts ──▶ snapshot.json + manifest.json          │
                    │             │ published buildKnowledgeBundle (committed blobs)           │ artifact +
                    │             │ published openKnowledgeBundle (verify), safety gates       │ worker sha256
                    │           build.ts (esbuild) ──▶ worker.js ──▶ build.json                │
                    └─ CI gate ──▶ knowledge-deploy (knowledge-production environment) ◀───────┘
                                   verify artifact → re-read gate → forward only
                                   → wrangler deploy --tag <commit> (one Worker version: code + snapshot)
                                   → readback → probe → rollback on a failed probe → deployment record
 MCP client ──HTTPS──▶ Worker
                       ├─ OAuth provider: /authorize, /callback (GitHub identity only), /oauth/token, /oauth/register,
                       │                  /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource
                       ├─ /mcp: Host → Origin → POST → size → scope engineering:read → allowlisted user
                       │        → PrincipalLimiter DO (60 messages/min, 4 in flight) → published createPrincipalServing
                       │        → one published MCP server per request (toolset knowledge), both protocol eras
                       └─ KnowledgeSnapshot DO "snapshot:<sha256>": SQLite import (once) → published openKnowledgeBundle
                                → published bundleSource ← GitHub main head (freshness: 60 s on success,
                                                            bounded backoff on failure; see "Freshness")
                                ← KNOWLEDGE_CONTROL KV (revocations, minimum policy version)
```

| File | Role |
|---|---|
| `scripts/snapshot.ts` | Builds the snapshot of one commit: committed policy, committed blobs, verification, safety gates, byte-reproducible output. |
| `build.ts` | Bundles the Worker with the published packages unchanged and embeds the verified snapshot. |
| `src/doSqlite.ts` | The published `SqliteOpener` over Durable Object SQLite: read statements only, at most 100 bound values (the platform limit; refused by name above it). |
| `src/snapshotStore.ts`, `src/snapshotImport.ts` | The snapshot Durable Object: import, verify, serve, check control state. |
| `src/mcp.ts` | `/mcp`: transport checks, scope, allowlist, per-message limits, then the published `createPrincipalServing` with the verified principal. |
| `src/auth.ts`, `src/github.ts`, `src/worker.ts`, `src/config.ts` | The OAuth provider, consent page (S256 PKCE required from every client), the GitHub identity step, registration and token policies, strict configuration. |
| `src/limiter.ts`, `src/audit.ts`, `src/control.ts`, `src/freshness.ts` | The per-principal limits, metadata-only audit, revocation state and its cache, and reference head. |
| `scripts/deploy.ts` | `build` (credential-free artifact and build manifest), `activate` (gate, activation, readback, probe, rollback, deployment record), and the owner's manual recovery (`deploy:guarded`). |
| `evaluation/` | The frozen queries, the parity and latency runner, raw results, and [`REPORT.md`](evaluation/REPORT.md), generated from them. |
| `spike/` | Phase 1 runtime probes. |

## Security model

| Threat | Control | Test |
|---|---|---|
| Anonymous, forged, revoked, wrong-resource or wrong-scope token | The OAuth provider validates the token, its audience (`<origin>/mcp`) and expiry. The handler requires `engineering:read`. | `test/integration/redteam.test.ts` (authentication) |
| A user who is no longer approved | The allowlist is rechecked on every request and every refresh; a failed refresh revokes the grant. | "a user removed from the allowlist…" |
| Confused deputy through dynamic registration | Redirect URIs must be allowlisted (exact https, or loopback with any port). The consent page is bound to the browser and cannot be framed. GitHub sees one OAuth app. | registration and consent tests |
| Code interception | S256 PKCE is required from every client, confidential ones included (the provider alone would let a confidential client skip it); `plain` is refused. The upstream GitHub step uses its own PKCE and a browser-bound state. | "requires S256 PKCE from every client", `test/unit/auth.test.ts` |
| Hidden tools, another repository, caller paths or URLs | Toolset `knowledge` only. The repository is fixed in code. The published strict schemas reject unknown fields, traversal and oversized input. | tool exposure and binding tests |
| A corpus that leaks | Committed blobs only, `docs/` only (no agent instructions, skills or root files). Personal addresses are redacted; a secret-shaped value fails the build. | `test/unit/snapshot.test.ts` |
| A tampered, truncated, wrong-repository or wrong-policy snapshot | The manifest is checked at build and in the Worker. The published logical digest is recomputed over the imported rows. Every failure is closed. | `snapshot.test.ts`, `adapter.test.ts`, "tampered rows…" |
| A rollback that restores revoked content | `KNOWLEDGE_CONTROL` revocations live outside every version. A missing, malformed or unreadable state serves nothing; an expired one is never reused. Effect is eventual (see "Revocation semantics"). | "a revoked snapshot is never served", `policy.test.ts` (ControlCache) |
| An untested, out-of-order or substituted deployment | `scripts/deploy.ts`: a commit on `main` only; GitHub Actions' own CI run for exactly that commit (push to `main`, `ci.yml`, this repository, the run the job belongs to) with `CI gate` green; forward from the active tag only; the artifact matches the build job's checksum; readback of tag and bundle checksum; rollback on a failed probe. | `test/unit/deploy.test.ts`, `tests/release/workflowPolicy.test.ts` |
| The deploy credential reaching a pull request or untrusted code | The token is a secret of the `knowledge-production` environment (deployment branches: `main` only), in the activation step only. The build runs without it. No `pull_request_target`, pinned actions, no persisted checkout credentials, frozen lockfile. | `tests/release/workflowPolicy.test.ts`, `tests/ci/deployment.test.ts` |
| Abuse | 60 requests a minute and 4 in flight per principal (Durable Object), a 64 KiB body, a 15 s deadline, a 512 KiB response, the published result bounds. | rate-limit test, `policy.test.ts` |
| Prompt injection in documents | Results carry `untrusted: true`. Nothing is executed or sent to a model. | "answers are bounded and marked untrusted" |
| Leaks through logs | The audit record has a closed set of keys and a keyed pseudonym. It never holds query text, content, tokens, the GitHub id or an IP address. | `policy.test.ts` (audit) |

Residual risks are stated, not hidden:

- The KV and Durable Object bindings can write. No code path writes the control namespace, and a
  test scans the source for one.
- The GitHub sign-in round trip needs a real GitHub OAuth app. In workerd the tests replace it with
  a test-only route that is never built into `dist/worker.js` (`test/unit/build.test.ts`); the
  identity step itself (code exchange with PKCE, id check, token deletion on every path) is unit
  tested against a fake GitHub. The acceptance checks below cover the real round trip.
- There is no staging environment. The first real sign-in, CPU measurement and rollback happen on
  production, so the acceptance checks run right after the first deployment, with only the
  owner allowlisted.
- The `versions view --json` annotations the gate reads (`workers/tag`, `workers/message`) were
  read from the production Worker (2026-12-08, read-only). The `wrangler deploy` output line
  `Current Version ID:` is parsed when present and not required. The GitHub workflow-run shape
  was checked against the live API (`test/fixtures/github-ci-ac5408f.json`).
- A deployment reaches every Cloudflare location over time; meanwhile locations can serve
  different versions (Cloudflare documents this). The deployment record's "active" is what
  Cloudflare reports, not proof that every edge serves it.
- Activation is automatic once enabled. Merging to `main` is the authority; there is no human
  approval per merge.

## Freshness

Every read compares the snapshot's commit (`indexedHead`) with the head of `main` on GitHub
(`referenceHead`), using the published labels:

| Label | Means | Do |
|---|---|---|
| `snapshot` | `referenceHead` equals `indexedHead`: the served snapshot is `main` | nothing |
| `behind` | `main` moved past the snapshot. Answers are still verified, committed text, from an older commit | deploy the head of `main` (see "Post-merge refresh") |
| `unknown`, `referenceHead: null` | the head of `main` could not be read, so nothing is claimed | read the `knowledge-freshness` log line |

The lookup (`src/freshness.ts`) runs in the snapshot's Durable Object. Only one lookup is in
flight at a time, and every read shares it. A verified head is reused for 60 s. A failure is
reused for 15 s, doubling with each further failure up to 5 minutes. When GitHub's rate limit
refuses the lookup, the host waits for GitHub's reset, also within 5 minutes. A failure never
reuses an older head: after a failed lookup, every read says `unknown` until a lookup succeeds.

Each outbound lookup writes one metadata-only line to Workers Logs:

```json
{"type":"knowledge-freshness","reason":"rate_limited","status":403,"token":"absent","durationMs":41,"rateLimit":60,"rateRemaining":0,"reuseMs":15000,"consecutiveFailures":1}
```

The line never includes the token, a response body, an IP or a query. To find it, filter Workers
Logs on `knowledge-freshness`, or run `wrangler tail --env production --search knowledge-freshness`.

| `reason` | Likely cause | Owner action |
|---|---|---|
| `ok` | — | — |
| `rate_limited` | Anonymous lookups share GitHub's limit of 60 an hour per IP address, and Workers send from shared Cloudflare addresses (`rateLimit: 60`). With a token, the limit is per token | Set `GITHUB_READ_TOKEN` (below). The host recovers by itself after GitHub's reset |
| `unauthorized` | The token is set but GitHub rejects it (expired, revoked, mistyped) | Replace the secret. The host never falls back to anonymous lookups |
| `forbidden`, `not_found` | The token lacks access to the repository, or the repository was renamed or made private | Check the token's repository and permissions |
| `upstream_error`, `timeout`, `network_error` | A GitHub or network outage | None. The backoff bounds traffic, and the next successful lookup restores the label |
| `invalid_response`, `http_error` | An unexpected answer | Open an issue with the log line |

**Token.** `GITHUB_READ_TOKEN` is a fine-grained personal access token scoped to this repository
only. It needs **Contents: read**, used by `GET /repos/{owner}/{repo}/commits/main`. Metadata:
read is always included. It needs no write permission and no other repository. For freshness, it
must be a **Worker secret**, set as in runbook step 4. The deployment does not use it: in CI the
gate reads with the job's own `GITHUB_TOKEN`. The owner's manual recovery reads with this token
from the environment if it is set, and anonymously otherwise.

## Post-merge refresh

Each push to `main` deploys by itself once the owner has enabled it ([owner setup](#owner-setup)).
In the merge commit's CI run:

1. `Knowledge host deployment · build the snapshot (no credential)` runs in parallel with the
   other jobs. It builds the artifact of exactly that commit.
2. `Knowledge host deployment · activate (knowledge-production)` runs after `CI gate`. Its
   summary carries the deployment record (`comforge-knowledge-deployment/v1`). The record has
   the status, reason, commit, CI run, previous and active version with their commits, the
   build manifest, the probe, times, and what to do on failure.

Every validated main commit deploys, a commit that changes no document included, so
`comforge_knowledge_status` can answer `snapshot`. The record's `status` is one of:

| `status` | Means |
|---|---|
| `activated` | the version for this commit is active, read back and probed |
| `skipped` | nothing to do: already active, a newer commit already active, or superseded by a newer main head whose gate passed (its own job follows) |
| `refused` | a check failed before anything changed: CI, not on `main`, an untagged or unreadable active version, a missing credential, an artifact mismatch |
| `failed` | the upload, activation, readback or probe failed; `active` says what is active now. A just-activated upload whose tag and message read back late is read again for about 20 seconds first; if they never do, the reason says the upload is active but unprobed |
| `rolled-back` | the new version failed its probe and the version it replaced is active again; still a failure |

Expected lag: the merge's CI run, then the activation job, then Cloudflare's propagation. The
first live deployment records the measured times in
[knowledge-cd-001](../../docs/reports/knowledge-cd-001.md). None is promised. Until the new
version is active, reads answer from the previous snapshot, labelled `behind` (or `unknown` if
GitHub cannot be read).

Freshness and deployment are separate facts. A deployment that succeeded makes the indexed
commit equal `main`. Whether a read says `snapshot` also needs the freshness lookup to succeed:
without `GITHUB_READ_TOKEN` it shares the anonymous rate limit and can say `unknown`.

### Recovery

- **A failed or refused activation.** Fix the cause the record names. Then re-run the failed
  activation job of the newest `main` commit whose CI gate passed (GitHub: the run, "Re-run
  failed jobs"). A re-run of an older commit is a no-op once a newer one is active.
- **No workflow available.** From a clean checkout of `main` at the commit to deploy, after its
  CI gate passed, with your own Wrangler login, run `bun run deploy:guarded -- --plan`. Read the
  plan, then run `bun run deploy:guarded`. It builds and runs exactly the same checks. It deploys
  the checkout's commit, never a commit you name, and only forward.
- **Roll back.** `wrangler rollback <version-id> --env production -m "<reason>"` (runbook step
  10) is an owner action outside the deployment. The next automatic deployment moves forward
  again from it. To keep a rollback in place, set `KNOWLEDGE_DEPLOY` to anything but `enabled`.

## Revocation semantics

Each kind of removal takes effect differently. None has a promised time.

| Removal | How | When it takes effect |
|---|---|---|
| Snapshot content (`revokedLogicalDigests`, `revokedRevisions`, `minimumPolicyVersion` in `control/v1`) | Write the KV key | Eventually. KV is eventually consistent: Cloudflare documents that a change "may take up to 60 seconds or more" to reach other locations, without a guarantee. This host adds at most 30 s of edge cache (`cacheTtl`, the platform minimum) and 30 s in the Durable Object. |
| A user (`ALLOWED_GITHUB_USER_IDS`) | Deploy a version without the id | When the new version serves. The allowlist is checked on every `/mcp` request and every refresh, and a failed refresh revokes the grant. Cloudflare rolls versions out globally in an eventually consistent way. |
| One access token | RFC 7009 revocation at `/oauth/token` | Eventually, through the OAuth provider's KV storage. |
| Everything, at once | Roll back or deploy, and revoke in `control/v1` | No faster than the platform propagates. If no control state can be read, nothing is served. |

Rules that do hold, and are tested: an unreadable, missing or malformed control state serves
nothing; a valid state is held for at most 30 s and then read again; an expired state is never reused
when a read fails; a rollback to an older version is checked against today's control state; and no
code path writes the control namespace. Strict, immediate revocation would need a strongly
consistent control store (a Durable Object) with an owner-only write path. This host has no write
path by design, so that remains an explicit choice for the owner, not a hidden gap.

## Recipe: host your own repository's knowledge on Workers

This is for a TypeScript project that already uses `@comforge/knowledge` and wants the same
endpoint for its own repository. Copy this directory and change the four repository-specific
values: `REPOSITORY` and `REPOSITORY_ID` in `src/snapshotFormat.ts`, the GitHub URL in
`scripts/deploy.ts`, and the domain in `wrangler.jsonc`.

1. **Prerequisites.** Bun 1.4.1 or later, Node 22.13 or later, a Cloudflare account, a GitHub OAuth
   app, and a committed `comforge.knowledge.json` whose `bundle.prefixes` name only reviewed
   documentation and whose `bundle.rootFiles` is empty.
2. **Install** with exact pins (see `package.json`): `bun install --frozen-lockfile`.
3. **Snapshot and build:** `bun run snapshot && bun run build`. The snapshot step refuses a corpus
   with a secret-shaped value or a document outside the bundle prefixes.
4. **Run locally** in workerd: `bun run test:integration` starts the test Worker and runs the
   red-team suite. To try it by hand, put the control state into local KV and start `wrangler dev`:

   ```sh
   node_modules/.bin/wrangler kv key put control/v1 --path evaluation/control.dev.json \
     --binding KNOWLEDGE_CONTROL -c wrangler.test.jsonc --local --persist-to .wrangler/state
   bun build.ts --entry test/support/testWorker.ts --outfile dist-test/worker.js
   node_modules/.bin/wrangler dev -c wrangler.test.jsonc --port 8790 --persist-to .wrangler/state
   ```

5. **Measure:** commit first, then run `bun run evaluate`. It writes parity, content and latency
   results, with the input digests of the measured commit, to `evaluation/results/`. Then run
   `bun run report` to regenerate `evaluation/REPORT.md` from them.
   `bun evaluation/report.ts --verify-inputs HEAD` shows whether the newest result still
   describes the current host code and corpus.
6. **Deploy** with the operator runbook below.

Do not copy the evaluation results or the snapshot: both describe this repository.

## Protocol eras and the transport

`src/mcp.ts` keeps every check in front of the MCP layer and then hands the request to one
module-level `createPrincipalServing` of `@comforge/mcp`, with the principal it verified
([decision 0013](../../docs/decisions/0013-mcp-protocol-eras-and-stateless-http.md)). The package
owns what a host must not wire itself: both protocol eras from one SDK entry, the request lifetime
(the SDK 2.5.0 listener retention fix), and `Cache-Control: private, no-store` with
`Vary: Authorization` on every answer.

| | 2026-07-28 | 2025-03-26, 2025-06-18, 2025-11-25 |
|---|---|---|
| Discovery | `server/discover` | `initialize`, answered per request (no `Mcp-Session-Id`) |
| Answer | JSON | an SSE stream with one result (the client accepts both) |
| `GET`, `DELETE` | 405, from this host | 405, from this host |
| Batches | none | 2025-03-26 only; each message is charged against the rate and concurrency bound, all or nothing |
| Cancellation | the client closes the stream; the read still finishes | not honoured over HTTP (known SDK limitation) |
| A tool that is not listed (any write, GitHub or execution tool) | JSON-RPC error `-32602`, nothing runs | the same; before 0.16.0 a 2025-era client got a tool result with `isError` instead |

A request's concurrency lease is released only when its work has finished, also after a 504
deadline answer. Tasks and Apps are off: no `tasks` capability, no UI extension and no `ui://`
resource is advertised in either era. Because Apps are off, `build.ts` leaves the package's
review dashboard View (about 430 KB) out of the bundle and fails the build if the pinned package
stops matching that exclusion.

## Published packages, unchanged

The first Worker runs found two incompatibilities in published packages. Both are fixed upstream
and released, and this host no longer works around either:

| Found in | Fixed in | What it was | Guard that stays |
|---|---|---|---|
| `@comforge/knowledge` 0.1.1 | 0.1.2 | IN lists bound more than 100 values; Durable Object SQLite refuses them | The opener refuses more than 100 by name; the broad searches that failed are tested in Bun and in workerd |
| `@comforge/cli` 0.18.1 | 0.18.2 (through `@comforge/mcp` 0.12.2; now 0.21.0 through 0.16.0) | It read its own package.json when loading, which fails in workerd | The bundle test fails if any module reads a package.json at load |

The host's former workarounds, a build shim and parameter inlining, were removed when these
releases were pinned.

## Acceptance (owner, on production, after the first deployment)

There is no staging environment. These checks run on `https://mcp.comforge.dev` right after the
first deployment, while only the owner is allowlisted. Each step records its raw output. No result
here has been produced yet; none is claimed.

1. **Build provenance.** The deployment record names the commit;
   `wrangler versions view <id> --env production --json` shows the same commit as the tag, and the
   bundle checksum of the record's build manifest as the message.
2. **Sign-in.** Connect each client the owner supports (for example Claude Code:
   `claude mcp add --transport http comforge-knowledge https://mcp.comforge.dev/mcp`; Codex,
   OpenCode or a hosted connector through its MCP settings). Sign in with an allowlisted GitHub
   account: the consent page names the client, and GitHub asks for no scope.
3. **Denied access.** Sign in with a GitHub account that is not allowlisted: no token is issued.
   An anonymous `curl -i -X POST https://mcp.comforge.dev/mcp` answers 401 with a `WWW-Authenticate`
   that names the resource metadata. A request with another `Host` or a foreign `Origin` is
   refused.
4. **Reads.** `comforge_knowledge_status` names the deployed commit as `indexedHead`, and its
   freshness is `snapshot`, `behind` or `unknown`. A search and a get answer, marked untrusted.
5. **Limits.** 61 requests within a minute from one account: the last is 429 with
   `Retry-After`.
6. **CPU, memory, latency, cost.** From Workers Logs and Analytics, record CPU time for the first
   read (the import) and for warm reads, the wall time seen by the client, and any memory figure
   the dashboard reports. Compare CPU time with the plan's limit; estimate cost from the plan's
   pricing and the expected request count.
7. **Revocation.** Add the active snapshot's logical digest to `control/v1`. Record how long it
   takes until reads answer `revoked` (eventual; see "Revocation semantics"). Then remove it.
   Reads by every allowlisted user are refused meanwhile.
8. **Rollback.** After a second deployment, `wrangler rollback` to the first one: the tag and
   `indexedHead` follow, and revocations still apply. Then deploy the head of `main` again.
9. **Deploy gate.** For a commit whose CI failed the activation job does not run, and the
   manual command refuses and says why. A commit that changed only the website deploys a new
   revision with the same content.
10. **Continuous delivery.** Two consecutive merges, one of them a report-only change, each
    become active with no manual step; `comforge_knowledge_status` names each as `indexedHead`.

## Owner-only prerequisites

| Item | Why | Least privilege |
|---|---|---|
| Cloudflare account and Workers Paid plan | The cold import needs more than the Free plan's 10 ms of CPU | — |
| Two KV namespaces (`OAUTH_KV`, `KNOWLEDGE_CONTROL`) | Grants and tokens; control state outside versions | Only the owner writes `KNOWLEDGE_CONTROL` |
| A GitHub OAuth app | Identity only | No scopes requested |
| `ALLOWED_GITHUB_USER_IDS`, `ALLOWED_REDIRECT_URIS` | Who may sign in, and which clients | Numeric ids; exact https callbacks |
| Secrets `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUDIT_PEPPER` | Sign-in and audit pseudonyms | Set with `wrangler secret put`, never committed |
| `GITHUB_READ_TOKEN` (Worker secret): optional, but without it lookups share the anonymous limit of Cloudflare's addresses (see "Freshness") | Freshness lookups above the anonymous rate limit | Fine-grained, this repository only: Contents read |
| The `mcp.comforge.dev` custom domain in the `comforge.dev` zone | Production origin | — |
| Continuous delivery ([owner setup](#owner-setup)) | Activates each validated push to `main` | A token for this one Worker, in a `main`-only environment |
| Cloudflare Workers Builds for this Worker | None: it would be a second activation route | Never connect it |

## Owner setup

Continuous delivery is off until these one-time owner steps are done. Nothing in this repository
does them. Do them in order; the last step switches it on.

1. **A deploy token for this one Worker.** In Cloudflare, create an account-owned API token with
   the **Editor** role on the Worker `comforge-knowledge-mcp` only (Workers granular
   authorization, "API token with individual Worker"). Cloudflare documents that an existing
   Custom Domain needs no zone permission while a deployment does not change it. If the first
   CI deployment is refused over the `mcp.comforge.dev` Custom Domain, add
   **Zone › Workers Routes › Edit** for the `comforge.dev` zone, and nothing else. This token is
   not a runtime secret. It never goes into the Worker, and the Worker's own secrets are never
   given to CI.
2. **The environment.** Create the GitHub environment `knowledge-production`. Set its deployment
   branches to the selected branch `main` only, with no reviewers: routine deployments are
   automatic. Then add its secret and variable:

   ```sh
   gh api -X PUT repos/OWNER/REPO/environments/knowledge-production \
     -F 'deployment_branch_policy[protected_branches]=false' \
     -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/OWNER/REPO/environments/knowledge-production/deployment-branch-policies \
     -f name=main -f type=branch
   gh secret set CLOUDFLARE_API_TOKEN --env knowledge-production --repo OWNER/REPO
   gh variable set CLOUDFLARE_ACCOUNT_ID --env knowledge-production --repo OWNER/REPO --body "<account id>"
   ```

3. **One route.** In the Cloudflare dashboard, confirm the Worker `comforge-knowledge-mcp` has no
   Git repository connected (Settings, Build). A connected Workers Builds project would be a second
   activation route.
4. **Switch it on:** `gh variable set KNOWLEDGE_DEPLOY --repo OWNER/REPO --body enabled`. The next
   merge to `main` deploys. Its CI run's activation job summary carries the deployment record.
5. **Optional, separate:** `GITHUB_READ_TOKEN` as a Worker secret (runbook step 4), so the
   freshness lookup does not share the anonymous rate limit. Deployment does not need it.

To switch it off, set `KNOWLEDGE_DEPLOY` to `disabled`. To withdraw the credential, revoke the
Cloudflare token and delete the environment secret.

There is no automated authenticated smoke test. CI holds no OAuth session, and the host has no
unauthenticated knowledge access. Each activation probes `/health` and checks that an anonymous
`/mcp` request is refused with the OAuth challenge. Signed-in reads are owner acceptance
("Acceptance"). A dedicated least-privilege smoke identity would need its own allowlisted GitHub
account and a stored refresh grant. That is an owner decision, and it is not built here.

## Operator runbook (owner only)

Each step is an owner action, and nothing in this repository runs it. The only environment is
`production`. Steps 2 and 5 are recorded in `wrangler.jsonc`; the other steps leave no trace here.

1. **Plan.** Workers Paid: the Free plan allows 10 ms of CPU per request, and the cold import
   takes about 200 ms of wall time locally. Check CPU time in Workers Logs after the first
   deployment (see "Acceptance").
2. **Namespaces.** `wrangler kv namespace create` twice, for OAuth and control. Their ids are in
   `env.production` of `wrangler.jsonc`.
3. **GitHub OAuth app.** Homepage: `https://mcp.comforge.dev`. Callback:
   `https://mcp.comforge.dev/callback`. No scopes are requested.
4. **Secrets:** `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUDIT_PEPPER` (32 or more random
   characters), and optionally `GITHUB_READ_TOKEN` (a fine-grained, read-only token for the
   freshness lookup's rate limit). Set them after the first deployment (step 7), never with plain
   `wrangler secret put`: it activates a new version without a commit tag, and the deploy gate
   then refuses every later deployment. Instead, keep the active version's tag on each secret
   version, then activate the last one:

   ```sh
   TAG=<the active version's commit tag>   # wrangler versions view <id> --env production
   wrangler versions secret put <NAME> --env production --tag "$TAG" --message "secret <NAME>"
   wrangler versions list --env production --json      # the newest id; check it has every secret
   wrangler versions deploy <id>@100% --env production --message "activate secrets" -y
   ```

   Until all three required secrets are active, the Worker answers 503. A secret on a Worker
   that does not exist yet would create an untagged first version, so a first deployment would
   then be refused.
5. **Variables** in `wrangler.jsonc`: `ALLOWED_GITHUB_USER_IDS` (numeric ids;
   `gh api users/<login> --jq .id`) and `ALLOWED_REDIRECT_URIS` (add each approved client's exact
   https callback, for example a hosted connector's).
6. **Control state:**
   `wrangler kv key put control/v1 --path control.json --binding KNOWLEDGE_CONTROL --env production --remote`.
   The file has the shape of `evaluation/control.dev.json`.
7. **Deploy.** The first deployment, from a clean checkout of `main` at the merged head, after its
   CI gate passed: `KNOWLEDGE_FIRST_DEPLOYMENT=1 bun run deploy:guarded`, then set the secrets
   (step 4). Every later deployment is CI's ([owner setup](#owner-setup)); `bun run deploy:guarded`
   is the manual recovery ("Recovery").
8. **Domain.** The `mcp.comforge.dev` custom domain is in `wrangler.jsonc`; Cloudflare creates the
   DNS record and certificate on the first deployment, in the `comforge.dev` zone.
9. **Verify.** Connect an MCP client to `https://mcp.comforge.dev/mcp` (for example
   `claude mcp add --transport http comforge-knowledge https://mcp.comforge.dev/mcp`). Sign in,
   then run `comforge_knowledge_status` and confirm `indexedHead` is the deployed commit. Confirm an
   anonymous `curl -X POST https://mcp.comforge.dev/mcp` answers 401.
10. **Roll back.** `wrangler rollback <version-id> --env production -m "<reason>"`. The version's tag
    names its commit. Revocations in `control/v1` still apply. If no valid version is left, the
    endpoint answers `index-unavailable`.
11. **Revoke content.** Add the snapshot's `bundle.logicalDigest` (or its commit) to `control/v1`,
    or raise `minimumPolicyVersion`. This takes effect eventually, not at a promised time (see
    "Revocation semantics").
12. **Remove a user.** Delete the id from `ALLOWED_GITHUB_USER_IDS` and deploy. Their next request
    is refused and their refresh fails.
13. **Rotate.** Set the new secret as in step 4 (tagged version, then `versions deploy`); no
    rebuild is needed. For `AUDIT_PEPPER`, rotating
    changes pseudonyms; existing grants stay valid.
14. **Retention and alerts.** Audit records follow the Workers Logs retention of the account's plan.
    Alert on `knowledge-read-error` records and on `index-unavailable` outcomes in `mcp-tool`
    records.
15. **Clean up.** Each snapshot leaves one Durable Object (about 2 MB). They are kept so that a
    rollback reuses them.
