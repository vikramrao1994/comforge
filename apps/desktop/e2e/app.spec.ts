import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const open = async (page: Page, scenario: string, view?: string) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  await page.goto(`/preview.html?scenario=${scenario}${view ? `&view=${view}` : ""}`);
  await expect(page.locator("h1")).toBeVisible();
  await settle(page);
  return violations;
};
/**
 * Waits until no transition is running: accessibility and screenshots judge the settled state
 * (a fading element is measured at its momentary opacity), never a frame mid-transition.
 */
const settle = async (page: Page) => {
  // Twice, a moment apart: an out-in swap has an instant between its leave and its enter where no
  // class is set, and a check in that instant would measure the entering element mid-fade.
  for (let i = 0; i < 2; i += 1) {
    await page.waitForFunction(
      () =>
        !document.querySelector('[class*="-enter-active"], [class*="-leave-active"]') &&
        // A loading spinner turns while its request is in flight: it is not a transition to wait out.
        document
          .getAnimations()
          .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY),
    );
    await page.waitForTimeout(300);
  }
};
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { name: string; args: unknown[] }[] }).__calls);
// Controls are activated from the keyboard (focus, then Enter): it is the flow these tests are
// about, and headless WebKit on some macOS hosts delivers synthetic mouse events at an offset.
const activate = async (page: Page, control: Locator) => {
  await control.focus();
  await page.keyboard.press("Enter");
};
/** The policy editor is folded until it is wanted (#223, R1). */
const unfold = async (page: Page) => {
  await activate(page, page.locator("summary", { has: page.locator("#policy-editor") }));
};
const shot = async (page: Page, name: string) => {
  await settle(page);
  await page.screenshot({ path: `test-results/screens/${test.info().project.name}-${name}.png` });
};

test("renders styled under the packaged content security policy", async ({ page }) => {
  const violations = await open(page, "inbox");
  await expect(page.locator("h1")).toHaveText("Overview");
  // Styled, not a bare document: the shell is a two-column grid and the action is a filled button.
  expect(await page.locator(".frame").evaluate((el) => getComputedStyle(el).display)).toBe("grid");
  const action = page.locator(".next-step [data-primary]");
  expect(await action.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await page.locator("svg").count()).toBeGreaterThan(3);
  expect(violations).toEqual([]);
  await shot(page, "inbox");
});

