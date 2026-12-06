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

## Motion

| Token | Value | Use |
|---|---|---|
| `--motion-fast` | 160 ms | feedback: copy confirmation, press, staggered items |
| `--motion-base` | 240 ms | state change: a decision, a metric, a workflow stage |
| `--motion-slow` | 520 ms | entrance: one-shot reveal, progress |
| `--motion-ease-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | state changes |
| `--motion-ease-entrance` | `cubic-bezier(0.16, 1, 0.3, 1)` | entrances |

- **Inventory.** Workflow stages, retrieval convergence, allow/deny, artifact verification and
  failure, benchmark metric changes, copy feedback, the docs menu disclosure, and one entrance per
  homepage section. Nothing else moves.
- **Progressive enhancement.** The server HTML is the complete, readable state. `useReveal` arms
  only content that is wholly below the viewport at mount (no visible-hidden-visible flash), uses
  one observer per scene, never replays, and does nothing on narrow screens, with reduced motion or
  without `IntersectionObserver`. Controls render disabled until mounted, so nothing shifts.
- **Separate mechanisms.** Mount (`onMounted`), viewport (`IntersectionObserver`), load (`fetch`
  on demand, e.g. the search index) and product state (component refs) are never mixed.
- **Reduced motion.** Tokens collapse globally in `main.css`. An exceptional non-token animation
  (the workflow's signal, the retrieval stagger) has its own `prefers-reduced-motion` rule next to
  it. `useReducedMotion` lets scripts skip timers and observers and settle the final state; step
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
| `DocsPage` | docs layout: sidebar, mobile menu, TOC, edit link, version context | `/docs/**`, `/integrations/**` |
| `FlagshipWorkflow` | the workflow simulation and its playback | `/`, `/showcase` |
| `CapabilityList` | the six capabilities | `/` |
| `CodeCopy` | tabbed commands with copy feedback | `/` |
| `BenchmarkExplorer` | metric/view selection, bars and table | `/benchmarks` |
| `PolicyExplorer` | real policy decisions over fixtures | `/showcase`, `/security` |
| `ArtifactLifecycle` | manifest and in-browser SHA-256 verification | `/showcase` |
| `ComparisonMatrix`, `StatusBadge` | the comparison grid and status labels | `/compare`, `/compare/*` |
| `useSite`, `useDocsNav` | generated repository facts, docs tree | pages and components |
| `useReducedMotion`, `useReveal` | motion preference, one-shot reveal | motion consumers |

Before adding a component, search this table; extend an owner rather than adding a sibling. A
change to this table belongs in the same pull request as the component change.

## Checks

```sh
cd apps/website
bun run check:design   # motion tokens only, reduced-motion pairs, no orphan global rules, no React
bun run test:e2e       # includes no-JS, reduced motion, observer fallback and playback lifecycle
```
