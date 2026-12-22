# Evidence: studio-blank-window-001 (issue #214)

Raw results behind the report
[`docs/reports/studio-blank-window-001.md`](../../docs/reports/studio-blank-window-001.md). One machine
(Apple silicon, macOS 26.5), 22 December 2026, synthetic queues only.

- [`before.json`](before.json): `apps/desktop/scripts/recovery-proof.ts --before` on Studio 0.1.7, built
  from its tag with only the proof's driver added.
- [`recovery.json`](recovery.json): the same script, every scenario, on `3295d7a9`.
- [`soak.json`](soak.json): `--only soak --minutes 14`, the same build.
- [`update-rehearsal.json`](update-rehearsal.json): `apps/desktop/scripts/update-rehearsal.ts --from <the
  0.1.7 source>`, on `16e0ab71`: fifteen cases between the two packaged builds. The key, the feed and the
  address were made for the run and deleted after it.
