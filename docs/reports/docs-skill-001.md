# Docs skill 001: one technical-writing skill, its adoption, Mermaid integration and recorded homepage proof (issue #145)

The repository had a documentation skill that listed page conventions but no editorial
procedure, an open Mermaid rendering pull request (#136) whose CI was failing, a docs corpus with
stale release labels and a thin trust page, and a homepage whose four layer chapters showed only
generic schematics. This initiative consolidates one writing skill, integrates #136 on current
`main` with its CI failure's root cause fixed, applies the skill to the highest-priority pages,
and gives each homepage layer its recorded CLI output. Specification: issue #145 and its owner
scope revision. Base: `005a8a8`. Tested head: the head this report is committed in.

**State: implemented, not deployed.** Nothing was merged, released or deployed; #133 and #136
stay open for the owner.

## Sources

External guides were read as evidence for the skill, never as authority. Ideas were adopted in
our own words; no prose or script was copied. All seven were reachable on 2026-12-13.

| Source | Revision | License | Adopted (our wording) |
|---|---|---|---|
| vercel-labs/writing-guidelines | `83e2316` | MIT | one job per page; define a term at first use; replace vague quantities with a figure; say what each code block does; visibly fake placeholders |
| wondelai/skills, technical-documentation | `436074a` | MIT (adapts Google's guide, CC BY 4.0) | verify every fact against the code before style; a wrong fact blocks shipping whatever the style score; condition before instruction |
| mblode/agent-skills, ghostwriter | `33b3d82` | MIT | never strengthen a claim in an edit ("may" stays "may"); errors as message, cause, fix; run examples in a clean shell |
| Google Technical Writing One and Two (overview pages) | pages updated 2025-03-28 and 2025-08-21 | text CC BY 4.0 | name the audience and what it knows; key points first; consistent terms |
| Diátaxis | `957c09c` (source repository) | CC BY-SA 4.0 | the four forms and the compass: a page that is hard to write usually mixes two (ideas only: copying would make ours share-alike) |
| anthropics/skills, doc-coauthoring | `c82f95b` | no license file | reader testing: a fresh agent with only the page answers real questions (ideas only) |
| blader/humanizer | `a7d8ee0` | MIT | protect claims, numbers, limits and code from editing; compare the result with the original |

Not adopted, deliberately: curly quotes and ellipsis characters (they break copied commands),
blanket word-swap lists that would rewrite exact CLI or protocol terms, "AI tell" pattern
deletion that can remove real security contrasts ("X does not authorize Y"), humanizer's
permission to add facts no source contains, and any invented numeric style score.

## The skill and its routing

`skills/contributor-documentation` is replaced by
[`contributor-technical-writing`](../../skills/contributor-technical-writing/SKILL.md), 111 lines,
schema-valid (`bun run validate skills`). One writing authority; the
[writing guide](../contributing/writing.md) stays canonical for conventions and gained four rules
(claim strength, condition first, errors as symptom, cause and fix; placeholders) and an
[applying this guide](../contributing/writing.md#applying-this-guide) section.

| Responsibility | Before | After |
|---|---|---|
| Page types, `pages.json`, guide template, anchors, snippets, recipes, generated reference commands, release labels | `contributor-documentation` (rules only) | `contributor-technical-writing` (same rules, kept) |
| Editorial workflow: reader and task, audit with file:line, claim map, draft, editorial pass, reader review, handback | nowhere | `contributor-technical-writing` |
| Client-support wording (registration, live session, nothing) | writing guide, one line | writing guide and the skill's house rules |
| Knowledge collections, release records, security policy, site components | other skills (unchanged) | named as not this skill's, with the owner |
| Mermaid authoring | writing guide (from #136) | unchanged; the skill points to it |

Discovery is unchanged: `.claude/skills` and `.agents/skills` are links to `skills/`, so Claude
Code, Codex and OpenCode see the renamed directory; no runtime or plugin was added. Routing
(`context/routing.json`, category `docs-and-skills`) gains writing triggers (`technical writing`,
`editorial`, `copy edit`, `prose`, `writing style`, `tutorial`, `api reference`), and the routing
evaluation six cases: a how-to rewrite, an editorial audit, a README edit, an API reference
introduction, benchmark copy, and one negative (a ledger bug routes to `consumer-recovery`). Every
existing case still routes as before (`bun run validate routing`).

Prose tooling (Vale, markdownlint) was considered and not added: the repository's own checks
already cover the mechanical parts (pages, links, versions, excerpts, recipes, benchmarks), and a
subjective style score would be a new blocking dependency the issue rules out.

## PR #136 integration

Origin: PR #136, head `f84bb54` on base `fc77d22` (57 files, two commits). Integrated by
`git cherry-pick -x` of both commits, as [adopting existing work](../getting-started/existing-repository.md#or-carry-the-work-over-instead)
prescribes; each commit carries `(cherry picked from commit …)`, an `Origin-Ticket:` trailer
naming #133's ticket, and this initiative's ticket. Two conflicts with `main` were
resolved by hand: the search excerpt keeps `main`'s 2,300-character budget (#136 had 2,400), and
the reports index keeps both lists. The canonical rendering report stays
[docs-rendering-001](docs-rendering-001.md); this report does not repeat it.

**Why #136's CI failed.** Not the change: the website job's `bunx playwright install --with-deps
chromium` failed with `E: Unable to locate package fonts-unifont` (and six other font packages)
on runner image `ubuntu-26.04` version `20261207.23.1`, whose apt configuration reached only
`packages.microsoft.com`, never the Ubuntu archive. `main`'s last green run had image
`20261129.15.1`, where the same step worked. The CI gate failed only because the website job did.
Fix: the job installs the pinned Chromium without apt, and runs `playwright install-deps` only
when a launch probe fails, with a warning (`.github/workflows/ci.yml`; asserted in
`tests/release/workflowPolicy.test.ts`). It was not verified on GitHub's runners before this
report; the pull request's CI run is the check.

**After merging with `main`.** The repository-policy diagram's source had changed on `main`, so
its assets were stale (`sync:check` named both): re-rendered with the pinned renderer; the other
twelve assets re-rendered byte-identical on macOS.

**Audit of the approach** (kept: static SVG at author time, no Mermaid or browser in the site
build or on Cloudflare):

- *Content authenticity.* The digest in an asset's name says which source it claims; nothing
  checked that its bytes were that source's rendering. New: `bun run diagrams:check` re-renders
  offline and compares each committed SVG with its rendering. Byte equality across operating
  systems is impossible (Arial on macOS, Liberation Sans in Linux: measured in the
  `mcr.microsoft.com/playwright:v1.65.2-noble` container, every asset differed, by at most 4 px of
  layout, with identical structure, text and colours). The check therefore requires everything to
  match exactly except the numbers of layout attributes, which may move up to 8 px; a changed
  label, colour, element or attribute fails (`compareRenderings`, unit-tested). CI runs it after
  the browser step. Measured: 0 px on macOS, 4 px in the Linux container.
- *Sanitizer robustness.* The allowlist checked raw text, but XML decodes character references
  before CSS reads a value, so `style="fill:&#117;rl(https://…)"` or `@&#105;mport` passed while
  meaning `url(…)` and `@import`. Fixed: values and `<style>` text are decoded first, and named
  entities other than XML's five, unterminated and out-of-range references are refused; eight new
  malicious-input cases. Impact before the fix was limited (an SVG in `<img>` cannot fetch), but
  the check was wrong.
- Theme selection, no-JavaScript fallback, wide-diagram scrolling, accessible descriptions and
  the Markdown parity guards are as #136 tested them; its e2e suite runs unchanged over all nine
  diagrams now in the docs (two added here).

## Corpus inventory and what changed

A read-only audit classified 70 human-facing pages and the site copy (generated inventories,
reports, decisions and recorded output excluded). The highest-impact findings, and what this
initiative did with each:

| Finding | Priority | Outcome |
|---|---|---|
| Homepage client strip said "enforcing hook" for every client; Cursor is untested and Claude Code verified for registration only ([integrations](../integrations/README.md#what-was-verified)) | high | changed: each client shows its verification level; unit test ties the labels to the integrations table |
| The trust page (32 lines) is linked from the README, the site and every integration, but opened with unexplained terms and never said what "trusted" means | high | changed: rewritten around who decides a write and what is trusted, with a diagram of the onboarding states read from `packages/cli/src/diagnostics.ts` |
| Troubleshooting: one 27-row table across unrelated areas, one cell of ~100 words | high | changed: same rows grouped by what the reader was doing; the `stale` row became a short section |
| Ledger states written as inline arrows | medium | changed: state diagram from `packages/github/src/writer.ts` |
| "Published" labels naming old releases: validation 0.6.0, cli 0.19.0, mcp 0.13.0, ledger 0.1.0 | medium | changed in [architecture](../concepts/architecture.md), [compatibility](../reference/compatibility.md) and the [TypeScript integration](../integrations/typescript.md), checked against `releases/records/` and the examples' pins |
| MCP quickstart's first block writes without a preview | medium | changed: preview line first |
| Cursor page said it uses "the configuration shape Cursor documents" (nothing in the repository supports it) | medium | changed: says no Cursor session was run |
| "Tested with" pins of 0.18.2 in about 12 guides and integration pages | medium | deferred: each pin states which version the page's recorded output came from; changing it needs a re-run, not an edit |
| README hook demo installs cli 0.18.2 while the README says setup needs 0.20.0+ | high | deferred to the owner: re-recording it needs `agent install --hooks --write`, which this repository's own hook reserves for the owner (refused here, correctly) |
| `secure-agent-changes` (522 lines) buries policy relaxation; `concepts/test-driven-development` (460 lines) embeds a how-to | medium | deferred: splitting moves task ownership and anchors across pages; a change of its own |
| Cursor page launches with `npx comforge-mcp` and omits `--offline`, unlike the MCP quickstart's entry | medium | deferred: the page's recorded check would need a re-run |

Every other page was reviewed at least at heading and first-screen level and left unchanged: no
material issue was found, or the fix needs a re-run (see limits). No generated inventory,
historical report or recorded output was edited.

### Before and after

The trust page, first screen.

Before:

> | `security.authorization` | Who decides a write | … Choose `owner-grant` when an agent, not a
> person, runs the commands — and keep the signing key out of the agent's reach …

After:

> An agent can edit any file in its checkout, including the file that says what it may do. So
> Comforge never takes its rules from the checkout: it reads them from your base branch as
> merged, and it decides every GitHub write it makes in code, before the request is sent.

The homepage client strip: "Claude Code · skills, MCP, enforcing hook" became "Claude Code ·
skills, MCP, hook · registration"; "Cursor · MCP" became "Cursor · MCP · untested".

## Homepage: recorded output beside each schematic

The four layer chapters already alternate an explanation and a three-step schematic
(`CapabilityList`, `MechanismFlow`). Each now has a **Show the recorded output** control that
opens what the published CLI printed for that task: a cited knowledge search, the hook's denial
of a direct `git push`, an artifact refused as `verified=false (integrity)`, and a lost write left
`indeterminate` by `recover`. The text is copied at build time by `scripts/sync.ts` from the
`text [output]` block of the guide that owns the task (`lib/traces.ts`): exactly one block must
match, the command must appear on the same page, and `sync:check` fails when the guide changes
and the copy does not. Nothing is typed by hand, and the panel is labelled "Recorded output · not
a simulation"; the schematics stay labelled "(schematic)".

`RecordedOutput` is client-only and lazy: closed by default, no autoplay, 240 ms state token,
`aria-expanded` and keyboard tested; without JavaScript the schematic and its guide link remain.
Validation and the workflow keep their existing demos (`ValidationDemo`, `FlagshipWorkflow`); the
hero, ambient scene, the eight capabilities, anchors and setup call to action are unchanged. The
issue's storyboard and mockups were used as input; they showed the structure the page already
has, so the change is the recorded proof, not a re-layout. Ownership is recorded in the
[frontend guide](../contributing/website-frontend.md#homepage).

## Measurements

Before: `005a8a8` with #136 integrated, before any page change; after: this head. Local
`bun run generate` and `check:output`; page heights from the existing composition capture
(`tests/e2e/screenshots.spec.ts`, light, reduced motion).

| | Before | After | Budget |
|---|---|---|---|
| Homepage document, gzip | 14,358 B | 14,382 B | 14,400 B |
| JavaScript, gzip (all chunks) | 605,164 B | 607,511 B | unchanged check |
| Search index, gzip | not measured separately | 96,358 B | 105,000 B |
| Pages / frozen anchors | 153 / 702 | 154 / 702 | no anchor dropped |
| Diagrams | 7 | 9 | |
| Generated site files | 150 | 152 (`data/traces.json`, the new report) | |
| Homepage height at 1440 / 390 px | 7,373 / 11,208 px | 7,560 / 11,492 px | no horizontal overflow at 320–1440 |

The homepage document stayed within its budget by removing words, not by raising it: three
sentences were tightened (one repeated the hero's "no GitHub credential, no configuration") and a
redundant heading link was dropped (each client links to its own page). LCP and CLS were not
measured.

**Search index.** With this report and the longer pages added, the index reached 105,632 B, over
its 105,000 B budget. Rather than raise the budget or cut every page, a historical report now
contributes its first 1,200 characters instead of 2,300 (title and every heading still indexed);
task pages keep 2,300 (`excerptLength` in `scripts/sync.ts`, tested). A spot check of ten
queries against the built index found the owning page for owner-grant, indeterminate, awaiting
owner authorization, stale cleanup, Mermaid and technical writing; misses were terms deep in a
page beyond its excerpt, as before this change. The troubleshooting page's manifest keywords
gained the client and recovery terms whose rows sit past its excerpt.

## Blind assessment

The rubric, questions and answer keys were frozen before any reader ran (SHA-256 `5f081b2b…`,
in `evidence/docs-skill-001/`). Readers were Claude Haiku subagents with only one page each, no
label, no rationale; the skill trial used Sonnet `repository-explorer` subagents and a blind judge
of the same kind. Subscription subagents only; no paid API.

**Reader trial** (one reader per page version; score 0–2 per question, H = hallucinations):

| Page | Before | After |
|---|---|---|
| Authorization and trust (4 questions) | 7/8, H 0 | 8/8, H 0 |
| Troubleshooting (4) | 8/8, H 0 | 8/8, H 0 |
| Persistence and reconciliation (3) | 4/6, H 0 | 6/6, H 0 |

The trust reader on the old page could not say what still works without an authorization mode;
on the new page it could. The troubleshooting regrouping changed nothing these questions measure.
One reader of the new trust page found a real defect (state names spelled with underscores in the
diagram, hyphens in the text), fixed before this report. One troubleshooting reader called a tool
outside its single-file scope; its answers did not depend on it.

**Skill trial** (the old and the new skill each guided one author auditing
`docs/integrations/cursor.md`; a blind judge verified every claim against the repository):

| | Old skill | New skill |
|---|---|---|
| Accuracy / concreteness / term preservation / usefulness (1–5) | 5 / 5 / 4 / 4 | 3 / 4 / 4 / 3 |
| Contradicted claims | 0 | 0 |
| Unsupported or unverified claims | 2 | 4 |

**The judge preferred the old skill's audit.** It found the two behaviour gaps (the launch command
and the missing `--offline`); the new skill's audit found the unsupported "Cursor documents" claim
and kept its limits explicit, but spent most items on wording and layout. After the trial the
skill's claim-map step gained one rule: compare each command and configuration block with the
page that owns it and the source; a behaviour mismatch outranks wording. That revision was not
re-measured. With one task and one judge, this is a signal about a gap, not a ranking of the two
skills.

## Verification

Run on this head, macOS, Bun 1.4.1 (results in the pull request):

```sh
bun run lint && bun run typecheck && bun run validate && bun run test
cd apps/website && bun run sync:check && bun run check:design && bun run test && bun run typecheck \
  && bun run generate && bun run check:output && bun run diagrams:check && bun run hosting:check && bunx playwright test
```

`diagrams:check` also ran in the Linux Playwright container (4 px, within tolerance). Not run:
`bun run docs:recipes` and `bun run examples` (no recipe or example changed), browser zoom at
200/400 % and Lighthouse.

## Limits and residual risks

- The CI fix for #136 is reasoned from the failing log and a passing image; it is proven only when
  this pull request's website job runs. `.github/workflows/ci.yml` is a protected path: the
  security engine reports it for owner review.
- The recorded homepage traces are as current as the guides they come from; the guides' own
  "tested with" pins (0.18.2 on several pages) are older than the current release.
- `diagrams:check` allows 8 px of layout movement; a malicious change confined to geometry within
  that tolerance would pass (text, colours, elements and attributes cannot change).
- The blind trials are small (six readers, two authors, one judge) and use models as readers.

## Adoption

Use the skill for any human-facing page or copy: `bun tooling/route.ts "<task>"` routes writing
tasks to it. Next, in order of value: re-record the integration guides and the README hook demo
against the current release (owner-run for hook writes), then split `secure-agent-changes` and
the TDD concept page by task, each as its own change.

Evidence index: [`evidence/docs-skill-001/`](../../evidence/docs-skill-001/README.md).
