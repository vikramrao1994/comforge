import { expect, type Page, test } from "@playwright/test";

// The setup prompt generator: works without JavaScript (the recommended prompt is in the server
// HTML), by keyboard, copies the exact text or falls back to a selection, keeps validated options
// in the URL and makes no request to another origin.

const prompt = (page: Page) => page.locator("#setup-prompt");
const ready = async (page: Page) => {
  await expect(page.getByTestId("reset")).toBeEnabled();
};

test("without JavaScript the prompt for connected agents is there to select and copy", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/start");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Generate a setup prompt");
  await expect(prompt(page)).toHaveValue(/^Adopt Comforge in this existing repository/);
  await expect(prompt(page)).toHaveValue(/This prompt authorizes nothing/);
  await context.close();
});

test("keyboard only: choose a custom setup and a capability, and the prompt and URL follow", async ({
  page,
}) => {
  await page.goto("/start");
  await ready(page);
  await page.getByRole("radio", { name: "Custom" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("radio", { name: "Custom" })).toBeChecked();
  const knowledge = page.getByRole("checkbox", { name: "Decision search" });
  await knowledge.focus();
  await page.keyboard.press("Space");
  await expect(knowledge).toBeChecked();
  await expect(prompt(page)).toHaveValue(
    /Set up exactly these capabilities, nothing else:\n {3}- Decision search/,
  );
  await expect(page).toHaveURL(/profile=custom/);
  await expect(page).toHaveURL(/capabilities=knowledge/);
});

test("copy puts the exact current text on the clipboard and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/start?profile=minimal");
  await ready(page);
  await prompt(page).fill("Edited by hand.\n");
  await page.getByTestId("copy-prompt").click();
  await expect(page.getByTestId("copy-status")).toHaveText("Prompt copied to the clipboard");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Edited by hand.\n");
});

test("an edited prompt is kept when an option changes, and is replaced only when asked", async ({
  page,
}) => {
  await page.goto("/start");
  await ready(page);
  await page.getByRole("radio", { name: "Assurance" }).click();
  await expect(prompt(page)).toHaveValue(/Path: Assurance/);
  await expect(page.getByTestId("regenerate")).toHaveCount(0);
  await prompt(page).fill("My own words.\n");
  await page.getByRole("radio", { name: "Software factory" }).click();
  await expect(prompt(page)).toHaveValue("My own words.\n");
  await expect(page.getByTestId("prompt-kept")).toContainText("it was kept");
  // Back to the options it was edited from: nothing to decide. A reset takes no text away.
  await page.getByRole("radio", { name: "Assurance" }).click();
  await expect(page.getByTestId("regenerate")).toHaveCount(0);
  await page.getByTestId("reset").click();
  await expect(prompt(page)).toHaveValue("My own words.\n");
  await page.getByRole("radio", { name: "Software factory" }).click();
  await page.getByTestId("regenerate").click();
  await expect(prompt(page)).toHaveValue(/Path: Software factory/);
  await expect(prompt(page)).toBeFocused();
  await expect(page.getByTestId("regenerate")).toHaveCount(0);
});

test("text typed before the page is ready is kept; custom without a part cannot be copied", async ({
  page,
}) => {
  let typed = () => {};
  const held = new Promise<void>((done) => {
    typed = done;
  });
  await page.route("**/_nuxt/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/start?profile=assurance", { waitUntil: "commit" });
  await prompt(page).fill("Typed early.\n");
  typed();
  await ready(page);
  await expect(prompt(page)).toHaveValue("Typed early.\n");
  await page.getByTestId("regenerate").click();
  await page.getByRole("radio", { name: "Custom" }).click();
  await expect(page.getByTestId("nothing-chosen")).toBeVisible();
  await expect(page.getByTestId("copy-prompt")).toBeDisabled();
});

test("a failed copy says so and selects the prompt for a manual copy", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    });
  });
  await page.goto("/start");
  await ready(page);
  await page.getByTestId("copy-prompt").click();
  await expect(page.getByTestId("copy-status")).toHaveText(/Copy failed/);
  await expect(page.getByTestId("copy-failed")).toBeVisible();
  await expect(prompt(page)).toBeFocused();
  const selected = await prompt(page).evaluate(
    (el) => (el as HTMLTextAreaElement).selectionEnd - (el as HTMLTextAreaElement).selectionStart,
  );
  expect(selected).toBe(((await prompt(page).inputValue()) as string).length);
});

