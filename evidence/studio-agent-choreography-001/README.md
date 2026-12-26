# Evidence: studio-agent-choreography-001 (issue #227)

Raw measurements, the coverage matrix and the reviews behind the report
[`docs/reports/studio-agent-choreography-001.md`](../../docs/reports/studio-agent-choreography-001.md). One
machine, synthetic data only, 26 December 2026. "Before" is Studio 0.1.12 at `3a4e0461`, "after" this
change at `ddff145f`.

- [`environment.json`](environment.json): the machine, the tools, both revisions, and the SHA-256 of each
  measured executable.
- [`coverage.csv`](coverage.csv): every screen, tab and overlay with the record it reads, the actor it
  shows or the reason it shows none, its states, its interaction and its motion.
- [`aggregate.csv`](aggregate.csv): each metric with sample sizes, median, nearest-rank p95, mean, budget
  and outcome. A miss is written as a miss.
- [`smoke.json`](smoke.json): the packaged 0.1.13 at `ddff145f`, built as a release is: the engine's
  self-check, every signed file, a tampered copy refused, and a launch that leaves nothing behind.
- [`review/`](review/): three reviewing sessions that were given criteria and not the expected results:
  [truthfulness](review/truthfulness.md), [usability](review/usability.md) and
  [performance](review/performance.md), each with what was done about its findings.

## Raw samples

One JSON object per line. In the packaged files `base` is before and `head` is after.

| File | What it is |
|---|---|
| [`tasks.jsonl`](raw/tasks.jsonl) | `kind: "task"`: eight questions, five runs a side, the presses until each fact is stated. `kind: "change"`: a job going on to validation, twelve runs a side. Both in Chromium over the synthetic bridge |
| [`fold.jsonl`](raw/fold.jsonl) | where the one action of four screens ends, at 1280×800 |
| [`use.jsonl`](raw/use.jsonl) | packaged: six launches a side, each with 30 cached navigations, 15 record changes and an idle minute |
| [`launch.jsonl`](raw/launch.jsonl) | packaged: thirty launches a side, start-up only |
| [`display.jsonl`](raw/display.jsonl) | packaged, display on: paint, frames, and memory over 200 changes of screen, two launches a side |

[`raw/first-build/`](raw/first-build/) holds the same three packaged files for the build at `4ac3bbeb`,
which the performance review read, before the first script was split. The reviewer's own samples are
`review/performance-*.jsonl`.

The packaged builds carry a probe that no release has. The host was busy during the packaged runs (a
system process held one core, load average 3 to 8); the builds alternate, so both saw it. Captures and
recordings are attached to the pull request, not committed. Nothing here runs in CI.
