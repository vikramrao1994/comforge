# 0015 — A desktop shell around the published dispatcher, never a second dispatcher

Status: accepted.

Extends [0014](0014-local-dispatch.md): the dispatcher stays `@comforge/dispatch`, and the desktop
application is one more host of it, like the CLI. Keeps [0001](0001-deterministic-governance.md)
(deterministic code decides; nothing a window, an issue or an agent says authorizes anything) and
[0002](0002-published-harness.md) (released packages govern; a host pins them exactly).
Implemented in `apps/desktop` for issue #183 and its three revisions
([report](../reports/desktop-001.md), [guide](../guides/dispatcher-desktop.md)).

## Context

Running the dispatcher takes a terminal: a configuration file written by hand, `dispatch doctor`,
`authorize`, `watch`, `answer`, `recover`. Issue #183 asked for a first-party desktop application
that covers ordinary operation without one, and its first revision added the repository's own
Comforge setup (the onboarding the CLI already offers). The second revision fixed the window's
technology: Vue 3, like the website.

Four facts from the audit decided the shape:

- `@comforge/cli` is a library with an injectable runtime, and every dispatcher and onboarding
  operation is one of its commands with a structured result. The repository's GitHub and
  lifecycle ports live inside the CLI, so a host that wants the dispatcher's real behaviour runs
  the CLI's commands, not the SDK with ports of its own.
- The dispatcher finds its own helper script on disk next to its module, and starts it with the
  runtime's own executable. A single compiled binary breaks that.
- The dispatcher's state is the file ledger; nothing in it stops two watchers on one state
  directory (compare-and-swap and leases make that safe, not exclusive). No pid file exists.
- Several things a mockup might show have no engine operation: no local "deny", no local
  "revoke" (a local grant is withdrawn through the configuration's revocation list), no built-in
  credential-store secret provider. Windows is refused by the ledger.

## Options considered

- *Reimplement the queue, the state machine or the authorization in Rust.* A second source of
  truth for the decisions [0014](0014-local-dispatch.md) took, drifting from the first release
  on. Refused.
- *Call the SDK from a sidecar with the application's own tracker and lifecycle ports.* The ports
  are where a specification is verified and a delivery is governed; a second implementation of
  them is a second dispatcher. Refused.
- *Compile the engine and a runtime into one executable.* Needs the published code patched at
  build time and loses the proxy helper. Refused.
- *Electron.* A larger runtime to keep patched, and no advantage here: the window needs no Node.
  Refused.
- *Loosen the window's content security policy for the component library.* Nuxt UI injects two
  inline styles at start; allowing inline style for convenience would be a standing exception.
  Refused: the two are replaced (below).
- *Chosen: a Tauri shell, a Vue window with no privilege, and the published engine, unmodified,
  as files.*

## Decision

1. **The engine is the published release, as files.** The application bundles a pinned Bun
   runtime and a production install of the exact `@comforge/cli`, `@comforge/dispatch`,
   `@comforge/knowledge` and `@comforge/validation` versions in its own lockfile (install scripts
   off), with an integrity manifest of every file. The digest of that manifest is compiled into
   the native binary; a packaged application verifies the tree before it starts the engine and
   refuses a changed, added or missing file. The runtime executable itself is covered by the
   bundle's code signature, not by the manifest (signing rewrites it).
2. **One protocol, one route table.** The native side talks to the engine over newline-delimited
   JSON (`comforge-desktop-engine/v1`): bounded lines, generated request ids, a timeout per
   request, and a handshake that must report the protocol and the pinned versions or the engine
   is not used. Every method is one CLI invocation built from validated parameters. There is no
   generic route, no flag or path passed through, and no parsing of human output. A request whose
   answer does not arrive is reported as unknown and is never sent again.
3. **The window has no privilege.** It may call the application's own typed commands and nothing
   else: no shell, filesystem, HTTP or plugin capability, a content security policy without
   inline script or style, no remote content. It names a job, a repository handle or a plan; the
   native side resolves paths, builds URLs and decides.
   *Amended for issue #208:* an attached file is never a document of this window. Its bytes reach
   it as data, checked, and are drawn as an image (an HTML mockup inside an SVG image, which a
   browser renders without scripts, network or interaction), on a canvas (a PDF) or by a media
   element. The policy gained one source for that, `media-src blob:`: media the window's own code
   made from checked bytes. Frames, objects, plugins and every remote source stay refused.
4. **Every change is confirmed natively, with the engine's scope.** A control (authorize, answer,
   cancel, retry, recover), a configuration save, a setup write, a stop-with-cancel and a secret
   removal each open a system dialog whose text is built natively from what the engine reports.
   A compromised window cannot approve itself. A local authorization names the exact
   specification digest or reviewed head the person was shown; the native side and the engine
   both check it again.
