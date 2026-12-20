# Desktop UX 002: a state-driven window, and one design language for the window and the site (issue #192)

The desktop window was a working developer preview with diagnostic panels, a card per item and
no motion. It is now state-driven: one status strip, an inbox of actionable rows, a state banner
on every job saying what is happening, why and what to do, reviews that turn stale when the job
changes, and motion only where a recorded state changed. At the owner's request during the work,
the window and the website now share one design language, taken from the owner's design system:
its type, surfaces, badge, chip button and icon button, owned once by the website's stylesheet.

Specification: issue #192 (digest `234ac4f3…`) with its revision 1 (transfer the design rules and
the dispatcher presentation decisions; the owner confirmed it in scope before work began), its
three input artifacts, and the owner's instructions during the work: make the window look like the
owner's design system, standardize the website with it, use its icon buttons and its chip buttons,
and move the website's cards too; then revision 2 (ship the window as 0.1.2 from this pull
request; the owner confirmed it and chose to publish 0.1.1 first). Base: `9f8bf5e` (main after #193). Tested head: the head this
report is committed in. Guide: [the desktop application](../guides/dispatcher-desktop.md).
Contract: [desktop frontend](../contributing/desktop-frontend.md).

| State | |
|---|---|
| window | implemented on this branch; no new native command, permission or privilege |
| website | implemented, not deployed: deployment follows the existing hosting path after a person merges |
| desktop 0.1.2 | **published** on 19 December 2026 as `desktop/v0.1.2` (pre-release, developer preview) from `e5b0998`, the merge of #195, by the release automation after that commit's CI gate and the owner's approval; verified below ([revision 2](#revision-2-release-012)) |
| desktop 0.1.1 | **published** as `desktop/v0.1.1` from `179d521`, after the owner allowed `main` in the release environment and re-ran its run |
| update feed and website | advance when the records pull request (which adds `releases/desktop/0.1.1.json` and `0.1.2.json`) is merged |
| npm packages | unchanged: no package source changed |

## Audit

Read before any change, at the base, with screenshots of every screen (light and dark, at the
default window and at the native minimum of 760 × 560) and the measurements below:

- **Shell.** The website's stylesheet was already imported whole, so its palette, focus ring,
  motion tokens and in-place `state` transition were inherited but unused: nothing moved.
- **Inbox.** Two summary cards repeated the header's runtime state; every item was a bordered card
  of its own; an unreadable queue showed the same empty text as an empty one.
- **Job.** Up to four bordered panels in a column, the status badge above the heading, the reason
  and the delivery facts split between panels and disclosures.
- **Approval.** The specification digest was behind a disclosure at the moment of confirmation; a
  job that changed while its review was open could still be approved from the old screen.
- **Questions.** A newer question replacing the one being answered was not distinguished; "sent"
  and "answered" looked the same.
- **Narrow window.** At 760 px the navigation wrapped above the content and pushed it below the fold.
- **Consistency.** Hand-made tabs without arrow keys; four controls named "Remove" with no
  accessible distinction; refresh overlap could drop a control's own refresh until the next poll.

## What was built

- **Presentation projection** (`ui/presentation.ts`): canonical status (headline, reason, next
  step, one primary action), the inbox order (decision, question, stopped, pull request to
  review; soonest expiry, then newest, then id), the status strip, freshness, the jobs filter,
  the lifecycle rail, delivery evidence, the launch budget, question and approval-review states,
  runtime actions. Truth tables in `ui/test/presentation.test.ts`.
- **Components**: `StatusStrip`, `StateBanner`, `LifecycleRail`, `EventTimeline`, `EmptyState`,
  `SkeletonRows`, `FlowStepper`, `IconAction`, and `StatusTag` as the shared pill; a component
  gallery in the synthetic preview.
- **Screens**: every screen, with Settings › Appearance (theme, and reduced motion whatever the
  system says) added. States, transitions and the motion inventory:
  [desktop frontend](../contributing/desktop-frontend.md#states).
- **Shared design language** in the website's stylesheet: Fira Sans, surface tokens, `.card`,
  `.card-frame`, `.plate`, `.pill`, `.chip`, the eyebrow, and the button theme
  (`apps/website/app/utils/buttonTheme.ts`) read by both apps. 33 website cards, tables and option
  tiles moved to it; the website's design checker runs over the window's sources too.

## Design transfer inventory

From the owner's design system (a private repository, read on 19 December 2026 and not changed;
its paths are not named here). "Inherited": already in the window before this change. "Transferred":
newly taken. "Excluded": left out on purpose.

| What | Status | Owner here | Consumers |
|---|---|---|---|
| Motion tokens (160/240/520 ms, two curves) and the global reduced-motion collapse | inherited: already identical in the website's stylesheet | `main.css` | site, window |
| Action ink, slate neutrals, focus at full strength | inherited | `main.css` | site, window |
| Three surface levels: canvas, one framed plate, floating chrome; groups never a second card | transferred | `main.css` (rules, tokens), `ui/styles.css` (the window's canvas and sheet) | site (`.card`, `.card-frame`, `.plate`), window |
| Hairline (`--border-subtle`), card and capsule shadows, inset tint, plate and group radii | transferred under the source's names | `main.css` | site, window |
| Flat navigation rows tinted with ink, current from `aria-current` | transferred | `ui/styles.css` (uses the shared tokens) | window |
| Badge as a pill, KERN's hues at calibrated alpha | transferred | `main.css` `.pill`, `--tone-*` | site `StatusBadge`, window `StatusTag` |
| Chip button: pill, press, quiet secondary tint | transferred | `main.css` `.chip`, `utils/buttonTheme.ts` | every `UButton` in both apps |
| Icon-only row action: one glyph per action, required name, focus kept while pending | transferred | `ui/components/IconAction.vue` | window |
| Eyebrow: 12/600, uppercase, 0.08em | transferred (the site's eyebrow was mono, 0.2em) | `main.css` `.eyebrow` | site, window |
| Fira Sans 400/500/600 | transferred, from the public `@fontsource/fira-sans` (OFL 1.1), not the source's own subset | `main.css` `--font-sans`; files bundled by each app | site, window |
| Dispatcher presentation: one status strip, action-first inbox, canonical status and next step, evidence stages, disclosure of technical detail | transferred as a pure projection over this engine's records | `ui/presentation.ts` | window |
| The source's remote signed controls, hosted database and endpoints | excluded: the window keeps its local, native authority (decision 0015) | | |
| Photograph backgrounds, glass and blur, the source's icon family, its KERN components, React | excluded: a working window on a quiet canvas; Lucide and Nuxt UI stay | | |
| A dark theme | not in the source (light only): derived here for the same contrast | `main.css` `.dark` | site, window |

## Evidence

Fixture evidence only: the preview's synthetic data under the packaged window's content security
policy, never a live run and never a real repository. Attached to the pull request (not committed):

- **Screenshots**, before and after, every screen, light and dark, at 1180 × 780 and 760 × 560
  (40 before, 52 after; the after set adds the smoke situations and the component gallery), and
  three website pages before and after in both themes.
- **Recordings** (Chromium, 1180 × 780): approval to running, verifying, delivering and a pull
  request, with motion and with reduced motion; a question answered, then a blocked job retried;
  a policy write refused as stale with the draft kept; the engine disconnected and recovered; an
  update downloaded and installed; navigation and the way back to the opened row; onboarding with
  the GitHub sign-in code. Each state change is a change of the fake's records, read by the
  window's own four-second refresh.
- **Smoke situations** (synthetic records of the owner's smoke jobs 002 to 004): a launch budget
  used up (3 of 3), said before any retry; a verified head blocked by a delivery refusal, with
  "nothing was written" and a retry that needs no launch; a pull request recorded at the reported
  head while delivery is not confirmed, said as exactly that, offering reconcile and never retry,
  and the same without a pull request on record said as unknown, not absent. The window reads only
  the dispatcher's record; it does not look a pull request up on GitHub.

## Verification

On macOS 26.5.1, Apple M2 Pro, 16 GiB, at the tested head:

| Suite | Result |
|---|---|
| window: `bun run check:types`, `bun run test:ui` | clean; 117 pass (the presentation tables, the flows, the design rules over the window's sources) |
| window: `bun run test:e2e` (WebKit and Chromium) | 74 pass: no content-security-policy violation; axe WCAG 2.1 A/AA on every screen in both themes, the smallest window, the smoke situations and the gallery; keyboard approval, answer, policy review and tabs; reduced motion from the system and from Settings; one heading at a time |
| website: `check:design`, `test`, `generate`, `check:output`, `test:e2e` | pass; 267 unit; 178 pages; 229 browser tests (axe both themes, desktop and mobile) |
| CI router and desktop policy (`tests/ci/impact.test.ts`, `tests/repository/desktopPolicy.test.ts`) | 143 pass |
| `bun run validate`, `bun run test`, `comforge verify` | see the pull request |

## Measurements

Same machine and method before (base) and after (this head); five runs each, medians. Not a
benchmark of the packaged application: the native shell and the engine are unchanged, so the
window's own cost is what is measured.

| What | Before | After | Method |
|---|---|---|---|
| Window bundle (gzip) | JS 142.4 kB, CSS 32.9 kB | JS 153.6 kB, CSS 35.1 kB, fonts 72.8 kB (three woff2, uncompressed) | `vite build` |
| First heading after load | 48 ms | 46 ms | Chromium, `e2e/measure.spec.ts` |
| Navigation (Inbox to Jobs, keyboard) | 13 ms | 10 ms | the same |
| Main-thread work over 30 s idle (seven refreshes) | 64 ms | 49 ms | the same, CDP `TaskDuration` |
| Layouts and style recalculations over those 30 s | 0 and 5 | 3 and 14 | the same; the difference is the three font faces loading once after the first navigation: with fonts loaded, 20 s of refreshes cost 0 and 0 |
| First render of the shell (50 jobs, 500 events) | 35.2 ms | 43.7 ms | happy-dom, `ui/test/render.measure.test.ts` (the desktop-001 method) |
| Jobs list (50 jobs) | 44.1 ms | 31.1 ms | the same |
| Job view | 6.0 ms | 5.3 ms | the same |
| A refresh that changes nothing / one job | 2.9 / 2.5 ms | 1.8 / 3.2 ms | the same |
| DOM nodes after the run | 653 | 537 | the same |

The packaged application's memory and CPU were not measured again (desktop-001: application
98 MiB, engine 77 to 80 MiB, idle CPU under 1 %). The window adds no timer, no polling and no
continuous animation, so no change there is expected; that is an expectation, not a measurement.

<a id="revision-2-release-012"></a>
## Revision 2: release 0.1.2

| What | State |
|---|---|
| 0.1.1, checked first | not published: no `desktop/v0.1.1` tag or release. The run that should have released it (`50537554543`, triggered by #194's merge) planned the release, then both build jobs were refused before starting: *Branch "main" is not allowed to deploy to comforge-desktop-release due to environment protection rules*. The environment still allows only `desktop/v*` tags, from before #190 moved the release to a merged intent on `main` |
| The owner's decision | publish 0.1.1 first, then 0.1.2 |
| The CI failure on #195 | the macOS browser job measured a status badge mid-fade (an out-in swap's instant between leave and enter). The checks now also wait for running animations and check twice; a loading spinner is not waited for, and stands still with reduced motion |
| 0.1.2 in this pull request | the version together in `package.json`, `tauri.conf.json`, `Cargo.toml` and its lock entry; `release.json` with the summary and changes; the changelog section. The release automation, the #194 intent fix, signing and sealing, the protected environment, the update key and the signed update archives are unchanged |
| 0.1.1, published | `desktop/v0.1.1` at `179d521`; every one of its 13 assets matches its record (`release.ts verify`: ok, no problem) |
| 0.1.2, published | `desktop/v0.1.2` at `e5b0998` (the tag and the release name the same commit), a pre-release. Installers: `comforge-dispatcher-0.1.2-aarch64-apple-darwin-adhoc-preview.dmg` (SHA-256 `0c9fc42c…c7c12d`), the Linux `.deb` and `.AppImage`; both `SHA256SUMS` files check; the signed update archive and its `.sig`; SBOMs; the installed-image check |
| 0.1.2, verified | `release.ts verify` over the downloaded release: ok, no problem. On an Apple M2 Pro (macOS 26.5.1), from the read-only mounted disk image: `--self-check` reports `desktop 0.1.2`, `ok: true`, engine `verified`, `adhoc`; `codesign --verify --deep --strict` passes. CI's installed-image check: a sealed bundle (1,488 sealed files, hardened runtime) |
| Update feed | `desktop-release-0.1.2.json` carries the feed entry for 0.1.2; the website and the feed serve it once `releases/desktop/0.1.2.json` is merged (the records pull request). Until then installed applications are offered nothing newer than the committed records say |
| 0.1.1 → 0.1.2 through the signed updater | **not exercised on a real device.** It needs the records merged (the feed offers 0.1.2 only then) and 0.1.1 installed and running on a Mac; the update path is covered by the fixture rehearsal (`scripts/update-rehearsal.ts`) only |

<a id="owner-actions"></a>
Owner actions, in order (none is something this pull request can do; steps 1 to 3 are done):

1. Allow `main` in the environment `comforge-desktop-release` (Settings → Environments →
   Deployment branches and tags), keeping yourself as the required reviewer.
2. Re-run the failed jobs of run `50537554543` and approve the environment: 0.1.1 is built,
   checked, published and confirmed from `179d521`. Then commit its release record (the
   `desktop-release-0.1.1.json` it carries) under `releases/desktop/`, which advances the update feed.
3. Review and merge this pull request. Its merge commit's CI gate starts the 0.1.2 release;
   approve the environment again. Then commit 0.1.2's release record the same way.

4. Review and merge the records pull request.

Still to do after step 4, and to add here: the published tag, commit, installers and checksums;
the packaged self-check; the signed update payload and the public manifest; and 0.1.1 → 0.1.2
through the real signed updater on macOS (Apple silicon), with its confirmation, its deferral while
a job runs, and the profile kept. Until then the updater path is covered only by the fixture
rehearsal (`scripts/update-rehearsal.ts`, a throwaway key between two packaged builds).

## Known limitations

- **No live run.** Every screen and recording is over synthetic data. No real job, repository,
  agent or pull request was used.
- **Pull request corroboration is not added.** When the record names no pull request but delivery
  may have written, the window says unknown and offers reconcile. Looking it up on GitHub would
  need a new read path; none was added to the window.
- **Native dialogs** are the operating system's and are not part of the screenshots or
  recordings; a Vue review never replaces one.
- **The website's product captures** still show the released 0.1.1 window; they come from the
  release records and change with the next release.
- **A screen reader** was not used by a person; axe and the keyboard tests were.
- **The design source's own paths** are not cited here: it is a private repository.
