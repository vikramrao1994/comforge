# CI and impact routing

One workflow, [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), checks every pull
request and every push to `main`. It always starts. Job `impact` classifies the change, and each
other job then does only the work the change can affect. Job `gate` checks afterwards that every
job did what the classification said.

The workflow holds no credential, deploys nothing and publishes nothing. The release workflow
([release governance](release-governance.md)) is separate and unchanged.

## Try it locally

```sh
bun tooling/ci/impact.ts --event pull_request --base origin/main --head HEAD   # refused: needs full SHAs
bun tooling/ci/impact.ts --event pull_request --base "$(git rev-parse origin/main)" --head "$(git rev-parse HEAD)"
bun tooling/ci/impact.ts --event pull_request --base "$(git rev-parse origin/main)" --head "$(git rev-parse HEAD)" --json
bun test --isolate tests/ci tests/release/workflowPolicy.test.ts
```

The first command shows the fail-safe: a base that is not a full commit id is not narrowed, so
everything runs. The decision (`comforge-ci-impact/v1`) is deterministic. CI uploads it as the
`ci-impact` artifact and prints it as the job summary of `Impact routing`.

## What a change runs

Job `checks` runs governance on every change: `bun run lint`, `typecheck`, `validate`, the
repository security suites (`tests/repository`: agent hooks, disclosure, ruleset, validators), the
routing and workflow policy tests, and the release plan. Its package security and public-API
suites (`packages/{cli,mcp,core}` authorization, host policy and adversarial tests, the CLI
contracts and the core surface) run when `core`, `cli` or `mcp` is affected. Every package feeds
`cli`, so that is any package change; the test matrix runs them again with everything else.

The rest depends on the categories of the changed paths. On a pull request:

| Changed | Category | Tests (Linux and macOS, Node 22/24/26) | Second-user host policy | Release rehearsal | Website |
|---|---|---|---|---|---|
| `apps/website/**`, `wrangler.jsonc` | website | none | no | no | yes |
| `packages/<id>/**`, `tests/<id>/**` | package | that package, every package that depends on it, and `tests/` | if `cli` is affected | yes | if a manifest or changelog changed |
| `docs/**`, `README.md`, `llms.txt`, `LICENSE` | docs | `tests/` | no | no | if under `docs/` |
| `knowledge/**`, `context/**`, `skills/**`, `.claude/skills/**`, `AGENTS.md`, `CLAUDE.md` | knowledge | `tests/` | no | no | no |
| `benchmarks/**`, `evidence/**` | benchmarks | `tests/` | no | no | if under `evidence/benchmarks/` |
| `release-intents/**` | release-intent | `tests/` | no | yes | no |
| `releases/**` | release | full | yes | yes | yes |
| root manifests and lockfile, root `comforge.*.json`, `.github/**`, `harness/**`, `tooling/**`, `examples/**`, `tests/**` outside a package suite, agent configuration, `apps/website/lib/sources.ts` | shared | full | yes | yes | yes |
| anything else, or a path with unusual characters | unknown | full | yes | yes | yes |

A change with several categories runs the union. When the affected packages are all of them, the
test plan is `full`.

A push to `main` runs every suite on every platform, whatever the pull request narrowed to: `main`
is the release boundary, and the release workflow builds from CI's result for exactly that commit.
The website job still runs only for its sources there.

"Depends on" is the registry's `dependsOn` joined with every `@comforge/*` entry of each package
manifest, optional peers included. `tests/ci/impact.test.ts` checks that this graph covers every
import in package source.

### When everything runs regardless

- A push to `main` (every suite; the website only for its sources).
- A schedule (weekly), a manual run, a merge queue entry, or any event that is not a pull request
  or a push.
- A push that creates a branch, a force push, or a base or head commit that is missing from the
  checkout.
- A pull request with no merge base.
- An empty diff, or a classifier error. On an error the `impact` job also fails, so the gate fails.

### Why each narrowing is safe

