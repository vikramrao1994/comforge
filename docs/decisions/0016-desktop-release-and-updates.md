# 0016 — The desktop application is released from an intent, sealed, and updates only from signed archives

Status: accepted.

Extends [0015](0015-dispatcher-desktop.md). That record's item 11 (a release starts from a tag
the owner pushes; an unsigned macOS build is a preview) no longer describes how the application is
released: this record does. Everything else in 0015 stands. Keeps
[0001](0001-deterministic-governance.md) (code decides; an issue, a comment or a window
authorizes nothing) and [0003](0003-single-publisher.md) (one publisher, the owner's gate).
Implemented for issue #190, revision 1 ([report](../reports/website-desktop-001.md),
[guide](../guides/dispatcher-desktop.md#release)).

## Context

Desktop 0.1.0 was published on 19 December 2026. Its macOS disk image matched its published
SHA-256, and macOS on Apple silicon refused the application as damaged. The cause was measured on
the published file: the bundle was never signed as a bundle. Its executable carried only the
linker's ad-hoc signature, `Info.plist` was not bound, and no resources were sealed, so
`codesign --verify --deep --strict` failed with "code has no resources but signature indicates
they must be present". That is a broken bundle, not the prompt macOS shows for software that is
merely not notarized. No check in the release looked at the file people download.

Three more facts shaped the rest:

- The application had no way to move to a newer version. A fix reached nobody who did not
  download it again.
- A release needed a tag pushed by hand after the merge, a second manual step whose only content
  was a version already written in three files.
- The workflow's token is read-only by policy, and stays so. Nothing in a workflow can commit to
  the repository.

## Decision

1. **macOS bundles are always sealed.** `bundle.macOS.signingIdentity` is `-`: without an Apple
   identity the bundler signs the bundled runtime, the executable and then the bundle ad hoc,
   which binds `Info.plist` and seals every resource. The disk image and the update archive are
   made from that bundle; nothing changes it afterwards. With an Apple identity in the release
   environment the build is signed with it and notarized instead. A configured identity that
   fails fails the release: there is no falling back to ad hoc.
2. **A build is called what was verified of it.** Three states: `signed` (a Developer ID
   signature and a notarization, both verified), `adhoc` (sealed, no identity, not notarized) and
   `unsigned` (Linux packages, which have no such signature). The state is compiled into the
   binary, written in the file name (`-adhoc-preview`), the release notes, the window and the
   release record. An ad-hoc build is never called signed, Apple-verified or notarized, and a
   macOS build is never released `unsigned` again.
3. **The file people download is what is checked.** The release mounts the disk image, copies the
   application out, verifies its signature and the bundled runtime's strictly and deeply, checks
   that the signature's kind is the labelled one, and runs the application's own self-check from
   that copy. The update archive is unpacked and verified the same way. The packaged smoke test,
   in CI too, fails on a bundle that is not sealed.
4. **Updates are a second, separate trust.** The official Tauri updater verifies an update
   archive against a public key compiled into the application. The private key is the owner's,
   exists only in the protected release environment, and is not Apple's: it says who built the
   update, not that Apple checked it. `requireSignedVersion` is on, so a signature is valid for
   one version only and a feed cannot pair a newer version number with an older archive.
   Downgrades are off, in the plugin and again in the application's own check.
5. **Without the owner's key there is no updater and no release.** The committed configuration
   holds a marker where the public key goes. A build with the marker contains no updater and says
   why; the release plan refuses to start; and a release build without the private key fails
   before it builds. An update archive is never shipped unsigned.
6. **The window asks; the native side decides.** Four commands without parameters: what is known,
   check, download, install. The window never names a feed, a file, a version or a key, and the
   plugin's own window commands stay ungranted in the capability file. Release notes come from
   the feed, which is not signed: they are shown as bounded plain text.
7. **An update never interrupts work.** It is not installed while the dispatcher this application
   started is running, and installing ends the engine process first so that one version's code
   never runs on the other's files. Installing asks in a native dialog and restarts. The one
   automatic path is opt-in: download in the background and install when the application quits.
   Checks are bounded: once shortly after the start, then every six hours, and they can be turned
   off. The application's configuration, the dispatcher's ledger and stored secrets are outside
   the bundle and are not touched.
8. **A release starts from a release intent.** `apps/desktop/release.json` names the version, a
   summary and the changes. The commit on `main` that changes it releases that version, after CI
   passed for exactly that commit. The plan refuses a fork, a pull request, another branch, a
   failed or cancelled CI run, a commit that does not carry the intent, version fields that
   disagree, a missing changelog section, a missing update key, and a version whose tag names
   another commit. A retry by hand releases the intent's own commit or nothing. The workflow
   starts only for a push to `main` that changes the intent, and then waits for that commit's CI
   gate. It does not start from CI's completion (`workflow_run`): that event also fires for pull
   requests from forks, and a job that then checks out the event's commit runs unreviewed code
   next to the release environment. The repository's security policy blocks that trigger, and
   this workflow does not ask for an exception.
9. **Publication is staged, read back, then published.** The release is created as a draft on the
   exact commit with the owner's release credential, downloaded again and verified against its
   own records, and only then published, which creates the tag. A file that is already there with
   the same bytes is not uploaded again; other bytes stop the run. After publication the tag and
   every public download are checked without a credential.
10. **The update feed advances last, in a reviewed commit.** The release carries its record. The
    feed installed applications ask (`https://comforge.dev/desktop/updates/preview.json`) is
    generated by the website from the newest record committed under `releases/desktop/`. A
    person merges that commit. Until then the previous feed stays, so an incomplete or withdrawn
    release is never offered. The feed lists supported, self-updating platforms only: macOS on
    Apple silicon. It names each version's own file, never a "latest" address.

## Consequences

- One step is still a person's after the merge that releases: committing the release record, as
  for the npm packages. It is what advances the feed. Doing it from the workflow would need a
  credential that can write to `main`, which this change does not add.
- The environment `comforge-desktop-release` is the owner's gate. If it requires a reviewer, a
  release waits for that approval; nothing here removes or weakens it.
- 0.1.0 has no updater and cannot be reached by a feed. Its users install 0.1.1 by hand once.
  0.1.0's files stay as published.
- An ad-hoc build is still not notarized. macOS asks before it opens it the first time, and the
  documentation says so without telling anyone to turn a system protection off. A notarized build
  needs the owner's Apple Developer identity.
- Linux packages update by installing the newer package. The application says so instead of
  replacing a system package.
- Losing the update key means installed applications cannot verify anything signed with a new
  one: they stay on their version until their users install a release by hand. The key's backup
  and rotation are the owner's ([guide](../guides/dispatcher-desktop.md#release)).
- The application gains the updater plugin and its network client. The native shell's own code
  still opens no connection: the architecture rule against network imports there is unchanged.
- Two headless flags exist, `--update-check` and `--update-install`. They run the same
  verification as the window, refuse while the dispatcher's profile lock is held, and are how the
  update path is rehearsed between two packaged builds (`scripts/update-rehearsal.ts`).

## Amendment (#223): the runtime's one entitlement

Bun compiles JavaScript to machine code only if its own signature allows it under the hardened runtime.
Tauri signed the bundled copy again without any entitlement, so Studio 0.1.0 to 0.1.11 ran the engine in
an interpreter ([found in #211](../reports/studio-perf-001.md#idle-cpu-and-the-missing-jit)). The owner asked for
the narrow correction.

- **One entitlement, one program.** `comforge-runtime` is signed with `com.apple.security.cs.allow-jit` and
  nothing else. This is an exception to the hardened runtime: that process may have memory that is
  written and then executed, through `MAP_JIT`. It makes a memory-corruption fault in the runtime easier to
  exploit, which is the price. Unsigned executable memory, library validation, page protection and `DYLD_*`
  variables stay as macOS enforces them. Bun's own guide lists more entitlements; they were not needed.
- **Not through Tauri's setting.** `bundle.macOS.entitlements` reaches every executable, the application with
  its web view too. Instead `beforeBundleCommand` runs `scripts/sign-runtime.ts`, which signs the staged
  runtime, and `bundle.macOS.files` places it. Tauri copies such a file before it seals the bundle and
  does not sign it again, so the order is inside out and nothing is changed after the seal.
- **It refuses rather than falls back.** The staged runtime must carry the signature of Bun's publisher, the
  entitlements file must hold exactly that one, the result must verify and must really compile. Otherwise
  nothing is left for the bundler and the build stops.
- **Checked on what people download.** Every Mach-O file of the disk image's application and of the update
  archive's is listed with its entitlements. The release stops if the runtime's is missing, if anything
  else has one, if a file lacks the hardened runtime, or if the installed runtime does not compile. The
  smoke test, in CI too, checks the same and that a change after the seal is noticed.
- **What the runner cannot show.** GitHub's hosted macOS runner lets a hardened runtime compile without the
  entitlement, so "it compiles" proves nothing there. The list of entitlements is what stops a release. That
  the runtime compiles because of it, and not without it, was shown on a Mac that enforces it.
- **With a Developer ID** the runtime is signed from the same certificate, through a keychain and a keychain
  list of its own that are deleted afterwards. That path was tried with a certificate made for a test. A
  real Developer ID and a notarization with this entitlement are **not verified**: the owner has set up
  neither.
- Linux is unchanged: its packages have no such signature.
- **Going back** is a release without `tauri.macos.conf.json` and the signing step. Installed copies get it
  through the ordinary signed update.
