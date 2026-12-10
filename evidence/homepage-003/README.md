# Evidence: homepage-003 (issue #129)

Raw artifacts of the report [`docs/reports/homepage-003.md`](../../docs/reports/homepage-003.md),
base `bc8805e`:

- [`before-metrics.json`](before-metrics.json), [`after-metrics.json`](after-metrics.json):
  overflow, page height and install-control position per width and theme, zoom, then three runs
  of DOM size, local LCP, CLS, running and infinite animations after 3 s, listener and observer
  counts and an idle 2 s window (layouts, style recalculations, script time)
- [`code-before.json`](code-before.json), [`code-after.json`](code-after.json): tracked files and
  non-blank lines by kind, every SFC's blocks, branches, watchers, listeners, observers and
  timers, import cycles and identical script lines across SFCs
- [`tests.json`](tests.json): the checks and test counts on the tested head
- [`measure.ts`](measure.ts), [`codemetrics.ts`](codemetrics.ts): the scripts that produced them,
  run the same way before and after (`SITE=apps/website bun evidence/homepage-003/measure.ts
  http://127.0.0.1:4173/ after out/` against `bun scripts/serve.ts` on a generated site;
  `bun evidence/homepage-003/codemetrics.ts apps/website out.json`)

Screenshots are not committed. They are attached to the pull request as verified artifacts, each
bound to the commit it shows.
