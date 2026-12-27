# Reviews of revision R4

## Independent review of `bb28e146`

One model session with the revision's text, the source, the records and a real WebGPU device; it did not write
the change. Faults 1, 2 and 7 were injected, not seen to happen by themselves.

| # | Finding | Done |
|---|---|---|
| 1 | a failed GPU frame hides the SVG and leaves both figures blank | fixed: errors come from the device; `gpu.spec.ts` "a frame that the device finds invalid" |
| 2 | an exception while painting freezes the movement for good | fixed: next frame first, exception drops the canvas; "a frame that throws" |
| 3 | returning to the homepage plays by itself (R3 did too) | fixed: a press is consumed; "a return to the page plays nothing" |
| 4 | assistive technology lacks actor, direction or thing in several steps | fixed: `saidOf` in the scene, the status and the list |
| 5 | Revise shows a failure beside a recorded pass | fixed: the failed check is quoted, the pass is a sentence |
| 6 | Deliver looks received; Blocked shows the agent offering what a command without a named runner refused | Deliver says "Waits for you". Blocked kept: an earlier step of the run names the agent as the author of the change, and the words say no more |
| 7 | an adapter that never answers blocks every retry | fixed: given up after 10 s; "an adapter that never answers" |
| 8 | Play on the first step does nothing visible for 3.2 s; nothing can be replayed | fixed |
| 9 | on touch devices one frame can show the step before under new names | fixed: the first frame is always drawn |
| 10 | the lazy code is at its limit and nothing checks it | fixed: a budget and a check that no page names it (`check:output`) |
| 11 | at 320 px a boundary's label leaves the drawing and the thing covers the palm | the labels fit and are tested; the thing still covers a hand there |
| | tests that could pass without testing | the interruption test ends on a changing step; the loading test asserts that the code does arrive; the self-comparison is gone; robots and things are checked in every step |

## Blinded readers

Sessions of a smaller model with pictures only, in opposite orders. All four had this repository's instructions in
their context and said so, so none was naive. Each answered nine questions for both pages, all correctly.

**First two, on `bb28e146`.** One would ship `main`'s diagram, one R4's layout with `main`'s arrows. Taken up: a line
with an arrow, a folder in place of a "server rack", smaller and matt figures, "Handed over" for "Passed on", the
sentence that says who enforces, "three recorded runs" above the steps, no Comforge prompt on an agent's chest.

**Second two, on `7d2c1ba1`.** Both would ship R4, "by a wide margin" clearer between steps. Taken up: the arm in
Blocked read as a wave; the clients had left the first screen; the marked parts had no reason. Left: the robot is "the
childish risk"; the arrowhead sits near the source; the tabs are two rows on a phone; three runs can read as one story.
