/**
 * `bun scripts/capture-desktop.ts <version>` — the desktop application's captures the site shows.
 *
 * A capture is bound to a release: the script reads `releases/desktop/<version>.json`, takes the
 * application's sources at exactly that record's commit (`git archive`, so nothing in the working
 * tree can leak in), installs them with their own frozen lockfile, builds the application's own
 * preview bundle, and photographs the real window code in WebKit, the engine of the application's
 * window on macOS and Linux, under the packaged content security policy.
 *
 * What a capture is, and is not: the released window's interface over the application's synthetic
 * test data (`ui/preview.ts`, `ui/test/fake.ts`: an invented repository, invented jobs). It is not
 * a photograph of the packaged application on a desktop, and it shows no real repository, account
 * or run. The manifest says so for every image, and the pages repeat it in each caption.
 *
 * It writes WebP files under `public/desktop/captures/<version>/` and the manifest
 * `data/desktop-captures.json` (commit, renderer, and each file's SHA-256, size and dimensions).
 * `scripts/sync.ts` fails the build when a file does not match the manifest or the manifest's
 * release is not a committed release record. Needs Playwright's WebKit and Chromium
 * (`bunx playwright install webkit chromium`); Chromium only encodes the WebP files.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page, webkit } from "@playwright/test";

const site = path.resolve(import.meta.dir, "..");
const repo = path.resolve(site, "../..");
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version))
  throw new Error("usage: bun scripts/capture-desktop.ts <version>");
const recordFile = path.join(repo, "releases", "desktop", `${version}.json`);
if (!existsSync(recordFile))
  throw new Error(`there is no release record for ${version}: a capture is of a released version`);
const record = JSON.parse(readFileSync(recordFile, "utf8")) as {
  version: string;
  tag: string;
  commit: string;
};

const VIEWPORT = { width: 1180, height: 780 };
const SCALE = 2;
const QUALITY = 0.82;

type Shot = {
  id: string;
  scenario: string;
  view?: string;
  /** What to do before the picture, from the keyboard, as a person would. */
  act?: (page: Page) => Promise<void>;
  /** The heading that must be showing: the picture is of that screen or it is not taken. */
  heading: string;
  alt: string;
  shows: string;
};
const activate = async (page: Page, name: string | RegExp) => {
  await page.getByRole("button", { name }).first().focus();
  await page.keyboard.press("Enter");
};
const SHOTS: Shot[] = [
  {
    id: "inbox",
    scenario: "inbox",
    heading: "Inbox",
    alt: "The application's inbox: one job that needs approval and one blocked job at the top, with a running job and a delivered one in the list.",
    shows:
      "The inbox puts what needs a person first: an approval and a blocked job, above a running job and one that reached a pull request.",
  },
  {
    id: "approval",
    scenario: "inbox",
    act: (page) => activate(page, "Review approval"),
    heading: "Review authorization",
    alt: "The authorization review: the repository, issue and specification digest, the agent, the permitted commands, the launch budget and the expiry, above the Approve control.",
    shows:
      "Before a job may start, the review shows exactly what an approval allows: which specification, which agent, which commands, how many launches, until when.",
  },
  {
    id: "job-question",
    scenario: "question",
    act: (page) => activate(page, "Answer"),
    heading: "WIDGET-18",
    alt: "A job waiting for an answer: the agent's question, marked as untrusted text from the agent, with a field for the person's answer.",
    shows:
      "An agent's question stops the job and waits. Its text is marked as the agent's own; the answer is bound to that one request.",
  },
  {
    id: "blocked",
    scenario: "inbox",
    view: "blocked",
    heading: "WIDGET-18",
    alt: "A blocked job: a check before launch failed, no agent was started, and the page names the finding and what to do.",
    shows:
      "A blocked job says why, and what to fix before a retry: here a check before launch failed, so no agent was started.",
  },
  {
    id: "repositories",
    scenario: "inbox",
    act: (page) => activate(page, "Repositories"),
    heading: "Repositories",
    alt: "The repositories screen: the connected repository with its route and state, and the control to add another.",
    shows:
      "Each repository is a route the dispatcher may take work from. Adding one never queues its existing backlog.",
  },
  {
    id: "policy-review",
    scenario: "inbox",
    view: "repository",
    act: async (page) => {
      const editor = page.locator('[aria-labelledby="policy-editor"]');
      await editor.getByLabel("Command 1", { exact: true }).fill("go test -race ./...");
      await editor.getByRole("button", { name: "Use these commands" }).focus();
      await page.keyboard.press("Enter");
      await editor.getByRole("button", { name: "Preview changes" }).focus();
      await page.keyboard.press("Enter");
      await editor.getByText("validation command test runs something else").waitFor();
      await editor.scrollIntoViewIfNeeded();
    },
    heading: "example/widgets",
    alt: "A policy edit under review: the exact difference to the repository's validation command and the policy engine's verdict, before anything is written.",
    shows:
      "A policy change is previewed before anything is written: the exact difference, and the policy engine's own verdict. Here the engine cannot tell whether the change relaxes the policy, so it treats it as a relaxation.",
  },
  {
    id: "setup",
    scenario: "empty",
    heading: "Set up your dispatcher",
    alt: "The setup screen: the GitHub account, the repository folder, the coding agent and a readiness check, with Start listening disabled until the check passes.",
    shows:
      "Setup is four steps: the GitHub account, a repository you cloned, the coding agent you are signed in to, and a readiness check that must pass before it starts.",
  },
  {
    id: "github-sign-in",
    scenario: "signin",
    view: "setup",
    act: (page) => activate(page, "Sign in with GitHub"),
    heading: "Set up your dispatcher",
    alt: "GitHub sign-in: the GitHub CLI's one-time code shown in the window, with no password field.",
    shows:
      "Signing in is the GitHub CLI's own browser flow. The window shows its one-time code and never sees a password or a token.",
  },
  {
    id: "remote-connections",
    scenario: "inbox",
    view: "settings",
    act: async (page) => {
      const panel = page.locator('[aria-labelledby="remote-connections"]');
      await panel.locator("summary", { hasText: "Add an event target" }).focus();
      await page.keyboard.press("Enter");
      await page.locator("#target-url").waitFor();
      await panel.scrollIntoViewIfNeeded();
    },
    heading: "Dispatcher settings",
    alt: "Settings: the local dispatcher's state and its controls, and the remote connections panel with the form for an event target.",
    shows:
      "Remote connections are optional. An event target is an HTTPS address you run, the repositories whose events it receives, and a signing secret kept in the system's credential store.",
  },
];

