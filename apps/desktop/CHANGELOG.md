# Comforge Dispatcher Desktop: changelog

One section per released version, newest first. The release intent
([`release.json`](release.json)) names the version a merge to `main` releases; its section here is
required before that release starts ([release](../../docs/guides/dispatcher-desktop.md#release)).

## 0.1.3

A small engineering workspace around the dispatcher: a specification can be written, reviewed and
published from the window, knowledge searched and cited, and the window says what needs you. A
developer preview, like 0.1.2. It adds two narrow native operations (the file picker for
attachments, a test notification); everything else is the pinned engine's existing commands.

- **New specification.** The New button opens an editor with a preview beside it (tabs in a small
  window) and a starting text (feature, bug, refactor, research, audit). The draft is kept on this
  computer. Review shows what GitHub receives: the repository, whether it opens or replaces an
  issue, the ticket and the digest, and the owner's grant when the repository requires one. A
  system dialog confirms the publication. Publishing approves nothing. If the answer is lost, the
  window says the outcome is unknown and checks GitHub when you ask; it never sends it again.
- **Attachments.** Files chosen in the system's file dialog (never a path typed into the window)
  are attached to the published issue as their own reviewed step, each bound to its SHA-256.
  Links, folders, empty or oversized files and credential files are refused. Needs the
  repository's `artifacts:write` capability in operator mode.
- **Knowledge.** Search up to three repositories, each read on its own; each says whether its
  index is current enough to cite. Read a document's outline and sections as plain text, and add
  a cited section (path, lines, commit, content id) to your draft. This replaces the search under
  Repository › Governance, which showed empty rows.
- **What needs you.** Toasts for what just happened (errors stay until dismissed), an activity
  history behind the bell, and system notifications for approvals, questions, stopped jobs and a
  runtime that stopped, on by default. A notification names nothing on a locked screen unless
  you choose. Delivered pull requests, completions and updates are optional. A notification no
  longer moves the window to its job while you are working in it.
- **Getting around.** Cmd/Ctrl+K goes to any screen, repository, job or knowledge search; it never
  approves or publishes. A job shows its evidence on GitHub (attached files, advisory reviews) on
  request.
- **A job's lifecycle says what is happening.** The current step reads "Running and verifying" or
  "Delivering the pull request" instead of naming a result that is not recorded yet
  ("Verification passed · now").
- The bundled engine adds the published `@comforge/artifacts` 0.2.1, which the CLI's artifact
  commands use.

## 0.1.2

A redesigned, state-driven window, in the design language it now shares with the website. A
developer preview, like 0.1.1: nothing changes in what the application may do.

- **What needs you, first.** One status strip on every screen (listening or not, the heartbeat,
  how many jobs need you) and an inbox of one row per job with its action on the row: approvals,
  then an agent's questions, then stopped jobs, then pull requests waiting for your review. An
  inbox whose queue cannot be read says so instead of looking empty.
- **Each job says what is happening.** One banner with the reason in words, the next step and the
  one action, the exact code under Details; the lifecycle beside the recorded activity.
- **Reviews that cannot go stale.** The approval review shows the exact specification digest. If
  the job changes while it is open, it is marked stale and cannot be approved until you review it
  again. An agent's newer question never takes the answer you were writing.
- **Delivery as recorded.** A pull request the record names while delivery is not confirmed is
  said as exactly that; you reconcile it, and nothing is sent again.
- **One design language with the website.** Fira Sans, a framed workspace on a quiet canvas, pill
  status tags, chip and icon buttons. Motion only where a recorded state changed; Settings →
  Appearance chooses the theme and reduces motion whatever the system says.
- macOS updates from 0.1.1 through the signed updater; Linux packages are updated by installing
  the newer package.

## 0.1.1

Fixes the macOS disk image, which macOS refused as damaged, and adds signed updates.

- **macOS: the disk image opens.** The application bundle is signed ad hoc and sealed, together
  with its bundled runtime. 0.1.0 shipped with no seal, which macOS on Apple silicon reports as
  "damaged". The build is still not notarized: macOS asks before it opens it the first time.
- **Signed updates (macOS).** The application checks for a newer version and installs it only if
  the update archive verifies against the key built into the application. It never installs while
  the dispatcher is listening or a job is running. 0.1.0 has no updater: install 0.1.1 by hand once.
- **Settings → Updates.** Check now, release notes, download progress, and two preferences:
  automatic checks (on), and download automatically and install on quit (off).
- The build says what it is: a developer preview that is ad-hoc signed and not notarized.
- Linux packages are unchanged in kind: no code signature, verified by checksum, updated by
  installing the newer package.

## 0.1.0

The first developer preview: the dispatcher's inbox, jobs, repositories, repository setup, policy
editor, remote connections and settings in a desktop window around the published dispatcher.
Its macOS disk image is superseded by 0.1.1.
