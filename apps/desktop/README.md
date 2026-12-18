# Comforge Dispatcher Desktop

A desktop application for the [local dispatcher](../../docs/guides/local-dispatch.md): connect a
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
bun run smoke -- "src-tauri/target/release/bundle/macos/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop" --launch
```

The smoke test runs the built application: its self-check, three tampered copies that must be
refused, and a real launch with an empty profile. A local build is unsigned and says so.

## Change the bundled engine

Pin the new exact versions of `@comforge/cli` and `@comforge/dispatch` in `package.json`, run
`bun install`, and run every suite above. The native side reads the pinned versions from
`package.json` and refuses an engine that reports anything else, so the pin, the lockfile and the
bundle cannot drift apart.

## Release

The owner's: a tag `desktop/v<version>` on a commit of `main`. The version is written in
`package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`; a test and the release
workflow both require the three to agree with the tag.
