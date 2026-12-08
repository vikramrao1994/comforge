# Polyglot validation reference

A TypeScript app (`web/`), a Rust workspace (`crates/`) and a Go service (`services/pricing/`) governed by one
[`@comforge/validation`](https://github.com/vikramrao1994/comforge/tree/main/packages/validation#readme) architecture policy,
`comforge.architecture.json`. It is the reference repository for the package's analyzers: the
same domain, dependency, cycle and ownership rules evaluate all three languages. The Go analyzer
is not in the published 0.4.0; it ships in the next release.

| Path | Domain | May import |
|---|---|---|
| `web/src/shell/main.ts` | `web.shell` | `web.api`, `web.ui` |
| `web/src/api/client.ts` | `web.api` | `web.storage` |
| `web/src/storage/db.ts` | `web.storage` | — (the only `bun:sqlite` owner) |
| `crates/geometry/src/` | `rust.geometry` (its public surface; `math` and `assets` are their own domains) | `rust.geometry.math`, `rust.geometry.assets` |
| `crates/geometry/src/assets/mod.rs` | `rust.geometry.assets` | — (the only `shapes/` path owner) |
| `crates/cli/src/main.rs` | `rust.cli` | the three geometry domains |
| `services/pricing/cmd/` | `go.pricing` (the service's HTTP composition root) | `go.quote`, `go.store` |
| `services/pricing/internal/quote/` | `go.quote` | — (pure pricing rules) |
| `services/pricing/internal/store/` | `go.store` (the only `database/sql` owner) | `go.quote` |

`web.api` calls the Rust crate through WebAssembly. No static import shows that, so the policy
declares it (`declaredRelationships`, kind `ffi`) instead of the analyzers inferring it. The
generated glue module (`web/pkg/`) is not committed, so its import is reported as unresolved —
a visible coverage gap, not a silent one. `web.api` also calls the Go pricing service over HTTP,
declared as a `service` relationship. One `resource-ownership` rule type guards `bun:sqlite` in
TypeScript and `database/sql` in Go.

```sh
npm install @comforge/cli @comforge/validation ts-morph web-tree-sitter tree-sitter-rust tree-sitter-go
npx comforge architecture validate   # pass, with one unresolved-import warning
npx comforge architecture plan       # dependency matrix, coupling, declared relationships
npx comforge hygiene validate
```

The Rust analyzer needs `cargo` on `PATH` (it reads `cargo metadata --no-deps --offline`). The Go
analyzer needs no Go toolchain: it reads `go.mod` itself.

`archive.mjs` shows a durable evidence archive from the package API in a throwaway Git repository:
a manifest entry verifies against the retained base `refs/remotes/origin/main`, and a feature-only
commit or a tampered hash does not (`node archive.mjs`).
