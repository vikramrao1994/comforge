# Evidence: verification-001 (issue #232)

Behind [`docs/reports/verification-001.md`](../../docs/reports/verification-001.md). One machine, 28 December 2026.

- [`graphs-typescript.csv`](graphs-typescript.csv): the existing engine on the 15 generated graphs, at `a84ac71c` with the
  generator beside it and nothing else changed. [`graphs-oracle.csv`](graphs-oracle.csv): the oracle on the same files (same digests), at
  `c57ee822`. Cold is a process of its own, from start to end; `engineRssMiB` is the engine's own peak.
- [`default-commands.csv`](default-commands.csv): the CLI of `a84ac71c` and of `c57ee822`, in turn, over one unchanged copy of
  `a84ac71c`, with verification disabled.
- [`models.csv`](models.csv): each question of the bounded models 20 times, and once with each guard left out, after the fixes.
- [`sample-report.json`](sample-report.json): what `comforge verification check --scope all --json` wrote about a synthetic
  repository of two files, with the four gaps closed. [`sample-report-before.json`](sample-report-before.json): the same before,
  with both counterexamples step by step.
- [`environment.json`](environment.json): the machine, the pinned compiler and the digests of the engines that were built.

Made with `benchmarks/verification/`: `measure.ts`, `models.ts` and `compare.ts`. Three samples before the 20 are left out.
