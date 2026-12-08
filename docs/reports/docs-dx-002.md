# Developer-first documentation (issue #101): audit, changes and evidence

Owner feedback said the recipes were hard to use, even after the TypeScript-first work. This
initiative restructures the developer documentation around tasks instead of features or reproduction
scripts. Every page now has one type (after Diátaxis) and one place in the navigation. Every guide
follows one template: a verb-led title, then prerequisites, numbered steps with real output,
verification, troubleshooting and next steps. The CI-executed recipes stay as reproductions,
each linked from the guide that owns its task. No URL moved and no anchor was lost.
Specification: issue #101. Base: `79d62f6`.

The work references these sources. No text or styling was copied from any of them.
- Mintlify, [How to write technical documentation](https://www.mintlify.com/library/how-to-write-technical-documentation):
  Diátaxis classes, audience paths, critical first tasks, answer-first and scannable pages, real
  examples, troubleshooting, and docs-as-code.
- Vercel, [Deploy from the CLI](https://vercel.com/docs/projects/deploy-from-cli) and
  [Getting started](https://vercel.com/docs/getting-started-with-vercel): a quick answer
  first, then numbered steps that pair each command with its context and an expected outcome, then follow-ups.

Raw evidence, in [`evidence/docs-dx-002/`](../../evidence/docs-dx-002/):

| File | What it is |
|---|---|
| [`inventory-before.json`](../../evidence/docs-dx-002/inventory-before.json) | `bun tooling/docs/inventory.ts --root <base worktree> --json` at `79d62f6` (schema v2) |
| [`inventory-after.json`](../../evidence/docs-dx-002/inventory-after.json) | the same at this change; adds each page's group, type and task from `docs/pages.json` |
| [`recipe-migration.json`](../../evidence/docs-dx-002/recipe-migration.json) | every recipe: its old URL and anchors, the decision, the canonical page, its interfaces, and its executed blocks before and after |

The raw walkthrough logs, the static-output reports and the screenshots are attached to the pull
request as commit-bound artifacts. They are not committed. Screenshots cover the before and after
builds at 390, 820 and 1440 px, in light and dark, with 15 routes each.

## 1. What was wrong (audit at the base)

The inventory covers 96 pages: everything under `docs/` except decisions, reports and
contributing, plus the 8 package READMEs.

- **No page types.** Guides, recipes, demos and concepts each explained, instructed and
  reproduced at once. The site's sidebar listed 15 directory sections (112 pages), with
  contributor reports and decisions beside the quickstart.
- **Guides had no shape.** None of the 15 tutorial or how-to pages had a prerequisites section. 9 of the 96 pages had one,
  all of them recipes. No guide had a troubleshooting section, and **no page showed a command's
  output** (0 output blocks). On the security guide the first command was at line 30; on
  the Codex page, at line 25.
- **One task told twice.** Recipe 12 carried the full SDK walk-through for lexical and hybrid
  retrieval, duplicating the guide. Task tables pointed readers at recipes first.
- **Stale versions.** These cited older releases than the published ones they run against:
  - recipes 05, 07, 12, 19 and 20;
  - the compatibility table (cli 0.16.0, mcp 0.10.0, validation 0.3.0, …);
  - the CLI reference ("security policy: not yet published");
  - the README's hook snippet and the tool-call enforcement concept (both `cli@0.17.0`).
- **Broken anchors on the site.** Nuxt Content prefixes a heading id that starts with a digit
  with `_`, so `2. Run it` is `#_2-run-it` on the site but `#2-run-it` on GitHub. 4 links in the
  base build pointed at ids that did not exist, among them recipe 19 and the recipes index into
  the security guide. The output check tested paths, not fragments, so it missed them.
- **Previous and next followed the alphabet** across unrelated sections
  (`queryCollectionItemSurroundings`).

The base totals repeat the historical PR95 figures exactly: 96 pages, 92 executed blocks,
13 heredoc scripts of 380 lines, 27 snippets and 30 titled blocks.

## 2. Information architecture

- **`docs/pages.json`**, the page manifest. Each of the 114 pages has a group, an optional
  sub-group, a type, a sidebar label and search synonyms. Each tutorial or how-to also names
  the task it owns, its audience and its interfaces.
- **Groups:** Get started · Guides · Integrations · Concepts · Reference · Resources (help, recipes,
  demos, benchmarks, case studies) · Project (contributing, decisions, reports).
- **Types:** 1 tutorial, 15 how-to, 17 reference, 12 explanation, 20 reproduction, 17 evidence,
  7 index and 1 project page in the inventory's scope. Decisions, reports and contributing pages
  are typed too.
- **Website** (`apps/website`):
  - The sidebar comes from the manifest. Sub-groups are native `<details>`, so they work
    without JavaScript; the one holding the current page starts open.
  - A breadcrumb (Docs › group › kind of page).
  - Previous and next only inside a declared sequence: Get started, the recipes, the decisions.
  - Search indexes synonyms, interfaces, and the error codes and commands a page names, and
    each result says its kind ("Guide · Guides").
  - Package-manager tabs (`npm | bun`) remember their choice separately from interface tabs.
- **URLs unchanged.** No file moved, so no redirect was needed. A renamed heading keeps its old
  anchor as `<a id>`, which the site renders as an empty `<span id>` in its own id form.
  `tests/docs/fixtures/doc-anchors.json` freezes all 702 anchors of the base. Two checks enforce
  them:
  - `validate pages` on the Markdown;
  - `check:output` on the built HTML, which now also requires every fragment link to land on an id.
- **Landing.** Four paths, as in the issue's wireframe: use with a coding agent, integrate the
  SDK, protect your repository, find and verify evidence. Each is one click to its guide, and
  the quickstart is one link in the first paragraph.

## 3. Editorial standard and migration

- **The contract** is in [`docs/contributing/writing.md#page-types`](../contributing/writing.md#page-types),
  extended there so that no second policy exists. It covers the type table and the
  tutorial/how-to template, and says output is real, anchors are a contract, and there is no
  copy-all with `--execute`.
- **Enforced** by `validate pages` (`tooling/docs/pages.ts`, `tests/docs/pages.test.ts`):
  - every page is listed once, with known vocabularies;
  - each task has exactly one owning page;
  - tutorials and how-tos have the required sections;
  - frozen anchors survive.

  It checks structure, not prose quality; the enforcement map says so.
- **Rewritten into the template:** 3 getting-started pages, 7 guides and 5 integrations.
- **New pages:**
  - [hybrid retrieval](../guides/hybrid-retrieval.md), split from recipe 12;
  - [the TypeScript SDK](../integrations/typescript.md), the "custom TypeScript app" integration from the issue.

| Measure (inventory scope) | Before | After |
|---|---|---|
| Pages | 96 | 98 |
| Pages with a prerequisites section | 9 | 25 |
| Pages with troubleshooting or errors | 21 | 37 |
| Output blocks (real, captured) | 0 | 72 |
| Code blocks with a filename | 30 | 127 |
| Snippets from tested examples | 27 | 34 |
| Executed recipe blocks | 92 | 92 |
| Heredoc scripts in recipes (CI reproductions) | 13 (380 lines) | 13 (380 lines) |

The first command or snippet appears earlier on 13 of the 14 pre-existing tutorial and how-to pages, and at line 9 on the 14th:

| Page | First code line, before → after | Lines, before → after |
|---|---|---|
| guides/secure-agent-changes | 30 → 9 | 286 → 425 |
| integrations/codex | 25 → 9 | 111 → 252 |
| integrations/opencode | 21 → 9 | 81 → 238 |
| integrations/generic | 18 → 9 | 73 → 181 |
| guides/exchange-artifacts | 16 → 7 | 138 → 288 |
| getting-started/quickstart-cli | 15 → 9 | 129 → 337 |

All 15 tutorial and how-to pages are in `inventory-after.json`. **Pages got longer**: they now carry
prerequisites, real output, verification and troubleshooting that the base lacked. Line count
is not reading time, and no reading time was measured.

**Recipes** ([`recipe-migration.json`](../../evidence/docs-dx-002/recipe-migration.json)):
- Recipe 12 is **split**. Lexical search and citation live in
  [find-decisions](../guides/find-decisions.md) (CLI, MCP and SDK); the adapter, budget
  and fallback live in [hybrid-retrieval](../guides/hybrid-retrieval.md) (SDK only).
  The recipe keeps all 8 executed blocks.
- 14 recipes are **retained** behind their guide, 3 of them marked contributor-only (10, 11, 16).
- 5 are **retained as the task page** for now (05, 07, 08, 14, 17), each pointing to its concept.
- Every recipe opens with a line naming its guide or concept. All 92 executed blocks and all
  anchors remain.
- Interface truth is preserved: owner signing is CLI-only, hybrid retrieval is SDK-only, there
  is no MCP security tool, and release governance is contributor tooling.

## 4. Code experience

- **Unchanged and reused:** filenames, interface tabs and collapsed long reproductions from
  PR95, and Nuxt UI's copy button. Output blocks render with an "output" header.
- **New tabs and components:** package-manager tabs (npm and bun), and the native `<details>`
  navigation. No new runtime dependency or component framework.
- **No pnpm or yarn.** Neither was available to verify, so the docs offer neither.
- **SDK code comes only from snippets** of `examples/typescript` (`validate snippets`). Shell
  output was captured from the published packages: cli 0.18.2, mcp 0.12.2, knowledge 0.1.2,
  validation 0.4.0, artifacts 0.2.1.

## 5. Walkthroughs

These are **agent walkthroughs**: an AI agent ran each one, in clean temporary repositories
with the published packages, on macOS with Node.js 26.3.0, npm 11.16.0 and Bun 1.4.1. They are
not tests with people. No external developer tested these pages, and no adoption is claimed.
"Clicks" counts navigation actions from `/docs`.

| Task | Clicks | Time to first useful output | Result and limits |
|---|---|---|---|
| 1. First success (quickstart, steps 1–5 as written) | 1 | install 3.0 s on an empty npm cache; first search 0.9 s; 6.4 s in all | top hit with its section and `committed: true`; `init` without an `origin` exits 1 and writes nothing |
| 2. Set up a coding agent (least privilege first) | 2 | install 2.2 s; `agent install` plan 0.37 s; server tool listing 0.25 s | four skills plus `.mcp.json`; 4 knowledge tools. Hook writes and client-side steps were not run (see limits) |
| 3. Search and retrieve committed evidence | 1 | install 4.0 s; search 1.0 s | section read of 100 bytes; an uncommitted edit is found with `committed: false` |
| 4. Validate a policy and see a change rejected | 1 | `security check` 0.34 s; `architecture validate` 0.75 s | blocked with 3 findings, a relaxed policy still blocked, the fix passes; a missing `ts-morph` gives `incomplete`, exit 4 |
| 5a. Verified artifact (SDK) | 1 | `npm install` 0.95 s; run 0.14 s | output byte-identical to the expected output on Node.js and Bun; `artifacts inspect` digest equals the SDK manifest |
| 5b. First governed workflow | 1 | `init --governed` 0.46 s | against the synthetic GitHub: `spec publish`, `start`, `verify` and `deliver` all complete, tampering is caught |
| SDK integration | 2 | install 0.7 s (warm cache); typecheck 1.5 s; run 0.9 s | Bun output identical to the expected output |

Recipes 01, 02, 04, 05, 06, 13, 18, 19 and 20 were also run individually with the runner, and
all passed.

## 6. Website output and accessibility

| | Before (`79d62f6`) | After |
|---|---|---|
| HTML pages | 128 | 130 |
| Client JavaScript, gzip | 551,714 B | 551,228 B |
| Largest chunk, gzip | 183,468 B | 183,383 B |
| Search index, gzip (budget 90,000) | 80,988 B | 84,856 B |
| Homepage document, gzip (budget 14,400) | 14,266 B | 14,239 B |
| Fragment links checked / frozen anchors checked | not checked | 66 / 702 |

- **Suite:** all 134 Playwright tests pass on desktop (1440) and mobile (Pixel 7). They include
  axe WCAG 2.2 A/AA in both themes, keyboard tabs, copy bytes, no-JS navigation and anchor compatibility.
- **New e2e tests** (`docs-nav.spec.ts`, plus one in `docs-code.spec.ts`): manifest order, the
  current page, sub-group disclosure, breadcrumb, sequence-only previous and next, synonym search,
  old anchors, the tree without JavaScript, and package-manager tabs that don't switch an interface tab.
- **Fixed on the way:** axe flagged the first rendering of kept anchors (`<a id>` became an
  unnamed button), which is now an empty `<span id>`.

## 7. CI and governance

- **Changed paths:** `docs/**`, `apps/website/**`, `tooling/docs/**` and `tooling/validate.ts`,
  `tests/docs/**`, `skills/`, `context/`, `CLAUDE.md`, `README.md` and `evidence/`.
- **No package file changed**, so no release intent is needed. Package READMEs were not edited:
  they ship in tarballs.
- **New validator:** `validate pages`, added to the [enforcement map](../contributing/enforcement.md).
- **Routing and guidance:** routing and the contributor-documentation skill now name the page
  types, the template and the anchor rule.
- **The site's source list** already covers `docs/**`, so the website job runs for a docs-only
  change, as before.
- **CI impact of this change** (`bun tooling/ci/impact.ts --event pull_request --base 79d62f6 --head <head>`):
  broad, so every job runs. 78 changed paths, of which 7 are shared (`tests/`, `tooling/docs/`);
  the classifier narrows nothing it cannot prove. The classifier itself is unchanged.
  `tooling/docs/inventory.ts` imports the site's pure route function; it is now declared in the
  isolation test, because no CI job runs it.

## 8. Limits and open items

- **The hook stopped some writes.** This repository's own tool-call hook (fail-closed) denied
  writing agent hook configuration and pushing, even to local scratch remotes. Those steps were not
  run here; the pages show their real dry-run plans. The Claude Code hook output is quoted from
  the CI-recorded demo.
- **Client-side steps were not run:** approving the server in Claude Code, Codex trust and
  review, `codex mcp list`, `opencode mcp list`. Their wording comes from the earlier pages and
  the CLI's own `next` text.
- **For the owner:** the integrations index says Codex hook review was "by Codex's test flag, not
  the interactive review". The Codex page reports a session with normal trust and owner review.
  Both statements are kept as they were.
- **Not re-verified, kept as written:**
  - the security evidence numbers (29 scenarios);
  - the `gh` 2.99.0 requirement and the client-behaviour table for artifacts;
  - "19 lifecycle and evidence tools", checked only by arithmetic from offline counts (13 + 6 GitHub reads).
- **No pages moved, so no redirect file was needed.** Cloudflare routing is therefore unchanged.
- **Package READMEs:** stale wording in shipped tarballs needs a release, which this initiative
  does not make.
