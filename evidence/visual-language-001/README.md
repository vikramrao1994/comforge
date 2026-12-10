# Evidence: visual-language-001 (issue #123)

Raw artifacts of the report [`docs/reports/visual-language-001.md`](../../docs/reports/visual-language-001.md):

- [`layout.json`](layout.json): page height, horizontal overflow and the positions of the validation and layers headings, before and after, per width and theme
- [`performance.json`](performance.json): LCP, CLS and blocking time, five runs per case, before and after (Chromium through Playwright; Lighthouse was not available)
- [`budgets.json`](budgets.json): `check:output` before and after; the homepage budget is unchanged

Screenshots are not committed. The before and after captures (1440, 1024, 768, 390 and 320 px in
both themes) are attached to issue #123 as verified artifacts, each bound to the commit it
shows: [before](https://github.com/vikramrao1994/comforge/issues/123#issuecomment-7561010468) (25de1aa) and [after](https://github.com/vikramrao1994/comforge/issues/123#issuecomment-7561161692) (9b69a7f). The design mockups attached to
the issue are inputs, not screenshots.
