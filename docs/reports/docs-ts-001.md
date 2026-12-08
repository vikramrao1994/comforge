# TypeScript-first recipes (issue #92): audit and evidence

The developer documentation presented the TypeScript SDK through shell heredocs that wrote `.mjs`
files into temporary directories. This initiative adds native TypeScript examples, run in CI
against the published packages, and makes them the source of every SDK snippet in the docs. The
CLI and MCP paths stay, labelled as what they are. Specification: issue #92.

Raw evidence, in [`evidence/docs-ts-001/`](../../evidence/docs-ts-001/):

| File | What it is |
|---|---|
| [`inventory-before.json`](../../evidence/docs-ts-001/inventory-before.json) | `bun tooling/docs/inventory.ts --json` at base `eec76ea` |
| [`inventory-after.json`](../../evidence/docs-ts-001/inventory-after.json) | the same at this change's head |
| [`examples.json`](../../evidence/docs-ts-001/examples.json) | `bun tooling/docs/examples.ts --json`: each example installed from npm, type-checked, run on Node and Bun |

The screenshots (before and after, desktop and mobile, light and dark) are attached to the pull
request as commit-bound artifacts, not committed.

## 1. Inventory and interface truth

### Baseline (base `eec76ea`)

The inventory covers 96 pages: every page under `docs/` except decisions, reports and
contributing, plus the 8 package READMEs.

| Measure | Before | After |
|---|---|---|
| Pages with SDK (`@comforge/*` import) code | 17 | 21 |
| Pages that write a script through a shell heredoc | 8 | 8 (kept as CI reproductions; see the migration map) |
| Heredoc-generated scripts, lines | 13, 380 | 13, 380 |
| Snippets taken from a tested example | 0 | 27 |
| Code blocks that show a filename | 0 | 30 |
| Executable recipe blocks (`sh recipe`) | 92 | 92 |
| Runnable TypeScript example projects | 0 | 8 |

The classification is lexical (`tooling/docs/inventory.ts` says how). The interface of each
recipe is in the new **Interface** column of [`docs/recipes/README.md`](../recipes/README.md).

### What was wrong

- **SDK code was shell-generated.** Eight recipes showed SDK usage as `cat > "$WORK/x.mjs" <<'EOF'`
  blocks: plain JavaScript with no types, no filename, and synthetic fixture plumbing (`$ROOT`,
  `$WORK`, `process.env`) mixed into the integration code. Recipe 12 alone had 152 such lines, the
  page in the owner's screenshot.
- **The secure-agent-changes guide was CLI-only.** `runSecurity` has been public since
  `@comforge/validation` 0.3.0, but the guide never mentioned it.
- **Parity was implied, never stated.** No page said which interfaces support a task. The security
  check has no MCP tool. Hybrid retrieval exists only in the SDK. Owner signing is a CLI workflow.
- **No snippet was tested as shown.** Docs code was either a recipe (tested, but in shell) or
  hand-written (untested).
- **No filenames and no tabs.** Code blocks had no titles. The site already provided copy buttons
  (Nuxt UI) and horizontal scrolling (`.prose-content pre`).
- **Existing examples are conformance programs.** `examples/<package>-consumer` exercise every
  branch of a package (the knowledge consumer is over 1,000 lines). They are release evidence, not
  something a developer copies.

### Published API verified

Every import was checked against the export maps and declarations of the published tarballs,
installed into a clean consumer outside the workspace: core 0.3.0, github 0.7.0, ledger 0.1.0,
knowledge 0.1.1, validation 0.4.0, artifacts 0.2.0, cli 0.18.0 and mcp 0.12.0. All need Node ≥ 22
or Bun ≥ 1.4; the examples require Node ≥ 22.18 for type stripping. The workspace versions equal
the published ones. `tooling/docs/examples.ts` refuses an import that is not a public export.

## 2. Information architecture

- **Recipe template for SDK tasks.** Each SDK page opens with **In TypeScript**:
  - the outcome;
  - the complete project, its exact package versions and runtime, and how CI tests it;
  - the integration code as snippets, with fixtures kept out.

  It then says what the `sh recipe` steps below are: the CI-executed reproduction, not the code to
  copy. Prerequisites, errors, side effects and cleanup stay where the recipe checker requires
  them.
- **Interfaces stated, tabs only where equivalent.** The guide has an interface table, and the
  recipes index has an Interface column. A `code-group: TypeScript | CLI` marker comment becomes Nuxt UI
  tabs on the site (arrow keys move between tabs, every panel stays in the page) and stays
  readable on GitHub. The reader's choice is remembered across pages (`sync="interface"`), and the
  order is fixed: TypeScript, CLI, MCP. The secure-agent-changes guide is the one place two
  interfaces really do the same thing: `runSecurity` and `security check`.
- **Long reproduction scripts are collapsed on the site.** A shell block over 30 lines is wrapped
  in `::code-collapse`. The full text stays in the page for copy and search.
- **Filenames.** A snippet's info string carries its path relative to the example
  (`ts [src/check.ts]`). Code icons map to the lucide set the site already bundles, so there is no
  new dependency and no runtime icon fetch.
