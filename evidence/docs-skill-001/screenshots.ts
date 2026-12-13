/**
 * `bun evidence/docs-skill-001/screenshots.ts <baseURL> <label> <outDir>` — the screenshots of
 * docs/reports/docs-skill-001.md, taken the same way on the baseline and the head against
 * `bun scripts/serve.ts` on a generated site (run from apps/website). Uses the website's
 * Playwright. Never committed: they are attached to issue #145 and its pull request with
 * `comforge artifacts attach --commit <tested head>`.
 *
 * - the homepage, full page, at 1440, 1024, 768, 390 and 320 px, light and dark, reduced motion
 * - each layer chapter with every disclosure opened, desktop and mobile
 * - a jump to #ledger on a phone, to show where the sticky header leaves the heading
 * - the Mermaid pages, light and dark
 */
import { mkdirSync } from "node:fs";
import { chromium } from "../../apps/website/node_modules/playwright-core";

const [base, label, out] = process.argv.slice(2) as [string, string, string];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const shot = async (
  name: string,
  width: number,
  scheme: "light" | "dark",
  act: (p: import("../../apps/website/node_modules/playwright-core").Page) => Promise<void>,
) => {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 900 } });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await act(page);
  await page.close();
  console.log(`${label}: ${name}`);
};

// `--mermaid-only` (fourth argument) captures only the diagram pages, e.g. of a deployed site.
const mermaidOnly = process.argv[5] === "--mermaid-only";
for (const scheme of ["light", "dark"] as const) {
  if (!mermaidOnly) for (const width of [1440, 1024, 768, 390, 320])
    await shot(`home-${width}.${scheme}`, width, scheme, async (p) => {
      await p.goto(`${base}/`, { waitUntil: "networkidle" });
      await p.screenshot({ path: `${out}/${label}-home-${width}.${scheme}.png`, fullPage: true });
    });
  if (!mermaidOnly) for (const width of [1440, 390])
    await shot(`layers-open-${width}.${scheme}`, width, scheme, async (p) => {
      await p.goto(`${base}/`, { waitUntil: "networkidle" });
      for (const id of ["knowledge", "governance", "artifacts", "ledger"]) {
        const closed = p.locator(`#${id} button[aria-expanded=false]`);
        while ((await closed.count()) > 0) await closed.first().click();
      }
      await p.waitForTimeout(400);
      for (const id of ["knowledge", "governance", "artifacts", "ledger"])
        await p.locator(`#${id}`).screenshot({ path: `${out}/${label}-layer-${id}-open-${width}.${scheme}.png` });
    });
  if (!mermaidOnly) await shot(`anchor-ledger-390.${scheme}`, 390, scheme, async (p) => {
    await p.goto(`${base}/#ledger`, { waitUntil: "networkidle" });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${label}-anchor-ledger-390.${scheme}.png` });
  });
  for (const route of [
    "/docs/concepts/artifact-exchange",
    "/docs/security/authorization-and-trust",
    "/docs/concepts/persistence-and-reconciliation",
    "/docs/concepts/architecture",
  ])
    await shot(`mermaid ${route}.${scheme}`, 1024, scheme, async (p) => {
      await p.goto(`${base}${route}`, { waitUntil: "networkidle" });
      // A site without the renderer shows the fence as code: capture that instead.
      const rendered = p.locator("figure.docs-diagram").first();
      const fig = (await rendered.count()) ? rendered : p.locator("pre:has-text('flowchart'), pre:has-text('stateDiagram')").first();
      if (!(await fig.count())) return;
      await fig.scrollIntoViewIfNeeded();
      await p.waitForTimeout(300);
      await fig.screenshot({ path: `${out}/${label}-mermaid-${route.split("/").at(-1)}.${scheme}.png` });
    });
}
await browser.close();
