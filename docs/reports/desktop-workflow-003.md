# Desktop workflow 003: a workflow workspace, compact settings, a faster window and the update crash (issue #201)

Comforge Dispatcher Desktop 0.1.3 ended when the person chose **Check for updates**, felt slow,
and showed settings as one long form and repositories with their raw paths. This initiative found
the crash's root cause in the native code, measured where the time went, and rebuilt the window
around what the dispatcher records: Overview, Workflows, Executions, Repositories and Settings,
with each job shown as its execution, stage by stage. Nothing in it decides anything the engine
did not decide before, adds a command, a permission or a network destination, or acts without the
native confirmation that already guards every authority change.

Specification: issue #201 (digest `ab1e64b6…`) and its
six input artifacts (three conceptual SVG mockups, the interaction contract, the performance and
updater matrix, the references), pulled and verified by SHA-256. The owner's revisions R1–R15 followed on the same pull request
(below); from R14 the application is called Comforge Studio. The
owner's two screenshots of 0.1.3 (Notifications, Repositories) were problem evidence in the
requesting conversation and are not in this repository.

## Baseline

| What | State on 2026-12-20 | Evidence |
|---|---|---|
| `main` | `2905c942`, the merge of #202 (desktop 0.1.4 prepared, its release run waiting) | `git log`; the desktop release run of `2905c942` |
| Published desktop | 0.1.0–0.1.3 (pre-releases); 0.1.3 from `4384cc92` | `gh release list` |
| Installed on the audit machine | 0.1.3, ad hoc signed | the bundle's `Info.plist`; `codesign -dv` |
| Related work | #192 (design system, #197), #190 (#193, updater and release), #198 (#200, permissions): all merged; this initiative builds on them and adds no competing shell or component library | `gh issue view`, `gh pr view` |

## The update crash

**Observed.** A crash report of 0.1.3 on the audit machine (`comforge-desktop-2026-12-20-085847.ips`,
macOS 26.5.1, arm64, launched from the disk image): `EXC_CRASH (SIGABRT)`, `abort() called`, on a
`tokio-rt-worker` thread, 78 s after launch.

**Symbolicated.** The release binary is stripped. `desktop/v0.1.3` was rebuilt with the same
toolchain (1.99.1), the same profile and ad hoc mode, without stripping; its `__text` is 816 bytes
smaller than the shipped one, so leaf frames are approximate, but the call chain is not: a window
command's task (`InvokeResolver::respond_async_serialized` on the runtime) → `update::Updates::check`
→ the updater plugin source → `core::panicking` → `rust_abort`.

**Root cause.** The window's commands are `#[tauri::command(async)]`: Tauri runs a synchronous
command's body inside a task on its tokio runtime (`tauri-macros` 2.8.1, `body_async`).
`PluginUpdates::check` and `download` called `tauri::async_runtime::block_on` there, which panics
("Cannot start a runtime from within a runtime"), and `[profile.release] panic = "abort"` turns
that into an abort. The automatic check never crashed: it runs on a plain thread. 0.1.4 has the
same code.

