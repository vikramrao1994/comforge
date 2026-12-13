# Homepage 004: Comforge as an engineering harness, with its lifecycle early (issue #147)

The homepage now says what kind of thing Comforge is before it says what it does: an
open-source engineering harness for the coding agents you already use. It uses the brand
headline the README and social card already carry, and puts the lifecycle of one governed change
right after the evidence band, with what Comforge is not beside it. Everything else stays: the
recorded proof, the four layers, every anchor and every check. This is a positioning change, not
a redesign. Specification: issue #147 (digest `6bf05ddb…`). Base: `39af493` (PR #146 merged).
Tested head: the head this report is committed in.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Source audit

Read on the base: the homepage and its owners (`pages/index.vue`, `utils/homepage.ts`,
`utils/capabilities.ts`, `MechanismFlow`, `ProofStrip`, `CapabilityList`, `LayerProof`), the
[frontend rules](../contributing/website-frontend.md), the
[visual identity](../contributing/visual-identity.md), the
[known limitations](../troubleshooting/known-limitations.md), the
[test-driven development policy](../concepts/test-driven-development.md), and the earlier
homepage reports ([homepage-002](homepage-002.md), [homepage-003](homepage-003.md),
[docs-skill-001](docs-skill-001.md)). Release records show `@comforge/cli` 0.21.0 published,
so test-first (since 0.19.0) is a published, opt-in capability.

