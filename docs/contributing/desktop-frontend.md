# Desktop frontend: design language, components, states and motion

Rules for the window of Comforge Studio (`apps/desktop/ui`: Vue 3, Nuxt UI, Pinia). The
window shares one design language with the website, owned by the website's stylesheet; this page
says what the window adds, which component owns what, how each screen derives its state, and what
may move. The checks that enforce the mechanical parts are at the end; the architecture of the
application (native shell, engine, trust boundary) is [decision 0015](../decisions/0015-dispatcher-desktop.md),
its use is the [guide](../guides/dispatcher-desktop.md).

## Principles

1. **One design language, one owner.** Colour, type, surfaces, the pill, the chip, focus and
   motion are the website's (`apps/website/app/assets/css/main.css`, [website frontend](website-frontend.md)),
   imported as they are. The window's stylesheet (`ui/styles.css`) owns only layout, density and
   its own components' chrome; it names no colour value of its own except its shell's two fills,
   and no duration.
2. **Words come from one projection.** Every label, headline, reason, next step and primary
   action comes from `ui/presentation.ts` (or `model.ts` and `reasons.ts` beneath it), pure
   functions over the engine's records and the window's local state, tested as truth tables.
   Components decide placement only.
3. **Authoritative and local state never mix.** The engine's record says what happened. The
   window's own state can say "waiting for the dispatcher", never "done". Nothing is optimistic.
4. **Motion names a real transition.** Nothing moves on a refresh that read nothing new, nothing
   loops, and an operation never waits for motion.
5. **No new authority.** The window's typed bridge is the only way out; a design change never
   adds a native command, a permission or a privilege.

## Design language

The shared parts (owned by `main.css`; the window uses them as they are):

