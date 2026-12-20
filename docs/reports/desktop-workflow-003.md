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
updater matrix, the references), pulled and verified by SHA-256. No revision was posted. The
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
| `bun run check:types`, `bun run test:ui` | clean; 194 pass (2 on-demand measurements skipped) |
| `bun run test:native` (`cargo test --locked`), `cargo clippy --all-targets`, `cargo fmt` | 94 pass, including the 0.1.3 crash reproduction; no warning |
| `bun run test:e2e` (WebKit and Chromium: CSP, axe WCAG 2.1 AA in both themes on every screen including the new ones, keyboard, switch alignment and 44 px rows, no overflow at 1280×800, 1024×768, 800×600, 760×560, reduced motion) | 158 pass (captures and measurements skipped: on demand) |
| `bun test --isolate tests/release/desktopRelease.test.ts tests/ci` | 189 pass |
| `bun run validate`, `bun run test`, pre-commit hygiene, security and architecture | pass |

## Known limitations

- **No packaged update was performed.** A real 0.1.4 → 0.1.5 update needs a candidate signed with
  the owner's updater key and served by the feed; neither exists before the owner approves the
  release. The crash's root cause is shown by its symbolicated report and reproduced by test; the
  update itself is exercised by the scripted state machine and the plugin's own verification.
  After release, the owner can confirm it: open 0.1.3 or 0.1.4, let the automatic check (which
  never crashed) offer 0.1.5, install it, then choose **Check for updates** in 0.1.5.
- **Measurements are of one machine** (Apple M2 Pro, macOS 26.5.1), not a reference fleet; the
  spec's targets are compared where measured and not claimed where not.
- **The engine still answers one request at a time.** A doctor still delays a read sent during
  it; the window now sends far fewer of both. A second engine lane for slow repository reads would
  remove the wait entirely and is left for a decision (it doubles the engine's memory).
- **Not run**: VoiceOver on screen, 125/150 % display scaling and macOS text scaling (the e2e
  suite covers axe in both themes, the keyboard, reduced motion and four window sizes); the
  blind reviews are recorded in the pull request.
