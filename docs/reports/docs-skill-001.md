# Docs skill 001: one technical-writing skill, its adoption, Mermaid integration and recorded homepage proof (issue #145)

The repository had a documentation skill that listed page conventions but no editorial
procedure, an open Mermaid rendering pull request (#136) whose CI was failing, a docs corpus with
stale release labels and a thin trust page, and a homepage whose four layer chapters showed only
generic schematics. This initiative consolidates one writing skill, integrates #136 on current
`main` with its CI failure's root cause fixed, applies the skill to the highest-priority pages,
and gives each homepage layer its recorded outcome as a visual, under website budgets the owner
raised, with a search index that covers whole pages by section. Specification: issue #145, its
owner scope revision, and the owner's review of pull request #146 at `1737a32`. Base: `005a8a8`.
Tested head: the head this report is committed in.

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

## Homepage: each layer's outcome at a glance

<a id="homepage-recorded-output-beside-each-schematic"></a>

**First round** (`1737a32`). Each layer chapter gained a **Show the recorded output** control
opening what the published CLI printed for its task, copied at build time from the guide that
owns it (`lib/traces.ts`; exactly one block must match, the command must be on the same page).
The owner's review of that head found the page still text-heavy: small schematics, and evidence
behind terminal and JSON panels.

**Revision** (owner comment on #145, 2026-12-13). Each chapter now leads with its outcome as a
visual (`LayerProof`), server-rendered from typed facts that `lib/proofs.ts` parses out of the
same recorded output. A fact a guide no longer records fails the build; nothing is typed by hand
or simulated.

| Layer | What the visual shows | Recorded in |
|---|---|---|
| Knowledge | the question; the committed decision found (path, title, the cited sentence, section and lines, committed, index at `HEAD`); the one section read back and its size | `find-decisions.md` |
| Governance | trusted configuration: pass (matches `origin/main`); candidate `363af68`, verify PASS; a direct push denied before it ran, with the governed route; PR #101 published for the same commit, the merge left to a person | `govern-writes.md`, `claude-code.md` |
| Artifacts | two files with size, SHA-256 prefix and publisher; `spec.md` read as text; `mockup.png` refused, `verified=false (integrity)`, after the example altered its stored bytes | `exchange-artifacts.md` |
| Ledger | each recorded write's state on a path labelled schematic: `pull.create` succeeded, `issue.comment` indeterminate; the recovery plan, nothing sent | `govern-writes.md` |
| Validation | the three outcomes as small import graphs: allowed (pass, exit 0), domain importing storage (fail, exit 1), an unresolved import (incomplete, exit 4) | build-time fixtures of the published `@comforge/validation` (`ValidationVerdicts`) |

Knowledge and artifacts are split chapters that alternate sides; governance and the ledger are
sequences, so they take the full width. Schematics stay labelled "(schematic)", the visuals
"Recorded", and the raw output remains a closed, client-only disclosure. No motion was added
beyond the existing 240 ms disclosure, and nothing runs at idle (measured below). The hero,
ambient scene, eight capabilities, anchors, setup call to action and `FlagshipWorkflow` are
unchanged. Without JavaScript every visual is present (tested). The storyboard and mockups were
the input: their scenes map to the rows above, with recorded facts in place of their
placeholders. On a phone, a jump to `#ledger` leaves the heading below the sticky header
(`scroll-mt-20`; captured); the header seen over content in the first round's captures came from
element screenshots, not from the page. Ownership is recorded in the
[frontend guide](../contributing/website-frontend.md#homepage).

## Budgets

The owner's amendment raised five website ceilings, as maximums, not targets. The constants were
audited before the change; no security, provenance, accessibility or package limit changed.

| Ceiling (gzip unless noted) | Was | Now | Reviewed head `1737a32` | This revision |
|---|---|---|---|---|
| Homepage document | 14,400 B | 35,000 B | 14,326 B | 16,893 B |
| All client JavaScript | 625,000 B | 900,000 B | 603,681 B | 607,374 B |
| Largest chunk | 210,000 B | 250,000 B | 182,799 B | 182,800 B |
| Search index | 105,000 B | 250,000 B | 96,046 B | 178,827 B |
| Documentation diagram SVG (raw, each) | 10,240 B, one exception at 16,384 B | 35,000 B | largest 15,640 B | 15,640 B |

The 16,384 B exception sat below the new diagram budget, so it was removed rather than left to
lower its diagram's allowance; an exception may now only raise a budget (tested). Chart and demo
SVGs keep their 10 KB budget. `budgetProblems` in `scripts/check-output.ts` passes a build at
every ceiling and fails it one byte over (tested per budget). The rationale is recorded in the
[frontend guide](../contributing/website-frontend.md#homepage), the
[visual identity](../contributing/visual-identity.md) and the
[enforcement map](../contributing/enforcement.md).

## Search

The index carried each page's first 2,300 characters (in the first round, a report's first
1,200), so a concept late in a long page was not found. Full text measured 368,704 B, over even
the raised ceiling, so the index is structured instead (`sectionText` in `scripts/sync.ts`):

- a page whose prose is at most 6,000 characters is indexed whole;
- a longer page contributes the first 600 characters of each `##`/`###` section, cut at a word,
  with a sentence repeated on the page kept once; a historical report 200 per section;
- every heading, keyword and diagram description is kept whatever the cut.

Ten task queries were run through the client's MiniSearch settings on the old and the new index.
Section indexing alone pushed the trust page out of the top three for "owner-grant" and let
reports crowd task queries; the smaller report budget, whole short pages and a heading that names
"operator or owner-grant" restored it. On this revision every query's owning page is in the top
three, including "Codex hook never denies" (troubleshooting) and "artifact integrity verify"
(the artifacts guide), which the old index missed. Five of the queries, a late-section coverage
check on four long pages and a stability check are now tests. The cost: opening search fetches
178,827 B instead of 96,046 B.

## Measurements

`evidence/docs-skill-001/measure.ts`, one run on each of `1737a32` (the reviewed head) and
`6258a17` (this revision's code), on the same machine: a cold context per route, desktop 1440 px,
against the static build (`bun scripts/serve.ts`), level-9 gzip (figures differ slightly from
`check:output`).

| Homepage | `1737a32` | `6258a17` |
|---|---|---|
| Document, gzip | 14,326 B | 16,893 B |
| All transfer at load, gzip | 518,502 B | 520,873 B |
| DOM elements | 760 | 941 |
| LCP (local, one run) | 160 ms | 96 ms |
| CLS | 0 | 0 |
| Animations running 4 s after load | 0 | 0 |
| Static build (`bun run generate`) | 9 s | 9 s |

The docs routes measured (architecture, authorization and trust, the CLI quickstart) kept their
DOM size, CLS 0 and no idle animation; their documents changed by under 30 B. "JavaScript
requested before load" swung between runs on a route this change did not touch (architecture:
93,237 then 40,942 B), so it is not reported as a result. LCP is a single local run, not a field
measurement.

First round, for the record (`005a8a8` with #136 integrated, then `1737a32`): homepage document
14,358 → 14,382 B under the then 14,400 B budget, kept there by tightening three sentences;
pages 153 → 154; diagrams 7 → 9; homepage height 7,373 → 7,560 px at 1440 and 11,208 → 11,492 px
at 390; no horizontal overflow at 320–1440 px.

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

`diagrams:check` also ran in the Linux Playwright container (4 px, within tolerance). On GitHub,
every CI job passed on the first round's head `1737a32`, including the website job on its new
browser step. Screenshots of both rounds (the homepage at 1440, 1024, 768, 390 and 320 px in both
themes, each layer opened at desktop and phone width, the `#ledger` jump on a phone, and the
Mermaid diagrams) are attached to the pull request with manifests bound to the tested commit,
taken with `evidence/docs-skill-001/screenshots.ts`; none is committed. Not run:
`bun run docs:recipes` and `bun run examples` (no recipe or example changed), browser zoom at
200/400 % and Lighthouse.

## Limits and residual risks

- `.github/workflows/ci.yml` is a protected path: the security engine reports it for owner
  review.
- The homepage visuals are as current as the guides they parse; the guides' own "tested with"
  pins (0.18.2 on several pages) are older than the current release, and their recorded runs use
  a local synthetic GitHub (`acme/widgets`).
- Opening search now downloads 178,827 B gzip instead of 96,046 B; it happens only when search
  opens, and the ceiling is 250,000 B. A section's text past its first 600 characters on a page
  over 6,000 characters is still not indexed.
- The homepage document (16,893 B) no longer fits the first round trip; a first visit may pay
  one more, as the owner accepted.
- `diagrams:check` allows 8 px of layout movement; a malicious change confined to geometry within
  that tolerance would pass (text, colours, elements and attributes cannot change).
- The blind trials are small (six readers, two authors, one judge) and use models as readers.

## Adoption

Use the skill for any human-facing page or copy: `bun tooling/route.ts "<task>"` routes writing
tasks to it. Next, in order of value: re-record the integration guides and the README hook demo
against the current release (owner-run for hook writes), then split `secure-agent-changes` and
the TDD concept page by task, each as its own change.

Evidence index: [`evidence/docs-skill-001/`](../../evidence/docs-skill-001/README.md).
