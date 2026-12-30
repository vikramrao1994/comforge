# Homepage 010: a software factory of your own, in one continuous world (issue #239)

The homepage leads with another idea, and its scene no longer starts anew with every step. The category is an open-source governed software
factory; what makes the difference is independent assurance. The issue asked for this in three steps on 30 December 2026: the
specification, revision R1 (shared knowledge as a fourth pillar) and revision R2 (the factory). Compared with `main` at `01b5038e`.

**Result.** From one step to the next nobody changes sides any more: every movement begins at the pose and speed on the screen, also in the
middle of another one, in both renderers. It costs as much GPU time as before. The document got smaller, and nothing on the page is
wider than a screen of 320 px with text at twice its size. **One target is missed, by 2 ms, and three were not measured:** people, a real
phone, and a screen of 90 or 120 Hz.

## What changed

| | Before | Now |
|---|---|---|
| The scene | two ends, drawn anew for each step: from Build to Blocked the agent went from the right to the left | one row, in which everybody has a place, and a camera that goes along it |
| What it shows | six steps of three runs | six steps of [one recorded run](../demos/assurance-loop.md): a commit fails a check, its repair passes, and that commit becomes the pull request |
| Between the figures | a line with an arrow | nothing at rest; what passes goes in an arc, and a wake follows it that is gone when it lands |
| While it plays | Stop | Pause, go on, Stop and Replay |
| Positioning | "Your agents change. Your engineering context stays." | "Your agents. Your knowledge. Your software factory.", and under it "Build with agents. Verify what ships." |
| New chapters | | the parts of the factory; five layers of quality control; three ways to compose it; the knowledge that stays when the agent changes |

