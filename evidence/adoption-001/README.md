# Evidence: adoption-001 (issue #137)

Raw artifacts of the report [`docs/reports/adoption-001.md`](../../docs/reports/adoption-001.md):

- [`reproduce.sh`](reproduce.sh): builds five fixtures with local bare remotes (`git clone --bare`,
  nothing pushed) and records `init`, `init --policies recommended` and `doctor` for each.
  `evidence/adoption-001/reproduce.sh <CLI entry> <out.json>`.
- [`before-0.19.0.json`](before-0.19.0.json): the published harness
  (`harness/node_modules/@comforge/cli/dist/cli.js`, `@comforge/cli` 0.19.0).
- [`after-workspace.json`](after-workspace.json): the workspace sources (`packages/cli/src/cli.ts`),
  the 0.20.0 candidate.
- [`tests.json`](tests.json): the checks and test counts on the tested head.
- [`consumer-smoke.ts`](consumer-smoke.ts) and [`consumer-smoke.json`](consumer-smoke.json)
  (revision 1): the packed candidates (`bun run release:pack --package <id>`: validation 0.7.0,
  cli 0.20.0) installed into an empty directory, onboarded with `init --tdd off`, and one real
  RED/GREEN cycle run by the installed binary. A fixture: a local bare remote stands in for
  GitHub. `bun evidence/adoption-001/consumer-smoke.ts --tarballs DIR --out FILE`.

Fixtures: `empty` (an empty remote and an unborn clone), `readme` (a README-only remote whose
default branch is `trunk`), `go` (HookRelay's shape: `cmd/`, `internal/service`,
`internal/delivery`), `added` (the same Go service started with `git init -b master` and
`git remote add`, before any fetch) and `ts` (a TypeScript package with lint, typecheck and test
scripts).

Screenshots of the setup prompt generator are not committed. They are attached to the pull
request as verified artifacts, bound to the commit they show.
