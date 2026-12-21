# Studio visual 001: the execution focus, files in the window, the question in place and the overview at a glance (issue #208)

Comforge Studio 0.1.6 showed a job as a lane of stages over a column of disclosures: delivery,
GitHub evidence, tools used, technical details and the event timeline, each opened on its own,
newest first, unbounded. A job's files could be listed by name and never opened. The overview of a
queue of 120 jobs was one list of 60 identical rows. This initiative audited every screen against
the released baseline over the same synthetic data, then rebuilt the execution, the overview and
the files around what the record says, with less prose where the screen was dense and the same
cost everywhere else. No permission, command, network destination or authority was added: every
action is still the dispatcher's own control, confirmed natively.

Specification: issue #208 (digest `4d9c5597…`), its two input artifacts (a storyboard with the
motion table and acceptance, and a static execution-focus concept), pulled and verified by
SHA-256, and the owner's revision R1 (an artifact viewer in Studio, finishing #207's release, the
public site after the releases), confirmed in scope by the owner.

## Baseline

`main` at `6f8dc208` (#207 merged; CI green on that commit). Published then: `@comforge/dispatch`
0.7.0, `@comforge/cli` 0.27.0, `@comforge/mcp` 0.22.0, Comforge Studio 0.1.5; #207's version
commits (dispatch 0.8.0, cli 0.28.0, mcp 0.23.0) were on `main`, not yet published, and Studio
0.1.6 (#207's changelog section) not yet released. The baseline build is that commit with only the
shared synthetic fixture and the audit spec added (`apps/desktop/ui/preview.ts`,
`ui/test/fake.ts`, `ui/test/artifactFixtures.ts`, `e2e/visual-audit.spec.ts`), so both builds read
the same data in the same windows.

## What was found

- **The execution was a column of disclosures.** Delivery, evidence, tools and the timeline were
  each behind their own heading or disclosure; the timeline (newest first, unbounded) moved under
  the reader on every refresh that read a new event.
- **Files were names only.** `artifacts list` was read on request and showed file names, purposes
  and a digest prefix; no file could be opened, and nothing separated a trusted manifest from
  verified bytes.
- **The overview did not scale.** With 120 jobs in three repositories it was 1,176 visible words
  and 7,638 px of identical rows; nothing said who was working where.
- **Evidence was one list per source,** with no statement of what each item was worth beyond the
  tool record's own assurance.
- **The question was a form under a banner that said the same thing.**
- Kept as they were, after the audit: the stage lane and its inspector (#201, #204), the
  repository settings and readiness-first design with MCP connections (#206), the motion tokens
  (160/240/520 ms: the website's, and equal to the semantic roles the specification references),
  the agent's face and geometry (`apps/website/app/utils/agentIdentity.ts`, `AgentAvatar.vue`).

## What changed

- **One inspector per job**: Activity, Checks, Evidence, Files, Details, one at a time, with the
  ARIA tab pattern, its tab kept per job (`store.jobTabs`). It opens on Checks when the job's
  pull request has checks or a follow-up, on Files when opened for its files, otherwise on
  Activity. The delivery line stays above it where delivery is the point (#192's smoke cases).
- **Activity** (`ui/feed.ts`, `ActivityFeed.vue`): the journal as a log, oldest first, one row per
  event id, consecutive repeats summarized with a count and both times; the actor is what the
  record names (the dispatcher, the owner's grant, the recorded agent and the attempt's ordinal);
  the newest 60 rows, older ones on request without moving what is on screen. It follows new rows
  only while the person is at its end; a deliberate wheel, touch or key scroll stops it and new
  rows are counted under **Jump to latest**. A new row arrives with one finite halo (`arrive`,
  `--motion-slow`), never on the first read or the read that ends a reconnect, instantly under
  reduced motion. The log is a polite live region.
- **Evidence by what it is worth** (`ui/evidence.ts`): verified at the exact head (the
  dispatcher's verification; required checks complete and passing at the delivered head; a
  protected broker record), not yet, not run or incomplete, failed, for another head, telemetry
  (same-user or older records), not observed, agent-reported. Green only for exact-head
  verification and protected records. Tools call by call and advisory reviews stay one click away.
- **Files and the viewer** (`ui/artifacts.ts`, `ArtifactsPanel.vue`, `ArtifactViewer.vue`; R1): the
  issue's and the pull request's artifacts, listed when the tab opens (`artifacts list --issue`,
  new `artifacts list --pr`; nothing downloaded), filtered by kind (specification, mockups,
  reports, screenshots, recordings, test evidence, reviews) and name, as a list or a gallery whose
  thumbnails are read only for small images, one at a time. A file is read only when opened, through
  the published `artifacts get` into the engine's private file (bounded at 5 MB, returned as
  base64, removed), and the window checks it again (size, SHA-256, a type its first bytes do not
  contradict) before drawing anything. Images fit, zoom and pan; Markdown, JSON, logs and diffs are
  text; HTML is an inert outline (parsed in an inert document after every loading element is
  renamed, kept as words only) or its source; SVG its source; PDF, video and archives are not
  previewed. **Save a copy** is one native command (`artifact_save`): a system save dialog, the
  same verified read, the digest checked again in Rust, the chosen file written 0600. Bytes are kept
  in memory only, at most 24 MB, and forgotten as soon as a newer listing withdraws them. The
  window's content security policy is unchanged (no frame, no media source, no new connection).
- **The question in place** (`QuestionSurface.vue`): the agent's words (untrusted), the job,
  attempt, request and expiry, one field that grows as you type, Cmd/Ctrl+Enter to send once; the
  draft is kept per job and request (`store.drafts`) and a newer request never takes it unless the
  person chooses to answer it. The banner above it is not repeated while the question is open.
- **The overview at a glance** (`ui/overview.ts`): one card per repository with the runners
  recorded working, kept apart from the runner the configuration names, and its jobs by phase
  (`phaseOf`: the inbox first, so the card and the inbox agree); a count opens Executions narrowed
  to that repository and phase, with the narrowing shown and removable. What needs you is grouped by
  kind, five rows each. Executions shows 50 rows at a time.
- **Workflows**: each job at a stage has its one next action and a Files entry.
- **A presentation contract** (`ui/contract.ts`, `contract/presentation-v1.json`): a closed
  visual-state vocabulary derived from the canonical job state (waiting, queued, preparing,
  working, needs input, blocked, verifying, delivering, review, completed, failed, cancelled,
  stale, unknown), stage keys, evidence kinds, motion roles and the agent identities, as data a
  surface in another framework reads. No new package: one consumer exists today and the identity
  part is already shared by the website.

### Design decisions

- **No graph or animation library.** The flow is the lifecycle's own fixed lane; parallel jobs are
  rows at a stage, retries are attempts in the Agent stage. Motion stays transitions on the shared
  tokens (the design test forbids keyframes and loops); one transition (`arrive`) was added and
  registered in `docs/contributing/desktop-frontend.md#motion`.
- **No rendering of attached content.** The policy has `default-src 'none'`: no frame, no media,
  no object. An HTML mockup's value is its structure and its words; an inert outline keeps them
  without a renderer, and its source is one choice away.
- **Verification twice.** The CLI verifies against the manifest; the window verifies the bytes it
  received, and refuses a type its bytes contradict (a "JPEG" that is a PNG), which the CLI does
  not check.
- **The question is not a chat.** One request, one answer, through the existing `answer` control;
  no model, no new control.

## Component and state matrix

| Surface | States it shows | Motion | Tests |
|---|---|---|---|
| Activity log | rows, repeats ×N, stopped tones, older hidden, following / behind (N new), stale | `arrive` once; none on first read and reconnect; instant when reduced | `feed.test.ts`, `visual.spec.ts` |
| Evidence | verified, pending, deferred, failed, stale, telemetry, unobserved, agent-reported | none | `evidence.test.ts` |
| Files | trusted manifest, superseded, expired, revoked, untrusted, unmanaged | none | `artifacts.test.ts`, `visual208.test.ts` |
| Viewer | loading (cancel), checked, refused (size, digest, type, engine), withheld, unsupported, too large, cancelled | dialog open | `visual208.test.ts`, `visual.spec.ts` |
| Question | open, submitting, sent, answered, expired, superseded; draft kept | `state` | `visual208.test.ts`, `app.spec.ts` |
| Overview card | working (recorded) / configured, phases, stale | none | `overview.test.ts`, `visual208.test.ts` |
| Contract | 14 visual states from 15 recorded agent states | roles only | `contract.test.ts` |

## Evidence

- Unit and component tests: `apps/desktop/ui/test/{artifacts,feed,evidence,overview,contract,icons,visual208}.test.ts`
  (all credential-free, over the recording fake); engine routes and the bounded read-back in
  `engine/test/{engine,repository}.test.ts`; the native save (decoder, digest check, refusals
  before any dialog) in the native tests (`cargo test` in `apps/desktop/src-tauri`).
- Browser tests, WebKit and Chromium, under the packaged policy: `e2e/visual.spec.ts` (axe in both
  themes for files, the three viewer states, the question, the execution and the large overview and
  Executions; a hostile HTML mockup loads and runs nothing; the viewer from the keyboard returns
  focus; the inspector's tabs; the log's following and **Jump to latest**; the arrival transition
  and reduced motion; no sideways scroll at 760×560 and 620×520).
- Measurements and captures: [`evidence/studio-visual-001/`](../../evidence/studio-visual-001/README.md).
  Screenshots (both builds, light and dark, standard and narrow) and recordings are artifacts on
  pull request #209, not committed: after (this change, both themes, 1,180×780): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923850098>; before (the baseline, the same
  screens): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923873664>; the narrow window before and after (archives) and the eight recordings
  (the question, the activity log, the files viewer, a reconnect; each with and without reduced
  motion): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923894717>.

## Measurements

Same synthetic scenarios, same windows (1,180×780 and 760×560), same machine (Apple M2 Pro,
macOS 26.5.1), Chromium (Playwright 1.65.2), `e2e/visual-audit.spec.ts` on both builds. Words are
the visible words of the content pane (data and prose together); layout shift is accumulated while
the screen loads and refreshes twice; idle reads are native calls over 8.5 s.

| Screen (standard window) | Words before → after | Height (px) | Layout shift | Idle reads |
|---|---|---|---|---|
| Overview, 120 jobs | 1,176 → 335 (−72%) | 7,638 → 2,290 | 0.0003 → 0.0003 | 6 → 6 |
| Executions, 120 jobs | 1,041 → 496 (−52%) | 7,248 → 3,493 | 0.0003 → 0.0003 | 6 → 6 |
| Evidence (delivered job) | 101 → 84 (−17%) | 920 → 752 | 0.0003 → 0.0003 | 6 → 6 |
| Blocked execution | 125 → 130 (+4%) | 922 → 902 | 0.0003 → 0.0003 | 6 → 6 |
| Question | 145 → 159 (+10%) | 1,071 → 987 | 0.0003 → 0.0003 | 6 → 6 |
| Running execution | 85 → 121 (+42%) | 708 → 835 | 0.0003 → 0.0003 | 6 → 6 |
| Overview, 4 jobs | 48 → 76 (+58%) | 708 → 759 | 0.0005 → 0.0005 | 6 → 6 |
| Workflows, Readiness, MCP, Settings | unchanged | unchanged | unchanged | unchanged |

The two increases are data that was hidden before, not prose: the running execution's activity
log (the baseline kept the events under a closed disclosure), and the repository card on a small
overview. The dense screens fell by more than the 20% the specification aims for, without removing
a warning. The narrow window measured the same way (`measure-after.json`).

| Journey (five runs, median) | Clicks before → after | Time before → after |
|---|---|---|
| Find what blocks a job | 1 → 1 | 43 → 48 ms |
| Review and authorize a job | 2 → 2 | 426 → 427 ms |
| Answer the agent's question | 2 → 2 | 402 → 402 ms |
| See what a tool record is worth | 1 → 1 | 103 → 99 ms |
| Open the specification's mockup | 2 → 2: its name only, before; the verified image, after | 107 → 355 ms |

Packaged update rehearsal (`scripts/update-rehearsal.ts --from`, the installed copy built from
Studio 0.1.6's source, the update this change at 0.1.7): 15 of 15 cases. An older, changed,
truncated or wrongly signed update, a mismatched signature, an unreadable or missing feed and a
held profile change nothing; the installation keeps the bundle's path and identifier, its signature
and engine verify, and the profile's files are byte for byte as before
([`update-rehearsal.json`](../../evidence/studio-visual-001/update-rehearsal.json)).

Input events over 16 ms: the same count and p95 (48 ms, 40 ms) on both builds; first heading equal
or faster (large overview 115 → 85 ms). No regression against #204's read lane or #206's
readiness measurements: neither path changed, and their screens measured the same.

## Release

- **#207's packages** are published and recorded: dispatch 0.8.0, cli 0.28.0 and mcp 0.23.0, from
  `6f8dc208`, each read back against its tag with provenance (#210).
- **Studio 0.1.6** is published from `f4797cd8`, the merge of #210:
  <https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.6>. Its record is the
  release's own, byte for byte, and its four installers match both the record and the published
  checksum files. The release refused twice first: a Linux test job on that commit hung and was
  cancelled, so the CI gate was red; it published after the owner re-ran that job and then the
  release.
- **Studio 0.1.7** (this change) is released after 0.1.6, from this pull request's merge, through the
  existing desktop release workflow; the public site's captures are bound to a recorded release, so
  the site follows 0.1.7's record.

## Limitations

- **Fixtures, not a live run.** Every capture, measurement and recording is over the synthetic
  fixture; the viewer has not yet opened a real GitHub artifact through a packaged build. The engine
  route runs the published `artifacts get` unchanged.
- **PDF and video are not previewed.** The window's policy has no frame or media source; adding one
  for previews would widen it. They are saved with a native dialog, or opened on GitHub.
- **The 5 MB bound** keeps one answer under the engine's 8 MiB line; larger files are opened on
  GitHub and cannot be saved from Studio.
- **Unmanaged attachments are listed, never fetched:** their bytes have no manifest to check.
- **A reconnect that reads no new row** leaves the next arrival without its halo once (it errs
  toward less motion).
- **The presentation contract has one consumer** (Studio); the website shares its identity part.
  A second surface adopting it is the condition for a package of its own.
