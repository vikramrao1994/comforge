# Knowledge CD 001: automatic deployment of the knowledge host from CI (issue #112)

The private knowledge host (`mcp.comforge.dev`) was deployed by hand: seven production versions,
all uploaded by the owner with Wrangler. This initiative replaces that with one automatic path.
CI activates the snapshot of each `main` commit whose gate passed. It keeps the manual command
only for recovery. Specification: issue #112. Base: `2cb2742`.

**Live.** After the owner's one-time setup, the merge of #113 (`d6d4a5a`) deployed itself
([live acceptance](#live-acceptance)). The merge of this report's own addition is the second,
report-only merge. Its result is in its CI run's deployment record, not in this text, which is
written before that merge. The agent deployed nothing, and created or changed no setting, secret
or credential: the owner did the setup.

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
| Extra runner time per merge | none | `knowledge-build` 15 s, in parallel with the other jobs; `knowledge-deploy` 19 s after the gate (`d6d4a5a`) |
| Time from merge to active | not recorded | 16 min 49 s for `d6d4a5a`: merged 20:26:50, gate done 20:43:11, active 20:43:39. Activation itself took 11 s |

## Live acceptance

The owner did the setup on 2026-12-08:

- an account-owned Cloudflare token with the granular **Workers › Editor** permission;
- the `knowledge-production` environment, with deployment branches `main` only, the token and
  the account id;
- `KNOWLEDGE_DEPLOY=enabled` (20:24 UTC).

Then #113 merged as `d6d4a5a`, a non-document change: code, workflow and tests, with docs.

| Check | Result | Evidence |
|---|---|---|
| CI run for the push to `main` | success; build, host tests, gate and activation all green | [CI run](../../evidence/knowledge-cd-001/ci-run-d6d4a5a.json) |
| Deployment record | `activated`, "advances 2cb2742b2d80 → d6d4a5ac6cd3" | [record](../../evidence/knowledge-cd-001/deployment-d6d4a5a.json) |
| Active version | `6eabcce7…` at 100%, tagged `d6d4a5a`. Its message carries the bundle checksum from the build job | record; an independent `wrangler deployments status` and `versions view`, read-only |
| Previous version kept for rollback | `a62cd046…` (`2cb2742`) | record |
| Snapshot | 121 documents, 897 sections, logical digest `3c693106…` | record |
| Probe | `/health` 200; anonymous `/mcp` 401 with the OAuth challenge; first attempt | record |
| Runtime secrets preserved | `AUDIT_PEPPER`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` on the new version | `versions view`, binding names only |
| Custom Domain with the Editor-only token | no zone permission was needed | the activation succeeded |

Still the owner's, and not claimed here:

- **A signed-in read.** `comforge_knowledge_status` names `indexedHead` `d6d4a5a`, and a search
  and a get answer. CI holds no OAuth session.
- **The second merge.** This report-only change, when it merges, should end its own CI run with
  an `activated` record whose tag is that merge commit.
- **Freshness.** `snapshot` freshness also needs `GITHUB_READ_TOKEN` as a Worker secret (#106);
  until then a read may say `unknown`.

## What remains

- The second merge's record and a signed-in read, both above.
- Optional: `GITHUB_READ_TOKEN` as a Worker secret (#106).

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
| Tested code | `64f8180` (#113's head; `comforge verify` and the pull request's CI) |
| Merge commit | `d6d4a5a` |
| Active Worker version and indexed revision before | `a62cd046…`, `2cb2742` |
| Active Worker version and indexed revision after the first automatic deployment | `6eabcce7…`, `d6d4a5a` |
| Evidence-only commit | this phase's change; its own merge is the second deployment |
