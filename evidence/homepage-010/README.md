# Evidence: homepage-010 (issue #239)

Behind [`docs/reports/homepage-010.md`](../../docs/reports/homepage-010.md).

- [`model/`](model/): the bounded model on the homepage, as the engine answered. `broken` is the public
  [example](../../examples/verification-consumer/comforge.models.json) with one guard taken out of its source, `fixed` the example as it is, and
  [`repair.diff`](model/repair.diff) all that differs. [`run.sh`](model/run.sh) made them on 30 December 2026 with
  `@comforge/cli` 0.31.0 and `@comforge/verification` 0.2.0 from npm and Blood 0.0.25, in a Debian container on arm64 with
  Node 24. The website reads the two JSON files and fails its build if they no longer say what the page says.
- [`measurements.csv`](measurements.csv): every sample but the single frames, one value per line. `old` is `01b5038e`, `new` is `e2842dde`.
  `timed` is a run of its own with timestamp queries added to the page's pass. [`frames.csv`](frames.csv) counts the frames by their
  interval and GPU time; every one of them in order is attached to the pull request.
- [`measure.mjs`](measure.mjs) and [`gzip.ts`](gzip.ts) made them. From `apps/website`, with both builds served by `scripts/serve.ts`:
  `bun ../../evidence/homepage-010/gzip.ts 4521 http://127.0.0.1:4512`, the same for the other build, then
  `node ../../evidence/homepage-010/measure.mjs http://127.0.0.1:4521/ http://127.0.0.1:4522/ out.csv 9 56`. It takes about 25 minutes.

One machine, 30 December 2026. Nothing here runs in CI.
