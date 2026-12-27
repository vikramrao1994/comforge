# Evidence: studio-agent-choreography-001 (issue #227)

Raw measurements, the coverage matrix and the reviews behind the report
[`docs/reports/studio-agent-choreography-001.md`](../../docs/reports/studio-agent-choreography-001.md). One
machine, synthetic data only, 26 and 27 December 2026. Builds: Studio 0.1.12 at `3a4e0461`
("before"), the first delivery at `ddff145f` ("after", and in revision R1 "candidate"), and revision R1 at
`e0c66604` ("revised"). Revision R2 names its builds: `0.1.12`, `r1` (`e0c66604`) and `r2` (`406c1af7`).

- [`environment.json`](environment.json): the machine, the tools, the revisions, and the SHA-256 of each
  measured executable.
- [`coverage.csv`](coverage.csv): every screen, tab and overlay with the record it reads, what it draws,
  the thing, the source and the receiver, the next action and the motion, and what R2 changed.
- [`contract-r2.csv`](contract-r2.csv): what each drawn step needs in the record, what is not enough, its
  verb, path, duration, words, and what ends it.
- [`aggregate.csv`](aggregate.csv): the first delivery against 0.1.12.
  [`aggregate-r1.csv`](aggregate-r1.csv): revision R1 against 0.1.12, with a bootstrap 95 % interval of the
  difference of medians. A miss is written as a miss, and what a busy host cannot tell as inconclusive.
  [`aggregate-r2.csv`](aggregate-r2.csv): 0.1.12, R1 and R2.
- [`smoke.json`](smoke.json): the packaged 0.1.13 of the first delivery, built as a release is.
- [`review/`](review/): sessions that were given criteria and not the expected results. First delivery:
  [truthfulness](review/truthfulness.md), [usability](review/usability.md),
  [performance](review/performance.md). Revision R1: [three blinded readers](review/readers.md),
  [truthfulness](review/truthfulness-r1.md), [usability and motion](review/usability-r1.md),
  [performance](review/performance-r1.md). Revision R2: [two blinded readers](review/readers-r2.md),
  [truthfulness](review/truthfulness-r2.md).

## Raw samples

One JSON object per line. In the packaged files `base` is 0.1.12 and `head` the build under test.

| File | What it is |
|---|---|
| [`raw/r1/tasks.jsonl`](raw/r1/tasks.jsonl) | three builds in Chromium: eight questions, five runs each; a job going on to validation, twelve runs each |
| [`raw/r1/fold.jsonl`](raw/r1/fold.jsonl) | where four screens' one action ends at 1280×800, and where the execution heading sits |
| [`raw/r1/launch.jsonl`](raw/r1/launch.jsonl), [`use.jsonl`](raw/r1/use.jsonl), [`display.jsonl`](raw/r1/display.jsonl) | packaged: sixty launches a side; six launches with navigation, record changes and an idle minute; two with paint, frames and memory |
| [`raw/r1/render.jsonl`](raw/r1/render.jsonl), [`stress.jsonl`](raw/r1/stress.jsonl) | both trees in happy-dom: render and idle calls; a 500-finding audit in the browser |
| [`raw/r2/`](raw/r2/) | three packaged builds, the order swapped for half: `paint`, `launch`, `use`, `walk` (`pair` and `first` say the order); `fold` and `work` in Chromium |
| [`raw/`](raw/) | the first delivery: the same files for `ddff145f`, and in `first-build/` for `4ac3bbeb` |

The packaged builds carry a probe that no release has. Captures and recordings are attached to the pull
request, not committed. Nothing here runs in CI.
