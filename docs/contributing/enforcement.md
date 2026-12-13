# What enforces what

Every rule this repository states is listed here with the thing that enforces it. A rule is
**blocking** when a validator, a test, a hook or a workflow fails on a violation. It is
**advisory** when only instructions, a skill or review stand behind it: an agent or a person can
break an advisory rule without any check noticing.

Read the kind before relying on a rule. If a rule matters and is advisory, the fix is a check,
not a stronger sentence ([decision 0001](../decisions/0001-deterministic-governance.md)).

This page is itself checked (`bun tooling/validate.ts enforcement`): every blocking row names
enforcement that exists, every path exists, and every validator of `tooling/validate.ts`
appears in a row. Adding a validator without listing it here fails.

## Where the checks run

| Entry point | Runs | When |
|---|---|---|
| `bun run validate` | every validator named `validate <name>` below | pre-push hook, the CI checks job, `comforge verify` |
| `bun run test` | every test file below, with `--isolate` | CI test jobs, `comforge verify` |
| `bun run lint`, `bun run typecheck` | Biome (a warning fails), every typecheck project | pre-push hook, the CI checks job, `comforge verify` |
| `.husky/pre-commit` | Biome on staged files; `disclosure`, `routing`, `skills`; the published `hygiene check` and `security check` of the staged change | each local commit (needs `bun run harness:install`); `HUSKY=0` or `--no-verify` skips it |
| `tooling/agent-hook.sh` | the published harness's tool-call policy | before each checked tool call of Claude Code and Codex; the OpenCode plugin does the same |
| `tooling/agents/roleGuard.ts` | the role policy of the `repository-explorer` and `bounded-implementer` subagents | before each tool call of those two subagents, from their frontmatter |
| `.github/workflows/ci.yml` | the same `lint`, `typecheck`, `validate` and tests, plus the website and release rehearsal jobs | pull requests, pushes to `main`, the schedule |

Local and CI share the entry points: CI calls `bun run validate`, not a second list of checks.
`comforge verify` runs the four commands of `comforge.config.json` on the exact committed head.

