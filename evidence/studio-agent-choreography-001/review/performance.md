# Blind review: native performance

A separate reviewing session. It was given both source trees, both packaged measuring builds, the seeded
state, both previews, the author's raw files and the budgets, and was told to check them, not to confirm
them. It re-derived every statistic and ran its own samples: packaged launches and navigation, browser
profiles of the large lists in Chromium and WebKit, animation sampling, and a micro-benchmark of the
derivation. It reviewed the build at `4ac3bbeb`. Its own raw samples are beside this file
(`performance-*.jsonl`).

## Its verdicts

| Budget | Verdict | Numbers, 0.1.12 to this change |
|---|---|---|
| Press to paint p50 ≤ 100 ms | PASS, thin (2 launches a side) | 46 to 46 ms; p95 65 to 66 |
| Cached navigation p95 ≤ 50 ms | PASS | author n=180: p95 30 to 31; reviewer n=120: 29 to 30 |
| Record change to paint p50 ≤ 100, p95 ≤ 250 ms | p50 marginal in both builds, p95 PASS | 100 to 100; each build is above 100 in one of two launches |
| Frames p95 ≤ 33.3 ms | PASS, possible regression while navigating | 23, 23 to 29, 27 |
| Start-up, no 5 % regression | **NOT SHOWN** | five alternated samples pooled, n=62 a side: first data 658 to 689 ms (+4.7 %), Mann-Whitney p=0.74, bootstrap 95 % interval −15 % to +18 %. The medians of single samples flip sign |
| First script and stylesheet, no 5 % regression | **FAIL for the script alone** | script 390,402 to 413,926 bytes (+6.03 %); stylesheet +1.77 %; together +4.15 % |
| Idle reads, no 5 % regression | PASS | 7.5 to 7.5 a minute; in the browser 18 to 18 calls in 24 s |
| Idle processor time, no 5 % regression; goal 1 % | **NOT SHOWN**; goal not met | author median 0.95 to 1.11 %; reviewer 1.52 to 1.40 %; launch-to-launch spread ±0.2 points |
| 200 changes of screen, bounded memory | PASS (2 launches) | 365, 370 to 372, 373 MiB, no trend |
| No new command, timer, frame request, observer, listener | PASS at rest; one-shot ones per change | finding 3 |
| Nothing animates at rest, on a duplicate, a refresh, a reconnect, after unmount | PASS for the new layer | sampled every 100 ms for 24 s on six screens in both engines: none |
| More than 100 jobs not slow | PASS | deriving an actor is 368 ns a job (status alone 53 ns); adding 50 rows 27.4 to 28.5 ms in Chromium, 45 to 55 ms in WebKit; a refresh's longest frame 17 to 17 and 45 to 43 ms |

The host was busy throughout: two system processes each held a core, load 2.7 to 15.

## Findings, and what was done

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | medium | The first script grew 6.03 %: the whole projection was in the entry | The actors of screens that are read when opened are a module of their own (`ui/actorSources.ts`). The first script is 403,856 bytes, +3.45 %; with the stylesheet +2.71 %. Fixed in `ddff145f` |
| 2 | medium | "No regression" of start-up and idle rested on 6 and 2 launches, on a noisy host | The report says **not shown**: no difference detectable at about ±15 %, with the reviewer's pooled interval. Measured again on the final build with 30 launches a side; the conclusion is unchanged |
| 3 | low | Each arrival costs one timer, one listener and four frame requests, set and cleared by Vue's transition | Disclosed, and the claim reworded: nothing recurring. A CSS-only entrance would need a keyframe, which the window's rules refuse |
| 4 | low | Time to rest after a change doubled (245 to 540 ms) | By design, and reported as a cost. Time to readable is unchanged |
| 5 | low | Derivations recomputed at every drawing: a repository's faces, a row's status twice, inline actors as new props, the summary's words twice | Each is a `computed`; the status is passed to `jobActor`. `ddff145f`. `phaseOf` per job is 0.1.12's and is only run for the summary across repositories |
| 6 | low, part inference | Nothing moves in a hidden window only because nothing is read there; the guard itself is reached only by a pushed event | Disclosed. The guard is unit-tested; a hidden packaged window was not measured |
| 7 | low | A synchronous watcher over a getter that allocates | It watches a string key now, and runs only when what is seen changed |
| 8 | none | No hazard in the tile's transitions or selectors | |

Not measured by the reviewer: GPU retention beyond process footprint; idle and start-up at 5 % resolution;
a really hidden or occluded packaged window; WebKit script time and heap (Playwright's WebKit has no
profiler and is not the system's web view); a soak.
