/**
 * Cost: none — two built sites on this computer, in Chromium; no network beyond it
 *
 *   bun benchmarks/onboarding/site.ts --previous DIR --current DIR --out FILE [--samples 12]
 *
 * The start page and the homepage of two trees, both built with `bun run generate`, taking turns: largest
 * contentful paint, layout shift, script and main-thread time, and what was transferred. Mobile is 390 px with
 * the processor slowed four times and a slow connection; desktop is 1280 px without either.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const arg = (n: string, fallback?: string) => {
  const i = process.argv.indexOf(n);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`${n} is required`);
  return v;
};
const roots = {
  previous: path.resolve(arg("--previous")),
  current: path.resolve(arg("--current")),
};
type Side = keyof typeof roots;
const samples = Number(arg("--samples", "12"));
const site = path.join(roots.current, "apps/website");
const { chromium } = createRequire(path.join(site, "package.json"))("@playwright/test");
const PORTS = { previous: 4411, current: 4412 };
const servers: ChildProcess[] = [];
for (const side of ["previous", "current"] as Side[])
  servers.push(
    spawn("bun", ["scripts/serve.ts", String(PORTS[side])], {
      cwd: path.join(roots[side], "apps/website"),
      stdio: "ignore",
    }),
  );
const VIEWS = {
  desktop: { width: 1280, height: 900, slow: 1 },
  mobile: { width: 390, height: 844, slow: 4 },
} as const;
interface Row {
  side: Side;
  page: string;
  view: string;
  sample: number;
  lcp: number;
  cls: number;
  script: number;
  tasks: number;
  bytes: number;
  scriptBytes: number;
}
const rows: Row[] = [];
try {
  for (const port of Object.values(PORTS))
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(`http://127.0.0.1:${port}/start`).then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      await Bun.sleep(100);
    }
  const browser = await chromium.launch();
  for (let sample = 0; sample <= samples; sample++)
    for (const [view, v] of Object.entries(VIEWS))
      for (const page of ["/start", "/"])
        for (const side of (sample % 2
          ? ["previous", "current"]
          : ["current", "previous"]) as Side[]) {
          const context = await browser.newContext({
            viewport: { width: v.width, height: v.height },
          });
          const tab = await context.newPage();
          const cdp = await context.newCDPSession(tab);
          await cdp.send("Performance.enable");
          await cdp.send("Network.enable");
          if (v.slow > 1) {
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: v.slow });
            await cdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 100,
              downloadThroughput: (4 * 1024 * 1024) / 8,
              uploadThroughput: (1024 * 1024) / 8,
            });
          }
          let bytes = 0;
          let scriptBytes = 0;
          const kinds = new Map<string, string>();
          cdp.on("Network.responseReceived", (e: { requestId: string; type: string }) =>
            kinds.set(e.requestId, e.type),
          );
          cdp.on(
            "Network.loadingFinished",
            (e: { requestId: string; encodedDataLength: number }) => {
              bytes += e.encodedDataLength;
              if (kinds.get(e.requestId) === "Script") scriptBytes += e.encodedDataLength;
            },
          );
          await tab.addInitScript(() => {
            const w = window as unknown as { seen: { lcp: number; cls: number } };
            w.seen = { lcp: 0, cls: 0 };
            new PerformanceObserver((l) => {
              for (const e of l.getEntries()) w.seen.lcp = e.startTime;
            }).observe({ type: "largest-contentful-paint", buffered: true });
            new PerformanceObserver((l) => {
              for (const e of l.getEntries() as (PerformanceEntry & {
                value: number;
                hadRecentInput: boolean;
              })[])
                if (!e.hadRecentInput) w.seen.cls += e.value;
            }).observe({ type: "layout-shift", buffered: true });
          });
          await tab.goto(`http://127.0.0.1:${PORTS[side]}${page}`, { waitUntil: "networkidle" });
          await tab.waitForTimeout(400);
          const seen = await tab.evaluate(
            () => (window as unknown as { seen: { lcp: number; cls: number } }).seen,
          );
          const { metrics } = (await cdp.send("Performance.getMetrics")) as {
            metrics: { name: string; value: number }[];
          };
          const of = (name: string) => (metrics.find((m) => m.name === name)?.value ?? 0) * 1000;
          if (sample > 0)
            rows.push({
              side,
              page,
              view,
              sample,
              lcp: seen.lcp,
              cls: seen.cls,
              script: of("ScriptDuration"),
              tasks: of("TaskDuration"),
              bytes,
              scriptBytes,
            });
          await context.close();
        }
  await browser.close();
} finally {
  for (const s of servers) s.kill();
}
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};
const summary = Object.keys(VIEWS).flatMap((view) =>
  ["/start", "/"].map((page) => {
    const of = (side: Side, pick: (r: Row) => number) =>
      median(rows.filter((r) => r.side === side && r.page === page && r.view === view).map(pick));
    const pair = (pick: (r: Row) => number, digits = 0) => {
      const [a, b] = [of("previous", pick), of("current", pick)];
      return {
        previous: Number(a.toFixed(digits)),
        current: Number(b.toFixed(digits)),
        change: a ? `${((b / a - 1) * 100).toFixed(1)} %` : "0 %",
      };
    };
    return {
      page,
      view,
      lcpMs: pair((r) => r.lcp),
      cls: pair((r) => r.cls, 4),
      scriptMs: pair((r) => r.script),
      mainThreadMs: pair((r) => r.tasks),
      transferredBytes: pair((r) => r.bytes),
      scriptBytes: pair((r) => r.scriptBytes),
    };
  }),
);
writeFileSync(
  path.resolve(arg("--out")),
  `${JSON.stringify({ schema: "comforge-site-pairs/v1", samples, note: "Medians; the first round is not counted. A local server, so the times compare the two trees and are no field data.", summary, rows }, null, 2)}\n`,
);
for (const s of summary)
  console.log(
    s.view,
    s.page,
    ...Object.entries(s)
      .filter(([k]) => k !== "page" && k !== "view")
      .map(([k, v]) => {
        const p = v as { previous: number; current: number; change: string };
        return `${k} ${p.previous}→${p.current} (${p.change})`;
      }),
  );
