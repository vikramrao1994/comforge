import { createRequire } from "node:module"; import path from "node:path"; import { writeFileSync } from "node:fs";
const require = createRequire(path.join(process.env.SITE, "package.json"));
const { chromium } = require("playwright");
const [url, out] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto(url, { waitUntil: "networkidle" });
const t = await p.evaluate(() => { const m = document.querySelector("main") ?? document.body; return m.innerText; });
const links = await p.evaluate(() => [...(document.querySelector("main") ?? document.body).querySelectorAll("a")].map(a => `${a.innerText.trim().replace(/\s+/g," ")} -> ${a.getAttribute("href")}`).filter(Boolean));
writeFileSync(out, t + "\n\n--- Links on the page ---\n" + [...new Set(links)].join("\n") + "\n"); await b.close();
