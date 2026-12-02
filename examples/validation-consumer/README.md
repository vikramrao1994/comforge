# Polyglot validation reference

A TypeScript app (`web/`) and a Rust workspace (`crates/`) governed by one
[`@comforge/validation`](https://github.com/vikramrao1994/comforge/tree/main/packages/validation#readme) architecture policy,
`comforge.architecture.json`. It is the reference repository for the package's two analyzers:
the same domain, dependency, cycle and ownership rules evaluate both languages.

| Path | Domain | May import |
|---|---|---|
| `web/src/shell/main.ts` | `web.shell` | `web.api`, `web.ui` |
| `web/src/api/client.ts` | `web.api` | `web.storage` |
| `web/src/storage/db.ts` | `web.storage` | — (the only `bun:sqlite` owner) |
| `crates/geometry/src/` | `rust.geometry` (its public surface; `math` and `assets` are their own domains) | `rust.geometry.math`, `rust.geometry.assets` |
| `crates/geometry/src/assets/mod.rs` | `rust.geometry.assets` | — (the only `shapes/` path owner) |
| `crates/cli/src/main.rs` | `rust.cli` | the three geometry domains |

`web.api` calls the Rust crate through WebAssembly. No static import shows that, so the policy
declares it (`declaredRelationships`, kind `ffi`) instead of the analyzers inferring it. The
generated glue module (`web/pkg/`) is not committed, so its import is reported as unresolved —
a visible coverage gap, not a silent one.

```sh
npm install @comforge/cli @comforge/validation ts-morph web-tree-sitter tree-sitter-rust
npx comforge architecture validate   # pass, with one unresolved-import warning
npx comforge architecture plan       # dependency matrix, coupling, declared relationships
npx comforge hygiene validate
```

The Rust analyzer needs `cargo` on `PATH` (it reads `cargo metadata --no-deps --offline`).

`archive.mjs` shows a durable evidence archive from the package API in a throwaway Git repository:
a manifest entry verifies against the retained base `refs/remotes/origin/main`, and a feature-only
commit or a tampered hash does not (`node archive.mjs`).
