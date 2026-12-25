import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { type DesktopData, productName } from "../../lib/desktop";

// The Desktop and Workflows pages state what the release records and the capture manifest hold,
// and nothing else: these tests read the same generated data the pages were built from.
const data = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../.generated/data/desktop.json"), "utf8"),
) as DesktopData;
const { latest } = data;

test("the Desktop page offers exactly the files the newest release record allows", async ({
  page,
}) => {
  await page.goto("/desktop");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "One place to supervise authorized engineering work.",
  );
  await expect(page.locator(".eyebrow").first()).toContainText("Developer preview (alpha)");
  const table = page.getByTestId("desktop-files");
  for (const platform of latest.platforms)
    for (const file of platform.files) {
      const row = table.locator("tr", { hasText: file.name });
      // The name and the whole checksum are on the page, for every file, offered or not.
      await expect(row).toContainText(file.sha256);
      await expect(row).toContainText(platform.label);
      const link = row.getByRole("link", { name: file.kind });
      if (platform.defect) {
        // A file recorded as defective is shown with its reason and is not a link anywhere.
        await expect(link).toHaveCount(0);
        await expect(row).toContainText("not offered");
        await expect(page.locator(`a[href="${file.url}"]`)).toHaveCount(0);
      } else {
        await expect(link).toHaveAttribute("href", file.url);
        expect(file.url).toBe(
          `https://github.com/vikramrao1994/comforge/releases/download/${latest.tag}/${file.name}`,
        );
      }
    }
  const withheld = latest.platforms.filter((p) => p.defect);
  await expect(page.getByTestId("desktop-withheld")).toHaveCount(withheld.length);
  for (const p of withheld)
    await expect(page.getByTestId("desktop-withheld").filter({ hasText: p.os })).toContainText(
      p.defect as string,
    );
  // The one prominent download is the supported platform's, and only when that file is offered.
  const supported = latest.platforms.find((p) => p.support === "supported" && !p.defect);
  await expect(page.getByTestId("desktop-download")).toHaveCount(supported ? 1 : 0);
  // Every download on the page is one of this release's own files on GitHub.
  const downloads = await page
    .locator('a[href*="/releases/download/"]')
    .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
  const allowed = latest.platforms
    .filter((p) => !p.defect)
    .flatMap((p) => p.files.map((f) => f.url));
  for (const href of downloads) expect(allowed).toContain(href);
  // What a checksum is, and what a damaged warning means, are said beside the files.
  await expect(page.locator("#download")).toContainText("It is not Apple's verdict on it");
  await expect(page.locator("#download")).toContainText(
    "If macOS says the application is damaged, or warns of malware, stop.",
  );
  // Updates are described only as far as a record carries them.
  await expect(page.getByTestId("desktop-updates")).toContainText(
    data.updatesTo ? `the current update is ${data.updatesTo}` : "does not update itself",
  );
});

test("every capture says what it is, in both themes, without JavaScript", async ({ browser }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ javaScriptEnabled: false, colorScheme });
    const page = await context.newPage();
    for (const route of ["/desktop", "/workflows"]) {
      await page.goto(route);
      const figures = page.locator("figure[data-testid^=capture-]");
      expect(await figures.count()).toBeGreaterThan(3);
      for (const figure of await figures.all()) {
        await expect(figure.locator("figcaption")).toContainText(
          `${productName(data.captures.release.version)} ${data.captures.release.version} · the released window over synthetic data`,
        );
        const images = figure.locator("img");
        await expect(images).toHaveCount(2);
        for (const image of await images.all()) {
          expect((await image.getAttribute("alt"))?.length).toBeGreaterThan(30);
          expect(await image.getAttribute("src")).toMatch(
            new RegExp(
              `^/desktop/captures/${data.captures.release.version.replaceAll(".", "\\.")}/[a-z-]+-(light|dark)\\.webp$`,
            ),
          );
          expect(Number(await image.getAttribute("width"))).toBeGreaterThan(1000);
        }
      }
    }
    // The limits name what the pictures are not.
    await page.goto("/desktop");
    await expect(page.locator("#limits")).toContainText(
      "Not a photograph of the packaged application on a desktop",
    );
    await expect(page.locator("#limits")).toContainText("Windows is not supported");
    await context.close();
  }
});

