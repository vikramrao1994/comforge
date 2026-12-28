# Homepage 008: agents that act out the step (issue #227, revisions R4 and R5)

The movement was changed again in revision R6: [homepage-009](homepage-009.md).

Revision R3 gave the homepage one story in six recorded steps, drawn as a thin line with small icons
([homepage-007](homepage-007.md)). Revision R4 asked for expressive agents and for a WebGPU drawing that nothing
depends on. Revision R5 asked for agents that physically do what the step says, with arms, hands and eyes, for a
Stop that stops, for a small phone that shows a whole step at once, and for WebGPU to stay off until people have
judged it. The owner then decided to turn it on. R4 is measured against `main` at `2dea25c6`, R5 against R4 at `8fe1e095`.

**Result.** An agent now draws its elbow in and offers, opens its hand before the thing arrives, points at the check
that failed, and holds a level palm against a stop with its eyes narrowed to a line. At 320 by 568 the claim, both
actions and a whole step are in the first screen. A cold load is level with R4 and no budget was raised. WebGPU
passed its technical gates and is **on by the owner's decision**, although the two other gates of R5 were not met:
**no person was asked and no real phone was measured.** `?renderer=svg` leaves it out. Two independent reviews found serious faults that the tests of the time
did not see, a failed GPU frame that hid the working picture in R4 and an elbow that changed sides within a frame in
R5. Both are fixed and tested.

## Revision R5

| | R4 | R5 |
|---|---|---|
| An agent | leans, looks and reaches with a mitten | a rig: a head that turns, eyes that widen as they narrow, two bones to an arm, a palm, three fingers and a thumb; a planning client is blue, a coding agent teal |
| What passes | a label that travels | a small token that travels; its name stands still between the two names |
| Contact | near the hand | the fingers meet the token's edge; no part of an agent is on it at any of 201 moments of any step |
| Blocked | a raised hand, which a reader and the reviewer took for a wave | a palm at chest height, the head down, the eyes a line, the way broken beyond the boundary |
| Stop | ended the playing, not the movement or the drawing | the step is whole at once; nothing runs, is drawn or arrives later |
| A WebGPU failure | the next step tried again, also while playing | lasts for that playing; one request at a time, also over visits |
| 320 by 568 | the drawing began at 841 px | the names end at 564 px |
| Text at 200 % | not looked at | from 390 px on nothing is cut or covered; at 320 px to 150 % |
| The step on screen | could not be played again | plays again when it is chosen again |

On screens under 360 px the kicker and the scene's heading are read by assistive technology only, and two sentences
of the claim are left out: *Keep your tools, your rules and your work* and *Comforge delivers only what your checks
passed*. They did not fit beside a whole step.

### Measured

Nine alternating cold loads of each build and profile, in Chromium on an Apple M2 Pro. Mobile is 390 px, 1.6 Mbit/s,
150 ms and a processor four times slower; desktop is 1440 px, 10 Mbit/s and 40 ms.

| Cold load, median | R4 mobile | R5 mobile | R4 desktop | R5 desktop |
|---|---|---|---|---|
| LCP | 1068 ms | 1080 ms | 260 ms | 260 ms |
| Layout shift | 0 | 0 | 0.0001 | 0.0001 |
| Script | 323.3 kB | 324.7 kB | 383.7 kB | 385.1 kB |
| Styles | 37.4 kB | 37.5 kB | 39.0 kB | 39.1 kB |
| Document | 34.6 kB | 34.9 kB | 34.6 kB | 34.9 kB |
| Everything | 544.7 kB | 547.8 kB | 615.9 kB | 619.0 kB |

The first build of R5 shifted by 0.012 on a desktop, over the 0.01 that is allowed: a line broke at another word when
the web font arrived. It has a line of its own now, and R4's shift of 0.07 at 360 px is gone too.

