# Blind review of revision R2: truthfulness and security

A separate reviewing session, given the diff, the requirement and the dispatcher's source as ground truth,
and none of this report's conclusions. It called the real functions with synthetic records for most cases.

**The merge blocker holds.** With the state `running`, `launch-recorded`, a count and a runner's name, the
specification is drawn at the dispatcher. The launch write sets the state, the attempt and the checkpoint
together, so an earlier attempt's checkpoint does not survive into a new one; an older, shorter record is
ignored. No high finding, nine medium, eight low. Most came from two causes: the line did not know what the
next step really is, and reasons were matched by their first letters.

| # | Finding | Resolution, each with a test unless said |
|---|---|---|
| M1 | An answer already used by a launch was drawn as still to be handed on | Drawn only where the record says that no launch that ran has used it; from the summary alone, nothing |
| M2 | "Next: the dispatcher starts an agent" where kept work goes on at validation, without a launch | "Next: the work that is kept is validated. No agent is launched for it"; after an attempt, nothing without the record |
| M3 | "Validation refused the changes" for `blocked` with `verify-failed` or `verify-unavailable`, which are no verdict | "Stopped at validation, without a verdict on the work", and no line for a validation that could not run |
| M4 | "Your changes" for the work of an agent launched after your return | Yours until a launch after the return, by the record's times; from the summary alone, "The job's work" |
| M5 | The agent drawn as blocked when the dispatcher refused the next launch | The agent only by its own reasons; any other block is the dispatcher's |
| M6 | A job you worked on and returned was "stopped before any agent" | Not for a job that was taken over |
| M7 | "Started" from the checkpoints `verified` and later, which a job reaches without a launch | Only `process-recorded` proves by itself; later ones need the count of attempts that did not fail to start |
| M8 | A tick on a validation result where checks were left to the owner | A tick only for a verified head with no deferred check; the stage says "Verified", not "Passed" |
| M9 | A tick on a deep audit that ended with findings | No tick: investigated is not passed |
| L1 | A newer attempt in the record proven by the older attempt's checkpoint | The checkpoint counts only for the attempt that the summary counts |
| L2 | "The agent is working" after its process ended | "The agent's process ended. Its result is being read" |
| L3 | "No result is recorded" while a verified head was | Removed |
| L4 | A failed validation placed at the Agent stage when its event was not read | The reason's real code is matched. No test of its own |
| L5 | A failed investigation said that no agent ran | "Whether an agent ran is not recorded" |
| L6 | A wrench on you after copying a prompt; a cross on a reviewer | No pose for either; the cross only on checks that failed |
| L7 | A prompt for diagnosis only said to be ready to use | "To look at only: no work starts from it before you take the job over". No test of its own |
| L8 | An old refusal's reason beside a new stop | The check's reason only for a stop at a check. No test of its own |

**Security.** No new bridge call, timer, network request, listener, permission or automatic action; no raw
HTML; record text goes through Vue's interpolation.

**Not checked by the reviewer**: the running window, the tests, motion, the gallery and the documents; M8,
M9 and L5 to L8 were read, not run.
