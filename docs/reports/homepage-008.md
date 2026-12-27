# Homepage 008: agents that act out the step, and WebGPU on request (issue #227, revision R4)

Revision R3 gave the homepage one story in six recorded steps, drawn as a thin line with small icons
([homepage-007](homepage-007.md)). Revision R4 asked for expressive agents whose pose shows what happens, for
the scene directly beside or under the headline, and for a WebGPU drawing that nothing depends on, behind
strict gates and with the instruction to leave it off if it added nothing. Measured against `main` at
`2dea25c6`, the merged R3.

**Result.** Small robots now catch a specification, hold a palm out at a barrier and present a commit to a
gate, over a repository that never moves. A cold load is level with `main` and no budget was raised.
WebGPU passed every gate and stays on: 51 kB that load only after a reader sets a step in motion. The first
version had a serious fault that its own tests did not see, a failed GPU frame that hid the working picture;
an independent review found it and ten more. Nine
are corrected; of the other two, one drawing is kept with its reason and one small fault at 320 px remains
([review](../../evidence/homepage-008/review.md)). Four blinded model readers compared the pages:
the two who saw the final design both chose it "by a wide margin". **No person was tested**, and no real
phone.

## What changed

| | R3 | R4 |
|---|---|---|
| Who acts | an icon tile and a small face | a robot, only where the run names an agent; checks are a gate, a pull request a sheet, the repository a folder, Comforge its own tile, a person a person |
| What happens | one label on a line | gaze, reach, catch and stop in one movement of 640 ms, for the reader's choice or Play |
| The repository | above the steps | under every step, at the same place in each, the parts in use marked |
| Verify | the checks hand a pass to Comforge | the agent's commit goes to the checks, and the mark appears when it has arrived |
| Revise | a failed check beside the line of the later pass | the check that failed is drawn and quoted; the pass after it is a sentence |
| On a phone | the headline, then the start of the scene | the headline, the actions and a whole step |
| The six blocks below | R3's drawing | the same figures, at rest |

The six blocks changed so that the page has one cast. That also paid for it: the older drawing's styles left
the document. Comforge Studio's own drawing was not touched.

## The drawing cannot say more than the record

What may be said of a step and how it moves are two files. The first reads the scene that the build has checked
against its transcript; the second is a pure function from a progress to a list of shapes and can add nothing.
Both renderers draw that list, so the SVG and the GPU cannot disagree. In words, for assistive technology and
the list of steps, the same projection says "Coding agent to Pull request: Weakened guard. Stopped at
3 blocking, not reached."

Two of the revision's examples were not followed, because the record does not carry them. No agent delivers:
the recorded command was Comforge's, so its tile stands there. And the pull request is said to wait, not to
have been received.

## Measured

Nine alternating cold loads of each build and profile over gzip, in Chromium on an Apple M2 Pro. Mobile is
390 px, 1.6 Mbit/s, 150 ms and a processor four times slower; desktop is 1440 px, 10 Mbit/s and 40 ms.

| Cold load, median | `main` mobile | R4 mobile | `main` desktop | R4 desktop |
|---|---|---|---|---|
| LCP | 1056 ms | 1072 ms | 272 ms | 272 ms |
| Layout shift | 0.0001 | 0 | 0.002 | 0.0001 |
| Script | 321.8 kB | 321.9 kB | 382.1 kB | 382.2 kB |
| Styles | 37.3 kB | 37.4 kB | 39.0 kB | 39.0 kB |
| Document | 34.8 kB | 34.6 kB | 34.8 kB | 34.6 kB |
| Everything | 542.2 kB | 543.4 kB | 613.2 kB | 614.4 kB |

The rest compares the page without a GPU (C) and with one (D):

