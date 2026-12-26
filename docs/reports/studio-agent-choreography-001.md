# Studio agent choreography 001: who acts, as what, on every screen (issue #227)

Comforge Studio 0.1.12 showed an agent's face for a job in every state, including jobs that no agent had
touched, and showed nothing at all for the fixed checks, the dispatcher and the person. A reader had to
work out from the words whether an AI was involved. This change says who is acting on each screen, as
what, and in which recorded state, and draws only a recorded coding agent with a face.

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

## Baseline and what the audit found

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

### Kinds, and why only one has a face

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

### What each statement rests on

| Statement on screen | Rests on | Never on |
|---|---|---|
| A coding agent acts | an attempt record that was started, else the launches the grant counted, else the queue's attempt count | the configured runner, the state's name alone |
| The runner's name | `attempt.agent`, else `job.agent` | the repository's configured agent, which is shown as "configured" |
| "not started" | no attempt and no launch counted | a job state |
| The state's words | `jobStatus(job).label` and, for a finished or cancelling job, its headline | a second vocabulary |
| A handoff | the job's state, an attempt for the agent's side, `manual.state` for the person's changes, `awaitingReview` for the pull request | time, order of events, visibility |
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

## Motion

One change of record gets one movement. The catalogue is `MOTION_CATALOGUE` in `ui/actors.ts`, printed in
the gallery and in the contract.

| Change of record | Trigger | Key | Shown | Duration | Reduced motion |
|---|---|---|---|---|---|
| first sight, reload, remount, reconnect | the first read of a record | actor identity | the state as it is | none | the same |
| the same record read again | a refresh, a duplicate event | identity, state, object | nothing changes | none | the same |
| into planned, queued, idle, cancelled | the queue's or the run's state | identity, state | a resting face, its words | none | the same |
| into out of date or unknown | a failed read; a state not known | identity, freshness | a resting face, qualified words | none | the same |
| queued to preparing | job state claimed or preparing | job, attempt | the context arrives once | 520 ms | there at once |
| preparing to active | job state running | job, attempt | the specification arrives, eyes lit | 520 ms | there at once |
| active to verifying | job state verifying | job, attempt | the checks arrive, handed to the verifier | 520 ms | there at once |
| verifying to delivering | job state delivering | job, attempt | the pull request arrives | 520 ms | there at once |
| into a question or an approval | a pending intervention; awaiting authorization | job, request | the question arrives | 520 ms | there at once |
| into blocked or failed | job or run state | job, attempt | the face changes once; nothing comes in | 240 ms | there at once |
| into completed | job or run state | job, attempt | the face settles, the report arrives | 520 ms | there at once |
| a later attempt | a new attempt record | job, attempt | another actor; the earlier one stays in the history | 520 ms | there at once |
| window hidden, screen left | visibility, unmount | none | the latest state when it is seen again | none | the same |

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

## Screens

Thirty-five surfaces are in the matrix. Twenty-four show who acts; eleven show none, each with its
reason. The ones that changed:

| Screen | Before | Now |
|---|---|---|
| Overview | a neutral robot face on every row and repository | who acts on each job; with several repositories, all jobs by phase with who is in each; the next step shows who it is about |
| Workflows | "Claude Code (configured)" with a face on jobs nothing had launched | who acts on each job in words; each stage says who acts there, GitHub's checks as GitHub's |
| Execution | the agent's name and a face in every state | a scene: who acts, what is observed, the thing it is about, the recorded handoff, the source on request |
| Execution, checks | "verified at…" as a fact line | the verifier: validated only at a recorded verified head |
| Approval | a title | the decision is yours; nothing has been launched |
| Repository home | no actor | the next step shows what would run it: fixed checks, or Studio's guidance |
| Governance | facts | the guardian: the file as read here, seen to run or not, and whether it is the base branch's |
| Repository Health | Claude Code's face from a literal; nothing for a quick audit | fixed checks or an agent, from the run; the client only where the report names it; each finding says what found it |
| Knowledge | results | the librarian: an index on this computer, at work only while a search runs |
| Setup | a next step | Studio's own guidance, drawn as that |

Architecture already lit the recorded imports of a chosen domain and nothing else (#223); that was
audited and left as it is. Settings, the command palette, the top bar, the activity panel, a failed
screen, an update, the specification composer and the artifact viewer show no actor: none would say
anything their words do not.

## What was measured

Two builds of each revision: the packaged application with a probe that no release has, and the window
over a synthetic bridge in Chromium. They are never mixed in one row. One machine (Apple M2 Pro, 16 GiB,
macOS 26.5.1, mains power, display on). The table with sample sizes is
[`aggregate.csv`](../../evidence/studio-agent-choreography-001/aggregate.csv).

### Reading a screen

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

### A change of record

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

### The packaged application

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

## Tests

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

## Release

Studio 0.1.13: `apps/desktop/release.json`, `CHANGELOG.md`, and the version in `package.json`,
`tauri.conf.json`, `Cargo.toml` and `Cargo.lock`. No bundled package changed, so no engine pin moved and
no npm release intent is needed. Merging to `main` starts the desktop release; publishing, signing and
the release record are the owner's, and the record, the website's captures and its tour follow in the
records pull request, as for 0.1.12. Nothing in this pull request merges, approves or publishes.

## Limitations

- **No person used it.** The reading test is one model reader over captures. Whether people find the
  roles helpful, or the tiles legible, is not known.
- **One machine, one operating system, a busy host.** Linux is built and tested in CI and was not
  measured. Idle processor time was measured with a system process holding a core.
- **Fixture, not live.** Every capture and recording is the window over synthetic records. The packaged
  application was measured and not recorded. No agent, dispatcher or GitHub was involved in any of it.
- **At 18 and 24 px the kind is the shape and the words.** The dispatcher's double edge is drawn from
  32 px. In a dense list a tile says "not a coding agent" by having no face; which kind it is, is in
  its name for assistive technology and in the row's words.
- **A deep audit's agent can be shown for a moment before it is known to be available.** The engine
  records the investigation as running before it checks again. The scene says "recorded as started",
  and a run that ends as not checked shows no agent.
- **An audit's client is named only after its report was read.** While it runs, it is "Agent".
- **The page head of an execution still says "Running" on an out-of-date read**, as in 0.1.12; the
  scene beside it says "Last read". Changing the page head was outside this change.
- **A hidden window was not measured.** Nothing is read while the window is hidden, so nothing moves;
  the guard in `motionFor` is reached only by a pushed event, and is unit-tested, not observed in the
  packaged application. What accumulated plays once on return.
- **An arrival is not free of timers.** Vue's transition sets one timer, one listener and four frame
  requests for each arrival and clears them. Nothing recurs, and the window's own code sets none.
- **Not stressed again**: a large audit and a large artifact, which this change does not touch.
- **The knowledge scene's words** (that it is about the search that ran, not what was typed since) are
  in the view and have no test of their own; the outcome it shows does.
- **The website** still shows 0.1.12 until the records pull request.

## Reproduce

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
