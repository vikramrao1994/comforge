import { defineConfig, devices } from "@playwright/test";

// PORT moves the local server, so two checkouts' suites never share (and reuse) one server.
const port = Number(process.env.PORT ?? 4173);
/** LIVE_URL runs the suite against a deployed site (a Cloudflare preview) instead of a local build. */
const live = process.env.LIVE_URL;
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["json", { outputFile: "reports/playwright.json" }]],
  use: { baseURL: live ?? `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /responsive|routes|motion/ },
  ],
  webServer: live
    ? undefined
    : {
        command: `bun scripts/serve.ts ${port}`,
        url: `http://127.0.0.1:${port}/`,
        reuseExistingServer: !process.env.CI,
      },
});
