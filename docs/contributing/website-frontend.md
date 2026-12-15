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
3. **One implementation, many entry points.** A behaviour has one component wherever it appears:
   the workflow simulation is `FlagshipWorkflow` (on `/showcase`, `variant="full"` adds
   commands), the setup prompt is `utils/setupPrompt.ts` on `/start` and on the homepage. Do not
   fork behaviour or chrome for a second page.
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

The homepage tells one story, top to bottom, in seven chapters (#162): the claim, a recorded
session, then what makes it work (context, rules, delivery), the measured proof and the way in.
Each chapter is a kicker, a heading, one or two sentences and **one visual**; the depth stays in
the docs it links. A new section goes where its subject belongs, not at the end, and adds a
visual, not a wall of feature cards.

| Order | Chapter (anchor) | Owner | Rule |
|---|---|---|---|
| 1 | Claim: full-bleed over the ambient scene; kicker (the category), the headline in two lines, one sentence, the primary action (`/start`, "Get started"), an outline action to `#session` ("Watch it work"), the install command and the clients, each linked to its integration page with how far it was verified | `index.vue`, `utils/homepage.ts` (`HERO`, `CLIENTS`), `CodeCopy compact`, `AmbientField` | the install command is the quickstart's first command, read from the generator |
| 2 | A recorded session (`#session`), a dark band in both themes | `SessionReplay`, `lib/session.ts` | real transcript output only ([below](#recorded-evidence)); it says how many runs its scenes come from; playback starts only when the reader asks |
| 3 | Repository intelligence (`#knowledge`): text beside the convergence of documents into the cited section | `ContextFlow`, `lib/proofs.ts` | path, lines, size and index head are the recorded ones |
| 4 | Governance (`#governance`): what an agent may do, each verdict with what decides it and where it holds; then architecture rules (`#validation`): the three recorded verdicts and, on request, every language | `OperationGate`, `ValidationVerdicts`, `ValidationDemo` (in a `UCollapsible`) | hard blocks, the one allowed decision and advisory guidance are told apart by label and icon; each boundary in the words of [tool-call enforcement](../concepts/tool-call-enforcement.md) and [known limitations](../troubleshooting/known-limitations.md) |
| 5 | Delivery (`#workflow`, `#artifacts`, `#ledger`): one recorded initiative from specification to pull request, then the verified file exchange and the reconciled write | `DeliveryTrail` | one commit from verify to pull request; the full simulation is linked on `/showcase` |
| 6 | Proof (`#proof`, heading `#measured`): the four figures, oversized, each under its claim-register condition; comparator, sample and status beside them; the method and the negative campaign linked | `index.vue`, `utils/homepage.ts` (`measuredFigures`, `campaignMethod`) | every value from the generator (`data/claims.json`, `data/benchmarks.json`) |
| 7 | Get started (`#start`): the agent, the setup prompt (copy, or every option on `/start`), the three install paths, the docs | `AgentSetup`, `CodeCopy` | the prompt is `renderPrompt` with its defaults; the choice travels to `/start` in its URL |

`index.vue` places the chapters and owns their scale: one inner grid up to 96 rem (1,536 px),
text columns of about 60 characters, one chapter rhythm, full-width bands (canvas, muted, and the
dark code surface for the session and the proof), and a fluid type scale: the hero 80–112 px on
a desktop and 36–48 px on a phone, chapter headings 48–72 px (36 px on a phone), the figures
oversized. Its words and derivations live in `utils/homepage.ts`, where they are unit-tested,
including a ceiling on the page's own copy.

The chapters' interactive visuals below the claim (`SessionReplay`, `OperationGate`,
`AgentSetup`) hydrate when they come into view (`hydrate-on-visible`): their chunks stay out of
the document's head, so they do not compete with its first paint on a slow connection (#162
measured +165 ms of mobile LCP when they were preloaded). Their server HTML is complete, and
their controls are disabled until hydrated, as everywhere else.

The homepage document has a budget of 35,000 B gzip (`bun run check:output`). It was 14,400 B, the
first round trip; the owner raised it on issue #145 so that recorded outcomes can be
server-rendered visuals that read without JavaScript, accepting that a first visit may pay a
second round trip. The budget is a ceiling, not a target: an interactive demo still loads as its
own chunk (`ValidationDemo`, only when opened), and full transcripts are links, not inlined. The
other ceilings, all gzip: largest JavaScript chunk 250,000 B, all client JavaScript 900,000 B,
search index 250,000 B ([docs-skill-001](../reports/docs-skill-001.md#budgets)).

### Recorded evidence

The homepage's visuals show recorded output, never an illustration of it. `lib/session.ts`
reads the demos' text transcripts (`docs/demos/*.md`), which CI re-records on every pull request,
and selects whole steps by their command; `lib/proofs.ts` reads the demos' structured evidence.
A transcript that no longer says what the page states fails the build. Two display rules are the
only changes to a recorded step: a subshell `( cd <checkout> … )` is shown as its commands, and a
display filter (`| jq …`, `| grep …`) as `| …`. The search's highlight markers (`«term»`) are
drawn as emphasis rather than as characters; the text is otherwise as recorded. The forge motif (`ForgeStack`) stays the only
illustration, inside the workflow; the schematics (`MechanismFlow`) say how a mechanism works,
never what it measured, and are labelled "(schematic)".

## Icons

Icons are monochrome Lucide glyphs from the local bundle (no network request), in
`currentColor`. Each capability has one glyph, owned by `utils/capabilities.ts`
(`CAPABILITY_ICONS`); a component imports it from there instead of naming the glyph.

| Role | Size | Where | Rule |
|---|---|---|---|
| section | 32 px (`ICON_ROLE.section`) | a section's kicker, where a page gives one a glyph (none on the homepage since #162) | one per section; beside the heading it decorates |
| feature | 20 px (`ICON_ROLE.feature`) | beside a feature's name (the workflow takes its glyph names from the registry and keeps its own size) | beside the name it decorates |
| functional | 16 px (`ICON_ROLE.functional`) | a link's arrow; Nuxt UI controls (copy, search, theme) keep their own sizes | part of a control; the control has an accessible name |

- A glyph is decorative and `aria-hidden`: the text beside it carries the meaning, so the page
  reads the same without it. `check:design` enforces it for `<UIcon>` in `index.vue`,
  `MechanismFlow`, `FlagshipWorkflow`, `OperationGate` and `DeliveryTrail`. A verdict's glyph
  (blocked, allowed, advisory) always has its word beside it.
- One meaning, one glyph: a registry glyph used elsewhere is the same meaning, and the line says
  so with an `icon-role:` comment (`check:design` refuses it otherwise).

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
  convergence (on the homepage, `ContextFlow`'s connectors drawing once into the cited section
  when first seen), allow/deny and the governance gate's verdict, artifact verification and
  failure, validation verdicts, benchmark metric changes, copy feedback, the docs menu
  disclosure, one entrance per homepage section, the recorded session's playback (a line printed,
  a scene changed, only after the reader presses play), and the homepage's
  [ambient scene](#ambient-scene). Nothing else moves, and nothing loops: neither the workflow
  nor the session has a continuous animation, even while it plays; `check:design` rejects
  `infinite`.
- **Progressive enhancement.** The server HTML is the complete, readable state. `useReveal` arms
  only content that is wholly below the viewport at mount (no visible-hidden-visible flash), uses
  one observer for all of a page's sections, never replays, and does nothing on narrow screens, with reduced motion or
  without `IntersectionObserver`. Controls render disabled until mounted, so nothing shifts.
- **Separate mechanisms.** Mount (`onMounted`), viewport (`IntersectionObserver`), load (`fetch`
  on demand, e.g. the search index) and product state (component refs) are never mixed.
- **Reduced motion.** Tokens collapse globally in `main.css`. An exceptional animation (the
  retrieval convergence) has its own `prefers-reduced-motion` rule next to it; with reduced
  motion the session's Play settles on its last scene, every line shown. `useReducedMotion` lets scripts skip timers and observers and settle the final state; step
  controls and textual state stay.
- **Lifecycle.** Playback stops on pause, next, reset, a scene chosen by hand, leaving the
  viewport, a hidden page and unmount; every timer is cleared; a finished run does not restart
  itself. A playback's pace is a reading time named beside it (the workflow's stage dwell, the
  session's per-line pace), not a motion token.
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
| `FlagshipWorkflow` | the workflow simulation, its playback and its status (ready, playing, paused, complete); its stages live in `utils/workflow.ts` | `/showcase` (linked from the homepage's delivery chapter) |
| `utils/homepage.ts` | the homepage's own words (the hero, the clients, each chapter's kicker, heading and lead, the links further in) and its pure derivations from the generated facts (the hero's command, the proof's figures and method) | `/` |
| `utils/validation.ts` | the wording of a language's validation state | `ValidationDemo` |
| `AmbientField` | the homepage's ambient scene ([rules](#ambient-scene)) | `/` |
| `ValidationDemo` | recorded validation fixtures: source, graph edge, finding, exit status ([the demo](#the-validation-demo)) | `/` (`#validation`, loaded when opened) |
| `ForgeStack` | the forge motif: the four layers as hexagonal plates on one spine (decorative, `aria-hidden`) | `FlagshipWorkflow` |
| `SessionReplay` | the recorded session: four scenes of transcript output in a fixed frame, user-started playback, its status, each scene's transcript link ([recorded evidence](#recorded-evidence)) | `/` (`#session`) |
| `lib/session.ts` | the session's scenes, the governance gate's recorded outcomes and the delivery trail, parsed from the demos' transcripts | `SessionReplay`, `OperationGate`, `DeliveryTrail` |
| `ContextFlow` | documents found converging into the cited section, with its provenance; the retrieval convergence | `/` (`#knowledge`) |
| `OperationGate` | operations an agent may try, each with its verdict (blocked, allowed, advisory), what decides it and where it holds | `/` (`#governance`) |
| `DeliveryTrail` | one recorded initiative from specification to pull request, the verified exchange and the reconciled write | `/` (`#workflow`) |
| `AgentSetup` | the homepage's setup prompt: the agent, copy, every other option on `/start` | `/` (`#start`) |
| `utils/capabilities.ts` | the capability glyphs and the icon roles ([icons](#icons)) | `FlagshipWorkflow`, `ArtifactLifecycle`, `ValidationVerdicts` |
| `MechanismFlow` | a schematic: an ordered list labelled "(schematic)", stacked on a narrow screen; more than four steps are numbered and wrap into a grid until `xl` | `/security` (test-first) |
| `ValidationVerdicts` | the three validation outcomes of the published language as small import graphs with their verdict and exit status, server-rendered from the build-time fixtures | `/` (`#validation`) |
| `CodeCopy` | commands with copy feedback: tabbed, or `compact` for one command | `/`, `/security` (test-first) |
| `utils/setupPrompt.ts` | the setup prompt generator's pure functions: the prompt text, the validated URL options and why a capability cannot be chosen, over the catalog `scripts/sync.ts` builds from the CLI's `src/adoption.ts` (`lib/adoption.ts`) | `/start`, `AgentSetup` |
| `URadioGroup`, `USelect`, `UCheckbox`, `UTextarea`, `UFormField` (Nuxt UI) | form controls: label, focus, keyboard and theming; disabled until mounted, so the server HTML is a complete, readable state | `/start` |
| `BenchmarkExplorer` | metric/view selection, bars and table | `/benchmarks` |
| `PolicyExplorer` | real policy decisions over fixtures | `/showcase`, `/security` |
| `ArtifactLifecycle` | manifest and in-browser SHA-256 verification | `/showcase` |
| `ComparisonMatrix`, `StatusBadge` | the comparison grid and status labels | `/compare`, `/compare/*` |
| `useSite`, `useDocsNav` | generated repository facts, docs tree (groups and sub-groups in manifest order) | pages and components |
| `useReducedMotion` | the motion preference: one media-query listener for the page | motion consumers |
| `useReveal` | the one-shot reveal of a page's sections: one observer for all of them | `/` |
| `useSceneVisibility` | whether a moving scene can be seen: one observer for the scene and the page's visibility | `AmbientField`, `FlagshipWorkflow`, `SessionReplay`, `ContextFlow` |

Before adding a component, search this table; extend an owner rather than adding a sibling. A
change to this table belongs in the same pull request as the component change.

## Checks

```sh
cd apps/website
bun run check:design   # motion tokens only, reduced-motion pairs, no loops, the ambient scene, the icon grammar, no orphan global rules, no React, no selector after :global
bun run test:e2e       # includes no-JS, reduced motion, observer fallback and playback lifecycle
```