const work = mkdtempSync(path.join(tmpdir(), "comforge-desktop-capture-"));
const sh = (command: string, args: string[], cwd: string) => {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0)
    throw new Error(
      `${command} ${args.join(" ")} failed:\n${(r.stderr || r.stdout).split("\n").slice(-15).join("\n")}`,
    );
  return r.stdout;
};

try {
  // The application exactly as released, with the website files its window imports by path (the
  // stylesheet, the logo, the button theme, the agent's face: tooling/ci/impact.ts
  // DESKTOP_WEBSITE_INPUTS). The website's app/ is taken whole at that commit, so a release that
  // imports one more of its files still builds as released.
  const tar = path.join(work, "source.tar");
  sh(
    "git",
    [
      "archive",
      "--output",
      tar,
      record.commit,
      "apps/desktop",
      "apps/website/app",
      "apps/website/scripts/check-design.ts",
    ],
    repo,
  );
  sh("tar", ["-xf", tar, "-C", work], work);
  const desktop = path.join(work, "apps", "desktop");
  sh("bun", ["install", "--frozen-lockfile"], desktop);
  sh("bunx", ["vite", "build", "--config", "vite.preview.config.ts"], desktop);
  const built = path.join(desktop, "dist-preview");
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const file = path.join(built, path.normalize(new URL(request.url).pathname));
      return file.startsWith(built) && existsSync(file)
        ? new Response(Bun.file(file))
        : new Response("not found", { status: 404 });
    },
  });
  const base = `http://127.0.0.1:${server.port}`;

  const out = path.join(site, "public", "desktop", "captures", version);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const photographer = await webkit.launch();
  const encoder = await chromium.launch();
  const encodePage = await encoder.newPage();
  const playwright = JSON.parse(
    readFileSync(path.join(site, "node_modules", "@playwright", "test", "package.json"), "utf8"),
  ).version as string;
  const captures: Record<string, unknown>[] = [];
  for (const shot of SHOTS)
    for (const theme of ["light", "dark"] as const) {
      const context = await photographer.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: SCALE,
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const refused: string[] = [];
      page.on("console", (m) => {
        if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text());
      });
      await page.goto(
        `${base}/preview.html?scenario=${shot.scenario}${shot.view ? `&view=${shot.view}` : ""}`,
      );
      await page.locator("h1").waitFor();
      await shot.act?.(page);
      const heading = (await page.locator("h1").innerText()).trim();
      if (!heading.includes(shot.heading))
        throw new Error(
          `${shot.id} (${theme}): expected the screen "${shot.heading}", found "${heading}"`,
        );
      if (refused.length)
        throw new Error(
          `${shot.id} (${theme}): the window broke its content security policy: ${refused[0]}`,
        );
      // Focus rings belong to a person's keyboard, not to a picture of the screen at rest.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const png = await page.screenshot({ type: "png" });
      await context.close();
      const webp = Buffer.from(
        await encodePage.evaluate(
          async ({ data, quality }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            (canvas.getContext("2d") as CanvasRenderingContext2D).drawImage(image, 0, 0);
            return canvas.toDataURL("image/webp", quality).split(",")[1] as string;
          },
          { data: png.toString("base64"), quality: QUALITY },
        ),
        "base64",
      );
      const file = `${shot.id}-${theme}.webp`;
      writeFileSync(path.join(out, file), webp);
      captures.push({
        id: shot.id,
        theme,
        file: `desktop/captures/${version}/${file}`,
        sha256: createHash("sha256").update(webp).digest("hex"),
        bytes: webp.byteLength,
        width: VIEWPORT.width * SCALE,
        height: VIEWPORT.height * SCALE,
        scenario: shot.scenario,
        alt: shot.alt,
        shows: shot.shows,
      });
      console.log(`${file} ${(webp.byteLength / 1000).toFixed(0)} kB`);
    }
  await photographer.close();
  await encoder.close();
  server.stop(true);
  const manifest = {
    schema: "comforge-desktop-captures/v1",
    release: { version: record.version, tag: record.tag, commit: record.commit },
    // What every image is. The pages show this beside each capture.
    source: "fixture",
    statement:
      "The released window's interface, rendered from the release commit's own sources over the application's synthetic test data. Not a photograph of the packaged application on a desktop; no real repository, account or run is shown.",
    renderer: `WebKit (Playwright ${playwright}), ${VIEWPORT.width}×${VIEWPORT.height} CSS pixels at ${SCALE}×, the packaged content security policy; encoded as WebP (quality ${QUALITY}) in Chromium`,
    captures,
  };
  writeFileSync(
    path.join(site, "data", "desktop-captures.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log(
    `${captures.length} captures, ${(captures.reduce((n, c) => n + (c.bytes as number), 0) / 1000).toFixed(0)} kB in all`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
