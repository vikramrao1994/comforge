# Evidence: docs-rendering-001 (issue #133)

Raw artifacts of the report [`docs/reports/docs-rendering-001.md`](../../docs/reports/docs-rendering-001.md),
base `fc77d22`:

- [`inventory.json`](inventory.json): every Mermaid fence in `docs/` (path, line, heading, type,
  digest, site route, light and dark asset URLs, budget, source problems) and the count of every
  GitHub-flavoured Markdown construct and fence language, found with the site's own parser.
  Produced by [`inventory.ts`](inventory.ts) (`bun evidence/docs-rendering-001/inventory.ts
  out.json`, after `bun install` in `apps/website`).
- [`measurements.json`](measurements.json): base and head website builds, alternately, three times
  each on one machine: generate time, pages, files, JavaScript, search index, homepage, HTML and
  diagram-page sizes, Mermaid SVGs shipped. Produced by [`measure.sh`](measure.sh)
  (`evidence/docs-rendering-001/measure.sh <base checkout> <head checkout> out.jsonl`).
- [`tests.json`](tests.json): the checks and test counts on the tested head.
- [`screenshots.ts`](screenshots.ts): how the before and after screenshots were taken
  (`bun evidence/docs-rendering-001/screenshots.ts http://127.0.0.1:4173 after out/` against
  `bun scripts/serve.ts` on a generated site).

Screenshots are not committed. They are attached to the pull request as verified artifacts, each
bound to the commit it shows.
