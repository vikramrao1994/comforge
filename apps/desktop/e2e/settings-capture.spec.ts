/**
 * The repository settings of issue #206 over synthetic data (no value anywhere), light and dark,
 * a normal and the smallest window. Run on demand only:
 * `DESKTOP_CAPTURE=<dir> bunx playwright test e2e/settings-capture.spec.ts --project=chromium`.
 */
import { expect, type Page, test } from "@playwright/test";

const DIR = process.env.DESKTOP_CAPTURE;
test.skip(!DIR, "set DESKTOP_CAPTURE=<dir> to capture");

const SIZES = [
  { name: "normal", width: 1180, height: 780 },
  { name: "small", width: 760, height: 560 },
] as const;
const settle = (page: Page) => page.waitForTimeout(500);

for (const size of SIZES)
  for (const theme of ["light", "dark"] as const)
    test.describe(`${theme} ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });
      const shot = (page: Page, name: string, full = true) => page.screenshot({ path: `${DIR}/${name}-${theme}-${size.name}.png`, fullPage: full });
      const open = async (page: Page, scenario: string, view: string) => {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.goto(`/preview.html?scenario=${scenario}&view=${view}`);
        await expect(page.locator("h1")).toBeVisible();
        await settle(page);
      };

      test("repository tabs", async ({ page }) => {
        await open(page, "settings-large", "repository");
        await shot(page, "01-overview");
        for (const [n, tab] of [
          ["02", "readiness"],
          ["03", "environment"],
          ["05", "capabilities"],
          ["06", "automation"],
        ] as const) {
          await open(page, "settings-large", `repo-${tab}`);
          await shot(page, `${n}-${tab}`);
        }
        await open(page, "settings-current", "repo-readiness");
        await shot(page, "02b-readiness-current-engine");
      });

      test("the import sheet", async ({ page }) => {
        await open(page, "settings-large", "repo-environment");
        await page.getByRole("button", { name: /Import from \.env/ }).click();
        await settle(page);
        await shot(page, "04a-import-new", false);
        await page.getByRole("radio", { name: /Not importable/ }).click();
        await settle(page);
        await shot(page, "04b-import-not-importable", false);
        await page.getByRole("radio", { name: /^New/ }).click();
        await page.getByRole("button", { name: /^Select \d+ new/ }).click();
        await page.getByRole("checkbox", { name: "Import ADMIN_API_TOKEN" }).click();
        await settle(page);
        await shot(page, "04c-import-privileged-confirm", false);
      });

      test("profile preview and the save review", async ({ page }) => {
        await open(page, "settings-large", "repo-capabilities");
        await page.locator(".profile-card").nth(1).click();
        await settle(page);
        await shot(page, "05b-profile-preview");
        await page.getByRole("button", { name: "Draft these changes" }).click();
        await page.locator(".save-bar").getByRole("button", { name: "Review" }).click();
        await settle(page);
        await shot(page, "05c-save-review", false);
      });

      test("global limits and the approval", async ({ page }) => {
        await open(page, "settings-large", "dispatcher");
        await shot(page, "07-settings-dispatcher");
        await open(page, "settings-large", "approval");
        await shot(page, "08-approval-readiness");
      });

      test("owner-pending checks and work delivered outside the dispatcher", async ({ page }) => {
        await open(page, "settings-large", "repo-readiness");
        await shot(page, "09-readiness-owner-pending");
        await open(page, "settings-large", "approval");
        await page.getByText("Checks you run yourself").scrollIntoViewIfNeeded();
        await page.getByRole("checkbox", { name: "I'll run native myself" }).check();
        await settle(page);
        await shot(page, "10-approval-defer", false);
        await open(page, "settings-reconcile", "blocked");
        await page.getByText("Delivered outside the dispatcher?").click();
        await page.getByLabel("Pull request").fill("123");
        await page.getByRole("button", { name: "Check" }).click();
        await settle(page);
        await page.getByText("Delivered outside the dispatcher?").scrollIntoViewIfNeeded();
        await shot(page, "11-reconcile-evidence", false);
      });

      test("the owner's network and browser probe", async ({ page }) => {
        await open(page, "settings-large", "repo-readiness");
        await page.getByRole("button", { name: "Probe network and browser" }).click();
        await settle(page);
        await shot(page, "15-readiness-probed");
        await page.getByText("MCP · tracker").scrollIntoViewIfNeeded();
        await shot(page, "15b-readiness-mcp-servers", false);
      });

      test("MCP connections and the tools a job used", async ({ page }) => {
        await open(page, "settings-mcp", "repo-capabilities");
        await page.getByText("Use MCP tools").scrollIntoViewIfNeeded();
        await page.getByRole("button", { name: "Check tools" }).first().click();
        await settle(page);
        await shot(page, "12-mcp-policy-servers");
        await page.getByRole("button", { name: "Add a server" }).click();
        await settle(page);
        await shot(page, "13a-mcp-discovered", false);
        await page.getByRole("button", { name: "Choose tools" }).first().click();
        await page.getByRole("button", { name: "List its tools" }).click();
        await settle(page);
        await page.getByRole("checkbox", { name: "search_notes" }).check();
        await page.getByRole("checkbox", { name: "get_note" }).check();
        await settle(page);
        await shot(page, "13b-mcp-choose-tools", false);
        await page.getByRole("button", { name: "Draft this server" }).click();
        await page.locator(".save-bar").getByRole("button", { name: "Review" }).click();
        await settle(page);
        await shot(page, "13c-mcp-save-review", false);
        // R5: a remote server, signed in by a variable's name.
        await open(page, "settings-mcp", "repo-capabilities");
        await page.getByRole("button", { name: "Add a server" }).click();
        await page.getByRole("button", { name: "Choose tools" }).nth(1).click();
        await page.getByRole("button", { name: "List its tools" }).click();
        await settle(page);
        await page.getByRole("checkbox", { name: "search_issues" }).check();
        await page.getByRole("radio", { name: "OAuth refresh" }).click();
        await page.getByLabel("Token endpoint").fill("https://auth.tracker.example/token");
        await page.getByLabel("Client id").fill("comforge-studio");
        await page.getByLabel("Variable holding the refresh token").fill("TRACKER_REFRESH_TOKEN");
        await settle(page);
        await shot(page, "13d-mcp-remote-sign-in", false);
        await open(page, "settings-mcp", "follow-up");
        await page.getByText("Tools used").click();
        await settle(page);
        await page.getByText("Tools used").scrollIntoViewIfNeeded();
        await shot(page, "14-job-tools-used");
      });
    });
