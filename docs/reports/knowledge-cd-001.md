# Knowledge CD 001: automatic deployment of the knowledge host from CI (issue #112)

The private knowledge host (`mcp.comforge.dev`) was deployed by hand: seven production versions,
all uploaded by the owner with Wrangler. This initiative replaces that with one automatic path.
CI activates the snapshot of each `main` commit whose gate passed. It keeps the manual command
only for recovery. Specification: issue #112. Base: `2cb2742`.

**Live acceptance is outstanding.** The deployment needs a one-time owner setup: a per-Worker
Cloudflare token, a `main`-only environment, and the switch `KNOWLEDGE_DEPLOY=enabled`. Nothing
was deployed, and no setting, secret or credential was created or changed. The proof that two
consecutive merges deploy themselves, and the measured activation times, come after that setup.
They are listed under [what remains](#what-remains).

## Observed before the change

| Fact | Evidence |
|---|---|
| Production is `a62cd046…`, tagged `2cb2742` (the head of `main` when read), uploaded 2026-12-08 18:41 UTC | [production audit](../../evidence/knowledge-cd-001/production-audit.json) (read-only, the owner's existing Wrangler login) |
| All seven versions were uploaded with Wrangler: four with snapshots, three adding secrets. Each carries its commit as the tag | same |
| Worker secrets: `AUDIT_PEPPER`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`. No `GITHUB_READ_TOKEN` | same (names only) |
| No knowledge-host build check exists on `main`: `2cb2742` has `Workers Builds: comforge` (the website) and no other Cloudflare check | the commit's check runs |
| The repository holds no deployment secret. Its environments are the release and npm environments only | `gh secret list`, `GET /repos/…/environments` |
| 30 completed CI runs on `main`: 683–1129 s, median 872 s, 14 over 900 s. The knowledge host job, when it ran: 27–113 s, median 32 s | [CI timings](../../evidence/knowledge-cd-001/ci-timings.json) |
| `/health` answers `ok`; an anonymous `POST /mcp` answers 401 with `resource_metadata` and `scope="engineering:read"` | `curl`, 2026-12-08 |

The missing `GITHUB_READ_TOKEN` Worker secret is the likeliest cause of the `unknown` freshness
seen in [knowledge-freshness-001](knowledge-freshness-001.md). Without the token, lookups share
GitHub's anonymous limit of 60 an hour per address with every other Worker on Cloudflare's
addresses. That cause stays with #106. Deployment does not fix it, and this change does not
depend on it.

## Decision

[Decision 0010](../decisions/0010-knowledge-host-continuous-delivery.md) supersedes 0009 for
activation only. In summary:

```text
push to main ─▶ CI ─┬─ knowledge-build (no credential) ── artifact + worker sha256 ─┐
                    └─ … every other job ─▶ CI gate ─▶ knowledge-deploy ◀────────────┘
                                                       environment knowledge-production (main only)
                                                       verify → gate → forward only → wrangler deploy --tag
                                                       → readback → probe → rollback on failure → record
```

A separate `workflow_run` workflow was the first design. The repository's security policy refused
it (`workflows/privileged-trigger`: BLOCK on the new file). The rule here is to fix the change, not
the policy, so the jobs moved into `ci.yml`. That is also the specification's first preference.

### Trust and credentials

| Credential or input | Where | Who can reach it |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` (deploy) | `knowledge-production` environment secret | the activation step of `knowledge-deploy`, in a run on `main` only |
| `CLOUDFLARE_ACCOUNT_ID` | environment variable | the same step; not a secret |
| `GITHUB_TOKEN` (`contents: read`, `actions: read`) | the deploy job | the gate's read of this run's jobs |
| Runtime secrets (`GITHUB_CLIENT_*`, `AUDIT_PEPPER`, `GITHUB_READ_TOKEN`) | the Worker only | never CI. Wrangler keeps them across deployments, and no deployment sets them |
| The artifact | this run's `knowledge-build` | verified against the checksum the build job output |
| Event values | environment variables | never part of a command line |

Pull requests, the merge queue and forks skip both jobs. A pull request that edits `ci.yml` to run
them still cannot obtain the token, because the environment admits only `main`. Actions are pinned
to commit SHAs, and checkouts persist no credentials. Both jobs install from the host's frozen
lockfile. There is no `pull_request_target`, and no other workflow's artifact is consumed.

### Exact head, ordering and recovery

`deploy.ts activate` refuses unless all of these hold:

- the commit is on `main`;
- this run is the newest CI run for the commit, and its gate succeeded;
- the artifact matches the build job's checksum and embeds the snapshot manifest of exactly this
  commit;
- the active version's tag is an ancestor.

Equal or newer active versions are a no-op. So is a commit superseded by a newer head whose gate
already passed. Every outcome is a deployment record: `activated`, `skipped`, `refused`, `failed`
or `rolled-back`. Recovery: [the runbook](../../apps/knowledge-mcp/README.md#recovery).

## Tests

All tests run against a fake Wrangler and a fake GitHub. None calls Cloudflare or deploys.

| Suite | Result at `1bd9904` |
|---|---|
| `apps/knowledge-mcp` unit (`bun run test`), with `deploy.test.ts` covering the gate, the CI verdict, the artifact, activation and arguments | 82 pass |
| `deploy.test.ts` scenarios | success; already active; an older rerun after a newer activation; superseded by a validated head; rapid consecutive merges (B deploys while C is pending, then C advances); CI failed, cancelled or missing; gate skipped; not on `main`; untagged or unreadable active version; bad credential; first deployment with and without the switch; plan; upload failure; activation failure; readback mismatch; concurrent activation; failed probe → rollback; unconfirmed rollback; no secret command on success; report-only and non-document commits pass (host job skipped) |
| `tests/ci`, `tests/release/workflowPolicy.test.ts`, `tests/release/candidate.test.ts` | 192 pass |
| The real bundle is recognized by the build manifest | `test/unit/build.test.ts` |
| `bun run typecheck` (host), `bun run lint`, `bun run validate`, `comforge security check` | pass; security warns `governance/modified` on `ci.yml` |

The first build-manifest check compared bytes, and that failed on a real bundle: esbuild re-quotes
the embedded manifest. The local build found it, and it was fixed before delivery. The build now
matches the manifest's identifying values, and a test runs the real bundle through the same check.

**Manual runs of the real command, offline** ([plan log](../../evidence/knowledge-cd-001/plan-branch-head.jsonl)):

- Without credentials, `activate` is `refused` with "missing deployment credential".
- With a wrong reported checksum, it is `refused` with "not the one the build job reported".
- With another revision, it is `refused` with "built for … not …".
- In plan mode for this branch's head, it is `refused` with "not on main". It read production
  as `a62cd046` at `2cb2742`, read-only.

**Builds.** Two builds of `1bd9904` were byte-identical: `worker.js` 3,645,062 bytes, 842,498
gzipped. The snapshot has 119 documents and 884 sections
([build manifest](../../evidence/knowledge-cd-001/build-manifest-1bd9904.json)).

## Timings and cost

| | Before | After |
|---|---|---|
| Activation path | manual, unbounded | CI: the merge's run, then one activation job |
| Wait for CI | Workers Builds (never connected) would have polled for at most 900 s; 14 of 30 runs took longer | none: the job starts after the gate in the same run |
| Extra runner time per merge | none | `knowledge-build` (the same work as the 27–113 s host job, in parallel) plus `knowledge-deploy`, not yet measured |
| Time from merge to active | not recorded | not yet measured; recorded at the first live deployment |

## What remains

Owner actions ([owner setup](../../apps/knowledge-mcp/README.md#owner-setup)):

1. Create a Cloudflare token with Editor on the one Worker, adding the zone's Workers Routes
   permission only if the Custom Domain needs it.
2. Create the `knowledge-production` environment, with deployment branches `main` only, the
   secret, and the account id.
3. Confirm the Worker has no Workers Builds project.
4. Set `KNOWLEDGE_DEPLOY=enabled`.
5. Optionally, set `GITHUB_READ_TOKEN` as a Worker secret (#106).

Then, as live acceptance:

- two consecutive merges, one report-only and one not, each `activated` with no manual step;
- each version tag and `indexedHead` equal to the merge commit;
- time from merge to active, and the duration of each job.

Signed-in reads remain owner acceptance: CI holds no OAuth session.

Residual limits:

- **Probe scope.** The probe proves the endpoint answers as a live host and refuses anonymous
  access. It does not exercise a signed-in read.
- **Edge propagation.** Cloudflare propagates a deployment to its locations over time.
- **A cancelled CI conclusion.** A third deployment queued during an activation cancels the
  waiting one, and that run ends `cancelled`.
- **Advisory policy check.** The trusted-base security check of #110 is advisory. Review and the
  workflow-policy tests protect the deployment jobs, not a mandatory policy check.

| Identity | Value |
|---|---|
| Base | `2cb2742` |
| Tested code | the delivered head of this branch (CI run of the pull request) |
| Merge commit | assigned when the owner merges |
| Active Worker version and indexed revision at audit | `a62cd046…`, `2cb2742` |
