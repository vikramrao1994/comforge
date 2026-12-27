# Evidence: homepage-008 (issue #227, revisions R4 and R5)

Behind [`docs/reports/homepage-008.md`](../../docs/reports/homepage-008.md).

- [`measurements-r5.csv`](measurements-r5.csv): R5, one value per line. A is R4 at `8fe1e095`; B is R5 on a cold load; C is R5 as an
  SVG; D is R5 with WebGPU, which was asked for in the address when this was measured and is on since. `submitted_interval` is the time between frames that were given to
  the device, `frame_interval` between callbacks of the page. Cold loads and long tasks are of `2a7faaa0`, the rest of
  `b67f830b`, before a sentence of the claim got a line of its own.
- [`measurements.csv`](measurements.csv): R4, every sample, one value per line. A is `main` at `2dea25c6`; B is R4 on a
  cold load, before anything is pressed; C is R4 without `navigator.gpu`; D is R4 drawing with WebGPU. Bytes are
  what was transferred over gzip, headers included. `retained_*` is after 50 to 200 changes of step, `route_*` after
  visits to another page, `settled_route_*` the same after 1.5 s at rest and a collection. `gpu_pass` is from
  timestamp queries that the measuring script added to the page's own pass.
- [`shader-check.json`](shader-check.json): `vgpu check app/gpu/handoff.wgsl --require-validation` on a real device.
- [`review.md`](review.md): the independent review and the four model readers, finding by finding.

In R4 cold loads are of `9018b0f9`; the rest is of `7d2c1ba1`, whose script the later commits did not change except for the
drawing's words, spacing and one pose. One machine, 27 December 2026. Nothing here runs in CI.
