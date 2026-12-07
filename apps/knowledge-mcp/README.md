# Comforge knowledge MCP host

This is a private, read-only remote MCP endpoint for Comforge's own committed engineering
knowledge, on Cloudflare Workers. It is a separate Worker from the website, with its own lockfile,
configuration, CI job (`Knowledge MCP host`) and deployment. It is never published to npm. Why it is
built this way: [decision 0009](../../docs/decisions/0009-remote-knowledge-on-workers.md).

It serves `comforge_capabilities`, `comforge_knowledge_search`, `comforge_knowledge_get` and
`comforge_knowledge_status`, from the published `@comforge/mcp` 0.12.1 and
`@comforge/knowledge` 0.1.1. There is one repository (`comforge`), bound in code. It has no
GitHub reads, writes, execution, shell, checkout or model calls.

## Architecture

```text
 GitHub main ──(Workers Builds, exact commit)──▶ scripts/snapshot.ts ──▶ snapshot.json + manifest.json
                                                     │ published buildKnowledgeBundle (committed blobs)
                                                     │ published openKnowledgeBundle (verify)
                                                     │ safety gates (fail closed)
                                                     ▼
                         build.ts (esbuild) ──▶ dist/worker.js (code + snapshot) ──▶ wrangler deploy --tag <commit>
                                                                                      (one atomic Worker version)
 MCP client ──HTTPS──▶ Worker
                       ├─ OAuth provider: /authorize, /callback (GitHub identity only), /oauth/token, /oauth/register,
                       │                  /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource
                       ├─ /mcp: Host → Origin → POST → size → scope engineering:read → allowlisted user
                       │        → PrincipalLimiter DO (60/min, 4 in flight) → published MCP server (toolset knowledge)
                       └─ KnowledgeSnapshot DO "snapshot:<sha256>": SQLite import (once) → published openKnowledgeBundle
                                → published bundleSource ← GitHub main head (freshness, 60 s cache)
                                ← KNOWLEDGE_CONTROL KV (revocations, minimum policy version)
```

| File | Role |
|---|---|
| `scripts/snapshot.ts` | Builds the snapshot of one commit: committed policy, committed blobs, verification, safety gates, byte-reproducible output. |
| `build.ts` | Bundles the Worker, embeds the verified snapshot, applies the asserted `@comforge/cli` 0.18.1 shim. |
| `src/doSqlite.ts` | The published `SqliteOpener` over Durable Object SQLite: read statements only, and parameters inlined above the 100-variable limit (bounded: 2,000 values, 100 KB statements). |
| `src/snapshotStore.ts`, `src/snapshotImport.ts` | The snapshot Durable Object: import, verify, serve, check control state. |
| `src/mcp.ts` | `/mcp`: transport checks, scope, allowlist, limits, the stateless published MCP server. |
| `src/auth.ts`, `src/github.ts`, `src/worker.ts`, `src/config.ts` | The OAuth provider, consent page (S256 PKCE required from every client), the GitHub identity step, registration and token policies, strict configuration. |
| `src/limiter.ts`, `src/audit.ts`, `src/control.ts`, `src/freshness.ts` | The per-principal limits, metadata-only audit, revocation state and its cache, and reference head. |
| `scripts/deploy.ts` | The guarded deploy command for Workers Builds, gated on the exact commit's CI run. |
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
| An untested or out-of-order deployment | `scripts/deploy.ts`: head of `main` only; GitHub Actions' own CI run for exactly that commit (push to `main`, `ci.yml`, this repository) succeeded with `CI gate` and `Knowledge MCP host` green; ancestor of the active tag only; readback. | `test/unit/deploy.test.ts` |
| Abuse | 60 requests a minute and 4 in flight per principal (Durable Object), a 64 KiB body, a 15 s deadline, a 512 KiB response, the published result bounds. | rate-limit test, `policy.test.ts` |
| Prompt injection in documents | Results carry `untrusted: true`. Nothing is executed or sent to a model. | "answers are bounded and marked untrusted" |
| Leaks through logs | The audit record has a closed set of keys and a keyed pseudonym. It never holds query text, content, tokens, the GitHub id or an IP address. | `policy.test.ts` (audit) |

