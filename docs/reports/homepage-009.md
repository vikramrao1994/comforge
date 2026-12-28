# Homepage 009: agents with weight (issue #227, revision R6)

Revision R5 gave the homepage's agents arms, hands and eyes ([homepage-008](homepage-008.md)). They acted, but nothing
that reached them had any weight. Revision R6 asked for anticipation, impact, recoil and recovery at the moment of a
handoff, for a movement of 1 to 1.4 s instead of 0.72, and it raised the limit of the WebGPU code from 51,200 to
76,800 B. R6 is measured against R5 on `main` at `2365a8f5`.

**Result.** An agent now crouches before it acts. A catch presses it down by 13 % and throws it back, and it springs up
once and settles; a stop throws it back once; who presents a commit leans in until the result. Only the agent
swings: what passes, the boundary, a result, the hand that acts and the feet stay where the record has them. A cold
load is level with R5, and a step costs 1.2 times the GPU work of R5 although it lasts almost twice as long. The new
code limit was hardly needed: 50,917 B. **No person was asked and no real phone was measured**, as in R5.

## What changed

| Step | Lasts | The agent |
|---|---|---|
| Plan | 1.05 s | crouches, draws its hand back, sends the specification on, rocks back as it lets go |
| Build | 1.4 s | gets down with an open hand, is pressed together by the catch, springs up once, looks at what it holds |
| Blocked | 1.3 s | offers; the token stops; it is thrown back once, then a level palm, the head down, the eyes a line |
| Revise | 1.3 s | turns to the failed check, points, receives, is pushed aside a little and is still |
| Verify | 1.15 s | leans in and holds until the mark, which comes after the token has arrived |
| Deliver | 1.05 s | none: Comforge's tile and a person do not move |

The blow is one function of the moment, `springEnvelope`: a damped wave that is exactly 0, and at rest, at both
ends. It reaches the body first, the head a twentieth of the movement later, and the ears or the aerial after that.

| At most | Plan | Build | Blocked | Revise | Verify |
|---|---|---|---|---|---|
| Body pressed down in the crouch | 10 % | 6 % | 8 % | 6 % | 10 % |
| Body pressed down by the blow | 8 % | 13 % | 9 % | 6 % | 3 % |
| Thrown back | 5° | 5° | 7° | 6° | 1.5° |
| Head overshoots | 7° | 9° | 7° | 5° | 3° |

What else is new:

- **WebGPU draws an arm and its hand as one skin**, without a seam at an elbow or a knuckle, and a visor of curved
  glass. The SVG has the same movement with plainer limbs.
- **A slow device is drawn evenly.** One that keeps missing frames is asked for about 30 a second until the step ends.
- **At 320 px with text at 200 %** the scene's names stand under each other in the drawing's order, and the
  recorded line is whole. R5 left this open.

## Measured

Nine alternating cold loads of each build and profile, in Chromium on an Apple M2 Pro. Mobile is 390 px, 1.6 Mbit/s,
150 ms and a processor four times slower, not a phone; desktop is 1440 px, 10 Mbit/s and 40 ms.

| Cold load, median | R5 mobile | R6 mobile | R5 desktop | R6 desktop |
|---|---|---|---|---|
| LCP | 1096 ms | 1088 ms | 268 ms | 268 ms |
| Layout shift | 0 | 0 | 0.0001 | 0.0001 |
| Script | 324.7 kB | 325.4 kB | 385.1 kB | 385.9 kB |
| Styles | 37.5 kB | 37.5 kB | 39.1 kB | 39.1 kB |
| Document | 34.9 kB | 34.9 kB | 34.9 kB | 34.9 kB |
| Everything | 547.8 kB | 549.3 kB | 619.0 kB | 620.5 kB |

