# CI and impact routing

One workflow, [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), checks every pull
request and every push to `main`. It always starts. Job `impact` classifies the change, and each
other job then does only the work the change can affect. Job `gate` checks afterwards that every
job did what the classification said.

The workflow publishes nothing. It deploys one thing, the knowledge host. That happens on a push
to `main`, after the gate, with the workflow's only credential
([knowledge host deployment](#knowledge-host-deployment)). The release workflow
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
| `apps/knowledge-mcp/**` | knowledge-host | none | no | no | no |
| `apps/desktop/**` | desktop | none | no | no | no |
| `releases/desktop/**` | release | full | yes | yes | yes |
| `packages/<id>/**`, `tests/<id>/**` | package | that package, every package that depends on it, and `tests/` | if `cli` is affected | yes | if a manifest or changelog changed |
| `docs/**`, `README.md`, `llms.txt`, `LICENSE` | docs | `tests/` | no | no | if under `docs/` |
| `examples/typescript/**` | examples | `tests/`, and the TypeScript examples job | no | no | no |
| `knowledge/**`, `context/**`, `skills/**`, `.claude/skills/**`, `AGENTS.md`, `CLAUDE.md` | knowledge | `tests/` | no | no | no |
| `benchmarks/**`, `evidence/**` | benchmarks | `tests/` | no | no | if under `evidence/benchmarks/` |
| `release-intents/**` | release-intent | `tests/` | no | yes | no |
| `releases/**` | release | full | yes | yes | yes |
| root manifests and lockfile, root `comforge.*.json`, `.github/**`, `harness/**`, `tooling/**`, `examples/**` outside `examples/typescript/`, `tests/**` outside a package suite, agent configuration, `apps/website/lib/sources.ts` | shared | full | yes | yes | yes |
| anything else, or a path with unusual characters | unknown | full | yes | yes | yes |

The desktop application job (`desktop`) runs for a `desktop` change, for a change to one of the
website files the application imports (its stylesheet, its logo, the agent's face and identity, the
drawing of a handoff, its button theme and the design checker: `DESKTOP_WEBSITE_INPUTS` in `tooling/ci/impact.ts`) and for a broad change. It installs `apps/desktop`'s own lockfile, which
pins the published packages the application bundles, so a package change in the workspace cannot
change its result. It has two modes, and reports which one it ran:

| Mode | When | Runs | Runners |
|---|---|---|---|
| `full` | anything under `apps/desktop` outside the window (Rust, Tauri configuration and capabilities, the engine bridge, the release scripts, the manifest, either lockfile, the release intent), a mix, a broad change, and every push to `main` | types, the engine bridge and window tests, the window in WebKit and Chromium, rustfmt and clippy, the native tests, the installers, the packaged smoke test (on macOS it also fails on a bundle that is not sealed) | macOS and Linux |
| `window` | only the window: `apps/desktop/ui/**`, `e2e/**`, `index.html`, `preview.html`, the Vite and Playwright configuration, or one of the two website files it imports | types, the window tests, the window in WebKit and Chromium, the production bundle | Linux |

It signs and publishes nothing: that is `desktop-release.yml`, which starts from a release intent
merged to `main` ([release](../guides/dispatcher-desktop.md#release)). A change to the intent
(`apps/desktop/release.json`) is a `full` change, so a release is never built from a commit whose
native checks were skipped.

The knowledge host job (`knowledge-host`) runs for a `knowledge-host` change, for any change under
`docs/` (the host's corpus) and for a broad change. It installs `apps/knowledge-mcp`'s own lockfile,
builds the snapshot of the commit, bundles the Worker, runs a Wrangler dry run and the red-team
suite in workerd on the runner, with local bindings only. It holds no credential and uploads
nothing.

The TypeScript examples job (`examples`) installs each example from the npm registry at the
exact published versions it pins and runs it on Node and Bun (`bun run examples`). It runs for an
`examples` change or a broad one, never for a package change: an example cannot see the
workspace. The offline checks of the examples and of the snippets the docs show from them
(`validate examples snippets`) run in `checks` on every change.

The MCP Apps Views job (`mcp-view`) renders the two Views that `@comforge/mcp` serves, the review
dashboard and the knowledge explorer, in Chromium, through the official MCP Apps host bridge, against
hostile, broken and empty fixtures, and runs axe in light and dark at desktop and narrow widths
(`bun run test:mcp-view`). It runs when
`@comforge/mcp` is affected (any package change) and for a broad change. It is offline, holds no
credential, and uploads its screenshots and results as a workflow artifact.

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
| An example change skips package suites, and a package change skips the examples job | No file under `packages/` or `tests/<id>/` reads `examples/typescript/`, and every example pins a published version, never a workspace path | `tests/ci/impact.test.ts` ("examples are isolated") |
| A package change skips unrelated package suites | The dependency graph, as above | `tests/ci/impact.test.ts` ("dependency graph") |
| A change to the desktop window skips the native lints, native tests, installers, packaged smoke test and the macOS runner | Nothing in `apps/desktop/src-tauri`, `engine` or `scripts` reads a window file by path; the packaged window is the bundle the window mode builds (`frontendDist`, `ui:build`); every push to `main` runs the full mode before anything is released | `tests/ci/impact.test.ts` ("the desktop window is isolated") |
| A knowledge host change skips package and repository suites, and a package change skips the host | Nothing outside `apps/knowledge-mcp` reads it except the routing files; the host imports no workspace source and pins exact published versions from its own lockfile | `tests/ci/impact.test.ts` ("knowledge host only skips the library", "the knowledge host reads no workspace source") |

If one of these stops being true, the test fails and names the file. Fix the dependency or move
the path to a broader category; do not extend the allowance without a reason.

## Required checks

The `protect-main` ruleset ([`.github/rulesets/protect-main.json`](../../.github/rulesets/protect-main.json))
requires two checks: `Lint, types, repository validators, security` and `CI gate`. Neither is
ever routed off, so neither can be left pending.

Every other job is held to the impact decision by the gate. The repository variable
`CI_SKIP_ROUTED_JOBS` is `true`, so a routed-off test cell, second-user job or rehearsal is
skipped as a job and starts no runner. The website, knowledge host, examples and MCP review
dashboard jobs are skipped as jobs too.

Each job that runs reports what it did in an `executed` output: the test plan's mode, `full` or
`none`, and for `checks`, `full` or `governance`. `tooling/ci/gate.ts` fails when

- a job is missing, failed, was cancelled or was skipped where the decision runs it;
- a job succeeded but did less, or more, than decided, including `checks` skipping its package
  suites where a package is affected;
- a job exists that the gate does not expect;
- the decision is missing or unreadable.

A routed-off job may report the no-op or be skipped as a job; the gate accepts either, and only
for a job the decision routed off. The desktop job reports its mode the same way: a native change
whose job ran only the window's checks fails the gate, and so does a window change whose job ran
everything.

`bun tooling/verifyRuleset.ts --exact` checks that the live ruleset requires exactly these two
checks, with every other protection of the file. The release workflow's proof of green CI for a
commit still names all ten checks, the eight per-job ones included: a release commit is a push to
`main`, where every job runs (`tooling/release/candidate.ts`, `tests/release/candidate.test.ts`).

### How the two checks became the required set

The owner applied this in two stages on 2026-12-07.

1. With every job still reporting under its name, `CI gate` joined the nine per-job checks.
   That set is kept as [`protect-main.stage-1.json`](../../.github/rulesets/protect-main.stage-1.json).
2. The eight per-job checks were retired from the ruleset, and `CI_SKIP_ROUTED_JOBS` was set.

Both orders of step 2 are safe. With the variable set but the per-job checks still required, a
website-only pull request waits for checks a skipped job does not report: merges block, and
nothing gets through. With the ruleset changed but the variable unset, routed-off jobs report
the no-op under their names as before.

### Rolling back

To make every job report under its own name again, with all ten checks required:

```sh
gh variable delete CI_SKIP_ROUTED_JOBS --repo OWNER/REPO
id=$(gh api repos/OWNER/REPO/rulesets --jq '.[] | select(.name == "protect-main") | .id')
gh api -X PUT "repos/OWNER/REPO/rulesets/$id" --input .github/rulesets/protect-main.stage-1.json
bun tooling/verifyRuleset.ts --file .github/rulesets/protect-main.stage-1.json --exact
```

Delete the variable first: the reverse order briefly blocks merges. Both steps are owner actions.

## The base branch's decision

A pull request can change the classifier that classifies it. So in CI a pull request is classified
twice: first by the classifier of its base commit, run from a checkout of exactly that commit,
then by its own. Where the base branch's classifier calls the change broad, or leaves no readable
decision about the same two commits, the pull request's decision is broad too
(`readTrustedBase` in `tooling/ci/impact.ts`, `--trusted-base`).

- A change to the routing is a `shared` path for the base branch's classifier, so it runs
  everything, whatever the changed classifier would say about itself.
- A new top-level path is `unknown` there until the change that gives it a category is merged.
- The base branch can only broaden. It never narrows what the pull request's own classifier calls
  broad, and only `broad` is read from its decision, so the two may differ in every other field.
- Pushes, the schedule and manual runs are not held to a base branch: they run everything anyway.

What this does not do: the workflow file itself comes from the pull request, as on every
`pull_request` run, so a change to `.github/workflows/ci.yml` could remove the step. That file is
a protected path (`governance/modified` in the security check) and every change to it is reviewed;
the required checks and the gate's names are the owner's ruleset, which no pull request can change.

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

One exception: the knowledge host's activation job queues in the group `knowledge-production`.
A job in progress there is never cancelled. When a third one queues behind a running one, GitHub
cancels the one still waiting, and that run on `main` then ends `cancelled`. The newest commit
still deploys. A release for the cancelled run's commit is started by hand
([decision 0010](../decisions/0010-knowledge-host-continuous-delivery.md#consequences)).

## Knowledge host deployment

CI activates the private knowledge host (`apps/knowledge-mcp`, `https://mcp.comforge.dev`) for
every push to `main` of this repository whose gate passed, once the owner has enabled it
([owner setup](../../apps/knowledge-mcp/README.md#owner-setup)). Two jobs do it; the gate
evaluates neither, and both continue on error, so a deployment never changes the run's
conclusion.

| Job | When | Holds | Does |
|---|---|---|---|
| `knowledge-build` | a push to `main`, in parallel with the other jobs | nothing | builds the snapshot and Worker of exactly `github.sha` with the host's frozen lockfile; uploads the artifact; outputs the bundle's checksum |
| `knowledge-deploy` | after `CI gate` succeeded, in environment `knowledge-production` (deployment branches: `main` only) | `CLOUDFLARE_API_TOKEN`, in its activation step only | verifies the artifact against the checksum, re-reads the gate, moves production forward only, activates, reads back, probes, rolls back a failed probe, writes the deployment record |

A pull request or merge-queue run skips both jobs. Even a pull request that edits this file cannot
reach the token: the environment admits only `main`.

Every validated commit deploys, including one that changes no document, so the served revision
can equal `main`. The decision's `knowledgeHostDeployment` says so for each push to `main`. It is
information and grants nothing. Recovery, the deployment record and the expected lag:
[post-merge refresh](../../apps/knowledge-mcp/README.md#post-merge-refresh). Why there is no
separate workflow and no Workers Builds:
[decision 0010](../decisions/0010-knowledge-host-continuous-delivery.md).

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
builds are kept separate on purpose: CI's website job validates a pull request with browsers and accessibility,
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
releases/desktop/**
packages/*/package.json
packages/*/CHANGELOG.md
tooling/benchmarks/guided.ts
tooling/brand/brand.ts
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

## The Bun version

The jobs that run the repository's suites (`checks`, `test`, `worker-user`), the release rehearsal
and the release candidate build use Bun 1.4.5, and never a version below 1.4.3. Before 1.4.3,
`spawnSync` could miss that its child had exited: with `--isolate`, objects of an earlier test file
were released on the loop the call waits on, and the call then waited until its timeout, or for
ever ([oven-sh/bun#44581](https://github.com/oven-sh/bun/pull/44581)). In CI that was a test which
starts `git` and stops until its limit, on one Linux job, at another test each time.

The desktop jobs stay at the version `apps/desktop/package.json` pins as `comforge.runtime`: the
build copies the Bun it runs under into the application and refuses any other. Raise it there, in
`ci.yml` and in `desktop-release.yml` together, with a Studio release.
`tests/release/workflowPolicy.test.ts` holds both rules.

## Changing the routing

1. Add or move a row in `categorize` (`tooling/ci/impact.ts`) and in the table above. The pull
   request that does it runs everything: the base branch does not know the new routing yet
   ([the base branch's decision](#the-base-branchs-decision)).
2. Add a case to `tests/ci/impact.test.ts`. "Every top-level entry of the repository has a
   category" fails for a new top-level path until it has a row.
3. A new CI job goes into `EXPECTED_JOBS` (`tooling/ci/gate.ts`) and the gate's `needs`.
4. Prefer the broader category when unsure. A skipped test that should have run costs more than
   a test that ran without need.

## What a run costs

Measured on 40 completed runs of this workflow, 16 to 19 December 2026
([report](../reports/website-desktop-001.md#ci-what-was-measured-and-what-changed)). Runner minutes
are each job's duration rounded up to a whole minute, as billed.

| Runs | Wall clock | Linux minutes | macOS minutes |
|---|---|---|---|
| 23 successful pull request runs, median | 23 min | 40 | 61 (32 to 72) |
| 12 pushes to `main` (every job), median | 23 min | 42.5 | 59.5 (55 to 67) |
| A pull request whose tests were `selected` (run 50466345604) | 13 min | 31 | 32 |
| The desktop job alone, `full`, per target (7 jobs) | 6.5 to 10.3 min | 8 to 9 | 6.5 to 10.3 |

One test cell takes a median of 19.3 minutes on macOS and 7.0 on Linux (69 cells each).

Three macOS test cells are the critical path and the largest cost of almost every run: each runs
the whole suite once per Node version. They are part of the release proof for a commit on `main`
(`tooling/release/candidate.ts` names every cell), so this change leaves them as they are; what it
would take to run the Bun-only suites once per system is in the report. The desktop job's `window`
mode has no run to measure yet: it first applies to a pull request opened after this change is on
`main`.
