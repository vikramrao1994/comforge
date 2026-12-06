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
| `apps/website/lib/sources.ts` | every repository path the site is generated from (the CI path filter) |

## Check it

```sh
bun run sync:check     # claims equal their sources; the comparison register validates
bun run check:design   # motion tokens, reduced-motion pairs, timers, orphan global rules
bun run test           # unit tests (Vitest)
bun run generate       # static build into .output/public
bun run typecheck
bun run check:output   # secrets, internal links, bundle budgets
bun run test:e2e       # Playwright: routes, search, demos, motion lifecycle, no-JS, axe (light and dark)
```

The same steps run in `.github/workflows/website.yml` on any change to the site or its sources.

## Manual accessibility and device checklist

Automated checks (axe in both themes, keyboard, reduced motion, accessibility-tree capture) run in
CI; these do not, and a release note must say which were done, by whom, with which versions.

- **VoiceOver (macOS Safari) and NVDA (Windows Firefox):** read the homepage top to bottom; the
  workflow announces "State n of 5: …" when it changes and nothing while idle; every control has
  a name and the active agent, capability and destination are announced as current; the search
  dialog traps focus and returns it on close; docs headings form an outline.
- **Real phones (iOS Safari, Android Chrome):** no horizontal scroll; the docs menu opens and
  closes by touch; controls are at least 44 px; the workflow's Next and Reset work by touch; the
  system reduce-motion setting stops the workflow's flow cue and section entrances.
- **Zoom 200% and 400% (desktop):** content reflows, nothing overlaps or is cut off.

## Update a comparison

Change `apps/website/data/compare.json`. Every record needs a primary source you read (official
docs or repository), its version or access date, and a status from: native, integration, not
documented, not applicable. "Not documented" means no documentation was found, never that the
feature is missing. Update `accessed` when you re-check a tool.

## Preview and hosting

The build is plain static files in `apps/website/.output/public`; any static host serves it.

```sh
SITE_URL=https://<host> bun run generate   # canonical URLs and sitemap use SITE_URL
bun scripts/serve.ts 4173                  # local preview of the static output
```

Preparing a host is an owner action. For Vercel (a candidate, not a decision): root directory
`apps/website`, install `bun install --frozen-lockfile`, build `bun run generate`, output
`.output/public`, environment variable `SITE_URL`. Preview deployments need the owner to connect
the repository; no workflow here deploys. Analytics are not included; Plausible is an option that
needs a privacy and consent review first.

## Rollback

The site has no state. To roll back, use the host's "promote previous deployment", or build the
static output from the earlier commit and deploy that. Nothing in this repository deploys, so a
broken build never reaches a host by itself.

## Open decisions

- **Palette.** The site uses the slate palette aligned with the owner's design system (review M22–M25
  on #85); the [visual identity](visual-identity.md) of the README and npm assets names a teal
  accent. The owner decides whether those assets follow. That design system's exact focus colour was
  not available; the site's focus ring uses the primary action colour, which meets 3:1 against
  every surface in both themes.
- **Domain and host.** No domain is bought and no host is connected.
- **Analytics.** None. Any analytics needs an explicit privacy decision.
