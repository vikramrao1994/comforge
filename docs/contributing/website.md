# The developer website

`apps/website` is the Comforge developer website: a static Nuxt site generated from this
repository's docs, evidence and release records ([decision 0007](../decisions/0007-website.md)).
It has its own lockfile, sits outside the package workspace and is never published to npm.

## Work on it

```sh
cd apps/website
bun install --frozen-lockfile
bun run dev            # sync the content, then a dev server on http://localhost:3000
```

Before changing a page or component, read [the frontend rules](website-frontend.md) and its
reuse inventory. Edit the docs in `docs/`, not in the site: the site re-reads them on every build. Pages, layouts
and interactive components live in `apps/website/app/`; the content adapter in
`apps/website/scripts/sync.ts`.

| File | What it holds |
|---|---|
| `apps/website/data/claims.json` | every number the site states outside the docs, with its source and derivation |
| `apps/website/data/compare.json` | the comparison register: one sourced, dated record per tool and capability |
| `apps/website/data/case-study.json` | the self-hosting case study, each step with its source |
| `docs/pages.json` | each docs page's group, sub-group, type and order: the sidebar, breadcrumbs, previous/next (only inside a sequence) and search's type labels and synonyms (`bun run validate pages`) |
| `apps/website/lib/sources.ts` | every repository path the site is generated from (the CI path filter) |
| `apps/website/lib/markdown.ts` | how the site parses a doc (GitHub-flavoured Markdown) and the constructs it refuses ([Markdown on the site](#markdown-on-the-site)) |
| `apps/website/lib/diagrams.ts`, `apps/website/renderer/`, `docs/assets/mermaid/` | Mermaid diagrams: the accepted sources, the renderer and the committed SVGs ([diagrams](#diagrams)) |
| `docs/demos/data/`, `apps/website/lib/proofs.ts` | the homepage's recorded proof: the structured evidence each demo records beside its transcript (`comforge-demo-evidence/v1`, re-recorded in CI), validated with schemas and joins; a missing, malformed or inconsistent fact fails the build |
| `releases/desktop/`, `apps/website/lib/desktop.ts` | the desktop application's release records, written by its release (`apps/desktop/scripts/release.ts record`): the Desktop page's versions, files, checksums, signing states and defects, and the update feed installed applications ask (`/desktop/updates/preview.json`: the newest record with a feed, otherwise a baseline that offers nothing). A record that does not hold together fails the build |
| `apps/website/data/desktop-captures.json`, `apps/website/public/desktop/captures/`, `apps/website/scripts/capture-desktop.ts` | the desktop application's captures ([captures](#desktop-captures)) |
| `apps/website/data/media.json`, `apps/website/public/desktop/media/`, `apps/website/scripts/studio-tour.ts`, `apps/website/lib/media.ts` | the videos and their provenance ([videos](#videos)) |
| `docs/demos/*.md`, `apps/website/lib/scenarios.ts` | the workflow playground's scenarios: each recorded step resolved from its demo transcript at build time |
| `apps/website/scripts/sync.ts` (`sectionText`) | the search index: a page whose prose is at most 6,000 characters whole, a longer one by section (each section's first 600 characters; a report's first 200), with every heading, keyword and diagram description |

## Check it

```sh
bun run sync:check     # claims equal their sources; the comparison register validates
bun run check:design   # motion tokens, reduced-motion pairs, timers, orphan global rules, scoped :global
bun run test           # unit tests (Vitest)
bun run generate       # static build into .output/public
bun run typecheck
bun run check:output   # secrets, internal links, raw Mermaid, bundle budgets
bun run test:e2e       # Playwright: routes, search, demos, motion lifecycle, no-JS, axe (light and dark)
```

The same steps run as job `website` of `.github/workflows/ci.yml` whenever the site or one of its
sources changes, or the change is broad ([CI and impact routing](ci.md)).

## Diagrams

A diagram is a Mermaid fence in the doc, the only source. GitHub renders the fence; the site shows
committed SVGs rendered from it, light and dark, as static images: no Mermaid or other script in
the browser, visible without JavaScript, nothing fetched from elsewhere.

````md
```mermaid
flowchart LR
  accTitle: How artifacts move between people and agents
  accDescr: A person attaches a mockup to an issue; the agent pulls it and attaches screenshots to the pull request.
  P[Person] -- mockup --> I[Issue]
  I -- pull --> A[Agent]
```
````

- **Types:** `flowchart`, `sequenceDiagram`, `stateDiagram-v2` and `xychart-beta`, the ones the
  docs use. Another type is refused until it is rendered, checked and themed on purpose.
- **Required:** `accTitle` (the image's name) and `accDescr` (what it shows, in words, announced
  with the image and indexed for search). GitHub uses both too.
- **Refused:** directives and front-matter configuration, `click` and `call`, URLs, HTML other than
  `<br/>`, `style`, `classDef` and `:::` (colours come from the palette), `;` outside quotes (it
  ends the statement, on GitHub too), more than 8 000 bytes or 120 lines, and a fence inside a
  list or quote.
- **Render** after changing a diagram, then commit `docs/assets/mermaid/`:

  ```sh
  cd apps/website
  bun run diagrams   # installs the renderer's own lockfile, renders, deletes assets no fence names
  ```

  It needs the Chromium that Playwright installs (`bunx playwright install chromium`); the site
  build does not. A failure names the doc's file and line.

How it works. `lib/diagrams.ts` finds each fence with the Markdown parser and names its assets by
a digest of everything that decides the picture: the source, the Mermaid version, both themes'
configuration and the post-processing. `renderer/render.ts` renders with the pinned Mermaid in
headless Chromium with every request refused, removes what an image never reads (unused
definitions, animation, data attributes), draws the diagram's own panel, and writes an SVG only
if it passes the allowlist (no script, `foreignObject`, link, external reference or event
attribute). `scripts/sync.ts` checks the committed assets on every build: a changed fence names
an asset that does not exist yet, so the build fails with the file, line and command above instead
of shipping a stale or raw diagram. `DocsDiagram` places both images (the theme class shows one),
a native disclosure with the source, and a full-size link; a wide diagram scrolls inside a
labelled frame at three quarters of its size or more.

The digest in a file name only says which source an asset claims to be; `bun run diagrams:check`
proves it. It re-renders every fence offline, writes nothing, and fails unless each committed SVG
is identical to its fresh rendering except for layout numbers (`d`, `x`, `width`, `transform`, …),
which follow the machine's font metrics and may differ by up to 8 px (Arial on macOS and
Liberation Sans on Linux differed by at most 4 px). A changed label, colour, element or attribute
fails. CI runs it in the website job after the browser step. The allowlist decodes character
references before it checks a value, as an XML parser does, so `&#117;rl(…)` is refused like
`url(…)`.
Each SVG has a budget of 35,000 B ([visual identity](visual-identity.md)); an exception names its
diagram and reason in `BUDGET_EXCEPTIONS`.

## Desktop captures

The pictures of the desktop application are captures, not drawings, and each is bound to a
release:

```sh
cd apps/website
bunx playwright install webkit chromium
bun scripts/capture-desktop.ts 0.1.5 --video   # a version with a record in releases/desktop/
```

The script takes the application's sources at exactly the record's commit (`git archive`, with
the website's `app/` at that commit, which the window imports by path), installs them with their
own lockfile, builds the application's own preview bundle and photographs the window in WebKit
under the packaged content security policy, in both themes, once each screen has settled after
its view transition. It writes WebP
files under `public/desktop/captures/<version>/` and the manifest `data/desktop-captures.json`.

- **What a capture is.** The released window over the application's synthetic test data. It is
  not a photograph of the packaged application on a desktop, and it shows no real repository,
  account or run. The manifest says so (`source: "fixture"`, `statement`), and `ProductCapture`
  repeats it under every picture.
- **Checked on every build.** A file that is not the bytes the manifest records, a manifest whose
  commit is not a committed release record's, a missing theme, or a capture over its budget
  (160,000 B each, 2,000,000 B in all) fails the build.
- **New screens** of a version that is not released yet are not captured for the site. They go to
  the pull request as artifacts.
- **A newer release** replaces the captures: the old version's files are removed with its
  manifest entries, so no page shows an older window as the current one (git keeps the history).

## Videos

A video on the site is a recording of a released window, never footage of something else and never
a generated picture. `--video` (above) records the Studio tour (`scripts/studio-tour.ts`) from the
same preview bundle, in WebKit, over the same synthetic data: three continuous takes (a job
approved and followed to its pull request, an agent's question answered, a blocked job and the
workflow lane), each state changed through the preview's fake engine the way the engine's records
change. ffmpeg trims each take's page load, crops WebKit's margin and joins the takes into one H.264
MP4 without sound. The script writes the video, a WebP poster, WebVTT captions generated from the
transcript, and the manifest `data/media.json`: the release and commit, the renderer, the
scenarios, how it was timed, every file's SHA-256 and size, the duration, the chapters, the
transcript and what the recording does not show.

- **Checked on every build** (`lib/media.ts`): a file that is not the bytes the manifest records,
  a release without a committed record, captions that do not say what the transcript says, a
  chapter or cue outside the video, or a file over its budget (4,000,000 B a video, 160,000 B a
  poster, 8,000,000 B in all) fails the build. Masters are never committed: the script keeps only
  the encoded file.
- **Shown by `MediaPlayer`**: the browser's own player with `preload="none"`, so no video byte is
  fetched until the reader presses play; captions on by default; no autoplay, loop or sound;
  the release, the commit and the synthetic data said beside it; chapters as links
  (`?chapter=<id>`, a closed list) and the transcript in a disclosure that works without
  JavaScript.
- **Re-recorded with each release** that changes what it shows, like the captures.

## Markdown on the site

The site renders the docs with Nuxt Content, not GitHub. What the docs use renders the same:
tables (including `\|` in code cells), nested lists, blockquotes, relative links and images,
kept anchors (`<a id>`), fenced code, `<sub>` and `<br/>`. Footnotes, task lists, strikethrough,
autolinks and `<details>` render too. The differences:

| Markdown | GitHub | Site |
|---|---|---|
| ` ```mermaid ` | a diagram | a diagram ([diagrams](#diagrams)) |
| GitHub alerts (`> [!NOTE]`) | a labelled callout | refused by the build: write `> **Note:** …` |
| raw HTML other than `a`, `br`, `sub`, `sup`, `kbd`, `details`, `summary` | mostly stripped | refused by the build: use Markdown |
| math (`$…$`, `$$…$$`) | typeset | shown as text (not used in the docs) |
| ` ```console ` and other languages outside the highlighter's list | highlighted | plain code |
| a long code line | scrolls | scrolls; a scrolling block is focusable |

## Manual accessibility and device checklist

Automated checks (axe in both themes, keyboard, reduced motion, accessibility-tree capture) run in
CI; these do not, and a release note must say which were done, by whom, with which versions.

- **VoiceOver (macOS Safari) and NVDA (Windows Firefox):** read the homepage top to bottom; the
  workflow announces "State n of 5: …" when it changes and nothing while idle; every control has
  a name and the active agent, capability and destination are announced as current; the search
  dialog traps focus and returns it on close; docs headings form an outline.
- **Real phones (iOS Safari, Android Chrome):** no horizontal scroll; the docs menu opens and
  closes by touch; controls are at least 44 px; the workflow's Next and Reset work by touch; the
  hero's install command scrolls sideways inside its panel, not the page; the system
  reduce-motion setting makes workflow stages change at once and stops section entrances.
- **Zoom 200% and 400% (desktop):** content reflows, nothing overlaps or is cut off.

## Update a comparison

Change `apps/website/data/compare.json`. Every record needs a primary source you read (official
docs or repository), its version or access date, and a status from: native, integration, not
documented, not applicable. "Not documented" means no documentation was found, never that the
feature is missing. Update `accessed` when you re-check a tool.

## Preview and hosting

The build is plain static files in `apps/website/.output/public`; any static host serves it.

```sh
bun run generate                           # canonical URLs, sitemap and robots.txt use https://comforge.dev (SITE_URL overrides)
bun scripts/serve.ts 4173                  # local preview of the static output
```

Hosting is Cloudflare Workers (static assets only). `wrangler.jsonc` at the repository root
names the Worker `comforge`, runs a custom build (`bun install --frozen-lockfile && bun run
generate` in `apps/website`, entered from the Git root), serves `apps/website/.output/public` with clean URLs and the
generated 404 page, and has no script, bindings or secrets. Wrangler is pinned in the root
lockfile, so Cloudflare's default `npx wrangler …` runs that version; `.node-version` selects
Node 24. `apps/website/public/_headers` sets the response headers (a strict
Content-Security-Policy, no framing, immutable caching of hashed build files); the local preview
server applies the same file, so the browser tests run under the deployed policy. Check the
configuration without an account: `bun run hosting:check` in `apps/website` (a Wrangler dry run
from the repository root, including the build; CI runs it too).

The owner connects the repository in the Cloudflare dashboard (Workers & Pages → `comforge` →
Settings → Builds).

Only `main` builds on Cloudflare: non-production branch builds are off (Settings → Builds →
Branch control), so a pull request gets no Cloudflare build; its GitHub checks (the website
workflow, including the Wrangler dry run) test it before merge.

| Setting | Value |
|---|---|
| Production branch | `main` |
| Non-production branch builds | off |
| Root directory | `apps/website` (an empty root also works: Wrangler finds `wrangler.jsonc` from either, and its custom build enters `apps/website` from the Git root) |
| Build command | `bun install --frozen-lockfile && bun run generate` |
| Deploy command | `bunx wrangler deploy` |

`apps/website/public/_redirects` holds the site's permanent redirects (`/showcase` to
`/workflows`, #203); a browser keeps a link's `#section` across them. Each also has a page that
forwards the same way, for any other static host and for the local preview.

If branch previews are wanted later, their deploy command must be `bunx wrangler preview`: with
Cloudflare previews, `wrangler deploy` and `wrangler versions upload` on a branch fail with "The
name in your wrangler.jsonc file … must match the name of your Worker".

| Setting | Value |
|---|---|
| Build watch paths (include, one entry per path, relative to the repository root) | `apps/website/**`, `docs/**`, `evidence/benchmarks/**`, `releases/records/**`, `releases/baseline/**`, `releases/desktop/**`, `packages/*/package.json`, `packages/*/CHANGELOG.md`, `tooling/benchmarks/guided.ts`, `tooling/brand/brand.ts`, `wrangler.jsonc`, `.node-version`; or `*` |
| Custom domain | `comforge.dev` (Settings → Domains & Routes → Custom domain); optionally `www.comforge.dev` with a Redirect Rule from www to the bare domain |
| Build variables | none required: the site's origin is `https://comforge.dev` (`apps/website/lib/site.ts`); `SITE_URL` overrides it for another host; optionally `WRANGLER_SEND_METRICS` = `false` |

To check a deployed preview with the same browser suite (routes, no third-party requests, search,
demos, motion, accessibility, response headers): `LIVE_URL=<preview URL> bun run test:e2e:live`
in `apps/website`.

The build clones the whole repository: the site is generated from `docs/`, `evidence/` and the
release records at the repository root. No workflow in this repository deploys, and merging to
`main` is what makes Cloudflare deploy production. Analytics are not included; Plausible (or
Cloudflare Web Analytics) needs a privacy and consent review first.

## Rollback

The site has no state. To roll back, open the Worker's Deployments in the Cloudflare dashboard and
roll back to an earlier version (`wrangler rollback` does the same from a shell with the owner's
credentials), or build the static output from the earlier commit and deploy that. Nothing in this repository deploys, so a
broken build never reaches a host by itself.

## Open decisions

- **Focus colour.** The source design system's exact focus colour was not available; the site's
  focus ring uses the primary action colour at full strength (one rule in `main.css` replaces
  Nuxt UI's 25%-alpha halo), which meets 3:1 against the canvas in both themes; controls on a code
  panel use the panel's foreground colour.
- **Domain.** `comforge.dev`, registered with Cloudflare and attached to the Worker as a custom
  domain by the owner. Previews keep their `workers.dev` addresses; their canonical links point at
  `https://comforge.dev`.
- **Analytics.** None. Any analytics needs an explicit privacy decision.
