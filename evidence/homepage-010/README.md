# Evidence: homepage-010 (issue #239)

Behind [`docs/reports/homepage-010.md`](../../docs/reports/homepage-010.md).

- [`model/`](model/): the bounded model on the homepage, as the engine answered. `broken` is the public
  [example](../../examples/verification-consumer/comforge.models.json) with one guard taken out of its source, `fixed` the example as it is, and
  [`repair.diff`](model/repair.diff) all that differs. [`run.sh`](model/run.sh) made them on 30 December 2026 with
  `@comforge/cli` 0.31.0 and `@comforge/verification` 0.2.0 from npm and Blood 0.0.25, in a Debian container on arm64 with
  Node 24. The website reads the two JSON files and fails its build if they no longer say what the page says.
