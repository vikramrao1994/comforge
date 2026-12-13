# Evidence: homepage-004 (issue #147)

Raw artifacts of the report [`docs/reports/homepage-004.md`](../../docs/reports/homepage-004.md),
base `39af493`:

- [`perf-before.json`](perf-before.json), [`perf-after.json`](perf-after.json): five runs per
  width (1440 and 390 px) of local LCP, CLS, DOM elements, page height, decoded HTML, JavaScript
  and CSS bytes, long tasks, layout shifts and running animations in a 3 s idle window after the
  ambient ripple settles, and third-party requests
- [`composition-before.light.json`](composition-before.light.json) and its dark and after
  counterparts: page height, overflow and section heading positions at 1440, 1024, 768, 390 and
  320 px (the `homepage composition` capture in `apps/website/tests/e2e/screenshots.spec.ts`)
- [`output-check-before.json`](output-check-before.json),
  [`output-check-after.json`](output-check-after.json): `bun run check:output` reports, with
  every budget figure
- [`trial/`](trial/rubric.md): the frozen rubric and answer key, the reader prompt, the page
  text each reader saw, the readers' answers (condensed), the shuffle mapping and the grades
- [`measure.mjs`](measure.mjs), [`text.mjs`](text.mjs): the scripts that produced them, run the
  same way on both builds: `SITE=apps/website node evidence/homepage-004/measure.mjs
  <generated site> <port> 5 out.json` and `SITE=apps/website node
  evidence/homepage-004/text.mjs http://127.0.0.1:<port>/ out.txt` against a served build

Screenshots are not committed. They are attached to the pull request as verified artifacts, each
bound to the commit it shows.
