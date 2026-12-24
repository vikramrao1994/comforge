# Evidence: studio-perf-001 (issue #211)

Raw measurements behind the report
[`docs/reports/studio-perf-001.md`](../../docs/reports/studio-perf-001.md): base `2059bbb6`
(Studio 0.1.9), measured change `811a2a33`, and `5de43a87` in the runs with the display on. One machine,
synthetic data only, 23 and 24 December 2026, with the display off and locked unless a file says on.

- [`environment.json`](environment.json): the machine, the tools, the revisions, the SHA-256 of each
  measured executable and of each synthetic state, and the first script and style of both builds.
- [`aggregate.csv`](aggregate.csv): every metric in the columns of the specification's template, with
  sample sizes, median, nearest-rank p95, budget, outcome and, from ten samples a side, a 95 % bootstrap
  interval. `INFO` is a figure without a budget; `UNAVAILABLE` was not measured, or not as asked.

The states are `apps/desktop/engine/test/perf-seed.ts <directory> 3 100 125` (standard),
`10 1000 125` (stress) and `3 50 4` (small). The same arguments give the same bytes; the engine keeps
each job's last 100 events.

## Raw samples

One JSON object per line; in the packaged runs one line per launch, in the order they ran.

| File | What it is |
|---|---|
| [`launch-std.jsonl`](raw/launch-std.jsonl) | 20 launches a side: milestones and native calls |
| [`use-std.jsonl`](raw/use-std.jsonl), [`use-stress.jsonl`](raw/use-stress.jsonl) | navigation, and single changes from commit to document |
| [`burst.jsonl`](raw/burst.jsonl) | bursts of 49 changes |
| [`idle-probed.jsonl`](raw/idle-probed.jsonl), [`idle-quiet.jsonl`](raw/idle-quiet.jsonl) | five idle minutes, three a side: with the probe, and without probe or driver |
| [`soak60-base.jsonl`](raw/soak60-base.jsonl), [`soak60-head.jsonl`](raw/soak60-head.jsonl) | the hour side by side, a line a minute. `burstMs` is not usable: a burst of 50 ends as it began. `cpuPercent` is not measured here |
| [`soak-locked-walk-aborted.jsonl`](raw/soak-locked-walk-aborted.jsonl), [`soak-still.jsonl`](raw/soak-still.jsonl) | the two soaks that the driver's time limit ended after 15 minutes |
| [`display-std.jsonl`](raw/display-std.jsonl), [`display-stress.jsonl`](raw/display-stress.jsonl) | display on, `5de43a87`: click and change to paint, frame intervals. `firstPaintMs` depends on what covers the window and is not used |
| [`display-walk.jsonl`](raw/display-walk.jsonl) | display on: what 200 changes of screen leave in memory |
| [`preview-webkit.jsonl`](raw/preview-webkit.jsonl) | first previews of small files in WebKit, not packaged |
| [`merged-launch.jsonl`](raw/merged-launch.jsonl), [`merged-display.jsonl`](raw/merged-display.jsonl), [`engines-launch.jsonl`](raw/engines-launch.jsonl) | with the engine of 0.1.10, under load: 0.1.9 against the merged change, twice; then the change on the old engine (`base` in a line) and the new (`head`) |
| [`engine.jsonl`](raw/engine.jsonl) | the bridge alone, run by Bun with its own signature, three times per state |
| [`contention.jsonl`](raw/contention.jsonl), [`contention-jit.jsonl`](raw/contention-jit.jsonl) | reads while repository doctors run back to back: the runtime as packaged, and Bun with its own signature |
| [`artifact.jsonl`](raw/artifact.jsonl) | one file's cost in the native code, 1 to 100 MB, and 30 cancellations |
| [`fixture-ui.jsonl`](raw/fixture-ui.jsonl) | the window in happy-dom: no browser |
| [`fixture-chromium-base.jsonl`](raw/fixture-chromium-base.jsonl), [`fixture-chromium-head.jsonl`](raw/fixture-chromium-head.jsonl) | the window in Chromium, not packaged |

[`screen-memory.json`](screen-memory.json) is the search for what kept the memory of changed screens.
[`idle-jit.json`](idle-jit.json) is the engine's idle CPU under both copies of the runtime.
[`smoke.json`](smoke.json) and [`update-rehearsal.json`](update-rehearsal.json) are the packaged 0.1.11: its
smoke test, and the update from 0.1.10 to it with a key, a feed and an address made for the run.

## The independent performance review

`review/` holds the blind reviewer's own samples on the earlier commit `6bc46ee1`. The builds had neutral
names; the two `baseA`/`baseB` halves of a file name say which one took the harness's `--base` place, so
`build` in a line means the place, not the version. A is the change, B is 0.1.9.
