# Adoption 001: onboarding, policy changes and a setup prompt (issue #137)

A developer who knows nothing about Comforge's internals can now generate a setup prompt on the
website, paste it into their agent, and get a validated setup that keeps their repository's
conventions. The agent never pushes, grants or reads a credential. `init` asks the remote which
branch is its default, detects languages without running anything, proposes Go's own checks,
keeps the owner's values on a rerun and writes editable starting policies. `doctor` names the
setup state and a status for every capability. A change that weakens a policy now blocks until
the owner accepts it for that exact commit. Specification: issue #137. Base: `fc77d22`. Tested
head: the head this report is committed in.

**State: published.** `@comforge/validation` 0.7.0, `@comforge/cli` 0.20.0 and `@comforge/mcp`
0.14.0 are on npm with provenance, read back against their Git releases and recorded in
`releases/records/` (campaign `releases/campaigns/comforge-adoption-tdd-002.json`). The pull
request carried the release preparation (see [revision 1](#revision-1-tdd-002-and-the-release-round));
merging it was the version step. Validation's first two publish attempts failed while Sigstore's
transparency log returned server errors; a rerun of the same verified tarball succeeded.

## Audit (phase A)

What existed, read at `fc77d22`, and what this change reuses:

| Area | Found | Reused or changed |
|---|---|---|
| `init` (`packages/cli/src/commands/init.ts`) | base branch from `origin/HEAD`, then the checkout's branch, then `main`; first manifest wins; Go gets only `go test ./...`; a different existing file refuses with `would-overwrite` | rewritten on the same contract (`comforge-init/v1`, preview by default, `--write`, `--force`) |
| `doctor` (`commands/agent.ts`) | checks and `lifecycle.blockers`; `trusted-config` reads the last-fetched base ref | kept; `onboarding` added beside them |
| Trusted configuration (`repository.ts` `fetchBase`, `trustedConfigAt`; `config.ts` `TRUSTED_SECTIONS`) | governed commands read only the base's copy; an empty remote refuses with bootstrap advice | unchanged; `doctor` names the state instead of the error |
| MCP host (`packages/mcp/src/host.ts` `trustedConfig`) | reads `origin/HEAD`, then `origin/main`; refuses without a trusted config | unchanged (a safe refusal) |
| Policy schemas (`packages/validation/src/policy.ts`, `security/policy.ts`) | rules with unique ids; architecture rules use `severity`, security rules `action` | parsed as-is by the classifier |
| Base-vs-head policy comparison | security self-protection is path-level only; `trustedChanges` is equality per section; no direction anywhere | new: `diffPolicy` and the `policy-change` rule |
| Authorization (`packages/core/src/authorization.ts`, `grant.ts`) | `validate` action accepts `validation` grants; capability `accept-validation-changes` declared, never enforced | used as is for accepting a relaxation; no core change |
| Policy scaffolds | none for any language | new: `scaffold.ts` |
| Website (`apps/website`) | Nuxt 4 static site, `CodeCopy`, no form controls, budgets in `check:output` | a `/start` page and a homepage call to action |
| Capability catalog (`docs/capabilities.json`) | commands and tools per capability; no versions, agents or languages | new `packages/cli/src/adoption.ts`, generated to `docs/reference/inventory/adoption.json` |

## Observations reproduced

Five fixtures, recorded by [`reproduce.sh`](../../evidence/adoption-001/reproduce.sh) against the
published 0.19.0 harness and the workspace sources
([before](../../evidence/adoption-001/before-0.19.0.json),
[after](../../evidence/adoption-001/after-workspace.json)):

| HookRelay observation | Finding | Now |
|---|---|---|
| Generated base branch corrected by hand | **Reproduced** for a repository started with `git init` and `git remote add` before any fetch: 0.19.0 records the local `master`; the remote's default is `main`. Not reproduced for a clone (Git sets `origin/HEAD`, and 2.48+ also sets it on fetch) | the remote is asked (`git ls-remote --symref`): `main`, `confirmed`; stale, conflicting and unknown sources are reported; `--base-branch` decides |
| Validation commands corrected by hand | **Reproduced**: 0.19.0 proposes only `go test ./...` | `gofmt -l` (non-mutating), `go vet ./...`, `go test ./...`; race and govulncheck as advice |
| Governed delivery and read-only MCP blocked until a trusted configuration on main | **Reproduced, and correct**: both refuse until `comforge.config.json` is on the base branch. A safe refusal, not a defect | unchanged; `doctor` reports `local-plan` or `awaiting-trusted-baseline` and the owner's next step |
| Authorization deferred to the owner | correct behaviour | `doctor` adds scoped guidance (owner-grant, a single-repository fine-grained token) without reading or printing a credential |
| Hygiene and security policies omitted; govulncheck used instead | **Reproduced**: no policy is scaffolded for any language | `init --policies` proposes all three; the guidance separates application scanning (govulncheck) from repository security |
| A delivery → service dependency rule widened to share a request builder | **Reproduced**: nothing classified the widening | `policy-change/relaxed`, blocking until the owner accepts it for that head |
| (found during reproduction) the Go architecture check run through npx | `incomplete`: the Go analyzer needs the optional `web-tree-sitter` and `tree-sitter-go` | the proposed command installs them, scripts off; the run is `pass` (5 files, 3 edges) |
| (found during reproduction) `agent install --mcp` and `--hooks` in a Go repository | refuse without a `package.json` | unchanged; `doctor` reports `MCP_NEEDS_PACKAGE_JSON` and `HOOK_NEEDS_PACKAGE_JSON` with the remedy |

## What changed

#### Secure bootstrap and diagnostics (phases B and C)

- **States.** `doctor` reports `onboarding.state`: `uninitialized`, `local-plan`,
  `awaiting-trusted-baseline`, `awaiting-owner-authorization` (read-only ready),
  `ready-read-only` or `ready-governed`, with `next`, the base branch and its evidence, the
  trusted baseline's digest and `readOnlyReady`. The transitions were run on a fixture end to end;
  the base branch moved only by an owner-side merge (a fetch into the bare remote), never a push.
- **No new privileged path.** Nothing creates the first base-branch commit, trusts a working tree
  or a pull request's head, or writes remotely. The owner's normal review merges the setup.
- **Branch discovery** (`packages/cli/src/onboarding.ts`): remote, then the last-fetched
  `origin/HEAD`, then the checkout's branch. It reports `confirmed`, `inferred`, `ambiguous` or
  `unknown`, with each source's answer. A private or offline remote never prompts (batch-mode
  SSH, no askpass, 15 s timeout). `init --write` refuses to guess an unknown branch.
- **Detection** reads manifests to depth 3 (`go.mod`, `go.work`, `package.json` and
  `tsconfig.json`, `Cargo.toml`, `pyproject.toml`) and CI markers; several languages or nested
  manifests are reported, not guessed. An empty repository takes `--language`. No script runs.
- **Reruns** add only missing settings; `changes` lists `add`, `keep` and `suggest`; a new
  validation command is only suggested; an invalid file is never replaced without `--force`.
- **Policies** (`packages/validation/src/scaffold.ts`): architecture (one domain per source
  directory, `mayImport` = today's imports, so it passes on adoption), hygiene (the Comforge
  files must exist; 1 MiB limit) and security (agent permissions, MCP servers, workflows when
  present, validation commands, policy changes, secrets, instruction signals), each schema-valid
  and written only where none exists. Without a `package.json`, their validation commands run
  pinned packages through npx with install scripts off; `init` states that npx has no lockfile
  integrity check and names the alternative.
- **Capabilities** (`packages/cli/src/diagnostics.ts`): ten ids from one catalog
  (`packages/cli/src/adoption.ts`), each with `status`, `reasonCode`, `prerequisites`,
  `remediation` and `evidence`. Revision 1 adds three opt-in TDD capabilities (13 in all).

#### Policy change governance (phase D)

- `diffPolicy` (`packages/validation/src/policyDiff.ts`) parses both sides with the real schemas
  and classifies per field: tightened, relaxed, equivalent, mixed or unknown. Rules and domains
  match by id; set-like lists compare as sets; anything unproved is unknown; a malformed candidate
  throws. It covers architecture, hygiene, security and `comforge.config.json`'s enforcement
  parts (validation commands, the security gate, authorization mode, trusted keys, capabilities,
  the repository's trust root).
- The security engine's `policy-change` rule turns relaxed, mixed, unknown and deleted policies
  into findings whose identity is the exact base-to-head digest pair; it is read from the base, so
  removing it in the candidate changes nothing.
- `verify --reason TEXT [--grant FILE]` accepts those findings, and only those, for one head:
  owner-grant needs a `validation` grant for that head with `accept-validation-changes`; operator
  mode records the operator's decision; without authorization nothing is accepted. The record
  keeps the reason, the grant's key and envelope digest and the accepted finding ids.

#### Website (phase E)

- **Where:** a "Generate setup prompt" call to action on the homepage opens `/start`
  (`apps/website/app/pages/start.vue`). The choices are a new or existing repository, a language
  or detection, Claude Code, Codex, OpenCode or another agent, and a recommended, minimal or
  custom setup. Custom lists the catalog's capabilities with their prerequisites, and disabled
  ones say why (MCP and the hook need an integrated agent).
- **The prompt** is a pure function, `renderPrompt(options, catalog)`
  (`app/utils/setupPrompt.ts`). It sends the agent to the setup guide and the install docs. The
  agent must inspect the repository first, preview before writing, keep existing conventions and
  commands, run only verified commands, never push or bypass the trusted baseline, never handle
  a credential or grant itself anything, and summarize what is left. Every prompt states that it
  authorizes nothing.
- **Released only.** `sync.ts` reads the generated catalog
  (`docs/reference/inventory/adoption.json`) and marks a capability released only when every
  package version it needs has an npm record. Unreleased capabilities show "next release" and
  never enter the prompt, so today's prompts use the 0.19.0 steps. Sync fails on an unknown
  package, or on a test-driven capability that is not opt-in or sits in a profile.
- **Without JavaScript**, the server HTML carries the default prompt in a selectable text area.
  With it, options live in a validated query (unknown values are dropped from the URL); copy
  reports success or failure through a live region and falls back to selecting the text; reset
  restores the defaults. No request leaves the page.
- **Budgets**, base `fc77d22` → head (gzip bytes):

  | Measure | Base | Head | Budget |
  |---|---|---|---|
  | Homepage document | 14,317 | 14,358 | 14,400 |
  | All JavaScript | 564,303 | 601,127 | 625,000 |
  | Largest chunk | 183,486 | 184,312 | 210,000 |
  | Search index | 102,695 | 104,920 | 105,000 |

  The JavaScript growth is mostly the Nuxt UI form controls. The new pages first took the
  search index to 106,159 B. Instead of raising the budget, the policy-change guide became
  section 8 of the security guide, and new headings and text on short pages were trimmed.
  After main's TDD 002 pages merged, the index was at 105,873 B; each page now contributes its
  first 2,300 characters instead of 2,400 (`scripts/sync.ts`), which brings it to 101,564 B.
  That makes search a little shallower on every page; the budget is unchanged.

## Revision 1: TDD 002 and the release round

Requested in a review comment on #137 against head `fb8404a`: bring the merged TDD 002 into
onboarding, prepare the release in this pull request, fix the failing rehearsal and review the
policy governance.

#### Reconciliation with main

`origin/main` (`0f67391`, TDD 002, PR #135) is integrated as one squash commit
(`18958da`) on top of the reviewed head; nothing was rebased or force-pushed, and main's own
commits keep their history on main. A true merge was tried first, and its tree is identical.
It was replaced because the published 0.19.0 `verify` checks every non-merge commit since the
initiative's base for this ticket's trailer, so main's TDD 002 commits would have failed it. The
only conflict was the generated `docs/reference/inventory/cli-commands.md`, regenerated. The
registry showed TDD 002 merged but unpublished (npm: cli 0.19.0, mcp 0.13.0, validation 0.6.0), so its intents
(`2026-12-10-cli-tdd-recovery-hook-mode-selection.json`, `2026-12-10-mcp-tdd-abandon.json`) ship
in this round rather than being consumed from a release.

#### The failing checks

The credential-free rehearsal failed with `uncovered-change`: two docs commits (`d7949ea`,
`fb8404a`) changed shipped `@comforge/cli` files (`init.ts`, `adoption.ts`) without an intent.
`release-intents/2026-12-11-cli-onboarding-covered.json` covers both. The CI gate failed only
because the rehearsal did. `bun run release:rehearse` now passes for all eight packages.

#### Release round

| Package | Version | Why |
|---|---|---|
| `@comforge/validation` | 0.6.0 → 0.7.0 | policy diff and the `policy-change` rule, scaffolds |
| `@comforge/cli` | 0.19.0 → 0.20.0 | onboarding (this PR) and TDD 002; validation peer pinned at 0.7.0 |
| `@comforge/mcp` | 0.13.0 → 0.14.0 | `comforge_tdd` abandon and corrections (TDD 002); pins cli 0.20.0 exactly |

Core, github, ledger, knowledge and artifacts are held: nothing shipped needs a release. The
version commits come from `release:version-pr` without `--open` (no branch pushed), in
dependency order, each with its `Release-Plan` trailer, fast-forwarded onto this branch. After
the merge, `release.yml` selects the three in that order. MCP 0.14.0 cannot install from npm until
cli 0.20.0 is published, because it pins it exactly; the release workflow's dependency gate
handles that order, and `docs/contributing/release-governance.md` covers recovery from a partial
round. The governing harness stays on the published 0.19.0, the `examples/typescript` projects
keep their published pins, and the website reads release state from records. The version commit
moves `examples/cli-consumer` to cli 0.20.0, as every CLI version commit has; it installs once
0.20.0 is published.

#### Test-driven development in onboarding

The specification puts automatic TDD recommendation out of scope; the review asks for TDD 002 to
be exposed accurately. Both hold with TDD as an explicit opt-in:

- **Catalog:** `tdd` (cli 0.19.0, released), `tdd-recovery` and `tdd-focused-runs` (cli 0.20.0,
  candidates), all `optIn` and in no profile. A test fails if any TDD entry loses that.
- **`init --tdd off|observe|enforce`:** without it nothing is written, and the preview only
  reports `tdd.proposal`. The runner comes from the repository's files, never by running a
  script: Bun and Vitest get `{changed}` (Vitest through `node_modules/.bin/vitest`, never npx),
  Go and pytest the whole command, and Jest, Mocha or Playwright nothing. `off` configures the
  runner and leaves each task to opt in with `start --tdd`. A rerun keeps an existing
  `workflow.tdd` (mode, fixed command, paths) and reports each kept value.
- **`doctor`:** the three capabilities are at most `available`, never `recommended`; a
  working-copy `workflow.tdd` is `blocked` until merged, since it is a trusted section.
- **Website:** opt-in group collapsed by default in custom setup; candidate features are
  labelled "not yet on npm (cli 0.20.0)" and gated on the installed version.
- **Docs:** onboarding step 8, and moving from a selection wrapper in the concept page; hook
  precedence, prevention versus detection and the Codex sandbox were already there.

#### Clean consumer (fixture)

[`consumer-smoke.ts`](../../evidence/adoption-001/consumer-smoke.ts) installs the packed
validation 0.7.0 and cli 0.20.0 into an empty directory with `bun install`, then runs the
installed `comforge` binary. It previews `init`, writes with `--tdd off --policies
hygiene,security` and runs `doctor`. Then `start --tdd enforce` and a real cycle: a new
`multiplies` test is RED for missing code (`--allow-missing`), `product` is implemented, GREEN,
refactor, `verify` PASS. Every run selected only `test/sum.test.ts`
([result](../../evidence/adoption-001/consumer-smoke.json)). It is a fixture: a local bare
remote stands in for GitHub, and operator authorization without a specification issue is set
by the script. The packed MCP 0.14.0 installs next to cli 0.20.0 as a single copy, starts, and
refuses safely without a trusted configuration.

#### Policy governance review

| Gap found | Fix | Test |
|---|---|---|
| `comforge.config.json` changes outside the modelled fields were `equivalent`: lowering `workflow.tdd` from `enforce` to `off`, `specification.required: false`, new `checkout.provision` commands | `workflow.tdd` classified (mode ranked; unprotected tests, more exempt paths and fewer trusted runner files relaxed; runner and test paths unknown); `specification.required` classified; any other changed section unknown | `policyDiff.test.ts` |
| A policy renamed to an unwatched name was `unsupported`, under the new name | reported as `deleted` under the watched name | `policyApproval.test.ts` |
| `doctor` took authorization from the working copy: an uncommitted `operator` read as `ready-governed` | taken from the trusted base; a differing working value is reported as `workingMode` | `onboarding.test.ts` |

New negative tests, all passing: an operator's acceptance is not carried to a new commit;
deleting the rule that guards policies in the candidate still runs the base's rule; a pure
reorder needs no acceptance. The checks that already held stayed unchanged: a stale grant,
another blocking finding, and no authorization.

## Results

| Command | Result |
|---|---|
| `bun run test` | 3,060 passed, 0 failed (revision 1, on the versioned head; `comforge verify` reruns it on the committed head) |
| `bun run typecheck` · `bun run lint` · `bun run validate` | passed (9 projects; 24 validators) |
| New tests | `policyDiff` 27, `scaffold` 4, `onboarding` 24, `policyApproval` 8, catalog consistency 4, `setupPrompt` 17, `start.spec` 9 |
| Website (`apps/website`) | `sync:check`, `check:design`, `typecheck`, `generate`, `check:output`, `hosting:check` passed; Vitest 92 passed; Playwright 178 passed, 14 skipped |
| `bun run release:plan --all` | validation 0.7.0, cli 0.20.0 and mcp 0.14.0 `release-ready`; every other package `no-release` |
| `bun run release:rehearse` | PASS for all eight packages: version state, two byte-identical builds, staged npm tarballs, fake-registry readback, approval refusals; nothing published |
| [`consumer-smoke.ts`](../../evidence/adoption-001/consumer-smoke.ts) | PASS (fixture): clean install of the candidates, onboarding, one RED/GREEN cycle, `verify` PASS |
| [`reproduce.sh`](../../evidence/adoption-001/reproduce.sh) | before and after on five fixtures, as tabled above |

Counts and budgets are in [`tests.json`](../../evidence/adoption-001/tests.json). The policy-change
cases the specification lists each have a test: the HookRelay widening, a legitimate relaxation
accepted for one head, deletion, self-weakening, a reorder, a mixed change, a stale grant, an
advisory rule and a malformed policy.

## Before and after

| Step | 0.19.0 | 0.20.0 candidate |
|---|---|---|
| Base branch | manual when the checkout predates a fetch | from the remote, or a named question |
| Go validation | manual: gofmt, vet, architecture | proposed |
| Go analyzer packages | manual, found from an `incomplete` run | in the proposed command |
| Architecture, hygiene and security policies | written by hand | proposed, editable |
| Knowing why governed delivery and MCP refuse | from errors | `doctor`'s state and next step |
| Widening a dependency rule | unnoticed | blocks until the owner accepts it |
| Still manual, by design | | the owner's merge of the first commit, `security.authorization`, the credential, tightening the recorded imports |

## Limitations

- **No live agent sessions.** Claude Code 2.1.276, Codex 0.175.0 and OpenCode 2.4.5 are
  installed here. `agent install --client <each>` wrote skills, MCP entries and hooks on fixtures,
  and `doctor` reported them. Claude Code's `mcp list` shows `comforge` pending project approval;
  Codex's does not list the project entry (Codex reads project configuration only in a trusted
  project); OpenCode's reports no MCP servers for the `opencode.json` that `agent install`
  writes. That is behaviour from before this change, its cause is unconfirmed, and the docs say
  `opencode mcp list` shows `comforge`: an owner follow-up. No model-backed session ran the
  generated prompt end to end, because that would act autonomously on this machine with the
  owner's accounts; the scripted reproduction follows the same steps.
- **Unreleased.** The prompt generator offers only capabilities whose required versions are
  released; until 0.20.0 and 0.7.0 are published, the new setup steps are labelled as the next
  release.
- **Classification is conservative.** Fields without a modelled direction (coverage, analyzer
  options, domain roots, limits) are `unknown`; the owner accepts or the change is split.
- **CI is advisory here.** This repository runs `security check` with `continue-on-error`;
  advisory output never blocks. The `policy-change` rule is not added to this repository's own
  `comforge.security.json`: a change to that file belongs in its own owner-reviewed change.
- **npx without a lockfile.** The checks proposed for repositories without a `package.json`
  fetch exact versions without integrity checking; `init` says so.
- **TDD proposals are file-based.** Test paths come from the test files that exist (a default
  to review when there are none). Selection is not dependency-aware, and Go, pytest and other
  runners get no file selection.
- **The consumer run is a fixture.** No real GitHub repository, specification issue or credential;
  a governed repository keeps `specification.required` and starts from an issue.

## Owner actions

- Review and merge the pull request. Merging is the version step: no separate version PR.
- Approve the three release runs' `comforge-release` environment, in order: validation 0.7.0,
  cli 0.20.0, then mcp 0.14.0 (it pins cli 0.20.0 and installs only once that is on npm). Then
  one records PR: release records, baselines and the "published" labels.
- Optionally add `{ "id": "policy-change", "type": "policy-change", "action": "deny" }` to this
  repository's `comforge.security.json`, in its own change.
- Look into OpenCode's MCP listing for the `opencode.json` that `agent install` writes.
