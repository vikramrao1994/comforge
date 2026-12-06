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
- **Isolated CI.** `.github/workflows/website.yml` runs only when the site or one of its sources
  changes, installs only the website's lockfile, and holds no credential. Package CI, release
  rehearsal and the release workflow are unchanged.
- **Palette.** The site uses the graphite and ember palette of its design inputs (issue #83),
  with ember text darkened in light mode to meet WCAG AA. The repository's own visual identity
  ([visual identity](../contributing/visual-identity.md)) names a teal accent; aligning the two is
  an owner decision, recorded in [the website guide](../contributing/website.md#open-decisions).

## Consequences

A docs change can break the site build (a heading the install snippets depend on, a claim whose
source changed). That is intended: the site then fails in CI instead of stating something stale.
Hosting and deployment are owner actions; the repository only prepares them.