How a movement joins the one before it: the picture is a list of numbers. A step is a function of its progress, and a movement adds what was
left over when it began, the difference in place and speed, which dies out before the token is met
([scenes](../contributing/website-frontend.md#scenes)).

**The model** in the layer of behavior is the public [example](../guides/verify-your-own-models.md). With one guard taken out of its source the
engine found the four steps that send a document twice; as the example has it, the rule holds in all 51 states of the model.

**The switch between agents** is a [recorded trial](../../evidence/agent-interop-001/trial.json): Claude Code began, Codex went on from one line and
the records, OpenCode opened the pull request. The page says what was wrong with it: Codex also read a stray draft, and until the pull
request everything was on one computer.

## Measured

Chromium on an Apple M2 Pro. Nine alternating cold loads of each build, over gzip; 56 steps for each build, profile and renderer. Mobile is
390 px, 1.6 Mbit/s, 150 ms and a processor four times slower, not a phone; desktop is 1440 px, 10 Mbit/s and 40 ms. The builds served are
`01b5038e` and `e2842dde`.

| | Target | Before, desktop and mobile | Now, desktop and mobile | |
|---|---|---|---|---|
| LCP, median | 300, 1150 ms | 256, 1116 ms | 260, 1152 ms | mobile **missed by 2 ms**; 3 % over before |
| Layout shift | 0.01 | 0, 0 | 0, 0 | met |
| Script transferred | at most 10 % more | 405.0, 338.6 kB | 411.1, 347.8 kB | met, 1.5 and 2.7 % more |
| Document, gzip | 35,000 B | 34,924 B | 34,525 B | met |
| Press to the changed page, SVG, p95 | 100 ms | 15.7, 17.4 ms | 15.2, 17.3 ms | met |
| Press to the changed page, WebGPU, p95 | 100 ms | 14.8, 18.2 ms | 14.4, 17.9 ms | met |
| Interval between submitted frames, p95 | 20, 40 ms; aim 16.7 | 18.3, 18.8 ms | 18.3, 18.8 ms | gate met, aim not |
| Of these over 25 ms | 5 % | 0.22, 0.69 % | 0.15, 0.67 % | met |
| GPU pass, p95 | 2, 4 ms | 0.27, 0.29 ms | 0.25, 0.26 ms | met |
| GPU work for a step, median | 24, 19 ms; at most 1.25 times | 16.8, 17.2 ms | 17.8, 18.2 ms | met, 1.06 times |
| Frames submitted for a step, median | reported | 79, 76 | 83, 82 | |
| Submissions at rest; adapter asked for on load | none | none | none | met |
| Main-thread tasks over 50 ms during steps | none by the renderer | 4 of 224 steps | 2 of 224 | fewer; not told apart by cause |

The old values are lower than those of [homepage-009](homepage-009.md) in places: this is another script and another day. Only the two builds beside
each other are compared.

| Continuity and state, by test | Target | Found |
|---|---|---|
| Place and turn at the seam, all 36 ways, at rest and at seven moments of a movement | 2 CSS px, 1° | under 0.01 of a unit of the drawing (0.02 px), 0.01° |
| Speed at the seam | 5 % | within 5 %, or 0.6 of a unit a frame |
| 200 presses in any order and at any moment | no jump | none faster than 1.25 times the longest movement by itself |
| One token, met at the hand | 2.5 units | one at every moment; its edge is within 4 units of the middle of a finger, and the review measured 0.7 at the catch |
| A result before its commit | none | none, from any step |
| WebGPU lost in the middle of a movement | the picture goes on | it goes on, from the same moment |
| 200 changes of the agent: records that moved, or went | 2 px, none | none over 2 px, none gone |
| Whole page at 320 px, and at 200 % text from 320 to 1440 px | no scroll sideways | none |

## Reviewed

An independent session read the change before R2, sampled the model at 3,000 interruptions and changed the code to see which tests noticed. It found
no seam, and 19 faults. The ones that matter:

| Found | Now |
|---|---|
| over WebGPU the names and "3 blocking" were at the end of a movement when it began: a failure before its commit had come | they go with the movement, and a test watches them there |
| the scene did not say that its agent is a script | it says so, beside its title and in its disclosure |
| two of the three ways to adopt showed a command that their packages do not have | each names the package that has it, and a test compares both with the guide |
| the ledger read as if results were in the repository from the start | it says that they were on one computer until the pull request |
| one heading claimed five questions about one commit; the pictures are of several examples | the heading and its line say so |
| Stop from the keyboard lost the focus, and the hero's action did nothing in a pause | both work |
| the wake and the mark of a failure ended in one frame, and a jump took the token through a shut gate | all three are continuous |
| nine changes to the code that no test noticed | tests for six groups of them |

R2 and these corrections were reviewed together with R3 ([below](#reviewed-again)).

## Revision R3: a model to walk through, and evidence that begins with what was checked

The revision asked for two things and for nothing else: that the bounded model is played instead of listed, and that the evidence does not begin with
tokens and cost. Compared with R2 at `8d41c12b`.

**The model.** Before, After and Play go through the four recorded steps to the state that must not be, the repair, and the model as it is. A step
can be chosen, and a choice in the middle of a movement goes on from there. The picture has the states and transitions that the engine saw: 50 and 79
until the counterexample, 51 and 82 of the model as it is. Its answers hold their number, not the states, so the public model is written a second time for
the build, which walks it as the engine does and refuses to draw it unless all of this agrees:

| Compared at every build | |
|---|---|
| states, transitions and depth before, up to the counterexample | 50, 79, 4 |
| the same of the model as it is | 51, 82, 5 |
| the counterexample | every state after every step |
| without each needed guard | the same rule breaks, after 2, 3 and 4 steps, with as many states and transitions |
| without the redundant guard | nothing breaks, in 53 states and 84 transitions |

The order in which the states light up is the picture's, by their distance from the first one. The engine did the proof; the second writing only draws.

**The evidence** begins with two repairs: the model's, and the recorded change, refused as `1976164` and passed as `10b22a4`. What the efficiency campaign
measured is one press further, with its conditions, its method and the campaign that found no saving.

| | Target | R2, desktop and mobile | R3, desktop and mobile | |
|---|---|---|---|---|
| LCP, median | 300, 1150 ms | 256, 1160 ms | 256, 1160 ms | level; mobile **misses the target by 10 ms** |
| Layout shift | 0.01 | 0, 0 | 0, 0 | met |
| Script transferred | 445.5, 372.4 kB: 10 % over `01b5038e` | 411.7, 348.3 kB | 414.0, 350.6 kB | met |
| Document, gzip | 35,000 B | 34,526 B | 34,938 B | met |
| Press to the changed page, p95, slower renderer | 100 ms | 15.9, 19.6 ms | 15.6, 17.3 ms | met |
| Interval between submitted frames, p95 | 20, 40 ms | 18.4, 19.1 ms | 18.4, 18.9 ms | met |
| GPU pass, p95 | 2, 4 ms | 0.26, 0.26 ms | 0.25, 0.26 ms | met |
| GPU work for a step, median | 24, 19 ms | 17.4, 17.7 ms | 15.9, 17.6 ms | met |
| Adapter asked for on load, or by the model | none | none | none | met |

**The first build of R3 was slower.** Its LCP on the simulated phone was 1256 ms against 1152. The first explanation, one stylesheet more, was wrong: moving
three of them changed nothing. A trace showed the time in the layout, 150 ms instead of 57. A cross and a tick had been written as characters, to
save bytes, and the page's font has neither, so the browser looked through the system's fonts first. As icons they cost nothing, and a test now keeps
signs that the font lacks off the page.

To make room in the document, the GitHub mark of the header is a file of its own instead of a part of every page. It looks the same.

### Reviewed again

Another independent session read R2 and R3, wrote the model a third time and sampled 7,000 interruptions. It found no jump, one fault that had to be
fixed before anything else, and 14 more. All 15 are fixed:

| Found | Now |
|---|---|
| **from Before straight to After the page said "Proved" at once,** over a red mark that was still leaving, and the other way round | a stage says its own result only; both ways are watched frame by frame |
| the failure was marked on a state of the repaired model, where it is refused | each of the two has its own picture, with the engine's own counts |
| the order in which states light up read as the engine's | the page says that it is not |
| a comment claimed comparisons that the build did not make | it makes them, and 15 spoiled answers are refused by test |
| "specifications in your repository", which are its issues | both places say so |
| no link to the record at a commit, and "Walk through it" ended far above the model | both links go where they say |
| Play during a movement skipped its result | it is seen to its end first |
| seven changes to the code that no test noticed | tests for them |

These corrections were not reviewed again. The table of measurements above is of `297c1b00`, before them, but for the size of the document. Nine loads of each
after them, at `1ddf52c9`, are level again: LCP 256 ms beside 252 of R2 on a desktop, and 1160 beside 1184 on the simulated phone.

## Limitations

- **No person was asked.** The issue wants five people to name the category and the four pillars. Whether the new words are clearer is not known.
- **No real phone and no faster screen** was measured, and Firefox was not available. WebKit was not run for this change.
- **The knowledge chapter shows no record that is denied, stale or untrusted,** and no digest for each. R1 asks for them; the trial has none, and none was
  made up. A refused write is in the chapter before it.
- **The layer of architecture has a schematic,** labelled as one. Its recorded verdicts are further down the page.
- **The figures of a private case study** that the issue offers are not on the page: a reader could not open their source.
- **The model's proof is of the model,** within its bounds. It says nothing about code.
- How long a knowledge search takes was not measured: nothing about it changed.

Raw samples, the measuring script and the model's answers: [`evidence/homepage-010/`](../../evidence/homepage-010/README.md).