test("every capture file is served, and a narrow screen shows its content area with a way to the whole picture", async ({
  page,
  request,
}) => {
  for (const capture of Object.values(data.captures.items))
    for (const src of [capture.light, capture.dark]) {
      const response = await request.get(src);
      expect([src, response.status(), response.headers()["content-type"]]).toEqual([
        src,
        200,
        "image/webp",
      ]);
    }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/desktop");
  const figure = page.getByTestId("capture-workflows");
  const { frame, image } = await figure.evaluate((el) => ({
    frame: (el.querySelector(".capture-frame") as HTMLElement).getBoundingClientRect().width,
    image: (el.querySelector("img") as HTMLElement).getBoundingClientRect().width,
  }));
  // Larger than its frame: legible, not the whole window in miniature. The page does not scroll sideways.
  expect(image).toBeGreaterThan(frame * 1.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expect(figure.getByRole("link", { name: "Full size" })).toHaveAttribute(
    "href",
    /workflows-(light|dark)\.webp$/,
  );
});

test("the update feed installed applications ask is served, and never offers a defective or unrecorded build", async ({
  request,
}) => {
  const response = await request.get("/desktop/updates/preview.json");
  expect(response.status()).toBe(200);
  const feed = (await response.json()) as {
    version: string;
    platforms: Record<string, { url: string; signature: string }>;
  };
  if (data.updatesTo === null) {
    // No release to update to: a version nothing is older than, and no platform.
    expect(feed).toMatchObject({ version: "0.0.0", platforms: {} });
  } else {
    expect(feed.version).toBe(data.updatesTo);
    const release = data.releases.find((r) => r.version === data.updatesTo);
    for (const entry of Object.values(feed.platforms)) {
      expect(
        entry.url.startsWith(
          `https://github.com/vikramrao1994/comforge/releases/download/${release?.tag}/`,
        ),
      ).toBe(true);
      expect(entry.url).not.toContain("latest");
      expect(entry.signature.length).toBeGreaterThan(20);
    }
  }
});

test("Workflows says what authorizes a job and what never does, and what stays a person's", async ({
  page,
}) => {
  await page.goto("/workflows");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Delegate the work. Keep the decisions.",
  );
  // The playground first (#203), then the lifecycle: seven steps, in order, each a heading.
  await expect(page.locator("main h2")).toHaveText([
    "Step through recorded runs",
    "The lifecycle, step by step",
    "One recorded delivery, as the objects it left",
    "What stays yours",
    "Go deeper",
  ]);
  await expect(page.locator("main ol[aria-label='The workflow, step by step'] h3")).toHaveText([
    "A specification, published as an issue",
    "You authorize that exact text",
    "The dispatcher finds it and routes it",
    "Your agent works in a governed checkout",
    "A question or a blocked job waits for you",
    "Verified on one commit, delivered as a draft pull request",
    "You review and merge",
  ]);
  // Every step's anchor, and /showcase's, still lands on its content.
  for (const id of [
    "specification",
    "authorization",
    "dispatch",
    "agent",
    "attention",
    "delivery",
    "review",
    "control",
    "playground",
    "policy",
    "artifacts",
    "case-study",
  ])
    await expect(page.locator(`#${id}`)).toHaveCount(1);
  const contrast = page.getByTestId("authorization-contrast");
  await expect(contrast).toContainText("An authorization signed with your owner key");
  for (const never of [
    "A published specification",
    "An issue or pull request comment",
    "A label",
    "An advisory review",
    "Anything an agent writes",
  ])
    await expect(contrast).toContainText(never);
  // What it does not claim: no automatic merge, no isolation.
  await expect(page.locator("#agent")).toContainText(
    "This is not isolation: the agent runs as you",
  );
  await expect(page.getByTestId("workflow-control")).toContainText(
    "It never merges, approves or deploys.",
  );
  // The recorded delivery is the homepage's own component, with its recorded commit.
  await expect(page.locator("#delivery").getByTestId("delivery-trail")).toBeVisible();
});

test("the header carries the five ways in, by keyboard, and marks where you are", async ({
  page,
}) => {
  await page.goto("/workflows");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText([
    "Overview",
    "Workflows",
    "Studio",
    "Docs",
    "Benchmarks",
  ]);
  await expect(nav.getByRole("link", { name: "Workflows" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link", { name: "Overview" })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByRole("link", { name: "Studio" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/desktop$/);
  await expect(nav.getByRole("link", { name: "Studio" })).toHaveAttribute("aria-current", "page");
  // Every page the header no longer lists is still one click away, in the footer.
  const footer = page.locator("footer");
  for (const name of [
    "Integrations",
    "Security",
    "Compare",
    "Architecture",
    "Changelog",
    "Setup prompt",
  ])
    await expect(footer.getByRole("link", { name })).toHaveCount(1);
});

test("what the page adds without a picture is named with its version and limits", async ({
  page,
}) => {
  await page.goto("/desktop");
  const more = page.getByTestId("desktop-more");
  await expect(more).toContainText(`Also in version ${latest.version}`);
  await expect(more.getByRole("listitem")).toHaveCount(3);
  await expect(more).toContainText("claims to check");
  await expect(more).toContainText("restricts nothing and grants nothing");
  await expect(page.locator("#walkthrough")).toContainText("never a score");
});
