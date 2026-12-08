# Reuse of the published harness

This repository governs itself with the Comforge release pinned in `harness/`
([decision 0002](../decisions/0002-published-harness.md)). This page maps each knowledge,
architecture, validation, routing, enforcement, ledger and artifact capability to the published
API it uses, the local adapter that calls it, and what enforces it. Where there is no published
API, it says why the repository keeps its own code.

## The pins

`harness/package.json` pins the CLI, the MCP server, knowledge, validation and artifacts
exactly; `harness/bun.lock` fixes the rest. `validate harness` requires exact versions and the
lockfile, and `bun run harness:install` installs with `--frozen-lockfile`.

| Package | Version | How it is pinned |
|---|---|---|
| `@comforge/cli` | 0.18.2 | `harness/package.json` |
| `@comforge/mcp` | 0.12.2 | `harness/package.json` |
| `@comforge/knowledge` | 0.1.2 | `harness/package.json` |
| `@comforge/validation` | 0.4.0 | `harness/package.json` |
| `@comforge/artifacts` | 0.2.1 | `harness/package.json` |
| `@comforge/core` | 0.3.0 | `harness/bun.lock`, a dependency of the CLI |
| `@comforge/github` | 0.7.0 | `harness/bun.lock`, a dependency of the CLI |
| `@comforge/ledger` | 0.1.0 | `harness/bun.lock`, a dependency of the CLI |

Tooling reaches the harness in one of three ways, and never through the workspace candidates:
a dynamic import of a module file under `harness/node_modules/@comforge/`, a spawn of the
harness CLI, or a binary under `harness/node_modules/.bin/`. Without `bun run harness:install`
each of those fails with that instruction instead of passing.

## The map

"CI" names the job of `.github/workflows/ci.yml`. The checks job runs `bun run validate` and
`tests/repository`. The test job runs the tests the impact plan selects, every repository test
included when the plan says so.