| Narrowing | Proof | Enforced by |
|---|---|---|
| A website change skips package and repository suites | Nothing under `packages/`, `tests/`, `tooling/`, `benchmarks/` or `examples/` reads `apps/website`, except the files the test names; each of those runs in `checks` or is a shared path | `tests/ci/impact.test.ts` ("website only skips the library") |
| A package change skips the website | The site reads only the paths in `apps/website/lib/sources.ts`, and its own `@comforge/*` dependency is an exact published version from its own lockfile | `tests/ci/impact.test.ts` ("the website's sources") |
| A docs change skips package suites | No package test reaches above its package, except into `examples/`, which is a shared path | `tests/ci/impact.test.ts` ("docs only skips package suites") |
| A package change skips unrelated package suites | The dependency graph, as above | `tests/ci/impact.test.ts` ("dependency graph") |

If one of these stops being true, the test fails and names the file. Fix the dependency or move
the path to a broader category; do not extend the allowance without a reason.

## Required checks never stay pending

The `protect-main` ruleset requires nine job checks by name: `checks`, the second-user job, the
rehearsal and the six test cells. Today these jobs always run. When the decision routes one off,
its steps are skipped, the first step says why, and the job reports success under the same name.
No existing required check is renamed or removed.

That costs a runner start for each of the eight routed-off jobs, up to six of them on macOS
([retiring no-op runners](#retiring-no-op-runners) removes it).

The website job is not a required check. It is skipped as a job.

Each routed job reports what it did in an `executed` output: the test plan's mode, `full` or
`none`, and for `checks`, `full` or `governance`. `tooling/ci/gate.ts` fails when

- a job is missing, failed, was cancelled or was skipped where the decision runs it;
- a job succeeded but did less, or more, than decided, including `checks` skipping its package
  suites where a package is affected;
- a job exists that the gate does not expect;
- the decision is missing or unreadable.

A routed-off job may report the no-op or be skipped as a job; the gate accepts either, and only
for a job the decision routed off.

### Stage 1: the gate is a required check

`.github/rulesets/protect-main.json` declares `CI gate` as a tenth required check, beside the
nine it already had; the owner authorized that change. The declared file is not the live
setting (`bun tooling/verifyRuleset.ts` today: `required check missing: CI gate`). After this
workflow is on `main`:

1. Merge the pull request that adds the gate. Applying the ruleset earlier would leave every
   pull request without the new workflow waiting for a check it cannot report.
2. Apply `.github/rulesets/protect-main.json` to the `protect-main` ruleset.
3. Run `bun tooling/verifyRuleset.ts`. It passes when the live ruleset has every declared check.

The release workflow already requires the gate: its proof of green CI for a commit lists the
same ten checks (`tooling/release/candidate.ts`).

Until step 2, a job that did less than decided fails the gate visibly but does not block a
merge. `tests/repository/ruleset.test.ts` lists the two jobs that are deliberately not required.

### Retiring no-op runners

Stage 2 stops routed-off jobs from starting a runner. It is two owner settings, applied together
after stage 1 has been observed on real pull requests:

1. Apply `.github/rulesets/protect-main.stage-2.json`. It requires `checks` and `CI gate` only,
   and is otherwise identical to stage 1 (`tests/repository/ruleset.test.ts` proves both).
2. Confirm with `bun tooling/verifyRuleset.ts --file .github/rulesets/protect-main.stage-2.json --exact`.
   `--exact` fails while the live ruleset still requires a per-job check.
3. Set the repository variable `CI_SKIP_ROUTED_JOBS` to `true`. Routed-off test cells, the
   second-user job and the rehearsal are then skipped as jobs, and the gate accepts the skip
   only where the decision routed the job off.

The order is safe either way:

- Variable before ruleset: a website-only pull request waits for the eight per-job checks, which
  a skipped job does not report under those names. Merges block; nothing gets through.
- Ruleset before variable: everything works as in stage 1.

To go back, unset the variable, then reapply stage 1.

The release proof keeps naming all ten checks after stage 2. A release commit is a push to `main`,
where every job runs (`tests/release/candidate.test.ts`).

## Untrusted input

Changed paths, branch names and commit ids come from a pull request, so they are data.

- Event values reach the classifier as environment variables. No workflow command contains an
  expression (`tests/release/workflowPolicy.test.ts`).
- Paths are read with `git diff -z` and compared with a table. A path with characters outside
  an ordinary set is `unknown`, which is broad.
- Other jobs receive a plan of package ids from the registry, never a path.
  `tooling/ci/runTests.ts` rejects a plan with anything else and then runs every test.
- The workflow uses `pull_request`, not `pull_request_target`: a fork's code runs with a
  read-only token and no secret.

## Cancellation

A newer push to a pull request cancels that pull request's older run. A run on `main` has its own
concurrency group and is never cancelled or replaced, because the release workflow starts from
the result of CI for exactly that commit.

## Website deployment

Nothing in this repository deploys the website. Cloudflare's Git integration is the one
deployment route: it builds `main` for production and other branches as previews, using
[`wrangler.jsonc`](../../wrangler.jsonc) ([website](website.md#preview-and-hosting)). The CI
website job builds and tests the site and runs a Wrangler dry run. It uploads nothing to a host.

The decision carries `deployment.eligible` with a reason. It is information: `true` only for a
push to `main` that changed a website source (or could not be narrowed). It grants nothing.

Nothing on the website path can publish a package. `main` carries two workflows, CI and release.
Each npm workflow lives on its package's release branch and runs only for a tag of that package,
which only the release job creates, and only for packages with release intents. The site's build
names no publication and no npm credential (`tests/ci/deployment.test.ts`).

### Measured duplicate builds

Cloudflare posts a `Workers Builds: comforge` check run for each build. On the last eight commits
of `main` up to `2ecfabe`, it built three; the five before had no Cloudflare build.

| Commit | Change | Website sources | Cloudflare builds (branch, then main) |
|---|---|---|---|
| #88 (`2ecfabe`) | website origin | yes | main |
| #87 (`44c48ee`) | packages and release intents | no | branch preview and main |
| #85 (`6b3bb0e`) | the website | yes | branch preview and main |

#87 changed no website source. Both of its Cloudflare builds rebuilt an unchanged site. The CI
website job also builds and tests the site; Cloudflare's builds are the deployment route. The two
builds are kept separate on purpose: CI validates a pull request with browsers and accessibility,
holds no credential, and does not deploy. Cloudflare holds the deployment credential and does not
run the tests.

Build durations are not measurable from GitHub: Cloudflare posts each check run already
complete, with equal start and end times.

Reusing CI's build output for deployment would remove one build per website change. It would
also need a Cloudflare credential in Actions and a second deployment route, which this change
does not add.

### Operator action: Cloudflare build watch paths

Cloudflare builds every push unless its project setting says otherwise, so a package-only change
still triggers a site build there. The repository cannot change that setting. To stop it, set the
project's **Build watch paths** (Workers & Pages → the project → Settings → Build) to include
exactly the entries of `apps/website/lib/sources.ts`:

```text
apps/website/**
docs/**
evidence/benchmarks/**
releases/records/**
releases/baseline/**
packages/*/package.json
packages/*/CHANGELOG.md
tooling/benchmarks/guided.ts
.github/workflows/ci.yml
wrangler.jsonc
.node-version
```

`tests/ci/impact.test.ts` keeps this list equal to the source list. The setting's name and place
were not checked against Cloudflare's documentation.

To confirm it after applying, merge a package-only pull request. No `Workers Builds` check run
should appear on its head or on its merge commit:

```sh
gh api "repos/OWNER/REPO/commits/SHA/check-runs" --jq '.check_runs[] | select(.app.slug | test("cloudflare"; "i")) | .name'
```

The command prints nothing when Cloudflare skipped the build.

Rollback is Cloudflare's: redeploy an earlier version from the project's deployments list, or
revert the commit on `main`.

## Changing the routing

1. Add or move a row in `categorize` (`tooling/ci/impact.ts`) and in the table above.
2. Add a case to `tests/ci/impact.test.ts`. "Every top-level entry of the repository has a
   category" fails for a new top-level path until it has a row.
3. A new CI job goes into `EXPECTED_JOBS` (`tooling/ci/gate.ts`) and the gate's `needs`.
4. Prefer the broader category when unsure. A skipped test that should have run costs more than
   a test that ran without need.
