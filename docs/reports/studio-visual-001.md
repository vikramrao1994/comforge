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
- **Files and the viewer** (`ui/artifacts.ts`, `ui/artifactTransfer.ts`, `ArtifactsPanel.vue`,
  `ArtifactViewer.vue`, `PdfPages.vue`, `src-tauri/src/artifactfiles.rs`; R1, reworked for R2): the
  issue's and the pull request's artifacts, listed when the tab opens (`artifacts list`; nothing
  downloaded), filtered by kind and name, as a list or a gallery. In the viewer the file is the
  surface: one toolbar (name, one badge, zoom, previous and next, save, GitHub, details, close), the
  job's inputs and outputs in a list that closes, and commit, publisher, SHA-256, visibility and
  retention in a drawer that starts closed. What is wrong with a file is said in its place.
  - *How each kind is drawn.* An image fits and zooms; Markdown, JSON, logs and diffs are text; an
    SVG is its source. An HTML mockup is a picture: its markup, stripped of everything that loads or
    runs, inside an SVG given to an `<img>`, which a browser renders in its secure static mode (no
    script, no network, no interaction); its outline and source are secondary. A PDF is drawn page
    by page on a canvas by PDF.js, with no annotation layer, no scripting sandbox and no font or
    network access; its worker is loaded only when a PDF is opened. A recording plays from memory.
  - *How the bytes travel.* The published `artifacts get` writes the verified file into a private
    directory (0700) of the application, in an engine process started for that transfer and ended
    with it; **Cancel** ends exactly that process. The native side hashes the file as a stream,
    answers the window with raw parts of at most 1 MiB (no base64, no JSON), and lets the file go
    when the viewer closes, when a listing withdraws it and when the application ends. The window
    checks the whole again (size, SHA-256, a type the first bytes do not contradict).
  - *Saving* copies the held file into a new private file beside the chosen name, hashing as it
    writes, flushes it and renames it; any failure leaves the chosen name as it was.
- **The question in place** (`QuestionSurface.vue`): the agent's words (untrusted), the job,
  attempt, request and expiry, one field that grows as you type, Cmd/Ctrl+Enter to send once; the
  draft is kept per job and request (`store.drafts`) and a newer request never takes it unless the
  person chooses to answer it. The banner above it is not repeated while the question is open.
- **The overview as a workspace** (`ui/overview.ts`): one row per repository: the runners recorded
  working (never the one only configured), the job to look at first (the newest running one, else
  the inbox's most urgent), and its jobs by phase (`phaseOf`: the inbox first, so the row and the
  inbox agree); a count opens Executions narrowed to that repository and phase. What needs you is
  grouped by kind, five rows each. Executions shows 50 rows at a time.
- **The action beside its stage**: the banner or the question stands right under the lane; each
  stage has its state's glyph beside its words; source and time are under "Where this comes from".
  An answer whose reply was lost is "not known", and sending again is the person's choice.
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
- **An attached file is never a document of the window.** R2 asked for visual mockups, PDFs and
  video without weakening the policy. Investigated: a frame (needs `frame-src`, and trusts a
  sandbox attribute), a second web view (a privilege boundary to maintain), a pre-rendered
  screenshot (needs a renderer). Chosen: pictures and a canvas, which need no policy change. Video
  has no such path: both engines refuse any media without a `media-src`, tested with an object
  address and with `srcObject`. The policy therefore gained `media-src blob:`, which admits only
  media the window's own code makes from checked bytes; `ui/test/design.test.ts` now holds the
  packaged and the preview policy to their exact text.
- **One new dependency in the window: `pdfjs-dist` 6.5.438** (Apache-2.0), pinned exactly. Neither
  system web view draws a PDF without a frame or its own viewer. `tests/repository/desktopPolicy.test.ts`
  names the packages the window may import; it admits this one in `PdfPages.vue` only.
