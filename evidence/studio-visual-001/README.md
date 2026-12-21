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

- [`measure-after-r2.json`](measure-after-r2.json): the same spec on the R2 build;
  [`first-heading-ab.txt`](first-heading-ab.txt): the time to the first heading on the baseline and
  the R2 build, three interleaved rounds of 25 loads per screen.
- [`packaged/`](packaged/online-screen-locked.json): the packaged proof's reports, as
  `apps/desktop/scripts/packaged-proof.ts` wrote them: online
  ([`online-screen-locked.json`](packaged/online-screen-locked.json), with a timer in place of display
  frames), [`offline.json`](packaged/offline.json) (the network denied by the macOS sandbox),
  [`signed-out.json`](packaged/signed-out.json) (a home with no GitHub sign-in), and the
  [`journey.js`](packaged/journey.js) they ran.
- [`update-rehearsal.json`](update-rehearsal.json): `apps/desktop/scripts/update-rehearsal.ts
  --from <the 0.1.6 source>`: the installed copy built from `main` at #210's merge (Studio 0.1.6),
  the update this change (0.1.7), fifteen cases between the two packaged builds. The key, the feed
  and the address were made for the run and deleted after it.

Screenshots and recordings are not committed. Both builds' screens (light and dark, 1,180×780 and
760×560, the same scenarios) and the recordings of the question, the activity log, the files and a
reconnect are artifacts on pull request #209, bound to its head `281b0293`: after (this change, both themes, 1,180×780): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923850098>; before (the baseline, the same
screens): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923873664>; the narrow window before and after (archives) and the eight recordings
(the question, the activity log, the files viewer, a reconnect; each with and without reduced
motion): <https://github.com/vikramrao1994/comforge/pull/209#issuecomment-7923894717>.
`comforge artifacts pull --pr 209 --dir <dir>` verifies each against its checksum. Every one is a synthetic fixture, labelled as such; none is a
packaged build or a live run.
