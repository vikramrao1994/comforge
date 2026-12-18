# Desktop 001: Comforge Dispatcher Desktop, the first desktop host of the dispatcher (issue #183)

A desktop application that runs the published dispatcher without a terminal for ordinary work:
connect GitHub and a repository, start listening, authorize a job, answer an agent, follow the
job to its pull request, and set up Comforge in a repository. Specification: issue #183 (digest
`1753a1c9…`) with its three owner revisions: repository onboarding and configuration (1), Vue 3
instead of React (2), and reuse of the website's components (the owner's instruction during the
work). Decision: [0015](../decisions/0015-dispatcher-desktop.md). Guide:
[run the dispatcher from the desktop application](../guides/dispatcher-desktop.md).

| State | desktop application 0.1.0 (`apps/desktop`), bundling `@comforge/cli` 0.25.0 and `@comforge/dispatch` 0.5.0 |
|---|---|
| candidate | yes: this branch. Unsigned installers were built and smoke-tested on macOS arm64 on the author's machine |
| merged | no: the owner's decision |
| published | no. No tag exists; `desktop-release.yml` publishes only from an owner's `desktop/v…` tag on `main`, after the owner approves the `comforge-desktop-release` environment |
| signed | no. No signing identity was available; the build labels itself "Unsigned preview" |
| npm packages | unchanged: no package source changed, so no release intent and no npm release |

## Audit

Read before any change, at base `ce07dc44` (dispatch 0.5.0, cli 0.25.0 published):

- **Machine surface.** Every `comforge dispatch` action returns a structured result with
  `--json`; `status` is the queue listing; `events` pages with a cursor; `doctor` returns checks
  with ids. The CLI is a library with an injectable runtime, including whether a person is
  present. The repository's GitHub and lifecycle ports are private to the CLI.
- **Persistence.** A file ledger, not SQLite: immutable versions per record under the state
  directory, a heartbeat file, per-target webhook state. The specification's "SQLite" does not
  describe this release; "as implemented" does.
- **Ownership.** Several watchers on one state directory are tolerated by compare-and-swap and
  leases; nothing makes one exclusive. A repository is fenced to one state directory per account.
- **Stop and pause.** `pause` and `resume` are a shared flag; the watch loop drains on the first
  signal and cancels running jobs on the second; a job's cancel is honoured by its holder.
- **Missing operations.** No local deny, no local revoke verb, no secret provider in the CLI, no
  streaming output from `watch`. Windows is refused.
- **On-disk layout.** The dispatcher starts its proxy helper from a script beside its own module,
  with the runtime's executable.
- **Onboarding.** `doctor` reports the onboarding state and every capability with a status and a
  next step; `init` and `agent install` preview by default and write only with `--write`.
- **Repository rules.** Apps live outside the workspace with their own lockfile and may not import
  a workspace package by path; the workflow set, the CI job set and the commit scopes are pinned
  by tests; the security policy blocks a change that widens a workflow's permissions.

## What was built

- **Engine bridge** (`apps/desktop/engine`): the protocol, a route table of 30 methods (each one
  CLI invocation from validated parameters), the request loop, and the runtime child, which is
  `dispatch watch` with a start line, an exit line and a drain when its owner's pipe closes.
- **Native shell** (`apps/desktop/src-tauri`): the engine client (bounded lines, timeouts,
  handshake, integrity verification), the runtime supervisor, the profile lock, the
  configuration writer, the credential-store secrets, repository handles and reviewed plans, and
  23 typed commands with native confirmation for every change.
- **Window** (`apps/desktop/ui`): Vue 3 with Nuxt UI, the website's stylesheet and logo. Setup,
  inbox, jobs, job, approval, repositories, repository (governance and dispatcher tabs),
  settings.
- **Packaging and release**: a staging script for the engine tree and its integrity manifest, a
  packaged smoke test, the release checks, and two workflows' worth of CI (job `desktop`) and
  publication (`desktop-release.yml`).

Mockup actions without an engine operation are mapped or left out: "Deny" on an approval is
leaving the job unauthorized or cancelling it; "Connect" for a remote receiver is a pointer to
the configuration, since webhook targets carry key material the window must not edit.

## Verification

Run on macOS 26.5 (arm64) at the candidate's head. Nothing below used a credential, a model or
the network, except where a row says so.

| Suite | Result | What it proves |
|---|---|---|
| `bun run test:engine` | 31 pass | the route table has no generic route and no writing flag on a read; identifiers are checked before the CLI; real queue state (seeded by the pinned dispatcher) is read, paused, cancelled; forged and stale controls are refused with the engine's codes; the runtime child refuses a disabled or undeclared deployment, runs attended only with consent, and drains when its owner's pipe closes; repository setup previews write nothing, apply keeps the owner's values, and a repository without a GitHub remote is not written on a guess; release rules |
| `bun run test:ui` | 25 pass | truthful labels (approval, publication, merge and cleanup are distinct; unknown stays unknown); the inbox order; incremental events without duplicates; polling stops with the shell; a lost control answer is unknown and not resent; an approval sends the shown digest once; agent text is rendered as text; the static palette equals what Nuxt UI would inject |
| `bun run test:e2e` | 20 pass (WebKit and Chromium) | the window renders styled under the packaged content security policy with no violation; no accessibility violation (WCAG 2 A and AA) on inbox, setup and question, light and dark; approval and answer work from the keyboard |
| `bun run test:native` | 39 pass | supervisor drain, cancel, bounded kill of its own child only, no restart after a crash; one owner per profile, by process identity; stale, linked and shared-directory configuration saves refused, concurrent saves apply once; a changed, added or missing engine file refuses the engine; the environment is an allowlist; secrets reach only the runtime child and no read, state or export; controls need confirmation and show the engine's scope; and the command layer against the real engine and the real runtime child (start once, heartbeat, double launch refused, drain) |
| packaged smoke (`bun run smoke … --launch`) | pass | the built application verifies its 1,481 engine files and completes the handshake; three tampered copies are refused; a real launch on an empty profile loads the window and reaches the native side; no listening port; no runtime started by itself; no process left after quit |
| `tests/ci`, `tests/release` | 464 pass | the `desktop` job and category, and the release workflow's triggers, environment, secrets, signing rule and read-only token |

