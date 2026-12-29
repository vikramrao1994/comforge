# Evidence: verification-001 (issue #232)

Behind [`docs/reports/verification-001.md`](../../docs/reports/verification-001.md). One machine, 28 December 2026. `base` is `main` at
`a84ac71c` (an unchanged copy, `5288cee9` in the files), `r0` is `4c3ebc7f`, `r1` is `186ad7f9`. The versions took turns over the
same files; three samples before the 20 are left out.

- [`graphs.csv`](graphs.csv): both engines on the 15 generated graphs. Cold is a process of its own, from start to end.
- [`memory.csv`](memory.csv): the same, looked at every few milliseconds: the highest sum over all processes at one moment.
- [`commands.csv`](commands.csv): the CLI of each version over one copy of `main`, with verification disabled.
- [`launches.csv`](launches.csv): a client that ends at once, and one that is cancelled, 100 times.
- [`models.csv`](models.csv): each question of the bounded models 20 times, and once with each guard left out.
- [`pipeline.csv`](pipeline.csv): the whole command with the real analyzers, on Comforge and on the polyglot reference.
- [`packaged-studio.json`](packaged-studio.json): opening an answer and walking its steps in the packaged application.
- [`first-series/`](first-series/): graphs and launches at `25121530`, before the engine's copies had a folder of their own.
- [`sample-report.json`](sample-report.json): what `comforge verification check --scope all --json` wrote about a synthetic
  repository of two files. [`sample-report-before.json`](sample-report-before.json): the first version, with both counterexamples
  step by step.
- [`environment.json`](environment.json): the machine, the pinned compiler and the digests of the engines that were built.

Made with `benchmarks/verification/`: `paired.ts` (with `one.ts` and `tree.ts`), `models.ts` and `compare.ts`.
