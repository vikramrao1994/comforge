# Comforge Studio

Called Comforge Dispatcher Desktop before 0.1.5. A developer preview.

Audit a repository on your computer, read its rules and see who imports whom, from its folder alone. And
a desktop application for the [local dispatcher](../../docs/guides/local-dispatch.md): connect a
repository, start listening, authorize jobs, answer an agent and follow a job to its pull
request. It is a shell around the published `@comforge/cli` and `@comforge/dispatch`, bundled
unmodified; it does not reimplement the dispatcher
([decision 0015](../../docs/decisions/0015-dispatcher-desktop.md)).

To use it: [run the dispatcher from the desktop application](../../docs/guides/dispatcher-desktop.md).
What was verified and what was not: [the report](../../docs/reports/desktop-001.md).

macOS on Apple silicon and Linux on x86-64. Windows is not supported: the dispatcher refuses it.

## Layout

| Path | What it is |
|---|---|
| `engine/` | the bridge to the pinned CLI: a newline-JSON protocol and a route table where each method is one CLI invocation built from validated parameters |
| `src-tauri/` | the native shell (Rust): engine client, runtime supervisor, profile lock, configuration writer, credential-store secrets, the command allowlist |
| `ui/` | the window (Vue 3, Nuxt UI, the website's stylesheet and logo). It has no privilege: it calls the native commands and nothing else |
| `scripts/` | staging the bundled engine, the packaged smoke test, the release checks |
| `e2e/` | the window in WebKit and Chromium, over synthetic data, under the packaged content security policy |

This directory is outside the package workspace, with its own lockfile that pins the published
packages it bundles. It never imports a workspace package, the tests or the harness by path.

## Develop

Needs Bun 1.4.1 and the Rust toolchain in `src-tauri/rust-toolchain.toml`; on Linux also the
webview, tray and credential-store libraries the CI job installs.

```sh
bun install --frozen-lockfile
bun run check:types        # engine, window and scripts
bun run test               # engine bridge (the real pinned CLI, no network) and window components
bun run test:e2e           # WebKit and Chromium: policy, accessibility, keyboard
bun run engine:build       # stage the bundled engine and its integrity manifest
bun run ui:build
bun run test:native        # Rust: supervisor, locks, configuration writes, the real engine
bun run dev                # the application, against the engine sources
```

## Build and check a package

```sh
bun run build              # engine:build, then the installers for this machine
bun run smoke -- "src-tauri/target/release/bundle/macos/Comforge Studio.app/Contents/MacOS/comforge-desktop" --launch
```

The smoke test runs the built application: its self-check, three tampered copies that must be
refused, and a real launch with an empty profile. On macOS it also checks that the bundled runtime alone
holds an entitlement, `allow-jit`, and that it compiles. A local build is unsigned and says so. On macOS a
build needs the Bun from bun.sh or GitHub: another publisher's copy is refused.

## Change the bundled engine

Pin the new exact versions of `@comforge/cli` and `@comforge/dispatch` in `package.json`, run
`bun install`, and run every suite above. The native side reads the pinned versions from
`package.json` and refuses an engine that reports anything else, so the pin, the lockfile and the
bundle cannot drift apart.

## Release

From a release intent. [`release.json`](release.json) names the version, a summary and the
changes; the same version is written in `package.json`, `src-tauri/Cargo.toml`,
`src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`, and [`CHANGELOG.md`](CHANGELOG.md) has its
section. `bun test --isolate scripts` fails when they disagree. The commit on `main` that changes
the intent is released by `desktop-release.yml` once CI passed for it; nobody pushes a tag
([guide](../../docs/guides/dispatcher-desktop.md#release),
[decision 0016](../../docs/decisions/0016-desktop-release-and-updates.md)).

- **Signing.** `bundle.macOS.signingIdentity` is `-`: without an Apple identity the bundle is
  signed ad hoc, which seals it. `bun run smoke` fails on a macOS bundle that is not sealed.
- **Updates.** `plugins.updater.pubkey` holds a marker until the owner commits the public key.
  With the marker, a build has no updater and `scripts/release.ts plan` refuses. The release
  build adds `src-tauri/tauri.release.conf.json`, which makes the signed update archive and needs
  the private key.
- **Rehearsal.** `bun scripts/update-rehearsal.ts` builds this version and the next with a
  throwaway key and drives a real update between them, with a changed archive, another key, a
  replayed signature, an unreachable feed and a held dispatcher lock (macOS, about ten minutes).
