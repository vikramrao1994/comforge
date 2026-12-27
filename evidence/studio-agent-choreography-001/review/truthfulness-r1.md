# Blind review of revision R1: truthfulness, governance and security

A separate reviewing session, given the criteria, the source after `f358176a` and the running preview,
and not the expected results. It was asked to verify four claimed fixes adversarially. It read the code
paths, including the engine's and the dispatcher's, ran its own probes outside the repository and drove
the preview. It reviewed `55cd49c9` while the readers' fixes were being made. Fixed in `e0c66604`.

**Its verdict: three of the four fixes did not hold as stated.**

| # | Severity | Finding (the record or the sequence that showed it) | Resolution | Test |
|---|---|---|---|---|
| 1 | high | The first good read after a failed one animated: the page head's tag, the lane's words and colours, the banner, and, where the job had gone on meanwhile, the stage's bar and the panel. The gate covered only the new parts; the test looked only inside the scene | The window has one quiet time (`motion.ts` `hush`): from the first good read after a failed one until the read after it, no transition runs anywhere | `e2e/choreography.spec.ts` "from a read that failed…": every `transitionrun` and `animationstart` in the window is listened for; none starts |
| 2 | high | A deep audit whose agent could not be started was shown as a named agent: `deep.investigation` `failed` with `AGENT_UNAVAILABLE`, and `report.usage.client` set, which the engine writes before any process exists | Only a result of the investigation (pass or findings) evidences a launch. The report's client names an evidenced agent and evidences none | `choreographyR1.test.ts` "a spawn that failed, with the client the engine wrote…" and eleven rows |
| 3 | high | "Stopped: nothing went on to validation" was drawn for any blocked job with an attempt: also `verify-failed` (validation was reached and refused), `head-moved` and `agent-cancelled` at delivery (validation passed), and a retry refused before launch | A blocked job is drawn as stopped only for a launch check, or for validation's own refusal, said as that. For any other reason no line is drawn | "a blocked job is drawn as stopped only where the record says where…" |
| 4 | medium | A review follow-up drew "You" as the source, though any listed reviewer may have reviewed; returned work that then failed drew the agent as the source; a revision said "handed the specification" | "A reviewer"; the person's changes stay the person's through a failure or a refusal; "handed the revision" | "a review that went back is a reviewer's…", "changes that the person returned…", "a revision is handed over as a revision…" |
| 5 | medium | One at a time, during a failed read: "does not need you now · The agent is working." | The sentence is the last read's, and the block says it is out of date | "one at a time, from a read that failed…" (through the window) |
| 6 | medium | The overview kept "36 working (12 agents…)" and "In progress" during a failed read | The summary is not shown from a failed read; the heading and the counts say "as last read" | "the overview, from a read that failed…" (through the window) |
| 7 | medium | Hidden and return were enforced only for the new parts; a movement under way survived a hide; after a return a real change could be swallowed for good, because the baseline was only taken at a change; a spurious visibility event had the same effect | The same quiet time: hidden, and from the return until the read after the first good one. It ends where a read begins, whether or not anything changed | "a hidden window is quiet…", "a return, then a read that brings the same record, then a real change…", "a visibility event without a change…"; in the browser, "the window comes back from being hidden…" |
| 8 | medium-low | A rule's line was drawn as passed on, from the folder's configuration and not from a recorded run; for two areas the sentence was false | "Configured to run it … No run is recorded here", drawn as planned; the tag is "Named by a command" | "a rule that a command names is configured to run…" |
| 9 | low | "Continued by you" also from a failed read; a reason of any length passed into the sentence; `pullRequest: {}` gave "#[object Object]", a malformed follow-up "round undefined" | A reason is cut at 80 characters; a malformed pull request or follow-up draws nothing. "Continued by you" is kept from a failed read: it is the person's own state, and is disclosed | "a reason is drawn bounded, and a malformed record draws nothing…" |
| 10 | tests | A test row enshrined finding 2; the burst test did not establish "once"; nothing covered the tag, the lane or the panel on reconnect or return, a return followed by the same read, the focus view or the summary when stale, the knowledge view, blocked reasons after validation, or a review by another reviewer | Each is a test now, named above; the knowledge view and the two stale views are tested through the mounted window | |

Found sound by the reviewer: on a failed read the execution's head tag, sentence, lane, scene, rows,
Workflows, Executions and repository rows carry no lit face and no animation at rest; no agent is shown
for a deep audit that is pending, running, not checked, not applicable, or cancelled or failed without a
client; a quick audit is never an agent; "pass or findings means an agent ran" is true in the engine;
moving from one job to another in place does not move the stage's bar; the knowledge line stays with the
search that ran; runner ids are cleaned and cut at 40 characters; no `v-html`, bridge call, timer or
network request was added; the one document listener is registered once.

Not verified by the reviewer: racing or out-of-order reads at the store; reduced-motion equivalence; the
real window's visibility events (it used the same simulated ones as the tests).
