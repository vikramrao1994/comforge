# Homepage 002: a product-first homepage, polyglot validation and a restrained ambient scene (issue #116)

The homepage of the developer website (`apps/website`) now leads with the product's outcome. It
shows deterministic validation as a capability with an honest language scope, and it has the
one ambient background the owner asked for. The static Nuxt architecture, the components, the
tokens and the hosting are unchanged. Specification: issue #116. Base: `192d079`.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Owner request and the design-policy amendment

The specification asked for a subtle, Vercel-inspired animated background. That conflicts with
the frontend rules (principle 4: nothing moves for decoration, nothing loops). The conflict is
resolved by a narrow, written amendment, not by an undocumented exception:

- [website-frontend.md#ambient-scene](../contributing/website-frontend.md#ambient-scene) defines
  the one permitted scene. It has one owner (`AmbientField`), is `aria-hidden`, takes no pointer
  events and uses the slate tokens only.
- Its motion is finite. One entrance sweep runs on the new, documented `--motion-ambient`
  (1,800 ms), once. A pulse on `--motion-slow` runs once per hover or focus of a hero action.
  Keyframes change only `opacity` and `transform`.
- It is static without JavaScript, with reduced motion (at startup or after a change) and
  without `IntersectionObserver`. It pauses off screen and while the page is hidden, and uses no
  timer or frame loop.
- `check:design` gains two blocking checks. `no-loop` rejects `infinite` site-wide. `ambient-scene`
  enforces the owner, `aria-hidden`, no pointer events, a run-once count on an allowed token,
  compositor-only keyframes, no timers, and whole-selector `:global()`.
- A continuous ambient default was not implemented: it needs a separate owner decision.
- [visual-identity.md](../contributing/visual-identity.md) records the scene as geometry, not a
  second illustration. The forge stack stays the only motif.

Sources consulted for direction, all accessed 2026-12-09 (nothing copied):

- `https://vercel.com/home` returned an agent-oriented text version, so its visual hero could not
  be observed and nothing here is derived from it.
- `https://vercel.com/geist/introduction` names the grid "a core part of the Vercel aesthetic".
- `https://vercel.com/geist/colors` sets gray as the default "for text, icons, fills, borders, and
  dividers". That matches this site's slate-only scene.
- Neither Geist page covers motion; the motion rules here are this repository's own.

## Audit

| Finding on the base | Change |
|---|---|
| Split hero; the workflow beside the headline; no validation section | centred hero, workflow in its own `#workflow` section, new `#validation` section |
| "lets deterministic code decide **every write**", "evidence **anyone** can verify", "**every** write decided by code", "each write **recorded once**", "the ledger records each write once" (hero, `CapabilityList`, `FlagshipWorkflow`) | each write *Comforge makes*; "a write made outside Comforge is outside its control"; the ledger *settles an interrupted write instead of repeating it* (idempotent reconciliation, not exactly-once) |
| 4 px horizontal overflow at 320 px, both themes (the evidence band's quality figure) | fixed; tested at 320–1440 px in both themes |
| Workflow controls 28 px, code tabs 38 px, copy button 24–32 px on touch screens | 44 px under `pointer: coarse` (desktop unchanged); tested |
| Homepage document 14,237 B gzip against 14,400 | 13,036 B (below) |

## Structure

| Order | Section | Reuse |
|---|---|---|
| 1 | Centred hero: "Give agents context. Give their work boundaries.", one sentence, Get started (quickstart) and Explore the workflow (`#workflow`), the quickstart's first command, metadata; the agent strip (Claude Code, Codex, OpenCode, ChatGPT, Cursor, any MCP client) linked to integrations; the ambient scene | `CodeCopy compact`, `AmbientField` (new) |
| 2 | Evidence band: the four figures with their claim-register conditions and the negative campaign | unchanged; adds "cost is a cache-neutral estimate rather than a bill" |
| 3 | The workflow | the same `FlagshipWorkflow` as `/showcase`, lazily loaded on `/`, with a five-stage server fallback from `utils/workflow.ts` |
| 4 | Four layers | `CapabilityList`; validation is a capability and the lifecycle gate, not a fifth layer |
| 5 | "Different languages. One set of rules." | language states, what each check reads, where it is enforced, `ValidationDemo` (new) |
| 6 | Recipes | `CodeCopy` |
| 7 | Go deeper | links |

The headline replaces "Keep their work accountable." The new line names the outcome the
validation section shows (boundaries), and governance and evidence remain in the sentence and
the layers. The separate compatibility section folded into the hero's strip, which keeps each
client's note and link.
Screenshots compare each width and theme before and after. They are attached to issue #116 as
verified artifacts bound to the commit each shows, not committed: [before](https://github.com/vikramrao1994/comforge/issues/116#issuecomment-7545883128),
[after](https://github.com/vikramrao1994/comforge/issues/116#issuecomment-7545893075) and [ambient motion](https://github.com/vikramrao1994/comforge/issues/116#issuecomment-7545907019).

## Polyglot validation and language gating

The language states are generated, never typed by hand (`lib/validationDemo.ts`):

| Language | State at build | Derived from |
|---|---|---|
| TypeScript / JavaScript | published | the policy schema of the pinned `@comforge/validation` (release 0.5.0, published and recorded) accepts `typescript` |
| Rust (bounded) | published | accepts `rust` |
| Go | published | accepts `go` (released in 0.5.0, #114) |
| Any other language | your graph | a supplied graph, diagnostic unless the policy trusts its producer |

The site's pin must equal the newest recorded release in `releases/records/validation/`, or the
build fails. Go was "implemented, not released" against 0.4.0 at first delivery; once 0.5.0 was
released and recorded, pinning it turned Go "published" with no page change. The section separates what reads the graph
(architecture and hygiene import rules) from what does not (hygiene file rules, the security
policy judged on the trusted base). It also says an advisory CI check does not block.

## The validation demo

Nine fixtures in `apps/website/data/validation/`: TypeScript, Rust and Go, each with an allowed
import, a domain → storage dependency and an unresolved import the policy marks incomplete. The
forbidden cases are legal code: a type-only TypeScript cycle, a Rust `use` cycle, and a Go
domain → storage import with no cycle (Go rejects import cycles).

| Step | Command and engine |
|---|---|
| Record | `bun scripts/record-validation.ts`: the pinned `@comforge/validation` (release 0.5.0, published and recorded) exports each fixture's graph (`comforge architecture graph`), with `ts-morph` 28.0.0, `web-tree-sitter` 0.27.2, `tree-sitter-rust` 0.24.0, `tree-sitter-go` 0.25.0, `cargo metadata` (Go needs no toolchain) |
| Build | `scripts/sync.ts`: the same engine re-evaluates each recorded graph as a supplied, trusted graph (`comforge architecture validate --graph graph.json`); its own checks verify every fixture file's SHA-256 against the graph |
| Check | the build fails when a verdict differs from the case or the graph is not accepted; the parity test re-records every graph (Rust with `cargo`) and compares byte for byte |

| Case | TypeScript | Rust | Go |
|---|---|---|---|
| allowed | pass, exit 0 | pass, exit 0 | pass, exit 0 |
| forbidden | fail, exit 1 (`layer-dependencies`) | fail, exit 1 (`layer-dependencies`) | fail, exit 1 (`layer-dependencies`) |
| incomplete | incomplete, exit 4 ("1 unresolved imports") | incomplete, exit 4 | incomplete, exit 4 |

The demo is labelled a recorded fixture. It uses radio groups, announces a verdict politely only
after the reader changes a selection, and states the outcome in text and with an icon. Its
server fallback summarizes all nine results. It runs no code and makes no request.

## Performance and budgets

Same machine, local static server, Chromium, 1440×900, three runs each
([before](../../evidence/homepage-002/before-metrics.json),
[after](../../evidence/homepage-002/after-metrics.json),
[budgets](../../evidence/homepage-002/budgets.json)):

| Measure | Before | After |
|---|---|---|
| Homepage document, gzip (budget 14,400 B) | 14,237 B | 13,036 B |
| All JavaScript, gzip | 552,191 B | 559,077 B (+6,886 B: the demo's lazy chunk and data) |
| Largest chunk, gzip | 183,417 B | 183,480 B |
| LCP, local | 80, 80, 80 ms | 76, 84, 84 ms |
| CLS | 0 | 0 |
| DOM elements | 531 | 682 |
| Running animations 3 s after load; infinite animations | 0; 0 | 0; 0 |
| Horizontal overflow, 320–1440 px, both themes | 4 px at 320 px | 0 |

A first version that server-rendered the workflow below the fold measured 16,564 B and was not
shipped. The budget was met by loading below-the-fold interactive scenes as chunks behind
complete server fallbacks, not by raising the budget. Lighthouse was not run: it is not installed
in this environment. These local LCP figures are not field data.

## Tests

| Check (`apps/website`) | Result |
|---|---|
| `sync:check`, `check:design`, `typecheck`, `check:output`, `hosting:check` | pass |
| `test` (Vitest) | 56 pass: design rules including `no-loop` and `ambient-scene` (with negative cases), demo parity and verdicts, language states, the pin |
| `test:e2e` (Playwright, desktop and Pixel 7) | 158 pass |

The new `tests/e2e/homepage.spec.ts` covers:

- no horizontal scroll at 320, 360 (400 % zoom of 1440), 390, 768, 1024 and 1440 px in both themes;
- 44 px targets on a touch screen;
- the hero's first screen;
- the ambient sweep runs once and settles, with no loops;
- a pulse on hover and on keyboard focus;
- static with reduced motion at startup, disarmed when the preference changes, static without
  `IntersectionObserver`;
- paused off screen and while hidden;
- Go published and demonstrated: pass, fail with exit 1, incomplete with exit 4;
- keyboard selection with announcement only on change;
- axe WCAG 2.2 A/AA with motion on, after the lazy chunks load.

The existing axe suite (both themes) and the no-JavaScript test now cover the homepage
fallbacks; the server-rendered workflow is checked on `/showcase`. Two motion tests now bring the
below-the-fold workflow on screen first. They measured viewport coordinates, and an
`IntersectionObserver` reports only changes it sees between frames.

Found and fixed during testing: Vue drops whatever follows a `:global()` part of a scoped
selector, so the first pulse rule animated the whole hero. The e2e pulse test caught it, and
`check:design` now rejects the pattern.

Manual screen-reader and real-device checks were not performed.

## Revision: release records, Go and the header at 1024 px

The pull request's first CI run failed one test that passed locally: 30 px of horizontal scroll
at 1024 px in both themes. The cause was the site header, not the homepage: from 1024 px the main
nav shares the row with "Search docs ⌘K", the theme toggle and GitHub, and wider Linux font
metrics pushed the row past the viewport. With letter spacing raised by 0.03 to 0.1 em locally,
the overflow reproduced (9 to 77 px). The search button is now icon-only from 1024 to 1280 px
(its name stays for assistive technology), and every width from 1024 to 1440 px measures 0 px at
up to 0.1 em.

After the release round of ledger 0.1.1, validation 0.5.0, cli 0.18.3 and mcp 0.12.3, the same
revision adds the four verified release records (`release:record`), and pins
`@comforge/validation` on the site at release 0.5.0, with three Go fixtures. After it: homepage document
13,040 B gzip, JavaScript 559,512 B, Vitest 62 pass, Playwright 158 pass. Recipe 10 now plans
`@comforge/core`: with ledger 0.1.1 recorded, the planner refuses to plan it again
(`version-published`).

## Limitations

- The workflow on `/` needs JavaScript; without it the five stages read as text and
  `/showcase` renders the full simulation.
- Before and after screenshots come from one local environment, not an independent UX study.
- The demo shows recorded fixtures of published releases only.

## What remains

| Step | Owner |
|---|---|
| Review and merge the pull request; the existing hosting builds and deploys it | owner |
| Adopt the ledger 0.1.1, validation 0.5.0, cli 0.18.3 and mcp 0.12.3 records as planning baselines, then move the harness, example pins and "published" labels: `comforge.security.json` denies modifying `releases/**`, so this needs a policy change of its own first | owner |
