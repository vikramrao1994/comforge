# Visual language 001: monochrome icons, an editorial homepage and explanatory schematics (issue #123)

The developer website's homepage (`apps/website`) gains one monochrome icon grammar, an
icon-led capability overview, an earlier validation chapter and small schematics that explain
how each layer works. The hero, the ambient scene, the evidence band, the generated claims, the
recorded validation demo, the workflow's stages and behaviour, and the install recipes are
unchanged (the workflow now takes its capability glyphs from the registry). The static Nuxt
architecture, tokens and hosting are unchanged. Specification: issue #123. Base: `25de1aa`
(`main` at start, after #116 and the release adoption in #119–#121).

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Sources

The specification cites design reports from the owner's design system (the source of the
direction recorded in [visual-identity.md](../contributing/visual-identity.md)). Those
repositories are private and were not read here: the guidance below is derived from the
specification's summary of them, not from their current source.

| Principle taken from the specification | Applied as |
|---|---|
| One semantic role, one type step; 32 px section icons with a 12 px gap, 20 px group icons, 16–18 px functional icons | `ICON_ROLE` in `utils/capabilities.ts` (32, 20, 16 px); the kicker uses `gap-3` (12 px) |
| Flat panels and hairlines, no nested shadowed cards | the overview is a hairline grid; the schematics are bordered steps on the page surface, no shadow |
| Varied layouts (split, reversed, divided list, full width) without changing reading order | chapters alternate text and schematic on wide screens with `lg:order-*`; the DOM order is the same at every width |
| Two icon families and overloaded glyphs are a weakness | one family (Lucide) for every role; one glyph per meaning, checked by `check:design` |
| Product and proof first; anchors preserved | the evidence band and the overview precede validation; `#validation` and `#workflow` are unchanged |