for (const scheme of ["light", "dark"] as const)
  for (const scenario of ["inbox", "empty", "question"])
    test(`no accessibility violation: ${scenario}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, scenario);
      await settle(page);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      await shot(page, `${scenario}-${scheme}`);
    });

test("the whole approval flow works from the keyboard", async ({ page, browserName }) => {
  await open(page, "inbox");
  // WebKit moves focus to buttons with Tab only when full keyboard access is on; Alt+Tab does.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(page.locator("a.skip")).toBeFocused();
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press(tab);
    if (await page.locator(".next-step [data-primary]").evaluate((el) => el === document.activeElement)) break;
  }
  await expect(page.locator(".next-step [data-primary]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("Review authorization");
  await expect(page.locator("h1")).toBeFocused();
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press(tab);
    if (await page.getByRole("button", { name: /Approve 1 launch/ }).evaluate((el) => el === document.activeElement)) break;
  }
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).not.toHaveText("Review authorization");
  const sent = (await calls(page)).filter((c) => c.name === "control:authorizeLocal");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.args[0]).toMatchObject({ expectDigest: "a".repeat(64), launches: 1, delivery: "draft" });
});

test("a question is answered from the keyboard, and the agent's text is marked untrusted", async ({ page }) => {
  await open(page, "question");
  await activate(page, page.locator(".next-step [data-primary]"));
  await expect(page.getByText("From the agent · untrusted text")).toBeVisible();
  await expect(page.getByRole("button", { name: /Send answer/ })).toBeDisabled();
  await page.getByLabel("Your answer").fill("Version 2");
  await expect(page.getByRole("button", { name: /Send answer/ })).toBeEnabled();
  await activate(page, page.getByRole("button", { name: /Send answer/ }));
  await expect.poll(async () => (await calls(page)).filter((c) => c.name === "control:answer").length).toBe(1);
  await shot(page, "job-question");
});

test("navigation, setup and a narrow window", async ({ page }) => {
  await open(page, "empty");
  await expect(page.locator("h1")).toHaveText("Open a repository");
  await page.locator("details.setup-dispatcher > summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Start listening/ })).toBeDisabled();
  await shot(page, "setup");
  await open(page, "inbox");
  for (const name of ["Workflows", "Executions", "Repositories", "Settings"]) {
    await activate(page, page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }));
    await expect(page.locator("h1")).toBeFocused();
    await shot(page, name.toLowerCase());
  }
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violation: repository governance, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "inbox", "governance");
    await expect(page.getByRole("heading", { name: "Policies and configuration" })).toBeVisible();
    await unfold(page);
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page
      .locator('[aria-labelledby="policy-editor"]')
      .screenshot({ path: `test-results/screens/${test.info().project.name}-policy-editor-${scheme}.png` });
  });

test("a policy edit is reviewed from the keyboard: the engine's verdict and the exact difference come first", async ({ page }) => {
  const violations = await open(page, "inbox", "governance");
  await unfold(page);
  const editor = page.locator('[aria-labelledby="policy-editor"]');
  await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
  await activate(page, editor.getByRole("button", { name: "Use these commands" }));
  await activate(page, editor.getByRole("button", { name: "Preview changes" }));
  await expect(editor.getByText("Effect unknown", { exact: true })).toBeVisible();
  await expect(editor.getByText("validation command test runs something else")).toBeVisible();
  expect(violations).toEqual([]);
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect((await calls(page)).filter((c) => c.name === "repositoryApply")).toEqual([]);
  await activate(page, editor.getByRole("button", { name: "Write file" }));
  await expect.poll(async () => (await calls(page)).filter((c) => c.name === "repositoryApply").map((c) => c.args)).toEqual([["plan-2", "pd2"]]);
  // Checked before any screenshot: Playwright's own screenshot styles are not the application's.
  expect(violations).toEqual([]);
});

test("screenshot: a policy edit under review (synthetic data)", async ({ page }) => {
  await open(page, "inbox", "governance");
  await unfold(page);
  const editor = page.locator('[aria-labelledby="policy-editor"]');
  await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
  await activate(page, editor.getByRole("button", { name: "Use these commands" }));
  await activate(page, editor.getByRole("button", { name: "Preview changes" }));
  await expect(editor.getByText("validation command test runs something else")).toBeVisible();
  await editor.screenshot({ path: `test-results/screens/${test.info().project.name}-policy-review.png` });
});

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility violation: settings and remote connections, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "inbox", "advanced");
    const panel = page.locator('[aria-labelledby="remote-connections"]');
    await expect(panel).toBeVisible();
    await activate(page, panel.locator("summary", { hasText: "Add an event target" }));
    await expect(page.locator("#target-url")).toBeVisible();
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    expect(violations).toEqual([]);
    await panel.screenshot({ path: `test-results/screens/${test.info().project.name}-remote-connections-${scheme}.png` });
  });

test("GitHub sign-in shows the CLI's one-time code, accessibly, and asks for no credential", async ({ page }) => {
  const violations = await open(page, "signin", "setup");
  await page.locator("details.setup-dispatcher > summary").focus();
  await page.keyboard.press("Enter");
  await activate(page, page.getByRole("button", { name: "Sign in with GitHub" }));
  await expect(page.getByText("AB12-CD34")).toBeVisible();
  expect(await page.locator('input[type="password"]').count()).toBe(0);
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect(violations).toEqual([]);
  await page.screenshot({ path: `test-results/screens/${test.info().project.name}-github-sign-in.png` });
});

for (const scheme of ["light", "dark"] as const)
  test(`a blocked job says why and what to do, with the exact code under details: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "inbox", "blocked");
    // The banner says it; the execution's inspector repeats it for the stage it stopped at.
    const banner = page.locator(".banner").first();
    await expect(banner.getByText("A check before launch failed, so no agent was started.")).toBeVisible();
    // The specific finding is the next step (the generic one is not repeated beside it).
    await expect(banner.getByText(/validation-commands: the validation command is not permitted/)).toBeVisible();
    await expect(page.locator(".exec-inspector")).toContainText("preflight-failed");
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(violations).toEqual([]);
    await page.screenshot({ path: `test-results/screens/${test.info().project.name}-blocked-${scheme}.png` });
  });

