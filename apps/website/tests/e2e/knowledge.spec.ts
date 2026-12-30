import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The knowledge ledger (issue #239, R1): agents come and go, and no record moves, vanishes or changes its name.
const ledger = (page: Page) => page.getByTestId("knowledge-ledger");
const live = async (page: Page) => {
  await page.goto("/");
  await ledger(page).scrollIntoViewIfNeeded();
  await expect(ledger(page).getByRole("tab", { name: "Codex" })).toBeEnabled();
};

for (const width of [390, 1440])
  test(`200 switches at ${width} px: every record is the same element in the same place`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await live(page);
    const seen = await ledger(page).evaluate(async (root) => {
      const records = [...root.querySelectorAll<HTMLElement>("[data-record]")];
      const tabs = [...root.querySelectorAll<HTMLElement>("[role=tab]")];
      const place = () =>
        records.map((r) => {
          const [a, b] = [r.getBoundingClientRect(), root.getBoundingClientRect()];
          return [a.left - b.left, a.top - b.top];
        });
      const first = place();
      let [furthest, lost, seed] = [0, 0, 239];
      for (let i = 0; i < 200; i++) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        tabs[seed % tabs.length]?.click();
        await new Promise(requestAnimationFrame);
        if (records.some((r) => !r.isConnected)) lost++;
        for (const [k, [x = 0, y = 0]] of place().entries())
          furthest = Math.max(
            furthest,
            Math.abs(x - (first[k]?.[0] ?? 0)),
            Math.abs(y - (first[k]?.[1] ?? 0)),
          );
      }
      return { furthest, lost, records: records.length };
    });
    expect(seen).toEqual({ furthest: expect.any(Number), lost: 0, records: 4 });
    expect(seen.furthest).toBeLessThanOrEqual(2);
  });

test("the second agent works from the records, and what it left stays when it goes", async ({
  page,
}) => {
  await live(page);
  const record = (id: string) => ledger(page).locator(`[data-record=${id}]`);
  // As the server sends it: the agent that took over, told one line.
  await expect(ledger(page)).toHaveAttribute("data-turn", "continue");
  await expect(ledger(page)).toContainText("Told only “continue DEMO-001”");
  await expect(ledger(page)).toContainText("It also read a stray local draft");
  await expect(record("specification")).toHaveAttribute("data-state", "read");
  await expect(record("second-commit")).toHaveAttribute("data-state", "left");
  // What is not there yet says so, and shows no name and no result.
  await expect(record("pull-request")).toContainText("not there yet");
  await expect(record("pull-request").locator("code")).toHaveCount(0);
  const name = await record("second-commit").locator("code").textContent();
  await ledger(page).getByRole("tab", { name: "Codex" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(ledger(page).getByRole("tab", { name: "OpenCode" })).toBeFocused();
  await expect(ledger(page).getByRole("status")).toContainText("OpenCode. Checks the work");
  await expect(record("second-commit").locator("code")).toHaveText(name ?? "");
  await expect(record("first-commit")).toContainText("kept");
  await page.keyboard.press("End");
  await expect(ledger(page)).toContainText("A stand-in, not a hosted model.");
  await expect(ledger(page)).toContainText("Nothing shares a secret");
});

test("the chapter is accessible in both themes, and with reduced motion an agent is there at once", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await live(page);
    await ledger(page).getByRole("tab", { name: "OpenCode" }).click();
    await page.waitForTimeout(60);
    await expect(ledger(page).locator("#ledger-turn")).toContainText("Checks the work");
    const { violations } = await new AxeBuilder({ page }).include("#knowledge").analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  }
});
