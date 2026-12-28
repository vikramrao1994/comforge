# Evidence: homepage-009 (issue #227, revision R6)

Behind [`docs/reports/homepage-009.md`](../../docs/reports/homepage-009.md).

- [`measurements.csv`](measurements.csv): every sample, one value per line. A is R5 on `main` at `2365a8f5`; B is R6 on a cold
  load; C is R6 with `?renderer=svg`; D is R6 drawing with WebGPU. R6 is `f830e4e4`. Bytes are what was transferred over
  gzip, headers included. `submitted_interval` is the time between frames that were given to the device, `frame_interval`
  between callbacks of the page, kept only for C, which submits nothing. `gpu_pass` is from timestamp queries that the measuring script added to the page's own
  pass; `gpu_ms_per_step` and `submits_per_step` are their sum and number over 18 steps. `retained_*` is after 50 to 200
  changes of step, `route_*` after visits to another page. Three style rules for 320 px were shortened after it was measured.
- [`shader-check.json`](shader-check.json): `vgpu check app/gpu/handoff.wgsl --require-validation` on a real device.

One machine, 28 December 2026. Nothing here runs in CI.
