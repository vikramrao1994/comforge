# 0007 — The website is a generated, static view of this repository

Status: accepted.

The developer website lives in `apps/website`: a Nuxt 4 application with Nuxt UI, Tailwind CSS
and Nuxt Content, prerendered to static files. It has its own `package.json` and lockfile, is
outside the package workspace, and is never published to npm.

## Decisions

- **Generated, not copied.** `apps/website/scripts/sync.ts` reads `docs/`, `evidence/`,
  `releases/` and each package's `package.json` and `CHANGELOG.md` at build time and writes what
  the site renders into a Git-ignored directory. No fact the site states is maintained twice.
  Numbers shown outside the rendered docs are listed in `apps/website/data/claims.json`, and the
  build fails when one no longer equals the value derived from its source.
- **Real decisions in demos.** The security explorer shows the decisions of the published
  `@comforge/core` `evaluateLifecycleAction`, computed at build time from fixture evidence. The
  artifact demo verifies a fixture's SHA-256 in the browser with WebCrypto. No demo calls a
  server or touches a repository.
- **Static only.** No server routes, no API, no MCP endpoint, no credential and no model call.
  Search is a client-side index built at build time. `scripts/check-output.ts` fails the build on
  a secret-shaped string, a shipped source map, a broken internal link or a bundle over budget.
- **Comparisons are evidence.** `apps/website/data/compare.json` records, per tool and
  capability, a status (native, integration, not documented, not applicable), the documented
  scope, a caveat, a primary source and its version or access date. "Not documented" is never a
  claim of absence. The register is schema-checked on every build.
- **Isolated CI.** Job `website` of `.github/workflows/ci.yml` (a workflow of its own at
  first; [CI and impact routing](../contributing/ci.md)) runs only when the site or one of its
  sources changes or the change is broad, installs only the website's lockfile, and holds no
  credential. Package CI, release
  rehearsal and the release workflow are unchanged.
- **Palette.** A restrained slate identity aligned with the owner's design system (advisory review
  M22–M25 on #85, superseding the graphite and ember of the first design inputs): primary action
  `#1F2937` on a white canvas in light, and a derived dark theme (`#0F172A` canvas, `#E2E8F0`
  action) that does not come from that design system. Semantic green, red and amber mean success,
  denial and warning only. The README, npm badges and every generated brand asset, diagram, chart
  and demo use the same palette ([visual identity](../contributing/visual-identity.md)).

## Consequences

A docs change can break the site build (a heading the install snippets depend on, a claim whose
source changed). That is intended: the site then fails in CI instead of stating something stale.
Hosting is Cloudflare Workers static assets (`wrangler.jsonc` at the repository root, which builds `apps/website`), built by Cloudflare's
Git integration that the owner connected; previews come from pull requests and production from
`main`. Connecting, configuring and promoting are owner actions; no workflow here deploys.