| Gate | Limit | Without | With | |
|---|---|---|---|---|
| WebGPU code and adapter before a step moves | none | none | none | met |
| Its code, gzip | 51,200 B | | 51,058 B | met, by 142 B |
| Press to the changed page, p95, desktop and mobile | 100 ms | 17, 33 ms | 16, 31 ms | met |
| First GPU frame, cold network, p95 | 750 ms | | 135, 535 ms | met |
| First GPU frame, warm, p50 | 250 ms | | 19, 45 ms | met |
| Frame interval while moving, p95 | 20, 40 ms | 16.7, 16.8 ms | 16.7, 16.8 ms | met |
| Frames over 25 ms | 5 % | 0.1, 2.0 % | 0.2, 0.5 % | met |
| GPU pass, p95 | 2, 4 ms | | 0.33, 0.20 ms | met |
| Main-thread tasks over 50 ms, 160 steps each | none by the renderer | 0, 0 | 0, 0 | met |
| Frames or submissions at rest, off screen | none | none | none | met |
| 200 changes, 60 visits to another page | no growth | flat | flat, no device left | met |
| 24 forced failures of six kinds | the SVG stays | | 24 of 24 | met |

An earlier build of R4 had pauses of 99 and 51 ms in 60 steps on the slowed profile: it built a hundred arrays
for every frame. One array is reused now. In the final frame-pacing run four pauses came on the slowed profile
*without* the GPU, so the machine has some of its own. One reading after 20 visits showed 26,331 nodes; after a
collection there were 3,211, and 60 visits stayed there.

The library is 49.5 kB of the 51: a hand-written pass would be a small fraction of it. `vgpu` is what the
revision asked for, and it is a build dependency only.

## Reviewed

| Found in the first version | Now |
|---|---|
| a frame that the device found invalid hid the SVG and left the figures blank: `Frame.done` never rejects | shown only after a frame without an error; any later error drops the canvas |
| an exception while drawing froze the movement | the next frame is scheduled first, and the exception drops the canvas |
| "See the handoff" played again on every return to the page (in R3 too) | each press plays once |
| assistive technology was not told who, to whom and what in several steps | the projection in words |
| a red cross beside "pass" in Revise | the failed check is drawn and quoted |
| an adapter that never answers blocked every later try | given up after 10 s |
| Play did nothing for 3.2 s on the first step; no replay | it moves at once |
| tests that could not fail: one ended on a picture that never changes, one skipped without a GPU | rewritten; WebGPU runs in CI on a software device, broken in five ways |

The first two model readers preferred the old line for direction and called the robot childish, the repository a
"server rack" and "Passed on" a word for declined. The scenes got a line with an arrow, a folder, smaller matt
figures and "Handed over". Two new readers then saw the corrected page beside `main`, in opposite orders:

| Asked of the pictures | `main`, sure of 5 | R4, sure of 5 |
|---|---|---|
| Who owns the context | 5 · 5 | 5 · 5 |
| What moves in Build | 5 · 5 | 5 · 5 |
| Why Blocked stopped | 5 · 4 | 5 · 5 |
| Who verifies | 4 · 5 | 5 · 5 |
| Does delivery mean merge | 5 · 5 | 5 · 5 |
| Is Studio required | 5 · 5 | 5 · 5 |
| Live or recorded, of how many runs | 5 · 4 | 5 · 5 |
| Which to ship | | both |

Every answer was right for both pages, so this shows no loss and a clearer picture, not a gain in
comprehension. They still called the robot the thing a sceptical engineer will judge first. After them the arm in
Blocked was lowered, the clients came back above the fold, and the marks got their reason; that was not read again.

## Limitations

- **No person was tested.** The revision asked for five unfamiliar reviewers; this is **not validated**. The
  readers were sessions of a model that had this repository's instructions in view, and said so.
- **No real phone and no field data.** Mobile is a slowed desktop, and its GPU is a desktop's. The GPU times say
  nothing about a phone's.
- **Safari was seen, not measured.** WebKit 27.2 drew both versions on this machine. Firefox was not available and
  not tested. A browser without WebGPU keeps the SVG.
- **At 320 px the drawing starts below the first screen** of a small phone, and a long label covers a hand.
- **The six steps are of three runs**, and the page says so above them; a reader may still see one story.
- **The recorded runs use a synthetic GitHub and a test client**, not hosted models.

Raw samples: [`evidence/homepage-008/`](../../evidence/homepage-008/README.md). Captures at five widths in both themes, every
step with and without WebGPU, recordings and a trace are attached to the pull request.