Residual risks are stated, not hidden:

- The KV and Durable Object bindings can write. No code path writes the control namespace, and a
  test scans the source for one.
- The GitHub sign-in round trip needs a real GitHub OAuth app. In workerd the tests replace it with
  a test-only route that is never built into `dist/worker.js` (`test/unit/build.test.ts`); the
  identity step itself (code exchange with PKCE, id check, token deletion on every path) is unit
  tested against a fake GitHub. The staged acceptance below covers the real round trip.
- `wrangler deployments status --json` and `versions view --json` shapes come from Wrangler 4.171.0
  and have not been checked against a live account. The GitHub workflow-run shape the deploy gate
  reads was checked against the live API (`test/fixtures/github-ci-ac5408f.json`).
- Workers Builds and GitHub CI start at the same push. The deploy gate waits up to 15 minutes for
  CI and then refuses; the owner re-runs the build if CI was slower.
- A corpus change can wait for a later deployment. If its build is superseded by a newer push that
  touches no watched path, Workers Builds starts no build for the head, and production keeps the
  older snapshot until the next watched change or a manual build. `comforge_knowledge_status`
  shows `behind` meanwhile. Nothing older than the active version is ever activated.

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

## Before production: release adoption (blocked on owner actions)

The two upstream fixes are versioned in this change: `@comforge/knowledge` 0.1.2 chunks IN lists,
and `@comforge/cli` 0.18.2 carries a version literal; `@comforge/mcp` 0.12.2 pins both. Until they
are published and pinned here, the shim in `build.ts` and the bounded inlining in `src/doSqlite.ts`
stay. Each is guarded by a test that fails when its input changes. In order:

1. Owner: merge this change, then approve the `comforge-release` environment for knowledge 0.1.2,
   cli 0.18.2 and mcp 0.12.2. Nothing here publishes.
2. Agent, in one records pull request: read back and record each release; pin `@comforge/mcp`
   0.12.2 and `@comforge/knowledge` 0.1.2 in `package.json` and `src/version.ts`; remove
   `CLI_SHIM` from `build.ts` and `inlineParameters` from `src/doSqlite.ts` (the 100-parameter
   tests stay); rerun the unit, workerd and evaluation suites; regenerate the report.
3. Owner: deploy, following the runbook below.

## Staged acceptance (owner, on staging, before production)

Each step records its raw output. No result here has been produced yet; none is claimed.

1. **Build provenance.** In the Workers Builds log of the staging build, the deploy decision
   names the commit; `wrangler versions view <id> --json` shows the same commit as the tag.
2. **Sign-in.** Connect each client the owner supports (for example Claude Code:
   `claude mcp add --transport http comforge-knowledge https://<staging>/mcp`; Codex, OpenCode or
   a hosted connector through its MCP settings). Sign in with an allowlisted GitHub account: the
   consent page names the client, and GitHub asks for no scope.
3. **Denied access.** Sign in with a GitHub account that is not allowlisted: no token is issued.
   An anonymous `curl -i -X POST https://<staging>/mcp` answers 401 with a `WWW-Authenticate`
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
7. **Revocation.** Add the staging snapshot's logical digest to `control/v1`. Record how long it
   takes until reads answer `revoked` (eventual; see "Revocation semantics"). Then remove it.
8. **Rollback.** Deploy a second commit, then `wrangler rollback` to the first one: the tag and
   `indexedHead` follow, and revocations still apply.
9. **Deploy gate.** For a commit whose CI failed, or one that changed only the website, the deploy
   command refuses or does nothing, and says why.

## Owner-only prerequisites