- **The upstream constraint on progress.** `@comforge/artifacts` (0.2.1) reads a download whole into
  memory and verifies it before it writes, and reports no part of it. So the download itself shows
  its size, not a percentage, and its memory (at most 100 MB, the package's own limit) belongs to a
  process that ends with the transfer. Streaming it would change that package's contract; nothing
  here needs it, so the package was not changed.
- **Patterns taken from the owner's other AI surfaces**, not their code: state is an explicit
  phase, asserted where it changes and never inferred from what is on screen; a deliberate scroll
  always beats automation; the composer is one surface with one focus ring around the field and its
  actions; its keyboard rule is attached to the field; motion names a transition and plays once.
  Not taken: a chat transcript, a floating launcher, Enter to send (an answer here is a control the
  dispatcher records, so it asks for Cmd or Ctrl) and a pulsing wait (this window has no loops).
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
| Viewer | downloading, reading (percent), cancelled, verified, refused (size, digest, type, engine), withheld, unsupported, too large, cannot be drawn; saving | dialog and drawer open; the badge never | `visual208.test.ts`, `visual.spec.ts`, packaged proof |
| Native files | fetched, read, released, saved, cancelled before and during, tampered, failed save, evicted, left by a dead process | none | `artifactfiles.rs` |
| Question | open, submitting, sent, outcome unknown, refused, answered, expired, superseded; draft kept | `state` | `visual208.test.ts`, `app.spec.ts` |
| Overview row | working (recorded) / configured, phases, stale | none | `overview.test.ts`, `visual208.test.ts` |
| Contract | 14 visual states from 15 recorded agent states | roles only | `contract.test.ts` |

## Evidence

- Unit and component tests: `apps/desktop/ui/test/{artifacts,feed,evidence,overview,contract,icons,visual208}.test.ts`
  (credential-free, over the recording fake); engine routes in `engine/test/`; the native file path
  (`artifactfiles.rs`: checks, parts, cancellation, eviction, atomic save, cleanup).
- Browser tests, WebKit and Chromium, under the packaged policy: `e2e/visual.spec.ts` (axe in both
  themes; a hostile mockup is drawn and loads, runs and reaches nothing, also when it is not
  sanitized first; a PDF's link and open action do nothing; an 8 MB recording is read with
  progress, cancelled, read again and played; keyboard, focus, following, reduced motion, narrow
  windows).
- Packaged proof on real files: below.
- Measurements and captures: [`evidence/studio-visual-001/`](../../evidence/studio-visual-001/README.md).
  Screenshots (both builds, light and dark, standard and narrow) and recordings are artifacts on
  pull request #209, not committed: after (this change, both themes, 1,180×780): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923850098>; before (the baseline, the same
  screens): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923873664>; the narrow window before and after (archives) and the eight recordings
  (the question, the activity log, the files viewer, a reconnect; each with and without reduced
  motion): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923894717>.

## Packaged proof

`scripts/packaged-proof.ts` ran this tree's packaged application (macOS 26.5.1, Apple silicon,
Studio 0.1.7, CLI 0.28.0, dispatch 0.8.0, commit `27647222`) on issue #208 and pull request #209
with the owner's existing GitHub sign-in. It is a build with a driver (`--features proof`, which no
workflow enables) and an identifier of its own. Real: the bundle, its window and policy, the bridge,
the bundled engine, GitHub. Not real: the queue's one job was seeded, a script pressed the buttons,
and the save dialog was answered with a folder, so the dialog itself was not operated.

| Step | Artifact | Observed |
|---|---|---|
| Issue input, Markdown | `art_03d40ba0e88ea2b4b391230c` | verified, shown, saved; SHA-256 `3686bd25…` |
| Issue input, HTML mockup | `art_f37a75430bf22ea2b4f91496` | verified, drawn at 1,280×800, no element of the file in the window, saved; `2f38067f…` |
| Pull request output, screenshot | `art_be6842a1c12c7377bf00b2d3` | verified, drawn at 1,180×780, saved; `b2415381…` |
| Pull request output, PDF | `art_d46ddf6d1fb1014ca365d05b` | verified, page drawn, its words read |
| Recording, 14.7 MB | `art_68b23ab42c848257b0d34d39` | cancelled while it downloaded (nothing kept), read again in parts, played, saved; `52a93931…` |
| Revoked and expired files | `art_688177c0ded4612ce50e6442`, `art_48c9c19ebe0bafc3c4dfd661` | said so; not read; no save offered |
| Offline; no GitHub sign-in | — | nothing listed, the reason named |

Every saved file's size and SHA-256, computed by another program, equal its manifest's. No private
file was left behind. Peak resident memory of the largest engine process was 76 MB (the transfer of
the 14.7 MB recording) and of the application 137 MB; WebKit's own processes are not in that number.
Raw reports: [`packaged/`](../../evidence/studio-visual-001/README.md).

**The screen was locked** during these runs, so macOS gave the window no display frames: the journey
used a timer in their place, its times are not representative and are not quoted, and the pictures it
took are stale frames and are not evidence. Four runs in a row two commits earlier (the same
window and native code), with App Nap off for the proof's identifier: three complete, one ended by the journey's own script, which asked to cancel
a download that had just finished. Before that, macOS had suspended the hidden application twice. A tampered file cannot be made on GitHub; that path is
proven by the native tests only.

