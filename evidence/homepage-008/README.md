# Evidence: homepage-008 (issue #227, revision R4)

Behind [`docs/reports/homepage-008.md`](../../docs/reports/homepage-008.md).

- [`measurements.csv`](measurements.csv): every sample, one value per line. A is `main` at `2dea25c6`; B is R4 on a
  cold load, before anything is pressed; C is R4 without `navigator.gpu`; D is R4 drawing with WebGPU. Bytes are
  what was transferred over gzip, headers included. `retained_*` is after 50 to 200 changes of step, `route_*` after
  visits to another page, `settled_route_*` the same after 1.5 s at rest and a collection. `gpu_pass` is from
  timestamp queries that the measuring script added to the page's own pass.
- [`shader-check.json`](shader-check.json): `vgpu check app/gpu/handoff.wgsl --require-validation` on a real device.
- [`review.md`](review.md): the independent review and the four model readers, finding by finding.

Cold loads are of `9018b0f9`; the rest is of `7d2c1ba1`, whose script the later commits did not change except for the
drawing's words, spacing and one pose. One machine, 27 December 2026. Nothing here runs in CI.