**Fix.** `settle` (in `main.rs`, the Tauri runtime's one declared owner) runs each updater future to completion on a short-lived thread of its own,
outside every runtime, and hands download progress back over a channel. Its tests reproduce
0.1.3's panic with the old call inside a command task and pass with the new one, on a plain thread
and inside a command. Verification, the order of operations and every refusal are unchanged.
Because an abort leaves no message, a panic hook now writes a sanitized record (`crashlog.rs`) that
the next start shows once and the diagnostics export includes ([decision 0015](../decisions/0015-dispatcher-desktop.md#amendment-201-the-updaters-threads-a-crash-record-and-a-workflow-view)).

### Updater fault matrix

| Case | Expected | Evidence |
|---|---|---|
| No update | current, quiet | `update.rs` tests |
| Offline, malformed feed | an actionable error, nothing changed, a later check recovers | `update.rs` tests; `update_error` mapping |
| Older, equal or pre-release version | refused, nothing downloaded | `update.rs` tests |
| Invalid signature | refused, never installed, no unsigned fallback | `update.rs` tests (plugin verifies at download and at install) |
| Wrong platform | not offered (`update-unsupported-target`) | `update_error` mapping |
| Repeated clicks, overlapping checks | one operation | `update.rs` tests |
| Dispatcher listening or a job running | deferred, the package kept | `update.rs` tests; `app/updates.rs` |
| Failed installation | the previous application kept, the next start says the update did not apply | `update.rs` tests |
| The window's check inside a command task | no abort | `settle` tests (the 0.1.3 reproduction) |
| A real packaged 0.1.4 → 0.1.5 update | **not run**: it needs the owner's signing key and a published feed; see Known limitations | — |

## Where the time went

**The engine answers one request at a time.** Measured on the bundled engine of this branch,
on the audit machine, against the person's own configuration (`engine-latency.ts`, 20 calls each,
read-only):

| Request | p50 | p95 |
|---|---|---|
| `configRead` | 0.4 ms | 8.5 ms |
| `status` | 6.4 ms | 32.1 ms |
| `events` (200) | 1.8 ms | 3.2 ms |
| a repository's offline doctor | 489 ms | 816 ms |
| `status` sent while a doctor runs | **489 ms** (alone: 6.8 ms) | 603 ms (max) |

Every visit to Repositories ran a doctor for each repository at once, and every four-second
refresh read the runtime, the queue, the events, the configuration and the update state again.
A screen's read sent while a doctor ran waited behind it. The window's own rendering was not the
cost: an idle minute caused no DOM change.

**Fixed.** The configuration and the update state are read at start, after the window's own
writes, when a screen asks, and otherwise once a minute (on every refresh while Settings shows
updates or an operation runs). An unchanged answer is not assigned. Repository descriptions are
kept in the store with their time, shown at once, and re-read after a minute or on request, one
repository at a time.

## What was built

- **Native** (`src-tauri/src`): `settle` and `crashlog.rs` (above); `bootstrap.lastCrash`.
  No new command or permission.
- **Executions** (`ui/execution.ts`, `components/ExecutionMap.vue`): a job's stages with state,
  summary, exact reason, next step and source; attempts as branches; replaces the lifecycle rail.
- **Workflows** (`views/WorkflowsView.vue`, `workflowView`): the lifecycle template per
  repository with what decides each stage, the repository's configured facts and the jobs at each
  stage.
- **Shell**: Overview, Workflows, Executions, Repositories, Settings; Knowledge in the palette and
  Governance; a top bar of three separate facts (the dispatcher's state, a late heartbeat, the
  window's last read).
- **Settings** (`PreferenceRow`, `ChoiceControl`): four tabs of compact rows, switches saved when
  changed, notifications grouped by what needs you.
- **Repositories**: compact rows with readiness (`readiness`) and one next step; a repository
  opens on Overview (trusted baseline against local draft); paths and heads under Advanced; tabs
  Overview, Permissions, Governance, Automation.
- **Release**: 0.1.5 in `package.json`, `tauri.conf.json`, `Cargo.toml` and its lock entry;
  `release.json` and the changelog.

### Design decisions

| Question | Decision | Why |
|---|---|---|
| Vue Flow or a canvas library | **not used** | a job has at most nine stages and a short list of attempts; Vue Flow positions nodes with inline styles, which the window's content security policy refuses, and adds pan, zoom and drag that a read-only projection does not need. One ordered list styled as a map is its own accessible linear fallback |
| Pan and zoom-to-fit | not needed | the map fits the sheet at every supported width and stacks below 46 rem |
| Drag-and-drop, editing stages | not offered | the stages are the dispatcher's; the window never draws or reorders them |
| Switch or checkbox | a switch for each on/off preference; checkboxes stay for multi-selection | the spec's control rules |
| Saving preferences | when changed, shown as saved | the native side answers in milliseconds; a refused save keeps what was shown and says so |

## Evidence

Labels: **fixture** is the synthetic preview (the recording fake bridge, no engine, no GitHub);
**engine** is the bundled engine on this machine with the person's own configuration, read-only;
**packaged** is an unsigned local bundle.

| Evidence | Kind | Where |
|---|---|---|
| Before: Overview, a blocked job, a repository, Settings, updates, light and dark (10) | fixture, at `2905c942` | attached to the pull request |
| After: the same screens plus Workflows, Repositories, Notifications, a running job (18) | fixture, at the pull request's head | attached to the pull request |
| The crash report and its symbolication | the audit machine | summarized above; the report itself stays on the machine (it names local paths) |
| Input artifacts of this issue: 6 pulled and verified | issue #201 | `comforge artifacts pull --issue 201` |

## Measurements

**Window** (`ui/test/load.measure.test.ts`, happy-dom, fixture, 50 jobs, one idle minute;
three runs each; medians):

| | before (`2905c942`) | after |
|---|---|---|
| Native calls per idle minute | 75 | 47 |
| … of which configuration and update state | 30 | 2 |
| DOM mutations per idle minute | 0 | 2 (the "Read" time, once a minute) |

**Packaged application** (unsigned local bundles of `2905c942` and of this branch, launched from
their build folders against the person's own configuration, read-only, no runtime started; five
alternating runs each, the window in front on Overview). "Engine spawn" is launch until the
native side started the verified engine; CPU is the application process and the engine over 60 s
after a 20 s settle; memory excludes WebKit's own processes, which the system parents elsewhere.

| | before: runs | before: median | after: runs | after: median |
|---|---|---|---|---|
| Engine spawn, ms | 2 199 · 886 · 870 · 917 · 994 | 917 | 1 838 · 779 · 762 · 972 · 971 | 971 |
| CPU over 60 s idle, s | 2.73 · 0.77 · 2.28 · 0.75 · 2.12 | 2.12 | 4.86 · 0.83 · 0.86 · 2.52 · 2.40 | 2.40 |
| Resident memory, MiB | 134 · 120 · 141 · 141 · 144 | 141 | 156 · 113 · 140 · 131 · 108 | 131 |

No difference is claimed: the spread between runs of the same build is larger than the change.
The runs fall into two groups (about 0.8 s and about 2.3 s of CPU), which the automatic update
check 45 s after launch, inside the window, would explain; it was not isolated. Against the
spec's proposed targets: cold start to engine spawn is under 2 s after the first launch; idle CPU
under 1 % of a core is **not shown** by these runs (0.75–4.86 s over 60 s, 1.3–8 %); the
window's feedback, cached navigation and cached repository list are measured in the fixture
(route change p50 26–29 ms; a known repository is shown on the first render, before any
read), not in the packaged window, whose timing needs an Accessibility grant this
session did not have.

**Window, route changes** (the same fixture runs, p50 / p95 ms, three runs each on a quiet
machine): before 28–30 / 38–58; after 26–29 / 36–51. The same; no change is claimed.

## Revision (R1–R10)

After the first delivery (head `27721829`), the owner's review asked for ten changes in the same
pull request, with 0.1.4's release record and the 0.1.5 release: a packaged update rehearsal
(R1), the engine's head-of-line blocking removed (R2), an execution that fails honest (R3), a
crash record of allowlisted facts (R4), a visual Workflows lane (R5), the execution near the top
(R6), accessibility and release evidence (R7), and agent identities with truthful states and
handoffs (R8–R10). Their design inputs (two mockups, an acceptance matrix, four avatar artifacts)
were pulled and verified by SHA-256.

### R1: the update, rehearsed with packaged builds

`scripts/update-rehearsal.ts` builds packaged applications with a throwaway key pair, serves an
update feed on the build machine, and drives the installed copy through `--update-check` and
`--update-install`. In this revision those two now run inside a task on Tauri's runtime, the
window's own execution context, where 0.1.3 aborted; `--from` builds the installed copy from
another source tree; a truncated download joined the cases.

| Rehearsal | Installed → offered | Cases | Result |
|---|---|---|---|
| From 0.1.4's own source (`git archive 2905c942`) to this candidate | 0.1.4 → 0.1.5 | 14 | all pass |
| This candidate to a next patch version (the fixed check, download and install in the window's context) | 0.1.5 → 0.1.6 | 14 | all pass |

The cases, in each run: the feed offers this version (nothing to do); an older one (never a
downgrade); a newer one (a check reports it, installs nothing); the archive changed after signing,
cut off halfway, signed with another key, or a newer version paired with an older signature (each
refused, nothing changed); a feed that is not a feed, unavailable, or naming no release yet
(nothing changed); the dispatcher holding the profile (deferred); then the installation (the new
version, its code signature intact, its engine verified), the profile's files byte for byte as
before, and a further check with nothing to do. Update archive: 31.9 MB.

Not covered by the rehearsal: the owner's real key and the public feed (only a published release
has them), two installations started at once from two processes (one process serializes its
operations, tested in `update.rs`), and the credential store (an update never touches it: the
updater replaces the bundle only, and the profile check shows the configuration untouched).

**A second occurrence.** At 14:33 the same day, the installed 0.1.3 aborted again with the same
signature (`SIGABRT`, `abort()` on a `tokio-rt-worker`, binary `d435dfc4`).

**Recovery for installed versions.** The terminal path (`--update-check`, `--update-install`)
never ran inside the runtime in 0.1.3 or 0.1.4: run against the production feed from the
published, checksum-verified 0.1.3 and 0.1.4 archives, it answers `current` and exits 0 (the feed
names nothing newer until a record is merged). The guide's [recovery](../guides/dispatcher-desktop.md#recover-from-the-update-crash)
gives it, the automatic check (which never crashed) and the checksum-verified disk image. The crash
is fixed in this code and in packaged rehearsal builds; it is **not** shown fixed in the released
production build until 0.1.5 is published and installed (see Known limitations).

### R2: a read lane

The window's pacing reduced how often reads queued behind a doctor; it did not remove the
queueing. A second engine process (the read lane) now answers only reads that write nothing
(`engine::READ_LANE`); every change, plan, apply, configuration and knowledge operation and the
queue's own reads stay on the one authority lane, in order ([decision 0015](../decisions/0015-dispatcher-desktop.md#amendment-201-the-updaters-threads-a-crash-record-and-a-workflow-view)).

Measured on this machine with the bundled engine (`lanes.ts`: seeded engine states; repository
doctors running back to back on two real checkouts; `status` and `events` reads, 30 each, p50 /
p95 ms):

| Events | Alone | One lane, doctors running (before) | Two lanes, doctors running (after) | Doctor p50 (one / two lanes) |
|---|---|---|---|---|
| 0 | 0.3 / 0.4 | 190 / 373 | 0.3 / 0.6 | 177 / 186 |
| ~100 | 4.5 / 5.9 | 193 / 365 | 5.3 / 6.9 | 176 / 207 |
| ~1000 | 5.1 / 7.8 | 295 / 380 | 5.3 / 6.1 | 181 / 187 |

The read lane is a second engine process: about 66 MiB resident when idle (three samples), started
only when a read-lane request is first made, and ended with the authority lane.

**The window's cost after the revision** (`load.measure.test.ts`, fixture, 50 jobs, three runs):
native calls per idle minute 47 and idle DOM changes 2, as before the revision; a route change
34–41 ms p50 and 50–67 ms p95, against 26–29 / 36–51 before it. The difference is the agents'
faces (one inline SVG per list row) and the longer job page; it is a cost, still under the 100 ms
target for a cached screen, and is reported rather than hidden.

### R3: an execution that fails honest

Attempts are read against `@comforge/dispatch`'s `Attempt`: `started: false` is "Not launched";
`launching` is uncertain; `running` is "Running" only while the job is active; cancelled, timed
out and a provider failure are their own states; the agent's own outcome decides "Finished its
work" (`completed`) or "Agent blocked" (`blocked`); an unknown outcome, an exit without an outcome
and an older record without phase or exit are unknown. The agent stage is done only when the job
moved past it; checks are done only when passing, complete, not stale and about the delivered
head; a job past authorization whose record no longer shows it is "Unknown", not "Needs you".
Truth-table tests cover each recorded ending, an old record, stale and mismatched CI, a stop
before launch and events out of order.

### R4: the crash record

The record keeps a category chosen from a fixed list by the panic's shape (never its text), the
crate-relative location, the version and the time; no message or thread name. It is created
exclusively with mode 0600 (a link at its name is removed, not followed), read only as a small
regular file, once. Adversarial tests: a bare token, key=value secrets, a name, a path with
spaces, an issue title, control characters, an injected record and a planted link.

### R5, R6, R8–R10: the workspace

- **Workflows** is a lane of stages (one short label and a count each) over one inspector: who
  decides, the configured facts, the jobs and their agents, the explanation under disclosure.
- **The job** puts its current agent, a short blocker card (with **Review permissions** for a
  refusal before launch) and the execution map first; GitHub evidence and the technical event
  timeline are under disclosures.
- **Agents** (`agents.ts`, `AgentAvatar`, `AgentIdentity`): one original robot silhouette; the
  accent is the runner's identity, the badge and the words the recorded state; eyes lit only for
  an observed activity, with one transition on a recorded change and no loop (the window's motion
  rule; the contract allowed a finite or slow pulse, and none was needed). Shown on Overview and
  Executions rows, the job, the inspector's attempt history (one face per attempt, a handoff only
  where a later attempt names another runner), Workflows, Activity and the allowed agents under
  Permissions. Nothing says an agent is installed, online or using a model; a configured runner is
  labelled as configured.

### R7: accessibility and release

Added to the e2e suite: axe (WCAG 2.1 AA) in both themes on every new screen, text at 125 % and
150 % with no horizontal overflow and no clipped control, 800×600 and the smallest window, no lit
agent for a job blocked before launch, no running animation, the lane's and the map's keyboard.
**Not run**: VoiceOver on screen and macOS display scaling (they need an interactive session this
work did not have); the e2e checks stand in and are named as such.

**Found by the suite: a palette race.** About one full run in three failed the command palette's
keyboard test. The browser fires a dialog's close event in a later task, so a Cmd+K right after
Escape either opened nothing or reopened the palette only for the stale close event to close it;
the next Enter then went to the "Go to" button. Fixed in the product (a close event that arrives
while the dialog is open is ignored, and Cmd+K decides from the dialog itself); the test now passes
60 of 60 under parallel load in Chromium and 20 of 20 in WebKit.

0.1.4's release record (`releases/desktop/0.1.4.json`, byte for byte from the release, every
hash verified against its assets) travels in this pull request, so merging it puts 0.1.4 on the
website and in the feed; 0.1.5 is released by the existing protected automation after the merge.

## Revision (R11–R13): visual first, one action system

After the second delivery (head `afd4c6a3`), the owner asked for fewer visible words on the main
screens, a visual lifecycle, and one icon-led action system, in the same pull request. Four design
inputs were pulled and verified.

**Visible words** (`words.ts`: the words of the workspace sheet's visible text, closed disclosures
not counted; the same synthetic data, 1280×800, light theme; before = `afd4c6a3`):

| Screen | Before | After | Change |
|---|---|---|---|
| Overview | 92 | 47 | −49 % |
| Workflows | 128 | 71 | −45 % |
| Executions | 86 | 40 | −53 % |
| A blocked job | 207 | 117 | −43 % |
| A running job | 118 | 81 | −31 % |

How: a row says the reason only where its status cannot (a stop, a question), and names a runner
only when recorded; the lane's boxes hold a glyph, a short name and one state; the inspector keeps
reason, source and time as facts and does not repeat the job card's sentence; a stopped job's card
leads with the recorded reason, and the specific finding replaces the generic next step; leads
that restated the heading went. **The exception** is the running job (−31 %): what remains is its
header, eight short stage labels, a one-line card, the source and two disclosure titles. Nothing
that is a reason, a warning, an authority or a consequence was removed: the retry line still says
the system dialog shows where it resumes and whether it uses a launch.

**Workflows and executions** share one `StageLane`: equal boxes, all in one row when they fit
(1280×800), four per row otherwise (1024×768), one column when narrow; selection a ring, state the
box's edge and its words. The Workflows inspector shows the stage's executions with their agents
and the configured facts as a `FactGroup` (agent, allowed, policy, TDD, research, CI and review
follow-up, who decides), each from the configuration and marked "(default)" where it is not set.
A runner known only from the configuration has a neutral face and is labelled configured.

**Actions.** Every button carries a glyph from the icon registry and a short verb; 49 labels lost
a trailing ellipsis (none kept a label-only confirmation: the handlers and their system dialogs are
unchanged), "Open pull request" is **Open PR**, "New" is **New spec**, GitHub is a quiet labelled
button, cancel and remove are red with a glyph. The gallery shows the system. An e2e test fails on
any visible button label that ends in an ellipsis and checks the glyphs of the main actions.

Captures at 1280×800, 1024×768 and 800×600 in both themes, before and after, are attached to the
pull request (synthetic data). Calls per idle minute and idle redraws are unchanged.

## Revision (R14–R15): Comforge Studio, and motion

After the third delivery (head `aa71a169`), the owner asked for a product name and for motion that
follows what happens, in the same pull request. The design brief and storyboard were pulled and
verified.

### R14: the name

The application is **Comforge Studio** from 0.1.5, a developer preview; the dispatcher is the
engine inside it and keeps its name, as do the CLI, the packages, every command, the configuration,
the event schema, the ledger and the download file names (`comforge-dispatcher-…`). Changed: the
window title, the top bar, the tray, notifications, the install and secret prompts, the bundle and
Linux package name, the release workflow's titles and notes, the website's page, the guide, the
READMEs, the changelog and the release intent. A notarized build has no signing badge, so it is
labelled **Preview**; every other build already says "Developer preview" or "Unsigned preview".
The website names each captured release as it shipped: its captures are still of 0.1.4, so they
say "Comforge Dispatcher Desktop 0.1.4".

**Kept, so that nothing is lost or trusted anew:** the bundle identifier `dev.comforge.dispatcher`,
and with it the preferences, the profile lock, the stored secrets (keyed by the identifier), the
update key and the feed. On macOS an update replaces the bundle where it is, so an installation
updated from 0.1.3 or 0.1.4 keeps the location `/Applications/Comforge Dispatcher.app` with the new
name inside; the disk image installs `Comforge Studio.app`. The guide says to keep one. On Linux
the `comforge-studio` package declares that it replaces, conflicts with and provides
`comforge-dispatcher`, so `apt` swaps them rather than installing two. The Linux package is built in
CI, not here.

**Rehearsed with packaged builds** (`update-rehearsal.ts`: a throwaway key, a feed on this machine,
the installed copy driven through `--update-check` and `--update-install` in the runtime's own
context). A new case checks the replaced bundle: the same path and identifier, the new name inside,
and exactly one application in the folder.

| Installed → offered | Cases | Result |
|---|---|---|
| 0.1.3 (its own source) → 0.1.5 | 15 | 15 pass |
| 0.1.4 (its own source) → 0.1.5 | 15 | 15 pass |
| 0.1.5 → 0.1.6 (this tree, the next number) | 15 | 15 pass |

In each: nothing newer, an older version, a check that installs nothing, a changed, a cut-off and
a foreign-signed archive, a newer number with another version's signature, a feed that is not a
feed, no feed, a feed that names no release, the dispatcher running (deferred), the installation
(the new version, an intact signature, a verified engine), the bundle replaced in place (the old
path, the same identifier, "Comforge Studio" inside, one application), the profile byte for byte,
and the same check again.

The first run failed for reasons in the rehearsal, not the updater. A bundle from an earlier build
(`Comforge Dispatcher.app`, 0.1.6, another throwaway key) was still in the build folder next to
`Comforge Studio.app`, and the script took the first one it found. One case also offered the
installed version + 2, which from 0.1.3 is the candidate itself, so it was a genuine offer. The
script now empties the folder before each build and offers a version above the candidate.

### R15: motion

Motion marks a change the record made, on the website's tokens (160 ms feedback, 240 ms state):

- **State and selection.** A lane box's state words cross-fade when its state changes, and its edge
  and connector shift colour. A chosen stage's inspector, a Settings or repository tab and a new
  screen rise 3–4 px into place; the old one leaves at once, so a quick second choice is never
  queued behind the first.
- **Arrivals.** A new attempt slides into the list, and the palette and the activity sheet fade
  and rise in from their start state.
- **Faces.** An agent's face looks up for a question or an approval and is alarmed for a block or a
  failure, from the recorded state only (`expressionOf`, a truth table in the tests). An uncertain,
  stale or unknown outcome keeps the neutral face, as the avatar contract asks.

Nothing loops and there are no keyframes; the design test fails on either, and on a transition
name that is not defined. With reduced motion (system or application) every duration is 0.01 ms.
The motion spec (`DESKTOP_MOTION=<dir>`) records bursts of eight frames for each scene:

- navigation to Workflows, Executions and back;
- a job progressing through verification, delivery and a ready pull request;
- a question, then a failure and a retry;
- the palette and the activity sheet.

Bursts and videos, before (`aa71a169` plus the rename) and after, are attached to the pull request
(synthetic data, Chromium, 1280×800).

**Cost** (`render.measure.test.ts`, the same fixtures, 15 runs each; before = `aa71a169`, p50 /
p95 ms): first render 124 / 190 → 125 / 193; the jobs list 44 / 59 → 50 / 80; a job's page 12 / 16
→ 15 / 20; a refresh that changes nothing 1.6 / 4.5 → 1.7 / 4.7; one changed job 9.9 / 15.8 →
10.0 / 13.0. The rendered nodes are the same (2,161 and 2,060). An unchanged refresh starts no
transition: the keys only change when a state or a selection does.

## Independent review

Two reviewers read the change without this initiative's reasoning: one for UX and accessibility,
one for security, correctness and performance (static reading of the code; no screen reader, no
contrast tool). Every high and medium finding was fixed in the pull request:

| Finding | Severity | Resolution |
|---|---|---|
| A segmented choice disabled itself during its save, so keyboard focus fell to the page | high | not disabled; focus follows the chosen option |
| Download progress was a live region that changed every second | medium | not live; the status pill announces the phase |
| The top bar's Update did nothing while Settings was already open | medium | the route's tab is part of the screen's key |
| A button that switches a repository's tab removed itself and dropped focus | medium | focus moves to the tab |
| "Trusted baseline: not verified" before anything was read | medium | "not read yet" or "unknown" |
| A failed configuration read after a write was treated as fresh for a minute | medium | read again on the next refresh |
| Refresh while a repository was being read was ignored; a write did not invalidate descriptions | medium | read once more afterwards; a write invalidates them |
| A job cancelled at a reached stage was not marked where it stopped | medium | marked "Stopped here" |
| The crash record kept single-slash words and parts of paths with spaces | medium | every word with a separator is replaced; the header says what the record does not prove |
| "The dispatcher takes authorized work" whatever its state; "Ready · a blocker remains" | low–medium | conditional wording; "Set up · a blocker remains" |
| An authorized job waiting to start read "In progress" | low–medium | "Waiting" |
| Attempts read twice; release notes not scrollable by keyboard; forced colours | low–medium | fixed |
| The crash file read without a bound | low | at most 8 KiB, always removed |

Recorded and not changed: a blocked command could in principle starve the runtime that an update
download needs (it would take as many simultaneous blocking commands as there are workers); the
crash file follows a link an attacker running as the same user could plant (that user can already
write the application's configuration); two simultaneous panics may leave an unreadable record
(the next start then says nothing); `aria-orientation` stays horizontal when the stages stack
(arrows in both directions work); a late heartbeat is visible but not announced (as the status
strip's contract says: it is not news, and the dispatcher's state is); inactive tabs name panels
that are not rendered (tolerated by the pattern); a discovered job's authorization stage reads as
waiting for approval, which is what it needs.

## Verification

| Check | Result |
|---|---|
| `bun run test:engine` (routes, host, refusals, release scripts) | 64 pass |
| `bun run check:types`, `bun run test:ui` | clean; 225 pass (2 on-demand measurements skipped) |
| `bun run test:native` (`cargo test --locked`), `cargo clippy --all-targets`, `cargo fmt` | 97 pass, including the 0.1.3 crash reproduction; no warning |
| `bun run test:e2e` (WebKit and Chromium: CSP, axe WCAG 2.1 AA in both themes on every screen including the new ones, keyboard, switch alignment and 44 px rows, no overflow at 1280×800, 1024×768, 800×600, 760×560, reduced motion) | 166 pass (captures, motion and measurements skipped: on demand) |
| `bun test --isolate tests/release/desktopRelease.test.ts tests/ci` | 189 pass |
| Packaged update rehearsal: 0.1.3 → 0.1.5, 0.1.4 → 0.1.5, 0.1.5 → 0.1.6 | 15 of 15 each |
| Website: `vitest`, `tests/e2e/desktop.spec.ts` | 268 pass; 6 pass |
| `bun run validate`, `bun run test`, pre-commit hygiene, security and architecture | pass |

## Known limitations

- **The production update is not yet observed.** The packaged rehearsal uses a throwaway key and
  a feed on the build machine, as the owner's key and the public feed exist only for a published
  release. After 0.1.5 is published: from 0.1.3 or 0.1.4, let the automatic check (or the terminal
  path) install 0.1.5, then choose **Check for updates** in 0.1.5, and record the result here. Until
  then the crash is fixed in code and in rehearsal builds, not shown fixed in production.
- **The rename on a real installation** is rehearsed, not observed: the first update from a
  published 0.1.3 or 0.1.4 to the published 0.1.5 will be the first. The Linux package's
  replacement of `comforge-dispatcher` is declared in its control data and built in CI; it was not
  installed over an older package here.
- **Measurements are of one machine** (Apple M2 Pro, macOS 26.5.1), not a reference fleet; the
  spec's targets are compared where measured and not claimed where not.
- **Not run**: VoiceOver on screen and macOS display scaling; the e2e suite covers axe in both
  themes, the keyboard, reduced motion, text at 125 and 150 % and five window sizes.