What a new visitor learned from the base, measured by the baseline reader trial
([below](#blind-reader-trial)):

| Area | Base | Gap |
|---|---|---|
| Category | kicker "Open-source agent infrastructure"; headline "Give agents context. Give their work boundaries." | the brand headline elsewhere (README, social card, repository About) was different; no reader said Comforge is not a sandbox |
| How the parts connect | four layers, then the workflow simulation, sixth on the page | one of three readers listed the layers without a connected flow |
| Test-first | one boundary line in the governance chapter | visible only far down the page |
| Hook limits | "a write made outside Comforge is outside its control" | readers answered "no" but inferred it; isolation was never named on the page |
| Evidence, adoption, proof | complete | none: kept as they were |

## Messages compared

| Option | Kept? | Why |
|---|---|---|
| "Give your coding agents more than a codebase." (brand headline) | **chosen** | already the documented headline ([visual identity](../contributing/visual-identity.md#identity)), the README's, the social card's and the prepared repository About text; the site was the one place that said something else |
| "Give agents context. Give their work boundaries." (base) | replaced | accurate, but it named two of the capabilities and disagreed with every other brand surface |
| "Repository-native engineering control plane" | not used | needs a paragraph of scope to avoid reading as a hosted control plane or an orchestrator |
| "Remember / Govern / Verify / Coordinate" lenses | not used | a second taxonomy beside the four layers; the specification allows it only as an optional lens |

The kicker is the category, "Open-source engineering harness". The sentence under the headline
names the four things the harness gives an agent, and calls tests *optional*:

> An engineering harness for the coding agents you already use: your repository's decisions, its
> architecture and security rules, optional verified tests, and pull requests opened only for the
> exact commit that passed.

A first, longer draft (with hygiene and "Comforge is") ran to seven lines at 390 px and was cut
before the trial. The page title, description and Open Graph title follow the hero
(`Comforge — Give your coding agents more than a codebase.`, which is also the social card's
title). The search index's entry for `/` (`scripts/sync.ts`) says the same.

## Layout and ownership

One section changed, the third: `#capabilities` became **How it fits together**. The section
order, its anchor and the eight capability links stay as they were.

1. Two lines on scope. How the agent reaches Comforge (CLI, MCP server or SDK), what Comforge
   reads (the repository and the policy on the base branch) and that it records each GitHub
   write before sending it. Then, in bold: "Not a coding agent, a sandbox or a hosted platform."
2. The lifecycle as a seven-step schematic (`MechanismFlow`, labelled "(schematic)"): Understand,
   Specify, Implement (test-first if you opt in), Verify (the exact commit, against the
   base-branch policy), Deliver (a commit that moved is refused), Review (a person merges;
   Comforge never merges), Preserve (a lost write reconciled, not resent). Under it is the
   boundary it must not be read past: Comforge acts on its own calls and on the ones its hooks
   recognize in supported clients; execution isolation, branch protection and anything run
   outside Comforge stay with the host.
3. Links to the three guides behind those boundaries: run test-first, authorization and trust,
   known limitations.
4. Unchanged: the eight capabilities, then the four recorded outcomes (`ProofStrip`).

Placements weighed: a lifecycle section of its own, as in the concept mockups, adds a ninth
section and a second heading for the same question the capability overview answers. Merging the
lifecycle into the workflow section moves it to sixth place, where the baseline already was. The
lifecycle went into the existing third section instead. It is the smallest version: no new
component, no new section, and it does not repeat the workflow's five stages.

| Decision | Owner |
|---|---|
| Hero copy, lifecycle steps, scope lines, lifecycle links | `utils/homepage.ts` (`HERO`, `LIFECYCLE`, `LIFECYCLE_SCOPE`, `LIFECYCLE_LINKS`), unit-tested |
| A sequence of more than four steps: numbered, a grid of two (`sm`) and four (`lg`) columns, one joined row from `xl` | `MechanismFlow` (its three-step uses on `#validation` and `/security` render as before) |
| Placement | `pages/index.vue` |

The four layers stay the architecture. The lifecycle is a schematic of one governed path, not a
new state machine. Validation is still a cross-cutting gate, and TDD is still an optional
capability. No icon, motion, colour or dependency was added. The ambient scene and the 160, 240,
520 and 1,800 ms tokens are unchanged.

The [frontend rules](../contributing/website-frontend.md#homepage) (homepage row 1 and 3, the
reuse inventory) and the [visual identity](../contributing/visual-identity.md#identity)
(headline, schematics) are updated in the same change.

## Continuity with earlier initiatives

- #145/PR #146: `LayerProof`, `ProofStrip`, `ValidationVerdicts`, the evidence schema, the
  diagram renderer and search are unchanged. The earlier trial's result (4/10 → 9/10, one
  reader per version, a different rubric) is not comparable with this one and is not re-claimed.
- #129: the ambient scene, its finite ripple and the editorial scale are unchanged.
- #123: icon roles (32/20/16) and the capability glyph registry are unchanged.
- The benchmark band is unchanged: same four figures, their conditions, the negative result and
  the link to the method.

## Concept mockups

The four positioning wireframes (desktop and mobile, light and dark) and the three
implementation notes published on issue #147 served as the storyboard. They were pulled with
`comforge artifacts pull --issue 147` and verified (SHA-256) before implementation. They place
sections; their bracketed values are placeholders, and no value on the page comes from them.
Deviations: the lifecycle is merged into the capability section instead of having its own (see
[above](#layout-and-ownership)), and the button labels stay as they were, because tests and
earlier reports name them.

## Measurements

Same machine, same Chromium (Playwright), base build and this build generated back to back and
served locally with gzip. Five runs per width. Local laboratory numbers, not field data.
Scripts and raw results: [`evidence/homepage-004/`](../../evidence/homepage-004/README.md).

| | Base `39af493` | This change | Ceiling |
|---|---|---|---|
| Homepage document, gzip (`check:output`) | 16,928 B | 17,670 B (+742) | 35,000 B |
| All client JavaScript, gzip | 609,741 B | 610,503 B (+762) | 900,000 B |
| Largest chunk, gzip | 184,324 B | 184,327 B | 250,000 B |
| Search index, gzip | 181,072 B | 181,072 B | 250,000 B |
| DOM elements, 1440 / 390 px (median) | 922 / 914 | 964 / 956 | — |
| Page height, 1440 / 390 / 320 px (light) | 8,399 / 13,464 / 14,908 px | 8,769 / 14,436 / 16,068 px | — |
| LCP, local, 1440 / 390 px (median) | 76 / 60 ms | 76 / 68 ms | — |
| CLS (worst run) | 0 | 0 | — |
| Idle 3 s after settling: long tasks, layout shifts, running animations | 0, 0, 0 | 0, 0, 0 | — |
| Third-party requests | 0 | 0 | — |

The validation section now starts about 370 px lower at 1440 px and about 1,000 px lower at
390 px. The cost is a larger capability section, and it was accepted for the lifecycle. No
budget was raised. The homepage document stays far below its ceiling. The 8 ms LCP difference at
390 px is within run-to-run spread on a local server.

## Blind reader trial

The rubric and answer key were frozen before any page was edited:
[`rubric.md`](../../evidence/homepage-004/trial/rubric.md) is the issue's artifact (SHA-256
`8c6c89ca…`), and [`key.md`](../../evidence/homepage-004/trial/key.md) (`e0c0f9a9…`) was written
from the docs, not from either page. Six Claude Sonnet subagents (subscription, no paid API)
each read one version: three read the base's visible page text and links, three read this
change's. They had no labels and no rationale, and could not use tools beyond reading their one
file. A seventh Sonnet subagent graded all six against the key, shuffled as R1–R6, without the
mapping.

| Question (0–2 each) | Base (3 readers) | This change (3 readers) |
|---|---|---|
| 1 What it is and is not | 6/6 | 6/6 |
| 2 How the parts work together | 5/6 | 6/6 |
| 3 First safe action | 6/6 | 6/6 |
| 4 TDD optional; who sets the policy | 6/6 | 6/6 |
| 5 Exact head; who merges | 6/6 | 6/6 |
| 6 Hooks and containment | 6/6 | 6/6 |
| 7 Integrity, not correctness | 6/6 | 6/6 |
| 8 Uncertain writes | 4/6 | 5/6 |
| 9 Hybrid retrieval | 6/6 | 6/6 |
| 10 Finding evidence, limits, setup | 6/6 | 4/6 |
| **Total** | **57/60** | **57/60** |
| Unsupported claims | 0 | 0 |

**The totals did not change.** The base already answered nearly every question: the trial has a
ceiling, and three readers per version cannot show a difference of this size. What did change,
in the answers themselves:

- All three readers of this change said Comforge is "not a coding agent, a sandbox or a hosted
  platform". No reader of the base mentioned a sandbox or isolation.
- On Q6 (hooks), the readers of this change gave the reason from the page: only recognized
  calls in supported clients, with isolation left to the host. The base's readers inferred it.
- On Q2, every reader of this change described the connected path from context to human merge.
  One reader of the base listed the layers and said the page did not explain how tests fit.
- **Regression (Q10):** two of the three readers of this change named only /benchmarks, known
  limitations, the quickstart and /start. They did not name the recorded demo transcripts, which
  every reader of the base named. The transcripts are still linked from each `LayerProof`; the
  new "Known limitations" link, earlier on the page, seems to answer "limits" first. Deferred
  (below), not re-measured.
- A flaw in the trial itself: the grader saw answers condensed by the trial runner. For Q8, that
  condensation dropped "recovery searches GitHub" from three original answers (two of the base,
  one of this change). With the original wording, Q8 would be 6/6 for both versions. The
  originals are summarized in [`answers-X.md`](../../evidence/homepage-004/trial/answers-X.md)
  and [`answers-Y.md`](../../evidence/homepage-004/trial/answers-Y.md); grades and mapping are in
  [`grades.md`](../../evidence/homepage-004/trial/grades.md).

Limits: model readers only, one model, three per version, page text rather than screenshots
(the page reads the same without its styling), and the base was already strong on this rubric.
This is a check for regressions and for the specific gaps above, not user research.

## Verification

Run on this head, macOS, Bun 1.4.1:

| Check | Result |
|---|---|
| `bun run sync:check`, `check:design`, `test` (226), `typecheck`, `generate`, `check:output` (702 frozen anchors, 154 pages) | pass |
| `bun run test:e2e` (desktop and mobile projects; includes no-JS, reduced motion, axe in both themes, the ambient scene's lifecycle, no third-party requests, the CSP headers) | pass |
| New tests: the hero's copy and the lifecycle's order and boundaries (unit); the lifecycle reads in full without JavaScript, before the capabilities, and passes axe in both themes; no horizontal overflow at 640 and 720 px (200% zoom of 1280 and 1440), added to 320 (400% of 1280) through 1440 | pass |
| `bun run hosting:check` (Wrangler dry run) | pass |
| Root `bun run lint`, `typecheck`, `validate` (pages, links, brand, demos, benchmarks, disclosure, architecture, hygiene, security), `test` | pass |

Matched before and after screenshots (320, 390, 768, 1024 and 1440 px, light and dark, full page)
are attached to the pull request as verified artifacts, bound to the tested commit.

## Limits and residual risks

- The trial could not show a gain in totals (see above); the evidence for the change is the
  specific answers, plus the accuracy tests that now guard the copy.
- The lifecycle is a schematic. A reader may still take it for one recorded run, although it is
  labelled as a schematic; the recorded runs stay in `LayerProof` and the demo transcripts.
- The prepared repository About text and the social preview carry the same headline. Applying
  the About text remains an owner action.

## Deferred findings

1. **Transcripts less findable (Q10 regression).** Consider naming the demo transcripts in the
   `ProofStrip` kicker ("Recorded with the published CLI · transcripts") and re-measuring.
2. **Validation starts lower on mobile** (about 1,000 px at 390 px). If that matters, consider
   collapsing the lifecycle's step details below `sm`.
3. **Condensed answers in the trial.** A future trial should give the grader the readers'
   answers verbatim.
