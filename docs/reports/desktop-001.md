# Desktop 001: Comforge Dispatcher Desktop, the first desktop host of the dispatcher (issue #183)

A desktop application that runs the published dispatcher without a terminal for ordinary work:
connect GitHub and a repository, start listening, authorize a job, answer an agent, follow the
job to its pull request, and set up and govern Comforge in a repository. Specification: issue
#183 (digest `1753a1c9…`) with its owner revisions: repository onboarding and configuration (1),
Vue 3 instead of React (2), the remaining implementation and release readiness (3), and the
desktop's own code governed by this repository's harness (4, with its clarification), plus the
owner's instructions during the work: reuse the website's components, and record the published
dispatch round and move the harness in the same pull request. Decision:
[0015](../decisions/0015-dispatcher-desktop.md). Guide:
[run the dispatcher from the desktop application](../guides/dispatcher-desktop.md).

| State | desktop application 0.1.0 (`apps/desktop`), bundling `@comforge/cli` 0.26.0, `@comforge/dispatch` 0.6.0 and `@comforge/validation` 0.7.1 |
|---|---|
| candidate | yes: this branch. Unsigned installers were built and smoke-tested on macOS arm64 on the author's machine; the CI-built Linux package was smoke-tested in an x86-64 container |
| merged | no: the owner's decision |
| published | no. No tag exists; `desktop-release.yml` publishes only from an owner's `desktop/v…` tag on `main`, after the owner approves the `comforge-desktop-release` environment |
| signed | no. No signing identity was available; the build labels itself "Unsigned preview" |
| npm packages | unchanged: no package source changed, so no release intent and no npm release. The release records of dispatch 0.6.0, validation 0.7.1, cli 0.26.0 and mcp 0.21.1 (published from #184) are committed here, and the harness governs with them |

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

- **Engine bridge** (`apps/desktop/engine`): the protocol, a route table of 32 methods (each one
  CLI invocation from validated parameters), 6 host methods (configuration and policy files), the
  request loop, and the runtime child, which is `dispatch watch` with a start line, an exit line
  and a drain when its owner's pipe closes.
- **Native shell** (`apps/desktop/src-tauri`): the engine client (bounded lines, timeouts,
  handshake, integrity verification), the runtime supervisor, the profile lock, the
  configuration writer, the credential-store secrets, repository handles and reviewed plans, the
  one runner of external tools, and 27 typed commands with native confirmation for every change.
- **Window** (`apps/desktop/ui`): Vue 3 with Nuxt UI, the website's stylesheet and logo. Setup,
  inbox, jobs, job, approval, repositories, repository (governance and dispatcher tabs),
  settings.
- **Packaging and release**: a staging script for the engine tree and its integrity manifest, a
  packaged smoke test, the release checks and policy, CI (job `desktop`) and publication
  (`desktop-release.yml`).

Mockup actions without an engine operation are mapped or left out: "Deny" on an approval is
leaving the job unauthorized or cancelling it; "Revoke" is the configuration's revocation list.

## Revisions 3 and 4

**The dispatch round of #184.** Main was merged into this branch; the published releases were read
back from npm against their tags and provenance and recorded (`releases/records/`, the planning
baselines), the harness moved to cli 0.26.0, mcp 0.21.1 and validation 0.7.1 (with the docs'
"published" labels, the examples' pins, recipe 14's lock record and the demos), and the desktop
bundles the same round. With cli 0.26.0, `doctor` refuses the whole check when a configured
checkout is not a Git repository; the desktop now shows such a refusal as a failed readiness
check in the engine's own words. A retry's confirmation reads the engine's retry plan and says
where the job resumes and whether a launch is spent (dispatch 0.6.0 keeps the work after
`verify-unavailable` or a refused delivery).

**CI.** The Linux desktop job's smoke test passed only `DISPLAY` to the application under
`xvfb-run`; without `XAUTHORITY` GTK could not open the display and the application aborted.
The smoke test now passes the display session through and keeps the application's output; the
fix was proved against the CI-built package in an Ubuntu 24.04 x86-64 container. The cancelled
Node 22 test job stalled in the benchmark fixtures' `git` calls until its time limit: the
intermittent stall of #186 (pull request #187), outside this change; it is re-run on the new
head, not hidden.

**Repository management (revision 1, completed).** Structured editors for
`comforge.config.json` (validation commands, test-driven development), `comforge.architecture.json`
(domains, allowed imports, rule severities), `comforge.hygiene.json` and `comforge.security.json`
(severities, actions, the file-size limit), and the whole file as JSON as a secondary path. The
published `diffPolicy` of `@comforge/validation` judges each draft in the engine: a draft it cannot
parse is refused with its issues, and every change is classified tightened or relaxed; the
preview shows that verdict and the exact difference, and the write is a reviewed plan bound to the
file's revision and HEAD, refused while a job of the repository runs, confirmed natively with
every relaxation named. The agent preview can include the tool-call hook; Comforge packages move
together through `comforge consumer update`; CI setup and the onboarding pull request, for which
Comforge has no command, are guided steps.

**Connections.** GitHub sign-in runs the GitHub CLI's own browser sign-in (`gh auth login --web`)
after a native confirmation; the window shows the one-time code and checks again until it ends;
the token stays in the GitHub CLI's store. Agents' sign-in commands are interactive programs, so
the setup page checks readiness again every few seconds instead. Remote connections in Settings:
event targets (HTTPS, chosen repositories, optional lifecycle events) are added and removed
through the validated configuration save, whose confirmation names what is sent where; a target's
signing secret goes from a native prompt to the OS store and reaches only the runtime child, under
the variable its `secretEnv` names; questions can be sealed to a host's key, with an optional
detail-signing key file.

**Usability.** Primary screens give a reason in words and the next step, with the exact code under
Details; the job view shows the issue's title, read with the person's GitHub CLI and marked as
untrusted text.

**Release policy.** The audit found that an unsigned Linux build did not make a release a
pre-release (only an unsigned macOS build did, by its file name), but that the policy was an
implicit file-name glob and that Linux was nowhere marked as less proven. `release.ts` now holds
the policy: macOS on Apple silicon is supported and Linux x86-64 a preview platform; names and
notes say support and signing per platform; the release is a pre-release when a supported
platform is unsigned or none is present, and a preview platform never forces one.

## Harness coverage of the desktop

Revision 4 asked that the repository's own harness govern the desktop's code. The existing
configuration was extended; no policy was duplicated.

| Capability | Published engine | Before | Now, for `apps/desktop` |
|---|---|---|---|
| Architecture, TypeScript | yes | packages, tooling, tests; `apps` ignored | domains `desktop-engine`, `desktop-ui`, `desktop-scripts`; the whole tree complete: 372 files parsed, 0 unresolved |
| Architecture, Rust | yes (`tree-sitter-rust` with `cargo metadata`) | not configured; the harness lacked the parsers | domain `desktop-native`; coverage requires Rust: 19 files, 421 edges, complete |
| Vue single-file components | no analyzer | — | not analyzer coverage: their script imports are checked by `tests/repository/desktopPolicy.test.ts` |
| Ownership and restriction rules | yes | not used | 8 rules: processes, network, keychain, toolkit and signals in the native shell; Tauri and Node built-ins in the window; processes in the engine bridge |
| Hygiene | yes | apps isolated from workspace sources | the same rule covers the desktop's TypeScript; its trust-boundary files may not be deleted or moved |
| File-size rule | one byte limit per rule, no per-path scope | 1 MiB | applies; the native command layer (1,363 lines) and the repository view (415 lines) were split by responsibility, not to meet a rule |
| Security policy | yes | workflows, secrets, governance paths | unchanged here: a policy change of its own (see the owner actions) |
| Validation commands | argument lists, no path scope | lint, typecheck, validate, test | unchanged here: the lifecycle refuses to deliver a change to its own validation commands, so adding `desktop` (`bun run desktop:check`: types, tests, rustfmt, clippy, native tests) is an owner change (see the owner actions); CI's `desktop` job runs the same check meanwhile |
| Test-driven development | bun, vitest, go, pytest, generic runners | not configured | applicable to the engine and window tests (bun, vitest); not to Cargo, which has no runner kind; not enabled here: a repository-wide owner decision |
| CI | — | job `desktop` | plus rustfmt and clippy in `desktop`, and the Rust toolchain in `checks` for the analyzer |
| Knowledge | yes | — | decision 0015, the guide and this report are the top three hits for "desktop shell around the published dispatcher" |

Each rule was shown to fail on a real violation: `tests/repository/desktopPolicy.test.ts` runs the
published engine over a copy of the desktop with one forbidden change each — a qualified
`std::process::Command::new`, a `use`d `Command`, `std::net`, `keyring` outside `secrets.rs`,
`tauri` outside `main.rs`, the window importing Tauri or `node:child_process`, the engine bridge
importing the window or `node:child_process`, an import cycle, and a policy requiring Rust without
its analyzer (incomplete, never a pass). The hygiene tests delete and move boundary files. Limits:
the Rust analyzer reads syntax, not types or macro expansion (Tauri's command macros are not
expanded), and a policy is not a sandbox; Cargo's and the native tests remain the checks of
behaviour.

## Verification

Run on macOS 26.5.1 (Apple M2 Pro, 16 GiB) at the candidate's head. Nothing below used a
credential, a model or the network, except where a row says so.

| Suite | Result | What it proves |
|---|---|---|
| `bun run test:engine` | 37 pass | the route table has no generic route and no writing flag on a read; identifiers are checked before the CLI; real queue state (seeded by the pinned dispatcher) is read, paused, cancelled; forged and stale controls are refused with the engine's codes; the runtime child refuses a disabled or undeclared deployment, runs attended only with consent, and drains when its owner's pipe closes; repository setup previews write nothing; policy drafts are judged by the published engine, written only at the previewed revision, links refused; release rules and channel |
| `bun run test:ui` | 37 pass | truthful labels; reasons in words with the code kept; the inbox order; incremental events without duplicates; a lost control answer is unknown and not resent; policy drafts keep unknown values and refuse shell syntax; the policy review and write; event targets checked before a save; the GitHub sign-in code; the issue title marked untrusted |
| `bun run test:e2e` | 38 pass (WebKit and Chromium) | no content-security-policy violation; no accessibility violation (WCAG 2 A and AA) on inbox, setup, question, the repository's policy editor, settings with remote connections, a blocked job and the GitHub sign-in, light and dark; approval, answer and policy review from the keyboard |
| `bun run test:native` | 48 pass | supervisor drain, cancel, bounded kill of its own child only, no restart after a crash; one owner per profile; configuration saves; engine integrity; secrets only in the runtime child, a webhook's under its variable; event target changes named before saving; policy plans against the real engine; the GitHub CLI sign-in runner against fake CLIs; the command layer against the real engine and runtime child |
| `cargo fmt --check`, `cargo clippy -D warnings` | clean | |
| desktop and governance policy tests | 13 and 17 pass | above |
| packaged smoke, macOS arm64 | pass, three launches | 1,481 engine files verified, three tampered copies refused, the handshake; a real launch on an empty profile; no listening port; no runtime started by itself; nothing left after quit |
| packaged smoke, Linux x86-64 | pass, in an emulated container | the CI-built package: self-check, tamper refusals, launch under `xvfb`; timings under emulation are not reported |
| release records, harness, docs | `bun run validate` 24 pass; 20 recipes pass; 8 examples run on Node and Bun; release and repository tests pass | |

## Measurements

On the machine above, packaged build of this head, empty profile. Not a benchmark; no
benchmarking code was added (the scripts lived outside the repository).

| What | Result | Method |
|---|---|---|
| Installer | `.dmg` 28.5 MiB; application bundle 73.6 MiB | `tauri build` output |
| Launch to the window's first native call (engine started) | 853 ms first launch after the build; 468 and 615 ms after | `bun run smoke … --launch`, three runs. The file cache was not purged (that needs administrator rights), so the first is not a true cold start |
| Idle memory | application 98 MiB; engine 77–80 MiB; the webview's three WebKit processes 119 MiB | resident size after 8 s, two runs; WebKit's processes are system services, attributed by their start time |
| Idle CPU between polls | application 0.0 %, engine 0.4 %, WebKit 0.0 % | CPU time consumed over 30 s (7 window refreshes), two runs |
| Engine reads | `status` 5 ms median (50 jobs, its page size), `events` 3 ms (200 per page) | over the real NDJSON protocol to `engine/main.ts serve`, 15 reads each, fixture state seeded by the pinned dispatcher |
| Event to window | at most one refresh interval (4 s) plus about 10 ms of reads; 2 s on average | from the two rows above and the refresh interval |
| Window with a large history | first render 66–68 ms; jobs list (50 jobs) 60–68 ms; job view 9–10 ms; merging a 1,000-event refresh into 500 kept 7.6 ms | component rendering in happy-dom, three runs; the window keeps the newest 500 events by design |

## Acceptance, by row of the issue's matrix

| Area | Status | Evidence, and what is simulated |
|---|---|---|
| Clean install | partly real | packaged self-check and launch with an empty profile and a minimal search path on macOS; the Linux package in a fresh container; a machine without any JavaScript runtime was not used |
| Setup | fixture and real CLI paths | missing agent and a checkout without Git block the start (`doctor-failed`); the GitHub CLI sign-in runner against fake CLIs. A real sign-in was not completed: it would replace the author's GitHub CLI credential |
| Repositories | fixture | duplicate route and folder refused; invalid command refused by the engine's schema; external edit gives `config-stale`; other fields kept |
| Governance editors | real engine | policy drafts judged by the published engine; relaxations named; stale file refused; unknown-to-the-editor values kept |
| Authorization | fixture | wrong-digest and forged grants refused; unsigned local grant bound to the shown digest. A grant published remotely but not yet received was not exercised against GitHub |
| Intervention | fixture and window | question shown as untrusted, answer bound to its request |
| Runtime | real child | double launch, drain, cancel, external runtime observed and never killed |
| Recovery | partly | crash shown and not restarted; owner record survives a crashed owner. Power loss, sleep and a restart during a push were not exercised |
| Events and remote connections | fixture | duplicates, reordering, cursor paging and gaps; targets validated and named before saving; secrets only in the runtime. Delivery to a real receiver was not exercised |
| Job lifecycle | model | each step shown only when recorded. A real merge and cleanup were not observed |
| Secrets | fixture and real child | values only in the runtime child's environment; absent from reads, state, exports and the window. The system credential store was not written by a test |
| IPC | real | unlisted commands and methods, traversal, links and injected flags refused |
| UX | real browsers | keyboard, focus, contrast, both themes, narrow window. A screen reader was not used by a person |
| Packaged smoke | real, macOS arm64; Linux in a container | above |
| Release | not performed | no tag, no signing identity; candidates only |
| Real end-to-end | not performed: blocked | no disposable repository and signed-in agent were authorized for this work, and the repository's tool-call policy refuses dispatcher control from an agent session. No job was run and no pull request opened by the application |
| Onboarding (revision 1) | fixture and real engine | Go repository: discovery, preview, stale plan, apply, the owner's file kept, "local plan" not readiness. Mixed-language and monorepo detection rely on the engine and were not exercised here |

## Known limitations

- **Unsigned.** macOS shows its warning for an unsigned application; the application, its file
  name and the release notes say "unsigned preview".
- **No provenance attestation**, by the security policy's rule on workflow permissions
  ([0015](../decisions/0015-dispatcher-desktop.md#consequences)).
- **Linux is a preview platform**: built, tested and smoke-tested in CI and in a container, not
  verified in use; the credential store and the password prompt (`zenity`) were not exercised on
  a Linux desktop.
- **Agent sign-in is guided**: the agents' own sign-in commands are interactive programs.
- **Revocation of a local grant** is cancelling the job or editing the configuration's
  revocation list; the engine has no local revoke.
- **No automatic update**, and no start at login.
- **Delivery of this revision.** The published lifecycle (cli 0.26.0) verifies that every commit
  after the initiative's base carries its ticket; after main was merged in, #184's commits are in
  that range, so `comforge verify` refuses this branch. Nothing in the lifecycle can move an
  initiative's base; the owner decides how this revision is delivered.

## Owner actions before a release

1. Create the environment `comforge-desktop-release` with yourself as required reviewer, allowed
   for `desktop/v*` tags, holding the release credential (`COMFORGE_APP_ID` and
   `COMFORGE_APP_PRIVATE_KEY`, or `COMFORGE_RELEASE_TOKEN`) and, for a signed build, the Apple
   signing secrets named in `desktop-release.yml`.
2. Merge, then push the tag `desktop/v0.1.0` on the merged commit.
3. Decide whether to allow `id-token` and `attestations` for provenance: a policy change of its own.
4. In a security policy change of its own, consider adding the desktop's capability file and
   `tauri.conf.json` to the governance paths, and the `policy-change` rule.
5. Decide whether to enable test-driven development for the engine and window tests.
6. In a configuration change of its own, add the validation command `desktop`
   (`["bun", "run", "desktop:check"]`) to `comforge.config.json`, so `comforge verify` runs the
   desktop check too.