for (const scheme of ["light", "dark"] as const)
  test(`updates: an offer is downloaded and installed from the keyboard, with no accessibility violation: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "update", "updates");
    const panel = page.locator('[aria-labelledby="app-updates"]');
    await expect(panel.getByText("Version 0.1.2 is available")).toBeVisible();
    await expect(panel.locator("pre")).toContainText("Synthetic release notes");
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    expect(violations).toEqual([]);
    await panel.screenshot({ path: `test-results/screens/${test.info().project.name}-updates-${scheme}.png` });
    await activate(page, panel.getByRole("button", { name: "Download 0.1.2" }));
    await expect(panel.getByText("Downloaded and verified")).toBeVisible();
    await activate(page, panel.getByRole("button", { name: /Install and restart/ }));
    await expect(panel.getByText("Installed · restart to finish")).toBeVisible();
    // The window asked; it named nothing.
    expect((await calls(page)).filter((c) => c.name.startsWith("update") && c.name !== "updateState").map((c) => [c.name, c.args])).toEqual([
      ["updateDownload", []],
      ["updateInstall", []],
    ]);
  });

// ── Issue #192: motion, the minimum window, the smoke situations, the gallery ──────────────

const motion = (page: Page) =>
  page.evaluate(() => {
    // In milliseconds: the production build writes 160ms as .16s.
    const css = getComputedStyle(document.documentElement);
    const ms = (name: string) => {
      const v = css.getPropertyValue(name).trim();
      return v.endsWith("ms") ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
    };
    return { fast: ms("--motion-fast"), base: ms("--motion-base"), slow: ms("--motion-slow") };
  });

test("motion uses the website's tokens, and reduced motion collapses them: the system's or the person's own", async ({ page }) => {
  await open(page, "inbox");
  expect(await motion(page)).toEqual({ fast: 160, base: 240, slow: 520 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await motion(page)).toEqual({ fast: 0.01, base: 0.01, slow: 0.01 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect((await motion(page)).base).toBe(240);
  // The person's own choice, in Settings › Appearance, whatever the system says.
  await activate(page, page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Settings" }));
  await activate(page, page.getByRole("switch", { name: "Reduce motion" }));
  expect(await motion(page)).toEqual({ fast: 0.01, base: 0.01, slow: 0.01 });
  await page.reload();
  await expect(page.locator("h1")).toBeVisible();
  expect((await motion(page)).base).toBe(0.01);
});

test("a new screen replaces the old one at once: never two headings, focus on the new one", async ({ page }) => {
  await open(page, "inbox");
  for (const name of ["Workflows", "Executions", "Repositories", "Settings", "Overview"]) {
    await activate(page, page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: new RegExp(`^${name}`) }));
    expect(await page.locator("h1").count()).toBe(1);
    await expect(page.locator("h1")).toBeFocused();
  }
});

for (const scheme of ["light", "dark"] as const)
  test(`the smallest window: a rail of named icons, every row's action on screen, no horizontal scroll: ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "inbox");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Overview", "Workflows", "Executions", "Repositories", "Settings"])
      await expect(nav.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
    for (const action of await page.locator(".job-row .end button").all()) {
      const box = await action.boundingBox();
      expect(box && box.x + box.width).toBeLessThanOrEqual(760);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await settle(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await shot(page, `small-inbox-${scheme}`);
  });

for (const scheme of ["light", "dark"] as const)
  for (const [scenario, view] of [
    ["smoke", undefined],
    ["smoke", "uncertain"],
    ["inbox", "approval"],
    ["inbox", "jobs"],
    ["inbox", "gallery"],
  ] as const)
    test(`no accessibility violation: ${scenario}${view ? ` ${view}` : ""}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const violations = await open(page, scenario, view);
      await settle(page);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(violations).toEqual([]);
      await shot(page, `${scenario}${view ? `-${view}` : ""}-${scheme}`);
    });

test("smoke 004: a recorded pull request with delivery unconfirmed is never offered as a retry", async ({ page }) => {
  await open(page, "smoke", "uncertain");
  await expect(page.getByText("Pull request #61 is recorded at the reported head · delivery not confirmed.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Retry/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Reconcile/ })).toBeVisible();
});

test("repository tabs follow the keyboard pattern: arrows move and select, one tab stop", async ({ page }) => {
  await open(page, "inbox", "repository");
  const overview = page.getByRole("tab", { name: "Overview" });
  await overview.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Architecture" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const readiness = page.getByRole("tab", { name: "Readiness" });
  await expect(readiness).toBeFocused();
  await expect(readiness).toHaveAttribute("aria-selected", "true");
  await expect(overview).toHaveAttribute("tabindex", "-1");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-readiness");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Automation" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(overview).toBeFocused();
});

// ── Repository settings (#206): every tab and the import sheet, both themes ───────────────────
for (const scheme of ["light", "dark"] as const)
  for (const view of ["repository", "repo-readiness", "repo-environment", "repo-capabilities", "governance", "repo-automation", "dispatcher"] as const)
    test(`repository settings have no accessibility violation and no CSP refusal: ${view}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const violations = await open(page, "settings-large", view);
      await settle(page);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(violations).toEqual([]);
      // Names only: the synthetic files have no value, and none is ever asked for here.
      expect(await page.locator("input[type=password]").count()).toBe(0);
    });

for (const scheme of ["light", "dark"] as const)
  test(`the import sheet has no accessibility violation: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "settings-large", "repo-environment");
    await activate(page, page.getByRole("button", { name: /Import from \.env/ }));
    await expect(page.getByRole("dialog", { name: "Import from .env files" })).toBeVisible();
    await settle(page);
    expect((await axe(page)).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });

test("environment: new development values are selected, imported and saved from the keyboard", async ({ page }) => {
  await open(page, "permissions-next", "repo-environment");
  await activate(page, page.getByRole("button", { name: /Import from \.env/ }));
  const sheet = page.getByRole("dialog", { name: "Import from .env files" });
  await expect(sheet).toBeVisible();
  // Arrows choose the phase in the segmented control, as the ARIA radio pattern says.
  await sheet.getByRole("radio", { name: "Verification" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(sheet.getByRole("radio", { name: "Both" })).toHaveAttribute("aria-checked", "true");
  await activate(page, sheet.getByRole("button", { name: /^Select 3 new/ }));
  await activate(page, sheet.getByRole("button", { name: "Review import" }));
  await expect(sheet).toBeHidden();
  await activate(page, page.locator(".save-bar").getByRole("button", { name: "Save" }));
  const imports = (await calls(page)).filter((c) => c.name === "envImport").map((c) => c.args);
  expect(imports).toEqual([
    [
      "widgets",
      [
        { handle: "env-2", names: ["DATABASE_URL"] },
        { handle: "env-1", names: ["OPENROUTER_API_KEY", "PUBLIC_APP_URL"] },
      ],
    ],
  ]);
  // The import is written first, the configuration after it: the second write is waited for.
  await expect.poll(async () => (await calls(page)).some((c) => c.name === "configSave")).toBe(true);
  const saved = (await calls(page)).find((c) => c.name === "configSave")?.args[0] as {
    repositories: { widgets: { agentPolicy: { secrets: { pass: { name: string; phases: string[] }[] } } } };
  };
  expect(saved.repositories.widgets.agentPolicy.secrets.pass.map((p) => `${p.name}:${p.phases.join("+")}`).sort()).toEqual([
    "DATABASE_URL:agent+verify",
    "OPENROUTER_API_KEY:agent+verify",
    "PUBLIC_APP_URL:agent+verify",
  ]);
});

test("repository settings: the smallest window scrolls only down", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  for (const view of ["repository", "repo-readiness", "repo-environment", "repo-capabilities", "repo-automation"]) {
    await open(page, "settings-large", view);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), view).toBe(true);
  }
});

// ── The workspace (#196): new specification, knowledge, palette, activity, toasts ──────────────
const axe = (page: Page) => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();

for (const scheme of ["light", "dark"] as const) {
  test(`workspace screens and overlays have no accessibility violation and no CSP refusal: ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const violations = await open(page, "inbox");
    await activate(page, page.getByRole("button", { name: "New spec", exact: true }));
    await settle(page);
    await expect(page.locator("h1")).toHaveText("New specification");
    expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
    // Knowledge is reached from the command palette (#201), not the navigation.
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Knowledge");
    await page.keyboard.press("Enter");
    await settle(page);
    await expect(page.locator("h1")).toHaveText("Knowledge");
    await page.getByLabel("Search words").fill("native confirmation");
    await page.keyboard.press("Enter");
    await settle(page);
    await activate(page, page.locator(".result-open").first());
    await settle(page);
    expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
    // Repository text is text: the synthetic snippet's markup is not an element.
    expect(await page.locator(".results script, .reader script").count()).toBe(0);
    await activate(page, page.getByRole("button", { name: /^Activity/ }));
    await settle(page);
    expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+k");
    await settle(page);
    await expect(page.getByRole("combobox")).toBeFocused();
    expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
    expect(violations).toEqual([]);
  });
}

