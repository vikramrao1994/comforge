# Evidence: homepage-006 (issue #165)

Raw artifacts of the report [`docs/reports/homepage-006.md`](../../docs/reports/homepage-006.md),
base `338ceb9`. Both builds were generated on the same machine, served locally with gzip and
measured with homepage-005's scripts, unchanged.

- [`composition-before.json`](composition-before.json), [`composition-after.json`](composition-after.json):
  the visible words of `<main>` at 1440 px (after scrolling through, so every chapter is
  hydrated), and at 360, 390, 768, 1024, 1440 and 1920 px in both themes the page height,
  horizontal overflow and every `h1`/`h2` with its font size and position
  (`../homepage-005/capture.mjs`)
- [`page-text-before.txt`](page-text-before.txt), [`page-text-after.txt`](page-text-after.txt):
  the visible text and links the word count and the blind assessors read
- [`perf-before.json`](perf-before.json), [`perf-after.json`](perf-after.json): five runs per
  width (1440 and 390 px) of unthrottled local LCP, CLS, DOM size, page height, transfer, idle
  long tasks, idle layout shifts, running animations and third-party requests
  (`../homepage-004/measure.mjs`)
- [`lighthouse-before.json`](lighthouse-before.json), [`lighthouse-after.json`](lighthouse-after.json):
  Lighthouse 12, five runs each of the mobile default (simulated slow 4G, 4× CPU) and the
  desktop preset, with medians (`../homepage-005/lighthouse.mjs`)
- [`repository-case.json`](repository-case.json): the #162 → #163 case the connected-agents
  chapter states, read from GitHub with the published CLI (`comforge artifacts list`) and `gh`,
  including what it did not record; `apps/website/lib/connected.ts` validates it at build time
- [`trial/`](trial/rubric.md): the blind assessment's rubric, the label mapping and the
  assessors' replies

After the two revisions on the pull request: `composition-revised.json`, `page-text-revised.txt`,
`perf-revised.json` and `lighthouse-revised.json` (the same measurements on the revised head);
[`trial-2/`](trial-2/rubric.md) (the second blind assessment: the first delivery and the revised
page under each of two headlines); [`motion.mjs`](motion.mjs) and [`motion.json`](motion.json) (the
handoff's playback captured on the generated site, with and without reduced motion). The switch
between agents the page states is `../agent-interop-001/trial.json`, unchanged.

The cross-agent run itself is a recorded demo, not a file here:
[`docs/demos/connected-agents.md`](../../docs/demos/connected-agents.md), with its structured
evidence in `docs/demos/data/connected-agents.json`; CI re-records both on every pull request.

Screenshots are not committed. The before and after full-page screenshots (360 to 1920 px, light
and dark), the revised head's, the motion frames and the assessors' tiles are attached to the
pull request as verified artifacts, each bound to the commit it shows. The issue's four input artifacts were pulled with
`comforge artifacts pull --issue 165` and verified against their manifests before use.
