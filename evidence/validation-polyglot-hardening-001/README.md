# Evidence: validation-polyglot-hardening-001 (issue #122)

Raw artifacts of the report [`docs/reports/validation-polyglot-hardening-001.md`](../../docs/reports/validation-polyglot-hardening-001.md):

- [`baseline-published.json`](baseline-published.json), [`candidate.json`](candidate.json): `tooling/polyglot-reproduce.ts` with the published CLI 0.18.3 / validation 0.5.0 and with the workspace candidate, on `tests/validation/fixtures/adoption-regression`
- [`go-symbol-oracle.json`](go-symbol-oracle.json): `tooling/go-symbol-oracle.ts` (`go/parser` + `go/types`, Go 1.27.5)
- [`performance.json`](performance.json): `tooling/polyglot-benchmark.ts` (raw samples, published against candidate)
- [`package-impact.json`](package-impact.json): packed candidate against the installed published package
- [`validation.txt`](validation.txt): `bun run validate` and `bun run test` on the delivered head