5. **One runtime owner per profile, by process identity.** The application starts at most one
   runtime child (the engine's own `dispatch watch`), under an operating-system file lock whose
   record names the child by process id and start time. A second window is refused; a runtime a
   crashed session left behind blocks a new one until it has drained; a dispatcher started
   elsewhere (seen by the engine's own heartbeat) is observed and can be paused, never stopped or
   replaced. Stop is the engine's contract: one signal drains, a second cancels; only after a
   bound is the application's own child killed. Nothing restarts automatically.
6. **Attended means the person said so, in a native dialog.** The engine honours an attended run
   only when its embedder says a person is present. The CLI answers with "a terminal"; the
   application answers with a native confirmation at each start, and the runtime drains when the
   window's process goes away, as the CLI's does on hang-up. An unattended run still needs a
   declared deployment whose checks hold; the application adds no way around that.
7. **Configuration is written once, natively.** A save is validated by the engine's own schema,
   then written under a lock only if the file is still the revision the person opened, through a
   private temporary file and a rename, keeping the previous content beside it. A change that
   lets an agent do more is named in the confirmation.
8. **Secret values never enter the window.** A value is typed into a system prompt, stored in the
   operating system's credential store, and handed only to the runtime child's environment under
   the configuration's existing `environment` source and phase bindings. No command returns a
   value or accepts one from the window. Without a credential store nothing is kept: there is no
   plaintext fallback.
9. **Repository setup is the published onboarding, previewed and bound.** Discovery is `doctor`,
   offline and read-only. A setup or agent-skill preview becomes a plan bound to the repository's
   head and the preview's exact content; applying it takes the same preview again, refuses a
   difference, a running job in that repository or an expired plan, and never passes `--force`.
   What it writes is a local proposal: the trusted configuration is the remote base branch.
   The same plan carries the hook installation, policy edits and package updates: a policy draft
   is judged by the published policy engine (`diffPolicy`), written only at the revision that was
   previewed, with every relaxation named in the confirmation.
10. **The window is the website's design system.** Vue 3 and Nuxt UI in its plain Vue mode; the
    website's stylesheet is imported as it is (one owner of the tokens) and its logo component is
    reused. Nuxt UI's start-up colour scale is a static stylesheet with a drift test, and its
    colour mode is a few lines that follow the system, because both otherwise insert inline style.
11. **Releases come from an owner's tag on main.** `desktop/v<version>`, checked against the three
    manifests and the actor, built and signed in a protected environment, labelled signed only
    after the signature and notarization verify, published with the owner's release credential.
    The workflow's own token stays read-only. The policy is per platform and in one tested
    function: a supported platform built unsigned makes a pre-release; a preview platform (Linux)
    is labelled preview and never makes one by itself.
12. **The desktop's code is governed by this repository's harness.** Its Rust, TypeScript and
    boundaries are domains and rules of the existing architecture and hygiene policies, read by
    the published engine (the Rust analyzer included); the native shell's privileges each have
    named owner modules (processes, keychain, toolkit, signals; no network at all), the window
    reaches the native side only through the typed bridge, and the engine bridge starts no
    process. Vue components, which no analyzer reads, have their imports checked by a test.

## Consequences

- An engine fix reaches the application by pinning a new release in its lockfile, never by a
  local patch. The application's version is its own (`desktop/v…`), independent of the packages.
- What the engine cannot do, the application does not offer. A local grant is withdrawn by
  cancelling the job or through the configuration; there is no "deny" that records a refusal.
- Same-user execution is still not a sandbox ([0014](0014-local-dispatch.md)). The application
  says so at every attended start and does not describe itself as isolation.
- A native confirmation per change is deliberate friction. It is the only place a decision is
  taken, so it cannot be turned off.
- No build provenance attestation is made: it needs `id-token: write` and `attestations: write`,
  and the repository's security policy does not let a change widen workflow permissions. Adding
  it is an owner change to that policy, in a change of its own.
- GitHub sign-in is the GitHub CLI's own browser sign-in, started from the application; the
  token stays in the GitHub CLI's store. Agents' sign-in commands are interactive programs: the
  application shows them and checks again, and never asks for a password or an API key.
- CI installation and an onboarding pull request have no Comforge command, so they are guided
  steps, not buttons.
- A new privileged use in the native shell (a process, the network, the keychain) fails the
  architecture check until the policy names its owner, a change the owner reviews.
- Windows is not built (the engine refuses it). macOS on Intel is not built or tested.
- The event view is a projection read with the engine's cursor when the record changes (every few
  seconds before 0.1.11, and where changes cannot be watched), deduplicated by
  event id; the engine keeps each job's last 100 events, and a gap is shown as a gap.

## Amendment (#196): specifications, artifacts, knowledge and notifications

Issue #196 ([report](../reports/desktop-workspace-001.md)) adds operations to the application
within this decision; none changes it.

- **Bundled packages.** The engine also pins `@comforge/artifacts` (0.2.1 at the time), the
  optional package the CLI's `artifacts` commands load. It is installed and verified like the
  four others.
- **Publications are plans too.** A specification (`spec publish`) and attachments
  (`artifacts attach`) follow point 9: a dry run remembered natively and used once, the same dry
  run repeated at apply and refused if it differs, and a system dialog built from the engine's
  answer. They write to GitHub, not the checkout, so they are not bound to the checkout's head
  and not held back by a running job. Publishing a specification authorizes nothing; the dialog
  says so. A specification's body reaches the CLI as a private temporary file, like a grant.
- **Files are chosen natively.** The window receives handles to files picked in the system's
  open dialog, never a path; each is checked again at every use (a regular file this user owns,
  1 byte to 25 MiB, not a link, not a credential's file name). This adds one window command,
  `artifact_pick`, and one more, `notify_test`; neither starts a process or reaches the network.
- **Notifications follow the record.** The native side notifies only for a state the record
  shows, once per job, category and change; by default it names nothing on a locked screen and
  says nothing while the window is in front. The job a notification names opens when the person
  brings the window forward, never by itself. A notification never acts.
- **Feedback stays presentation.** Toasts and the activity history are derived from the engine's
  answers and the journal; marking an entry read changes nothing about a job.

## Amendment (#198): repository permissions and development values

Issue #198 ([report](../reports/desktop-permissions-001.md)) adds operations within this
decision; none changes it.

- **`.env` files are read natively, as data.** Two window commands: `env_discover` (names and
  statuses of fixed file names in the routed checkout, never a value) and `env_import` (the
  selected values of one discovered file into the credential store, after a system dialog that
  names them). The file is bound as discovered and refused if it changed; a file of another
  repository's checkout is refused; a store failure restores the earlier values. Neither command
  starts a process or reaches the network, and neither takes a path from the window.
- **Permissions are a draft of the dispatch configuration.** They are saved like any
  configuration change (point 7): validated by the engine, confirmed with what widens, written
  atomically with a backup. Research tools, a weaker test-first mode and raised limits are named
  as widenings.
- **What a job runs under is the engine's to bind.** From dispatch 0.7.0 an authorization binds
  each agent's effective policy digest, and the engine holds a job whose policy changed; the
  window shows the reason, it does not decide it.
- **The bundled engine decides what is offered.** A setting the bundled engine's version would
  refuse is shown as unavailable, never offered; it becomes available when a release raises the
  pins, as every engine change reaches the application (see Consequences).

## Amendment (#201): the updater's threads, a crash record and a workflow view

Issue #201 ([report](../reports/desktop-workflow-003.md)) adds no command, permission or route;
none of it changes this decision.

- **The updater never blocks on the runtime from a command.** The window's commands run inside a
  task on Tauri's tokio runtime, where `tauri::async_runtime::block_on` panics, and the release
  profile aborts on a panic: 0.1.3's "Check for updates" ended the application this way. Each
  updater future (check, download) now runs to completion on a short-lived thread of its own
  (`settle` in `main.rs`, the runtime's one owner under the architecture policy). Verification, the order of the operations and every refusal are unchanged.
- **A stop on a panic leaves a record of allowlisted facts.** A panic hook writes
  `last-crash.json` in the application's own configuration folder: a category chosen from a fixed
  list by matching the panic's shape (never its text), the crate-relative source location, the
  version and the time; no message, thread name, path, repository, job, output or credential. The
  file is created exclusively with mode 0600 (a link at its name is removed, never followed), read
  only as a small regular file, once, then removed. The window says so once; it leaves the
  computer only in a diagnostics export the person writes.
- **`--update-check` and `--update-install` run where the window's commands run**: inside a task
  on Tauri's runtime, so the packaged update rehearsal exercises the window's context. They are
  also the recovery for 0.1.3 and 0.1.4, whose window check aborts (verified on both releases).
- **The window shows workflows and executions; it does not run them.** The execution map and the
  workflow view are projections of the engine's records (`execution.ts`). No stage is drawn,
  reordered or advanced by the window; selecting one reads; an authority change still goes
  through point 4's native confirmation.
- **Two engine lanes, one authority.** The engine answers one request at a time, so a slow read
  held every request behind it. A second engine process, the read lane (`engine::READ_LANE`),
  answers only reads that write nothing anywhere: the dispatcher's doctor, a repository's doctor,
  hook status, policy reads, artifact and review lists, and since 0.1.9 readiness, capabilities and the
  configured MCP servers. Every control, plan, apply, configuration
  and knowledge operation and the queue's own reads stay on the one authority lane, in order, so no
  two changes ever run at once. The read lane is the same verified engine with the same launcher
  and environment; it starts when first needed and ends with the authority lane (before an update
  replaces the bundle, and at quit). No bridge method and no permission is added.
- **Reads are paced to what can change.** The window reads the configuration and the update state
  at most once a minute while idle, and a repository's offline doctor at most once a minute and
  one repository at a time.

## Amendment (#211): reading when the record changes

Issue #211 ([report](../reports/studio-perf-001.md)) adds one window command within this decision;
no authority, route or engine operation changes.

- **The native side says that the record changed, never what changed.** `changes.rs` watches the state
  directory the engine's configuration names (inotify on Linux; on macOS the system's file events and,
  because those arrive late while anything on the computer writes many files, the kernel's own for the
  128 records that changed last, `nearby.rs`) and `changes_listen` passes one of
  three words to the page: `record`, `heartbeat` or `lost`. It opens no file and derives no state. The
  window then reads through the engine, with its cursor, as before: the engine's answer stays the only
  source, so a lost or repeated signal can delay a read and can never change what is shown.
- **The short interval stays where signals cannot be had.** `runtime_state` says whether the directory
  is watched. If not, or after a failed read, or while a runtime starts or stops, the window reads
  every four seconds. Otherwise it reads on a signal, at least every half minute, one read at a time,
  and rests as long as the last read took.
- **The engine is verified before it starts, earlier.** The same verification of every file runs on
  threads of its own from the start of the process. Nothing starts an engine before its answer, and a
  refusal is final for the process, as before.
- **The read and audit lanes rest.** An engine process of either lane that owes no answer ends after a
  minute without a request; the next request starts it again, from the tree verified at the start, as
  a lane's first start always was. The authority lane stays.
- **Not done: a list of trusted timestamps instead of hashing.** It would accept a changed file whose
  times were put back. Hashing every file costs less than the window's own start, beside which it runs.

## Amendment (#223): a repository without the dispatcher

Issue #223 ([report](../reports/studio-experience-001.md)) makes a repository of use on its own. The trust
boundary stays: the window names no path, and nothing new writes to a repository or to GitHub.

- **A folder from the native picker is enough.** Audits, policies, the dependency picture and knowledge
  were always read by handle; the window had offered them only for a routed repository. `recent.rs` keeps
  the last eight chosen folders in the application's private profile. Two window commands list them, as
  handles, and take one off. Each folder is checked again as a checkout whenever it is used. The window
  keeps a routed repository's key and last tab in its own storage, never a path or a handle.
- **One read was added, `architecturePlan`**: the published `comforge architecture plan`, unchanged. It runs in
  the audit lane, because it parses every source file.
- **Nothing waits behind an audit, nor an audit behind a look.** A request that waited in that lane was given
  up after two minutes, and giving up ends the lane's process, and with it the audit. The native side now
  refuses either while the other runs.
- **An opened folder runs nothing.** The pinned knowledge package does not switch off a program that the
  repository's own Git configuration names, and the Rust analyzer's `cargo` is the one a
  `rust-toolchain.toml` can name by path. Until the packages handle both, the native side refuses to search,
  or to read the imports of, an unrouted folder that names such a program, and rustup downloads nothing for
  it. A review found the first and a measurement led to the second; audits withhold these files. Since revision R1 the
  answer has to be plainly clean: Git's effective configuration is asked for with its includes and its
  worktree part, and one that cannot be read whole refuses the folder, as does a toolchain file that cannot.
- **Whether a policy file is the trusted one is compared, not guessed.** The native side compares the blob
  ids of the file in the folder, at `HEAD` and on the remote's base branch as last fetched. No repository
  filter runs and nothing is fetched. The window claims that a rule is run only for a validation command
  that names the engine.
- **A quick audit has no plan screen when started in one step.** It runs nothing of the repository and
  starts no agent. A deep audit keeps its plan and its native confirmation.
- **One recommendation a screen (revision R1).** The window proposes at most one action, from recorded state, and
  draws every other one quietly. Looking at one item at a time is the same list: it grants nothing, sends nothing
  and moves on only when the person does. What was chosen and an edited draft are kept in the web view's
  session storage, so a reload of the window loses neither; they go when the application ends.
- **Not done: a button that runs the repository's own tests.** No published command does that outside an
  initiative, and a general one would be a shell for the window. The declared commands are shown.
