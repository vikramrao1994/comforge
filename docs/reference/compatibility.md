# Compatibility

## Runtimes and platforms

| | Supported | Tested in CI |
|---|---|---|
| Node.js | ≥ 22.18 (`engines` of every package) | 22, 24, 26 on Ubuntu and macOS |
| Bun | ≥ 1.4 | 1.4.1 on Ubuntu and macOS |
| OS | macOS, Linux | Ubuntu, macOS |
| Windows | **refused** with `unsupported-platform` | refusal is tested (`packages/cli/test`) |
| Git | ≥ 2.30 on `PATH` | the runner's |
| GitHub | github.com; GitHub Enterprise through `repository.apiOrigin` | synthetic server only (no live GitHub in CI) |
| `node:sqlite` (SQLite ledger) | Node.js ≥ 22.13, Bun | through the ledger conformance suite |
| Cargo (`@comforge/validation` Rust analyzer) | `cargo` on `PATH`; runs `cargo metadata --no-deps --offline` only | the polyglot reference repository (`packages/validation/test/polyglot.test.ts`) |
| Built-in SQLite with FTS5 (`@comforge/knowledge`) | `node:sqlite` or `bun:sqlite`, SQLite ≥ 3.27 with FTS5; refused at open otherwise | the knowledge example under every runtime (`tests/knowledge`) |

The packages ship compiled JavaScript with declarations; consumers need no TypeScript loader.
The packed-package consumer tests (`tests/*/consumerInstall.test.ts`) install each package from
its built tarball and run its example under both Node.js and Bun.

## Package versions

| Package | Published | Depends on |
|---|---|---|
| `@comforge/core` | 0.4.0 | — (`zod` only) |
| `@comforge/github` | 0.7.1 | `@comforge/core` `^0.1.2 \|\| ^0.2.0 \|\| ^0.3.0 \|\| ^0.4.0` |
| `@comforge/ledger` | 0.1.1 | — |
| `@comforge/knowledge` | 0.1.2 | — (`zod` only) |
| `@comforge/validation` | 0.7.0 | — (`zod` and `yaml` only); optional peers `ts-morph` ^28, `web-tree-sitter` ^0.27.2, `tree-sitter-rust` ^0.24, `tree-sitter-go` ^0.25 |
| `@comforge/artifacts` | 0.2.1 | — (`zod` only) |
| `@comforge/cli` | 0.21.0 | `@comforge/core` 0.4.0, `@comforge/github` 0.7.1, `@comforge/ledger` 0.1.1 (exact); optional peers `@comforge/artifacts` 0.2.1, `@comforge/knowledge` 0.1.2, `@comforge/validation` 0.7.0 |
| `@comforge/mcp` | 0.16.0 | `@comforge/cli` 0.21.0, `@comforge/core` 0.4.0, `@comforge/github` 0.7.1, `@comforge/ledger` 0.1.1, `@modelcontextprotocol/server` 2.5.0 (exact); optional peers `@comforge/artifacts` 0.2.1, `@comforge/knowledge` 0.1.2 |

Every package versions independently. Install `@comforge/cli` and `@comforge/mcp` exactly
(`--save-exact`); they pin their library versions exactly. The harness this repository governs
itself with pins exact releases of `@comforge/cli`, `@comforge/mcp`, `@comforge/knowledge`,
`@comforge/validation` and `@comforge/artifacts`, plus `ts-morph` for the TypeScript analyzer
(`harness/package.json`).
`@comforge/knowledge` 0.1.0, `@comforge/ledger` 0.1.0 and `@comforge/artifacts` 0.1.0 were published by hand, before trusted publishing was set up, without npm
provenance; every other version above was published with provenance by the release workflow
([consumer verification](../recipes/14-consumer-verify-and-update.md)). Pending changes in `main` are
**candidates** until released: `release-intents/` lists them and `bun run release:plan` shows
the next version of each package.

## Formats

The configuration (`comforge-config/v1`), local state records, write-ledger records and every
published record (specifications, grants, receipts, reviews, completions) carry a schema
version. An unknown version is refused, never guessed; `comforge doctor` reports one that
needs migration, and `comforge migrate` imports an earlier lifecycle's state.
