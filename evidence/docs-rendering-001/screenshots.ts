/**
 * `bun evidence/docs-rendering-001/screenshots.ts <baseURL> <label> <outDir>` — the screenshots
 * of docs/reports/docs-rendering-001.md, taken the same way before and after against
 * `bun scripts/serve.ts` on a generated site (apps/website). Uses the website's Playwright.
 * Screenshots are not committed: they are attached to the pull request, bound to the commit.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "../../apps/website/node_modules/playwright-core";

const [base, label, out] = process.argv.slice(2) as [string, string, string];
mkdirSync(out, { recursive: true });
const shots: { route: string; name: string; width: number; scheme: "light" | "dark"; js: boolean; heading: string }[] = [
  { route: "/docs/concepts/artifact-exchange", name: "artifact-exchange", width: 1440, scheme: "light", js: true, heading: "Artifact exchange" },
  { route: "/docs/concepts/artifact-exchange", name: "artifact-exchange", width: 1440, scheme: "dark", js: true, heading: "Artifact exchange" },
  { route: "/docs/concepts/artifact-exchange", name: "artifact-exchange-nojs", width: 1440, scheme: "light", js: false, heading: "Artifact exchange" },
  { route: "/docs/concepts/artifact-exchange", name: "artifact-exchange-mobile", width: 390, scheme: "dark", js: true, heading: "Artifact exchange" },
  { route: "/docs/concepts/architecture", name: "architecture-lifecycle", width: 1440, scheme: "dark", js: true, heading: "Governed lifecycle" },
  { route: "/docs/concepts/repository-policy", name: "repository-policy", width: 1440, scheme: "light", js: true, heading: "Repository policy" },
  { route: "/docs/benchmarks/guided-integration-001", name: "guided-chart", width: 1024, scheme: "light", js: true, heading: "Results" },
];
const browser = await chromium.launch();
for (const s of shots) {
  const context = await browser.newContext({ viewport: { width: s.width, height: 1300 }, colorScheme: s.scheme, reducedMotion: "reduce", javaScriptEnabled: s.js, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${base}${s.route}`);
  await page.waitForLoadState("networkidle");
  // The first diagram, or the raw code block in its place, framed with its heading.
  const target = page.locator("figure.docs-diagram, pre.language-mermaid").first();
  if (s.name.startsWith("architecture")) await page.locator("figure.docs-diagram, pre.language-mermaid").nth(2).scrollIntoViewIfNeeded();
  else await target.scrollIntoViewIfNeeded();
  for (const img of await page.locator("figure.docs-diagram img:visible").all()) await img.scrollIntoViewIfNeeded().catch(() => {});
  const el = s.name.startsWith("architecture") ? page.locator("figure.docs-diagram, pre.language-mermaid").nth(2) : target;
  await el.scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle");
  const file = path.join(out, `${label}-${s.name}-${s.scheme}-${s.width}.png`);
  await el.screenshot({ path: file });
  console.log(file);
  await context.close();
}
await browser.close();
