# Evidence: website-desktop-001 (issue #190)

Raw measurements behind the report
[`docs/reports/website-desktop-001.md`](../../docs/reports/website-desktop-001.md), base `891b5d5`.
Measured on one machine (macOS 26.5.1, Apple silicon) on 19 December 2026, except
`ci-baseline.json`, which was read from GitHub.

Screenshots are not committed. The before and after screenshots (desktop and phone, both themes),
the storyboard as built, the capture manifest and the Updates panel's screenshots are artifacts on
the issue: <https://github.com/vikramrao1994/comforge/issues/190#issuecomment-7871589128>
(`comforge artifacts pull --issue 190 --dir <directory>` verifies each against its checksum).

- [`install-0.1.0-published.txt`](install-0.1.0-published.txt),
  [`install-this-change.txt`](install-this-change.txt): the published 0.1.0 disk image and a local
  build of this change, each with the attribute a browser download carries, mounted, the
  application copied out, and what `codesign` and `spctl` said. The second file's last step did
  not complete, and says so ([`install-check.sh`](install-check.sh) made both).
- [`update-rehearsal.json`](update-rehearsal.json): the output of
  `apps/desktop/scripts/update-rehearsal.ts`: thirteen cases between two packaged builds, with what
  the application said for each refusal. The keys, the feed and the second version were made for
  the run and deleted after it.
- [`performance-before.json`](performance-before.json),
  [`performance-after.json`](performance-after.json): the homepage on a local static build, five
  loads each at 1,440×900 and at 390×844 with a 4× CPU slowdown and a slow 4G profile: largest
  contentful paint, its element, layout shift and transferred bytes
  ([`performance.ts`](performance.ts)). The local server does not compress: the byte counts are
  uncompressed, and the gzip sizes in the report are the output check's.
- [`composition-before.json`](composition-before.json),
  [`composition-after.json`](composition-after.json): the homepage's height, horizontal overflow
  and the position of every `h2` at five widths (`apps/website/tests/e2e/screenshots.spec.ts`).
- [`ci-baseline.json`](ci-baseline.json): the last 40 completed runs of the CI workflow before this
  change: wall clock, runner minutes, each job's conclusion and duration, and the steps of two
  runs ([`ci-baseline.ts`](ci-baseline.ts)).
- [`routing-plans-before.json`](routing-plans-before.json),
  [`routing-plans-after.json`](routing-plans-after.json): what the classifier decides for 27
  representative changes, with the base's classifier and with this change's
  ([`routing-plans.ts`](routing-plans.ts)). They are decisions, not runs.
