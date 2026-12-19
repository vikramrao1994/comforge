# Lifecycle base 001: verify an initiative whose branch took in its base branch (issue #188)

`comforge verify` refused every branch that had merged its base branch: the base's own commits,
each with another initiative's ticket, fell inside the range whose commits must carry this
initiative's ticket. With `@comforge/cli` 0.26.1 the check counts only the initiative's own
commits, judged against the base branch's tip as the remote has it at verification time. The
specification is issue #188 (digest `060434d9…`).

| State | candidate versions: `@comforge/cli` 0.26.1, `@comforge/mcp` 0.21.2 (its exact cli pin) — unreleased; every other package held |
|---|---|
| candidate | yes: this branch, with a release intent per package, the version commits and campaign `comforge-lifecycle-base-001` (rehearsal: every member PASS, nothing published) |
| merged | no: the owner's decision |
| published | no: `release.yml` publishes only a CI-proved `main` commit, after the owner approves the `comforge-release` environment |
| also here | the release records of #184's round (dispatch 0.6.0, validation 0.7.1, cli 0.26.0, mcp 0.21.1), their planning baselines, and the harness, documentation labels, recipe fixtures and demos moved to them: the planner needs those records on `main` before 0.26.1 can be versioned |

## Cause

`commitsWithoutTrailer` (`packages/cli/src/commands/lifecycle.ts`) ran
`git log --no-merges <adoptedHead ?? base.sha>..HEAD`. `base.sha` is fixed when the initiative
starts. A merge of the base branch is skipped, but the commits it brings in are in that range.
Nothing could move the base: `revise` reports `baseDivergence` only, a phase gets its own branch
and pull request, and `adopt` refuses a branch an initiative governs. Found on pull request #185,
whose specification asks it to take in `main`; `verify` there answered
`policy-denied` ("commits without" its ticket trailer), listing #184's commits.

## What changed

| Where | Change | Test |
|---|---|---|
| `verify` | the trailer check leaves out commits reachable from the trusted base branch's tip; merge commits stay skipped; the initiative's own commits are judged as before | `lifecycle.test.ts`: a branch that merged a base commit with another ticket verifies; its own untrailered commit is still refused after the merge |
| the base tip | fetched by `fetchBase` into the primary checkout from the owner's remote (as every trusted read is), copied into the checkout under the lifecycle's own ref `refs/comforge/trusted-base`, and checked to be the same commit | a moved `refs/remotes/origin/main` or `refs/comforge/trusted-base` in the checkout exempts nothing |
| no base | when the base cannot be read, nothing is exempted and the validation record says why | an unreachable remote: PASS with `baseTip: null` and the reason; a merged base commit is then counted, as before |
| the record | the validation record gains `trailerRange: { from, baseTip, reason? }` (additive) | the same tests read it |
| the brief | `context --initiative` counts the commits after `from` that are not on the last verification's base tip, and reports `checkout.trailerRange`; it reads no network | the merge test reads it: the initiative's commit and its merge, not the base's |

Mutation check: removing the exclusion fails the merge test; trusting the local tracking ref
instead of the fetched tip fails the moved-ref and no-remote tests.

## Decisions and deviations from the specification

- **Where the tip is fetched.** The specification asked for a fetch into "a ref the lifecycle
  owns". The tip is fetched the way `start` and every trusted configuration read already fetch
  it (`fetchBase`, which updates the primary checkout's `refs/remotes/<remote>/<base>`), and is
  then copied into the initiative's checkout under `refs/comforge/trusted-base`. Using the existing
  trusted read means the exemption is exactly as trusted as the configuration the lifecycle already
  applies; a second fetch path would have been a second thing to trust.
- **The brief** uses the last verification's tip instead of fetching, because it reads no network;
  it reports the range it used, and `verify` decides.
- **The records round is in this pull request**, by the owner's decision: 0.26.1 can only be
  versioned once `main` records 0.26.0 as released, and the records were otherwise in #185, which
  needs 0.26.1 to be verified.
- **Two changes this pull request needed to pass, outside the specification.** The website pins
  the newest recorded validation release, so with this round's records it moves to 0.7.1, and its
  validation demo's recorded graphs are re-recorded (only their producer version changes). And
  `packages/dispatch/test/mcpProxy.test.ts` waited fixed times for the proxy and its fake server;
  in a loaded full run (twice under `comforge verify`, about one run in ten when repeated) the
  input closed before the admitted call was forwarded. It now waits for each answer it depends
  on: 15 sequential runs and 24 runs eight at a time pass. Test code only.

## How it was tested

Credential-free and model-free, with real Git repositories and a local bare remote: the three new
lifecycle tests above, and the whole `@comforge/cli` suite with the CLI contracts (1,018 pass). The
release rehearsal passes for every member, nothing published. `bun run validate && bun run test`.

## Limits

- A commit is exempt only by being reachable from the base tip, not by its content: a change
  cherry-picked into the base is still counted on the branch until the branch merges the base.
- The exemption is as trusted as the primary checkout's remote configuration, which the lifecycle
  already trusts for its policy. It does not defend against a person who can rewrite the remote's
  base branch.

## Next

After the owner merges this pull request and approves the release run, pull request #185 moves its
harness to cli 0.26.1, takes in `main` again, and is verified and delivered through the lifecycle.