| Gate | Limit | R6 as SVG | R6 with WebGPU | |
|---|---|---|---|---|
| WebGPU code and adapter before a step moves | none | none | none | met |
| Its code, gzip | 76,800 B | | 50,917 B; R5 50,571 B | met |
| Homepage document, gzip | 35,000 B | | 34,971 B | met, by 29 B |
| Press to the changed page, p95, desktop and mobile | 100 ms | 20, 31 ms | 23, 55 ms | met |
| First GPU frame, cold network, p95 | 750 ms | | 126, 582 ms | met |
| First GPU frame, warm, p50 | 250 ms | | 17, 50 ms | met |
| Interval between frames that were submitted, p95 | 20, 40 ms | | 18.7, 18.8 ms | met |
| Of these over 25 ms | 5 % | | 2.6, 0.9 % | met |
| GPU pass, p95 | 2, 4 ms | | 0.37, 0.29 ms | met |
| GPU work for a step | twice R5 | | 19.8 ms (R5 16.1), 15.4 ms (R5 12.4) | met, 1.2 times |
| Frames submitted for a step | reported | | 72, 73 (R5 42, 43) | |
| Shapes in a step | 128 | | 57 of a room for 64 | met |
| Frames or submissions at rest, off screen | none | none | none | met |
| 200 changes, 20 visits to another page | no growth | | flat, one device at most | met |
| 24 forced failures of six kinds | the SVG stays | | 24 of 24 | met |
| Main-thread tasks over 50 ms, 56 steps, mobile | none by the renderer | 0 | 1 of 74 ms, 10 ms after a press; R5 also 1, of 69 ms | not shown |
| Four of five people name the action, and prefer R6 | 4 of 5 | not asked | not asked | **not met** |
| A real phone, and a screen of 90 or 120 Hz | measured | | not measured | **not met** |

GPU work is the time of the passes, added up. It is not a measurement of energy or of a battery. The first build of R6 needed
45 ms for a step, three times R5, because its shader looked at every shape for every pixel. It now passes over eight
at a time where a pixel is in none of them.

A shorter run of the same script, with 18 steps for each variant, met one to three long tasks on the mobile profile in R5
and in R6 with and without WebGPU. None is tied to the drawing, and the zero that the revision asks for is not shown.

## Reviewed

An independent session reviewed the change before it was committed and sampled every step at up to 2001 moments. It
found no crossing, overlap or jump, and nine faults:

| Found | Now |
|---|---|
| the rule for slow devices halved the rate of one that already brought 30 frames a second, to 15 | the time since the last drawn frame decides, and a device that misses half its frames has every one drawn |
| once slow, slow until the page is left | until the step ends |
| a device that still draws the frame before did not count as slow | it counts |
| the test of this passed at 10 frames a second | the rates are tested from below and above, for six devices |
| the hand stopped 4 to 5 units from what it caught | under 2.5 units at every moment from the catch, in both renderers |
| in Plan and Verify the token left before the hand moved | the hand sends it on |
| a dead link, and nothing tested that a melted limb ends | both done |
| two small kinks in the speed of a finger and of the aerial | gone |

## Limitations

- **No person was asked, and no real phone, other computer or faster screen was measured.** The owner turned WebGPU on
  before that in R5, and R6 keeps it on. `?renderer=svg` leaves it out. That the steps are now clearer or more alive
  is the judgement of the session that drew them.
- **On a device whose GPU is slower than 30 frames a second** the drawing goes at the rate it can. It does not
  lower its resolution or go back to the SVG for that; only an error does.
- **The page as a whole still scrolls sideways at 320 px with text at 200 %**, as before R6: the site's header and parts
  of two later chapters are wider than the screen. The revision covers the scene and no other page, and the header is
  on every page.
- **The homepage document has 29 B of room.**
- **Firefox was not available.** WebKit 27.2 drew R6 with WebGPU and as SVG at 60 frames a second in twelve runs beside R5,
  and was not measured further. In two runs before those, one of them without WebGPU, the test browser stopped answering;
  in the one that was watched, that was before anything was pressed. It did not come back, and its cause is not known.

Raw samples: [`evidence/homepage-009/`](../../evidence/homepage-009/README.md). Every step at seven moments as R5, as R6 and as
R6 without WebGPU, in both themes, all steps at 390 and 320 px, the curves, recordings and a trace are attached to the
pull request.
