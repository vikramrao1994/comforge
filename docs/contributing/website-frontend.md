# Website frontend: architecture, styling and motion

Rules for `apps/website` (Vue 3, Nuxt 4, Nuxt UI). They exist so that a change has one obvious
place to go. `bun run check:design` (in `apps/website`) enforces the mechanical ones; the
[website guide](website.md) covers building, checking and hosting.

## Principles

1. **Architecture removes decisions.** Every styling or behaviour decision has one owner; a new
   page reuses that owner instead of deciding again.
2. **Inherit guarantees.** Documented Nuxt UI components and their props first (`UButton`,
   `UCollapsible`, `UModal`, `UCommandPalette`, `UAlert`, `UBadge`), this site's components
   second, local markup last. Nuxt UI brings focus handling, keyboard support and theming.
3. **One implementation, many entry points.** The workflow in the hero and on `/showcase` is the
   same component (`FlagshipWorkflow`, `variant="full"` adds commands). Do not fork behaviour or
   chrome for a second page.
4. **Motion communicates a named state change.** Nothing moves for decoration, and nothing loops
   unless the user started it. One narrow exception, by the owner's request (#116): the homepage's
   [ambient scene](#ambient-scene), whose motion is finite and never carries information.
5. **Structural detection.** CSS owns layout and breakpoints; `IntersectionObserver` owns
   visibility; composables own behavioural differences (`useReducedMotion`, `useReveal`,
   `useSceneVisibility`).
6. **The user's intent wins.** A manual control stops automation; a motion preference is honoured
   at startup and when it changes; the page never scrolls by itself.
7. **Deviations carry evidence.** A rule broken on purpose has a comment at the exception saying
   why (for example the workflow's stage dwell time).

## Styling ownership

| Decision | Owner |
|---|---|
| Palette (slate), semantic colours (`--ui-primary`, `--ui-success`, …), surfaces, text, borders, light/dark values | `app/assets/css/main.css` `:root`/`.dark` |
| Code and terminal panels (dark in both themes) | `.code-surface` and `--site-code-*` in `main.css` |
| Motion timings and curves | `main.css` motion tokens |
| Focus ring of Nuxt UI controls (full-strength action colour, 2 px offset) | `main.css` (one rule; Nuxt UI's own halo is 25% alpha and under 3:1) |
| Long-form documentation typography | `.prose-content` in `main.css` (the only consumer is `DocsPage`) |
| Shared in-place value change (`<Transition name="state">`), one-shot reveal | `main.css` |
| A page's or section's kicker (`.eyebrow`: mono, uppercase, tracked, action colour) | `main.css` (every page with a kicker) |
| A component's chrome (borders, local states, its one exceptional animation) | that component's `<style scoped>` |
| Placement and spacing between components | the page that places them |

- Share a rule when independent consumers encode the **same decision**, at their nearest common
  owner; matching numbers alone are not a shared decision.
- Surfaces: canvas, content surface, floating chrome (header, modal). Do not nest elevated cards
  inside cards; group inside a surface with type, spacing and hairlines (`border-t`).
- Actions: one primary (`UButton`), secondary (`variant="outline"`), tertiary (`variant="ghost"`
  or `link`) per region.
- Progressive disclosure hides evidence detail, never essential information.
- Both themes, every change: slate, WCAG AA contrast (the axe tests run both). Colour never
  carries meaning alone: an active or decided state also changes weight, border or label. Green,
  red and amber mean success, denial and warning, nothing else.
- Colours come only from the tokens in `main.css` or the slate scale; `check:design` rejects a raw
  hex colour in a component and any other Tailwind colour family.
- No vendor-prefixed selectors, no global rule without a consumer, no abstraction for one caller.

## Homepage

The homepage is read top to bottom in one order; a new section goes where its subject belongs,
not at the end.

| Order | Section | Owner | Rule |
|---|---|---|---|
| 1 | Hero, centred: the category as its kicker ("Open-source engineering harness"), the brand headline ([visual identity](visual-identity.md#identity)), one sentence, one primary action (`/start`, "Generate setup prompt"), an outline link to the quickstart, a ghost link to `#workflow`, the install command, metadata; the compatibility strip under it; the ambient scene behind it | `index.vue`, `utils/homepage.ts`, `CodeCopy compact`, `AmbientField` | the install command is the quickstart's first command, read from the generator; one strip entry per client, linked to its integration page |
| 2 | Evidence band: the heading and its limits beside the four figures, set large | `index.vue`, `utils/homepage.ts` | values from the generator; each figure sits under the wording of its record in `data/claims.json`; the campaign's limits are in the same band |
| 3 | How it fits together (`#capabilities`): what Comforge is and is not beside the agent and the repository, the lifecycle of one governed change as a seven-step schematic with the boundaries it must not be read past and its guides (test-first, trust, limits); then the eight capabilities, a glyph and a name each, linked to their chapter or page; then each layer's recorded outcome in one line; then what the MCP server adds (`#mcp`): four uses, each linked to the reference section that qualifies it, and its boundary | `index.vue`, `utils/homepage.ts` (`LIFECYCLE`, `MCP`), `MechanismFlow`, `utils/capabilities.ts`, `ProofStrip` | the lifecycle is labelled a schematic, never one recorded run, and is not a second taxonomy: the four layers stay the architecture; navigation: the explanation lives in the chapter it links to ([icons](#icons)); the strip's facts are `LayerProof`'s, never a second source; the MCP module is a heading inside this section, not a chapter: no version or protocol date in its copy, and what is opt-in, untried and not offered sits in the module, in the words of [known limitations](../troubleshooting/known-limitations.md) |
| 4 | Validation (`#validation`): one set of rules for every language; the three outcomes first (`ValidationVerdicts`), then the languages, a schematic from source to rules and what each check reads, then the demo | `index.vue`, `utils/validation.ts`, `ValidationVerdicts`, `MechanismFlow`, `ValidationDemo` | language states and verdicts come from the published `@comforge/validation` at build time ([the demo](#the-validation-demo)) |
| 5 | The four layers (`#knowledge`, `#governance`, `#artifacts`, `#ledger`) | `CapabilityList`, `LayerProof` | same order as the plates of `ForgeStack`, which heads the section; each chapter is a section glyph, one sentence of context and its recorded outcome at a glance (`LayerProof`, server-rendered, linking the demo transcript it comes from), with the boundaries it keeps; the outcome replaces the three-step schematic it restated; knowledge and artifacts are split and alternate sides, governance and the ledger are sequences across the full width; validation is a capability and the lifecycle gate, not a fifth layer |
| 6 | The workflow (`#workflow`) | `FlagshipWorkflow` | the same component as `/showcase`; on the homepage it loads as its own chunk below the fold, and its server fallback is the five stages from `utils/workflow.ts` |
| 7 | Recipes: the three install paths | `CodeCopy` | verbatim from the quickstart |
| 8 | Go deeper | `index.vue` | links only: reference detail stays in the docs and on its own page |

`index.vue` places the sections and owns their scale: one heading size and one vertical rhythm
for every section below the hero, generous whitespace, hairlines instead of cards. Its content and
derivations live in `utils/homepage.ts` and `utils/validation.ts`, where they are unit-tested.

The homepage document has a budget of 35,000 B gzip (`bun run check:output`). It was 14,400 B, the
first round trip; the owner raised it on issue #145 so that each layer can show its recorded
outcome as a server-rendered visual that reads without JavaScript (`LayerProof`,
`ValidationVerdicts`, `ProofStrip`), accepting that a first visit may pay a second round trip.
The budget is a ceiling, not a target: an interactive scene still loads as its own chunk behind a
complete server fallback, and the full recorded transcript is a link, not inlined. The other ceilings, all gzip: largest JavaScript chunk 250,000 B, all client
JavaScript 900,000 B, search index 250,000 B ([docs-skill-001](../reports/docs-skill-001.md#budgets)).

The forge motif (`ForgeStack`) is the only illustration. It is drawn with the palette tokens, has
no gradient or glow, and is never the only carrier of a state: the row beside a plate changes
weight and has `aria-current`. The schematics (`MechanismFlow`) are not illustrations: they are
text in an ordered list, labelled "(schematic)", and say how a mechanism works, never what it
measured.

## Icons

Icons are monochrome Lucide glyphs from the local bundle (no network request), in
`currentColor`. Each capability has one glyph, owned by `utils/capabilities.ts`
(`CAPABILITY_ICONS`); a component imports it from there instead of naming the glyph.

| Role | Size | Where | Rule |
|---|---|---|---|
| section | 32 px (`ICON_ROLE.section`) | the kicker of a homepage chapter and of `#validation` | one per section; beside the heading it decorates |
| feature | 20 px (`ICON_ROLE.feature`) | the capability overview | beside the name it decorates; the workflow takes its glyph names from the registry and keeps its own size |
| functional | 16 px (`ICON_ROLE.functional`) | a link's arrow; Nuxt UI controls (copy, search, theme) keep their own sizes | part of a control; the control has an accessible name |

- A glyph is decorative and `aria-hidden`: the text beside it carries the meaning, so the page
  reads the same without it. `check:design` enforces it for `<UIcon>` in `index.vue`,
  `CapabilityList`, `MechanismFlow`, `CapabilityGlyph` and `FlagshipWorkflow`.
- One meaning, one glyph: a registry glyph used elsewhere is the same meaning, and the line says
  so with an `icon-role:` comment (`check:design` refuses it otherwise).
- On the homepage the capability glyphs render after hydration (`CapabilityGlyph`) into an empty
  box of the same size: inlining each glyph's CSS into the document would exceed the
  first-round-trip budget, and the box keeps the layout from shifting. Without JavaScript the
  overview and chapters keep their text, without the decoration.

## Motion

| Token | Value | Use |
|---|---|---|
| `--motion-fast` | 160 ms | feedback: copy confirmation, press, staggered items |
| `--motion-base` | 240 ms | state change: a decision, a metric, a workflow stage |
| `--motion-slow` | 520 ms | entrance: one-shot reveal, progress |
| `--motion-ease-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | state changes |
| `--motion-ease-entrance` | `cubic-bezier(0.16, 1, 0.3, 1)` | entrances |
| `--motion-ambient` | 1,800 ms | the homepage ambient scene's one radial ripple, played once; its only consumer is `AmbientField` ([ambient scene](#ambient-scene)) |

- **Inventory.** Workflow stages (the stage's route, layer plate and panel), retrieval
  convergence, allow/deny, artifact verification and failure, validation verdicts, benchmark
  metric changes, copy feedback, the docs menu disclosure, one entrance per homepage section, and
  the homepage's [ambient scene](#ambient-scene). Nothing else moves, and nothing loops: the
  workflow has no continuous animation, even while it plays; `check:design` rejects `infinite`.
- **Progressive enhancement.** The server HTML is the complete, readable state. `useReveal` arms
  only content that is wholly below the viewport at mount (no visible-hidden-visible flash), uses
  one observer for all of a page's sections, never replays, and does nothing on narrow screens, with reduced motion or
  without `IntersectionObserver`. Controls render disabled until mounted, so nothing shifts.
- **Separate mechanisms.** Mount (`onMounted`), viewport (`IntersectionObserver`), load (`fetch`
  on demand, e.g. the search index) and product state (component refs) are never mixed.
- **Reduced motion.** Tokens collapse globally in `main.css`. An exceptional animation (the
  retrieval stagger) has its own `prefers-reduced-motion` rule next to it. `useReducedMotion` lets scripts skip timers and observers and settle the final state; step
  controls and textual state stay.
- **Lifecycle.** Playback stops on pause, next, reset, leaving the viewport, a hidden page and
  unmount; every timer is cleared; a finished run does not restart itself.
- **Async results.** A result computed for input that has since changed is discarded (the
  artifact demo's generation counter); busy state is cleared in `finally`; failures and
  unsupported APIs are shown, never swallowed.

## Ambient scene

The one decorative motion on the site, added at the owner's request (#116, revised in #129) and
kept narrow, so principle 4 holds everywhere else. `check:design` enforces the mechanical parts
(`ambient-scene`, `no-loop`); `tests/e2e/homepage.spec.ts` the behaviour.

| Rule | Detail |
|---|---|
| One owner, one place | `AmbientField`, placed only by the homepage, behind its hero; `aria-hidden`, no pointer events, behind the content (`-z-10` in an isolated hero), no layout of its own; no other file declares `ambient-` keyframes |
| Geometry, not illustration | a sparse, irregular field of star-like dots in `--ui-text-muted`, fading out towards the edges: eight dots, each repeating on its own tile whose sizes share no factor, so the field does not visibly repeat. CSS gradients only: no canvas, WebGL, image, filter, blend mode or colour, and no random number, so the server and the client draw the same field. The forge stack stays the only motif |
| Finite motion | one ripple from the centre of the hero outwards on `--motion-ambient` (1,800 ms, its only consumer): four rings of the same field, brighter (`--ui-text-toned`), light up in turn and fade, so no dot moves. Played once and never replayed: not on hover, focus, a theme change, a resize or a return to the top. No interaction pulse, and no continuous motion: a continuous ambient default needs a separate owner decision |
| Compositor only | keyframes change `opacity` and `transform`; no filter, no layout property, no moving text or controls; nothing runs once the ripple settles (the idle window records no layout, style recalculation or script) |
| Armed by script, static otherwise | the ripple runs only after mount, with `IntersectionObserver`, and without reduced motion; without JavaScript, with reduced motion or without the observer the field is drawn and nothing moves. A change to reduced motion disarms it for good. The scene has its own `prefers-reduced-motion` rule |
| Lifecycle | `useSceneVisibility` pauses it off screen and while the page is hidden; no timer and no frame loop |

## The validation demo

`ValidationDemo` shows recorded fixtures (`apps/website/data/validation/`), never a second engine:
`scripts/record-validation.ts` records each fixture's graph with the published
`@comforge/validation` pinned in `apps/website/package.json`, and the build re-evaluates it with
the same engine as a supplied graph whose content digests must match the fixture. The pin must be
the newest recorded release (`releases/records/validation/`), and a language is labelled
published only when that release's policy schema accepts its analyzer; otherwise it is
`implemented, not released` or `planned`, with no demo. The parity test re-records every graph
(Rust where `cargo` is available). Dependency validation only: authorization decisions stay in
`PolicyExplorer`.

## Reuse inventory

| Component | Owns | Used by |
|---|---|---|
| `SiteHeader`, `SiteFooter`, `SiteLogo`, `ThemeToggle` | site chrome | `app.vue` |
| `DocsSearch` | search modal, lazy index, shortcuts | `SiteHeader` |
| `DocsPage` | docs layout: breadcrumb, previous/next inside a sequence, TOC, edit link, version context | `/docs/**`, `/integrations/**` |
| `content/DocsDiagram` | a Mermaid diagram in a doc: both themes' images, its description, the source disclosure, the scrolling frame ([diagrams](website.md#diagrams)); `app/components/content/` holds the components Markdown blocks name | docs pages (`::docs-diagram`, written by `scripts/sync.ts`) |
| `DocsNavTree` | the documentation tree from `docs/pages.json`: groups, sub-groups as native `<details>`, the current page | `DocsPage` (sidebar and mobile menu) |
| `FlagshipWorkflow` | the workflow simulation, its playback and its status (ready, playing, paused, complete); its stages live in `utils/workflow.ts` | `/` (as a lazy chunk with a five-stage fallback), `/showcase` |
| `utils/homepage.ts` | the homepage's own content (the hero's copy, clients, the lifecycle and validation schematics, links further in) and its pure derivations from the generated facts (the hero's command, the evidence figures) | `/` |
| `utils/validation.ts` | the wording of a language's validation state, the homepage's language list and the fallback's list of published languages | `/`, `ValidationDemo` |
| `AmbientField` | the homepage's ambient scene ([rules](#ambient-scene)) | `/` |
| `ValidationDemo` | recorded validation fixtures: source, graph edge, finding, exit status ([the demo](#the-validation-demo)) | `/` |
| `ForgeStack` | the forge motif: the four layers as hexagonal plates on one spine (decorative, `aria-hidden`) | `FlagshipWorkflow`, `/` (heading the four layers, from 640 px) |
| `CapabilityList` | the four layers as chapters: one sentence each, its recorded outcome (`LayerProof`), the boundaries it keeps, its reference | `/` |
| `utils/capabilities.ts` | the capabilities, their glyphs and the icon roles ([icons](#icons)) | `/`, `CapabilityList`, `CapabilityGlyph`, `FlagshipWorkflow`, `ArtifactLifecycle` |
| `CapabilityGlyph` | a capability's glyph at a role, rendered after hydration into a same-size box | `/`, `CapabilityList` |
| `MechanismFlow` | a schematic: an ordered list labelled "(schematic)", stacked on a narrow screen; more than four steps are numbered and wrap into a grid until `xl` | `/` (`#capabilities` lifecycle, `#validation`), `/security` (test-first) |
| `LayerProof` | a layer's mechanism and outcome at a glance from typed facts that `lib/proofs.ts` validates out of the demos' structured evidence (`docs/demos/data/`); server-rendered, labelled "Recorded", every label following the recorded state, linking the transcript | `CapabilityList` |
| `ProofStrip` | the four recorded outcomes in one line each, linking to their chapters; the same facts as `LayerProof` | `/` (`#capabilities`) |
| `ValidationVerdicts` | the three validation outcomes of the published language as small import graphs with their verdict and exit status, server-rendered from the build-time fixtures | `/` (`#validation`) |
| `CodeCopy` | commands with copy feedback: tabbed, or `compact` for one command | `/`, `/security` (test-first) |
| `utils/setupPrompt.ts` | the setup prompt generator's pure functions: the prompt text, the validated URL options and why a capability cannot be chosen, over the catalog `scripts/sync.ts` builds from the CLI's `src/adoption.ts` (`lib/adoption.ts`) | `/start` |
| `URadioGroup`, `USelect`, `UCheckbox`, `UTextarea`, `UFormField` (Nuxt UI) | form controls: label, focus, keyboard and theming; disabled until mounted, so the server HTML is a complete, readable state | `/start` |
| `BenchmarkExplorer` | metric/view selection, bars and table | `/benchmarks` |
| `PolicyExplorer` | real policy decisions over fixtures | `/showcase`, `/security` |
| `ArtifactLifecycle` | manifest and in-browser SHA-256 verification | `/showcase` |
| `ComparisonMatrix`, `StatusBadge` | the comparison grid and status labels | `/compare`, `/compare/*` |
| `useSite`, `useDocsNav` | generated repository facts, docs tree (groups and sub-groups in manifest order) | pages and components |
| `useReducedMotion` | the motion preference: one media-query listener for the page | motion consumers |
| `useReveal` | the one-shot reveal of a page's sections: one observer for all of them | `/` |
| `useSceneVisibility` | whether a moving scene can be seen: one observer for the scene and the page's visibility | `AmbientField`, `FlagshipWorkflow` |

Before adding a component, search this table; extend an owner rather than adding a sibling. A
change to this table belongs in the same pull request as the component change.

## Checks

```sh
cd apps/website
bun run check:design   # motion tokens only, reduced-motion pairs, no loops, the ambient scene, the icon grammar, no orphan global rules, no React, no selector after :global
bun run test:e2e       # includes no-JS, reduced motion, observer fallback and playback lifecycle
```
