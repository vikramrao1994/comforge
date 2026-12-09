# Evidence: validation-polyglot-hardening-001 (issue #122)

Raw artifacts of the report [`docs/reports/validation-polyglot-hardening-001.md`](../../docs/reports/validation-polyglot-hardening-001.md), each reproducible with the command named:

- [`baseline-published.json`](baseline-published.json), [`candidate.json`](candidate.json): `tooling/polyglot-reproduce.ts` with the published CLI 0.18.3 / validation 0.5.0 and with the workspace candidate, on `tests/validation/fixtures/adoption-regression`
- [`go-symbol-oracle.json`](go-symbol-oracle.json): `tooling/go-symbol-oracle.ts` (`go/parser` + `go/types`, Go 1.27.5)
- [`rust-path-oracle.json`](rust-path-oracle.json): `tooling/rust-path-oracle.ts` (stable `rustc` type-identity probes); [`rust-path-oracle-reviewed-head.json`](rust-path-oracle-reviewed-head.json): the same oracle against the analyzer of the reviewed head `8c4bb23`
- [`graph-compat.json`](graph-compat.json): `tooling/graph-compat.ts` (graphs exchanged between the published and candidate CLIs)
- [`performance.json`](performance.json) (TypeScript, Go, Go with symbol facts, Rust `aho-corasick`) and [`performance-tokio.json`](performance-tokio.json) (Rust `tokio`): `tooling/polyglot-benchmark.ts`, arms published 0.5.0, reviewed head `8c4bb23` and candidate, raw samples
- [`package-impact.json`](package-impact.json): packed candidate against the installed published package
- [`validation.txt`](validation.txt): `bun run lint`, `typecheck`, `validate` and `test` on the delivered tree
