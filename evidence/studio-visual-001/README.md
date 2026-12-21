# Evidence: studio-visual-001 (issue #208)

Raw measurements behind the report
[`docs/reports/studio-visual-001.md`](../../docs/reports/studio-visual-001.md), base `6f8dc208`.
Measured on one machine (Apple M2 Pro, macOS 26.5.1) on 21 December 2026, in Chromium
(Playwright 1.65.2), over synthetic data only.

- [`measure-before.json`](measure-before.json), [`measure-after.json`](measure-after.json): the
  output of `apps/desktop/e2e/visual-audit.spec.ts` (`DESKTOP_MEASURE=<file>`) on the baseline and
  on this change. The baseline is `6f8dc208` with only the shared fixture and the spec added
  (`ui/preview.ts`, `ui/test/fake.ts`, `ui/test/artifactFixtures.ts`, the spec itself), so both
  read the same data. Per screen and window size: the visible words of the content pane, its
  scroll height, the layout shift while it loads and refreshes twice, the native reads while it
  sits idle for 8.5 s and the time to its first heading. Per journey (five runs): the clicks a
  person needs, the median time to the useful result, and the input events over 16 ms with their
  p50 and p95 (Event Timing).

Screenshots and recordings are not committed. Both builds' screens (light and dark, 1,180×780 and
760×560, the same scenarios) and the recordings of the question, the activity log, the files and a
reconnect are artifacts on the pull request; `comforge artifacts pull --pr <number> --dir <dir>`
verifies each against its checksum. Every one is a synthetic fixture, labelled as such; none is a
packaged build or a live run.