The seven attached mockups (direction B, verified on pull: SHA-256 manifest of issue #123) are
conceptual inputs. The implementation follows their order and grammar using the site's own
components and tokens; it does not reproduce them pixel for pixel.

## Audit and decisions

| Finding on the base | Decision |
|---|---|
| Validation, the most concrete capability, first appeared at y = 3,254 px (1440) and 4,667 px (390), after the workflow and the four layers | **targeted refinement**: overview and validation move before the layers and the workflow |
| No capability overview; the eight capabilities had to be read out of four long chapters | **added**: a navigational overview, a glyph and a name per capability, each linked to its chapter or page (no second description) |
| One icon family (Lucide, local bundle, no network request); the capability glyphs varied by component (the workflow named its own) | **reuse** the provider; one registry, `CAPABILITY_ICONS`, as the owner of each capability's glyph |
| `ForgeStack` drawn beside each chapter (from 1024 px) | **refined**: drawn once, heading the four layers (from 640 px); the motif stays the only illustration |
| Hero, ambient scene, evidence band, demo, workflow stages, recipes | **preserved** |
| A bento grid of eight cards; per-feature colours; illustration per chapter | **rejected**: adds surfaces and colour without adding information, and exceeds the document budget |

Alternatives considered for the composition:

| Alternative | Result |
|---|---|
| Minimal: glyphs added to the existing order | validation still below the fold of three screens; findability unchanged |
| Flat overview grid + editorial chapters (chosen) | the smallest change that moves validation up and makes each capability findable by name and shape |
| Bento of eight cards with summaries | duplicates the chapters' prose, and an overview with one line per capability already measured over the budget (not built further) |

## Icon system

Glyphs, owned by `apps/website/app/utils/capabilities.ts`; every name verified against the
installed `@iconify-json/lucide` set by a unit test:

| Capability | Glyph | Links to |
|---|---|---|
| Architecture validation | `network` | `#validation` |
| Repository hygiene | `folder-check` | `/docs/concepts/repository-policy` |
| Engineering knowledge | `book-open` | `#knowledge` |
| Lexical and hybrid retrieval | `search` | `/docs/recipes/12-knowledge-retrieval` |
| Governed operations | `git-pull-request` | `#governance` |
| Agent security | `shield-check` | `/security` |
| Verifiable evidence | `fingerprint` | `#artifacts` |
| Durable operations | `history` | `#ledger` |

Role map ([the rules](../contributing/website-frontend.md#icons)):

| Role | Size | Used in |
|---|---|---|
| section | 32 px | the kicker of `#validation` and of each layer chapter |
| feature | 20 px | the capability overview |
| functional | 16 px | the chapter link arrow; other controls keep their Nuxt UI sizes (unchanged) |

- Search keeps `search`: searching the site is the same meaning as retrieval, recorded with an
  `icon-role:` comment.
- The workflow's modules take their glyph names from the registry and keep the workflow's own
  size (0.95 rem). Its destinations use `book-open` (context), `git-branch` (repository, so
  `git-pull-request` keeps one meaning) and `fingerprint` (evidence).
- The ledger uses `history`, not `layers`: the page calls all four parts layers, so a stack
  glyph on one of them would be read as the whole.
- The retrieval entry is titled "Lexical and hybrid retrieval", so the overview does not
  suggest hybrid search everywhere: the CLI and MCP are lexical, hybrid is the SDK.
- Visible change outside the homepage: the verify button of `ArtifactLifecycle` (`/showcase`)
  now shows `fingerprint` (evidence) instead of `shield-check`, which is the security glyph.
- Every glyph is `currentColor`, decorative and `aria-hidden`; the text beside it carries the
  meaning. Green, red and amber remain outcomes only (the demo's verdicts).
- `check:design` gains three blocking checks, each with negative tests:
  - `icon-owner`: a registry glyph named outside the registry, in any spelling (`i-lucide-x`,
    `i-lucide:x`, `lucide:x`, inside a class list), without an `icon-role:` line that gives a
    reason;
  - `icon-hidden`: a `<UIcon>` without `aria-hidden="true"` in the five homepage files
    (`index.vue`, `CapabilityList`, `MechanismFlow`, `CapabilityGlyph`, `FlagshipWorkflow`);
    `UButton` icons are outside it;
  - `icon-registry`: the site without a registry, or a registry that names no glyph, fails
    instead of passing.
- Nuxt Icon's client bundle scan does not read `.ts` files, so the registry's glyphs were not
  bundled at first and rendered as empty boxes. The scan now includes `utils/capabilities.ts`,
  and an end-to-end test asserts that each glyph paints (a computed `mask-image`).

## Composition

| Order | Before | After |
|---|---|---|
| 1 | hero and compatibility strip | unchanged |
| 2 | evidence band | unchanged |
| 3 | workflow | capability overview (`#capabilities`) |
| 4 | four layers | validation (`#validation`): schematic, languages, what each check reads, the demo |
| 5 | validation | four layers (`#knowledge`, `#governance`, `#artifacts`, `#ledger`), each with a schematic |
| 6 | recipes | workflow (`#workflow`) |
| 7 | go deeper | recipes, go deeper |

Measured from full-page captures in both themes (identical per theme;
[layout.json](../../evidence/visual-language-001/layout.json)):

| Width | Page height before → after | Validation heading before → after |
|---|---|---|
| 1440 | 5,673 → 6,340 px (+11.8%) | 3,254 → 1,554 px |
| 1024 | 5,804 → 6,562 px (+13.1%) | 3,321 → 1,572 px |
| 768 | 7,627 → 8,756 px (+14.8%) | 3,968 → 1,881 px |
| 390 | 9,207 → 10,698 px (+16.2%) | 4,667 → 2,173 px |
| 320 | 10,253 → 11,812 px (+15.2%) | 5,374 → 2,425 px |

The page is longer: the overview and four schematics add content. Duplicated prose was removed
to keep the increase down (the overview has no descriptions; the validation section lost a
sentence and a list entry that the schematic now carries). Findability is measured as position
and as a link from the second screen to every capability; this is not a user study.

## Schematics

Five three-step schematics (`MechanismFlow`), each an ordered list of text labelled
"(schematic)", stacked on a narrow screen and in a row from 640 px:

| Where | Steps | Boundary, and where it is stated |
|---|---|---|
| Validation | language facts → one graph → architecture and hygiene rules | security and hygiene file rules read the repository, not the graph (the section's "What each check reads" list) |
| Knowledge | committed knowledge → retrieval → cited evidence | lexical in the CLI and MCP, hybrid through the SDK only (the retrieval step) |
| Governance | trusted base → candidate change → decision by code | allowed or refused; never merges, approves, deploys or publishes (the chapter's facts) |
| Artifacts | artifact bytes → manifest → verified read | integrity is not correctness (the schematic's note) |
| Ledger | interrupted write → reconcile → settled outcome | reconciliation, not exactly-once; unresolved is reported as uncertain (the schematic's note) |

The specification proposed generated SVGs. Text lists were chosen instead: they need no image
asset or text alternative (they are the text), stay legible at 320 px and at 400% zoom, follow
the theme without a second drawing, and cost less of the document budget. They are explanatory,
not recorded output: the recorded demo and the workflow remain the only live or recorded
visuals, and `ForgeStack` remains the only illustration.

## Accessibility

- Axe (WCAG 2.2 A/AA) passes on `/` and twelve other routes in both themes.
- The section order is tested both in the DOM and on screen; the anchors `#validation`,
  `#workflow`, `#capabilities` and the four chapter ids are tested; the overview links are at
  least 44 px tall. Heading levels are not tested beyond axe's WCAG rules.
- Without JavaScript the demo and the workflow show their server fallbacks (tested), the overview
  keeps its eight links (tested), and the schematics are server-rendered text. Of the new
  content, only the capability glyphs are absent (see below).
- Reduced motion, off-screen and hidden-page lifecycle, and the no-loop check are unchanged and
  pass; nothing new animates.
- 320 px (400% zoom of a 1280 px window) and 768 px (about 200%) have no horizontal overflow in
  either theme.
- Not done: a manual screen-reader pass and a real-device check.

## Performance and budgets

| Measure | Before | After |
|---|---|---|
| Homepage document (`check:output`, budget 14,400 B gzip) | 13,042 B | 14,122 B |
| JavaScript, all chunks, gzip | 559,482 B | 561,202 B |
| Client icon bundle | 62 icons | 69 icons |

The budget is unchanged. Rendering the capability glyphs in the server HTML inlines each
glyph's CSS into the document: measured at 15,004 B, over budget. The glyphs now render after
hydration (`CapabilityGlyph`) into an empty box of the same size. That costs no layout shift
(measured CLS 0) and leaves the no-JavaScript page without the decoration, not without content.

Chromium through Playwright, local static server, five runs per case, medians
([performance.json](../../evidence/visual-language-001/performance.json)):

| Case | LCP before → after | CLS | Blocking time before → after |
|---|---|---|---|
| mobile 390×844, CPU ×4 | 132 → 136 ms | 0 → 0 | 0 → 2 ms |
| desktop 1440×900 | 56 → 60 ms | 0 → 0 | 0 → 0 ms |

Lighthouse is not installed on this machine, so these are not Lighthouse scores. No animation
runs at idle (the existing motion tests).

## Screenshots

Before and after at 1440, 1024, 768, 390 and 320 px in both themes were captured with the
`homepage composition` case of `tests/e2e/screenshots.spec.ts` and inspected. They are not
committed: they are attached to issue #123 as verified artifacts bound to the commit each shows:
[before](https://github.com/vikramrao1994/comforge/issues/123#issuecomment-7561010468) (`25de1aa`) and [after](https://github.com/vikramrao1994/comforge/issues/123#issuecomment-7561161692) (`9b69a7f`); see the
[evidence index](../../evidence/visual-language-001/README.md). The mockups attached to the
issue are inputs, not screenshots.

## Limitations

- The design references were applied from the specification's summary; their sources were not
  read.
- No Lighthouse, manual screen-reader or real-device check.
- The capability glyphs need JavaScript; the server HTML holds a same-size empty box.
- The page is 12–16% longer.
- Performance is a local Chromium measurement; differences of a few milliseconds are within
  run-to-run noise.