The runs also found three defects that the fixtures could not, fixed here: a fetched file outlived an
application ended by the menu's Quit; a mockup's 100% was wrong in packaged WebKit; and the badge of
one file could be seen fading over the next one.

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

R2 against R1, the same way (`measure-after-r2.json`): the question 159 → 146 words and 987 → 954 px,
the running execution 121 → 114 and 835 → 788, the blocked one 130 → 126 and 902 → 867, the large
overview 335 → 344 (each row now names its current job) at 2,290 → 2,325 px; every other screen,
the layout shift and the idle reads unchanged. Clicks are the same in every journey. First headings
read slower in that run on every screen, also unchanged ones, so both builds were measured again
interleaved, 75 loads each (`first-heading-ab.txt`): equal within noise (large overview 108 → 92 ms).
The main script grew to 818 kB; PDF.js (500 kB and its 1.2 MB worker) loads only when a PDF opens.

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
- **Studio 0.1.7** is published from `04697eb1`, the merge of #212:
  <https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.7>. Its record is the
  release's own, byte for byte, and its four installers match both the record and the published
  checksum files.
- **The first commit that carried 0.1.7** (`1dc95a08`, the merge of #209) did not release: in
  each of the first two CI attempts one Linux test job stopped at a test that starts child
  processes, a different one each time; the third was cancelled. The job ran Bun 1.4.1, whose
  `spawnSync` can miss that its child exited; the logs fit that defect, and Bun fixed it in 1.4.3
  ([ci.md](../contributing/ci.md#the-bun-version)). The suites run on 1.4.5 now. A release belongs
  to the commit that last changed `release.json`, so #212 added a line to it that was missing
  (the content security policy) and so carried 0.1.7 again. CI passed on that commit at the first
  attempt. The application's code and the Bun it ships (1.4.1) are the same.
- **The website** shows 0.1.7: its captures and its tour are taken from the release commit's own
  sources (`apps/website/scripts/capture-desktop.ts 0.1.7 --video`), over the application's
  synthetic data. A picture of the file viewer joins the captures, and the tour gains a chapter in
  which a job's files are opened. The 0.1.5 captures and tour are removed.

## R2, item by item

| Item | State |
|---|---|
| The failing Linux desktop job on #209 | Fixed: two of this change's own component tests waited a fixed number of promise turns for a SHA-256 that Linux finishes later, and stopped the job before its native build. They wait for the result now; no assertion was loosened, nothing in CI changed. On the next head the job reached its AppImage and failed there: `pdfjs-dist` was a dependency instead of a development one, so the bundled engine carried it and a native canvas library whose musl build the packer cannot resolve. It is out of the engine, and a test holds the engine to its own packages. The native Linux build is proven by CI on the final head |
| #207's packages, Studio 0.1.6 | Pass: published, read back, recorded; installers match |
| Update rehearsal from 0.1.6 | Pass, 15 of 15, on the final code of 0.1.7 |
| Real artifacts in the packaged application | Pass, with the limits stated above. Not run: the native save dialog by hand; Linux |
| Content first, metadata on demand | Pass |
| PDF, video, visual HTML | Pass; one policy source added (`media-src blob:`) |
| Files over 5 MB, streamed, cancelled, saved atomically | Pass up to 100 MB; no percentage while the CLI downloads (upstream) |
| Overview, lifecycle, question | Pass |
| Studio 0.1.7 released | Pass: published, installers match the record and the checksums |
| Website | Pass: captures and tour of 0.1.7, the file viewer among them; 24 captures in 1,961 kB |

## Limitations

- **Captures, recordings and measurements are fixtures**; the packaged proof is the only live run,
  and only on macOS.
- **Not every PDF or recording can be drawn.** PDF.js runs without WebAssembly and system fonts, so
  some images and fonts may be missing; a recording needs a decoder of the system. Each says so and
  can be saved.
- **A mockup's picture is its first state**: a page built by its scripts is empty or partial, and
  remote images and fonts are absent. Its outline and source remain.
- **Unmanaged attachments are listed, never fetched:** their bytes have no manifest to check.
- **A reconnect that reads no new row** leaves the next arrival without its halo once (it errs
  toward less motion).
- **The presentation contract has one consumer** (Studio); the website shares its identity part.
  A second surface adopting it is the condition for a package of its own.
