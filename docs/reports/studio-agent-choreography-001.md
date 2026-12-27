# Studio agent choreography 001: who acts, as what, on every screen (issue #227)

Comforge Studio 0.1.12 showed an agent's face for a job in every state, including jobs that no agent had
touched, and showed nothing at all for the fixed checks, the dispatcher and the person. A reader had to
work out from the words whether an AI was involved. This change says who is acting on each screen, as
what, and in which recorded state, and draws only a recorded coding agent with a face.

**Revision R1** then made the handoff something that is seen, a line with the thing passed on it, and
corrected four things an actor could still claim: [below](#revision-r1-a-handoff-that-is-drawn-and-four-things-an-actor-may-not-claim).
**Revision R2** draws a handoff only as far as it is proven, after the review found an agent shown with
a specification that no record says it got, and gives each recorded step a gesture of its own:
[below](#revision-r2-drawn-as-far-as-it-is-proven-and-a-gesture-for-each-step). The sections before R1
describe the first delivery at `ddff145f`. Where a later revision changed what an earlier section says,
the later one holds, and the statements it overturns are marked.

**Revision R3** brought the same drawing to the homepage: [homepage-007](homepage-007.md). Studio and the
website now draw a handoff with one component.

**Result.** Thirty-five screens, tabs and overlays were audited; twenty-four now say who acts, from the
record. Two questions that took a press are answered on the first screen, two facts that 0.1.12 never
stated are stated, and no question takes more presses. Three blind reviews found 31 things, four of
them high: a merged job was said to wait for a review, GitHub's checks were called this computer's, a
scene pushed the approval button out of the window, and a tile's edge could hardly be seen. Each was
fixed with a test or is disclosed below. The interface budgets hold. **What it costs**: a change of
record takes 541 ms to come to rest instead of 246, by design; the first script is 3.45 % larger;
navigation is 1 to 3 ms slower at the median. **What is not shown**: no person was tested; Linux was
not measured; and whether start-up or idle processor time moved by 5 % cannot be told on a host this
busy. Idle processor time was above the 1 % goal for both builds.

Specification: issue #227 (digest `d23a1f98…`) and its six input artifacts (an offline prototype, a
motion contract and four storyboards), pulled and verified by SHA-256. They were design inputs, not
evidence: nothing here is taken from them as a fact about Studio. Raw samples, the coverage matrix, the
reviews and the environment:
[`evidence/studio-agent-choreography-001/`](../../evidence/studio-agent-choreography-001/README.md).

## The audit

| | |
|---|---|
| Baseline | `main` at `3a4e0461` (#226 merged over #225): Studio 0.1.12, as released |
| Candidate | `ddff145f`: Studio 0.1.13. Later commits change documents and evidence only |
| Bundled engine | `@comforge/cli` 0.29.0, `@comforge/dispatch` 0.9.0, unchanged |
| Preceding work | #223 (a repository first; one next step; motion R2), #214, #211 |

Every screen, tab, sheet and state was listed with the record it reads and the component that draws it
before any code was written; the list is
[`coverage.csv`](../../evidence/studio-agent-choreography-001/coverage.csv). What it showed:

- **Identity was drawn in four ways.** `AgentIdentity`, a bare `AgentAvatar` with `presence()`, and three
  places that worked out a face's state by themselves (the overview's repository rows, the audit's
  progress, the lane). They agreed in the common cases and nothing kept them in agreement.
- **A face stood for things that are not agents.** A job waiting for approval, a queued job and a job
  that a launch check stopped each showed the robot's neutral face. A repository with nothing running
  showed one too.
- **One identity was hard-coded.** A running deep audit showed Claude Code's face from a literal in
  `AuditProgress.vue`, whatever the record said. A quick audit showed nothing, so it could not be told
  from a deep one except by its title.
- **The rules were already strict, and were kept.** No keyframes, no loop, no timer for motion, three
  durations, a state changes only when its words change, a stop is there whole, nothing plays on a first
  read (`ui/test/design.test.ts`, `e2e/revision2.spec.ts`). The existing `state`, `arrive`, `list`, `panel`
  and `step` transitions cover every movement this change makes: no transition name, token or keyframe
  was added, and the design test is unchanged.

## What was built

```text
  the engine's records                    pure projections                 drawing
  ────────────────────                    ────────────────                 ───────
  JobSummary, attempts ─┐
  jobStatus (words)    ─┼─▶ jobActor ─────┐
  audit Run, Report    ───▶ auditActor ───┤
  Finding              ───▶ findingActor ─┤                      ┌─▶ ActorAvatar ── AgentAvatar (the website's
  policy file, standing,                  ├─▶ ActorPresentation ─┤       │           face: recorded agents only)
    enforcement        ───▶ ruleActor ────┤    kind · role ·     │       └─ a tile, for every other kind
  search answer        ───▶ knowledgeActor┤    state · label ·   ├─▶ ActorScene ── ContextObject
  verified head        ───▶ validationActor    activity · object │       │      └── ActorHandoff
  a flow's step        ───▶ guideActor ───┘    source · freshness│       └─ beats() ── motionFor
                                                                 └─▶ ActorSummary (counts by phase)
  handoffOf(actor, job) ── the four handoffs the lifecycle records
  motionFor(before, now) ─ which change of record moves, and for how long
```

| Part | File | Owns |
|---|---|---|
| The projection | `ui/actors.ts` | kinds, roles, states, the derivations above, `handoffOf`, `motionFor`, the motion catalogue. Pure: no bridge, no store, no timer |
| The beat | `ui/motion.ts` `beats` | compares the last look with this one and gives the one movement and the one sentence a change gets. It keeps the last look only |
| The avatar | `ui/components/ActorAvatar.vue` | a face for a recorded agent, a tile for everything else; sizes 18, 24, 32, 44, 64 |
| The scene | `ui/components/ActorScene.vue`, `ContextObject.vue`, `ActorHandoff.vue` | one actor in context, with where it is read from on request. No action of its own |
| The summary | `ui/components/ActorSummary.vue` | all jobs by the queue's phase, with who is in each |
| The contract | `ui/contract.ts`, `contract/presentation-v1.json` | `actors` added: kinds, roles, states, motion. Nothing renamed or removed |
| The gallery | `ui/gallery/Gallery.vue` | every actor over synthetic records, and one job stepped record by record. Preview only, never packaged |

No animation library, canvas, image asset, bridge command, timer, polling or permission was added. The
six roles are ways of drawing a responsibility. No role is a worker, and none starts, owns or runs
anything.

**Kinds, and why only one has a face.**

| Kind | Drawn as | Says |
|---|---|---|
| A coding agent, recorded | the robot's face in its runner's accent; its role at the shoulder from 32 px | the runner's name and attempt, as recorded |
| Checks on this computer | a square tile with the role's glyph | "not AI" |
| The dispatcher | a tile with a double edge | "not AI" |
| Studio's own guidance | a round, dashed tile | "Studio · not AI" |
| The person | a round tile | "You" |
| Not recorded | a dashed tile with a question mark | "Not recorded" |

The website's rule is that a face is a runner, never a person or Comforge itself
([website frontend](../contributing/website-frontend.md)). Giving the fixed checks or the dispatcher a
face would have made a deterministic program look like a model. So the shape tells the kind, the glyph
the role, and the words say both. Colour carries neither: a tile's edge takes the tone of the state's
own label, which is always beside it in words.

**What each statement rests on.**

| Statement on screen | Rests on | Never on |
|---|---|---|
| A coding agent acts | a recorded process (R2). *At first delivery: a counted launch or attempt, which is written before the process is spawned* | the configured runner, the state's name, a counter |
| The runner's name | `attempt.agent`, else `job.agent` | the repository's configured agent, which is shown as "configured" |
| "not started" | no attempt and no launch counted | a job state |
| The state's words | `jobStatus(job).label` and, for a finished or cancelling job, its headline | a second vocabulary |
| A handoff | the job's state, a recorded process for the agent's side (R2), `manual.state` for the person's changes, `awaitingReview` for the pull request | time, order of events, visibility |
| The attempt failed | the attempt's own outcome, exit code or timeout | the job's state |
| Validation failed | the job's reason | the job's state |
| Validated | a recorded verified head, and at that commit | a completed job, passing CI |
| A quick audit is fixed checks | the run's mode | what is installed |
| An agent audited | the investigation check recorded as running or ended with a result | the mode alone |
| The audit agent's name | the report's `usage.client` | the product's default |
| A rule is seen to run | a validation command that names the engine for that area | the rule being written down |
| The file is the base branch's | the policy file's own standing | the file existing |
| Nothing found | every repository that was asked answered, with no hit | an error, or words typed after the search |
| Out of date | the window's last read failed | an audit of an older commit, which says which commit |

**Motion.**

One change of record gets one movement. The catalogue is `MOTION_CATALOGUE` in `ui/actors.ts`, printed in
the gallery and in the contract.

| Change of record | Trigger and key | Shown | Duration |
|---|---|---|---|
| first sight, reload, remount, reconnect; the same record read again | a first read, a refresh, a duplicate; the actor's identity, state and object | the state as it is | none |
| into planned, queued, idle, cancelled, out of date, unknown | the queue's or the run's state; a failed read | a resting face, qualified words | none |
| queued to preparing, to active, to verifying, to delivering; a question; a completion; a later attempt | the job's state, a pending request, a new attempt record; job and attempt | the thing held arrives once: the context, the specification, the checks, the pull request, the question, the report | 520 ms |
| into blocked or failed | job or run state; job and attempt | the face or the tile's edge changes once; nothing comes in | 240 ms |
| window hidden, screen left | visibility, unmount | the latest state when it is seen again | none |

With reduced motion every row is there at once, with the same words. The thirteen rows one by one are
`MOTION_CATALOGUE`, in the gallery and in `contract/presentation-v1.json`.

- **Interruption.** A newer record replaces the element (it is keyed by the thing held) or changes the
  attribute the transition reads, so a superseded movement ends where the new state begins. Nothing
  queues. A burst is judged step by step and always ends on the last state.
- **Another subject.** Another job, audit or rule shown in the same place is the person's move, not a
  change of record: nothing plays and nothing is announced.
- **Visibility and teardown.** `beats` is a synchronous watch that holds one object. It sets no timer,
  asks for no frame and adds no listener, so there is nothing to cancel when a screen goes
  (`actorComponents.test.ts`: "it holds no timer, frame or listener").
- **Announcement.** A change of the same subject's record, with both reads good, is put in a polite
  status region once. A failed read and the first good one after it are the status strip's to say.
- **What does not move.** A press (copy, plan, audit) is answered by the control as before. No scene
  moves for an action of the person's, since that is not an observed change. Loading shows no
  percentage; an audit's count of ended checks changes in place.

**Screens.**

Thirty-five surfaces are in the matrix. Twenty-four show who acts; eleven show none, each with its
reason. The ones that changed:

| Screen | Before | Now |
|---|---|---|
| Overview | a neutral robot face on every row | who acts on each job; across repositories, all jobs by phase with who is at work |
| Workflows | a face and "configured" on jobs nothing had launched | who acts on each job; each stage says who acts there |
| Execution | the agent's name and a face in every state | who acts, the thing it is about, the recorded handoff, the source on request |
| Execution, checks | "verified at…" as a fact line | validated only at a recorded verified head |
| Approval | a title | the decision is yours; nothing has been launched |
| Repository home, Setup | no actor | what would run the next step: fixed checks, or Studio's guidance |
| Governance | facts | what reads the rule, in the rule's head |
| Repository Health | Claude Code's face from a literal; nothing for a quick audit | fixed checks or an agent, from the run; each finding says what found it |
| Knowledge | results | an index on this computer, at work only while a search runs |

Architecture already lit the recorded imports of a chosen domain and nothing else (#223); that was
audited and left as it is. Settings, the command palette, the top bar, the activity panel, a failed
screen, an update, the specification composer and the artifact viewer show no actor: none would say
anything their words do not.

## What was measured

Two builds of each revision: the packaged application with a probe that no release has, and the window
over a synthetic bridge in Chromium. They are never mixed in one row. One machine (Apple M2 Pro, 16 GiB,
macOS 26.5.1, mains power, display on). The table with sample sizes is
[`aggregate.csv`](../../evidence/studio-agent-choreography-001/aggregate.csv).

**Reading a screen.**

Eight questions from the specification, each as the presses that lead to its answer and the facts an
answer needs, as patterns over what the screen says. The same presses and patterns ran on both builds,
five times each, with the same result every time (`e2e/choreography-measure.spec.ts`).

| Question | 0.1.12 | This change |
|---|---|---|
| Who acts on the running job, in which attempt, doing what | 1 press | 1 press (0 by the row's accessible name) |
| Why the blocked job stopped, whether an agent ran, what to do | 0 | 0 |
| Whether the delivered job is validated and merged, and what validates | never states what validates | 2 presses |
| Who has to act on a job that waits, and whether anything was launched | 0 | 0 |
| Whether an audit was fixed checks or an agent | 1 press | **0** |
| Whether a rule is seen to run, where its file stands, and what reads it | never states what reads it | **0** |
| Whether a held job can be continued by hand, and what the prompt may do | 1 press | 1 press |
| What runs a first audit of a local folder with the dispatcher off | 1 press | 1 press |

On the six questions both builds can answer, 4 presses became 3. That is 25 % fewer, and it comes from
one question. Two facts that 0.1.12 never states are now stated. No question takes more presses. The
target of 25 % fewer avoidable actions is met by that one press, and should be read as that.

A separate reviewing session read 135 captures of each build without being told which was older, and
answered twelve questions from them: it answered seven more surely from this change, four the same, and
one from neither ([usability review](../../evidence/studio-agent-choreography-001/review/usability.md)).
It is one model reader. **No person was tested**, so there is no time-to-correct-answer and no error
rate from people, and the 20 % target on interpretation time is not shown.

**A change of record.**

A job goes on from running to validation while its screen is open, twelve times a side, in Chromium.

| | 0.1.12 | This change |
|---|---|---|
| Until the new state can be read | 2684 ms | 2684 ms |
| From readable to at rest | 246 ms (p95 255) | **541 ms** (p95 552) |
| Longest single movement | 240 ms | 520 ms |
| Frames longer than 33 ms | at most 1 of about 177 | 0 of about 194 |

The first row is the synthetic bridge's refresh and not the application's. The second row is a cost,
taken on purpose: the thing the verifier holds comes in once over 520 ms, where before only a tag
changed over 240 ms. The words are whole in the frame the record arrives in, and nothing is waited for.

**The packaged application.**

Measured on the final build (`ddff145f`), alternating with 0.1.12. The same runs on the build the
performance review read (`4ac3bbeb`) are in `raw/first-build/`.

| | 0.1.12 | This change | Budget | |
|---|---|---|---|---|
| Press to paint, p50 (80 presses a side) | 41 ms | 45 ms | 100 | PASS |
| Cached navigation, p50 and p95 (180 a side) | 21 and 29 ms | 22 and 31 ms | p95 50 | PASS |
| Record change to document, p50 and p95 (90 a side) | 74 and 138 ms | 77 and 120 ms | 100 and 250 | PASS |
| Record change to paint, display on, p50 (30 a side) | 103.5 ms | 100 ms | 100 | **marginal for both** |
| Frames while navigating, p95 (2 launches a side) | 24 and 25 ms | 28 and 22 ms | 33.3 | PASS |
| Frames at rest and while scrolling, p95 | 18 and 19 ms | 18 to 19 ms | 33.3 | PASS |
| Start to heading, p50 (30 launches a side) | 488 ms | 502 ms | no 5 % regression | **not shown** |
| Start to first data, p50 | 620.5 ms | 618.5 ms | no 5 % regression | **not shown** |
| Idle reads a minute (6 minutes a side) | 8 | 8 | no 5 % regression | PASS |
| Idle processor time, median | 1.12 % of a core | 1.21 % | no 5 % regression; goal 1 % | **not shown; the goal is missed by both** |
| Memory after 200 changes of screen | 371 and 364 MiB | 381 and 374 MiB | no unbounded growth | PASS, no trend |
| First script | 390,402 bytes | 403,856 (+3.45 %) | 5 % | PASS |
| First script and stylesheet | 698,626 bytes | 717,528 (+2.71 %) | 5 % | PASS |

What this table can and cannot carry:

- **The host was busy.** Two system processes each held a core through every packaged run (load
  average 2.5 to 18). The builds alternate, so both saw it, but a 5 % difference in start-up or idle
  processor time cannot be resolved here. The performance review pooled five alternated samples, 62
  launches a side: first data +4.7 %, with a 95 % interval from −15 % to +18 %. Single samples flip
  sign: +16 % in six launches, −9 % in twenty, 0 % in thirty. The honest reading is **no difference
  detectable at about ±15 %**, not "no regression".
- **The 1 % idle goal is missed by both builds** as measured, with the probe attached. #223 reached it
  at quiet idle; this machine was not quiet.
- **Navigation is 1 to 3 ms slower at the median** and inside its budget. A row now derives its actor
  as well as its status: 368 ns a job against 53 ns, by the review's benchmark.
- **A change of record to paint sits on its 100 ms budget in both builds.** That is 0.1.12's, and this
  change does not move it.
- **The first script was 6.0 % larger** at the build the review read, over the budget if the script is
  counted alone. The projections of screens that are read when opened were moved to a module of their
  own, and it is 3.45 % now.

The scene adds no read: idle calls are the same eight a minute, by name, in both builds. Large lists
are not slower by the review's own profiles: adding 50 rows to 120 takes 27.4 to 28.5 ms in Chromium
and 45 to 55 ms in WebKit, and the DOM is smaller (4,616 to 3,992 nodes at 120 rows).

## Acceptance

| | Criterion | Result | |
|---|---|---|---|
| A1 | Every screen, tab and overlay audited, with its source and its actor or the reason for none | 35 surfaces: 24 show who acts, 11 show none | PASS |
| A2 | Kinds told apart: fixed checks, Studio's guidance, the dispatcher, an agent, the person | by shape, glyph and words; only a recorded agent has a face | PASS |
| A3 | Before a launch nothing is shown as running; a quick audit is never an agent | tables and both engines | PASS |
| A4 | The actual client, model, attempt and commit, where known, and never where not | client as recorded or as configured; model as approved; no commit in a job's scene | PASS |
| A5 | No thought, reasoning, tool call, progress or time left that no record holds | activity labels are observed states; an audit shows a count of ended checks | PASS |
| A6 | Nothing moves on a refresh, a duplicate, a reconnect, a stale read, a hidden window or after unmount | unit tables, component tests, both engines | PASS |
| A7 | One finite movement per change, at most 520 ms; a stop is whole at once | measured: 520 ms, once | PASS |
| A8 | Reduced motion gives the same facts at once | both engines | PASS |
| A9 | A scene starts, approves, retries or writes nothing; no new command, timer, network or permission | read by the first review; no bridge call in the diff | PASS |
| A10 | Compact and one-at-a-time modes, routing, selection, scroll and focus kept | existing suites unchanged and passing | PASS |
| A11 | 760×560 and 1280×800, light and dark | no overflow; axe clean on the changed screens in both themes | PASS |
| A12 | 25 % fewer avoidable actions, or 20 % faster correct interpretation | 4 presses to 3 on comparable questions, from one question; no interpretation time | PASS on actions, narrowly; **UNAVAILABLE** on interpretation time |
| A13 | A small usability test with people | not done | **UNAVAILABLE** |
| A14 | No extra click on a focused path, no confirmation hidden | the one action stays inside 1280×800 on the four screens a scene was added to | PASS, after the second review |
| A15 | Interface budgets (feedback, navigation, change to paint, frames) | table above | PASS; change to paint p50 marginal in both builds |
| A16 | No 5 % regression of start, assets, idle reads, idle processor | assets +2.71 % (script +3.45 %); idle reads equal | PASS for assets and reads; **NOT SHOWN** for start-up and idle processor time: the host was too noisy to resolve 5 % |
| A17 | 1 % of a core at quiet idle | medians 1.12 % and 1.21 % on a busy host | **FAIL** for both builds as measured |
| A18 | 200 changes of screen without unbounded memory | flat from 120 on | PASS |
| A19 | More than 100 jobs, large histories, a large audit, rapid switching | 100 jobs and 10,000 events in the packaged runs; the `large` preview in the suites | PASS for what was run; a large audit and a large artifact were not stressed again |
| A20 | Packaged macOS and Linux | macOS measured; Linux built and tested in CI only | **UNAVAILABLE** for a Linux measurement |
| A21 | Three blind reviews, findings resolved or disclosed | below | PASS |
| A22 | Website captures and tour of the released version | after publication, in the records pull request | follow-up, by the release workflow |

## Independent reviews

Three separate sessions, each given the criteria and the materials, and not the expected results. None
had this report or the evidence directory. Their findings and what was done are in
[`review/`](../../evidence/studio-agent-choreography-001/review/).

| Review | Looked at | Found | Done |
|---|---|---|---|
| Truthfulness, governance, security | the source and its own probe of the projections | 13: 2 high, 7 medium, 4 low | all fixed with tests, except one disclosed (the engine marks an investigation running before it re-checks that an agent is available) |
| Usability and accessibility | 135 captures of each build without knowing which was older, both previews, axe, the keyboard | a reading test of 12 questions; 11 findings: 2 high, 6 medium, 3 low | 9 fixed with tests; 2 kept with their reasons |
| Native performance | both packaged builds, the raw samples, its own launches, browser profiles and a benchmark | every budget judged again; 7 findings: 2 medium, 5 low | the first script split and the derivations made computed; start-up and idle reported as not shown; 3 disclosed |

The two highest of the first review: a job whose pull request was merged still read "Delivered for your
review · not merged", because the projection had its own words for a finished job; and the lifecycle's
CI stage said "checks on this computer" for GitHub's checks. A job's words are now the queue's own, and
the stage says whose checks they are. The two highest of the second: on Approval and Governance a scene
pushed the screen's one action below a 1280×800 window, and a resting tile's edge had a contrast of
1.4:1. A compact scene and a text-coloured edge fixed both, and each has a test in both engines.

The third review's two medium findings were about this report as much as the code: the first script
alone was 6.0 % larger, which the summed figure had hidden, and "no regression" of start-up and idle
had been claimed from six and two launches on a busy host. The script was split; the claims are now
"not shown".

The reviews also found what the author's own tests had not: the tests passed at every one of those
commits. Each finding is now a named test, grouped in `actors.test.ts` under "what an independent
review found".

**Tests.**

| Suite | What it holds | Result |
|---|---|---|
| `ui/test/actors.test.ts` | the projections as tables: every job state, audits, rules, search, validation, findings, motion, handoffs, and the review's findings | 85 pass |
| `ui/test/actorComponents.test.ts` | the avatar, the scene, the summary, and what a change of record plays and says | 25 pass |
| `ui/test/design.test.ts` | the window's design rules, unchanged: no keyframes, six transition names, tokens only | pass |
| `ui/test/contract.test.ts` | the presentation contract equals its committed fixture | pass |
| the window's unit suite | 35 files | 634 pass, 2 skipped (on demand) |
| `e2e/choreography.spec.ts` | WebKit and Chromium: nothing moves at rest on 12 screens; one movement per change; duplicates, stale reads and reduced motion; axe in both themes at 760×560; the keyboard; the fold; contrast | 48 pass (24 in each engine) |
| the window's browser suite | WebKit and Chromium | 450 pass, 276 skipped (on demand) |
| `cargo test --locked` | the native side, unchanged | 143 pass, 5 ignored |
| `scripts/smoke.ts --launch` on the packaged 0.1.13 | the engine verifies itself, the signature seals the bundle, a tampered copy is refused, a launch opens no port and leaves no process | pass ([`smoke.json`](../../evidence/studio-agent-choreography-001/smoke.json)) |
| `tests/release`, `tests/ci`, `tests/repository/desktopPolicy.test.ts` | versions agree; the window imports only what it may | 202 pass |

Three on-demand specs were added and are not run in CI: `choreography-measure` (the questions and the
change of record), `choreography-record` (the eight flows as video) and `choreography-capture` (every
screen, both themes, two sizes).

**Release.**

Studio 0.1.13: `apps/desktop/release.json`, `CHANGELOG.md`, and the version in `package.json`,
`tauri.conf.json`, `Cargo.toml` and `Cargo.lock`. No bundled package changed, so no engine pin moved and
no npm release intent is needed. Merging to `main` starts the desktop release; publishing, signing and
the release record are the owner's, and the record, the website's captures and its tour follow in the
records pull request, as for 0.1.12. Nothing in this pull request merges, approves or publishes.

## Revision R1: a handoff that is drawn, and four things an actor may not claim

The owner reviewed the delivery at `f358176a` and asked for more than it gave: the identity and its
provenance were sound, but what a person saw was small icons, labels and a sentence. R1 asks for the
agent to be a visual explanation, for the same choreography on every surface, and for four truthfulness
points that the first report had itself disclosed. This section is what was done, at `1cd39547`.

| | |
|---|---|
| 0.1.12 | `3a4e0461` |
| Delivered candidate | `f358176a`, reviewed in R1 |
| Revision | `1cd39547`: Studio 0.1.13. The packaged build that was measured is `e0c66604`. The commit after it narrows the quiet rule to what a record drives, after the performance review, and changes one template line; the packaged measurements were not repeated on it, the sizes and every test were |

**What is drawn now.** A handoff is a line. Its source is on the left, its receiver on the right, and
the thing passed lies on the line between them: at the receiver when it was passed on, before a
boundary that is named when something stopped it, still at the source when it is only what the lifecycle
does next. An arrowhead says which way; a line that was stopped is solid up to its boundary and dashed
after it; a receiver that was not reached has a dashed edge and says "not reached"; what went back to a
new attempt carries a return mark. Both ends are drawn as what they are: a recorded runner's face, or
the tile of a kind without one. The scene's own actor is the end of the line where it is one, and is
not drawn a second time. One sentence says all of it, once, also to assistive technology.

```text
   Dispatcher ──────────────────[ Specification #41 ]──▶ Claude Code        passed on
   Dispatcher ───[ Specification ][⊘ Launch check ]- - -▶ the agent · not reached     stopped
   Dispatcher [ Specification ]- - - - - - - - - - - - -▶ the agent · not reached     planned
   GitHub's checks ─────────────[ ↺ Follow-up round 1 ]─▶ Claude Code       went back
```

When a record brings another handoff while the person watches, the thing travels its line once, in
520 ms, and the bar of the stage the job is at comes in from the stage before, or from the one after
when a failure sent the job back. One transition name was added, `handoff`, on the shared tokens,
transform and opacity only; the design test names it, and there is still no keyframe, loop or timer.

**The transitions, and what each rests on.**

| Recorded | Source | Thing | Receiver | Drawn as | Moves |
|---|---|---|---|---|---|
| awaiting authorization | dispatcher | approval request, "nothing launched" | you | passed on | once, when the request is recorded |
| ready, claimed, preparing | dispatcher | specification, context | the agent | planned, not reached | never: nothing was handed over |
| running, an attempt counted (**wrong**, corrected in R2: a counter is not a start) | dispatcher | the specification, or the revision | the recorded runner, else "the agent" as a tile | passed on | once |
| running, a follow-up with its trigger | GitHub's checks, or a reviewer | the follow-up round | the agent | passed on, marked as a return | once |
| a pending question or permission | the agent | the question, the request | you | passed on | once |
| verifying | the agent, or you where the job was returned | the changes | validation | passed on | once |
| delivering | validation | its result | dispatcher | passed on | once |
| completed, a pull request that still waits | dispatcher | the pull request | you | passed on | once |
| blocked by a launch check | dispatcher | the specification | the agent | stopped at "Launch check" | half the line, once |
| blocked or failed by validation | validation | its result | dispatcher | stopped at "Refused" or "Failed" | half the line, once |
| blocked for any other reason; failed otherwise; cancelled; an unknown outcome; merged | | | | no line: the record does not say where it stopped, or nothing is with anyone | never |
| a read that failed | as last read | as last read | as last read | the same line, dotted, "As last read" | never |
| continued by you | dispatcher | the job's checkout | you | passed on | once |
| a copied prompt; evidence put in a draft | you; the audit report | the prompt; the findings | your own agent; you | planned, not reached; passed on | never: a local step |
| a rule | policy file | the rule | validation | planned where a command names it; stopped at "Not verified" | never |
| a search | index on this computer | the sources | you | passed on; stopped at "Search failed" or "Nothing found" | never: the person's action |
| a deep audit | checks on this computer | the commit's copy | an agent | planned while the investigation runs; stopped where it did not; passed on once it gave a result | never |

**The four blocking points.**

1. *A job from a read that failed.* The page head's tag, the sentence under the lane, the lane, the
   list rows, the one-at-a-time view and the scene say "Out of date" together, with when it was last
   read (`shownStatus`). The last handoff stays where it was, dotted, "As last read", so the page does
   not jump. Nothing is lit, and the overview shows no count of what "is working".
2. *A deep audit before a launch.* The engine records the investigation as running before it checks
   again that an agent can start, and writes the client it chose into the report before any process
   exists. So neither is evidence. An agent is drawn only once the investigation ended with a result of
   its own. Until then it is "recorded as started", drawn as planned, the agent "not reached". No engine
   field was added: the coarse state is truthful and is said.
3. *Hidden, return, reconnect.* The window has one quiet time (`motion.ts` `hush`): while it is hidden,
   from its return until the read after the first one that ended well, and likewise after a failed read
   came back. While it is quiet nothing that a record drives moves, the parts from before this change
   included, and a movement that was under way ends where it is. The rule names those things one by
   one, so a press and a hover keep their feedback: the performance review found that the first form
   of it, which silenced the whole window, could last until the next record changed. The quiet ends where a read begins, so
   it has no timer. The change after it is news again and moves once.
4. *Identity.* A face is a runner that was recorded. A job whose record names none shows a dashed tile,
   whatever is configured and however many attempts were counted, on the line and on the question card.
   A handoff is drawn only where the record gives both ends and the thing.

**Three blinded readers.** Three sessions each read the same 19 captures of the three builds under
shuffled letters and answered ten questions, scoring the effort of each answer from 1 (at a glance) to
5 (could not tell). Summed over the ten: 0.1.12 31.8, the candidate 22.2, the revision 19.2 at
`55cd49c9`. That is 40 % less than 0.1.12 and 13 % less than the candidate; one of the three scored the
candidate and the revision the same. The revision was best or tied on 9 of 10 questions for two readers
and 7 of 10 for the third, and worse than the candidate for all three on one: the line had taken the
place of the words "nothing has been launched". They are on the line now. The readers are models: they
show what a screen states and how much must be read to find it, and nothing about people
([readers](../../evidence/studio-agent-choreography-001/review/readers.md)).

**Two more reviews, and what they overturned.** A second truthfulness review was asked to verify the
four points adversarially and found that three did not hold: the first good read after a failed one
still animated the older parts; a deep audit whose agent could not be started was drawn as a named
agent; and "stopped before validation" was drawn for jobs that validation had refused or passed. A
second usability review measured the approval button on the fold, 29 px more on every execution screen,
a page jump on a failed read and a line that wrapped mid-word. Both sets are fixed, each as a test
([truthfulness](../../evidence/studio-agent-choreography-001/review/truthfulness-r1.md),
[usability](../../evidence/studio-agent-choreography-001/review/usability-r1.md)). The usability
review's own table: who, what and where it goes can all three be read from the picture on five of nine
focused screens in the revision at `55cd49c9`, on none in 0.1.12 and on none in the candidate.

**Measured.** In Chromium over the synthetic bridge, three builds, the same presses:

| | 0.1.12 | Candidate | Revision |
|---|---|---|---|
| Questions of eight whose every fact is drawn as text | 4 | 7 | 8 |
| Presses, on the four that 0.1.12 answers in full | 2 | 1 | 1 |
| A change of record: readable after | 2683 ms | 2684 ms | 2684 ms |
| Readable to at rest | 246 ms | 540 ms | 552 ms |
| Longest single movement | 240 ms | 520 ms | 520 ms |
| Approve's lower edge at 1280×800 | 747 px | 792 px | 767 px |
| Execution heading at 1280×800 | 266 px | 342 px | 348 px |
| 500 findings: first finding drawn, median of 5 | 162 ms | | 146 ms |
| 50 jobs: list drawn, median of 10 (happy-dom) | 56 ms | | 52 ms |

Packaged, 0.1.12 against the revision at `e0c66604`, alternated, on a host that was not quiet: two
system processes each held a core throughout, and the load average ran from 3 to 20. A quiet host was
not available, so the differences come with a bootstrap 95 % interval of the difference of medians.

| | 0.1.12 | Revision | Difference, interval | Budget | |
|---|---|---|---|---|---|
| Start to heading, median of 60 launches a side | 473 ms | 522.5 ms | +10.5 %, −1.0 to +24.3 | no 5 % regression | **inconclusive** |
| Start to first data | 602.5 ms | 648.5 ms | +7.6 %, −3.3 to +21.0 | no 5 % regression | **inconclusive** |
| Idle processor time, 6 minutes a side | 1.19 % of a core | 1.08 % | −9.7 %, −22.7 to +17.2 | no 5 % regression; goal 1 % | **inconclusive; both above the 1 % goal** |
| Idle reads a minute | 8 | 8 | the same calls | no 5 % regression | PASS |
| Press to paint, 80 presses a side | 45 ms | 56 ms | +24 %, +7.5 to +39 | p50 100 | PASS, and slower |
| Cached navigation, 180 a side, p50 and p95 | 20 and 30 ms | 23 and 34 ms | +15 %, +4.8 to +21 | p95 50 | PASS, and slower |
| Record change to document, 90 a side, p50 and p95 | 74.5 and 114 ms | 76 and 107 ms | +2 %, −1.4 to +5.6 | 100 and 250 | PASS |
| Record change to paint, display on, 30 a side, p50 | 99.5 ms | 106 ms | +6.5 %, −1.0 to +18 | 100 | **over by 6 ms as measured** |
| Frames while navigating, p95 of each of 2 launches | 25 and 27 ms | 24 and 28 ms | | 33.3 | PASS |
| Memory after 200 changes of screen | 370 and 377 MiB | 377 and 377 MiB | no trend | no unbounded growth | PASS |
| First script | 390,402 bytes | 405,286 | +3.8 % | 5 % | PASS |
| First stylesheet, as committed | 308,224 bytes | 319,413 | +3.6 % | 5 % | PASS |

The start-up interval reaches from no change to a quarter slower: sixty launches a side on this host
neither show nor refute a 5 % regression, and earlier samples of the same builds pointed both ways. It is
reported as inconclusive, not as a pass. Two costs are real and inside their budgets: a press is answered
about 11 ms later and a cached screen opens 3 ms later, since an execution's screen now also draws a
scene and a line. A record change to paint was at its 100 ms budget in 0.1.12 and is 6 ms over it here,
in 30 samples whose interval includes no change.

**Tests at `1cd39547`.** The window's unit suite: 694 pass, 2 skipped (on demand). Its browser suite in
WebKit and Chromium: 470 pass, 276 skipped (on demand), of which `e2e/choreography.spec.ts` is 68.

**Acceptance of R1.** At `1cd39547`.

| | Asked | Result | |
|---|---|---|---|
| R1.1 | A focused context shows who acts, on what, and where it goes | the handoff line on executions, approvals, questions, manual continuation, the audit, a rule, a search and a draft | PASS, by the second review's table; not on the governance first view at 1280×800 |
| R1.1 | Distinct finite motions for the kinds of action | the thing travels to its receiver, or half-way to a named boundary, or not at all when planned; a return is marked; a completion settles the face | PASS in part: receiving, verification, delivery and a question differ by their ends and their thing, not by a gesture of their own |
| R1.1 | A reusable handoff primitive with a text alternative | `ActorHandoff` on `handoffOf` and four local builders | PASS |
| R1.1 | A gallery with every role, kind, handoff and the progression | "Actors", "Handoffs" and "One job, record by record" with its stage lane | PASS |
| R1.2 | The 35-surface matrix revised: response, object, source and receiver, next action | `coverage.csv` | PASS |
| R1.2 | Richer focused flows on the listed surfaces | executions, approvals, questions, manual continuation, health, governance, knowledge | PASS; Workflows and the lists keep avatars and words; Architecture is as 0.1.12 draws it |
| R1.3.1 | A stale header fixed across header, lane, list, scene and labels | `shownStatus`; tested through the window and in both engines | PASS |
| R1.3.2 | No agent before a launch is evidenced | a result of the investigation only | PASS; no engine field was added |
| R1.3.3 | Hide, show, reconnect, remount and scope switch are quiet; the next event moves once | the quiet time; every `transitionrun` listened for | PASS in Chromium and WebKit; the packaged window's own visibility events were not driven: **UNAVAILABLE** |
| R1.3.4 | No face from a state or a counter; no handoff without evidence; the knowledge scene bound to its search | tested, the knowledge view through the mounted window | PASS |
| R1.3.5 | No automatic approval, retry, launch, write or network; no permission; nothing sensitive | no bridge call, timer or network request in the diff; one document listener | PASS, read by both truthfulness reviews |
| R1.4 | A browser test that measures movement from source to receiver, and its static equivalent | `e2e/choreography.spec.ts`: the thing's place frame by frame; reduced motion in the first frame | PASS |
| R1.4 | Timed tasks on three builds; blinded readers | above | PASS for model readers; human interpretation **UNAVAILABLE**: no person was tested |
| R1.4 | 25 % fewer avoidable steps or 20 % faster interpretation | presses 2 to 1 on the questions 0.1.12 answers; effort 31.8 to 19.2 | PASS on both proxies; neither is a person's time |
| R1.4 | Packaged measurements on a quiet host with an interval | 60 launches a side and intervals; the host was not quiet | start-up and idle **INCONCLUSIVE**; idle above the 1 % goal in both builds; record change to paint **6 ms over** its p50 budget as measured; the other budgets PASS; a quiet host **UNAVAILABLE** |
| R1.4 | A large audit, a near-cap artifact, more than 100 jobs | 500 findings in the browser; 100 jobs and 10,000 events packaged | PASS for the audit and the jobs; a near-cap artifact was not stressed again: the change does not touch the viewer, whose caps are unit-tested. **UNAVAILABLE** as a stress run |
| R1.4 | Linux packaged build, smoke and measurements | built and tested by CI | **UNAVAILABLE** on this machine |
| R1.4 | Three blind reviews of the revised flows | truthfulness, usability and motion, performance | done and recorded under `review/`; every blocking finding fixed, the rest listed with what was decided. The performance review confirmed no budget broken and three not shown (start-up, change to paint, idle), and found the quiet rule too wide: fixed |
| R1.5 | The failing Website check | the site's search index was 249,960 of 250,000 bytes on `main`; the owner raised it to 260,000 | PASS locally; CI on the pushed head is the proof |
| R1.5 | The failing Linux desktop check | one WebKit test set reduced motion while the load's own transitions ran | fixed in the test's setup; that test passed on Linux at `2c1bd10f` |
| R1.5 | The Linux desktop check on the revision | at `2c1bd10f` one new test failed there, in WebKit: the thing passed did travel, but the test looked for 900 ms and a headless engine without a graphics card drew its first frames a quarter of a second apart | reproduced in Linux WebKit in a container (8 of 8), where the travel was seen from 280 ms on; the test now looks until the thing rests and reads the travel's set length, 12 of 12 there. The window was not changed; CI on the pushed head is the proof |
| R1.5 | Website captures and tour of 0.1.13 | after publication, in the records pull request | follow-up, by the release workflow |
| R1.5 | A packaged native recording | not made: no recorder is driven here | **UNAVAILABLE**; every recording is of the window over synthetic records |

## Revision R2: drawn as far as it is proven, and a gesture for each step

The owner reviewed R1 at `493c17ea` and found a capture that contradicted itself: "The dispatcher handed
the specification to the agent", with the specification drawn at the agent, beside "1 attempt counted;
records not read" and "its runner not recorded". R2 asks that a handoff be drawn only as far as it is
proven, that each recorded step be told apart by what is seen and not only by its label, that governance,
architecture and workflows use the same drawing, and that none of it costs responsiveness. This is what
was done, at `a62cbf83`.

| | |
|---|---|
| 0.1.12 | `3a4e0461` |
| R1 | reviewed at `493c17ea`; the packaged build that is compared is `e0c66604`, the browser's is `1cd39547` |
| R2 | `a62cbf83`: Studio 0.1.13. The packaged build that was measured is `406c1af7`. Commits after it change one sentence of the question card, tests and scripts, and in R3 move the drawing to the component that the website uses too, with the same markup; the script is then 408,734 and the stylesheet 318,067 bytes. The packaged measurements were not repeated |

**What a launch proves.** The dispatcher writes the state `running`, the runner's name, the attempt with its
`startedAt`, the spent launch and the checkpoint `launch-recorded` in one step, and only then spawns the
process (`packages/dispatch/src/dispatcher.ts`, so that a crash between the two is never taken for a launch
that did not run). So all of them together prove no start, a name included. After the spawn it writes the
checkpoint `process-recorded` and gives the attempt its process. The queue's summary has carried that
checkpoint since dispatch 0.9.0, which Studio bundles; the window did not read it. No engine, bridge or
permission changed.

```text
  the record                                    proof          drawn
  ──────────                                    ─────          ─────
  running · attempts 1 · agent codex        ─▶  recorded    ─▶ Dispatcher [Specification]- - -▶ Codex · not confirmed
  … checkpoint process-recorded, or         ─▶  started     ─▶ Dispatcher ───[Specification]──▶ Codex, at work
    an attempt whose process ran
  attempt.started false                     ─▶  not started ─▶ Dispatcher ─[Specification]▌Not started   Codex · not reached
  no record says that an agent took it in   ─▶  —           ─▶ nothing says "accepted" or "received"
```

Header, lane, scene, sentence and the text for assistive technology read one function (`launchProof`), so
they cannot disagree. Who it is and whether it started are two facts: an unnamed agent whose process is
recorded did start, a named one without a process did not, and two names for one attempt show neither. In
the bundled engine the unproven state lasts for the moment of the spawn; it stays only where a spawn never
came back, which is when it matters.

A review of this revision found the same overclaim one step further on, and it is closed too: an answer is
yours to give until a launch that ran has used it; kept work is validated next, without a launch; returned
changes are yours until a launch after the return; a block is the agent's only by its own reason; blocked at
validation is no verdict; and a tick needs a verified head with no check left to you. What only the job's
record says is drawn on the job's page, where it is read. A list draws less. The full contract, field by
field, is [`contract-r2.csv`](../../evidence/studio-agent-choreography-001/contract-r2.csv).

**Eleven verbs.** One table maps a recorded step to a verb, and the verb decides the shape of the thing, its
path, its mark and what both ends hold (`VERBS`, `handoff.css`). No view chooses a gesture.

| Verb | Recorded | The thing | Its path, once, 520 ms | At rest |
|---|---|---|---|---|
| hold | planned; or a launch without a process | a sheet at its source | none | the line dashed, the receiver not reached or not confirmed |
| start | a process | a sheet | the whole line | at the runner, who holds a wrench |
| check | in validation | the changes, in a gate | the whole line; the gate closes | in the gate, no tick |
| result | verified, in delivery | a sheet with a tick | half the line; the tick is pressed on | at the dispatcher |
| ask | a question, a permission, an approval | a balloon | grows out of who asks, and rises | at you: a hand there, an hourglass here |
| answer | your answer, not yet used | a sheet with a tick | the whole line | at the dispatcher |
| deliver | a pull request that waits | a card | opens from narrow to wide | at you, an eye at your side, no tick |
| stop | a stop whose place is known | a sheet | half the line; a bar comes down | at an angle against the bar |
| return | a follow-up round that started | a tag | the whole line, right to left | at the runner, on the left |
| find | sources, findings | a stack | rises and fans out | fanned |
| take | the checkout, a copied prompt | a tray | set down from above | at you |

An unknown is not a stop: "No run seen" and "Nothing found" are dashed outlines with a question mark. With
reduced motion there is no path at all, in the first frame. No name, token, keyframe, loop or timer was
added; the props of the two ends move on the 240 ms token. Two tests measure this: one follows all eleven
paths frame by frame in both engines, and one compares their resting drawings with the words left out and
reduced motion on, and requires eleven different ones.

**Screens.**

- *Execution*: one drawing with 44 px ends and one line of words, in place of a line of words over a small
  drawing. The stages say Found, Approved, Finished, Verified, Delivered and Merged where they said
  "Recorded" five times; "Not launched" where no agent ran; "Needs you" and "With you"; and "Next".
- *Governance*: the file, the rule, what would run it and **Draft a change** are in the rule's own panel,
  in the first view. "Set to stop" is what the file declares, "Enforcement not verified" what is known.
- *Architecture*: a chosen domain shows its imports against the policy's list, names the one that is not in
  it, and each neighbour shows which way it stands. The panel no longer covers the chosen domain.
- *Workflows and the overview*: a job's step is three glyphs in its row; a stage that waits for you, one
  that stopped and one last read look different; the overview marks the stage and names the next.
- *Manual continuation*: a prompt is prepared, then on your clipboard. An agent that took it is never drawn.
- *Top bar*: from a read that failed the dispatcher is "as last read", and not green.

All 35 surfaces were gone through again; 14 changed, and
[`coverage.csv`](../../evidence/studio-agent-choreography-001/coverage.csv) has what changed, or that nothing
did, for each.

**Read by two blinded readers.** Two sessions of a model answered nine questions from captures of R1 and R2
in opposite orders. Both preferred R2 on eight of nine screens; one called governance and one workflows a
near tie. The effort, summed, fell from 21 and 23 to 13 and 13. On the counter R1 was believed or found to
contradict itself, and R2 was answered at once
([readers](../../evidence/studio-agent-choreography-001/review/readers-r2.md)). They are models and not
people: no usability test with a person was made.

**Measured.**

Packaged, the three builds, one at a time, with nothing else of ours running; the order inside each pair was
swapped for half of them, since R1's fixed order had favoured one side. Two system processes still held a core
each (load 3 to 10). Intervals are bootstrap 95 % of the difference of medians from 0.1.12.

| | 0.1.12 | R1 | R2 | R2 against 0.1.12 | Budget | |
|---|---|---|---|---|---|---|
| Record change to paint, 100 a build, p50 and p95 | 101 and 169 ms | 102.5 and 164 | 102.5 and 178 | +1.5 %, −3.4 to +7.2 | 100 and 250 | p50 **not met by any build**; p95 PASS |
| Press to paint, 160 a build, p50 | 42 ms | 44 | 42 | 0 %, −9.1 to +9.5 | 100 | PASS |
| Cached navigation, 150 a side, p50 and p95 | 20 and 29 ms | | 22 and 31 | +10 %, 0 to +21 | p95 50 | PASS, 2 ms slower |
| Record change to document, 50 a side, p50 and p95 | 80.5 and 144 ms | | 78 and 142 | −3.1 %, −9.6 to +8.8 | 100 and 250 | PASS |
| Start to heading, 40, 20 and 60 launches | 509.5 ms | 543 | 508.5 | −0.2 %, −7.5 to +6.7 | no 5 % regression | not shown: the interval reaches 5 % |
| Start to first data | 707.5 ms | 693.5 | 617 | −12.8 %, −24.4 to −1.2 | no 5 % regression | PASS as measured |
| Idle processor time, 5 minutes a side | 1.27 % of a core | | 1.29 % | +1.6 %, −15 to +28 | no 5 % regression; 1 % | inconclusive; **1 % missed by both** |
| Idle reads a minute | 8 | | 8 | the same calls | no 5 % regression | PASS |
| Memory after 200 changes of screen | 381 MiB | | 410 MiB | no trend in either | no unbounded growth | PASS, one walk a side |
| First script, first stylesheet | 390,402 and 308,224 bytes | 405,286 and 319,413 | 408,693 and 317,977 | +4.7 % and +3.2 % | 5 % | PASS |

**Three things R1 reported were noise.** R1 said that a press is answered 11 ms later, that a record change
is painted 6 ms later and that start-up may be 10 % slower. With more samples and a swapped order none of
the three is there. What remains is that a change is painted at 102.5 ms where the budget is 100, and that
0.1.12 is at 101. Of that time 77 ms pass before the window has the data: 22 while the native side gathers
changes and 55 while the engine reads. Both are the same in every build and outside this revision. The
window's own part is about 25 ms, and in Chromium a changed record reaches the next frame in 6.3, 7.0 and
8.4 ms, with about 4 ms more style and layout work spread over the movement. So this budget is reported as **not
met**, not as restored: meeting it means a faster engine read or a shorter gathering, which no window
change can give.

Two of the 146 packaged launches, one of 0.1.12 and one of R2, failed in the measuring probe and are in
the raw files as failures.

| Lower edge of the one action at 1280×800 | 0.1.12 | R1 | R2 |
|---|---|---|---|
| Approve | 747 px | 767 | 757 |
| Draft a change (governance) | 775 | 791 | 657 |
| Retry (a blocked job) | 599 | 680 | 672 |
| Cancel audit | 309 | 366 | 359 |
| Top of "Execution" | 266 | 348 | 340 |

**Tests at `a62cbf83`.** The window's unit suite: 748 pass, 2 skipped (on demand). Its browser suite in WebKit and
Chromium: 480 pass, 276 skipped (on demand). Run together with the unit suite on this machine, two of the 480
and one unit test failed; alone all three passed, the browser ones in 16 of 16 repeats.

**Acceptance of R2.**

| | Asked | Evidence | Result |
|---|---|---|---|
| R2.1 | Evidence apart from identity: planned, recorded, transferred, stopped, last read, unknown | `launchProof`; `Handoff.status` and `proof`; `contract-r2.csv` | PASS |
| R2.1 | A state and a counter leave the specification at its source, with no travel and no "handed over" | 19 named records, each through header, lane, scene and sentence | PASS |
| R2.1 | The fixture of the contradictory capture | `preview.ts` `unproven`; its place on the line is measured in both engines, before and after its process is recorded | PASS |
| R2.1 | The same rule for validation, delivery, follow-up, questions, copied prompts, audits, local steps | the truthfulness review's 17 findings, fixed | PASS; three of the 17 have no test of their own and say so |
| R2.2 | Distinct, finite expressions from one mapping | `VERBS`; paths and resting shapes compared | PASS |
| R2.2 | Told apart in grayscale, by keyboard, with reduced motion | shapes compared without words; axe in both themes; the drawing takes no focus | PASS |
| R2.3 | Governance in the first view, intent apart from enforcement | the bar, the sentence and the action end above 700 px at 1280×800, tested | PASS |
| R2.3 | Architecture, workflows, overview | above | PASS |
| R2.3 | Every primary action at 1280×800 and 760×560 | at 1280×800 tested for five screens; at 760×560 the stages still fill the first view of a job, as in 0.1.12, and its action is below them | PASS at 1280×800; **NOT MET** at 760×560 for a job's page |
| R2.4 | A gallery with verbs side by side, recordings, comparisons of three builds | the gallery's "Gestures" and "One job round the loop"; attached to the pull request | PASS; every recording is fixture replay |
| R2.4 | A usability test with people | none was made | **UNAVAILABLE** |
| R2.5 | Record change to paint, p50 100 ms | 102.5 ms; 101 ms in 0.1.12, 102.5 ms in R1; 100 changes a build | **NOT MET**, by any build |
| R2.5 | Script and stylesheet within 5 % | 408,693 and 317,977 bytes: +4.7 % and +3.2 % | PASS; the script has 1.2 kB of room left |
| R2.5 | Native Linux measurements, a packaged recording, a near-cap artifact | CI builds, tests and smokes Linux | **UNAVAILABLE** here |

## Release

Studio 0.1.13 was published on 27 December 2026 from `2dea25c6`, the merge of #228, as
[`desktop/v0.1.13`](https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.13): a pre-release, signed ad
hoc and not notarized, as before. The four installers were downloaded without a credential and match the release
record and both checksum files; the tag names that commit. The record is `releases/desktop/0.1.13.json`; the
update feed follows it.

The first attempt did not start. `main`'s CI had failed in one browser test that this work had not changed: it
read the saved configuration once, right after the import that is written before it, and a slow machine had not
written it yet. The release reads that result first and refused. The owner ran CI again, then the release. The
test now waits for the second write.

One thing is open. In one run of CI on the pull request of this record, WebKit on Linux saw the thing passed at its
receiver for a frame before it set off. Forty repeats on Linux did not show it again, so whether the window
flickers or the engine misreports a frame is not known.

The website's Studio page, its 24 captures and its tour are of 0.1.13. The tour's running job now carries the
record that a process ran: without it, this version says "Start not confirmed", as it should. The captures' quality
went from 0.64 to 0.61 to stay within their 2 MB budget.

## Limitations and reproduction

- **R2: a record change is painted at 102.5 ms, over the 100 ms budget**, as in 0.1.12 (101) and R1.
- **R2: at 760×560 the action of a job's page is below the first view**, as in 0.1.12: the stages fill it.
- **R2: one walk a side for memory, five idle minutes a side**, and never a quiet host. Start-up cannot be
  said to be within 5 %. R1's navigation, idle and memory were not measured again beside R2's.
- **R2: what only the job's record says is not drawn in a list**: whether an answer was used, whose
  changes they are after a return, whether validation is next. A list shows no line there.
- **R2: no usability test with a person, no packaged recording, no Linux measurement, no near-cap artifact.**

- **R1: what is not shown.** Start-up and idle processor time are inconclusive on a host that was
  never quiet. The packaged window's own hide and show were not driven; the quiet time is tested in
  both browser engines with simulated visibility. No packaged recording was made. A near-cap artifact
  was not stressed. Linux was not measured.
- **R1: what costs.** *R2 measured again with more samples and a swapped order: the first two were noise.* A press is answered about 11 ms later and a cached screen opens 3 ms later. An
  execution's heading sits 82 px lower than in 0.1.12 (6 px lower than the first delivery). For a
  change, an execution's screen is in motion for about 550 ms where 0.1.12 took 250 ms: the travel
  uses the slow token (520 ms), inside the 700 ms the revision allows. After the window comes back,
  and after a failed read recovers, a panel that a record opens appears without its fade until the
  next read; a press, a hover and a sheet keep theirs.
- **R1: what was still one gesture.** **Superseded by [R2](#revision-r2-drawn-as-far-as-it-is-proven-and-a-gesture-for-each-step).** Receiving, verification, delivery and a question move alike:
  the thing travels to its receiver. They differ by their ends and by the thing, not by a gesture
  of their own. A retry is drawn forward, since its record says a new attempt and not a return.
- **R1: what was left as 0.1.12 has it.** **Superseded by [R2](#revision-r2-drawn-as-far-as-it-is-proven-and-a-gesture-for-each-step).** "Stops the check" beside "Not verified" on a rule; the
  stage lane's words ("Agent · Blocked" where no agent started, "Recorded" where a reader wants
  "passed"); "Listening" in green during an out-of-date read. Three readers named each of them.
- **R1: on the governance screen the line was under the action.** **Superseded by [R2](#revision-r2-drawn-as-far-as-it-is-proven-and-a-gesture-for-each-step).** It was under the action, so at 1280×800 it is below the
  first view. Above the action it would have pushed "Draft a change" out of the window.
- **No person used it.** The reading test is one model reader over captures. Whether people find the
  roles helpful, or the tiles legible, is not known.
- **One machine, one operating system, a busy host.** Linux is built and tested in CI and was not
  measured. Idle processor time was measured with a system process holding a core.
- **Fixture, not live.** Every capture and recording is the window over synthetic records. The packaged
  application was measured and not recorded. No agent, dispatcher or GitHub was involved in any of it.
- **At 18 and 24 px the kind is the shape and the words.** The dispatcher's double edge is drawn from
  32 px. In a dense list a tile says "not a coding agent" by having no face; which kind it is, is in
  its name for assistive technology and in the row's words.
- **A deep audit's agent could be shown for a moment before it was known to be available.** *Fixed in R1: an agent is drawn only after a result of its own.* The engine
  records the investigation as running before it checks again. The scene says "recorded as started",
  and a run that ends as not checked shows no agent.
- **An audit's client is named only after its report was read.** While it runs, it is "Agent".
- **The page head of an execution said "Running" on an out-of-date read** at first delivery. *Fixed in
  R1: it says "Out of date".*
- **A hidden window was not measured.** Nothing is read while the window is hidden, so nothing moves;
  the guard in `motionFor` is reached only by a pushed event, and is unit-tested, not observed in the
  packaged application. *Since R1 what accumulated is there
  without a movement.*
- **An arrival is not free of timers.** Vue's transition sets one timer, one listener and four frame
  requests for each arrival and clears them. Nothing recurs, and the window's own code sets none.
- **Not stressed again**: a large audit and a large artifact, which this change does not touch.
- **The knowledge scene's words** (that it is about the search that ran, not what was typed since) are
  in the view and have no test of their own; the outcome it shows does.
- **The site's search index budget was raised**, by the owner, from 250,000 to 260,000 B gzip. `main`
  stood 40 B under it, so no new page could be added. This report was first cut to six sections to
  take less of the index (1.8 kB of entry instead of 3.8), and still did not fit.

**Reproduce.**

```sh
cd apps/desktop
bun install --frozen-lockfile
bun run check:types && bun run test          # the tables and the components
bun run test:e2e                              # both engines
bunx vite build --config vite.preview.config.ts && bunx vite preview --config vite.preview.config.ts
# then preview.html?view=gallery: "Actors", and one job record by record

# on demand, with a build of each revision served at two addresses
DESKTOP_CHOREOGRAPHY=tasks.jsonl CHOREOGRAPHY_BUILDS=before=<url>,after=<url> \
  bunx playwright test choreography-measure --project=chromium --workers=1
DESKTOP_CHOREOGRAPHY_RECORD=<dir> RECORD_BUILDS=before=<url>,after=<url> \
  bunx playwright test choreography-record choreography-capture --project=chromium

# packaged, each revision built with: bunx tauri build --bundles app --features proof
bun engine/test/perf-seed.ts <state> 3 100 125
bun scripts/perf.ts app --state <state> --base <before> --head <after> --out launch.jsonl --launches 20
bun scripts/perf.ts app --state <state> --base <before> --head <after> --out use.jsonl \
  --launches 6 --navigation --events 15 --idle 60 --settle 10
bun scripts/perf.ts display --state <state> --base <before> --head <after> --out display.jsonl \
  --launches 2 --events 15 --walk 200
```