| Part | What it is | In the window |
|---|---|---|
| `--font-sans` | Fira Sans (OFL 1.1, `@fontsource/fira-sans`, Latin 400/500/600), bundled by each app | the whole window (`ui/styles.css` imports the files; the content security policy loads no font) |
| `--border-subtle`, `--shadow-card`, `--shadow-capsule` | the hairline that bounds a plate or a group; a plate's shadow; floating chrome's shadow | the workspace sheet, the top bar |
| `--surface-inset`, `--radius-group`, `--radius-plate` | a group inside a plate (an ink tint, never a second card); the radii | `.panel`, `.rows`, `.banner` |
| `--surface-row-hover`, `--surface-row-current` | a flat row's ink tint (hover; current, from `aria-current`), never a lift | the navigation |
| `.pill` and `--tone-*` | the badge: 999 px, a glyph and words in the tone's hue | `StatusTag` |
| `.chip`, `.chip-secondary`, `utils/buttonTheme.ts` | every button: a pill that presses; secondary is an ink tint with a hairline | every `UButton` (Nuxt UI's button theme, in `vite.config.ts`) |
| `.eyebrow` | a group's kicker: 12/600, uppercase, 0.08em | section counts |
| `.packet`, `.code-surface`, `--site-signal` | an evidence packet; the dark code panel; the one accent (a live path or a binding) | digests, heads and pull requests; output; the current lifecycle stage |
| `--motion-*` | 160/240/520 ms and two curves; collapsed once under reduced motion | every transition |

What the window adds (`ui/styles.css`), each for a reason the site does not have:

| Token or rule | Value | Why the window needs it |
|---|---|---|
| `--desk-canvas`, `--desk-sheet` | slate 100 and white; slate 950 and 900 in dark | a working window has a canvas and one workspace sheet; a page is its own sheet |
| `--desk-space-1…6` | 4, 8, 12, 16, 24, 32 px | dense rows: the 8 px rhythm with 4 px steps |
| `--desk-text-title`, `-section`, `-body`, `-meta`, `-label` | 22, 16, 14, 13, 12 px | role-based sizes for a 14 px working body, not the site's reading scale |
| `--desk-rail`, `--desk-rail-compact`, `--desk-content` | 13.5 rem, 3.75 rem, 60 rem | the navigation and the reading width |
| `--agent-claude-code`, `--agent-codex`, `--agent-opencode`, `--agent-custom`, `--agent-none` | one accent per runner identity, light and dark (the website's `main.css`, with the face's rules, since #203; the window sets `--agent-sheet`) | an agent's face (#201): identity, never status; status is the badge's tone and the words |
| `:root[data-motion="reduce"]` | every `--motion-*` at 0.01 ms | the person's own "reduce motion" (Settings › Appearance), the same collapse `main.css` applies for the system's |

Actions (#201, R12): every button is the shared chip with a leading glyph from the icon registry
and a short verb (**New spec**, **Retry**, **Open PR**, **Cancel job**); no label ends in an
ellipsis. A button that changes something still asks in a system dialog first: the dialog, not the
label, is the confirmation. One solid action per region; secondary actions are quiet; destructive
ones are red and name what they end; icon-only utilities (search, bell) have a name and a tooltip.

Surfaces: the canvas, one framed sheet for the screen's content, the floating top bar. Inside the
sheet, groups are the inset tint; a group inside a group is a hairline. One primary action per
screen (a solid chip), the next step of the task the person is at (#223, R1; `e2e/revision1.spec.ts` counts
them on every kind of screen); secondary actions are quiet chips; tertiary ones have no chrome; a row's
own small actions are icon actions. Muted words on a tint take the toned step, so they keep 4.5:1.

## Components

| Component | Owns | Contract |
|---|---|---|
| `StatusStrip` | the one status strip in the top bar | three facts kept apart (#201): the dispatcher's state (a polite live region, with what needs the person in words for assistive technology; visually that count is Overview's badge), a late heartbeat only when it is late, and when this window last read the record (never announced; "Out of date" when the last read failed) |
| `StatusTag` | a status as a pill | glyph and words, never colour alone; keyed on its words in the shared `state` transition, so the same status keeps the same element |
| `NextStep` | one block with its one recommended action (#223, R1) | draws a `Block` (`blocks.ts`): what it is for, the state's glyph, why, what pressing does, why it cannot be pressed, what is out of date; its type has room for one primary action only. On the overview it is held while the person's focus or pointer is on it, and its job has no second row below |
| `FocusFrame`, `InboxFocus` | one item of a list at a time (#223, R1) | the list's own records, filter and choice, with the true place in it; only the person moves it, never an action or a refresh; an item that left the list says so and stays; it stands still while a draft of it is open; its place and name are announced; leaving restores the scroll and focuses the row |
| `FoldSection` | a part of a long screen that its next step does not need (#223, R1) | its name, what it holds and its state stay visible; never for a warning, a refusal or a consent |
| `StateBanner` | what is happening, why, the next step, the one action | tone is a border, a glyph and words; the exact code under **Details**; `live` only when the banner's appearance is the news |
| `JobRow` | one job in a list | its action visible at every width, named with the job for assistive technology; focus returns to it on the way back |
| `ExecutionMap` | one execution's stages over an inspector (#201) | `execution.ts` decides every state; a `StageLane` over the inspector's facts (reason, source, time) and, for the agent, its recorded attempts; where the job is, the job's card already says the sentence, so the inspector does not repeat it; selecting only reads; ids are the instance's own |
| `StageLane` | a lifecycle as a lane of equal boxes (#201, R11) | each box one glyph (or the recorded agent's face), a short name and one state or count in words; tabs over the caller's panel (one tab stop; arrows, Home, End); all boxes in one row when they fit, four per row otherwise, one when narrow; selection a ring, state the box's edge and its words |
| `FactGroup` | facts as glyph, short label and value | the value is the record's or the configuration's, never inferred from the glyph; one description list |
| `AgentAvatar` | an agent's face (#201, R8) | the website's component (`apps/website/app/components/AgentAvatar.vue`, with `utils/agentIdentity.ts`), one source for the site and the window since #203, imported by path like the logo; one original robot silhouette in inline SVG, its accent the runner's identity token; a badge with the status tone; eyes lit only for an observed activity; decorative (`aria-hidden`) when words beside it name the agent, `label` otherwise; nothing loops |
| `AgentIdentity` | an agent with its name and observed state | `agents.ts` decides the state from the record (`presence`; the identity and its expressions are the website's `agentIdentity.ts`, re-exported); "configured" says nothing was recorded yet; never online, available or a model; a handoff only where a later attempt names another runner (`handoffs`) |
| `ActorAvatar` | who acts, drawn (#227) | `actors.ts` decides the kind, the role and the state from the record; only a recorded coding agent has the face (`AgentAvatar`), in its runner's accent, with its role at the shoulder from 32 px; every other kind is a tile without a face: square for this computer's checks, a double edge for the dispatcher, round for the person, round and dashed for Studio's guidance, dashed for what is not recorded; the glyph is the role's; decorative unless `label` is given; 18, 24 and 32 px in rows, 44 and 64 px in a scene |
| `ActorScene`, `ContextObject` | one actor in its context (#227) | who acts and as what, what is observed, the recorded thing it is about, the recorded handoff that led here; where it is read from under **Who this is, and where it comes from** (kind, role, client as recorded or configured, model as approved, attempt, commit, source, time, freshness); what is not a coding agent says "not AI"; `tag` shows the state's own words where no tag beside it does; one per focused context; no action of its own; a change of record is shown once and said once (`motion.ts` `beats`) |
| `ActorHandoff` | a handoff, drawn (#227, R1) | `actorSources.ts` `handoffOf` decides it from the record: the source on the left, the receiver on the right, the thing passed on the line between them; at the receiver when it was passed on, before a named boundary when it was stopped, at the source when it is only the lifecycle's next one; a return is marked; a receiver that was not reached says so; an end is a face only where the record names the runner; both ends, the thing and the sentence are words, and `compact` keeps the sentence for assistive technology only; local steps of the person (a copied prompt, evidence put in a draft) use the same line with an agent's end "not reached", since Studio starts nothing |
| `ActorSummary` | every job by where it stands, with who is in each group (#227) | the queue's own phases and counts, across repositories; a count opens exactly those jobs; shown where there is more than one repository, since one repository's row already says it |
| `PreferenceRow` | one preference on one row (#201) | label, optional one-line description, the control aligned at the end, at least 44 px; a boolean is a `role="switch"` named by its label; it shows what the native side saved, busy while a save is in flight, never flipped first |
| `ChoiceControl` | a small exclusive choice (#201) | a segmented radio group, one tab stop, arrows choose; two to four short options, a longer list is a select |
| `EventTimeline` | recorded events, newest first, bounded | rows read after mount slide in once; none animate on mount |
| `ViewBoundary` | a screen that cannot be drawn (#214) | keyed by its screen, so leaving clears it; catches drawing only, never a handler |
| `EmptyState`, `SkeletonRows` | empty, unknown and loading | an empty inbox says "nothing needs you" only after a successful read; skeletons keep the rows' geometry and never pulse |
| `FlowStepper` | the stages of setup and of a policy edit | a stage is done only when what it needs holds now; the base branch is never claimed |
| `WorkspaceHome` | a repository's front page (#223) | `workspace.ts` decides the next step and the six tasks from what was read; a state that was not read is left out, never a zero; no task starts anything but its screen, except **Run quick audit** |
| `RepositoryRules` | the repository's rules to read (#223) | `governance.ts` puts a rule in words; a type it does not know keeps its name and gets no explanation; "run by" is claimed only for a command that names the engine |
| `RepositoryArchitecture` | the dependency picture (#223) | `architecture.ts` places the engine's own matrix; one tab stop, arrows between domains; the table says the same; read when opened, never in the background |
| `HealthMatrix`, `FindingInspector` | an audit's categories, while it runs and after; one finding with its evidence (#223) | the matrix shows recorded check states only; the inspector copies and drafts, and writes nothing |
| `CopyForAgent` | a prompt for the person's own agent (#223) | the text can be read first; its note says that copying starts and allows nothing; the home directory's name is taken out |
| `IconAction` | an icon-only row action (delete, inspect, open on GitHub, refresh) | one glyph and weight per action, a required name that is also the tooltip, focus kept while pending; never a region's primary action |
| `AppNotice`, `ErrorNotice` | Nuxt UI's alert, for notes and native errors | an error is announced; a declined native dialog is not an error |
| `ToastStack` | the one toast container (`feedback.ts` owns its content) | never takes focus; held on hover and focus; errors never time out; at most three; each message announced once, errors assertively; never the only sign of a failure or a decision |
| `ActivityPanel` | the activity history behind the bell | a native `<dialog>` sheet; read state is ids only; reading changes nothing about a job |
| `CommandPalette` | Cmd/Ctrl+K | a native `<dialog>` with the combobox pattern; every item navigates (`commands.ts`); focus returns to the opener |
| `MarkdownView` | a specification's preview | a token tree (`markdown.ts`) rendered by text interpolation: no HTML, no image fetch, no followed link |

### Actors

`ui/actors.ts` says who acts, as what and in which recorded state, for every screen (#227). Three
things are kept apart. The **kind** is what acts: a coding agent's process, this computer's fixed
checks, the dispatcher, Studio's own guidance, the person, or not recorded. The **role** is the
responsibility it is shown in: Builder, Inspector, Guardian, Librarian, Verifier, Coordinator, or
none. A role is a way of drawing, never another worker: no role starts, owns or runs anything. The
**state** is what was recorded, with its freshness beside it.

- A coding agent is shown at work only where its **start** is proven (`presentation.ts` `launchProof`,
  R2). The dispatcher writes the state `running`, the runner's name, the attempt with its `startedAt`
  and the spent launch in one step before it spawns the process, so none of these proves it. The
  checkpoint `process-recorded`, or an attempt that ran, does. Without it the job says "Start not
  confirmed" in the head, the lane, the scene and the sentence, and the dispatcher is the actor.
  Before a launch the configured runner is named as "configured · not started".
- Who it is and whether it started are two facts. A name proves no start; a start without a name is
  shown without one; two names for one attempt show neither. A record that ends before the attempt
  the queue counts proves nothing about it. No record says that an agent took the work in, so
  nothing says "accepted" or "received".
- The words of a job's state are `jobStatus`'s own, so a row's tag and its actor never say two
  things; what became of a pull request (waiting, merged, cleaned up) is the record's to say.
- An agent is named only as recorded. A configured runner is "not started" before a launch and
  "the runner was not recorded" after one.
- A failed job blames the agent only where the attempt's own outcome says so, and validation only
  where the reason does. A retry is not called a revision; a follow-up is not called the specification.
- A quick audit is this computer's checks, whatever is installed.
- A rule that was not seen to run is not said to run, and a file that is not known to be the base
  branch's is not said to be it or to differ from it. GitHub's checks are GitHub's, read back by the
  dispatcher. "Nothing found" is said only when every repository that was asked answered.
- Completed is not validated, approved or merged; an unknown outcome is never said to be sent again.
- A tile's edge takes the tone of the state's own words, never one of its own; a record that cannot
  be read costs its own actor, never the screen.
- A face is a runner that was recorded. A state or a count of attempts names no one: an agent that
  nobody named is a dashed tile, at an end of a handoff too (R1).
- From a read that failed, a job that was going on is "Out of date" in the page head, the list, the
  lane and the scene together (`shownStatus`), with when it was last read; it has no handoff and
  nothing lit.
- A deep audit's investigation that is "running" is not a launch: the engine records it before it
  checks again that an agent can start. An agent is drawn only once the investigation ended with a
  result of its own (pass or findings). The client a report names is the one that was chosen, written
  before any process exists, also when the agent could not be started: it names an evidenced agent,
  and evidences none.
- The window is quiet (`motion.ts` `hush`, `:root[data-quiet]`) while it is hidden, from its return
  until the read after the first one that ended well, and likewise from the first good read after
  a failed one. While it is quiet nothing that a record drives moves, the older parts included, and
  a movement that was under way ends where it is: what such a read brings already happened. The
  rule names those things one by one (lists, in-place states, panels, arrivals, the lane, the
  handoff, pills, the banner, actors); a new record-driven transition is added to it, and what the
  person's own hand moves (a press, a hover, a switch, a sheet) is never in it. The quiet ends
  where the next read begins, so it needs no timer. From a read that failed, the last
  handoff stays where it was, marked "As last read", so the page does not jump.
- Each recorded step has one **verb** (`actorSources.ts` `VERBS`), and the verb decides the shape of the
  thing, its path, its mark and the pose of both ends, in the drawing shared with the
  website (`apps/website/app/components/HandoffLine.vue`, `handoff.css`, `utils/verbs.ts`). A view never
  chooses a gesture. Verbs must differ at rest, without words and without colour
  (`e2e/choreography.spec.ts` compares them). A tick is a recorded result: changes in validation and a
  pull request that waits have none. A new step gets a row in
  [the evidence contract](../../evidence/studio-agent-choreography-001/contract-r2.csv).
- In a list, `FlowMini` draws the same three places as glyphs and never moves; `StageTicks` marks the
  stage. A drawing beside a line adds no third tile.
- A blocked job is drawn as stopped only where the record says where: a launch check by its reason,
  a failed spawn, nothing launched, or validation's own refusal. For any other reason (a limit, a moved head, a cancellation,
  a retry that was refused) no line is drawn.
- A rule that a command names is "configured to run", drawn as planned: the configuration is not
  a recorded run. What a file declares ("Set to stop") is said apart from what is known to enforce it.
- `handoffOf` takes the job's record beside the summary. What only the record says (whether an answer was
  used, whether work is validated next without a launch, whose changes they are after a return, whether
  every check ran) is drawn only where it was read; a list draws less, and never guesses.
- A block is the agent's only by its own reason (`agent-usage-limit`); a refused next launch is the
  dispatcher's. Blocked at validation is no verdict: a verdict makes a job "failed".
- "Done" is each stage's own word (Verified, Delivered, Merged); an agent stage that never ran is "Not
  launched", not "Blocked".
- An actor says what is observed ("Validating the changes"). It never says a thought, a reason, a
  tool call, a percentage or a time left that no record holds.
- A scene offers no action. Starting, approving, retrying and copying stay where they were, behind
  the same confirmations.

A screen without an actor has none because none would say anything its words do not: Settings, the
command palette, the top bar, the activity panel, a failed screen, an update, the specification
composer and the artifact viewer. They use the same states, glyphs and motion classes.

The component gallery shows each of them in every variant, both themes, over synthetic data:
`bunx vite --config vite.preview.config.ts`, then `preview.html?view=gallery`. It is part of the
synthetic preview only; the packaged application is built from `index.html`.

## States

`presentation.ts` derives every screen's state from the engine's records (authoritative) and the
window's own state (local), and `ui/test/presentation.test.ts` holds its truth tables.

A job's phase decides where it is shown and what it offers:

```mermaid
stateDiagram-v2
  accTitle: A job as the window shows it
  accDescr: A discovered job needs an approval, is authorized and waits, becomes active while it prepares, runs, verifies and delivers, and ends completed, cancelled or superseded. A completed job with an open pull request needs the person's review. Blocked, failed and uncertain jobs are stopped and offer retry or reconcile.
  [*] --> NeedsApproval: discovered
  NeedsApproval --> Waiting: authorization applied
  Waiting --> Active: claimed
  Active --> Active: running, verifying, delivering
  Active --> NeedsAnswer: question pending
  NeedsAnswer --> Active: answered
  Active --> ReviewPullRequest: completed, pull request open
  ReviewPullRequest --> Done: merged and cleaned up
  Active --> Stopped: blocked, failed or uncertain
  Stopped --> Waiting: retry
  Stopped --> Active: reconciled
  NeedsApproval --> Done: cancelled or superseded
  Done --> [*]
```

An approval under review is bound to the digest (or reviewed head) it shows:

```mermaid
stateDiagram-v2
  accTitle: An approval under review
  accDescr: The review opens on the job's current digest. Confirming in the native dialog is pending until the dispatcher answers; the record then says applied. If the job's digest or state changes during the review, it is stale and cannot be confirmed until it is reviewed again.
  [*] --> Review: record read
  Review --> Pending: Approve, native dialog
  Pending --> Applied: the record says authorized
  Pending --> Review: declined or refused
  Review --> Stale: the digest or the state changed
  Stale --> Review: Review again
  Review --> Closed: cancelled or gone
  Applied --> [*]
```

A question is answered against its own request:

```mermaid
stateDiagram-v2
  accTitle: Answering an agent's question
  accDescr: An open question can be answered. Sending is in flight, then sent while the record has not changed, then answered when the record says so. A newer question replaces the one being answered and keeps the draft until the person chooses to answer the new one. A question past its expiry cannot be answered.
  [*] --> Open
  Open --> Submitting: Send answer
  Submitting --> Sent: the dispatcher accepted it
  Sent --> Answered: the record says answered
  Open --> Superseded: a newer request
  Superseded --> Open: Answer this question
  Open --> Expired: past its expiry
  Answered --> [*]
```

A state that is recorded has one glyph everywhere (`STATES` in `blocks.ts`, #223 R1), beside words and never
instead of them:

| State | Glyph | When |
|---|---|---|
| idle | circle | known and available |
| pending | loader, still | asked for, or waiting for its turn |
| running | activity | the engine's record says so |
| needs input | message | a recorded approval or question |
| complete | check | a recorded completion |
| blocked | shield | a recorded refusal |
| unknown | question mark | the outcome was not seen: look before trying again |
| failed | alert | a recorded failure |
| cancelled | stop | a recorded cancellation |
| stale | clock | the commit moved, or the last read failed |

The others, in words:

| Flow | States | Rules |
|---|---|---|
| Runtime | not configured, stopped, starting, listening, paused, draining, stopping, crashed, external, unknown | only the actions `runtimeActions` allows; unknown is never shown as stopped; a crashed runtime is not restarted |
| Delivery | not yet, published, recorded but not confirmed, unknown, refused before any write, left to the owner | a pull request on record while delivery is unconfirmed is said as exactly that; none on record when delivery may have written is unknown, not absent; reconcile, never resend |
| A lost control | sent, answer lost (unknown) | recorded as unknown and never sent again; settled by the next change of the job's record |
| Data | loading, fresh, stale | a failed refresh keeps what was shown and says it is old; a refresh asked for during another reads once more after it; read when the record changes, or every four seconds where nobody can say so (#211) |
| A policy edit | edit, review, written locally | a stale write (`plan-stale`, `plan-expired`, `policy-stale`) keeps the draft and asks for a new preview |
| Setup | GitHub, repository, agent, readiness, start | each done only when its prerequisite holds now; optional, and GitHub is asked only once this part is opened (#223) |
| A repository's facts | not read, read (with its time), of another commit | `workspaceStore.ts`: kept under the repository's own name; a late answer never shows for another; what the person chose in Health is kept for the way back (#223) |
| A policy file | not set up, changed here, committed, on the base, missing here, not readable | `governance.ts` `standing`: only the one on the base branch is green (#223) |
| Updates | as `update.rs` reports them | the window names no feed, file or version; read every four seconds only while Settings shows them or an operation runs, otherwise once a minute (#201) |
| An execution | done, in progress, needs you, waiting, failed, blocked, outcome unknown, out of date, unknown, stopped here, not reached | `execution.ts`: done only when the record shows it; the stage a job stopped at is the one its stopping transition left (or its reason names, said to be inferred); checks pending or unknown are not done; a stale read shows nothing in progress |
| An agent | approval, queued, preparing, running, question, blocked before launch, blocked, verifying, delivering, job completed, failed, cancelled, outcome unknown, out of date, unknown | `agents.ts`: from the job's state and its recorded attempts; a stale read lights nothing; a job blocked before launch is never a launched agent; "job completed" says nothing of checks or merge |
| Repositories | not read, read (with its time), checking, unavailable | `store.describeRepositories`: kept a minute, re-read one repository at a time; only a verified trusted baseline is "Ready" (`readiness`) |
| A specification | edit, checking, review, publishing, published, unknown, stale | the draft is kept on this computer; publishing follows a review of the engine's dry run; unknown is settled by a fresh dry run, never by sending again |
| Attachments | none, review, attaching, attached, unknown, failed | their own plan after the issue exists; a failure after publication says the specification is published and the files are not |
| Feedback | toast, activity, inbox row, banner, field error | the routing table is in [desktop workspace 001](../reports/desktop-workspace-001.md#the-notification-and-state-routing); the first journal read is history only |

Writes: one at a time (a second is refused before any native call), each control sent once,
native confirmation for every change (decision 0015); a Vue screen is a review, never the authority.

## When the window fails

Vue draws nothing in place of a component whose drawing threw. In the shell that is a blank window
(issue #214), so every failure has an owner:

| What fails | Who answers | What the person sees |
|---|---|---|
| one job's record | `jobStatus` (`presentation.ts`) | one row: "Record not readable" |
| a screen | `ViewBoundary` | a notice in the sheet; navigation and status strip stay |
| the shell | `window.ts`, `fallback.ts` (plain elements, no component) | "Studio could not draw this window", with the ways back |
| the page itself (ended, hanging, empty) | `src-tauri/src/window.rs` | the page loaded again, bounded; then a native question |

An exception in a handler or a promise changes nothing that is drawn and is only noted. `health.ts`
keeps what is noted: the kind of error, its place in the bundle, the component and the screen, never
a message. `session.ts` keeps the place and the drafts across a reload, and `auditSession.ts` what was chosen in Repository
Health with an unfinished draft (#223, R1); recovery only reads. A field
of an engine record is typed from what the engine writes: `contract/status-refused.json` is the pinned
engine's own answer, kept true by `engine/test/statusContract.test.ts` and drawn by the window's tests.
A hand-written record repeats the mistake it should catch.

## Motion

| Class | Duration and curve | The transition it names |
|---|---|---|
| `view-enter-*`, `panel-enter-*` | `--motion-fast`, entrance | a new screen, a tab's panel or the next step comes in; the old one is removed at once |
| `step-enter-*` | `--motion-fast`, entrance | the next item of the one-at-a-time view, 6 px from the side the person went to; none for steps closer than 300 ms (`motion.ts` `pace`), none on leaving |
| `state-enter-*` (shared name) | `--motion-fast`, standard | a status changes in place, only when its words change; the new one is there from the first frame at 40 % and settles, the old one is gone. A stop, a warning, an unknown and what a load brings are there whole (`StatusTag`, `StageLane`) |
| `list-enter-*` | `--motion-base`, entrance | a job the list did not have (`motion.ts` `arrivals`, at most five at once); never one that moved, stopped, or that a first read, a filter, a page or **Show all** brought; an error or a warning toast is there whole; the other rows take their place at once, a leaving one is gone at once |
| `arrive-enter-*` | `--motion-slow`, entrance | a newly recorded activity row, or the findings of an audit that ended while it was watched (#223), with a line at the edge that fades once, its words there from the first frame; never on the first read or the read after a reconnect (`.feed-quiet`), never repeated by a refresh |
| `.switch`, `.switch-thumb` | `--motion-fast`, standard | a preference switch changes, after the native side saved it |
| `.agent-avatar .eye`, `.mouth`, `.agent-badge` | `--motion-base` and `--motion-fast`, standard | an agent's recorded state changes its face and its badge; once, never a pulse |
| `.actor-avatar` face and `.actor-tile` | `--motion-base`, standard | the record of the same job, audit or rule changed its state: the face or the tile's edge changes once; at once (`data-still`) on the first look, for the same record read again, into a state that rests (planned, queued, idle, cancelled, out of date, unknown), out of a stale read, for another job in the same place, and while the window is hidden (`actors.ts` `motionFor`, `motion.ts` `beats`) |
| `arrive-enter-*` in an `ActorScene` | `--motion-slow`, entrance | the thing an actor holds, when a record brought another one (the context, the specification, the checks, the pull request, a question, a report); never for a stop (blocked, failed), which only changes the face; the words are there from the first frame |
| `handoff-enter-*` | `--motion-slow`, entrance | the thing passed travels its line from the source to where it is (the whole line when it arrived, half when it was stopped), and the bar of the stage a job is at comes in from the stage before (from the one after when a failure sent it back); transform and opacity only, once, when a record moved it while the person watched (`motion.ts` `moved`); never for a planned handoff, a first look, the same record read again, a hidden window, or the first read after the window came back; with reduced motion it is where it is from the first frame |
| `.chip` (shared) | `--motion-press`, standard | a button presses |
| `.tabs [role="tab"]::after`, `.graph-node::after` | `--motion-fast`, standard | the mark of the chosen tab or domain: drawn in each, shown by its opacity |
| `.task`, `.graph-line`, `.fold > summary::before` | `--motion-fast` | a task answers the pointer, the chosen domain's imports light up, a folded part's arrow turns; its content is there at once |

Only opacity, transform and colour change over time: no shadow, size or place, no `will-change`, and no
transition that makes a new state wait for the old one. `ui/test/design.test.ts` refuses the rest, and
`e2e/revision2.spec.ts` checks that nothing moves at rest. The command palette, a policy's progress bar and
Escape have no motion: they are used often, or say a count.

No keyframes, no `animation`, no loop, no timer for motion. The window's timers are data refreshes
(the queue, a sign-in, an update's progress), one wait for the next recorded expiry (`deadline.ts`, #223) and a toast's dismissal (`feedback.ts`), each cleared
by its owner. Overlays are native `<dialog>` elements: they need no inline style and no motion. Reduced motion, from the
system or from Settings › Appearance, collapses every token at once.

Each screen brings its own scroller (`.content-scroll` in `App.vue`), which goes with it. A scroller shared
by the screens keeps in WebKit what it drew for a long list, about 10 MiB a visit
([measured](../reports/studio-perf-001.md#the-memory-of-changing-screens), #211).

## Checks

```sh
cd apps/desktop
bun run check:types && bun run test:ui   # presentation tables, flows, the design rules over the window's sources
bun run test:e2e                         # WebKit and Chromium: CSP, axe in both themes, keyboard, reduced motion, the smallest window
```

`ui/test/design.test.ts` runs the website's `check:design` rules over the window's sources, with
the window's timer owners and signal owner as options, and adds its own: no keyframes, every named
transition defined, the reduce-motion collapse covering every token. `ui/test/actors.test.ts`,
`ui/test/actorComponents.test.ts` and `ui/test/choreographyR1.test.ts` hold the actor tables, the
handoffs and what moves when; `e2e/choreography.spec.ts` checks the same in both engines, and measures
the thing passed travelling its line. On demand only:
`e2e/capture.spec.ts` (every screen, both themes, two window sizes), `e2e/measure.spec.ts` and
`ui/test/render.measure.test.ts` (costs; [desktop UX 002](../reports/desktop-ux-002.md#measurements)).
