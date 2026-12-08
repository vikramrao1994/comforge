# 0010 — The knowledge host is activated from CI, for every validated commit on main

Status: accepted.

Supersedes [0009](0009-remote-knowledge-on-workers.md) for one point only: how production is
activated. Everything else 0009 decided stands, unchanged, and is restated below so that this
record can be read on its own. The measurements behind it stay in the superseded record.

The owner's account setup, the production credential, enabling the deployment and every manual
deployment remain owner actions that this decision does not take.

## What 0009 decided, and still holds

- Comforge's own committed engineering knowledge is served to authorized agents through a
  private, read-only remote MCP endpoint, `https://mcp.comforge.dev/mcp`, from
  [`apps/knowledge-mcp`](../../apps/knowledge-mcp/README.md): a Cloudflare Worker separate from
  the website, with its own lockfile and configuration.
- **Snapshot.** The published `buildKnowledgeBundle` runs on committed blobs of one exact commit.
  The bundle is reopened with the published `openKnowledgeBundle`, passes fail-closed safety
  gates, and is exported with a manifest that binds repository, commit, policy bytes and digest,
  logical digest, sources and package pins. Builds are byte-reproducible.
- **Immutable, atomic activation.** The snapshot is compiled into the Worker version, so code and
  knowledge are activated together, and a rollback is a Worker rollback. The Worker has no
  publication path and no write binding for the index.
- **Serving.** One SQLite-backed Durable Object per snapshot, named by its SHA-256, imports it in
  one transaction, and the published opener re-verifies it before answering.
- **MCP and authorization.** One stateless `@comforge/mcp` server per request with toolset
  `knowledge`. OAuth through `@cloudflare/workers-oauth-provider`, with GitHub as the identity
  step only, scope `engineering:read`, an explicit GitHub user id allowlist, and a limiter per
  principal.
- **Revocation outlives rollback, eventually.** Revocations live in a KV key outside every
  version and take effect eventually, with no promised time.
- **Freshness.** `snapshot` when GitHub's `main` equals the indexed commit, `behind` when it
  moved, `unknown` when it cannot be read.

## What changes: activation

0009 made Cloudflare Workers Builds the only deployment path and kept every Cloudflare credential
out of GitHub Actions. That path was never connected. No merge to `main` from 2026-12-07 on
carries a knowledge-host build check. Every production version (seven, 2026-12-08) was uploaded
by hand with Wrangler. A connected build would also have raced CI: it starts at the push, waits
for CI at most 900 s, and 14 of the last 30 CI runs on `main` took longer (683–1129 s,
measured 2026-12-08).

**Decision.** CI activates the host. Two jobs in [`ci.yml`](../../.github/workflows/ci.yml) run
for a push to `main` of this repository, once the owner sets the repository variable
`KNOWLEDGE_DEPLOY` to `enabled`:

1. `knowledge-build` holds no credential. It runs in parallel with the other jobs from exactly
   the pushed commit, with the host's frozen lockfile and the published knowledge package. It
   writes the artifact (bundle, snapshot manifest, build manifest), and its output is the bundle's
   checksum.
2. `knowledge-deploy` runs after `CI gate` succeeded, in the `knowledge-production` environment,
   whose deployment branches are `main` only. Only its activation step receives
   `CLOUDFLARE_API_TOKEN`. That step runs
   [`scripts/deploy.ts activate`](../../apps/knowledge-mcp/scripts/deploy.ts), which:
   - verifies the artifact against the reported checksum;
   - re-reads this run's gate from GitHub's workflow-run API;
   - moves production only forward from the active version's commit;
   - activates with `wrangler deploy --tag <commit>`;
   - reads the active version back, probes the endpoint, and rolls a probe failure back to the
     version it replaced.

Every validated commit on `main` deploys, including commits that change no document, so the
served revision can equal `main`.