test("the command palette is keyboard-only navigation: it opens a place and returns focus when closed", async ({ page }) => {
  await open(page, "inbox");
  const opener = page.getByRole("button", { name: /^Go to/ });
  await activate(page, opener);
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  // Type only once the palette's field has focus (under load the dialog opens a frame later).
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("widget 18");
  // Enter chooses the selected option: wait until the list shows the match first.
  await expect(page.locator('[role="option"][aria-selected="true"]')).toContainText("WIDGET-18");
  await page.keyboard.press("Enter");
  await settle(page);
  await expect(page.locator("h1")).toContainText("18");
  // It navigated and wrote nothing.
  expect((await calls(page)).filter((c) => /control|Apply|runtime(Start|Stop|Pause)/.test(c.name))).toEqual([]);
});

test("a specification is reviewed and published from the keyboard; the publish is one call, after the review", async ({ page }) => {
  await open(page, "inbox");
  await activate(page, page.getByRole("button", { name: "New spec", exact: true }));
  await settle(page);
  await page.locator("#spec-ticket").fill("WIDGET-57");
  await page.locator("#spec-title").fill("Retry once");
  await page.locator("#spec-body").fill("## Goal\n\nRetry once.");
  await activate(page, page.getByRole("button", { name: "Review publication" }));
  await settle(page);
  await expect(page.getByRole("heading", { name: "Review what GitHub will receive" })).toBeFocused();
  await activate(page, page.getByRole("button", { name: /^Publish/ }));
  await settle(page);
  await expect(page.getByText("Published as #57").first()).toBeVisible();
  const applies = (await calls(page)).filter((c) => c.name === "repositoryApply");
  expect(applies).toHaveLength(1);
  // The toast never took focus, and it is announced politely.
  await expect(page.locator('.toast-region [aria-live="polite"]')).toContainText(/Published as #57/);
});

test("the smallest window: the editor becomes tabs, nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await open(page, "inbox");
  await activate(page, page.getByRole("button", { name: "New spec", exact: true }));
  await settle(page);
  await expect(page.getByRole("tab", { name: "Preview" })).toBeVisible();
  await expect(page.locator("#spec-preview-pane")).toBeHidden();
  await activate(page, page.getByRole("tab", { name: "Preview" }));
  await expect(page.locator("#spec-preview-pane")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
});

// ── Follow-up after delivery (#198, second revision) ─────────────────────────────────────────
for (const scheme of ["light", "dark"] as const)
  for (const [view, heading] of [
    ["follow-up", "After delivery"],
    ["follow-up-round", "After delivery"],
    ["approval", "After delivery (optional)"],
    ["repo-capabilities", "What a job may do here"],
  ] as const)
    test(`follow-up has no accessibility violation and no CSP refusal: ${view}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const violations = await open(page, "follow-up", view);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await settle(page);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(violations).toEqual([]);
    });

test("follow-up: the owner stops the rounds from the keyboard; a round names the budget it runs under", async ({ page }) => {
  await open(page, "follow-up", "follow-up");
  await expect(page.getByText("1 used · 1 left")).toBeVisible();
  await activate(page, page.getByRole("button", { name: "Stop follow-up rounds" }));
  const sent = (await calls(page)).filter((c) => c.name === "control:followUp").map((c) => c.args);
  expect(sent).toEqual([[{ jobId: `job-${"1".repeat(32)}`, action: "stop" }]]);
  await open(page, "follow-up", "follow-up-round");
  await expect(page.getByText(/Round 1 of a follow-up budget, started by failed checks/)).toBeVisible();
});

// ── #201: the workflow workspace, compact settings, repositories and the execution map ─────
for (const scheme of ["light", "dark"] as const)
  for (const view of ["notifications", "updates", "advanced", "workflows", "repositories", "repository", "blocked", "running"] as const)
    test(`no accessibility violation and no CSP refusal: ${view}, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const violations = await open(page, "inbox", view);
      await expect(page.locator("h1")).toBeVisible();
      await settle(page);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(violations).toEqual([]);
    });

