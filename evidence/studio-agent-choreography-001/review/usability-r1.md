# Blind review of revision R1: usability and motion

A separate reviewing session. It was given full-window captures of three builds (0.1.12, the delivered
candidate `f358176a`, and the revision at `55cd49c9`), close-up frames of one synthetic job stepping
through its records, the three running previews, and what the revision is meant to achieve. It was told
to judge whether it does, and measured in Chromium and WebKit. Fixed in `e0c66604`.

## Can it be read from the picture: who, what object, where it goes or what stops it

| Screen | 0.1.12 | Candidate | Revision |
|---|---|---|---|
| Execution, running | partly, no, no | yes, yes, partly | yes, yes, yes |
| Execution, blocked | no, no, partly | yes, partly, no | yes, yes, yes |
| Execution, delivered | partly, partly, no | yes, yes, partly | yes, yes, yes |
| Approval | no, no, no | partly, no, no | yes, yes, yes |
| Execution, question | partly, partly, no | partly, yes, no | yes, yes, yes |
| Execution, held | partly, no, no | yes, partly, no | yes, yes, partly |
| Audit, running | no, no, no | partly, no, no | partly, partly, partly |
| Governance | no, no, no | partly, no, no | partly, yes, yes but off screen |
| Knowledge (no search made in the capture) | no | no | no |

## Findings, and what was done

| # | Severity | Finding, as measured | Resolution |
|---|---|---|---|
| 1 | high | Approval at 1280×800: the button's bottom at 747, 792 and 797 px in the three builds; the sheet ends near 791, so it was clipped | The line is beside the title and costs no height: 767 px |
| 2 | high | Governance: the line starts under the action, wraps mid-word in a 441 px panel ("comforge.archite / cture.json", "Not / verifie / d") and repeats the row above it | The thing on the line is "Rule" and does not wrap; the sentence is for assistive technology only. It stays under the action, so the action keeps its place (791 px); on a first view at 1280×800 it is below the fold, which is disclosed |
| 3 | high | Every execution screen 29 px taller than the candidate and 105 px taller than 0.1.12; the audit's cancel 81 px lower | The source disclosure sits on the who line; the line draws the actor, so it is not drawn beside it; a deep audit has one drawing. Execution heading at 348 px (candidate 342, 0.1.12 266); the audit's cancel ends at 366 px (candidate 345, 0.1.12 309). Six pixels over the candidate on an execution, 82 over 0.1.12: disclosed |
| 4 | high | A failed read removed the line and moved the page 29 px, and back on reconnect | The last handoff stays where it was, marked "As last read", with a dotted line. Tested: the heading does not move |
| 5 | medium | The large avatar repeated an end of the line, or was the boundary and not an end | Where the actor is an end, the line draws it and it is not drawn again. A failed validation is the source of what did not go on, so it is an end too |
| 6 | medium | Audit, running: "launch is not confirmed" three times, and a line that reads as planned under a bold "recorded as started" | One drawing, one statement |
| 7 | medium | Direction by convention only: no arrowhead; the line ran through the boundary to a receiver at 60 % opacity; a return's mark sat at the receiver | An arrowhead at the receiver; the line is solid up to the boundary and dashed after it; a receiver that was not reached has a dashed edge at full contrast; a return's mark is on the thing that travels |
| 8 | medium | A retry (failed, then running in attempt 2) is drawn forward, not as a return | Kept: the record of a retry says a new attempt, not that anything went back. A return is drawn where a follow-up records its trigger |
| 9 | medium | One gesture for everything, at rest in 260 ms of its 520: no frame showed the thing at its source | The standard curve, so the trip is seen on its way; the boundary comes in when the thing has reached it. Receiving, verification, delivery and a question still differ by their ends and their object, not by a gesture of their own: disclosed |
| 10 | medium | 18 to 23 transitions at once on a real change (15 to 19 in the candidate); the thing passed and the stage's bar are two travellers | Kept: the specification asks for both. The ends of a line are still, which removes the face's change beside them |
| 11 | medium | On reconnect the thing appeared in place and the stage's bar slid | The quiet time covers both |
| 12 | medium | On a question the line's source was a faceless tile while the card below showed a face | The card had a neutral robot face for an agent whose runner is not recorded (0.1.12's). It draws the same dashed tile as the line now |
| 13 | medium | "GitHub's checks" was drawn with the dispatcher's tile | A dashed tile with the verifier's glyph: neither this computer's nor the dispatcher's |
| 14 | low-medium | A receiver not reached: 2.7:1 in the light theme | No opacity: a dashed edge at the text colour |
| 15 | low-medium | A screen reader heard the fragments and then the sentence | The drawing is hidden from assistive technology; the sentence is said once |
| 16 to 19 | low | The reason line grows a failed scene by 23 px (also in the candidate); two labels wrap; the thing started at 40 % opacity; the role at a face's side is a dot at 1× | The thing's words are whole from the first frame and do not wrap. The others are disclosed |

Also listed: the same fact in several places on one screen ("Pull request #57" seven times, most of them
0.1.12's); no line on an unknown outcome (by rule: an unknown is still), in list rows and on Workflows
(lists use avatars and words).

Improved against the candidate, as measured by the reviewer: source, thing and receiver are legible from
position and labels; stops are visible; the thing really travels; nothing moves at rest, on the same
record, on a failed read, while hidden or on return (zero animations over 10 s); reduced motion places the
thing at once; axe finds nothing on 15 screens in both themes and in the gallery; no keyboard trap and no
new focus stop; no overflow at 640×400; WebKit animates the same.

Not checked by the reviewer: a real screen reader; the packaged window; Firefox; operating-system zoom;
Settings, setup and the engine's error screens beyond the captures.