| Path | Trigger | Authority | Credential |
|---|---|---|---|
| CI `knowledge-deploy` | a push to `main` whose gate passed | the owner's `KNOWLEDGE_DEPLOY=enabled` and the environment's branch rule | `CLOUDFLARE_API_TOKEN` (environment secret), a token for this one Worker |
| Manual recovery, `bun run deploy:guarded` | the owner, from a clean checkout of `main` | the same gate: exact head, CI passed, forward only | the owner's own Wrangler login |
| Owner's Wrangler commands (rollback, secrets) | the owner | the owner | the owner's own login |
| Cloudflare Workers Builds | none: not connected, and it must stay so | — | — |

## Alternatives

| Option | Verdict |
|---|---|
| Workers Builds, as 0009 decided | Never connected. It would wait for CI from a parallel build and time out on 14 of 30 measured runs. Rejected. |
| A separate workflow on `workflow_run` after CI | It keeps CI's conclusion free of the deployment. This repository's security policy refuses every new `workflow_run` workflow (`workflows/privileged-trigger`), and the rule here is to fix the change, not the policy. Rejected. |
| **Jobs in `ci.yml` after the gate** | The specification's first preference. The policy accepts it. Its cost, the coupling to CI's conclusion, is handled below. **Chosen.** |

## Consequences

- **CI's conclusion does not depend on the deployment.** Both jobs continue on error and the
  gate does not wait for them. A failed deployment shows as its own failed check and in its
  deployment record. The CI run stays green, so the release workflow, which starts from that
  run's conclusion, still starts.
- **A CI run on `main` that is otherwise green can still end `cancelled`.** Activations are
  serialized in one concurrency group, and none is cancelled in progress. When a third
  deployment queues behind a running one, GitHub cancels the waiting one. Its run then ends
  `cancelled`, and the release workflow does not start for that commit. This needs three merges
  whose gates finish within one activation job. It costs nothing: the newest commit
  deploys, and the gate turns an older one into a no-op. A release for that commit is started by
  hand.
- **Ordering.** GitHub does not order queued jobs by commit, so the gate refuses to move
  production backwards: an active commit at or past this one is a no-op. If `main` moved and the
  newer head's gate passed, this commit is superseded and does nothing. If the newer head's gate
  has not passed, this commit deploys: it is the newest validated head.
- **Atomicity.** Cloudflare documents that a deployment takes time to reach every location, and
  that different locations can serve different versions meanwhile. So "active" means the
  deployment record, read back from Cloudflare. It does not mean that every edge already serves
  the new version.
- **Recovery.** A probe failure rolls back only to the version this run replaced, and only if
  that version carried a commit tag that is an ancestor. A rollback is still reported as a
  failed deployment. Nothing here downgrades production on request.
- **Secrets.** Routine deployments never set, read or rotate a runtime secret. Wrangler keeps a
  Worker's secrets across deployments, and the deployment uses no `--secrets-file`. The deploy
  token is separate from the runtime secrets.
- **Cost.** Two short Linux jobs per merge to `main`. One builds in parallel with the other
  jobs; the other runs after the gate and holds the run open until it finishes. The duration is
  not measured until the first live deployment ([the report](../reports/knowledge-cd-001.md)). The website's
  deployment and the release workflow are unchanged.
- **Authority.** Activation is not human-gated per merge. The authority is merging to `main`:
  the pull request was reviewed and every required check passed. The trusted-base security check
  of [#110] is advisory, so a change to this workflow is held by review and by
  `tests/release/workflowPolicy.test.ts`, not by a mandatory policy check.

[#110]: https://github.com/vikramrao1994/comforge/pull/110

Sources read 2026-12-08:
- developers.cloudflare.com: `workers/ci-cd/external-cicd/github-actions`, `workers/authorization`
  (per-Worker tokens), `workers/authorization/workers` (routes and Custom Domains),
  `workers/wrangler/commands/workers`,
  `workers/configuration/versions-and-deployments` (propagation, rollback limits),
  `workers/configuration/secrets`;
- docs.github.com: events that trigger workflows (`workflow_run`), deployments and environments
  (branch rules), workflow syntax (`concurrency`);
- the GitHub REST workflow-run and job answers for this repository and the production Worker's
  version list (live, read-only).