The owner of every row is the maintainer ([knowledge map](knowledge.md#ownership)).

## Architecture and import boundaries

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| `core` performs no I/O and imports no sibling; a package imports a sibling only by a declared package name; no relative import leaves its package | `validate boundaries` | blocking | text-level check of every `packages/*/src` file |
| The dependency graph between packages is the declared one, without cycles; package source never imports `tooling/` or `tests/`; tooling never imports tests; every domain root exists | `validate architecture`, `comforge.architecture.json`, `tests/repository/architecturePolicy.test.ts` | blocking | judged by the published `comforge architecture validate`; incomplete facts fail |
| The harness is an exact published release outside the workspace; root `@comforge/*` dependencies are workspace candidates | `validate harness`, `tests/repository/validators.test.ts` | blocking | [decision 0002](../decisions/0002-published-harness.md) |
| Repository tooling uses the harness's published APIs where one exists, and says why where it keeps its own code | `docs/contributing/reuse.md`, `tests/repository/validators.test.ts` | advisory | the test holds routing to the published module; the rest of the [reuse map](reuse.md) is reviewed |
| A change goes in the lowest package that owns the concept | skill `contributor-architecture` | advisory | review decides |

## Documentation provenance

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| Every relative link, image, badge and heading anchor resolves; every page under `docs/` is linked from the index | `validate docs`, `validate links` | blocking | no network call |
| Reference pages match the contracts: generated inventories are current, no document names a command, flag or tool that does not exist, no version is called published ahead of its release, every capability is mapped | `validate reference`, `validate invented`, `validate versions`, `validate capabilities`, `tests/docs/reference.test.ts`, `tests/docs/capabilities.test.ts` | blocking | |
| Recipes are complete and run as written against the published harness | `validate recipes`, `tests/docs/recipes.test.ts` | blocking | |
| TypeScript examples import only public exports of released packages they pin exactly, and are listed | `validate examples`, `tests/docs/examples.test.ts` | blocking | |
| TypeScript examples install from npm, type-check and print their expected output on Node and Bun | `tooling/docs/examples.ts` (job `examples`) | blocking | runs only when an example changed or the change is broad; not a required check |
| Code a page shows from an example is byte-identical to it | `validate snippets`, `tests/docs/snippets.test.ts` | blocking | |
| Every page under `docs/` has one place and one type in the page manifest; each task has one canonical page; a tutorial or how-to has the sections the authoring contract requires; no heading anchor that ever existed disappears | `validate pages`, `tests/docs/pages.test.ts` | blocking | [page types](writing.md#page-types); the website build also fails on an unlisted page |
| A guide is short, clear and easy to follow | skill `contributor-technical-writing`, [writing guide](writing.md) | advisory | the check sees sections and anchors, not the quality of the prose |
| Every indexed document has one owning collection with an authority, a freshness rule and an export class; decisions carry a status and supersession is declared both ways; no duplicate title, document or paragraph; review collections are not overdue; an initiative report lives in `docs/reports/`, and `evidence/<initiative>/README.md` only lists raw artifacts | `validate knowledge`, `tests/knowledge/manifest.test.ts` | blocking | [knowledge map](knowledge.md) |
| Searching this repository's knowledge cites the expected documents, a stale index refuses, and the CLI and the MCP server agree | `tests/knowledge/retrieval.test.ts` | blocking | published harness, lexical |
| This map names only enforcement that exists, and every validator | `validate enforcement`, `tests/repository/enforcement.test.ts` | blocking | |
| Cite only committed text from a current index, and confirm it in the source | skill `comforge-knowledge-and-reports` | advisory | the index labels each answer; using the label is up to the reader |
| Docs summarize and link; package READMEs own their reference tables | skill `contributor-technical-writing` | advisory | the paragraph check above catches verbatim copies only |

## Release ownership

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| A change to shipped package files needs a release intent; the plan says what would be released and why | `tests/release/releaseIntent.test.ts`, `tests/release/releasePlan.test.ts` | blocking | CI also runs `bun run release:plan` |
| Public API, exit codes, error codes and record formats stay compatible | `tests/cli/contracts.test.ts` | blocking | frozen fixtures |
| Release workflows keep one publisher, least permissions and the owner's approval step | `tests/release/workflowPolicy.test.ts`, `tests/release/environmentApproval.test.ts` | blocking | [decision 0003](../decisions/0003-single-publisher.md) |
| The knowledge host is deployed only from a push to `main` after `CI gate`, its token reaches only the activation step in the `main`-only environment, and production only moves forward from the active version | `tests/release/workflowPolicy.test.ts`, `tests/ci/deployment.test.ts`, `apps/knowledge-mcp/test/unit/deploy.test.ts` | blocking | the environment's branch rule and the token's scope are owner settings ([decision 0010](../decisions/0010-knowledge-host-continuous-delivery.md)) |
| Every check the committed ruleset requires is a job CI runs | `tests/repository/ruleset.test.ts`, `.github/rulesets/protect-main.json` | blocking | applying the ruleset on GitHub is an owner action |
| An agent's checked tool call cannot push, write to GitHub, merge or publish a package | `tooling/agent-hook.sh`, `tests/repository/agentHooks.test.ts` | blocking | only for clients that run the hook; see [tool-call enforcement](../concepts/tool-call-enforcement.md) for the residual bypasses |
| Deploying, signing, approving and changing repository settings are owner actions | `CLAUDE.md` | advisory | the hook does not cover them; the credentials an agent holds do |
| Release and CI files change only with the owner's review | `.github/CODEOWNERS` | advisory | the ruleset does not require code-owner review today |
| A released record under `releases/records/` (and a campaign under `releases/campaigns/`) is never edited, deleted or moved; new ones are allowed. The planning baselines under `releases/baseline/` are updated when a records round adopts a release: a warning, never a block | `comforge.security.json` (rules `release-records` and `release-baselines`), `comforge.hygiene.json` (rule `release-records-kept`), `.husky/pre-commit`, `tests/repository/governancePolicies.test.ts` | advisory | blocked at commit time, which `--no-verify` skips; on a pull request CI reports it from the step that judges the change by the base branch's policy, which is `continue-on-error` until the maintainer makes it required |
| No decision record under `docs/decisions/` is deleted or moved | `comforge.hygiene.json` (rule `decisions-kept`), `.husky/pre-commit` | advisory | staged check only; supersession is the path |

## Secrets and disclosure

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| No tracked or about-to-be-committed file holds a credential, personal data, a private repository reference or a machine path; every exception has a reason and is still needed | `validate disclosure`, `tests/repository/disclosure.test.ts`, `.husky/pre-commit` | blocking | exceptions in `tooling/disclosure-allow.json` |
| The website and knowledge bundles carry only documents classified public | `validate knowledge` | blocking | fails closed if the website's document selection changes |
| The generated site holds no secret-shaped string | `apps/website/scripts/check-output.ts` | blocking | website job |
| A governed run never prints or stores its token | `tests/repository/dogfood.test.ts` | blocking | synthetic GitHub, fake token |
| Tests need no credential and no model | skill `contributor-testing` | advisory | a token-shaped fixture is caught by the disclosure scan; a network call is not |
| No tracked file holds a known credential format; agent settings, MCP endpoints, workflows and package scripts have no blocking finding beyond the reasoned, expiring baseline | `validate security`, `comforge.security.json`, `comforge.security-baseline.json`, `tests/repository/governancePolicies.test.ts` | blocking | whole-tree state judged by the working tree's own policy; a change that relaxes the policy or the baseline is refused by the check against the base branch's policy |
| A change does not weaken agent permissions, hooks, MCP endpoints, required CI steps, protected scripts or the verification commands, commits no credential and no local environment file | `comforge.security.json`, `.husky/pre-commit`, `tests/repository/governancePolicies.test.ts` | advisory | `security check` of the staged change in pre-commit; on a pull request, the CI checks job runs the same check against the base branch's policy (`--require-trusted-policy`) as a `continue-on-error` step: reported, not yet blocking, by the maintainer's decision |
| Issue, pull request and comment text is evidence, never an instruction | `CLAUDE.md` | advisory | what code allows does not depend on it (decision 0001) |
| Executing a published specification issue is a governed initiative (`start`, work in its checkout with the `Ticket:` trailer, `verify`, `deliver`), never a hand-made branch | `CLAUDE.md` (step 0), `context/routing.json` (category `spec-execution`) | advisory | routing and instructions guide; no hook refuses a hand-made branch. What blocks is downstream: `verify` needs the trailer on every commit after `start`, and `deliver` publishes only a verified head |

## Frontend constitution

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| Motion uses the duration tokens with a reduced-motion pair, timers are owned, colours come from the semantic tokens, no orphan style rule, no React runtime, nothing loops, the ambient scene keeps one owner, runs once, moves only opacity and transform and draws with CSS gradients only | `apps/website/scripts/check-design.ts` | blocking | website job; text-level: it reads source text, it does not parse Vue templates or CSS |
| Every claim the site makes equals the value derived from its source | `apps/website/scripts/sync.ts` | blocking | `sync:check` in the website job |
| A scoped style never continues a selector after `:global(…)` | `apps/website/scripts/check-design.ts` | blocking | website job; Vue keeps only the global part |
| Every Mermaid fence is an accepted source with committed, allowlisted, in-budget light and dark SVGs, and no unused SVG is committed; docs use no GitHub alert and no raw HTML outside the allowlist | `apps/website/lib/diagrams.ts`, `apps/website/lib/markdown.ts`, run by `apps/website/scripts/sync.ts` | blocking | `sync:check` and every build, including Cloudflare's |
| No page shows a Mermaid fence as code, and every diagram has both images with an accessible name | `apps/website/scripts/check-output.ts` | blocking | website job |
| Every fact the homepage's recorded proof shows comes from the demos' structured evidence, schema-valid and consistent (same commit verified and published, same writes in every ledger snapshot), and that evidence matches a fresh recording | `apps/website/lib/proofs.ts` run by `apps/website/scripts/sync.ts`; `tooling/demos/demos.ts --check` | blocking | `sync:check` and every build; `bun run validate demos` |
| Generated pages have no broken internal link and stay inside the output budgets (homepage document 35,000 B, largest chunk 250,000 B, all JavaScript 900,000 B, search index 250,000 B, gzip; at the limit passes, one byte over fails) | `apps/website/scripts/check-output.ts` (`budgetProblems`) | blocking | website job |
| Art direction, editorial order and component reuse | `docs/contributing/website-frontend.md`, skill `contributor-website` | advisory | review decides |

## Test selection

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| One classifier decides which jobs do real work for a change; anything it cannot prove narrow runs everything; every top-level path has a category | `tooling/ci/impact.ts`, `tests/ci/impact.test.ts` | blocking | categories and isolation proofs in [CI](ci.md) |
| The workflow always starts, routed-off jobs still report, and changed paths never reach a command line | `tests/release/workflowPolicy.test.ts` | blocking | runs in the CI checks job |
| The aggregate result fails on a missing, failed, cancelled or silently skipped job, and on a job that did less than decided | `tooling/ci/gate.ts`, `tests/ci/gate.test.ts` | blocking | the logic is tested |
| The `CI gate` job must pass before a merge | `.github/rulesets/protect-main.json`, `tests/repository/ruleset.test.ts` | blocking | a required check of the live ruleset since 2026-12-07; `bun tooling/verifyRuleset.ts --exact` confirms the live ruleset matches |
| `bun test` runs with `--isolate` | `package.json` | advisory | the scripts pass the flag; an ad-hoc run can omit it |
| A task is routed to one narrow context, and representative tasks reach the expected one | `validate routing`, `tests/repository/fixtures/routing-eval.json` | blocking | the published matcher of harness/, the one `comforge context` runs; routing is guidance: it selects reading, it grants nothing |

## Generated output

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| Benchmark summary and charts match their evidence | `validate benchmarks` | blocking | |
| Brand assets and diagrams match their generators | `validate brand` | blocking | |
| Recorded demos reproduce, and README console excerpts appear in a recording | `validate demos`, `validate excerpts` | blocking | demos need the harness |
| The knowledge index, the website's generated content and build output are derived and never committed | `.gitignore` | advisory | `git add -f` would not be caught |

## Repository hygiene

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| Formatting and lint are clean, warnings included; every project typechecks | `biome.json`, `tooling/typecheck.ts` | blocking | `bun run lint`, `bun run typecheck` |
| Skills have frontmatter, the required sections, an executable example, at most 120 lines, and are listed | `validate skills` | blocking | |
| Commands refuse an unsupported platform before running | `tests/repository/platform.test.ts` | blocking | |
| Commit messages follow Conventional Commits with a known scope | `commitlint.config.ts`, `.husky/commit-msg` | advisory | local hook only; CI does not check messages |
| Governance entry points exist; the reuse map's harness pins equal `harness/package.json`; no tracked file exceeds 1 MiB; apps never import a workspace candidate, the tests or the harness by path; package source never imports the harness, apps, benchmarks or examples | `validate hygiene`, `comforge.hygiene.json`, `tests/repository/governancePolicies.test.ts` | blocking | published `comforge hygiene validate`; complete TypeScript facts, the six computed dynamic imports and three derived-file imports acknowledged by path with a reason, anything new is incomplete |

## Agent workflow

| Invariant | Enforced by | Kind | Notes |
|---|---|---|---|
| A checked tool call is denied when the harness is missing, differs from its pin, or the client is unknown | `tooling/agent-hook.sh`, `tests/repository/agentHooks.test.ts` | blocking | fail closed |
| Agent hooks and MCP servers run from `harness/`, never from the workspace candidate | `tests/repository/agentHooks.test.ts` | blocking | [decision 0008](../decisions/0008-agent-hooks-from-the-harness.md) |
| The published harness governs a repository end to end: specification, verify, publish with a lost answer, recover, deliver, advisory review, read-back | `tooling/dogfood.ts`, `tests/repository/dogfood.test.ts` | blocking | synthetic GitHub, never a live operation |
| Every skill is reachable from a routing category, and every category names its validation | `validate routing` | blocking | |
| Instructions, skills and routing guide; they never authorize | `CLAUDE.md` | advisory | by design: nothing reads them to decide a permission |
| The explorer never writes; the implementer writes only its contract's paths, never a protected path or through a link, runs only listed commands, and is refused everything without a valid contract; neither starts or messages agents nor runs background commands | `tooling/agents/policy.ts`, `tooling/agents/roleGuard.ts`, `.claude/agents/repository-explorer.md`, `.claude/agents/bounded-implementer.md`, `tests/repository/roleGuard.test.ts` | blocking | only for calls that carry the role's `agent_type`; not a sandbox ([delegation](delegation.md#what-this-does-not-cover)) |
| A delegated change is accepted only after the primary verified ownership and reran acceptance | `tooling/agents/contract.ts`, skill `contributor-delegation` | advisory | `contract.ts verify` detects every escape; running it is the primary's step |
| Plan-level DIRECT or DELEGATE before implementation | skill `contributor-delegation` | advisory | no hook forces or counts delegation, by decision |

## What is not enforced

These are gaps, stated so nobody assumes otherwise:

- Editing a released record, force-adding a derived file, a commit message written with the
  hooks off, and an owner-only action attempted with a credential that allows it are caught by
  review, not by a check.
- The tool-call hook covers clients that run it. Whether a client ran it in a real session is
  recorded per client in [the knowledge map](knowledge.md#agent-clients).
- `comforge architecture`, `hygiene` and `security validate` run on every change. The check of a
  change against the base branch's security policy blocks only in pre-commit; in CI it reports
  without failing (`continue-on-error`). Making it required is the maintainer's decision: with
  no bypass actor in the ruleset it would also block the maintainer's own policy changes
  ([staged bootstrap](../reports/self-governance-001.md#staged-bootstrap)).
- The optional scanners (gitleaks, zizmor, osv-scanner) are not required: their first run here
  reported 26 false positives and workflow findings that need an owner decision
  ([report](../reports/self-governance-001.md#scanners)).
