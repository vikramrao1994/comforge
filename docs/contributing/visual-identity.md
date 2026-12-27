# Visual identity and presentation assets

Comforge presents itself as a developer library: restrained, readable in light and dark themes,
and honest about what each picture shows. Every visual asset is generated from code in this
repository and checked in CI, so none of them can drift from its source.

## Identity

| Element | Decision | Why |
|---|---|---|
| Mark | an accent tile with a prompt chevron and cursor bar | Comforge is used from a terminal and by agents that run commands; the mark says "developer tool" without borrowing any product's symbol |
| Wordmark | lowercase `comforge`, geometric monoline strokes drawn as paths | renders identically with no font installed (on GitHub, npm and in the social card) |
| Headline | *Your agents write code. Comforge makes the work hold together.* | says what the reader already has (agents that write code) and what Comforge adds (the context, rules and evidence that make that work hold together); first the homepage's hero (#162), then by the owner's decision the README, the social card and the prepared About text, so they say one thing. It replaced *Give your coding agents more than a codebase.* (#147). Compared blind with the owner's positioning line *Your tools. Your agents. No lock-in.* in #165: two of three assessors understood this headline sooner, so it stays, and that line stands directly under it on the homepage ([homepage-006](../reports/homepage-006.md#revision-2-positioning)) |
| Homepage headline | *Your agents change. Your engineering context stays.* | on the homepage since #227 R3, on the owner's request: beside a scene that shows it, what stays is the point. The README, the social card and the About text keep the headline above until the owner decides otherwise |
| Category | *An open-source engineering harness for the agents you already use* | says what kind of thing it is, and that it is not itself an agent |
| Palette | restrained slate: ink `#0f172a` / `#f8fafc`, muted `#475569` / `#94a3b8`, accent `#1f2937` / `#e2e8f0`, canvas `#ffffff` / `#0f172a` (light / dark), one source for every generated asset and the website (`PALETTE` in `tooling/brand/brand.ts`, mirrored by `apps/website/app/assets/css/main.css`) | aligned with the owner's design system; monochrome so that colour is left for meaning; every text pairing has a contrast ratio of at least 4.5:1 |
| Signal | cyan `#0e7490` / `#67e8f9`, `#a5d8e8` on code panels, the website only (`--site-signal`, `--site-code-signal`) | the visual grammar's one accent (#165): a live path or a binding, never decoration and never alone (a weight, border or label changes with it); restrained, so the slate identity stays monochrome everywhere else |
| Counterexample colour | amber `#b45309` / `#f59e0b`, charts only | marks a result where Comforge is larger, so it is never mistaken for a saving (kept on purpose) |
| People in diagrams | warm amber-tinted boxes | marks owner and human actions, distinct from software (kept on purpose) |
| Homepage background | one ambient scene behind the hero only: a sparse, irregular field of star-like dots in the slate tokens, with one ripple from the centre that plays once, CSS only (`AmbientField`; [its rules](website-frontend.md#ambient-scene)) | requested by the owner for the product-first homepage (#116), the sweep replaced by the ripple in #129; it is geometry, not a second illustration: the forge stack stays the only motif, and there is no colour, glow or image asset |
| Icons | monochrome Lucide line glyphs in `currentColor`, one glyph per capability, three sizes by role (32 px section, 20 px feature, 16 px for a link's arrow); decorative, beside the text they mark ([the icon rules](website-frontend.md#icons)) | lets a reader find a capability by shape without adding colour or a second motif; the text, not the glyph, carries the meaning |
| Schematics | a mechanism in a few labelled steps (three for one capability), in text and borders only, marked "(schematic)" | explains how something works without implying a measurement; readable without CSS or a picture |
| Homepage visuals | recorded output only: transcript excerpts, the documents a search found, verdicts, one initiative's stages and the cross-agent run, read from the demos at build time (#162, #165; [recorded evidence](website-frontend.md#recorded-evidence)) | the product is shown working; a visual cannot drift from what the CLI printed. A handoff is drawn from a recorded step, and a build fails if the step does not carry it ([scenes](website-frontend.md#scenes)) |
| Visual grammar | nodes, hairline connectors, rails, agents' faces, evidence packets and a precision grid, in the slate tokens plus the signal; the shared-repository map shows what agents share ([the grammar](website-frontend.md#visual-grammar)) | one drawing language that makes the homepage recognizably Comforge's and carries the evidence, instead of generic illustration or card walls; the social card keeps the headline and mark (#165 left it unchanged: the grammar needs the page's links and labels to mean anything) |

## Assets and their sources

| Asset | Source | Regenerate | Checked by |
|---|---|---|---|
| `docs/assets/brand/comforge-logo-{light,dark}.svg`, `comforge-mark.svg`, `social-preview.svg` | `tooling/brand/brand.ts` | `bun run brand` | `bun run validate brand` |
| `docs/assets/brand/social-preview.png` (1280×640) | rasterized from `social-preview.svg` | `bun tooling/brand/social.ts` (needs agent-browser) | presence only |
| `docs/assets/diagrams/*.svg` | `tooling/brand/diagrams.ts` | `bun run brand` | `bun run validate brand` |
| `docs/assets/mermaid/*-{light,dark}.svg` | the Mermaid fences in `docs/`, rendered by `apps/website/renderer/render.ts` ([diagrams](website.md#diagrams)) | `bun run diagrams` in `apps/website` | every site build (`scripts/sync.ts`): present, allowlisted, in budget, none unused |
| `docs/assets/charts/*.svg` | `tooling/benchmarks/charts.ts`, from `evidence/benchmarks/*.json` and `evidence/case-study/*.json` | `bun run benchmarks:summary` | `bun run validate benchmarks` |
| `docs/demos/*.md`, `docs/assets/demos/*.svg` | `tooling/demos/demos.ts`, by running each scenario | `bun run demos` | `bun run validate demos` (re-records) |
| output shown in the root README | copied from a demo transcript | — | `bun run validate excerpts` |

Rules for new assets:

- **Generated, not drawn by hand.** Add a generator and a check, as above.
- **Own background.** Diagrams and charts draw their own panel and switch palette with
  `prefers-color-scheme`, so they stay legible on either GitHub theme and on npm. Mermaid
  diagrams are the exception: GitHub draws the fence itself, and the site has one SVG per theme
  that follows its theme toggle.
- **Accessible.** Every SVG has a `<title>` and a `<desc>` that states its content in words;
  Markdown images have alt text; every demo has a text transcript.
- **Small.** SVG over raster. Two kinds of raster image exist: the social preview GitHub requires, and the
  captures of the desktop application the website shows (`apps/website/public/desktop/captures/`,
  WebP, at most 160,000 B each and 2,000,000 B in all). A capture is made by
  `apps/website/scripts/capture-desktop.ts` from a released commit, listed with its checksum in
  `apps/website/data/desktop-captures.json`, and labelled where it is shown as the released window
  over synthetic data. No other screenshot is committed: evidence screenshots go to the issue or
  pull request as artifacts.
  Budget: 10 KB per chart or demo SVG; 35,000 B per documentation diagram rendered from a Mermaid
  fence (raised on issue #145 from 10 KB, which needed an exception for the lifecycle state
  diagram; none is needed now). An exception is named with its reason next to the generator and
  may only raise a budget.
- **Honest.** A demo shows recorded output only, names its synthetic GitHub and lists every
  normalized value. A chart reads every number from evidence and names its unit, versions and
  kind of comparison.

## Package READMEs

Each package README has the same sections in the same order: install, quick example, what it
provides, compatibility, limitations, documentation. npm renders a README without the
repository, so package READMEs use absolute links and images only (`bun run validate links`
enforces this). A README is part of the package: a change reaches npm with that package's next
release, and published releases are never rewritten.

## Repository metadata (prepared; applied by the owner)

Repository settings are changed by the owner, not by a pull request. Prepared values:

- **About:** Your agents write code. Comforge makes the work hold together: an open-source engineering harness
  for recorded decisions, agent-security checks, verified file exchange and governed pull
  requests. CLI, MCP server and TypeScript SDK.
- **Website:** `https://comforge.dev`
- **Topics:** `ai-agents`, `coding-agents`, `agent-harness`, `mcp`, `model-context-protocol`,
  `github`, `pull-requests`, `developer-tools`, `cli`, `governance`, `typescript`
- **Social preview:** upload `docs/assets/brand/social-preview.png` (1280×640 PNG, 62 KB;
  Settings → General → Social preview). Regenerate it from `social-preview.svg` with
  `bun tooling/brand/social.ts` if the headline changes.
