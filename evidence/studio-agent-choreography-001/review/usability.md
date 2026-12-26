# Blind review: usability and accessibility

A separate reviewing session. It was given two sets of 135 full-window captures of the same synthetic
data, named K and M without saying which was older (K is Studio 0.1.12, M this change at `962d6f7d`), two
running previews, and the criteria. It was told not to read the report, the evidence or the history. It
is one model reader, not a person and not a usability study: its answers show what a screen states, not
how people behave.

## Reading test

Twelve questions, each answered from the wide light capture of each build.

| # | Question | K (0.1.12) | M (this change) | Better |
|---|---|---|---|---|
| 1 | Who acts on job #41, in which attempt (overview) | stated; high | the same words; high | no difference |
| 2 | What is happening and what was it given (execution) | "what it was given is not stated"; medium | stated, with the handoff; high | M |
| 3 | Did an agent run, what stopped it, what can be done (blocked) | stated; high | the same, plus what stopped it and that it is not AI; high | M, slightly |
| 4 | Who must act, was anything launched (approval) | "nothing launched" only inferable; medium | stated; high | M for the answer, K for the layout |
| 5 | Fixed checks, an agent, or both (audit result) | inferred from one row; medium-low | stated in the header; high | M |
| 6 | A program or an agent, how far (audit running) | in meta text; medium | stated; high | M |
| 7 | Is the rule enforced, is the file the base branch's | stated; high | stated; high | no difference; K more compact |
| 8 | What is known about an unknown outcome | unanswerable: the capture's scenario had no such job | the same | from the live preview, M |
| 9 | How many need you, how many are worked on, by what | working had to be summed; medium | totals row; actor kinds were unlabelled glyphs | M for counts |
| 10 | Is the job still running (out-of-date read) | "Running" beside "Out of date"; medium | the same tag, but the scene says "Last read"; medium-high | M, slightly |
| 11 | Is a model involved (knowledge, local folder) | stated; high | identical text; high | no difference |
| 12 | Who works on a job continued by hand | banner says you, header shows a robot named Claude Code; medium | "You"; high | M |

M was better on 7, the same on 4, and 1 could not be answered from the captures of either.

## Findings on M, and what was done

Fixed in the commit after `962d6f7d`, each with the test named.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | high | The scene pushed the one action below the fold at 1280×800: "Approve 1 launch" from 747 px to 887, "Draft a change" from 775 to 937 | A compact scene (one row, 32 px) on Approval, the checks tab, Knowledge and the audit; on Governance the guardian is one line in the rule's head. Now 792 and 791 px. `e2e/choreography.spec.ts`: "a scene never pushes a screen's one action out of a 1280×800 window" |
| 2 | high | Neutral tiles and the role's ring failed 3:1 non-text contrast (1.37 to 1.48:1 light, 2.14 to 2.36:1 dark) | Their edge is the toned text colour: at least 4.5:1 in both themes. "a resting tile's edge and the role's ring are drawn in a text colour…" |
| 3 | medium | Kinds could not be told apart at 18 to 24 px; the dispatcher's double edge left a 7 px glyph | Below 32 px the double edge is not drawn and the glyph is larger: the face, the square and the round are told apart, and the words say the rest. Disclosed as a limit |
| 4 | medium | The overview's repository tiles had no words and no fixed order | Each is named for assistive technology with who and what; one order on every row |
| 5 | medium | The totals row's glyphs were unlabelled, and "need you: 36 coordinator" read oddly | Words, and only for the group that is at work: "36 Working · 12 agents, 12 with the dispatcher, 12 in validation" |
| 6 | medium | The same fact two or three times (blocked, manual, audit running, governance, "not recorded" twice) | In an execution the scene says who, the thing held and the handoff, and the banner says what is happening; the audit's scene has no count; the governance scene is one line; "not recorded" once |
| 7 | medium | Two vocabularies: "Builder · You", "Guardian · You" | The person has no role word. A role stays on agents, checks and the dispatcher |
| 8 | low-medium | The scene's group label repeated its two paragraphs to assistive technology | No group label: its words are its name |
| 9 | low | The scene's height changed between records by 16 to 39 px | The row of the thing held keeps its height |
| 10 | low | A robot with a wrench badge on "agent not recorded" | No role at the shoulder of an agent nobody named. The neutral face stays: the record says an agent runs, as in 0.1.12 |
| 11 | low | From a failed job to a second attempt nothing moved; in the gallery, the last step dropped the focus | A later attempt's work is another thing held, and arrives; the gallery's buttons stay focusable |
| also | | An executions row said "no agent was started" beside a robot | A launch check's refusal is read from the queue's reason too. `actors.test.ts`: "a launch check's refusal after an earlier attempt…" |
| also | | The capture of the unknown outcome used a scenario without one | `scenario=smoke&view=uncertain` |

Left as it is, and why:

- **"Running" beside "Out of date"** on an out-of-date read (question 10) is 0.1.12's page head, not this
  change's. The scene beside it now says "Last read". Changing the page head's tag is outside this change.
- **Role words on checks and the dispatcher** ("Guardian · Checks on this computer") were judged
  removable. They are kept: the specification asks for the six responsibilities to be recognizable.

Passed, as measured by the reviewer: axe (wcag2a, wcag2aa, wcag21aa) on 12 screens in both themes with no
violation in either build; keyboard order logical, no trap, no focus taken; no horizontal overflow at
760×560 or at 640×400 at twice the scale; forced colours keep the shapes; small text at least 4.76:1;
nothing moves at rest, on "Read the same again" or on an out-of-date read; a change is one 520 ms fade
and a 240 ms change of edge; reduced motion gives 0.01 ms.

Not checked by the reviewer: WebKit; a real screen reader; operating-system text scaling; 400 % reflow;
Windows high contrast; K's motion; pointer tooltips; Settings, setup and the engine's error screens.