- **Routes unchanged.** No page moved, so no redirect was needed. Anchors are the existing headings.

## 3. Executable TypeScript examples

`examples/typescript/` contains eight examples. Each one:

- is a minimal consumer: exact pins, a strict `tsconfig`, and native `.ts` sources run by Node
  type stripping or by Bun;
- separates the code you reuse (`check.ts`, `knowledge.ts`, `exchange.ts`, …) from a labelled
  synthetic fixture.

| Example | Packages | Shows |
|---|---|---|
| secure-agent-workflow | validation 0.4.0 | `runSecurity` against a trusted base: a weakening change blocked, the fix passing |
| architecture-validation | validation 0.4.0, ts-morph 28.0.0 | a layer rule, a violation with its remediation, the fix |
| engineering-knowledge | knowledge 0.1.1 | index, search, citations, committed-evidence check, freshness |
| hybrid-retrieval | knowledge 0.1.1 | a typed provider adapter, the budget, hybrid search, lexical fallback |
| artifact-exchange | artifacts 0.2.0 | plan, attach, list, verified read, tampered bytes refused |
| durable-ledger | ledger 0.1.0 | intent, then send, then settle; crash recovery without resending; compare-and-swap race (file and SQLite) |
| lifecycle-governance | core 0.3.0 | lifecycle decisions; separate owner and agent keys generated in memory; scoped, tampered and expired grants |
| mcp-host | mcp 0.12.0, cli 0.18.0, knowledge 0.1.1 | `createHttpHandler` behind your authentication; read-only principal; in-process, no port |

Security properties:

- No example reads a credential, opens a network connection beyond the npm install, pushes,
  merges or publishes.
- Keys exist only in memory.
- Tokens in fixtures are obviously synthetic.

Result ([`examples.json`](../../evidence/docs-ts-001/examples.json)): all 8 pass the npm install, `tsc --noEmit` and the Node
and Bun runs with byte-identical output.

## 4. Single source of truth

- A `snippet: examples/typescript/<name>/<file>#<region>` marker comment above a fenced block. `bun run
  docs:snippets` writes the region in, and `validate snippets` fails on drift, a missing region or
  a source outside `examples/`.
- `validate examples` (offline) checks the following. The run then checks the same against the
  real tarballs.
  - Every import is `node:`, a file of the example, or a public export of a declared `@comforge/*`
    package.
  - Pins are exact and equal the released version.
  - A runtime dependency is a Comforge package or a peer one declares.
  - Regions balance.
  - The expected output has no machine paths.
- Package READMEs were not changed. They ship in the tarballs, so a change needs a release, and
  this initiative makes none. See section 7.

## 5. CI

- **A new impact category, `examples` (`examples/typescript/**`).** Previously all of `examples/`
  was `shared`, so an example change ran the whole matrix. Now an example change runs:
  - the repository suites;
  - the new `examples` job (install from npm, typecheck, Node and Bun);
  - the governance job (`validate examples snippets`).

  No package suite, rehearsal, second-user job or website build runs for it. A package change does
  not run the examples, because they cannot see the workspace. Broad changes run everything as
  before.
- **Isolation proof** (`tests/ci/impact.test.ts`, "examples are isolated"):
  - no file under `packages/` or `tests/<package>/` reads `examples/typescript`;
  - every example pin is exact.
- **The gate holds the new job to the decision** (`tests/ci/gate.test.ts`):
  - it may not be skipped where it was decided;
  - it may not run where it was routed off.

  It is not a required check. The ruleset is unchanged.
- **Docs pages with snippets are `docs` paths, as before.** They rebuild the site and run the
  repository suites.

## 6. Accessibility and performance

- **New e2e tests** (`apps/website/tests/e2e/docs-code.spec.ts`):
  - interface tabs are labelled by interface and file, switch with the arrow keys, and remember
    the choice across a reload and across groups;
  - a TypeScript snippet is highlighted as `language-ts`, keeps `white-space: pre`, and copies
    verbatim through its copy button;
  - a standalone snippet shows its filename;
  - a long script is collapsed, complete in the DOM, and expands and collapses;
  - the TypeScript section precedes the shell reproduction.
- **axe (WCAG 2.2 A/AA):** the secure-agent-changes guide and recipe 12 were added to the
  accessibility routes. Both pass in light and dark.
- **Full website suite:** 122 passed (desktop and mobile), plus sync check, design rules, unit
  tests, typecheck and the output check.
- **Bundle:** 127 pages, JS 551,061 B gzip (largest chunk 183,454 B), homepage document 14,264 B
  gzip, all within the output check's budgets. No dependency was added.

## 7. Findings: SDK gaps and stale published text

These are reported, not fixed: each needs a package change and a release, which this
specification excludes.

1. **The `@comforge/validation` 0.4.0 README is stale.** It says the security engine is "In the
   source, not yet published (planned for 0.3.0)", but it is published and works (this
   initiative's example runs it).
2. **No input type for an architecture policy.** `ArchitecturePolicy` is the schema's output
   type, so a policy written in TypeScript must spell out every default to type-check. The example
   uses a plain object and runtime validation. A `z.input` export would fix it.
