# Run the dispatcher from the desktop application

Comforge Dispatcher Desktop is a window around the [local dispatcher](local-dispatch.md): you
connect a repository, start listening, authorize jobs, answer an agent's question and follow a job
to its pull request, without a terminal for the ordinary work. It runs the published dispatcher
unchanged; it is not a second one. Check an installation first:

```sh
"/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop" --self-check
```

## Before you begin

- **Platform**: macOS on Apple silicon, or Linux on x86-64. Windows is not supported: the
  dispatcher itself refuses it. macOS on Intel is not built or tested.
- **Bundled engine**: `@comforge/cli` 0.25.0 and `@comforge/dispatch` 0.5.0, run by Bun 1.4.1.
  They ship inside the application; you do not install Node, Bun or the CLI for it.
- **On this computer already**: `git`, the GitHub CLI (`gh`) signed in, and one coding agent
  (Claude Code, Codex or OpenCode) signed in with its own account. The application checks these;
  it never asks for a GitHub password or an agent's API key.
- **A repository you cloned**, with a GitHub remote named `origin`.
- **What it writes**: your dispatch configuration (`~/.config/comforge/dispatch.json`) and the
  dispatcher's state, both the same files the CLI uses; its own preferences; and, only when you
  apply a reviewed setup, Comforge's files in a repository. Every change asks you first, in a
  system dialog.
