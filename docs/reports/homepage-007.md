# Homepage 007: one repository whose context stays (issue #227, revision R3)

The homepage opened with a very large headline and a capture of Comforge Studio, so a first look said
"desktop application", and what Comforge is came far below. Revision R3 of issue #227 asked for the page to
tell its story with the visual language that Studio got in the same initiative: actors, the thing that
passes between them, and how it ended. This is what was built on that branch, measured against `main` at
`3a4e0461`.

**Result.** The first screen now says what it is (a CLI, an MCP server, an optional Studio), where the
engineering context lives, which clients it works with and how far each was verified, and who merges.
Beside it, six recorded steps can be stepped through or played once. The largest paint comes earlier on
both profiles and a cold load is 10 % and 18 % smaller, with no budget raised. Two blinded model readers
answered four of seven questions better from it than from the page before, and found that neither page said
who merges; it does now. An accuracy review found 22 things wrong in the first version, four of them high. All were corrected,
and nineteen kinds of false scene now fail the build. **No person was tested.**

The hero's scene and the six blocks were drawn anew in revisions R4 and R5: [homepage-008](homepage-008.md).

## What the page is now

| Order | Chapter | Shown by |
|---|---|---|
| 1 | The claim, the ways in, the clients, and the repository with a piece of work passing through it | six recorded steps |
| 2 | What it does: six blocks | five recorded steps, one schematic that says so |
| 3 | Connected agents: roles, where each record lives, what stays per client, the recorded relay | as before, the repository drawn once |
| 4 | Real runs to step through | the playground, unchanged |
| 5 | Governance and architecture rules | unchanged |
| 6 | Studio: optional, a preview; the policy review, the tour and the recorded terminal | released 0.1.12 only |
| 7 | What was measured, with the campaign that found no saving | unchanged |
| 8 | The way in | unchanged |

Every anchor the page had still lands on what it names; `#session` moved into the Studio chapter, as proof
after the story. The headline is the owner's: *Your agents change. Your engineering context stays.* The
README, the social card and the prepared About text take it too, by the owner's decision.

## A scene cannot say more than its record

The steps are not drawn by hand. The demos' transcripts are re-recorded by CI; the playground resolves
their steps at build time; and `lib/scenes.ts` names a step and what is drawn for it. `buildScenes` then
refuses the scene where the record does not carry what can be checked: that it was a command or a call over
MCP, that a stop is something the record calls a refusal, that a tick is something it calls a pass, that
every number on the drawing was printed, that the runner is the step's and has the one name the page may
give it, and that all steps are of one run and in order. An outcome the record leaves open is unknown,
stays at its source and never moves.

The first version of that check was too weak, and the review proved it with seven false scenes that it
accepted: "PASS" from a command that only printed a branch, "PR #999", "ChatGPT" for a test client.
Those and twelve more are now tests. What no build can check is a sentence: the sentences were compared
with the transcripts and the documents by a separate reviewer, and corrected.

| What the first version said | What is true, and what it says now |
|---|---|
| "Recorded MCP run" on the step that every visitor sees first | it was a command: "Recorded CLI run", with the run's name |
| six steps, as one piece of work | they are of three recorded runs, and the page says so |
| "nothing is sent twice" | the documents deny exactly-once; "does not resend on its own: you reconcile the record, or give it up" |
| the pull request as the thing that was unknown | it was the completion record |
| a change stopped by a check of the change | publishing was refused; the check found three things before it |
| "whichever client it runs in" | the run names no client: "planned over MCP, delivered from the CLI" |
| "No model is asked" of all checks | true of the policy checks, and said of these |
| "your context lives in your repository" | and in its GitHub issues |

## One drawing for the page and for Studio

`HandoffLine`, the verbs and their styles moved from Studio to the website, and both import them, as they
already share the agent's face. Studio's 748 unit tests and its browser suite passed on the shared drawing
without a change to what they expect. So a stop looks and moves the same in both, and the public page
imports nothing of Studio's: no store, no engine state, no desktop runtime. What is *proven* stays each
side's own to decide.

