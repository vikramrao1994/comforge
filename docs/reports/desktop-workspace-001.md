# Desktop workspace 001: from a supervision window to a small engineering workspace (issue #196)

Comforge Dispatcher Desktop 0.1.2 supervised the dispatcher well. It did not let a developer write
a specification, search what the repositories had decided, or learn about something that needed
them without watching the window. This initiative first audited the application against its
source and its pinned engine, then built the parts the audit showed were possible with the
engine's existing, published commands. The application can now write, review and publish a
specification with attachments, search committed knowledge and cite it, and say what needs the
person through toasts, an activity history and system notifications. Nothing in it decides
anything the engine did not decide before, and every write is still confirmed in a system dialog.

Specification: issue #196 (digest `95a96a05…`), its revision 1 (audit first, then implement in
the same pull request, release as 0.1.3) and revision 2 (one feedback and notification system),
both confirmed in scope by the owner before work began ("execute 196 and all its revisions"),
and its six input artifacts (one superseded by the scope v2 artifact and withheld by the pull).

## Baseline

| What | State on 2026-12-20 | Evidence |
|---|---|---|
| `main` | `e5b09982`, the merge of #195 | `git log`; the initiative's base |
| #195 (0.1.2, the redesigned window) | merged 2026-12-19 22:54 UTC at head `d0cb1ca6` | `gh pr view 195` |
| Published releases | 0.1.0, 0.1.1 and 0.1.2, pre-releases (`desktop/v0.1.0`, `v0.1.1`, `v0.1.2`); 0.1.2 was published during this work from `e5b09982` | `gh release list`; `releases/desktop/0.1.2.json` (#197) |
| Installed on the audit machine | 0.1.0 | the bundle's `Info.plist` |
| Pinned engine | `@comforge/cli` 0.26.0, `dispatch` 0.6.0, `knowledge` 0.1.2, `validation` 0.7.1, Bun 1.4.1 | `apps/desktop/package.json`; the handshake |

The audit was of `main` at `e5b09982` (0.1.2 as merged). No in-flight difference existed: #195 was
merged before work began. During the work, #197 recorded 0.1.1 and 0.1.2 as published, 0.1.2 from
that same commit; this branch was rebased onto it (release records and a report only, no change to
the application). The before measurements are of a local, unsigned build of `e5b09982`, the
released 0.1.2's source, not of its signed release asset.

## Audit

Severity: **high** blocks a workflow or misleads about a recorded fact; **medium** costs time or
trust; **low** is polish. File and line refer to `e5b09982`.

| # | Finding | Severity | Evidence |
|---|---|---|---|
| A1 | A specification could not be written or published from the application, though the pinned CLI's `spec publish` is a dry run, an idempotent write (ticket and digest) and a read-back. Publishing needed a terminal or another host | high | `apps/desktop/engine/routes.ts` (no route); CLI `commands/governance.js` `publishSpecificationWith` |
| A2 | The lifecycle rail marked the first unrecorded milestone as "now": a running job read "Verification passed · now", a delivering one "Pull request published · now" (the wording #195's captures show) | high | `ui/model.ts:115-131`, `ui/components/LifecycleRail.vue:19` |
| A3 | Repository › Governance search rendered `hit.path` and `hit.heading`, fields the engine's result does not have (`hit.document.path`, `hit.sections[]`): every match was an empty row | high | `ui/views/repository/RepositoryGovernance.vue:241`; `@comforge/knowledge` `SearchHitSchema` |
| A4 | After a native notification, the next four-second refresh moved the window to the notified job, whether or not the person clicked the notification, even mid-answer on another job | medium | native `app/connections.rs:79`, `app/runtime.rs:10`, `ui/store.ts:159` |
| A5 | A notification named the repository and issue by default, on a locked screen too | medium | `app/connections.rs:77` |
| A6 | Every notification category was off by default, so an approval or a question waited unseen unless the person opened Settings first; "finished" had a native category but no control; a pull request waiting for review was never notified | medium | `app/mod.rs` `Prefs::default`; `ui/views/SettingsView.vue:112-114`; `ui/store.ts:203` |
| A7 | No toast or history: an outcome was a page notice that disappeared on navigation. Nuxt UI's toaster was disabled because it styles itself inline and the window's CSP allows no inline style | medium | `ui/App.vue:57-58`; `tauri.conf.json` CSP |
| A8 | Knowledge search existed only inside one repository's Governance tab, one repository at a time, without freshness, citation or a way to read a section; `knowledge get` had no route | medium | `engine/routes.ts:263-277`; `repositories.rs` reads |
| A9 | The CLI's artifact commands need the optional `@comforge/artifacts` package, which the bundled engine did not install: `artifacts attach` would refuse with `artifacts-not-installed` | medium | `apps/desktop/package.json`; CLI `commands/artifacts.js` `loadArtifacts` |
| A10 | No navigation shortcut; four places with no way to reach a job or repository by name | low | `ui/App.vue:20-25` |
| A11 | Reviews and artifacts of a job's issue and pull request were not visible; the CLI has `review list` and `artifacts list` | low | `engine/routes.ts` |

What the audit found already right, and kept: the typed bridge with no generic route; plans bound
to a preview digest and used once (`plans.rs`); native confirmation built from the engine's
answer; secret values never in the window; a lost control recorded as unknown and never resent;
the design rules enforced by `ui/test/design.test.ts`; one owner for colour, type and motion
(the website's stylesheet) with Fira Sans bundled.

**Upstream gaps** (outside this repository's desktop application; not patched in the bundled engine):

- *Artifact writes in owner-grant mode.* `artifacts attach --execute` refuses unless the trusted
  configuration's authorization mode is `operator` ("owner-grant scopes for artifacts are not
  defined yet", CLI 0.26.0 `commands/artifacts.js`). The window says so when the engine refuses.
  A canonical fix is a command-grant scope for `artifacts:attach` in `@comforge/core` and the CLI,
  released and pinned; it is a protocol change for the owner to decide, so it was not made here.
- *Specification types.* The engine knows a ticket, a title and a body. The window's five
  templates are starting text only and say so.
- *Advisory review payload.* `review list` returns reviews loosely; the window shows verdict,
  author, head, staleness and integrity when present and nothing it does not receive.

**Not recommended**, and not built: a generic GitHub client in the window; a second knowledge
index or an embedding provider; a hosted notification service; notifications that act (approve,
answer, retry) from the operating system; a visual architecture map (the pinned engine exposes
no analyzer graph to the application; a map drawn without it would invent edges).

### Information architecture

Task walkthroughs (write a specification, find a decision, react to a blocked job, review a pull
request) over the candidate navigation in the storyboard (Inbox, Jobs, Repositories, Knowledge,
Reviews, History, Settings):

| Candidate area | Decision | Why |
|---|---|---|
| New (global action) | built | the highest-value new task; reachable from every screen and the palette |
| Knowledge | built, a navigation item | a task of its own, across repositories |
| Reviews | **not** a separate area | a review belongs to one job's pull request; shown on the job (A11) |
| History | **not** a separate area | Jobs already lists every job; the bell's activity is the recent history |
| Command palette | built | one keystroke to any screen, repository, job or knowledge search |

### Capability and authority matrix

Read: nothing written anywhere. Plan: a dry run of the engine, remembered natively for 15
minutes and used once. Write: confirmed in a system dialog whose text the native side builds from
the engine's fresh dry run.

| Window action | Native command | Engine route → pinned CLI | Kind and confirmation | Credential | Evidence and recovery | Class |
|---|---|---|---|---|---|---|
| Review a specification | `repository_preview(handle, "spec")` | `specPublishPlan` → `spec publish T --title --body-file` | plan | the repository's trusted `security.credentials` | digest, create / update / replay, grant template | narrow bridge |
| Publish it | `repository_apply(plan, digest, grant?)` | `specPublish` → `… --execute [--grant]` | write; dialog names ticket, target, digest, and that publishing authorizes nothing; a replay is answered without a dialog | same; owner grant in `owner-grant` mode | read back by the CLI; a lost answer is unknown, settled by a fresh dry run (finds the issue by key), never resent | narrow bridge |
| Choose files | `artifact_pick()` | none | the OS dialog; handles only | none | links, folders, empty, >25 MiB, other users' and credential-named files refused; re-checked at use | new native |
| Review attachments | `repository_preview(handle, "artifacts")` | `artifactsPlan` → `artifacts attach --issue N --purpose P FILES` | plan | `artifacts:write` capability | SHA-256 per file, storage provider | narrow bridge |
| Attach | `repository_apply` | `artifactsAttach` → `… --execute` | write; dialog lists files, SHA-256 and who can read the storage | operator mode only (upstream gap) | the exchange replays or reconciles a rerun; unknown → `artifacts list` | narrow bridge |
| Search knowledge | `repository_read(handle, "knowledgeSearch")` | `knowledge search --query --limit [--doc-type] [--sections-per-document]` | read (refreshes the derived index if stale) | none | freshness, indexed head; cite only `current`, `refreshed`, `snapshot` | direct exposure |
| Read a section | `repository_read(handle, "knowledgeGet")` | `knowledge get --path P (--outline \| --section H)` | read | none | bounded by the knowledge contract; repository text shown as text | narrow bridge |
| Add to draft | none (local draft) | none | local | none | path, lines, commit, content id | window only |
| A job's evidence | `repository_read(handle, "artifactsList" \| "reviewList")` | `artifacts list --issue`, `review list PR` | read, on request | the repository's credential | trusted, revoked, expired; stale reviews | direct exposure |
| Notifications | `notify_attention`, `notify_test` | `status` | native, opt-in per category | none | the record must show the category's state; once per job, category and change | existing, narrowed |
| Command palette | none | none | navigation only | none | n/a | window only |

Comparison with #154 (the Knowledge Explorer MCP App) and the review dashboard: both are other
hosts of the same `@comforge/knowledge` retrieval and the same review protocol. The window
reuses the contracts (the CLI's commands and result shapes, the freshness and citation rules),
not their user-interface code: an MCP App runs in its host's sandbox and the dashboard in the
website, and importing either would bring their runtime into a window whose CSP and bridge allow
neither.

## What was built

All in `apps/desktop`; the engine stays the published release ([decision 0015](../decisions/0015-dispatcher-desktop.md#amendment-196-specifications-artifacts-knowledge-and-notifications)).

- **Engine routes** (`engine/routes.ts`): `specPublishPlan`, `specPublish`, `artifactsPlan`,
  `artifactsAttach`, `artifactsList`, `knowledgeGet`, `reviewList`, and document-kind filters on
  `knowledgeSearch`. A specification's body reaches the CLI as a private file the host writes and
  removes (`engine/host.ts`), like a grant. One-line values that could read as options are refused.
- **Pin**: `@comforge/artifacts` 0.2.1 (published) in the bundled engine, covered by its integrity
  manifest (A9).
- **Native** (`src-tauri/src`): plan kinds `spec` and `artifacts` with their own confirmations;
  `artifact_pick` with picked-file handles (`plans.rs`); notifications that say nothing on a
  locked screen by default, follow the record, are not shown while the window is in front, and
  open their job only when the window is brought to the front (A4–A6); a test notification;
  update and runtime-stopped notifications from native state.
- **Window** (`ui/`): New specification (`views/SpecView.vue`, `spec.ts`), Knowledge
  (`views/KnowledgeView.vue`), the feedback service and its toasts (`feedback.ts`,
  `components/ToastStack.vue`), the activity projection and sheet (`activity.ts`,
  `components/ActivityPanel.vue`), the command palette (`commands.ts`,
  `components/CommandPalette.vue`), a safe Markdown preview (`markdown.ts`,
  `components/MarkdownView.vue`), Settings › Notifications, a job's evidence
  (`views/job/JobEvidence.vue`), and the lifecycle rail's wording (A2).
- **Release**: version 0.1.3 in `package.json`, `tauri.conf.json`, `Cargo.toml` and its lock
  entry; `release.json` and the changelog section.

### The notification and state routing

| Event | Surface | Lifetime | Source of truth |
|---|---|---|---|
| Approval required, question, blocked, failed, outcome unknown | inbox row (until the record changes) + toast (coalesced per refresh) + activity + system notification (on by default) | as long as the record says so | the journal, newly read by event id |
| Completed, cancelled, authorization applied | activity only | 100 entries | the journal |
| A pull request awaiting review | inbox row + system notification (opt-in) | until merged | the queue |
| Published, attached | toast replacing its pending toast (same operation id) + activity | toast 5 s; activity | the engine's answer to the write |
| Publication or attachment unknown | banner on the screen + sticky toast | until checked | a lost answer; settled by a read |
| A refused write, a field error | banner on the screen and the field | until changed | the engine's refusal |
| Preferences saved, draft discarded, citation added | toast | 5 s | the window |
| The runtime stopped unexpectedly | toast + activity + system notification | sticky | the supervisor's state |
| Listener and freshness | the status strip (unchanged) | always | runtime state |
| Update available | top-bar chip + system notification (opt-in) | until installed | the native updater |

The first journal read after the window opens is a backfill: it fills the history as already
read and raises no toast or sound, so a restart is not a flood. An event id already held is never
news again, whatever the order or a replay after a gap. A toast is never the only sign of a
failure or of a decision; errors never time out; a hovered or focused toast is held; at most three
are shown. Errors go to an assertive live region, the rest to a polite one, each once.

## Evidence

Labels: **fixture** is the synthetic preview (the recording fake bridge in `ui/test/fake.ts`,
no engine, no GitHub); **packaged** is a locally built, unsigned bundle on this machine. Nothing
here is a live run against a real repository: publishing to GitHub needs the owner's disposable
repository and credentials, which this initiative did not have (see Known limitations).

| Evidence | Kind | Where |
|---|---|---|
| Before: every screen, light and dark, 1180×780 and 760×560 (52) | fixture, at `e5b09982` | attached to the pull request |
| After: the same 52, plus the workspace (36) | fixture, at the pull request's head | attached to the pull request |
| Recordings: publication lost then found, a job blocking as toast and history, attachments; motion and reduced motion (6) | fixture | attached to the pull request |
| Input artifacts of this issue: 5 pulled and verified, 1 withheld as superseded | issue #196 | `comforge artifacts pull --issue 196` |
| The 63 references of the input manifest (#183, #185, #190, #192, #193, #194, #195): all 63 pulled, size and SHA-256 verified, none missing; HTML mockups inspected as text, not opened | sources | `comforge artifacts pull`, compared with the manifest |
| Self-check of the 0.1.3 candidate: engine tree verified, handshake with 45 methods | packaged | `--self-check` |

## Verification

| Check | Result |
|---|---|
| `bun run test:engine` (routes, host, refusals, release scripts) | pass |
| `bun run test:native` (`cargo test --locked`), `cargo clippy` | 64 pass; no warning |
| `bun run check:types`, `bun run test:ui` | clean; 137 pass |
| `bun run test:e2e` (WebKit and Chromium: CSP, axe WCAG 2.1 AA in both themes on every screen and overlay, keyboard flows, reduced motion, the smallest window) | 84 pass |
| `bun test --isolate tests/release/desktopRelease.test.ts` | pass |
| `bun run validate`, `bun run test`, pre-commit hygiene, security and architecture | pass (see the pull request) |

Negative paths covered by tests: a path, an unknown handle or more than ten files in an artifact
plan; a link, folder, empty, oversized, other user's or credential-named file; a grant offered
in a preview, or with a plan other than a specification; options smuggled as a ticket, title,
note, path or section; a body over 60 000 characters; a lost publication (unknown, not resent,
settled by a dry run); a refused publication (draft kept); a declined dialog (not an error); a
replayed journal (no repeat); a notification for a state the record does not show; Markdown and
repository text with script, image, link and handler markup (rendered as text, no element with a
handler, address or source).

## Measurements

Same machine (Apple M2 Pro, macOS 26.5.1), same conditions, before and after. Run on demand,
never in CI.

**Packaged application** (unsigned local builds of `e5b09982` and of this branch; four launches
each, the first after the bundle was copied; no runtime started; the person's own profile).
"Engine ready" is launch until the native side has spawned the verified engine (the window has
booted and asked for it). Memory is the application process and the engine, not WebKit's own
out-of-process content and network services, which the operating system parents elsewhere. The
window's appearance could not be timed: that needs an Accessibility grant this session did not
have.

| | 0.1.2 (before) | 0.1.3 (after) |
|---|---|---|
| Self-check (engine tree verification + handshake), ms | 410 / 358 / 378 / 322 | 220 / 335 / 312 / 310 |
| Engine ready, first / median of the next three, ms | 860 / 571 | 609 / 568 |
| CPU while idle, 30 s, seconds | 0.43 / 0.41 / 0.28 / 0.25 | 0.16 / 0.19 / 0.17 / 0.17 |
| Resident memory, MiB | 138 / 132 / 135 / 149 | 133 / 132 / 132 / 119 |
| Bundle on disk / engine tree | 79 MB / 14 MB | 79 MB / 14 MB |

The differences are within the variation between runs; nothing in this change adds work while
idle, and none is claimed as an improvement.

**Window** (`e2e/measure.spec.ts`, Chromium, fixture, five runs; medians):

| | before | after |
|---|---|---|
| First heading, ms | 51 | 60 |
| Script and style loaded (first run), bytes | 787 615 | 866 673 (+10 %) |
| Navigation, ms | 10 | 15 |
| Idle 30 s: task time, ms / layouts / style recalculations | 40 / 3 / 14 | 26 / 3 / 14 |

The idle work is the same refresh as before: the feedback service adds no timer while nothing
changes, and toasts and history are derived from the same reads.

## Release

Desktop 0.1.3 is prepared in this pull request: version, release intent and changelog. It is
released by the existing automation from the merged commit, after its CI gate and the owner's
approval of the protected environment. 0.1.2, its predecessor, is published (#197), so 0.1.3 is
the next release; macOS installations of 0.1.1 and 0.1.2 receive it through the signed updater.
Nothing was published from this branch.

## Known limitations

- No live publication was made. A real specification and real attachments need a disposable
  repository, its trusted configuration (`specification` section, `issues:create`,
  `artifacts:write`, operator mode for artifacts) and the owner's approval to write; the flow is
  tested against the engine's refusals and over the fixture only.
- System notifications were not exercised on screen: the native path is tested with a fake
  prompt; macOS shows or holds them by its own settings, which the window cannot read. Linux
  notification delivery is unverified.
- A notification is not clickable to a specific screen on macOS through the plugin; the job it
  named opens when the window is brought to the front.
- Drafts keep files to attach for the session only: a picked file is a native handle, never a
  stored path.
- Knowledge searches at most three repositories at a time and does not merge their rankings.
- Deferred, with reasons above: an architecture map, a separate Reviews or History area, owner
  grants for artifacts (upstream), a prompt builder, deep links from outside the application.
