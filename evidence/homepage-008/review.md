# Reviews of revisions R4 and R5

## R4: independent review of `bb28e146`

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

## R4: blinded readers

Sessions of a smaller model with pictures only, in opposite orders. All four had this repository's instructions in
their context and said so, so none was naive. Each answered nine questions for both pages, all correctly.

**First two, on `bb28e146`.** One would ship `main`'s diagram, one R4's layout with `main`'s arrows. Taken up: a line
with an arrow, a folder in place of a "server rack", smaller and matt figures, "Handed over" for "Passed on", the
sentence that says who enforces, "three recorded runs" above the steps, no Comforge prompt on an agent's chest.

**Second two, on `7d2c1ba1`.** Both would ship R4, "by a wide margin" clearer between steps. Taken up: the arm in
Blocked read as a wave; the clients had left the first screen; the marked parts had no reason. Left: the robot is "the
childish risk"; the arrowhead sits near the source; the tabs are two rows on a phone; three runs can read as one story.

## R5: independent review of `be35ac7a`

One model session with the revision's text, its rig contract and test matrix, the source and a real WebGPU device. It
did not write the change and ran none of the repository's tests.

| # | Finding | Done |
|---|---|---|
| 1 | the far arm's elbow changes sides within a frame in five steps, about 32 units, also in the SVG | fixed: an arm bends one way; "nothing jumps" in `scenes.test.ts` |
| 2 | at 200 % text on a phone the step names print over each other, and the test for it passes | fixed from 390 px on: as many columns as there is room for; the test looks at every control, in two steps, at three widths |
| 3 | the report and the guide describe R4 | rewritten |
| 4 | the release record of Studio 0.1.13 is still in the difference | kept: the hygiene rule `release-records-kept` refuses to remove one. Everything else of that release is in the records pull request, and the two files are the same bytes |
| 5 | 37 to 45 drawn frames a second at 75 and 90 Hz | fixed: `framePace`, tested at nine rates with computed timestamps |
| 6 | up to four devices alive after leaving and returning during a slow request | fixed: one unanswered request for the page, over visits; tested |
| 7 | Blocked can be read as a friendly wave; the eyes become round dots | changed: palm at chest height, head down, eyes a line. Not shown to readers |
| 8 | at rest the near arm wipes out part of the chest | fixed: the arm hangs beside the body, in the darker ink |
| 9 | two sentences of the claim are missing on every phone, and a comment says otherwise | they are left out under 360 px only, and the comment says so |
| 10 | at 320 by 568 the names end 4 px below the fold | fixed: 564 of 568 px, tested for three steps |
| 11 | no Stop while the last step moves | fixed |
| | the hand does not cup the token | the fingers spread and bend at its edge |
| | the pass mark begins as two slivers | it grows as a whole |
| | the covered SVG is still redrawn | it rests while the canvas covers it |
| | the transcript link is 21 px high | it takes 44 px |