test("options round-trip through the URL; invalid values fall back to the defaults", async ({
  page,
}) => {
  await page.goto(
    "/start?repo=new&language=go&agent=codex&profile=custom&capabilities=knowledge,nope",
  );
  await ready(page);
  await expect(page.getByRole("radio", { name: "New repository" })).toBeChecked();
  await expect(prompt(page)).toHaveValue(/Adopt Comforge in this new repository/);
  await expect(prompt(page)).toHaveValue(/Coding agent: Codex\./);
  await expect(page.getByRole("checkbox", { name: "Decision search" })).toBeChecked();
  await expect(page).not.toHaveURL(/nope/);

  await page.goto("/start?repo=zzz&agent=%3Cscript%3E&profile=everything");
  await ready(page);
  await expect(prompt(page)).toHaveValue(/Adopt Comforge in this existing repository/);
  await expect(prompt(page)).toHaveValue(/Coding agent: Claude Code\./);
  await expect(page).toHaveURL(/\/start$/);
});

test("another agent: capabilities it cannot use are disabled with the reason", async ({ page }) => {
  await page.goto("/start?agent=other&profile=custom");
  await ready(page);
  const hook = page.getByRole("checkbox", { name: "Tool-call hook" });
  await expect(hook).toBeDisabled();
  await expect(
    page.getByText(/Unavailable: not available for Another coding agent/).first(),
  ).toBeVisible();
  await expect(prompt(page)).not.toHaveValue(/agent install/);
});

test("reset restores the defaults and clears the URL", async ({ page }) => {
  await page.goto("/start?repo=new&profile=minimal");
  await ready(page);
  await page.getByTestId("reset").click();
  await expect(page).toHaveURL(/\/start$/);
  await expect(prompt(page)).toHaveValue(/Adopt Comforge in this existing repository/);
  await expect(page.getByRole("radio", { name: "Connected agents" })).toBeChecked();
});

test("320 px wide: stacked, no horizontal overflow, no request to another origin", async ({
  page,
  baseURL,
}) => {
  const own = new URL(baseURL ?? "http://127.0.0.1").origin;
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith("http") && u.origin !== own) external.push(r.url());
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/start?profile=custom");
  await ready(page);
  await page.getByRole("checkbox", { name: "Decision search" }).click();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(external).toEqual([]);
});

test("test-driven development: a collapsed opt-in group, reachable by keyboard, never in a path", async ({
  page,
}) => {
  await page.goto("/start");
  await ready(page);
  await expect(prompt(page)).toHaveValue(/Leave off, unless I ask: test-driven development/);
  await page.goto("/start?profile=custom");
  await ready(page);
  const group = page.getByTestId("opt-in");
  await expect(group).not.toHaveAttribute("open", /.*/);
  const tdd = page.getByRole("checkbox", { name: "Test-driven development (opt-in)" });
  await expect(tdd).toBeHidden();
  await group.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(group).toHaveAttribute("open", /.*/);
  await tdd.focus();
  await page.keyboard.press("Space");
  await expect(tdd).toBeChecked();
  await expect(prompt(page)).toHaveValue(/Test-driven development \(opt-in, chosen by the owner\)/);
  await expect(page).toHaveURL(/capabilities=tdd/);
  // A link that selects it opens the group.
  await page.goto("/start?profile=custom&capabilities=tdd");
  await ready(page);
  await expect(page.getByTestId("opt-in")).toHaveAttribute("open", /.*/);
});

test("the three paths: the prompt follows, assurance asks for no agent, an earlier link keeps its choice", async ({
  page,
}) => {
  await page.goto("/start");
  await ready(page);
  await expect(prompt(page)).toHaveValue(/Path: Connected agents\./);
  await page.getByRole("radio", { name: "Assurance" }).focus();
  await page.keyboard.press("Space");
  await expect(prompt(page)).toHaveValue(/Path: Assurance\./);
  await expect(prompt(page)).not.toHaveValue(/Coding agent:/);
  await expect(page.getByTestId("opt-agent")).toHaveCount(0);
  await expect(page).toHaveURL(/profile=assurance/);
  await page.getByRole("radio", { name: "Software factory" }).click();
  await expect(prompt(page)).toHaveValue(/until then every GitHub write is refused/);
  await page.goto("/start?profile=minimal");
  await ready(page);
  await expect(page.getByRole("radio", { name: "Minimal" })).toBeChecked();
});

test("200% text at 320 px: every path is readable without scrolling sideways", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "200%";
    });
  });
  await page.goto("/start");
  await ready(page);
  await expect(page.getByRole("radio", { name: "Software factory" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
