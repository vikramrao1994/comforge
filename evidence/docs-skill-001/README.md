# Evidence: docs-skill-001 (issue #145)

Raw artifacts of the report [`docs/reports/docs-skill-001.md`](../../docs/reports/docs-skill-001.md),
base `005a8a8`:

- [`rubric.md`](rubric.md): the reader questions, answer keys and skill-trial criteria, frozen
  before any reader or author ran (SHA-256 in `results.json`).
- [`results.json`](results.json): every reader's score per page version, the skill trial's judged
  scores and preference, and the deviations observed.
- [`measure.ts`](measure.ts): the runtime and output measurements of the report's tables
  (`bun evidence/docs-skill-001/measure.ts <baseURL> <label> <out.json>`, from `apps/website`
  against `bun scripts/serve.ts` on a generated site).
- [`screenshots.ts`](screenshots.ts): the before and after captures, taken the same way on both
  heads (`bun evidence/docs-skill-001/screenshots.ts <baseURL> <label> <outDir>`).

Captures are never committed. They are attached to pull request #146 with
`comforge artifacts attach --commit <tested head>`, so each manifest names the commit it shows;
pull and verify them with `comforge artifacts pull --pr 146`.