| Item | Why | Least privilege |
|---|---|---|
| Cloudflare account and Workers Paid plan | The cold import needs more than the Free plan's 10 ms of CPU | — |
| Two KV namespaces per environment (`OAUTH_KV`, `KNOWLEDGE_CONTROL`) | Grants and tokens; control state outside versions | Only the owner writes `KNOWLEDGE_CONTROL` |
| A GitHub OAuth app per environment | Identity only | No scopes requested |
| `ALLOWED_GITHUB_USER_IDS`, `ALLOWED_REDIRECT_URIS` | Who may sign in, and which clients | Numeric ids; exact https callbacks |
| Secrets `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUDIT_PEPPER` | Sign-in and audit pseudonyms | Per environment |
| Optional `GITHUB_READ_TOKEN` (Worker secret and Workers Builds variable) | Freshness lookups and the deploy gate's CI read, above the anonymous rate limit | Fine-grained, this repository only, read-only Contents metadata and Actions |
| The `mcp.comforge.dev` custom domain in the `comforge.dev` zone | Production origin | — |
| Workers Builds connection | The only deployment path | Holds the Cloudflare credential; GitHub Actions never does |
| Each deployment | Activation | Owner decision |

## Operator runbook (owner only)

Each step is an owner action. Nothing in this repository runs it, and no step has been run.

1. **Plan.** Workers Paid is likely required. The Free plan allows 10 ms of CPU per request, and the
   cold import takes about 200 ms of wall time locally. Check CPU time in Workers Logs on staging
   first.
2. **Namespaces.** Run `wrangler kv namespace create` four times: staging and production, OAuth and
   control. Replace the `REPLACE_WITH_…` ids in `wrangler.jsonc`.
3. **GitHub OAuth app**, one per environment. Homepage: the origin. Callback: `<origin>/callback`.
   No scopes are requested.
4. **Secrets**, per environment, with `wrangler secret put --env <env>`: `GITHUB_CLIENT_ID`,
   `GITHUB_CLIENT_SECRET`, `AUDIT_PEPPER` (32 or more random characters), and optionally
   `GITHUB_READ_TOKEN` (a fine-grained, read-only token for the freshness lookup's rate limit).
   Set the same token as a Workers Builds build variable so the deploy gate can read CI.
5. **Variables** in `wrangler.jsonc`: `ALLOWED_GITHUB_USER_IDS` (numeric ids;
   `gh api users/<login> --jq .id`) and `ALLOWED_REDIRECT_URIS` (add each approved client's exact
   https callback, for example a hosted connector's).
6. **Control state:**
   `wrangler kv key put control/v1 --path control.json --binding KNOWLEDGE_CONTROL --env <env>`.
   The file has the shape of `evaluation/control.dev.json`.
7. **Workers Builds.** Connect the repository to a new Worker named `comforge-knowledge-mcp`. Settings:
   - Root directory: `apps/knowledge-mcp`
   - Build command: `bun install --frozen-lockfile`
   - Deploy command: `bun run deploy:guarded`
   - Non-production branch deploy command: `bun run deploy:guarded -- --plan`
   - Build watch paths: `apps/knowledge-mcp/*`, `docs/*`, `comforge.knowledge.json`

   Set `KNOWLEDGE_FIRST_DEPLOYMENT=1` for the first build only, then remove it. The website's own
   watch paths should not include `apps/knowledge-mcp/*`.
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
13. **Rotate.** For the GitHub secret, set the new one and redeploy. For `AUDIT_PEPPER`, rotating
    changes pseudonyms; existing grants stay valid.
14. **Retention and alerts.** Audit records follow the Workers Logs retention of the account's plan.
    Alert on `knowledge-read-error` records and on `index-unavailable` outcomes in `mcp-tool`
    records.
15. **Clean up.** Each snapshot leaves one Durable Object (about 2 MB). They are kept so that a
    rollback reuses them.