3. **The `@comforge/mcp` 0.12.0 declarations need the DOM lib.** With `skipLibCheck: false` they
   fail on Node types alone (`HeadersInit` in `@modelcontextprotocol/sdk`'s
   `shared/transport.d.ts`). The README's compatibility section does not say so; the example's
   tsconfig adds `"DOM"` and explains why.
4. **No in-process MCP client.** The only public path is `handler.handle(Request)`, so the example
   carries a 50-line JSON-RPC client labelled example-only.
5. **No public fetch-level GitHub fake for `@comforge/artifacts`.** Recipe 20's SDK section relies
   on the package's internal test fake, so it cannot run outside this repository. The example
   instead replaces the issue thread and uses `createLocalProvider`.
6. **A stale version constant.** `@comforge/knowledge` 0.1.1 exports `KNOWLEDGE_VERSION = "0.1.0"`.
7. **The embedder model label is not enforced.** The declarations say the embedder "must be"
   `text-embedding-3-small`, but any `model` label is accepted.
8. **Interface gaps (by design, now stated on the pages):**
   - the security check has no MCP tool (it runs through `comforge_verify` when configured);
   - hybrid retrieval is SDK-only;
   - owner signing is CLI-only;
   - the ledger has no lease, so it is safe for one sender at a time.

## 8. Migration map

| Page | Before | After |
|---|---|---|
| `docs/guides/secure-agent-changes.md` | CLI only | interface table, owner and agent roles, TypeScript and CLI tabs (install and check), `runSecurity` call, expected output from the example; CLI modes kept |
| `docs/recipes/12-knowledge-retrieval.md` | 4 heredoc `.mjs` (152 lines) first | **In TypeScript** first (6 snippets); heredocs kept as the CI reproduction, collapsed on the site |
| `docs/recipes/20-artifact-exchange.md` | heredoc `.mjs` SDK section | **In TypeScript** (4 snippets); SDK reproduction against the fetch-level fake kept |
| `docs/recipes/08-file-and-sqlite-persistence.md` | 2 heredoc `.mjs` | **In TypeScript** (3 snippets); reproduction kept |
| `docs/recipes/05-owner-grants.md` | CLI, heredoc helper | **In TypeScript** (core decisions and grant verification, 2 snippets; the owner's signing code is linked, not shown); signing a real grant stays CLI |
| `docs/recipes/07-embedded-host-services.md`, `17-remote-http-mcp.md` | heredoc host programs | **In TypeScript** (mcp-host example); reproductions kept |
| `docs/guides/enforce-architecture.md`, `find-decisions.md`, `exchange-artifacts.md` | CLI | **In TypeScript** sections from the examples |
| `docs/recipes/19-secure-agent-changes.md` | CLI | marked as the CLI reproduction, links the TypeScript path |
| `docs/recipes/README.md` | — | Interface column; what each interface does and does not do; the examples |
| `docs/recipes/02`, `15` | small heredocs (MCP client config) | unchanged: MCP setup, not SDK use |
| `docs/demos/*` | recorded transcripts | unchanged: re-recorded only by `validate demos` |

## 9. Research: TypeScript library documentation

The pages listed below were read on 2026-12-07. We took principles from them, not content.

- Zod: <https://zod.dev/>, <https://zod.dev/api>
  - Requirements are exact and tested ("TypeScript v5.5 and later", `strict` required).
  - Variant tabs appear only where a variant exists.
- TanStack Query:
  <https://tanstack.com/query/latest/docs/framework/react/overview>,
  <https://tanstack.com/query/latest/docs/framework/vue/guides/queries>,
  <https://tanstack.com/query/latest/docs/framework/react/installation>
  - The interface is in the URL.
  - Docs link to real example directories that are run.
- tRPC: <https://trpc.io/docs/quickstart>, <https://trpc.io/docs/server/adapters>,
  <https://trpc.io/docs/example-apps>
  - Code blocks are titled with file paths, and the complete file is a click away.
  - Each adapter has its own page, with tabs only for interchangeable choices.
- Drizzle: <https://orm.drizzle.team/docs/get-started/postgresql-new>,
  <https://orm.drizzle.team/docs/connect-overview>
  - Numbered steps end in a runnable file with an observable result.

Applied here:

- Outcome first.
- Exact tested versions and runtimes on every SDK section.
- File-path titles.
- Fragments in the page, with the complete project linked.
- Every snippet backed by a CI-run directory.
- Tabs only for equivalent interfaces, with gaps stated in words.
- The heading anchor is the stable URL.

## Limitations

- The examples run against the **published** packages only. A candidate (unreleased) package is not
  tested by them; `examples/<package>-consumer` remain the candidate's tests.
- **The heredoc reproductions are still on the pages.** They are the CI evidence that the shell
  flow works, so they were demoted, not deleted. Retiring one would need its expectations moved
  into an example first.
- **Tab memory is per browser** (local storage) and keyed by tab position. That is why the order is
  fixed.
- **The inventory's interface classification is lexical.** The recipes index column was reviewed
  by hand.