A step moves only when the reader chooses it or presses Play, once, for 520 ms. Nothing moves on load, off
screen, in a hidden page or with reduced motion. Playing stops at the last step, on any choice, and when
the scene leaves the screen, and does not catch up. No control sends a request. Without JavaScript the
first step, all six in words, the six blocks and every transcript that was readable before are readable.

## Measured

Nine cold loads of each build and profile, alternated, over gzip, in Chromium on one machine. Mobile is
390 px with 1.6 Mbit/s, 150 ms and a processor four times slower; desktop is 1440 px with 10 Mbit/s and
40 ms. These are laboratory proxies, not field data, and Lighthouse was not run.

| Profile | | `main` | R3 | |
|---|---|---|---|---|
| mobile | LCP | 1160 ms | 1060 ms | -9 % |
| mobile | Layout shift | 0 | 0.0001 |  |
| mobile | Script, transferred | 312.1 kB | 314.3 kB | +0.7 % |
| mobile | Styles, transferred | 36.5 kB | 36.5 kB | +0.0 % |
| mobile | Document, transferred | 29.3 kB | 34.0 kB | +15.8 % |
| mobile | Images, transferred | 72.7 kB | 0.0 kB | -100.0 % |
| mobile | Everything on a cold load | 588 kB | 529 kB | -10 % |
| desktop | LCP | 512 ms | 268 ms | -48 % |
| desktop | Layout shift | 0 | 0.002 |  |
| desktop | Script, transferred | 362.7 kB | 373.0 kB | +2.9 % |
| desktop | Styles, transferred | 38.1 kB | 38.1 kB | +0.0 % |
| desktop | Document, transferred | 29.3 kB | 34.0 kB | +15.8 % |
| desktop | Images, transferred | 158.4 kB | 0.0 kB | -100.0 % |
| desktop | Everything on a cold load | 734 kB | 599 kB | -18 % |

The targets were an LCP of 2.5 s, a layout shift of 0.1 and no more than 5 % more script or styles: met. The
document grew by 16 %, inside its budget of 35,000 B, which was not raised: the first build was 896 B over
it. What paid for the scene was a second drawing of the repository, a hidden terminal that wrapped each
line in its own element, and link prefetching that fetched 46 kB of documentation code on a phone. A press
on a step was painted in 38 ms on the slow profile and 8 ms on the other.

## Read by two blinded readers

Two sessions of a model, told they had never heard of the product, saw three pictures of each page, in
opposite orders. They judged the version before the corrections above.

| Question | `main`: sure, of 5 | R3: sure, of 5 |
|---|---|---|
| What is it, and for whom | 4 · 4 | 4 · 4 |
| An application, a model, or something else | 4 · 4 | 5 · 5 |
| Where does the knowledge live, and whose is it | 4 · 4 | 5 · 5 |
| Which tools, and how certain is that | 2 · 2 | 3 · 4 |
| What stops an agent | 3 · 3 | 5 · 5 |
| Who merges | 3 · 2, guessed | 2 · 1, not stated |
| What would you press first | 5 · 4 | 4 · 3 |

One called the new page faster. The other said the old headline gives a general idea sooner, and the wrong
one: a desktop application. Both asked who merges, found a line of raw data in the scene, and the clients'
verification words unexplained. The first screen now says "Comforge delivers only what your checks passed.
You review and merge", quotes the record in words, and heads the clients with "Works with, and how far each
was verified". They were not asked again. They are models: this says what a page states, not how people
would do.

## Limitations

- **No person was tested**, and the readers saw the version before its corrections.
- **Studio's pictures are of 0.1.12.** The captures and the tour of 0.1.13 follow its release, in the
  records pull request, as for every release.
- **"Agents change" can be read as "agents make changes"**, as one reader did. The headline is the owner's.
- **The clients' words are the documentation's own** ("registration", "live sessions"); what each means is
  on its integration page.
- **Laboratory numbers, one machine, one browser engine.** The page's tests also ran in Chromium and WebKit
  on Linux.
- **The recorded runs use a synthetic GitHub and a test client**, not hosted models, as the scenes say.

Raw samples: [`evidence/homepage-007/`](../../evidence/homepage-007/README.md). The captures at five widths in
both themes, before and after, and the recordings are attached to pull request #228.
