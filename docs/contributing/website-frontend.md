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
   unless the user started it.
5. **Structural detection.** CSS owns layout and breakpoints; `IntersectionObserver` owns
   visibility; composables own behavioural differences (`useReducedMotion`, `useReveal`).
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
| 1 | Hero: outcome headline, one sentence, one primary action (quickstart), one secondary (workflow), the install command, the workflow | `index.vue`, `CodeCopy compact`, `FlagshipWorkflow` | the install command is the quickstart's first command, read from the generator |
| 2 | Evidence band | `index.vue` | values from the generator; each figure sits under the wording of its record in `data/claims.json`; the campaign's limits are in the same band |
| 3 | The four layers (context, governance, artifacts, ledger) | `CapabilityList` | same order as the plates of `ForgeStack` |
| 4 | Recipes: the three install paths | `CodeCopy` | verbatim from the quickstart |
| 5 | Compatibility | `index.vue` | one row per client, linked to its integration page |
| 6 | Go deeper | `index.vue` | links only: reference detail stays in the docs and on its own page |

The forge motif (`ForgeStack`) is the only illustration. It is drawn with the palette tokens, has
no gradient or glow, and is never the only carrier of a state: the row beside a plate changes
weight and has `aria-current`.

## Motion

| Token | Value | Use |
|---|---|---|
| `--motion-fast` | 160 ms | feedback: copy confirmation, press, staggered items |
| `--motion-base` | 240 ms | state change: a decision, a metric, a workflow stage |
| `--motion-slow` | 520 ms | entrance: one-shot reveal, progress |
| `--motion-ease-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | state changes |
| `--motion-ease-entrance` | `cubic-bezier(0.16, 1, 0.3, 1)` | entrances |

- **Inventory.** Workflow stages (the stage's route, layer plate and panel), retrieval
  convergence, allow/deny, artifact verification and failure, benchmark metric changes, copy
  feedback, the docs menu disclosure, and one entrance per homepage section. Nothing else moves,
  and nothing loops: the workflow has no continuous animation, even while it plays.
- **Progressive enhancement.** The server HTML is the complete, readable state. `useReveal` arms
  only content that is wholly below the viewport at mount (no visible-hidden-visible flash), uses
  one observer per scene, never replays, and does nothing on narrow screens, with reduced motion or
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

## Reuse inventory

| Component | Owns | Used by |
|---|---|---|
| `SiteHeader`, `SiteFooter`, `SiteLogo`, `ThemeToggle` | site chrome | `app.vue` |
| `DocsSearch` | search modal, lazy index, shortcuts | `SiteHeader` |
| `DocsPage` | docs layout: breadcrumb, previous/next inside a sequence, TOC, edit link, version context | `/docs/**`, `/integrations/**` |
| `DocsNavTree` | the documentation tree from `docs/pages.json`: groups, sub-groups as native `<details>`, the current page | `DocsPage` (sidebar and mobile menu) |
| `FlagshipWorkflow` | the workflow simulation, its playback and its status (ready, playing, paused, complete) | `/`, `/showcase` |
| `ForgeStack` | the forge motif: the four layers as hexagonal plates on one spine (decorative, `aria-hidden`) | `FlagshipWorkflow`, `CapabilityList` |
| `CapabilityList` | the four layers as chapters: what each does, the boundary it keeps, its reference | `/` |
| `CodeCopy` | commands with copy feedback: tabbed, or `compact` for one command | `/` |
| `BenchmarkExplorer` | metric/view selection, bars and table | `/benchmarks` |
| `PolicyExplorer` | real policy decisions over fixtures | `/showcase`, `/security` |
| `ArtifactLifecycle` | manifest and in-browser SHA-256 verification | `/showcase` |
| `ComparisonMatrix`, `StatusBadge` | the comparison grid and status labels | `/compare`, `/compare/*` |
| `useSite`, `useDocsNav` | generated repository facts, docs tree (groups and sub-groups in manifest order) | pages and components |
| `useReducedMotion`, `useReveal` | motion preference, one-shot reveal | motion consumers |

Before adding a component, search this table; extend an owner rather than adding a sibling. A
change to this table belongs in the same pull request as the component change.

## Checks

```sh
cd apps/website
bun run check:design   # motion tokens only, reduced-motion pairs, no orphan global rules, no React
bun run test:e2e       # includes no-JS, reduced motion, observer fallback and playback lifecycle
```