| Gate | Limit | SVG | WebGPU | |
|---|---|---|---|---|
| WebGPU code and adapter before a step moves | none | none | none | met |
| Its code, gzip | 51,200 B | | 51,101 B | met, by 99 B |
| Press to the changed page, p95, desktop and mobile | 100 ms | 25, 26 ms | 24, 30 ms | met |
| First GPU frame, cold network, p95 | 750 ms | | 116, 567 ms | met |
| First GPU frame, warm, p50 | 250 ms | | 19, 41 ms | met |
| Interval between frames that were submitted, p95 | 20, 40 ms | | 17.7, 18.0 ms | met |
| Of these over 25 ms | 5 % | | 0.2, 0.7 % | met |
| GPU pass, p95 | 2, 4 ms | | 0.53, 0.35 ms | met |
| Main-thread tasks over 50 ms, 80 steps each | none by the renderer | 0, 0 | 0, 0 | met |
| Frames or submissions at rest, off screen | none | none | none | met |
| 200 changes, 60 visits to another page | no growth | flat | flat, no device left | met |
| 24 forced failures of six kinds | the SVG stays | | 24 of 24 | met |
| Four of five people name the action before reading it, and prefer WebGPU | 4 of 5 | not asked | not asked | **not met**; on by the owner's decision |
| A real phone's GPU | measured | | not measured | **not met**; on by the owner's decision |

Pacing at 72, 75, 90, 100, 120, 144, 165 and 240 Hz was computed with a screen's timestamps, not seen on one.

### Reviewed

An independent session reviewed the first build of R5 (`be35ac7a`) against the revision's text and found eleven
faults and four smaller ones. All but one are fixed, each with a test where it can have one: the elbow that jumped 32
units between two moments, controls that ran into each other at 200 %, up to four devices after leaving and
returning, 45 frames a second on a 90 Hz screen, no Stop while the last step moved, and a test that looked at one step
only. The one that is left is the release record of Studio 0.1.13, which this pull request still holds: the
repository's own rule refuses to remove a released record, and it is the same file as in the records pull request.
[Finding by finding](../../evidence/homepage-008/review.md).

The robots' poses were not shown to readers again. That *Blocked* is no longer a greeting is so far the
judgement of the session that drew it.

## Revision R4

This was the state at `8fe1e095`. Where R5 changed it, R5 is what holds.

### What R4 changed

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

### The drawing cannot say more than the record

What may be said of a step and how it moves are two files. The first reads the scene that the build has checked
against its transcript; the second is a pure function from a progress to a list of shapes and can add nothing.
Both renderers draw that list, so the SVG and the GPU cannot disagree. In words, for assistive technology and
the list of steps, the same projection says "Coding agent to Pull request: Weakened guard. Stopped at
3 blocking, not reached."

Two of the revision's examples were not followed, because the record does not carry them. No agent delivers:
the recorded command was Comforge's, so its tile stands there. And the pull request is said to wait, not to
have been received.

### R4 measured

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

### R4 reviewed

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

- **No person was asked.** Both revisions asked for five unfamiliar reviewers. The four readers of R4 were sessions of a
  model that had this repository's instructions in view; they answered everything right for R3 and for R4, which
  shows no loss and no gain in comprehension. Human validation is pending. R5 asked for WebGPU to
  stay off until then; the owner turned it on without it.
- **No real phone, no other computer, no field data.** Mobile is a slowed desktop with a desktop's GPU.
- **WebKit 27.2 drew R4 and R5 with WebGPU here**, and was not measured. Firefox was not available. A browser
  without WebGPU keeps the SVG, which says the same.
- **The WebGPU code has 99 B of room.** 49.5 kB of it is the library, so an update of `vgpu` may not fit.
- **At 320 px with text at 200 %** some words still do not fit their place; at 150 % all do.
- **The six steps are of three runs**, and the page says so above them; a reader may still see one story.
- **The recorded runs use a synthetic GitHub and a test client**, not hosted models.

Raw samples: [`evidence/homepage-008/`](../../evidence/homepage-008/README.md). Every step at five moments, as R4, as R5 and as R5
with WebGPU, in both themes at 1440, 390 and 320 px, the first screens, recordings and a trace are attached to the
pull request.
