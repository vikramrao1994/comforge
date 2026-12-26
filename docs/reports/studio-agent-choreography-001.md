# Studio agent choreography 001: who acts, as what, on every screen (issue #227)

Comforge Studio 0.1.12 showed an agent's face for a job in every state, including jobs that no agent had
touched, and showed nothing at all for the fixed checks, the dispatcher and the person. A reader had to
work out from the words whether an AI was involved. This change says who is acting on each screen, as
what, and in which recorded state, and draws only a recorded coding agent with a face.

**Result.** RESULT_SUMMARY

Specification: issue #227 (digest `d23a1f98…`) and its six input artifacts (an offline prototype, a
motion contract and four storyboards), pulled and verified by SHA-256. They were design inputs, not
evidence: nothing here is taken from them as a fact about Studio. Raw samples, the coverage matrix, the
reviews and the environment:
[`evidence/studio-agent-choreography-001/`](../../evidence/studio-agent-choreography-001/README.md).

## Baseline and what the audit found

| | |
|---|---|
| Baseline | `main` at `3a4e0461` (#226 merged over #225): Studio 0.1.12, as released |
| Candidate | CANDIDATE_SHA: Studio 0.1.13 |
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

Thirty-five surfaces are in the matrix. Fourteen show an actor; the others are listed with the reason
they show none. The ones that changed:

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
