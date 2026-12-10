# Homepage 003: a radial star-field scene, an editorial homepage and a Vue maintainability audit (issue #129)

The homepage's ambient scene no longer sweeps from left to right. It is a sparse, irregular field
of star-like dots, and one ripple travels from the centre outwards, once, and settles. The
homepage keeps its section order, anchors, facts and caveats, and takes a quieter editorial
scale. An audit of the whole website app (`apps/website`) found duplicated lifecycle owners and
domain logic in the page; the substantiated findings are fixed in the same change. Specification:
issue #129. Base: `bc8805e`. Tested head: the head this report
is committed in; its implementation commit is `c59dfa2`.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Owner request and the design-policy change

The owner asked for no entrance sweep. They wanted ripples from the centre through irregular,
star-like dots instead, and a simple product presentation in the spirit of Apple's editorial
pages. The existing exception ([website-frontend.md#ambient-scene](../contributing/website-frontend.md#ambient-scene))
was revised in place, not widened:

- One owner (`AmbientField`), placed only by the homepage, `aria-hidden`, no pointer events.
- Its geometry is a field of eight dots, each repeating on its own tile (173 to 379 px; no two
  sizes share a factor), in `--ui-text-muted`, fading towards the edges. It is CSS gradients only:
  no canvas, WebGL, image, filter, blend mode or random number, so server and client draw the
  same field and nothing can mismatch at hydration.
- Its motion is one ripple on `--motion-ambient` (1,800 ms), played once. Four rings of the same
  field, brighter, light up in turn (each delayed by 15% of the token) and fade. No dot moves;
  keyframes change only `opacity` and `transform`.
- It is never replayed: not on hover, focus, a theme change, a resize or a return to the top.
- The hover/focus pulse is removed rather than made radial. It was optional in the
  specification. Without it the scene is simpler, the `:global()` selector and the
  `ambient-trigger` coupling between page and scene are gone, and the homepage document fits its
  budget (below).
- Unchanged: static without JavaScript, with reduced motion (at startup or after a change) and
  without `IntersectionObserver`; paused off screen and while the page is hidden; no timer and no
  frame loop. The continuous-motion policy is unchanged.

Options weighed: a ripple alone, without a field, has nothing to light, and reads as a ring drawn
on a blank page. A static field alone does not answer "ripples from the centre". The combination
was chosen, at its smallest: one static field, four ring layers of the same field, no extra
element for the light. A scaling overlay was rejected because scaling a layer of dots moves the
dots ("warp"), which would be moving decoration.

Sources: the Apple Human Interface Guidelines pages on
[typography](https://developer.apple.com/design/human-interface-guidelines/typography),
[motion](https://developer.apple.com/design/human-interface-guidelines/motion) and
[layout](https://developer.apple.com/design/human-interface-guidelines/layout), accessed
2026-12-10. They returned only their titles to a fetch that does not run JavaScript, so nothing
here is derived from their text. Nothing was copied: no Apple asset, logo, font or layout. The
direction is this site's own: its slate palette, its system fonts, hairlines instead of cards.

## Audit

Method: every tracked file in `apps/website` was read or measured. Counts come from
[`codemetrics.ts`](../../evidence/homepage-003/codemetrics.ts) (non-blank lines per SFC block,
directive and branch counts, a local import graph for cycles, identical script lines across SFCs).
These are text-level proxies, not a Vue-aware analyzer. Runtime counts come from
[`measure.ts`](../../evidence/homepage-003/measure.ts), which instruments the page.

| # | Finding on the base (file:line) | Risk | Class | Change |
|---|---|---|---|---|
| 1 | `useReducedMotion` registered one `matchMedia` listener per call (`app/composables/useReducedMotion.ts:9-17`): 10 on the homepage (7 reveals, the scene, the workflow) | duplicate listeners, N updates per preference change | must-fix | one listener for the page, reference-counted; tested (`homepage.spec.ts`, "listens for the motion preference once") |
| 2 | `useReveal` created one `IntersectionObserver` per section (`app/composables/useReveal.ts:20`), called seven times (`app/pages/index.vue:81-87`); each also repeated the reduced-motion `matchMedia` check the composable already made (`:17`) | 7 observers; two sources for one preference | must-fix | one observer for all of a page's sections; the duplicate check is gone; tested (one observer observes every section) |
| 3 | The on-screen and page-visibility lifecycle was implemented twice: `AmbientField.vue:14-40` and `FlagshipWorkflow.vue:59,123-148` (observer, `visibilitychange`, cleanup) | two owners for one lifecycle; drift | must-fix | `useSceneVisibility` owns it; both components consume it |
| 4 | Language-state labels written twice (`index.vue:43-47`, `ValidationDemo.vue:31-35`) | wording drift between list and demo | should-fix | `utils/validation.ts` (`LANGUAGE_STATE_LABEL`), unit-tested |
| 5 | `index.vue` held content and derivations: clients, evidence figures, language rows, the fallback's language list, the schematic, the links (`index.vue:22-79`) | domain logic in a page; untested | should-fix | `utils/homepage.ts`, `utils/validation.ts`; the page only places them; unit-tested (`tests/logic/homepage.test.ts`) |
| 6 | The kicker style was one class string repeated on seven pages (`index.vue:88`, `benchmarks.vue:12`, `showcase.vue:10`, `architecture.vue:10`, `changelog.vue:13`, `security.vue:34`, `compare/index.vue:9`) | one decision, seven owners | should-fix | `.eyebrow` in `main.css` (a shared decision of independent consumers) |
| 7 | `AmbientField` reached into the hero with a `:global()` selector and an `ambient-trigger` class on the page's buttons (`AmbientField.vue:62-64`, `index.vue:98-99`) | coupling across components | should-fix | removed with the pulse |
| 8 | `DocsSearch` treats a non-OK response only through its JSON parse failure, and does not reset `failed` before a retry (`DocsSearch.vue:13-31`) | a stale error state after a retry | defer | outside the homepage; the failure is shown, not swallowed; noted for a docs change |
| 9 | `FlagshipWorkflow.vue` is the largest SFC (340 lines; 143 script, 114 template, 79 style) | size | defer | one cohesive simulation with tested behaviour; splitting it for size alone would add props and emits without a second consumer |

Checked and found sound: no import cycles; every exported symbol in `lib/` and `utils/` has a
consumer (`@iconify-json/simple-icons` is used by the header's GitHub glyph); timers are cleared
(`CodeCopy`, `FlagshipWorkflow`); async results are guarded (`ArtifactLifecycle`); no SSR/client
divergence was found (the scene uses no random numbers; the glyphs render into reserved boxes).
Dependencies were left at their pinned versions (Nuxt 4.7.1, Nuxt UI 4.13.1, Nuxt Content
3.17.0, Vue 3.5.47, MiniSearch 7.2.0, `@comforge/validation` 0.6.0 for the recorded demo); no
blanket update.

What enforces website source: `check:design` reads text (`.vue`, `.ts`, `.css` under `app/`).
It does not parse Vue templates or CSS. `nuxt typecheck` (vue-tsc) type-checks SFC scripts and
templates. The published hygiene, security and architecture engines judge the repository, but
their TypeScript analyzer reads `.ts` imports, not `.vue` files; this report does not claim Vue
coverage from them. No new analyzer was added.

## Homepage

The order and every anchor are unchanged: hero and compatibility, evidence, the eight
capabilities, `#validation`, the four layers (`#knowledge`, `#governance`, `#artifacts`,
`#ledger`), `#workflow`, recipes, go deeper.

- One section scale owned by `index.vue`: semibold headings at 30, 36 and 48 px by width; one
  vertical rhythm (64 px, 96 px from 1024 px); hairlines, no cards.
- Hero: the same headline, sentence, actions and generated install command, set larger (up to
  72 px). The install command's copy control ends at 612 px of 900 at 1440 px and at 730 px at
  320 px: it is usable without scrolling at every tested width.
- Compatibility strip: text only. The capability glyph registry has no client glyphs, and client
  logos would add brand marks and icon CSS to the first-round-trip document.
- Evidence: the heading, the campaign's conditions and the negative result sit beside the four
  figures, which are set at up to 60 px. Each figure keeps its claim-register condition; no
  billed-saving wording.
- Capability overview: eight equal cells, glyph above name, navigation only.
- Validation: the schematic now reads source, normalized facts (`comforge-dependency-graph/v1`),
  architecture and hygiene rules, with the note that security judges the repository and the
  change on their own facts. The language list, the demo and its fallback are unchanged in
  content.
- Four layers, workflow and recipes: same components (`CapabilityList`, `FlagshipWorkflow` lazy
  with its five-stage fallback, `CodeCopy`) on the new scale.

## Measurements

Same machine, same method before (base `bc8805e`) and after (`c59dfa2`; budgets from the tested head, whose site includes this report): a local static server,
Chromium from Playwright, three runs at 1440 × 900. Raw data:
[before](../../evidence/homepage-003/before-metrics.json),
[after](../../evidence/homepage-003/after-metrics.json).

| Measure | Before | After |
|---|---|---|
| Homepage document, gzip (`check:output`, ceiling 14,400 B) | 14,189 B | 14,317 B |
| Total JS, gzip / largest chunk | 564,221 / 183,485 B | 564,306 / 183,491 B |
| DOM elements | 740 | 741 |
| Local LCP, three runs (not field data) | 92, 88, 84 ms | 92, 92, 92 ms |
| CLS | 0 | 0 |
| Running animations 3 s after load / infinite animations | 0 / 0 | 0 / 0 |
| Idle 2 s window after 3 s: layouts, style recalculations, script | 0, 0, 0 ms | 0, 0, 0 ms |
| Media-query `change` listeners (all) / reduced-motion only | 10 / 10 | 2 / 1 |
| IntersectionObservers created (all) | 10 | 5 (scene, workflow, reveal, two of Nuxt's) |
| Horizontal overflow at 1440, 1024, 768, 390, 320 px, both themes; 200% and 400% zoom | 0 | 0 |
| Page height at 1440 / 390 px | 6,407 / 10,785 px | 7,373 / 11,160 px |

The document grew by 128 B for the larger scene CSS; the pulse's removal and a shorter
mask notation paid for most of it, and no budget was raised. The page is longer by design (larger
headings, more space between sections); on narrow screens the section padding is unchanged and
the growth is the larger headings and the taller capability cells.

| Code (`codemetrics.ts`) | Before | After |
|---|---|---|
| Handwritten files / non-blank lines | 55 / 4,478 | 58 / 4,608 |
| Test files / lines | 15 / 2,036 | 16 / 2,253 |
| `index.vue`: total / script / template | 286 / 89 / 195 | 227 / 42 / 183 |
| `AmbientField.vue`: total / script / style | 106 / 38 / 49 | 86 / 22 / 47 |
| `FlagshipWorkflow.vue` total | 340 | 334 |
| Observers and `visibilitychange` listeners written in SFCs | 2 and 2 | 0 and 0 (one owner, `useSceneVisibility`) |
| Identical script lines across SFCs | 11 | 5 (all one-line composable calls) |
| Import cycles | 0 | 0 |

Handwritten lines grew by 130: three new modules with their doc comments replace inline code.
Fewer lines was not the goal; one owner per decision and tested derivations were.

## Verification

On the tested head, in `apps/website`: `sync:check`, `check:design`, `test` (75 passed, 68
before), `generate`, `typecheck`, `check:output`, `test:e2e` (165 passed and 14 skipped; 163 and
14 before) and `hosting:check`; at the root, `lint`, `typecheck`, `validate` and `test`. Results:
[tests.json](../../evidence/homepage-003/tests.json).

New and changed tests:

- `check:design` (`tests/logic/design.test.ts`): negative cases for a second ambient owner
  (keyframes or placement), `infinite` and a count above one, a raw colour, a missing
  reduced-motion rule, non-compositor keyframes, canvas, `getContext`, images and `url()`,
  `filter` and `backdrop-filter`, blend modes, `Math.random`, `setInterval` and
  `requestAnimationFrame`; a mask is accepted. The existing `:global()` cases stay.
- `homepage.spec.ts`: four rings, each run once, delayed outwards in order; no replay after
  hover, focus, a theme change, a resize, scrolling away and back; the field drawn without
  JavaScript; one reduced-motion listener and one observer per scene and for the reveals. The
  existing reduced-motion, disarm, pause and no-observer cases stay; the hidden-page case now
  sets `visibilityState`, the property both scenes read.
- `tests/logic/homepage.test.ts`: the hero's command, the four figures and their conditions,
  clients and links, the schematic and the language states, on fixtures (the unit tests run
  before the site is synced). Go's gating on the pinned release stays covered by the e2e
  validation-demo test.

Unchanged and passing: both themes under axe (WCAG AA), 44 px touch targets, no third-party
request, the content-security policy, the quickstart's exact copy, claim and fixture parity, the
nine recorded fixture verdicts, the workflow's lifecycle, artifact verification, docs search and
anchors.

Screenshots are not committed. The before/after full pages at 1440, 1024, 768, 390 and 320 px in
both themes, the ripple storyboard (0–2,600 ms, both themes) and the reduced-motion stills are
attached to the pull request as verified artifacts.

## Ownership after the change

| Decision | Owner |
|---|---|
| Section order and scale | `pages/index.vue` |
| Homepage content and derivations | `utils/homepage.ts`, `utils/validation.ts` |
| The ambient scene | `AmbientField` |
| Whether a moving scene can be seen | `useSceneVisibility` |
| The motion preference | `useReducedMotion` (one listener) |
| Section reveal | `useReveal` (one observer per page) |
| The kicker style | `.eyebrow` in `main.css` |

## Limits and residual risks

- Lighthouse was not run, and no field data exists: LCP and CLS are local measurements.
- No manual test on physical devices or with a screen reader was done; the assistive checks are
  axe and the role and label assertions in the suite.
- Zoom was approximated by the CSS viewport (640 and 320 px at device scale 2 and 4), not by
  browser zoom.
- Compositing was not traced frame by frame. The evidence is the keyframes (opacity and transform
  only, enforced) and the idle window after the ripple (no layout, style or script work).
- Linux font metrics were not measured locally; the CI website job runs the overflow tests on
  Linux.
- `check:design` is text-level: a rule written in a way it does not read (for example a keyframe
  built from a variable) would pass it; review covers the rest.
- The homepage document has 83 B of headroom (211 B before). The next addition above the fold
  needs to pay for itself.
