# Blind review of revision R1: performance

A separate reviewing session. It was given the two source trees (0.1.12 and the revision at `e0c66604`),
the raw samples under [`raw/r1/`](../raw/r1/), the running previews and the budgets, and not the report's
conclusions. It read the diff, recomputed the aggregates from the raw files, and measured in Chromium
and, in part, in WebKit. It was stopped before its own packaged sample was usable (four launches a side,
run beside its browser work); what it could not check is listed at the end.

The host was not quiet for any sample: the 60 launches a side were recorded at a load average of 6.6 to
26, the other packaged files at about 3, and two system processes each held a core.

## Budgets, as the reviewer computed them (0.1.12, then the revision)

| Budget | Verdict | Numbers |
|---|---|---|
| Start-up, no 5 % regression | not shown, not refuted | to data, 60 a side: median 602.5 and 648.5 ms, +7.6 %, interval −3.3 to +20.9; mean 689.5 and 680.0. To heading +10.5 %, −0.8 to +23.7 |
| First script, 5 % | pass, little room | 390,402 and 405,286 bytes, +3.8 % |
| First stylesheet, 5 % | pass, little room | 308,224 and 318,907 bytes, +3.5 % (319,413 after the fix below, +3.6 %) |
| Press to paint, p50 100 ms | pass, slower | p50 45, 44 and 56, 56 ms; p95 58, 54 and 65, 67 |
| Cached navigation, p95 50 ms | pass | p95 30 and 34 ms; median 20 and 23 |
| Record change to paint, p50 100 and p95 250 ms | not shown | to document, 90 a side: p50 74.5 and 76. To paint, 15 a run: p50 95, 101 and 101, 111; p95 111, 222 and 146, 290 |
| Frames, p95 33.3 ms | pass | navigating 27, 25 and 28, 24 ms |
| Idle reads, no 5 % regression | pass | the same calls, or fewer |
| Idle processor, no 5 % regression; goal 1 % | no regression shown; goal met by neither build | median 1.19 and 1.08 % |
| 200 screen changes, memory bounded | pass | 402 to 377 MiB, flat from step 120 |
| No new bridge call, timer, frame callback or observer | pass | start-up call lists identical in all 120 launches; the diff adds one document listener |
| Nothing moves at rest, on an unchanged read, on recovery, hidden, on return | pass in Chromium | no `transitionrun` in any window; WebKit not measured by the reviewer (the repository's tests run both) |
| More than 100 jobs | pass | jobs list 57.5 and 55 ms; 500 findings 153–188 and 145–160 ms |

On start-up the reviewer adds: the whole difference lies before the page exists (native setup +8.8 %,
with identical native source; the two manifest files differ by the version number only), while the
parts the window's code can affect are flat (page to heading 59 and 59.5 ms). The first half of the run
shows +15.5 % and the second +2.9 %, so there is drift, and 0.1.12 always launched first in a pair.
Sixty launches at this load cannot resolve 5 %.

## Findings, and what was done

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | medium | The quiet rule (`:root[data-quiet] *`) silenced every transition in the window, a press's and a hover's included, and the quiet lasts until the next read begins: in the packaged window that can be until the next record changes, and before setup has a dispatcher nothing ends it. In the gallery one tab switch left the next step without movement. | **Fixed.** The rule names what a record drives (lists, in-place states, panels, arrivals, the lane, the handoff, pills, the banner, actors) and nothing else. A test in both engines shows that every other control keeps its transition while quiet; a design test refuses a universal rule. The gallery's first step after a return stays quiet on purpose: there a press stands for a read, and the first read after a return is what happened meanwhile. |
| 2 | low to medium | Setting the attribute restyled the whole document: 4.6 ms in Chromium and 13.4 ms in WebKit on 3,824 nodes, twice per return. | **Fixed with 1**: no universal selector, no attribute-substring selector. Not measured again. |
| 3 | medium | After a record change the screen is in motion for 553 ms where 0.1.12 took 246 ms (17 transitions against 14). No budget covers it. | **Kept and disclosed.** The travel uses the slow token, 520 ms, inside the 700 ms the revision allows; a shorter travel was not readable as a travel in the readers' frames. |
| 4 | medium | Record change to paint is over its budget in the only paint-level samples: p50 101 and 111 ms; p95 290 ms in one of two runs. 0.1.12 is at the line too. | **Reported as not met as measured**, with 15 samples a run and a busy host. Not claimed. |
| 5 | low | The handoff line's container costs nothing measurable: forced layout 0.22–0.28 ms in all three builds, the same number of layouts on resize. | none needed |
| 6 | low | A row's derivation is 345 ns against 92 ns, about 30 µs for 120 rows. | none needed |
| 7 | low | The execution view's unit render is 19.8 against 28.3 ms; its first render 116.5 against 104.7 ms. | disclosed; consistent with the 3 ms on two screens |
| 8 | low | Some revised launches read the runtime state twice in the window after the first event; idle counts do not differ. | **Not traced.** Disclosed. |

## What the reviewer did not measure

Its own packaged sample (unusable); WebKit for the rest, recovery, hidden and return windows of the
revised build; finding 1 in the packaged window (read from the code, measured in the gallery); tracing.
