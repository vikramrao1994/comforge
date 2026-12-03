---
name: contributor-release
description: Plan, prepare and publish a package release under owner authorization, with as few PRs as possible: one version PR per release round, one records PR after publication.
category: contributor
---

# contributor-release

Plan, prepare and publish a package release under owner authorization. Aim for **two PRs per
round**: one version PR that versions every package of the round, and one records PR after
publication. Each extra PR is an extra owner review and merge.

## When to use

- The task is to release one or more packages, prepare a version PR, or recover a partial publication.

## Prerequisites

- Merged changes with release intents covering every commit that touched a shipped package
  (`release:plan` refuses `uncovered-change` otherwise; cover late commits with `"covers": [sha]`).
- The owner available to approve the release runs' `comforge-release` environment.

## Examples

One round, one version PR (start on a branch at `origin/main`, never a detached HEAD):

```sh
git switch -C release-base origin/main
for p in <ids>; do bun tooling/release/releasePlan.ts plan --package $p; done
# version the packages with no in-round dependency together (one commit each, dependency order)
bun run release:version-pr --package @comforge/<a> --package @comforge/<b>
# a dependent pinning a sibling of this round: raise its pin on the same branch, cover it, then version it
#   edit packages/<dep>/package.json → "<sibling version>"; bun install; commit
#   add release-intents/<date>-<dep>-pin-<x>.json (bump patch, "covers": [<pin commit>]); commit
bun run release:version-pr --package @comforge/<dep>      # planned on top of the sibling's version commit
git branch -m comforge-release/group-<a>-<b>-<dep>          # one branch, one PR
# releases/campaigns/<round>.json: packages, hold, adopt and versionTogether: [[all members]]
bun run docs:generate && bun install                        # inventories carry versions; refresh the lockfile
bun run release:rehearse                                    # every member PASS, nothing published
git push -u origin comforge-release/group-… && gh pr create # then close any superseded single-package PR
```

After the owner merges and approves the runs, one records PR:

```sh
bun run release:npm-readback --package @comforge/<id>      # each published member
bun run release:record --package <id>                      # then copy records into releases/baseline/<id>/
```

## Decision rules

- **One version PR per round.** Members are versioned in dependency order inside it (core → github,
  ledger → knowledge, validation, artifacts → cli → mcp). A dependent may pin a sibling at the
  version this same PR gives it; the planner refuses `dependency-drifted` until that pin is raised.
- **One records PR after publication.** It holds the release records, the baselines and the "published"
  doc labels together; never one PR per package.
- Do not open a version PR while another open PR edits the same inventories or lockfile: fold it
  into the round instead, and close the superseded PR.
- A CLI command that needs a new library export bumps the CLI's peer in the same round.
- A candidate is built by CI; never build or publish one locally.
- A new package needs its GitHub setup before its first release: environment `npm-<id>` limited to
  tags `<id>/v*` (no reviewer), and rulesets protecting `releases/<id>` (deletion, force push) and
  `<id>/v*` tags (deletion, update). Its release branch is created by the release job.

## Security boundaries

- Only the owner merges, approves a release run's `comforge-release` environment and configures
  npm Trusted Publishing; an agent never approves, publishes or holds those credentials.
- Only one publisher is active (`COMFORGE_PUBLISHER`, and `COMFORGE_PREVIOUS_PUBLISHER_RETIRED` in `comforge-release`); the switch-over is owner-only and follows `docs/contributing/release-transition.md` in order.
- Release intents are immutable once pushed: fix an unpushed one by rebuilding local history.

## Validation

```sh
bun test --isolate tests/release && bun run release:plan
bun run release:rehearse        # before pushing a version PR: every member PASS
```

## Failure and recovery

- `version-pr-exists`: an older version branch is on origin; fold it into the round and close it.
- `dependency-drifted`: raise the dependent's pin to the sibling's new version in the same PR.
- Pre-push `validate` fails `reference … is stale` after a version commit: `bun run docs:generate`, commit.
- A detached HEAD makes `version-pr` fail to switch back: start from a local branch.
- Partial campaign: read back and record what published; retry the rest from its own candidate.
- `candidate-mismatch`: the rebuild differs; investigate reproducibility, never override.

## References

- [docs/contributing/release-governance.md](../../docs/contributing/release-governance.md)
- [docs/recipes/10-governed-npm-release.md](../../docs/recipes/10-governed-npm-release.md)
