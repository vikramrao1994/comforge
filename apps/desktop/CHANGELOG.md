# Comforge Dispatcher Desktop: changelog

One section per released version, newest first. The release intent
([`release.json`](release.json)) names the version a merge to `main` releases; its section here is
required before that release starts ([release](../../docs/guides/dispatcher-desktop.md#release)).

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