Measured on that machine over two launches, not a benchmark: window loaded and first native call
0.6 s and 1.2 s after launch; idle after 6 s: application 97 to 98 MiB and engine 60 to 61 MiB
resident, 0 to 0.3% CPU; the
disk image is 28.4 MiB and the application bundle 73 MiB. The window refreshes every 4 seconds
while visible, so a change reaches it within that interval; that latency was not measured
separately.

## Acceptance, by row of the issue's matrix

| Area | Status | Evidence, and what is simulated |
|---|---|---|
| Clean install | partly real | packaged self-check and launch with an empty profile and a minimal search path; a machine without any JavaScript runtime was not used |
| Setup | fixture | missing agent blocks the start (`doctor-failed`); invalid folder and missing remote refused. A revoked GitHub sign-in was not exercised |
| Repositories | fixture | duplicate route and folder refused; invalid command refused by the engine's schema; external edit gives `config-stale`; other fields kept |
| Authorization | fixture | wrong-digest and forged grants refused; unsigned local grant bound to the shown digest. A grant published remotely but not yet received was not exercised against GitHub |
| Intervention | fixture and window | question shown as untrusted, answer bound to its request; a stale attempt is the engine's refusal (not separately exercised here) |
| Runtime | real child | double launch, drain, cancel, external runtime observed and never killed |
| Recovery | partly | crash shown and not restarted; owner record survives a crashed owner. Power loss, sleep and a restart during a push were not exercised |
| Events | fixture | duplicates, reordering, cursor paging and gaps. Remote delivery is the engine's own report, not exercised against a receiver |
| Job lifecycle | model | each step shown only when recorded. A real merge and cleanup were not observed |
| Secrets | fixture and real child | values only in the runtime child's environment; absent from reads, state, exports and the window. The credential store itself was replaced by a memory store in tests; the system store was not written by a test |
| IPC | real | unlisted commands and methods, traversal, links and injected flags refused |
| UX | real browsers | keyboard, focus, contrast, both themes, narrow window. A screen reader was not used by a person |
| Notifications | fixture | opt-in, redacted, once. Clicking a notification focuses the application and opens that job on the next refresh; the system's own click callback is not used |
| Integrations | by design | no receiver is needed or contacted; invalid signatures are the engine's refusal |
| Packaged smoke | real, macOS arm64 only | above. Linux is built and smoke-tested only in CI; it has not run yet |
| Release | not performed | no tag, no signing identity; candidates only |
| Real end-to-end | not performed | no agent was launched and no pull request opened: that needs a separate authorization and a disposable repository |
| Onboarding (revision 1) | fixture | Go repository: discovery, preview, stale plan, apply, the owner's file kept, "local plan" not readiness. Mixed-language and monorepo detection rely on the engine and were not exercised here |

## Known limitations

- **Unsigned.** macOS shows its warning for an unsigned application; the application and its file
  name say "unsigned preview".
- **No provenance attestation**, by the security policy's rule on workflow permissions
  ([0015](../decisions/0015-dispatcher-desktop.md#consequences)).
- **Linux is unproven** until the CI job has run: the build, the credential store and the
  password prompt (`zenity`) were not exercised on a Linux machine.
- **Sign-in is guided, not performed**, for GitHub and for agents.
- **Not automated in the Governance tab**: structured policy editors, package upgrades, hook and
  CI installation, an onboarding pull request. Their state and documented step are shown.
- **Revocation of a local grant** is cancelling the job or editing the configuration's
  revocation list; the engine has no local revoke.
- **The corrected dispatcher releases of pull request #184** are not pinned: they are not
  published. Pinning them is a lockfile change once they are.
- **No automatic update**, and no start at login.
- The website's own pages do not list the application; its guide and this report reach the site
  through the documentation.

## Owner actions before a release

1. Create the environment `comforge-desktop-release` with yourself as required reviewer, allowed
   for `desktop/v*` tags, holding the release credential (`COMFORGE_APP_ID` and
   `COMFORGE_APP_PRIVATE_KEY`, or `COMFORGE_RELEASE_TOKEN`) and, for a signed build, the Apple
   signing secrets named in `desktop-release.yml`.
2. Merge, then push the tag `desktop/v0.1.0` on the merged commit.
3. Decide whether to allow `id-token` and `attestations` for provenance: a policy change of its own.
