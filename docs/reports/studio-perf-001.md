# Studio performance 001: reading when the record changes, a faster start and what idle costs (issue #211)

Comforge Studio 0.1.9 read everything every four seconds, verified its engine before it opened a
window, and loaded every screen at once. This initiative measured that, changed what the
measurements pointed at, and measured again with the same harness on the same machine. Tauri, Vue,
Rust and the published engine stay; no authority, route or engine operation changed.

**Result.** A change in the record is in the window after 71 ms (median) instead of 1,750 ms. The
first data is there 483 ms after the start instead of 726 ms. The first script and style are 43 %
smaller. An idle window asks 7 times a minute instead of 46. With the display on, a second finding: each
visit to a long list kept its drawing, so 200 changes of screen left 2.8 GB in 0.1.9 and leave 238 MiB
now. **Idle CPU did not meet its target**,
and the cause, found late, is in how the application is packaged: the bundled JavaScript runtime
has no JIT. That is [a decision for the owner](#owner-decisions).

Specification: issue #211 (digest `c2f04cf9…`) and its five input artifacts, pulled and verified by
SHA-256. Raw samples, the full table with intervals and the environment:
[`evidence/studio-perf-001/`](../../evidence/studio-perf-001/README.md).

## Baseline and method

- Base: `main` at `2059bbb6` (Studio 0.1.9; #208's releases 0.1.7 to 0.1.9 were published).
  Measured change: `811a2a33`. One later commit changes the product: `5de43a87`, each screen its own
  scroller; the runs with the display on measure it. Engine: CLI 0.28.0, dispatch 0.8.0, in both.
- The change ships as 0.1.11: 0.1.10 took the next engine while this was in review. What was measured
  again on that engine is [below](#on-the-engine-of-0110).
- One machine: Apple M2 Pro, 16 GiB, macOS 26.5.1, on mains power. The display was **off and locked**
  during the packaged runs, so their times end when the document changed, not when a person could see
  it. Paint, frames, previews and changing screens were measured later with the display **on**, on
  battery; these rows say so. Painted means the second frame after the change was in the document.
- Both builds are packaged release builds with the same probe (feature `proof`, never in a release).
  They alternate over copies of one deterministic synthetic state, without network, and with the
  updater off. The standard state is 3 repositories, 100 jobs and 10,000 events; the stress state is
  10, 1,000 and 100,000.
- p95 is nearest-rank. No run was dropped for being slow. Unlike sources are never mixed: "packaged",
  "engine only", "native test" and "fixture" are said each time.

## What was found

| Where time or work went | Evidence | What was done |
|---|---|---|
| A change waited for the next four-second read | 463 to 3,780 ms from commit to window | [read when the record changes](#reading-when-the-record-changes) |
| The engine was verified before the window started | verified at 296 ms, window page at 359 ms | [verify beside the start](#starting) |
| Every screen and the PDF reader were in the first script | 1,175,717 bytes of script and style | screens are read when needed, or right after the first is drawn |
| Unchanged answers replaced the state | 301 document changes in five idle minutes | the parts that say the same are kept |
| A long list's drawing was kept after leaving it | [about 10 MiB a visit](#the-memory-of-changing-screens) | each screen brings its own scroller |
| The engine reads the whole ledger for each answer | `status` 17 ms at 100 jobs, 169 ms at 1,000 | not changed: it is in the published package ([limits](#limitations)) |
| The packaged runtime has no JIT | [idle CPU](#idle-cpu-and-the-missing-jit) | not changed: a decision for the owner |

## Reading when the record changes

```mermaid
sequenceDiagram
  accTitle: How a change in the record reaches the window
  accDescr: File and kernel events tell the native side that the dispatcher's record changed. It says one word to the window, which then reads status and events through the read lane. Every change the person makes goes through the authority lane, which writes the record.
  participant J as Record
  participant N as Native side
  participant P as Window
  participant R as Read lane
  participant A as Authority lane
  J->>N: file and kernel events
  N->>P: record, heartbeat or lost
  P->>R: status, events with cursor
  R->>J: reads
  R->>P: the answer
  P->>A: a change, confirmed natively
  A->>J: writes
```

The native side (`changes.rs`, `nearby.rs`) watches the state directory and says one of three words. It opens no record and derives
no state; the window then reads through the engine with its cursor, as before. A lost or repeated
signal can delay a read and never changes what is shown. Every half minute, when the window is looked at
again, and after a gap, the window reads anyway. Where the directory cannot be watched, it reads every
four seconds, as 0.1.9 did. The authority lane is untouched
([decision 0015, amendment #211](../decisions/0015-dispatcher-desktop.md#amendment-211-reading-when-the-record-changes)).

macOS file events alone were not enough: they came 350 to 2,500 ms late while anything on the computer
wrote many files. The kernel's own events for the state directory and the 128 records that changed
last are direct.

## Starting

```mermaid
flowchart TD
  accTitle: What runs side by side while Studio starts
  accDescr: From the start of the process, the engine's files are verified while the window and its page load. The verified engine starts and reads the queue once; the page draws its shell. The first data needs both.
  S[Process starts] --> V[Verify every engine file, up to six threads]
  S --> W[Window and page]
  V --> E[Engine starts and reads the queue once]
  W --> H[Shell and heading]
  E --> D[First data]
  H --> D
```

| From launch, packaged, median / p95 (n = 20 each) | 0.1.9 | This change |
|---|---|---|
| Native setup | 195 / 214 ms | 199 / 229 ms |
| Engine verified | 296 / 318 ms | 199 / 229 ms |
| Window ready | 305 / 327 ms | 211 / 238 ms |
| Page starts | 359 / 381 ms | 276 / 367 ms |
| Shell in the document | 492 / 513 ms | 394 / 426 ms |
| First data in the document | **726 / 753 ms** | **483 / 523 ms** |

"Engine verified" is a join in the new build: it is when the start waited for the answer, not how long
hashing took. Every file is still hashed, and nothing starts an engine before the answer.

## Results against the budgets

| Budget | 0.1.9 | This change | Outcome |
|---|---|---|---|
| Warm start p50 ≤ 500, p95 ≤ 750 ms | 726 / 753 | 483 / 523 | PASS, to the document |
| First start p50 ≤ 1.5 s, p95 ≤ 2 s | | | UNAVAILABLE: no proven cold cache without administrator rights |
| Idle memory, summed RSS ≤ 300 MiB | 266 | 242 | PASS (footprint 207 → 220 MiB) |
| Idle CPU ≤ 1 % of a core, page suspended | 1.06 mean (0.65 to 1.59) | 1.21 mean (0.78 to 1.50) | **FAIL** |
| Idle CPU, page kept drawing by the probe | 7.90 mean | 2.51 mean | **FAIL**, 68 % less |
| Idle reads ≥ 50 % fewer | 46.4 a minute | 7.0 a minute | PASS, 85 % fewer |
| Change to window p50 ≤ 100, p95 ≤ 250 ms | 1,750 / 3,764 | 71 / 83 | PASS, to the document |
| The same, to paint, display on (n = 40) | 1,681 / 3,548 | 92 / 138 | PASS |
| Burst p95 ≤ 500 ms (49 changes) | 4,104 | 455 | PASS, final state right 20 of 20 |
| Cached navigation p95 ≤ 50 ms, large ≤ 100 ms | 22, large 23 | 21, large 22 | PASS, unchanged |
| `status` / `events` during a doctor p95 ≤ 15 ms (250 events) | same engine code | 12.4 / 6.2 | PASS; at 10,000 events 31.5 / 26.9 ms, with or without a doctor |
| Unchanged refresh p95 ≤ 5 ms (fixture) | 2.3 | 2.3 | PASS |
| Large history, input to paint p95 ≤ 100, stress ≤ 200 ms | 42, stress 42 | 41, stress 42 | PASS, unchanged; the input is a click on a screen |
| Frame interval, typical 16.7, p95 ≤ 33.3 ms | 17, p95 23 | 17, p95 23 | PASS; stress p95 20 → 25. [Long frames](#frames) |
| Cancel a transfer p95 ≤ 250 ms (native test) | | 8 | PASS |
| First preview p95 ≤ 500 ms, PDF ≤ 1 s | | 70, PDF 176 | PASS for small files in the WebKit fixture, read and check included; recordings and large files UNAVAILABLE |
| First script and style ≥ 15 % smaller | 1,175,717 bytes | 665,305 bytes | PASS, 43 % smaller (gzip 303,775 → 156,721) |
| 24-hour soak, growth ≤ 10 % | 60 min: +60 % | 60 min: +4 % | UNAVAILABLE: [one hour, not 24](#one-hour-of-use) |

At the stress size a change is in the window after 317 ms (median), 1,329 ms at worst of 15, from 1,677
and 3,754 ms. The first visit to a screen is unchanged in the packaged application (17 against 18 ms).
In the Chromium fixture, a visit to Executions immediately after the start takes 34 ms where it took
11: its script is still being read then.

## Idle CPU and the missing JIT

With the page suspended by macOS, almost all idle CPU was the engine process, in both builds, although
nothing asked it anything. The same source outside the package used about a tenth. The difference
is the runtime's signature: Bun is published with the entitlements its JIT needs, and packaging
signs the copy again, ad hoc, with the hardened runtime and **without** them. Under that copy Bun itself
answers "requires the JIT". This is so in 0.1.9 too, and was not caused by this change.

The packaged engine under both copies of Bun 1.4.1, 60 s each, one run, background priority:

| Engine CPU, % of one core | As packaged | With Bun's own signature |
|---|---|---|
| Asked once, then silent | 1.32 | 0.13 |
| `status` and `events` every 30 s | 2.02 | 0.58 |
| `status` and `events` every 4 s | 10.03 | 3.85 |

Other measurements ran at the time, so these say how large the effect is, not its exact size. Reads
gain too: `status` at 10,000 events takes 26 ms as packaged and 16 ms with the JIT (medians of 30).

## One hour of use

Both builds side by side for 60 minutes: a change every five seconds, a burst of 50 every tenth minute,
900 changes each, no crash.

| | 0.1.9 | This change |
|---|---|---|
| Footprint, median of minutes 11 to 20 | 218 MiB | 263 MiB |
| Footprint, median of minutes 51 to 60 | 348 MiB | 275 MiB |
| Window behind the record 2 s after a change | 37 of 60 minutes | never |
| Engine processes, host files | 1, at most 59 | 1, at most 164 (the watched records) |
| Processes left by its own exit | not told apart | 0 |

The three processes the harness counted as left by the 0.1.9 run were the other build's, which was
still running. The new build holds more in the first half hour and does not grow after it.

Changing screens is not in this soak; it has a section of its own.

## The memory of changing screens

With the display off, memory grew with each change of screen, and that was first taken for an effect of
the dark display. With the display on it was larger. The page's own process, after 160 changes among four
screens and 15 seconds of rest:

| | 0.1.9 | Before the fix | Fixed |
|---|---|---|---|
| 160 changes, 150 ms apart | 1,666 MiB | | 141 MiB |
| 128 changes, 150 ms apart | 1,355 MiB | 1,420 MiB | |
| 32 changes, 1.5 s apart | | 431 MiB | 110 MiB |

Nearly all of it was graphics memory; the document and its objects did not grow. Leaving one thing out at
a time ([`screen-memory.json`](../../evidence/studio-perf-001/screen-memory.json)): it stayed without
animation and with the window in front. It was gone with five rows in place of fifty, and came back when
an empty page was made as high as the list. So WebKit keeps what a scroller drew when the scroller
outlives its content. All screens shared one. Now each brings its own, and it goes with the screen.
A list still comes back where it was left. A layer of its own for the page, or paint containment, changed
nothing.

After 200 changes and 30 seconds, the whole application holds 2,798 MiB in 0.1.9 and 238 MiB now (one run a
side). This is a fault of 0.1.9 and, by its unchanged source, of 0.1.10; how far back it goes was not looked at.

## Frames

Scrolling the 50-row list is as smooth in both builds: 1 of 1,502 frames took longer than two display frames in
0.1.9, and 3 of 1,501 now. While changing screens every 0.3 seconds it was 17 of 1,491, and now 35 of 1,479,
the longest 68 ms. That is within the budget but not better, and possibly a little worse.

At the stress size a change is painted after 373 ms (median) and 1,901 ms at worst of 12, from 1,563 and 3,079.

## On the engine of 0.1.10

`main` brought CLI 0.29.0 and dispatch 0.9.0 into the application. The merged build against 0.1.9, ten
launches a side: a change is in the document after 73 ms (median; p95 155) instead of 1,672.

**The start was slow in both builds there**: 1,310 against 1,590 ms to the first data. The load average was up
to 27 at first, from builds made just before, and the computer ran on battery. To tell the engine from the load, the
change was run on both engines in turn, twelve launches each: 1,183 ms on the old and 1,135 on the new. So the new
engine costs the start nothing that shows, and 483 ms remains a figure of the quiet runs on mains power. Idle
CPU, the soak and the start on mains power were not repeated on the new engine.

## Failed experiments and failed runs

- **`--smol` for the engine**: no useful difference in memory. Dropped.
- **Trusting timestamps instead of hashing**: accepts a changed file whose times were put back. Rejected.
- **macOS file events alone**: too late under load, see above.
- **Two soaks stopped at 15 minutes.** The measuring driver closes the application after 900 seconds. The
  limit is now set by the run. Both are in the evidence.
- **A first cancellation measurement of 20 seconds** came from the stand-in engine: a child process
  held its output open. The real engine's children have pipes of their own. Measured again.
- **Bursts of 50** end in the state they began with, so there was often nothing to see. Measured with 49.
- **The harness wrote the record from its own process** in every run here. The architecture check refused
  that import, so the committed harness starts `engine/test/perf-record.ts` for it.
- **One native test failed now and then** (4 of 24 runs of the suite under load): macOS tells of a write a
  second time, later than the test waited. The test now allows for it; 24 of 24 runs pass. In the
  application such an echo costs one more read.
- **Three candidate fixes for the screens' memory**: a layer for the page, paint containment and drawing
  only the rows in view (`content-visibility`). None helped.
- **The first display runs stopped half way**: the script pressed the screen it was already on and waited for it to
  change. The script was corrected; those samples are not used.
- **The first run of the final latency script** measured nothing and still ended without an error. The
  script now stops at the first failure; no number here comes from it.

## Independent reviews

Two blind subagents had the specification and the candidate's diff or its two builds under neutral
names, not the reasoning or the expected gains. They read commit `6bc46ee1`, before the fixes below. This is
the author's summary; the second reviewer's samples are in the evidence.

**Correctness and security.** Fixed, each with a test unless said otherwise: the cursor moved past events whose page had
failed (the serious one), repeated notices after a burst, a late focus on a job, a lost watch that was not
rebuilt on Linux, a watch started after the first read, no pause after a refused watch, reads after the
window stopped, a PDF worker that could stay, a doubled queue in diagnostics. Not changed:

- A failed engine handshake can take about 40 s to be shown, before 20 s.
- An approval's expiry can be shown 30 s late, a configuration edited outside Studio about 90 s late.
- **Try again** on a screen that failed to load may fail again if the web view keeps the failure.
- Reading again when the window is looked at has no test of its own.

**Performance.** The reviewer measured the start at 579 against 836 ms and a change at 89 against
2,365 ms, and **no gain in idle CPU** without the probe. They found the first change after a start took
2.5 s; that was fixed (68 to 83 ms in the final runs). They also noted that the event clock starts when
the commit returned, and that the call count favours the new build a little, because one answer now
carries the queue as well.

## Tests

On the merged code: 437 tests of the window, 74 of the bridge and scripts, 134 native and 270
browser tests in WebKit and Chromium. The type, lint and Rust checks pass. New tests cover the cursor,
gaps, bursts, failed pages, the watch and its loss, resting lanes, lazy screens and the scroller of each
screen. The packaged application of 0.1.11 and the update from 0.1.10 to it: [`smoke.json`](../../evidence/studio-perf-001/smoke.json) and
[`update-rehearsal.json`](../../evidence/studio-perf-001/update-rehearsal.json).

## Release

Studio 0.1.11 was published on 24 December 2026 from `1500c024`, the merge of #221, as
[`desktop/v0.1.11`](https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.11): a
pre-release, signed ad hoc and not notarized, as before. Its four installers were downloaded and match
the release record and both checksum files. So do those of 0.1.10, published the same day from `29b41d31`
(#220), whose record had not been committed yet. The records are `releases/desktop/0.1.10.json` and
`releases/desktop/0.1.11.json`. The website's download and the update feed follow the newest, so an
installed 0.1.9 is offered 0.1.11.

The first verification of the final head failed in its test step while website checks ran in the same
checkout. The output is not kept, so the test is not known. Every test passed when run again in parts,
then the second verification passed, and so did CI.

## Owner decisions

1. **The JIT.** Signing the application with the `allow-jit` entitlement would very likely bring idle CPU
   under its target and make every read faster. It also loosens the hardened runtime of a shipped
   application, so it was not done here. If accepted, it should reach the engine's runtime only, if the
   packaging tool can do that, and the idle and start measurements should be repeated.
2. **The idle CPU miss.** Merging this change accepts it for 0.1.11.
3. **What was not measured** (below): accept the gaps, or run them, first of all on Linux.

## Limitations

- One machine and one operating system. Linux x86-64 was not measured; CI builds and smoke-tests it.
- No preview timing in the packaged application, of recordings or of large files; no hidden, tray or sleep
  runs, no 24-hour soak and no hundred cycles of the artifact viewer.
- The runs with the display on were on battery, with the window usually behind others and told to draw anyway.
- Idle and memory figures have three runs a side; the differences in idle CPU without the probe are within
  their spread. The updater was off, and its own cost was not measured.
- The probe adds load: an idle window it keeps drawing uses 2.5 %, an unprobed one 1.2 %.
- An engine answer still costs a read of the whole ledger. Listing once and filtering events first would
  help large records most; it belongs in the published dispatch package.

## Reproduce

From `apps/desktop`, with two builds made by
`bunx tauri build --bundles app --features proof --config '{"identifier":"dev.comforge.studio.perf"}'`:

```sh
bun engine/test/perf-seed.ts /tmp/std 3 100 125
bun scripts/perf.ts app --state /tmp/std --base <exe> --head <exe> --out launch.jsonl --launches 20
bun scripts/perf.ts app --state /tmp/std --base <exe> --head <exe> --out use.jsonl --launches 3 --navigation --events 10
bun scripts/perf.ts app --state /tmp/std --base <exe> --head <exe> --out idle.jsonl --launches 3 --idle 300 --settle 75 --quiet
bun scripts/perf.ts soak --still --state /tmp/std --head <exe> --out soak.jsonl --minutes 60
DESKTOP_MEASURE=1 bunx vitest run ui/test/render.measure.test.ts --silent=false
cargo test --release --features proof artifact_costs -- --ignored --nocapture   # in src-tauri
```

None of this runs in CI or is part of the application.
