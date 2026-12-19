# Website and desktop 001: a product-led site, a desktop release that opens and updates, and CI that routes the desktop (issue #190)

The website now introduces Comforge through its product: a Workflows page, a Desktop page
generated from release records, and a homepage whose first picture is a capture of the released
desktop application. The desktop application gets version 0.1.1: a macOS bundle that is sealed
(0.1.0's was not, and macOS refused it as damaged), signed updates, and a release that starts
from a merged intent instead of a hand-pushed tag. CI routes a change to the desktop window to the
window's checks only, and holds a pull request to its base branch's classification.

Specification: issue #190 (digest `bb93cbbe…`) with its revision 1 (signing, updates and release;
the owner confirmed the scope before work began) and its four input artifacts. Base: `891b5d5`
(main after #185 and #191). Tested head: the head this report is committed in. Decision:
[0016](../decisions/0016-desktop-release-and-updates.md). Evidence:
[`evidence/website-desktop-001`](../../evidence/website-desktop-001/README.md).

| State | |
|---|---|
| website | implemented, not deployed: deployment follows the existing hosting path after a person merges |
| desktop 0.1.1 | a candidate on this branch. **Not released.** The owner generated the update key pair and committed its public key (key id `9CED4F548EA94006`) in a revision of the pull request; the release starts when this change is merged and CI passes for the merge commit ([owner actions](#owner-actions)) |
| desktop 0.1.0 | published on 19 December 2026 and unchanged. Its macOS disk image is recorded as defective and the site does not offer it |
| update feed | serves a baseline that offers nothing, until a release record with a feed is merged |
| npm packages | unchanged: no package source changed, so no release intent and no npm release |
| CI | implemented and tested; the `window` mode has no run to measure until this is on `main` |

## What was found first

The audit read the live site, the docs index, the showcase, start, integrations, comparisons, the
changelog, the reports homepage-004 to homepage-006 and desktop-001, the writing and website
guides, decision 0007, and the CI classifier, gate, workflow and their tests.

| Finding | Where | What was done |
|---|---|---|
| The desktop application and the dispatcher were absent from the site; they existed only in two docs guides | header, footer, every page | Workflows and Desktop pages, the hero's capture, a row in the interface chooser |
| The header listed six pages of equal weight and omitted the way in (`/start`); `/architecture` and `/changelog` were in the menu on a phone only | `SiteHeader`, `SiteFooter` | five header links (Overview, Workflows, Desktop, Docs, Benchmarks); every other page in the footer and the phone menu, `/start` included |
| The delivery workflow is told four times (homepage trail, showcase simulation, the docs overview, the docs index) and nowhere says who decides | homepage `#workflow`, `/showcase`, docs | one Workflows page for "who decides what"; it reuses the recorded trail rather than a fifth telling. The repetition between homepage and showcase remains ([limits](#limits-and-what-is-not-done)) |
| "Code decides, instructions guide" and "never merges" are each stated in three places | homepage, `/security`, docs | not consolidated: each is where a reader needs it, and the homepage's tests pin its wording |
| The published 0.1.0 disk image does not open on macOS | the release itself | [the defect](#the-macos-defect), fixed in 0.1.1 |
| Almost every pull request ran the full test matrix; three macOS cells are the critical path | CI, 40 runs | [measured](#ci-what-was-measured-and-what-changed); the matrix is part of the release proof and is unchanged |
| A change to the desktop window ran every native check and both installers | `tooling/ci/impact.ts` | a `window` mode |
| The classifier that narrows a pull request comes from that pull request | `.github/workflows/ci.yml` | the base branch's classifier decides first |

## The site

**Overview.** The hero keeps the headline the blind comparison chose and its qualified promise.
Its picture is now the desktop application's inbox, captioned as optional, local and a developer
preview, with a third action, "Desktop preview". The constellation moved to the top of the
connected-agents chapter as its map, so agent interoperability is still the first thing after the
claim. Governance gained one block, a policy change under review in the application, with the way
to test-first evidence.

**Workflows** (`/workflows`) is one piece of work in seven steps: a specification published as an
issue; the owner authorizing that exact text, with "what authorizes a job" beside "what never
does" (a published specification, a comment, a label, an advisory review, anything an agent
writes); the dispatcher finding and routing it; the signed-in agent in a governed checkout, with
the sentence that this is not isolation; a question or a blocked job waiting for a person; the
recorded delivery, verified on one commit; and the review and merge, which are a person's.

**Desktop** (`/desktop`) states nothing about a release that a committed record does not hold.
Versions, files, sizes, checksums, signing states, defects and what updates to what come from
`releases/desktop/<version>.json`, which the release itself writes. With today's records it shows
0.1.0, names the macOS disk image as defective with the reason, offers no link to it anywhere on
the page, and offers the two Linux packages as previews. When 0.1.1's record is merged the page
shows its download and its signing state without an edit.

**Captures.** Eighteen images (nine screens, both themes, 1.68 MB in all) are committed under
`apps/website/public/desktop/captures/0.1.0/`, by the owner's decision on this issue: a static
site can only show what is in its build. `scripts/capture-desktop.ts` makes them from the release
commit's own sources (`git archive 8e85e4a`), rendered in WebKit under the packaged content
security policy. The build fails when a file is not the bytes the manifest records, when the
manifest's commit is not a recorded release's, or when a capture exceeds its budget.

What a capture is: the released window's real interface over the application's synthetic test
data. It is not a photograph of the packaged application on a desktop and shows no real
repository, account or run. Every caption says so, and the Desktop page's limits repeat it. No
capture of the new Updates panel is on the site, because that version is not released; its
screenshots are in the pull request's artifacts.

Nothing was migrated: the same static Nuxt site, one new component (`ProductCapture`), one
composable, one library module, no new dependency. No URL and no heading anchor was removed
(702 frozen anchors pass).

### Measurements

Both builds were generated on the same machine and served locally. The numbers compare the two
builds; they are not what a visitor of the deployed site measures.

| | Base `891b5d5` | This change |
|---|---|---|
| Pages generated | 174 | 178 |
| Homepage document, gzip (budget 35,000 B) | 25,105 B | 26,338 B |
| All client JavaScript, gzip (budget 900,000 B) | 636,998 B | 650,606 B |
| Largest JavaScript chunk, gzip (budget 250,000 B) | 184,723 B | 184,998 B |
| Homepage's own words (ceiling 330) | 289 | 320 |
| Homepage height at 1,440 px | 9,452 px | 11,443 px |
| Homepage height at 390 px | 13,707 px | 15,245 px |
| Largest contentful paint, desktop 1,440×900, median of 5 | 120 ms | 136 ms |
| Largest contentful paint, phone 390×844, 4× CPU and slow 4G, median of 5 | 3,792 ms | 3,912 ms |
| Layout shift, both | 0 | 0 |
| Images on the homepage's first load | 0 B | 84,453 B |

Two things got worse, and are stated rather than averaged away. The homepage is a fifth longer:
the constellation now has a chapter's width instead of sharing the hero, and governance has one
more block. And the phone's largest paint is 120 ms (3%) later. The first version of the hero
fetched its image eagerly and was 500 ms later (4,292 ms); the image now loads lazily, the
headline is the largest paint in both builds, and the remainder is the longer document. Lighthouse
was not run.

### Accessibility, keyboard, no JavaScript, reduced motion

| Check | Result |
|---|---|
| Browser suite, desktop and phone projects | 229 passed, 14 skipped (the environment-gated captures), 0 failed |
| axe, WCAG 2.2 A and AA, light and dark | no violation on 18 routes, `/workflows` and `/desktop` included |
| Without JavaScript | every homepage scene, both new pages and every capture with its caption are readable (`motion.spec.ts`, `desktop.spec.ts`) |
| Keyboard | the header's five links and the page they mark as current; the homepage's first action within 40 Tab presses; every existing keyboard flow |
| Reduced motion | unchanged suites pass; the new pages add no motion |
| Horizontal overflow | none at 320 to 1,920 px on the homepage, none on the new pages on a phone |
| Layout shift on the homepage | below 0.02 (the existing test); 0 measured |
| Unit tests | 265 passed, 15 of them new for the desktop data |
| Design rules, output check, diagrams, hosting dry run | passed |

Not done: the manual checklist (VoiceOver, NVDA, real phones, 200% and 400% zoom) in the
[website guide](../contributing/website.md#manual-accessibility-and-device-checklist).

## The macOS defect

The owner reported that the downloaded 0.1.0 disk image matched its SHA-256 and that macOS called
the application damaged. Reproduced on the published file, on macOS 26.5.1 (Apple silicon), with
the attribute a browser download carries left in place:

| | Published 0.1.0 | This change |
|---|---|---|
| SHA-256 of the disk image | `f3c6a9a7…d13e`, as published | a local build |
| Bundle signature | the linker's ad-hoc signature on the executable only | ad hoc, on the bundle |
| `Info.plist` | not bound | bound (15 entries) |
| Sealed resources | none | 1,488 files |
| Bundled runtime | Bun's own Developer ID signature, inside an unsealed bundle | re-signed ad hoc with the bundle |
| `codesign --verify --deep --strict` | fails: "code has no resources but signature indicates they must be present" | valid |
| `spctl --assess --type execute` | fails with the same signature error | `rejected`: the verdict for software that is not notarized |

So 0.1.0 was not "unsigned, with the usual prompt". Its bundle was never signed as a bundle, and a
checksum cannot show that. The fix is one configuration value, `signingIdentity: "-"`, with which
the bundler signs the runtime, the executable and the bundle in that order and seals it. Nothing
changes the bundle afterwards; the disk image and the update archive are made from it.

What now keeps it fixed: the packaged smoke test, in CI too, fails on a bundle that is not sealed;
the release mounts the disk image it is about to publish, copies the application out, verifies it
and its runtime, checks that the signature's kind is the labelled one, and runs the application's
self-check from that copy; and a release directory without that check's record does not verify.

**Not performed: a double-click in Finder on a clean Mac.** Started from a shell, the self-check of
the copy that still carried the download attribute did not return and was stopped after three
minutes: macOS held the bundled runtime of a build it had not been told to trust. That is
consistent with the first-open prompt and is not evidence of it. The self-check passes on the
same build without the attribute (smoke test, `ok: true`, `verification: verified`). The owner's
first open of 0.1.1 is the missing observation; the guide says what to expect and what to stop at.

An ad-hoc build is still not notarized. The guide, the release notes and the site say so, describe
Apple's per-application "Open Anyway" for a file whose checksum the reader verified, and tell
nobody to turn Gatekeeper off or to strip the attribute.

## Updates

The official updater plugin, behind four native commands that take no parameter. The window never
names a feed, a file, a version or a key; the plugin's own window commands are not granted in the
capability file. An update installs only if its archive verifies against the public key compiled
into the application, with the signed version required, so a feed cannot pair a newer version
number with an older archive.

| Rule | Tested by |
|---|---|
| One operation at a time; a repeated click asks nothing twice | `update.rs`, a check held in flight |
| Never an equal, older or unreadable version | `update.rs`; rehearsal |
| Never installed unless the signature verified | `update.rs`; rehearsal, three ways |
| Never while the dispatcher this application started runs | `app/tests.rs`, with the real runtime child; rehearsal, with the profile lock held |
| Installing asks in a native dialog; declining keeps the package | `app/tests.rs` |
| After installing, this process starts no engine from the replaced bundle | `app/tests.rs` |
| The opt-in installs on quit, once the dispatcher stopped, without a dialog | `app/tests.rs` |
| Automatic checks are bounded and can be turned off | `update.rs` |
| The next start says whether the update took | `update.rs` |
| The window sends no argument; notes from the feed are plain text | component and browser tests |

**Rehearsal with packaged builds.** `scripts/update-rehearsal.ts` built 0.1.1 and 0.1.2 as
packaged applications with a key pair made for the run, served a feed on the same machine and
drove the installed copy through the same verification the window uses. All thirteen cases held:

| Case | Outcome | Installed copy afterwards |
|---|---|---|
| The feed offers this version | nothing to do | 0.1.1, signature valid |
| The feed offers an older version | nothing to do | unchanged |
| An update is offered, check only | reported, not installed | unchanged |
| The archive was changed after signing | refused (`update-signature`) | unchanged |
| The archive is signed with another key | refused (`update-signature`) | unchanged |
| A newer version number with another version's signature | refused (`update-signature`) | unchanged |
| The feed is not a feed | `update-unreachable` | unchanged |
| The feed is unavailable | `update-unreachable` | unchanged |
| The feed names no release yet (the site's baseline) | nothing to do, no error | unchanged |
| The dispatcher's profile lock is held | deferred (`update-deferred`) | unchanged |
| The update installs | installed | 0.1.2, signature valid, engine verified |
| The profile's files | byte for byte the same | |
| Asked again | nothing to do | 0.1.2 |

The keys, the feed, the plain-HTTP address and the version 0.1.2 existed only for that run. It
proves the mechanism; it says nothing about the owner's real key or the public feed, which do not
exist yet. The window's own flow (check, notes, download, install) is tested in WebKit and
Chromium over synthetic data, not against the packaged application.

0.1.0 has no updater. Its users install 0.1.1 by hand once; nothing reaches them remotely, and
nothing here says otherwise.

## The release

A release starts from `apps/desktop/release.json`. The commit on `main` that changes it releases
the version it names, after CI's gate passed for exactly that commit. The plan holds no secret
and refuses a fork, another branch or event, a gate that failed or did not finish, a commit that
does not carry the intent, version fields that disagree, a missing changelog section, a missing
update key, and a version whose tag names another commit. Publication stages a draft on the exact
commit, reads it back, publishes it, and then checks the tag and every public download without a
credential.

**The first run released nothing, and why.** When #193 was merged (`9f8bf5e`), the plan answered
"this commit does not carry the release intent". The script runs from `apps/desktop` and asked git
for `apps/desktop/release.json`, a path git reads relative to that directory, so it found no
commit. Nothing was built, tagged or published. No test ran the lookup from the script's own
directory; one does now. A retry by hand could not help, because it runs the script of the commit
it releases. So the fix's pull request re-issues the intent (its one-line summary is reworded),
and its merge commit is the one that releases 0.1.1. The version was never tagged, so it is still
released once, from one commit.

**A design that was rejected.** The first version started from CI's completion (`workflow_run`).
The repository's security policy blocked it at commit, correctly: that event also fires for pull
requests from forks, and the plan job checked out the event's commit, so unreviewed code would
have decided whether to build with the release secrets. No exception was requested. The workflow
now starts only for a push to `main` that changes the intent, and waits for that commit's gate.

**What this change replaced on purpose.** `tests/release/desktopRelease.test.ts` pinned the old
workflow: a tag push as the only trigger and the Apple secrets as the only build secrets. It is
rewritten, in its own commit, for the new one: the trigger, which step may see which secret, the
order, and what the workflow must never contain. `.github/workflows/` is a protected path; the
security check reports both workflow files as modified, which is the review they should get.

**The feed is not advanced by the workflow.** Its token is read-only, by policy. The release
carries its record; the site serves the feed from the newest record committed under
`releases/desktop/`. One pull request a person merges advances it, as for the npm packages.

## CI: what was measured and what changed

Forty completed runs, 16 to 19 December 2026, read from the Actions API
([`ci-baseline.json`](../../evidence/website-desktop-001/ci-baseline.json)).

| | Wall clock | Linux minutes | macOS minutes |
|---|---|---|---|
| 23 successful pull request runs, median | 23 min | 40 | 61 (32 to 72) |
| 12 pushes to `main`, median | 23 min | 42.5 | 59.5 (55 to 67) |
| One test cell, median of 69 | | 7.0 min | 19.3 min |
| The desktop job, per target (7 jobs) | 6.5 to 10.3 min | | |

- The three macOS test cells are the critical path of almost every run and 59% of all runner
  minutes (2,341 of 3,991). Each runs the whole suite once per Node version.
- The website job ran in 39 of 40 runs, a median of 298 s; the browser suite is most of it
  (217 s in run 50505891719).
- `checks` runs the repository, routing and security suites on Linux; the three Linux cells then
  run them again. That duplicate is under a minute per cell (the largest of those steps takes
  24 s in `checks`).
- Only one of 28 pull request runs skipped the test matrix. Most pull requests touch a package or
  a shared path, where the classifier is right to run it.

What changed:

| Change | Effect | Proof |
|---|---|---|
| Desktop `window` mode: a change to the window alone runs types, the window tests, both browser engines and the production bundle on Linux | skips the native lints and tests, both installers, the smoke tests and the macOS runner for such a change. From the measured steps that is about 2 Linux minutes instead of 9 Linux and 9 macOS; **computed, not measured** | nothing native reads a window file by path; `main` always runs the full mode ("the desktop window is isolated") |
| The desktop job reports its mode; the gate compares it with the decision | a native change whose job ran only the window's checks fails the gate | `tests/ci/gate.test.ts` |
| The base branch's classifier classifies a pull request first | a change to the routing cannot narrow itself; a new top-level path runs everything until merged | `tests/ci/impact.test.ts`, as CI runs it |
| The release intent is a `full` desktop change | a release is never built from a commit whose native checks were skipped | routing plans |

[Routing plans](../../evidence/website-desktop-001/routing-plans-after.json) for 27 representative
changes (website, documentation, window, Rust, capabilities, engine bridge, lockfiles, each package
tier, mixed, renamed, a release record, the classifier, the workflow, a policy, an unknown and an
unusual path, a missing diff, `main`, a schedule) were computed with the base's classifier and with
this one. They differ in two rows only: the window, and the website stylesheet the window imports.

What was not changed, and why:

- **The test matrix.** Running the Bun-only suites once per system instead of once per Node
  version would remove most of the macOS cost. It needs a proof of which tests depend on the Node
  version, and the cell names are part of the release proof for a commit on `main`
  (`tooling/release/candidate.ts`), which is the owner's to change. Recorded as the largest
  remaining saving, not attempted.
- **The duplicate between `checks` and the Linux cells.** At most three Linux minutes per run; removing
  it would make the cells differ from `bun run test`, which a test keeps equal on purpose.
- **Required checks, the ruleset, the main, merge-queue, scheduled, manual and release runs.**
  Untouched.
- **The workflow file is still the pull request's.** A pull request could remove the
  base-classifier step. That file is a protected path and reviewed; the required checks are the
  owner's ruleset. This is stated in the CI guide rather than claimed away.

## Verification

Run on the tested head, on macOS (Apple silicon):

| Suite | Result |
|---|---|
| `bun run validate` | every validator passed |
| `bun run test` | 4,475 passed, 0 failed (25 skipped by their own conditions) |
| `bun run lint`, `bun run typecheck` | passed (11 projects) |
| CI routing, gate and workflow policy tests | 212 passed |
| Desktop: types, engine and release-script tests, window tests | 54 and 40 passed |
| Desktop: window in WebKit and Chromium | 42 passed |
| Desktop: rustfmt, clippy with warnings as errors, native tests | clean; 62 passed |
| Desktop: packaged build and smoke test (macOS) | built; sealed; engine verified; tampered engine refused |
| Desktop: update rehearsal | 13 of 13 cases |
| Website: sources, design rules, unit tests, build, types, output, hosting dry run, diagrams | passed |
| Website: browser suite | 229 passed, 14 skipped |
| Repository policy tests for the desktop (architecture, governance) | passed |
| `comforge security check` | no blocking finding; two protected workflow files reported as modified |

Not run here: the Linux desktop build and its smoke test, and the release workflow itself. Both
run in CI; the release workflow first runs when its intent is merged.

## Limits and what is not done

- **0.1.1 is not released**: it is released by the merge. The site does not mention 0.1.1
  anywhere a reader could take for an offer until its release record is committed.
- **No real first-open test on a clean Mac**, as above.
- **No notarized build.** That needs the owner's Apple Developer identity. The signed path is
  written and tested as policy; it has never run.
- **The captures are fixtures**, not evidence of a live run. No end-to-end run of the packaged
  application against a real GitHub repository was made for this change.
- **Linux**: a preview platform, with no self-update and no code signature. Not rehearsed here.
- **The homepage is longer**, and the delivery story is still told on the homepage, on Workflows
  and on the showcase. Merging the showcase's simulation into Workflows would remove one telling;
  it would also move anchors the tests pin, and was left for a change of its own.
- **The manual accessibility checklist** was not done.
- **CI savings are computed for the `window` mode**, not measured, and the large saving (the macOS
  matrix) was not attempted.
- **The architecture policy** does not yet list `tauri_plugin_updater` among the native toolkit's
  specifiers. It is used in `main.rs` only, where the toolkit is allowed; adding the specifier is
  a policy change of its own.

## Owner actions

1. **Done in revision 1 of the pull request:** the owner generated the update key pair on their
   own computer, stored the private key and its password in the environment
   `comforge-desktop-release`, and supplied the public key (id `9CED4F548EA94006`), which replaces
   the marker in `apps/desktop/src-tauri/tauri.conf.json`
   ([setup](../guides/dispatcher-desktop.md#owner-setup-once)). Back the private key up,
   encrypted, outside the repository and GitHub.
2. **Review the two workflow files and the rewritten policy test** as changes to protected paths.
3. **Merge.** CI then runs for the merge commit, and the release waits for its gate and for the
   environment's approval if you require one.
4. **Open 0.1.1 once on a Mac that never saw it**, downloaded with a browser, and confirm the
   first-open prompt and "Open Anyway" behave as the guide says.
5. **Commit the release record** (`desktop-release-0.1.1.json` from the release, as
   `releases/desktop/0.1.1.json`). That puts 0.1.1 on the site and in the update feed.
6. Optional: an Apple Developer identity for a notarized build; the `tauri_plugin_updater`
   specifier in the architecture policy.
