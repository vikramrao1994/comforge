# Evidence: homepage-005 (issue #162)

Raw artifacts of the report [`docs/reports/homepage-005.md`](../../docs/reports/homepage-005.md),
base `7e72361`. Both builds were generated back to back on the same machine and served locally
with gzip.

- [`composition-before.json`](composition-before.json), [`composition-after.json`](composition-after.json):
  the visible words of `<main>` at 1440 px (the word-count baseline), and at 360, 390, 768, 1024,
  1440 and 1920 px in both themes the page height, horizontal overflow and every `h1`/`h2` with
  its font size and position
- [`page-text-before.txt`](page-text-before.txt), [`page-text-after.txt`](page-text-after.txt):
  the visible text and links the word count and the blind assessors read
- [`perf-before.json`](perf-before.json), [`perf-after.json`](perf-after.json): five runs per width
  (1440 and 390 px) of unthrottled local LCP, CLS, DOM size, page height, transfer, idle long tasks,
  idle layout shifts, running animations and third-party requests (`../homepage-004/measure.mjs`,
  unchanged)
- [`lighthouse-before.json`](lighthouse-before.json), [`lighthouse-after.json`](lighthouse-after.json):
  Lighthouse 12, five runs each of the mobile default (simulated slow 4G, 4× CPU) and the
  desktop preset, with medians
- [`trial/`](trial/rubric.md): the blind assessment's rubric, the label mapping and the three
  assessors' replies
- [`capture.mjs`](capture.mjs), [`lighthouse.mjs`](lighthouse.mjs): the scripts, run the same way
  on both builds:
  `SITE=$PWD/apps/website node evidence/homepage-005/capture.mjs <generated site> <port> <out>` and
  `CHROME_PATH=<chromium> LIGHTHOUSE=<lighthouse bin> node evidence/homepage-005/lighthouse.mjs <generated site> <port> 5 <out.json>`
  (Lighthouse from a scratch install, `bun add lighthouse@12`, not a dependency of the site)

Screenshots are not committed. The before and after full-page screenshots (360 to 1920 px, light
and dark), the reference-site captures and the assessors' tiles are attached to the pull request
as verified artifacts, each bound to the commit it shows.
