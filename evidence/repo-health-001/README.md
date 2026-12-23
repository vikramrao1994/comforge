# Evidence: repo-health-001 (issue #216)

Raw results behind the report [`docs/reports/repo-health-001.md`](../../docs/reports/repo-health-001.md).
One machine (Apple M2 Pro, macOS), 23 December 2026. The records come from a synthetic repository (the
degraded fixture of `packages/cli/test/auditFixture.ts`, without its credential file); its path was
replaced by `/work/widgets`.

- [`schemas.json`](schemas.json): the JSON Schemas of the plan, report, comparison, handoff and launch
  profile records, generated from the code that validates them.
- [`plan.json`](plan.json), [`report.json`](report.json): a quick audit of all seven scopes.
- [`comparison.json`](comparison.json): that audit against one of the next commit, which corrected the
  README and a test.
- [`audit-handoff.json`](audit-handoff.json): the read-only handoff of the first audit.
- [`measurements.json`](measurements.json): `doctor` before and after this change, plans, cold and warm
  quick audits, and cancellation. Three samples each, one process per sample.

The records were made through Comforge Studio's engine bridge over this change's packages. Screenshots
and the recording are on the pull request.
