# Docs rendering 001: Mermaid diagrams on the website and Markdown parity (issue #133)

The website showed every Mermaid diagram in the docs as its raw source in a code panel. It now
renders all seven as static images, light and dark, from the same fences GitHub renders. An
audit of the rest of the Markdown pipeline found one more defect in what the docs use today: links
written after a fence mentioned in inline code were not rewritten for the site. It also found a
narrow-screen overflow and two latent risks (GitHub alerts and raw HTML). All are fixed or guarded
in the same change, and rendering found three defects in the diagrams' own source. Specification: issue #133. Base: `fc77d22`. Tested
head: the head this report is committed in.

**State: implemented, not deployed.** Deployment follows the existing hosting path after a
person merges.

## Root cause

Reproduced on `fc77d22` (`bun run generate`): the Artifact exchange page, the repository policy
page, the architecture page (four diagrams) and the guided benchmark page contain
`<pre class="… language-mermaid …">` with the diagram's source text, in both themes and without
JavaScript. Nothing in the pipeline renders a diagram:

- `scripts/sync.ts` copies each doc to Nuxt Content with its links rewritten, and leaves code
  fences alone.
- Nuxt Content (MDC) turns a ` ```mermaid ` fence into an ordinary code block. Shiki has no
  `mermaid` grammar in the site's list (`nuxt.config.ts`), so it is plain text.
- The site loads no diagram runtime.

[Documentation 002](documentation-002.md#limitations) recorded the gap for npm ("Mermaid diagrams
render on GitHub, not on npm"); the website inherited it unnoticed.

## Inventory

Every Mermaid fence in `docs/`, found with the Markdown parser (GitHub-flavoured, so a fence
shown as an example inside a longer fence is not counted). 132 files were read (with this
report); seven fences were found. The website guide's new example is nested and is not one. Full data: [`inventory.json`](../../evidence/docs-rendering-001/inventory.json).

| Page | Line | Heading | Type | Digest | Before | After |
|---|---|---|---|---|---|---|
| `docs/concepts/artifact-exchange.md` | 12 | Artifact exchange | `flowchart LR` | `158c39a74c5b2630` | raw code | image, 1839 × 96 |
| `docs/concepts/repository-policy.md` | 11 | Repository policy | `flowchart LR` | `cde72eb67a886ab4` | raw code | image |
| `docs/concepts/architecture.md` | 20 | Packages | `flowchart TD` | `f8a6af2a484b916c` | raw code | image |
| `docs/concepts/architecture.md` | 49 | Knowledge investigation | `sequenceDiagram` | `82a0d8a8596d35e0` | raw code | image |
| `docs/concepts/architecture.md` | 68 | Governed lifecycle | `stateDiagram-v2` | `3c6aefb851a422f2` | raw code | image |
| `docs/concepts/architecture.md` | 91 | Adoption layers | `flowchart BT` | `e5aa87d321542e52` | raw code | image |
| `docs/benchmarks/guided-integration-001.md` | 86 | Results | `xychart-beta` | `0e2a93fc3c4dbe60` | raw code | image |

The digest is the first 16 hex characters of the SHA-256 that names the assets
(`docs/assets/mermaid/<digest>-{light,dark}.svg`). Rendered URLs are
`/docs-assets/mermaid/<digest>-<theme>.svg`.

### Source defects found by rendering

Rendering found four defects in the diagrams' source. GitHub's renderer
uses the same grammar, so the diagrams there were most likely wrong too; that was not checked on
GitHub.

- **Knowledge investigation:** `search "why was X decided" (lexical; hybrid only with your
  embedder)`. A `;` ends a Mermaid statement, so the rest of the line was parsed as a new statement
  and the diagram failed to parse. Now `(lexical, or hybrid with your embedder)`.
- **Governed lifecycle:** `revise (a review asks for changes; same branch, same pull request)`.
  The same `;`, and here it did not fail: Mermaid drew five stray states (`;`, `same`, `branch,`,
  `pull`, `request)`). Now `(a review asks for changes, same branch and pull request)`.
- **Repository policy:** a node named `graph`, a reserved word. It failed to parse. Renamed to
  `depgraph`; the visible label is unchanged.
- **Guided benchmark chart:** Mermaid ranges a chart's y-axis to the data, so the bars started
  near 300 thousand tokens and their heights overstated the differences (G2's bars looked close to
  zero). The generator (`tooling/benchmarks/guided.ts`) now starts the axis at zero.

A `;` outside quotes is now refused with its line (`lib/diagrams.ts`), so this class of mistake
cannot come back silently.

## Renderer decision

| Option | Result |
|---|---|
| Mermaid in the browser | rejected: `mermaid.min.js` 12.4.1 is 5.8 MB (1.66 MB gzip) of script on docs pages, nothing visible without JavaScript, and the specification's default is no client runtime |
| `@mermaid-js/mermaid-cli` at build time | rejected: it brings Puppeteer and a second Chromium, and Cloudflare's build (`bun install && bun run generate`, `wrangler.jsonc`) installs no browser. Whether its build image can run one was not established, so relying on it would put hosting at risk |
| A layout engine without a browser | not trialled: a second implementation of Mermaid's grammar and layout would draw differently from GitHub, and support for all four of the corpus's types was not established |
| **Pinned Mermaid in the Playwright Chromium the site already tests with, rendered by a developer command; committed SVGs named by the digest of their input; checked on every build** | chosen |

The chosen design follows the repository's existing convention for generated assets
([visual identity](../contributing/visual-identity.md#assets-and-their-sources): brand,
diagrams, charts and demos are committed SVGs with a generator and a check). That is the
"explicit existing generated-asset convention" that [decision 0007](../decisions/0007-website.md)'s
ignored-output rule defers to. The build and Cloudflare need neither Mermaid nor a browser:
`hosting:check` (Wrangler dry run) passes unchanged.

- **Versions and licences.** `mermaid` 12.4.1 (MIT, the current release on npm, published
  2026-12-04) and `playwright-core` 1.65.2 (Apache-2.0), the version the website's
  `@playwright/test` already pins. They are pinned in `apps/website/renderer/package.json` with its
  own `bun.lock`, which `bun run diagrams` installs. Mermaid unpacks to about 130 MB, so it is
  kept out of the site's lockfile. The site's lockfile gains only direct entries for Markdown
  parser packages it already had (`mdast-util-from-markdown` 2.1.0, `mdast-util-gfm` 3.1.0,
  `micromark-extension-gfm` 3.0.0, `mdast-util-to-string` 4.0.0, `@types/mdast` 4.0.4).
- **One owner per decision.** `lib/markdown.ts` parses; `lib/diagrams.ts` decides what a diagram
  fence is, which sources are accepted, the configuration of both themes (from `PALETTE` in
  `tooling/brand/brand.ts`), the digest, the asset names, the SVG allowlist and the page block;
  `renderer/render.ts` renders; `scripts/sync.ts` checks and places; `DocsDiagram` displays. The
  fence is the only source. Nothing is converted by hand or kept twice.
- **Reproducibility.** Two consecutive renders write byte-identical files (`0 written`). The bytes
  depend on the fonts of the rendering machine (text is measured to lay out the boxes), so they are
  not compared between machines. The digest names the input; the allowlist and budget check the
  output. A palette, Mermaid or post-processing change changes every digest, so the build fails
  until the diagrams are rendered again. `tooling/brand/brand.ts` is therefore a website source
  (`lib/sources.ts`).

## Threat model and sanitizer coverage

Diagram text and the Markdown around it are treated as untrusted. The defences are layered, and
each is tested in `tests/logic/diagrams.test.ts` and `tests/logic/markdown.test.ts`:

| Threat | Defence |
|---|---|
| Configuration override (`%%{init}%%`, front matter) to loosen security or load fonts or styles | refused in the source; Mermaid's `secure` keys; `securityLevel: "strict"` |
| Links and callbacks (`click`, `call`, `href`, `javascript:`, any URL) | refused in the source; the SVG allowlist has no `a` or `href` |
| HTML in labels, `foreignObject`, script, event attributes | the source allows only `<br/>`; `htmlLabels: false`; the SVG allowlist refuses `script`, `foreignObject`, `image`, `use`, `a`, every `on*` and unknown attribute |
| CSS that fetches or executes (`url()`, `@import`, `@font-face`, `expression`, escapes) | the allowlist refuses any of them in attributes and `<style>`; `url()` may only point at an id in the same file |
| Arbitrary colours (`style`, `classDef`, `:::`) | refused; colours come from the palette |
| Resource exhaustion | 8,000 bytes and 120 lines per source; `maxTextSize`, `maxEdges` 200; a 20 s timeout per rendering |
| Network access while rendering | the page has no origin, the context is offline, and every request is aborted |
| Path traversal in asset names | names are derived only from a 64-hex digest; any other value throws |
| A stale, missing or failing rendering | every build checks every fence's two assets (present, allowlisted, in budget) and every committed asset (named by a fence); the failure names the doc's file and line and the command to run |
| Execution in the reader's browser | the SVG is shown with `<img>`, in which SVG runs no script and loads nothing; no CSP change was needed |
| Raw HTML in a doc (`<script>`, `<iframe>`, `<img onerror>`) | `lib/markdown.ts` refuses any element outside `a, br, sub, sup, kbd, details, summary`, any other attribute and `javascript:`/`data:` URLs. Found by the audit: MDC strips event handlers but keeps a `<script>` element, and the CSP allows inline scripts |

Malformed syntax fails at `bun run diagrams` with Mermaid's parse error and the file and line;
it can never reach the site, because an unrendered fence has no asset and fails the build. A
missing browser fails with the install command. The renderer runs with the developer's
permissions; it reads only `docs/` and writes only `docs/assets/mermaid/`.

## Page

Each fence becomes a `::docs-diagram` block (`app/components/content/DocsDiagram.vue`):

- **Two `<img>`s**, light and dark, with explicit width and height, `loading="lazy"`. The site's
  theme class shows one in CSS; without JavaScript the site is light and the light image shows.
- **Name and description.** `alt` is the diagram's `accTitle`. `aria-describedby` points at its
  `accDescr`, visually hidden. Both are written in the fence, so GitHub uses them too. The
  guided chart's description lists every value, generated from the evidence by
  `tooling/benchmarks/guided.ts`.
- **Wide diagrams** scroll inside a focusable region labelled "Diagram:" and the diagram's
  title. They are never drawn below three quarters of their size, so labels stay legible, and
  never wider than their own size. Overlay scrollbars hide that a frame scrolls, so after
  hydration a frame that does says "Scroll sideways for the rest"; without JavaScript it still
  scrolls. "Open full size" links the current theme's SVG.
- **Source.** A native `<details>` ("Diagram source") holds the original text as an ordinary code
  block, with the existing copy button. No extra heading or anchor.
- **Search** indexes the diagram's title and description where the diagram stands, not its
  source.
- **Style.** The diagrams use the palette's slate tokens and draw their own panel. Mermaid's
  animation rules, drop shadows and gradients are removed; nothing moves. Edge-label backgrounds
  are opaque (Mermaid draws them at half opacity, so a line crossed the text).

## Markdown parity

The same parser counted every construct in the 132 files (`inventory.json`). What the docs use
renders as on GitHub: tables in 108 files (including `\|` in code cells), nested lists (24),
relative images (22), blockquotes (20), kept anchors `<a id>` (26), HTML comments (46), `<sub>`
(1), backslash escapes and long code lines (49, which scroll and become focusable). Constructs no
doc uses were checked with MDC directly, using the site's parser and options:

| Construct | Site before | Severity | Now |
|---|---|---|---|
| Mermaid fence | raw source in a code panel | high (7 diagrams) | rendered ([page](#page)) |
| A link after a fence written in inline code (` ```mermaid ` in prose) | not rewritten: `scripts/sync.ts` paired fences with a pattern, so the inline mention paired with the next real fence and the links between them stayed repository-relative (404 on the site). Inline code that looked like a link was rewritten | medium (found when this report's own links broke the build) | code ranges come from the parser; on the 132 docs only this report's output changes |
| Long inline code (`packages/validation/test/boundary.test.ts`) | widened the architecture page by 82 px at 320 px | medium | wraps (`.prose-content`, `overflow-wrap: anywhere`) |
| GitHub alert `> [!NOTE]` | MDC reads `[!NOTE]` as its own span syntax and shows "!NOTE" as text | medium (latent: not used, but likely) | refused by the build with the rewrite (`> **Note:** …`) |
| Raw `<script>` or other HTML | `<script>` kept in the page | high (latent) | refused by the build |
| Math `$…$` | shown as text | low (not used) | documented difference |
| ` ```console ` (14 blocks) | plain, not highlighted | low | documented difference |
| Footnotes, task lists, strikethrough, autolinks, `<details>`, duplicate headings | same as GitHub | — | unchanged |

Alerts are not rendered as callouts. Nuxt UI's callouts mark their kind with an icon and a colour
only, and green and red mean success and denial on this site
([website frontend](../contributing/website-frontend.md#styling-ownership)). A design for them is
the owner's decision. The differences are documented in
[the website guide](../contributing/website.md#markdown-on-the-site).

## Measurements

One machine (macOS arm64, Bun 1.4.1), one session; base and head built alternately, three times
each ([`measurements.json`](../../evidence/docs-rendering-001/measurements.json)).

| Measure | Base `fc77d22` | Head | Budget |
|---|---|---|---|
| `bun run generate`, median of 3 | 8.84 s (8.35–8.89) | 9.64 s (9.49–10.47) | — |
| `bun scripts/sync.ts --check` | 0.12–0.16 s | 0.76–0.80 s | — |
| HTML pages | 147 | 148 (this report) | — |
| Client JavaScript, gzip | 564,303 B | 565,516 B (+1,213, `DocsDiagram`) | 625,000 |
| Largest chunk, gzip | 183,486 B | 183,484 B | 210,000 |
| Homepage document, gzip | 14,316 B | 14,315 B | 14,400 |
| Search index, gzip | 102,695 B | 103,653 B (+958, mostly this report) | 105,000 |
| All HTML, raw | 18,022,560 B | 18,282,142 B (+259,582, mostly this report) | — |
| Artifact exchange page, gzip | 18,139 B | 18,918 B | — |
| Architecture page (4 diagrams), gzip | 17,256 B | 18,281 B | — |
| Mermaid SVGs shipped | 0 | 14, 119,309 B raw | 10,240 B each, one named exception |
| Client Mermaid runtime | none | none | none |
| Requests to another origin on diagram pages | not measured | 0 (e2e, both themes) | 0 |

Each diagram's light SVG, raw and gzip: chart 9,699 / 1,469 B; Artifact exchange 6,186 / 1,512;
lifecycle 15,640 / 2,978 (the exception); knowledge sequence 5,961 / 1,580; repository policy
7,741 / 1,826; adoption layers 4,809 / 1,382; packages 9,604 / 1,948. Dark files are within
15 bytes of their light ones. Images load lazily, and the hidden theme's image is not fetched (checked in Chromium: the architecture page requests only the current theme's four SVGs).

The build is 0.8 s slower, nearly all of it in `sync`. Parsing all docs with the GFM parser takes
about 0.7 s. A first version parsed each doc three times (2.0 s); each text is now parsed at most
once, and only when it can contain what is looked for. No budget changed.

## Verification

On the tested head ([`tests.json`](../../evidence/docs-rendering-001/tests.json)):

- **Website:** `sync:check`, `check:design`, 149 unit tests, `generate`, `typecheck`,
  `check:output` (7 diagrams, no raw Mermaid, links and frozen anchors), `hosting:check`
  (Wrangler dry run) and 176 end-to-end tests, all passing.
- **New end-to-end checks** (`tests/e2e/diagrams.spec.ts`): every diagram is its theme's image and
  loads, in light and dark; the theme toggle switches them; all seven are visible without
  JavaScript and the source opens natively; keyboard focus reaches the frame (arrow keys scroll
  it) and the disclosure, and the copy control is present; no diagram page overflows at 320, 390,
  640, 768, 1024 or 1440 px (320 and 640 stand for 400% and 200% zoom of 1280 px), and no image is
  drawn below 74% of its size; no request goes to another origin. Axe (WCAG 2.2 A/AA) now also
  covers the architecture and Artifact exchange pages in both themes.
- **Unit tests** (`diagrams.test.ts`, `markdown.test.ts`): the fixtures in the
  [threat model](#threat-model-and-sanitizer-coverage), each diagram type, nested and ordinary
  fences, duplicates, missing, stale and failing assets, budgets, digests and the output check.
- **Repository:** lint, typecheck, `bun run validate` (24 validators, including the published
  hygiene, architecture and security engines) and `bun run test` (3,018 passing, 0 failing).
- **Screenshots** of Artifact exchange in light, dark, without JavaScript and at 390 px, the
  lifecycle diagram, the repository policy diagram and the guided chart, before and after, taken
  by [`screenshots.ts`](../../evidence/docs-rendering-001/screenshots.ts), are attached to the pull
  request.
- **Not performed:** manual screen-reader and physical-device checks. CI runs on the pull
  request.

## Ownership after the change

| Decision | Owner |
|---|---|
| How a doc is parsed; which Markdown and HTML the site refuses | `apps/website/lib/markdown.ts` |
| What a diagram is, accepted sources, theme configuration, digest, asset names, SVG allowlist, budget exceptions, page block | `apps/website/lib/diagrams.ts` |
| Rendering and post-processing | `apps/website/renderer/render.ts` (`bun run diagrams`) |
| Checking and placing on every build | `apps/website/scripts/sync.ts` (`placeDiagrams`) |
| Display: images, description, disclosure, scrolling frame | `apps/website/app/components/content/DocsDiagram.vue` |
| No raw diagram or nameless image in the output | `apps/website/scripts/check-output.ts` |
| Author rules | [website guide: diagrams](../contributing/website.md#diagrams), [writing guide](../contributing/writing.md#visual-assets) |

## Limits and residual risks

- **Re-rendering needs a browser.** `bun run diagrams` needs the Playwright Chromium. CI does not
  re-render; it checks that the committed assets match the fences' digests and pass the
  allowlist. An SVG rendered on another machine can differ in text metrics.
- **Fonts.** The SVGs name Arial, Helvetica and Liberation Sans (metric-compatible). A reader
  whose system has none of them gets a fallback font, and a long label could then touch its box.
- **One budget exception.** The lifecycle state diagram is 15.6 KB (10 KB budget; about 3 KB
  gzip as served). Its path geometry alone is over 5 KB; it is named in `BUDGET_EXCEPTIONS` with
  its reason.
- **Owner actions.** Cloudflare's build watch paths (a project setting) should gain
  `tooling/brand/brand.ts` ([CI](../contributing/ci.md#operator-action-cloudflare-build-watch-paths)).
  The site is not deployed by this change.
- **Not performed.** Manual screen-reader and physical-device checks. Axe, keyboard, zoom-width,
  no-JavaScript and theme checks are automated in the e2e suite.
- **Deferred.** Callouts for GitHub alerts (a design decision), math, highlighting for
  `console` blocks, and diagram types the docs do not use.