| Capability | Published API | Adapter here | Enforcement |
|---|---|---|---|
| Corpus policy parsing and document discovery | `parsePolicy`, `scanRepository` of `@comforge/knowledge@0.1.2` | `repositoryFacts` in `tooling/knowledge.ts`: loads the module, calls both, decodes bytes (about 60 lines, no discovery logic of its own) | `validate knowledge`, `tests/knowledge/manifest.test.ts`; CI checks and test jobs |
| Ownership, authority, freshness, public subset, decision status, duplicates | none: repository-specific (the manifest `context/knowledge.json` is this repository's own schema; no published package reads it) | `checkManifest`, `checkDecisions`, `checkDuplicates` in `tooling/knowledge.ts` (about 290 lines) | `validate knowledge`, negative tests in `tests/knowledge/manifest.test.ts` |
| Search, get, status, provenance, freshness labels, stale refusal | `comforge knowledge` of `@comforge/cli@0.18.2` over `@comforge/knowledge@0.1.2` | none: `bun run harness -- knowledge …` | `tests/knowledge/retrieval.test.ts` with `tests/knowledge/fixtures/retrieval-cases.json`; CI test job |
| Retrieval for agent clients | `comforge-mcp` of `@comforge/mcp@0.12.2`: read-only profile, knowledge tool set, offline | configuration only: `.mcp.json`, `.codex/config.toml`, `opencode.json` | CLI and MCP ranking parity in `tests/knowledge/retrieval.test.ts`; servers run from `harness/` in `tests/repository/agentHooks.test.ts` |
| Bundle of the public subset | `comforge knowledge bundle` of `@comforge/cli@0.18.2`; scope from `comforge.knowledge.json` | none | `validate knowledge` checks the scope equals what is classified public |
| Package dependency graph, cycles, policy integrity | `comforge architecture validate` of `@comforge/cli@0.18.2` with `@comforge/validation@0.4.0` (rules `manifest-integrity`, `domain-dependencies`, `cycles`) | `checkArchitecture` over `checkPolicy` in `tooling/enforcement.ts`: spawns the CLI, reads its JSON (about 40 lines shared by the three engines) | `validate architecture`, `tests/repository/architecturePolicy.test.ts`; CI checks job |
| Core imports only `node:crypto` and `node:buffer`; imports match `package.json`; no relative import leaves its package | none at the pinned version (see the audit) | `checkBoundaries` in `tooling/checks.ts` (about 40 lines) | `validate boundaries`, `tests/repository/validators.test.ts` |
| Routing schema, unique triggers, listed files, task matching | `checkManifest`, `routeTask` of `@comforge/cli@0.18.2` (`dist/routing.js`, exported as `@comforge/cli/routing`) | `publishedRouting` and `checkRouting` in `tooling/checks.ts`; `tooling/route.ts` prints the match | `validate routing`, `tests/repository/validators.test.ts`, `tests/repository/fixtures/routing-eval.json`; CI checks job; `.husky/pre-commit` |
| Routing extensions: skills and docs exist, every skill is reachable | none: repository-specific keys the published schema passes through unchecked | `checkRouting` in `tooling/checks.ts` | `validate routing` |
| The invariant to enforcement map | none: repository-specific | `tooling/enforcement.ts` (about 100 lines) | `validate enforcement`, `tests/repository/enforcement.test.ts` |
| Disclosure scan | none: the rules name this repository's private terms; it reuses the release scan's rule list (`tooling/release/mirror.ts`) | `tooling/disclosure.ts` | `validate disclosure`, `tests/repository/disclosure.test.ts`, `.husky/pre-commit` |
| Tool-call policy for agents | `comforge-hook` of `@comforge/cli@0.18.2` | `tooling/agent-hook.sh` (41 lines: pin comparison, fail closed, then runs the hook) | `tests/repository/agentHooks.test.ts` |
| Governed lifecycle: specification, verify, publish, recover from the write-ahead ledger, deliver, review | `@comforge/cli@0.18.2` with `@comforge/ledger@0.1.0` and `@comforge/github@0.7.0` | `tooling/dogfood.ts` drives the harness CLI against a synthetic GitHub; no tooling reads a ledger itself | `tests/repository/dogfood.test.ts` |
| Artifact exchange and verified read-back | `@comforge/artifacts@0.2.1`; `comforge artifacts` and `comforge artifact` of the CLI | none in tooling | [recipe 20](../recipes/20-artifact-exchange.md), run against the harness by `tests/docs/recipes.test.ts` |
| Skills, documentation links, the harness pins | none: repository-specific layout rules | `checkSkills`, `checkDocs`, `checkHarness` in `tooling/checks.ts` | `validate skills`, `validate docs`, `validate harness` |
| Governance entry points, immutable records and decisions, pin drift, file size, app and package isolation | `comforge hygiene validate` and `check` of `@comforge/cli@0.18.2` with `@comforge/validation@0.4.0` (rules `path-exists`, `protected-change`, `version-pin-consistency`, `import-restriction`, `large-file`) over `comforge.hygiene.json` | `checkHygiene` (`checkPolicy`) in `tooling/enforcement.ts`; `.husky/pre-commit` runs `hygiene check` | `validate hygiene`, `tests/repository/governancePolicies.test.ts`; CI checks job |
| Agent permissions, MCP endpoints, workflows, package scripts, verification commands, secrets, release records, local environment files | `comforge security validate` and `check` of the same versions (rules `agent-permissions`, `mcp-servers`, `workflows`, `package-manifest`, `json-change`, `instruction-signals`, `secrets`, `protected-path`) over `comforge.security.json` and `comforge.security-baseline.json` | `checkSecurity` (`checkPolicy`) in `tooling/enforcement.ts`; `.husky/pre-commit` runs `security check` | `validate security`, `tests/repository/governancePolicies.test.ts`; CI checks job (whole-tree state; the CI step against the trusted base is [staged](../reports/self-governance-001.md#staged-bootstrap)) |
| Subagent role policy, delegation contracts, ownership acceptance | none: the published `comforge-hook` judges governed operations, not which agent made a call; no published API reads `agent_type` | `tooling/agents/` (policy, hook entry, contract tool, ownership, session note; about 700 lines) | `tests/repository/roleGuard.test.ts` |

## Duplication audit

Each place where repository code and a pinned published API overlap, and what was done:

- **Routing: moved to the published module.** `tooling/checks.ts` and `tooling/route.ts` called
  the workspace candidate's routing source, while `comforge context` and the MCP server read
  `context/routing.json` with the published one. Both now load the harness module. Before the
  switch the two returned identical manifest issues and identical matches for all 51 evaluation
  tasks. `tests/repository/validators.test.ts` fails if either file imports the candidate source
  again.
- **Architecture policy: closed a gap with a published rule.** Without `manifest-integrity`, a
  domain whose root does not exist owned no files and passed. `comforge.architecture.json` now
  includes that rule, and `tests/repository/architecturePolicy.test.ts` has the failing case.
- **`checkBoundaries` overlaps `domain-dependencies`, and is kept.** The overlap is a package
  importing a sibling it may not, or `tooling/` and `tests/`. The rest has no published
  equivalent. `restricted-dependency` takes a deny-list of named packages and compares `bun:`
  specifiers as written, so "only `node:crypto` and `node:buffer`" cannot be expressed exactly.
  The engine does not read `package.json` dependencies. `benchmarks/` and `harness/` are ignored
  directories of the policy, so an import into them is not a domain edge; the hygiene rule
  `packages-self-contained` now refuses an import from package source into `harness/`, `apps/`,
  `benchmarks/` or `examples/`.
- **Identical documents overlap the hygiene rule `duplicate-content`, and are kept.** The
  published rule judges added files only, byte for byte, against siblings in the same directory.
  The knowledge check covers the whole corpus with whitespace normalised, plus titles and
  paragraphs. The hygiene policy does not use `duplicate-content`, for that reason.
- **Skills and links resemble `frontmatter-field`, `required-pattern` and
  `reference-integrity`, and are kept.** Those judge one field or pattern of added files, or
  path-shaped references. The skill index, the section list, the line limit and Markdown link
  resolution are not among them.
- **Hygiene drift found on adoption.** The first `hygiene validate` found this page's pin table
  one release behind `harness/package.json` for four packages; the table and the inline versions
  were corrected, and `version-pin-consistency` now fails on the next drift.
- **The disclosure scan is not secret scanning.** `comforge security` and the knowledge
  redaction look for credentials; the disclosure scan looks for this repository's private names
  and paths. Neither replaces the other.

## No circular bootstrap

Repository validation needs `bun install` and `bun run harness:install`, and no build of a
workspace package: the workspace packages export `src/`, and `bun run release:candidates plan`
reports published releases only. In a copy of the tracked files with only `bun install` run,
`validate routing`, `knowledge`, `architecture` and `demos` fail, naming
`bun run harness:install`, and the other 15 validators pass. After the harness install all 19 pass.

`validate reference` and `validate invented` read the candidates' contracts from source on
purpose: the reference documents the packages being released. The CI checks job installs the
harness before `bun run validate`, and a checkout made by `comforge start` runs both installs
(`checkout.provision` in `comforge.config.json`) before `comforge verify` runs the validators. Since routing moved, `.husky/pre-commit` needs the harness too, as
the agent hooks already did.

## Measured inventory

Re-measured for issue #107 (self-governance), December 2026:

- 24 validators in `tooling/validate.ts`; 6 need the harness (`routing`, `knowledge`,
  `architecture`, `demos`, `hygiene`, `security`).
- 152 indexed documents in 20 collections and 9 areas (`bun tooling/knowledge.ts`).
- 28 routing categories and 55 evaluation tasks.
- 24 skills; 39 disclosure exceptions, each with a reason.
- 62 rows in the [enforcement map](enforcement.md): 43 blocking, 19 advisory.

## Not verified here

- **The remote knowledge host.** `apps/knowledge-mcp` installs the published packages from its
  own lockfile ([decision 0009](../decisions/0009-remote-knowledge-on-workers.md)); this map covers
  the harness only. Recipe 17 runs a remote server against a synthetic repository.
- **A Codex session.** The hook script is tested with Codex-shaped events only; no real session
  started on the test machine ([agent clients](knowledge.md#agent-clients)). A real run needs a
  Codex version that supports the configured model, this project marked trusted, and the hook
  approved in Codex, since Codex runs project hooks only then.
