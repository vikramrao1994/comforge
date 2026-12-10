# Adoption 001: onboarding, policy changes and a setup prompt (issue #137)

A developer who knows nothing about Comforge's internals can now generate a setup prompt on the
website, paste it into their agent, and get a validated setup that keeps their repository's
conventions. The agent never pushes, grants or reads a credential. `init` asks the remote which
branch is its default, detects languages without running anything, proposes Go's own checks,
keeps the owner's values on a rerun and writes editable starting policies. `doctor` names the
setup state and a status for every capability. A change that weakens a policy now blocks until
the owner accepts it for that exact commit. Specification: issue #137. Base: `fc77d22`. Tested
head: the head this report is committed in.

**State: implemented, not released.** `@comforge/cli` 0.20.0 (candidate) and
`@comforge/validation` 0.7.0 (candidate) are unreleased, planned by `release-intents/2026-12-10-cli-onboarding.json` and
`release-intents/2026-12-10-validation-policy-governance.json`. They reach npm through the
existing version PR and owner-approved release; the website deploys after a person merges.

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
  `remediation` and `evidence`. Test-driven development is not in the catalog.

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
  package or a test-driven capability.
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

## Results

| Command | Result |
|---|---|
| `bun run test` | 3,067 passed, 0 failed, 25 skipped (3,092 tests) |
| `bun run typecheck` · `bun run lint` · `bun run validate` | passed (9 projects; 24 validators) |
| New tests | `policyDiff` 25, `scaffold` 4, `onboarding` 17, `policyApproval` 4, catalog consistency 4, `setupPrompt` 13, `start.spec` 8 |
| Website (`apps/website`) | `sync:check`, `check:design`, `typecheck`, `generate`, `check:output`, `hosting:check` passed; Vitest 88 passed; Playwright 177 passed, 14 skipped |
| `bun run release:plan --all` | `@comforge/cli` 0.19.0 → 0.20.0 and `@comforge/validation` 0.6.0 → 0.7.0, both `version-pr-due` |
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

## Owner actions

- Review and merge the pull request; then the version PR and release of the candidates
  `@comforge/cli` 0.20.0 (unreleased candidate) and `@comforge/validation` 0.7.0 (unreleased
  candidate) through the release process.
- Optionally add `{ "id": "policy-change", "type": "policy-change", "action": "deny" }` to this
  repository's `comforge.security.json`, in its own change.
- Look into OpenCode's MCP listing for the `opencode.json` that `agent install` writes.
