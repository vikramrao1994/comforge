# Evidence: verification-consumer-001 (issue #236)

Behind [`docs/reports/verification-consumer-001.md`](../../docs/reports/verification-consumer-001.md). One machine, 29 December 2026. Three
samples before the first are left out, and what is compared took turns. The six models are those of a private downstream host: they are
numbered, and nothing else of them is here.

- [`runners.csv`](runners.csv): each of the six models with all of its guards, by that host's own runner (`own`) and by
  `createModelEngine` (`shared`), with the same engine file and limits. Samples from 100 on are a second series of the four small models.
- [`memory.csv`](memory.csv): the highest memory of all processes at one moment, over one pass of all models.
- [`example.csv`](example.csv): the two models of `examples/verification-consumer`.
- [`built-in.csv`](built-in.csv): Comforge's own models, by the published 0.1.0 and by this change, with the same engine.
- [`graphs.csv`](graphs.csv): the dependency oracle over generated graphs, a new process each time.
- [`commands.csv`](commands.csv): the CLI with verification off, 0.30.0 and this change over one checkout. Two of its checks ended with 1 there
  for both, because of a finding in the working tree of that moment.
- [`environment.json`](environment.json): the machine, the compiler and the digests.

Made with `benchmarks/verification/`: `own.ts`, `paired.ts commands` and `one.ts`. The script that puts the host's runner beside this one
needs its private sources and is not here.
