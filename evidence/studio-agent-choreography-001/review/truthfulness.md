# Blind review: semantic truthfulness, governance and security

A separate reviewing session, given the criteria and the source at `17c28866` plus the working tree, and
not the expected results. It read the code paths and ran its own probe outside the repository. Its
findings, as it reported them, and what was done with each. Fixed in `962d6f7d`.

| # | Severity | Finding (the record that showed it) | Resolution | Test |
|---|---|---|---|---|
| 1 | high | `{state: "completed", pullRequest: 12, cleanup: "cleaned"}` was said to be "Delivered for your review · not merged" and "with you for review", while `jobStatus` said "Completed and cleaned up" on the same screen. Failing checks on the delivered head were not said either | A completed job's words are `jobStatus`'s own; the pull request waits "for your review" and is handed to the person only where `awaitingReview` holds | `actors.test.ts`: "a merged or cleaned-up job…", "a delivered job that waits…" |
| 2 | high | The lifecycle stage `checks` said "Verifier · checks on this computer", beside "Decided by: GitHub" | "Verifier · GitHub's checks, read back by the dispatcher · not AI" | "GitHub's checks are not attributed to this computer…" |
| 3 | medium | A deep audit's client was hard-coded as Claude Code and labelled "as recorded"; the run has no client field | Named only where the report's `usage.client` names it; otherwise "Agent · deep audit" with a neutral face | "an audit's agent is named only where its report names the client" |
| 3b | medium | The engine sets the investigation to `running` before it checks again that an agent is available; in that window an agent is shown | Kept, said as "The agent's investigation is recorded as started". The record says running; a later `not-checked` removes the agent. Disclosed in the report's limitations | "a deep audit shows an agent only once…" |
| 4 | medium | `{state: "verifying", attempts: 1, agent: null}` with a configured runner said "Codex configured · not started" | "not started" only where nothing was started; otherwise "the runner was not recorded" | "a configured runner is 'not started' only where nothing was started" |
| 5 | medium | Inferred sentences: a returned manual job's changes were the agent's; a retry was "Revising"; a follow-up was "the specification"; `verification-failed` blamed the agent; a handoff to an agent with zero attempts | Each said only from its own field: `manual.state`, `kind`, `followUpOf`, the reason, the attempt's outcome, the attempt count | "a retry is not a revision…", "no handoff to or from an agent…", the job table's five `failed` rows |
| 6 | medium | `{state: "blocked", attempts: 1}` was an agent in the lists and "no agent was launched" in the detail (`started: false`) | Without an attempt record, `launches.used` is read | "a list and the detail agree…" |
| 7 | medium | Knowledge said "No committed source matches" for words typed after the search, and when one repository's search failed | The scene is about the search that ran; "nothing found" only when every repository answered | "nothing found is said only when every repository that was asked answered"; that the scene keeps the words of the search that ran is in the view, untested |
| 8 | medium | `{state: "running", cancelRequested: true}` showed "Implementing the specification" beside "Cancellation requested" | The label is `jobStatus`'s, the activity its headline; no handoff is drawn | "a cancellation that was asked for is said…" |
| 9 | low-medium | An audit whose ref moved was "Out of date: from the last read that worked" | It is fresh, about an older commit, and says which | "an audit of a commit the ref has left…" |
| 10 | low-medium | `manual: {state: "active"}` without `head` threw, and the overview calls `jobActor` for every job | Guarded, and `jobActor` returns a neutral actor for a record it cannot read | "a record that cannot be read costs its own actor…" |
| 11 | low | Each audit check that ended made the checks "arrive" again; a reconnect was said to assistive technology | The checks are one thing (`key`); a failed read and the first good one after it are not said | "a running audit's checks are one thing…", "a failed read and the first good one…" |
| 12 | low | Labels computed and never drawn (a rule's "enforcement unknown"); `checkActor` only in the gallery, lit for pending checks | `ActorScene` draws the label where no tag beside it does (`tag`); `checkActor` removed; a rule has two labels, both drawn | "the state's own words are shown…" |
| 13 | low | "Commit" was the reviewed head in an agent's scene; "N of M checks recorded" counted `not-checked`; an incomplete audit had a green edge; the home's step showed the last deep audit's face beside "Run quick audit" | No commit in a job's scene; "checks ended"; a tile's edge takes its label's tone and an incomplete audit does not settle; a step that starts a quick audit shows the fixed checks | "an incomplete audit does not settle…", "a running audit's checks…" |

Found sound by the reviewer: no new command, timer, polling, network request or permission; no `v-html`,
every string interpolated as text; runner ids bounded to 40 characters and the query to 60; no log, secret
or home path; a configured runner never gets a face or lit eyes; a stale read never lights; a quick audit
is never an agent; first read, duplicate, another subject, hidden window and stale give no beat.

Not verified by the reviewer: the browser specs were not run; rendering was judged from the templates;
whether real dispatch records omit `manual.head` or `job.agent` after a launch was assumed, not observed.
