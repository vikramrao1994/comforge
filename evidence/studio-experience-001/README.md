# Evidence: studio-experience-001 (issue #223)

Raw measurements behind the report
[`docs/reports/studio-experience-001.md`](../../docs/reports/studio-experience-001.md). One machine, synthetic
data only, 24 and 25 December 2026.

- [`environment.json`](environment.json): the machine, the tools, the revisions, and the SHA-256 of each
  measured executable. A is Studio 0.1.11 as merged, B is this change, C is B with `allow-jit` on the runtime.
- [`aggregate.csv`](aggregate.csv): the metrics with sample sizes, median, nearest-rank p95, mean, budget,
  outcome and a 95 % bootstrap interval from five samples a side. In rows B/C the entitlement is the only
  difference.
- [`smoke.json`](smoke.json): the packaged 0.1.12 at the revised head, with every signed file and its entitlements.
- [`update-rehearsal.json`](update-rehearsal.json): the update from 0.1.11 to it, with a key, a feed and an
  address made for the run.

## Raw samples

One JSON object per line. `base` is A and `head` is C.

| File | What it is |
|---|---|
| [`idle.jsonl`](raw/idle.jsonl) | five blocks of five idle minutes, A, B and C together, by process |
| [`idle-c5.jsonl`](raw/idle-c5.jsonl), [`idle-ten.jsonl`](raw/idle-ten.jsonl) | one more block each: five copies of C; five of B and five of C. For the busy host only |
| [`runtime.jsonl`](raw/runtime.jsonl) | each bundle's own engine: 5 rounds of 30 reads, an audit and a dependency picture |
| [`launch.jsonl`](raw/launch.jsonl) | 12 launches a side |
| [`use.jsonl`](raw/use.jsonl) | navigation, and changes from commit to document |
| [`display.jsonl`](raw/display.jsonl) | display on: paint, frames, memory after 200 changes of screen |
| [`journey.jsonl`](raw/journey.jsonl) | every action of each journey in both builds, in Chromium. The 4.5 s of "Preview remediation" are a message that covered the button; it is not used as a time |

Revision R1, in [`raw/r1/`](raw/r1/). `base` is C and `head` is D, or F in the files named `-final`; the builds are in
[`environment.json`](environment.json). [`r1-screens.csv`](r1-screens.csv) counts 34 screens before and after.

| File | What it is |
|---|---|
| [`revision-journey.jsonl`](raw/r1/revision-journey.jsonl) | five tasks, ten runs each, in Chromium |
| [`launch-final.jsonl`](raw/r1/launch-final.jsonl), [`use-final.jsonl`](raw/r1/use-final.jsonl) | 40 launches a side; navigation and changes |
| [`runtime.jsonl`](raw/r1/runtime.jsonl), [`display.jsonl`](raw/r1/display.jsonl), [`idle.jsonl`](raw/r1/idle.jsonl) | as above, E against D, C against D, and A, C, D and E together |
| [`idle-catch.jsonl`](raw/r1/idle-catch.jsonl), [`idle-catch-a.jsonl`](raw/r1/idle-catch-a.jsonl), [`busy-host.txt`](raw/r1/busy-host.txt) | ten copies of D, ten of A, and the sample of the one that was busy |

Revision R2, in [`raw/r2/`](raw/r2/). `base` is F and `head` is G.

| File | What it is |
|---|---|
| [`legible.jsonl`](raw/r2/legible.jsonl) | from a change to its first legible frame and to rest, R1 against R2, in WebKit and Chromium |
| [`launch.jsonl`](raw/r2/launch.jsonl), [`use.jsonl`](raw/r2/use.jsonl), [`display.jsonl`](raw/r2/display.jsonl) | 40 launches a side; navigation and changes; paint, frames and memory |
| [`idle.jsonl`](raw/r2/idle.jsonl), [`runtime.jsonl`](raw/r2/runtime.jsonl) | five copies of each, idle together, twice; G's own engine |

No probe, driver or measuring build is part of the application, and none of this runs in CI. Screenshots
and recordings are attached to the pull request.
