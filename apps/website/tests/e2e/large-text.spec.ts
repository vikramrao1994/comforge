import { expect, test } from "@playwright/test";

// The whole homepage with text at twice its size, and on the smallest phone (issue #239): nothing is wider than the
// screen. A panel that scrolls by itself may be.
for (const [width, size] of [
  [320, 100],
  [320, 200],
  [390, 200],
  [768, 200],
  [1440, 200],
] as const)
  test(`the homepage does not scroll sideways at ${width} px with text at ${size} %`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.addStyleTag({ content: `html { font-size: ${size}% }` });
    // To the end, so that every chapter is live.
    for (const y of [0.25, 0.5, 0.75, 1]) {
      await page.evaluate((k) => window.scrollTo(0, document.body.scrollHeight * k), y);
      await page.waitForTimeout(150);
    }
    const wide = await page.evaluate(() =>
      [...document.body.querySelectorAll("*")]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          if (!r.width || r.right <= window.innerWidth + 1) return false;
          for (let p = e.parentElement; p; p = p.parentElement)
            if (getComputedStyle(p).overflowX !== "visible") return false;
          return true;
        })
        .map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`),
    );
    expect(wide).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
