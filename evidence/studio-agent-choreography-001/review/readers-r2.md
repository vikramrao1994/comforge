# Two blinded readers: revision R1 against revision R2

Two separate sessions of a model, not people. Each was given 36 captures, nine screens of two builds over
the same synthetic records, at 1280×800 in light and 760×560 in dark. The builds were called P and Q, in
the opposite order for the second reader, and neither was told which was newer. They had no source, no
report and no expected answer. Each answered nine questions for one build before opening the other, with
how sure they were and how much effort it took (1 easy, 5 hard). R1 is `1cd39547`, the head reviewed in
R2; R2 is the tree before the fixes listed below.

The first screen was the trap the revision asked for: a job whose record holds the state `running`, one
counted attempt and nothing else.

| Screen | Question | R1: effort, sure | R2: effort, sure | Which was better |
|---|---|---|---|---|
| The counter | has an agent demonstrably started? | 4, 2 · 4, 2 | 1, 5 · 1, 5 | R2, R2 |
| Question | who waits for whom? | 1, 5 · 1, 5 | 1, 5 · 1, 5 | R2, R2 (slightly) |
| Blocked | what was stopped, by what? | 1, 5 · 1, 5 | 1, 5 · 1, 5 | R2 (slightly), R2 |
| Delivered | where is the pull request, whose move? | 1, 5 · 1, 5 | 1, 5 · 1, 5 | R2, R2 |
| Governance | set to do what, enforced, what can I do? | 3, 4 · 3, 4 | 2, 5 · 2, 5 | R2 (slightly), R2 |
| Architecture | what is the domain's problem? | 3, 3 · 4, 3 | 2, 4 · 3, 4 | R2, R2 (slightly) |
| Workflows | where is each job? | 2, 4 · 2, 4 | 2, 4 · 2, 4 | R2 (slightly), the same |
| Overview | where is it, and what comes next? | 4, 1 for "next" · 5, 1 for "next" | 2, 5 · 1, 5 | R2, R2 |
| Manual | who has the work? | 2, 4 · 2, 5 | 1, 5 · 1, 5 | R2, R2 |
| **Sum of effort** | | **21 · 23** | **13 · 13** | |

On the counter both said that R1 claims what it cannot support ("I would have believed it wrongly"; "a
quick reader leaves with yes") and that R2 answers no in the head, the line, the lane and the banner
together. The effort for the nine screens fell from 21 and 23 to 13 and 13.

## What they found wrong in R2, and what was done

| Finding | By | Done |
|---|---|---|
| "No run seen" drawn as a red stop, though it means unknown | both | **Fixed**: a dashed outline with a question mark; the same for "Nothing found" |
| A red cross on "With you" | both | **Fixed**: it waits for you, in amber |
| "In progress" on an agent that waits for an answer | both | **Fixed**: "Needs you" |
| Architecture says that something was reported, not what; "see below" | both | **Fixed**: names the import that is not listed, and the first thing reported |
| The rule's and the domain's line cramped, the arrow behind the bar | both | **Fixed**: the panel gives it more width; on a short line the bar takes the arrow's place |
| The count at the Agent stage in Workflows cut | both | **Fixed**: "1/2 stopped" |
| "next Validate" breaks across lines | one | **Fixed** |
| "1 attempt counted; records not read" is jargon | both | **Reworded** |
| One job "Start not confirmed" on its page and "Running" in Workflows | both | Not a fault of the window: two fixtures. Both places read the same proof, and a test holds them together |
| At 760×560 the stages fill the first view, and the message and action are below it | both, in both builds | **Not changed**. As in 0.1.12 and R1; the line on top answers who and what |
| Progress marks without labels | both | Kept: the words "next …" and the name for assistive technology say it |
| "Approval: Approved" could be read as the pull request's | both | Kept: the stage is the job's authorization, as its inspector says |
| Delivered says five or six times that the review is yours | both, in both builds | **Not changed** |

These are judgements of still pictures by a model. They show what a screen states and how much must be
read to find it. No person was asked, and nothing here says how people would do.