- **What it never does**: merge, approve, push for you, or open a network port.
- The application installs unsigned until the owner publishes a signed release; it says
  "Unsigned preview" in its title bar when it is. See [Release](#release).

## 1. Install and check the application

Open the disk image and drag the application to Applications (macOS), or install the package
(Linux: `sudo apt install ./comforge-dispatcher-<version>-x86_64-unknown-linux-gnu.deb`). Compare
the file's SHA-256 with the one in the release notes before you open it.

Then run the self-check. It verifies the bundled engine against the digest built into the
application and performs the version handshake, without opening a window:

```sh
"/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop" --self-check
```

```text [output]
{"desktop":"0.1.0","engine":{…"protocol":"comforge-desktop-engine/v1","type":"hello","versions":{"cli":"0.25.0","desktop":"0.1.0","dispatch":"0.5.0","runtime":"bun 1.4.1"}},…,"ok":true,"problem":null,"signing":"unsigned","verification":"verified"}
```

`"verification":"verified"` means every bundled engine file is the one this build was made with.
`"signing"` says what the build may truthfully claim about itself.

## 2. Connect GitHub, a repository and an agent

Open the application. With no configuration yet it opens **Set up your dispatcher**:

1. **GitHub account** shows the login `gh` is signed in with. If it is not connected, run
   `gh auth login` in a terminal once, then choose **Check again**.
2. **Repository and workspace**: choose **Choose a repository folder…** and pick the clone.
   Nothing in it is run or changed. **Add this repository…** asks GitHub for the repository's
   numeric id through your own sign-in and proposes the route; you confirm the save.
3. **Coding agent**: pick the client you are signed in to and choose **Use this agent…**.
4. **Review and start**: **Run readiness check** runs the dispatcher's own `doctor`. A failed
   check blocks the start and tells you what to fix.

A new route never queues the repository's existing backlog: discovery starts in preview.

## 3. Set up Comforge in the repository

Under **Repositories**, open the repository. The **Governance** tab is the repository's own,
version-controlled Comforge setup; the **Dispatcher** tab is this computer's route, permissions
and secret bindings. They are separate on purpose.

On **Governance**, the state and the next step come from `comforge doctor`. For a repository
without Comforge, choose what to configure and **Preview changes**: you see every proposed file
and its exact content, and nothing is written. **Apply local changes…** writes them after you
confirm. Existing values and policy files are kept.

Applying is not readiness. Commit the files and merge them to the base branch through your normal
review: the dispatcher trusts the remote base branch, never a local file or commit. The state
moves from "Local draft" to "Committed locally" to ready as that happens.

Hooks, CI integration and package upgrades are shown with their state and the documented step;
you make those changes yourself.

## 4. Start listening and authorize a job

Choose **Start listening…**. Unless you declared an isolated deployment, the run is attended: a
dialog says so, and you stay at the computer. An agent runs as you and can read what your account
can read; this is not a sandbox ([unattended use](local-dispatch.md#keep-it-running)).

A published specification issue appears in the **Inbox** as "Approval required". **Review
approval** shows the agent, the permitted commands, the secrets, the launch budget, the delivery
and the expiry. **Approve…** opens a dialog with the exact repository, issue and specification
digest; confirming records a local authorization bound to that digest. Work starts when the
runtime picks the job up, and the job's page shows each step only once the dispatcher recorded
it. A pull request is not a merge, and a merge is not a cleanup.

When an agent asks a question, the job moves to the top of the Inbox. Its text is marked as the
agent's, untrusted; your answer is bound to that one open request.

## 5. Give a repository a secret (optional)

On the repository's **Dispatcher** tab, enter the secret's name, choose the phases that may
receive it (verification, the agent, or both) and **Add binding…**. A system prompt asks for the
value; it goes straight to the operating system's credential store. The window never holds it,
and it is handed only to the runtime's job phases you chose. Save, then restart listening.

A bound secret is readable by the code in its phase. Bind only what the repository needs.

## 6. Pause, stop and close

- **Pause** stops new jobs from being taken; running jobs continue.
- **Stop after active jobs** drains: no new job, running ones finish, then the runtime exits.
- **Stop and cancel…** also cancels the running jobs, after you confirm.
- Closing the window while it listens asks whether to keep listening in the tray or to stop after
  the active jobs and quit. Sleep stops local execution; it is not always on.

A runtime that stops unexpectedly is shown as such and is not restarted for you. Jobs it was
running are held as "outcome unknown" until you **Reconcile…** them; nothing is rerun.

## Verify the installation and the runtime

```sh
"/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop" --self-check
comforge dispatch status --json
```

The self-check exits 0 with `"ok":true`. While the application listens, the CLI's own status,
read from the same state, shows a fresh heartbeat (`"stale":false`): the application and the CLI
see one dispatcher, not two.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "the bundled engine does not match this build" (`engine-integrity`) | a file inside the application was changed, added or removed | reinstall the application from a verified download |
| `engine-version`, `engine-protocol` | the bundled engine is not the release this build pins | reinstall; do not replace files inside the application |
| Start refused with `doctor-failed` | a readiness check failed (an agent not signed in, a checkout problem) | fix what the listed check names, run the readiness check again |
| "a dispatcher started outside this application is already running" (`runtime-external`) | `comforge dispatch watch` or a scheduler runs on the same state | stop it there; the application observes it and can pause it, never stops it |
| `runtime-still-draining` | a previous session's runtime is finishing its jobs | wait; it stops by itself |
| "the configuration changed since you opened it" (`config-stale`) | the file was edited elsewhere | reload, review the difference, save again |
| "that is not the preview you reviewed" (`plan-stale`) | the repository or a file changed after the preview | preview again |
| The agent or `gh` is "not found" | a windowed application does not inherit your shell's search path | add the program's folder under **Settings → Extra program folders**, save, and restart the application |
| No password prompt on Linux | `zenity` is not installed | install it; without a prompt nothing is stored |

Dispatcher refusals keep their own codes: see [errors](../reference/errors.md).

## Upgrade, uninstall and roll back

- **Upgrade**: stop listening, replace the application with the newer one, run the self-check.
  Your configuration and the dispatcher's state are not part of the application and are kept.
  There is no automatic update.
- **Roll back**: install the previous version the same way. It reads the same configuration and
  state; a newer engine's records stay readable by the release that wrote them.
- **Uninstall**: stop listening and delete the application (Linux: remove the package with your package manager).
  Your data stays by default. To remove it too: the preferences and profile lock
  (`~/Library/Application Support/dev.comforge.dispatcher` on macOS,
  `~/.config/dev.comforge.dispatcher` on Linux), the secrets the application stored (service
  `dev.comforge.dispatcher` in the credential store), and, only if you no longer use the
  dispatcher at all, its configuration and state.

## Release

A release is the owner's: a tag `desktop/v<version>` on a commit of `main` starts
`desktop-release.yml`, which checks the tag against the application's version, builds and tests
each supported target in a protected environment, and publishes the installers with their
SHA-256 checksums and a bill of materials. With an Apple signing identity in that environment the
macOS build is signed and notarized, and both are verified before it is called signed. Without
one it is published as a pre-release named `…-unsigned-preview`, and the operating system's
warning when you open it is correct.

## Next steps

- [Run a local agent dispatcher](local-dispatch.md): the configuration, isolation and recovery
  the application drives.
- [Set up Comforge in a repository](../getting-started/onboarding.md): the onboarding the
  Governance tab previews.
- [Why the application is a shell around the published dispatcher](../decisions/0015-dispatcher-desktop.md).
