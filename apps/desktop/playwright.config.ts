import { defineConfig, devices } from "@playwright/test";

// The interface in real browser engines, over synthetic data and under the packaged window's
// content security policy. WebKit is the engine of the macOS and Linux webviews.
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  reporter: [["list"]],
  // Each test opens a page of its own: those of one file may run side by side too.
  fullyParallel: true,
  use: { baseURL: "http://localhost:5184" },
  webServer: {
    command:
      "bunx vite build --config vite.preview.config.ts && bunx vite preview --config vite.preview.config.ts",
    url: "http://localhost:5184/preview.html",
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1180, height: 780 } },
    },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1180, height: 780 } },
    },
  ],
});
