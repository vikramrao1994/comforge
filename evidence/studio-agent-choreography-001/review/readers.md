# Blinded readers, three builds (revision R1)

Three separate sessions. Each was given the same 19 wide, light captures of three builds under the
letters P, Q and R, a different assignment for each reader, and was told not to guess which was older.
Each answered ten questions build by build from the captures alone, and scored the effort of each answer:
1 seen at a glance, 2 read one line, 3 combined several places, 4 inferred, 5 could not tell. The builds
were 0.1.12 (`3a4e0461`), the delivered candidate (`f358176a`) and the revision at `55cd49c9`.

**These are model readers, not people.** They show what a screen states and how much has to be read to
find it. They are no evidence of how a person looks, how long a person takes, or whether a person likes
it. No person was tested.

| Reader | P | Q | R |
|---|---|---|---|
| A | candidate | revision | 0.1.12 |
| B | revision | 0.1.12 | candidate |
| C | 0.1.12 | candidate | revision |

## Effort, 1 to 5, by question

Two-part questions (5 and 7) are the mean of their parts.

| Question | 0.1.12 (A, B, C) | Candidate (A, B, C) | Revision (A, B, C) |
|---|---|---|---|
| 1 Who acts on the running job, what was it given, by whom | 4, 4, 4 | 2, 2, 2 | 1, 2, 1 |
| 2 Did an agent run, where did it stop, what to do | 2, 2, 2 | 2, 2, 2 | 1, 2, 1 |
| 3 Validated, merged, who acts next | 2, 3, 3 | 2, 2, 2 | 1, 3, 1 |
| 4 Who must act on the approval, was anything launched | 3, 3, 3 | 1, 1, 1 | 3, 3, 2 |
| 5 Fixed checks or an agent; is a launch established | 4.5, 4.5, 4 | 2, 3, 2 | 2, 2, 2.5 |
| 6 Is the rule enforced, what stands in between | 3, 3, 3 | 3, 3, 3 | 3, 3, 3 |
| 7 Who works on a held and on a continued job | 3, 4, 3.5 | 3, 3, 2.5 | 2, 3, 1 |
| 8 Is the job running now (out-of-date read) | 3, 3, 3 | 3, 3, 3 | 1, 1, 1 |
| 9 How many need you, are worked on, by what | 4, 4.5, 4.5 | 2, 2, 2 | 2, 2, 2 |
| 10 What is known of an unknown outcome | 2, 2, 2 | 2, 2, 2 | 2, 2, 2 |
| **Sum** | **30.5, 33, 32** | **22, 23, 21.5** | **18, 23, 16.5** |
| **Mean of the three readers** | **31.8** | **22.2** | **19.2** |

Against 0.1.12 the revision takes 40 % less effort by this score, the candidate 30 % less. Against the
candidate the revision takes 13 % less, and that mean hides a spread: one reader scored the two the same.

## Which build answered best, by reader

| Question | A | B | C |
|---|---|---|---|
| 1 | revision | revision and candidate | revision |
| 2 | revision | candidate, then revision | revision |
| 3 | revision | candidate | revision |
| 4 | **candidate** | **candidate** | **candidate** |
| 5 | revision | revision | revision |
| 6 | tie | tie | tie |
| 7 | revision | revision | revision |
| 8 | revision | revision | revision |
| 9 | candidate and revision | candidate and revision | candidate and revision |
| 10 | tie | tie | tie |

The revision was best or tied on 9 of 10 for readers A and C, and on 7 of 10 for reader B. It was worse
than the candidate on question 4 for all three: the handoff line replaced a scene that had said
"nothing has been launched" in words, and the line kept that sentence for assistive technology only.

## What they did not believe, and what was done

Fixed after the readers, in the commit after `55cd49c9`:

| Finding | Readers | Resolution |
|---|---|---|
| Approval no longer says that nothing was launched | A, B, C | It is on the line itself: "Approval request · nothing launched" |
| The running audit's progress still said "Agent investigation" beside "Agent · not reached"; the same sentence twice | A, B, C | The progress line says "the investigation is recorded as started"; who audits is "Checks on this computer · not AI", and the launch is said once |
| "Agent not recorded" beside "The agent is working." reads as a contradiction | A, B, C | "An agent, its runner not recorded" |
| The agent drawn twice: beside the scene and at the end of the line | A | Where the actor is an end of the handoff, the line draws it, larger, and it is not drawn again |
| A job the person continues is still tagged "Blocked" | A, B, C | "Continued by you" |
| A held job's line carried "Changes" that nothing shows exist | A | It carries the attempt: "Attempt 2", "stopped in attempt 2: nothing went on to validation" |
| A blocked job says the same thing three times | A, C | The line's sentence is "Stopped at a launch check"; the banner says why |
| Every repository row says "Claude Code working", also on a row that is validating | A, B, C | The row says who is at work as its tiles draw it: "Claude Code, validation, the dispatcher at work" |

Left, each of them 0.1.12's and outside this change, and listed in the report's limitations:

- **"Stops the check" beside "Run by: Not verified"** on a rule (all three readers, all three builds). The
  tag is what breaking the rule does; it reads as "enforced".
- **The stage lane's own words**: "Agent · Blocked" on a job where no agent started and on one the person
  continues; "Agent · Not reached" on a job whose delivery began; "Recorded" where a reader wants "passed".
- **"Listening · Attended" stays green** in the top bar during an out-of-date read, beside "Out of date".
- **Role names** (Builder, Guardian, Coordinator, Inspector) are explained only under "About this actor".