test("settings: every switch sits in the same column, inside the window, and toggles from the keyboard", async ({ page }) => {
  await open(page, "inbox", "notifications");
  const switches = page.getByRole("switch");
  const boxes = await Promise.all((await switches.all()).map((s) => s.boundingBox()));
  const rights = boxes.map((b) => Math.round((b?.x ?? 0) + (b?.width ?? 0)));
  // Aligned: every switch ends at the same x, within a pixel.
  expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1);
  // Every row is at least 44 px tall: a comfortable hit area.
  for (const row of await page.locator(".pref-row").all()) expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  const first = switches.first();
  await first.focus();
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-checked", "true");
  expect((await calls(page)).filter((c) => c.name === "prefsSave")).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 800, height: 600 },
  { width: 760, height: 560 },
] as const)
  test(`no horizontal overflow and no clipped control at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const view of ["notifications", "repositories", "workflows", "blocked"] as const) {
      await open(page, "inbox", view);
      await expect(page.locator("h1")).toBeVisible();
      await settle(page);
      expect([view, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)]).toEqual([view, true]);
      const main = await page.locator("main").boundingBox();
      for (const control of await page.locator('main [role="switch"], main [role="tab"], main .flow-job, main .job-row .end button').all()) {
        if (!(await control.isVisible())) continue;
        const box = await control.boundingBox();
        expect([view, box && main && box.x + box.width <= main.x + main.width + 1]).toEqual([view, true]);
      }
    }
  });

test("the execution map: stages are tabs over one inspector; arrows move; reading sends nothing", async ({ page }) => {
  await open(page, "inbox", "blocked");
  const stages = page.locator(".exec .lane");
  const selected = stages.getByRole("tab", { selected: true });
  await expect(selected).toBeVisible();
  const before = await selected.textContent();
  await selected.focus();
  await page.keyboard.press("ArrowRight");
  await expect(stages.getByRole("tab", { selected: true })).toBeFocused();
  expect(await stages.getByRole("tab", { selected: true }).textContent()).not.toBe(before);
  await expect(page.locator(".exec-inspector")).toContainText("Source");
  expect((await calls(page)).filter((c) => c.name === "control")).toEqual([]);
});

// #201, R7: larger text. The window's sizes are rem-based, so a larger root font size is what
// macOS text scaling and browser zoom of text do; at 125 % and 150 %, nothing scrolls sideways
// and no control is cut off, on the screens this initiative changed.
for (const scale of [125, 150] as const)
  test(`text at ${scale} %: no horizontal overflow and no clipped control`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const view of ["notifications", "workflows", "repositories", "blocked", "running"] as const) {
      await open(page, "inbox", view);
      await page.evaluate((s) => {
        document.documentElement.style.fontSize = `${s}%`;
      }, scale);
      await expect(page.locator("h1")).toBeVisible();
      await settle(page);
      expect([view, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)]).toEqual([view, true]);
      const main = await page.locator("main").boundingBox();
      for (const control of await page.locator('main [role="switch"], main [role="tab"], main button').all()) {
        if (!(await control.isVisible())) continue;
        const box = await control.boundingBox();
        expect([view, box && main && box.x + box.width <= main.x + main.width + 1]).toEqual([view, true]);
      }
    }
  });

test("agents: a blocked-before-launch job shows no lit agent, a running one a lit one, each named in words", async ({ page }) => {
  await open(page, "inbox", "blocked");
  const agent = page.locator(".job-meta .actor-scene");
  // Nothing was launched (#227): no face at all, the checks that stopped it, the runner named as configured only.
  await expect(agent).toContainText("Claude Code configured · not started");
  await expect(agent).toContainText("Checks on this computer · not AI");
  // What happened is said once, by the banner under the lane.
  await expect(page.locator(".exec-now")).toContainText("no agent was started");
  await expect(agent.locator(".agent-avatar")).toHaveCount(0);
  // Beside a line no third tile (R2): the check that stopped it is the boundary on it.
  await expect(agent.locator("> .actor-avatar")).toHaveCount(0);
  // What was stopped, drawn (R1): the specification before a named boundary, the agent not reached.
  await expect(agent.locator(".actor-flow")).toHaveAttribute("data-status", "stopped");
  await expect(agent.locator(".flow-boundary")).toHaveText("Launch check");
  // Running, but the record names no agent: still not attributed, still not lit.
  await open(page, "inbox", "running");
  await expect(page.locator(".job-meta .agent-avatar")).toHaveCount(0);
  await expect(page.locator('.job-meta .flow-end[data-end="to"] .actor-avatar')).toHaveAttribute("data-unnamed", "true");
  await expect(page.locator(".job-meta")).toContainText("the agent");
  // Nothing in the window animates forever: no running CSS animation on any avatar.
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect && (a as CSSAnimation).animationName).length)).toBe(0);
});

// #201, R12: one action system. Every visible button names its action without a trailing
// ellipsis; the window's main actions carry a glyph; confirmation is unchanged (other tests
// still go through the native dialogs).
test("actions: no visible button label ends in an ellipsis, and main actions carry a glyph", async ({ page }) => {
  for (const view of ["", "blocked", "workflows", "notifications", "updates", "repository", "approval"] as const) {
    await open(page, "inbox", view || undefined);
    await expect(page.locator("h1")).toBeVisible();
    for (const b of await page.locator("main button:visible, header button:visible").all()) {
      const text = ((await b.textContent()) ?? "").trim();
      expect([view, text.endsWith("…")]).toEqual([view, false]);
    }
  }
  await open(page, "inbox", "blocked");
  for (const name of ["Retry", "Review permissions", "Cancel job", "on GitHub"])
    expect([
      name,
      await page
        .getByRole("button", { name: new RegExp(name) })
        .first()
        .locator("svg")
        .count(),
    ]).not.toEqual([name, 0]);
});

test("a refused launch in a status that changes on every read never blanks the window (#214)", async ({ page }) => {
  await open(page, "refused");
  const reads = (await calls(page)).length;
  // Three more refreshes: 0.1.7 was blank after the second.
  await expect.poll(async () => (await calls(page)).length, { timeout: 20_000 }).toBeGreaterThan(reads + 8);
  await expect(page.locator(".rail")).toBeVisible();
  await expect(page.locator("[data-job]")).toBeVisible();
});

for (const scheme of ["light", "dark"] as const)
  test(`a shell that cannot be drawn says so and is drawn again from the keyboard (#214), ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const violations = await open(page, "broken");
    await expect(page.locator("h1")).toHaveText("Studio could not draw this window");
    await expect(page.locator("h1")).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(violations).toEqual([]);
    await shot(page, `fallback-${scheme}`);
    // The screenshot's own injected style is refused and logged; what follows is the window's.
    violations.length = 0;
    await activate(page, page.getByRole("button", { name: "Try again" }));
    await expect(page.locator("h1")).toHaveText("Overview");
    expect(violations).toEqual([]);
  });
