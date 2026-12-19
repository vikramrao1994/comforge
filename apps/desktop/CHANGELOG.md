# Comforge Dispatcher Desktop: changelog

One section per released version, newest first. The release intent
([`release.json`](release.json)) names the version a merge to `main` releases; its section here is
required before that release starts ([release](../../docs/guides/dispatcher-desktop.md#release)).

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
