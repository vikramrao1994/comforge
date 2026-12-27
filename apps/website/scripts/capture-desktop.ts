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
import { toVtt } from "../lib/media";
import { recordTour, TOUR_VIEWPORT } from "./studio-tour";

const site = path.resolve(import.meta.dir, "..");
const repo = path.resolve(site, "../..");
const version = process.argv[2];
/** `--video`: also record the Studio tour (scripts/studio-tour.ts) and write data/media.json. */
const VIDEO = process.argv.includes("--video");
if (!version || !/^\d+\.\d+\.\d+$/.test(version))
  throw new Error("usage: bun scripts/capture-desktop.ts <version> [--video]");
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
/** WebP quality: legible text at a size the budget holds for every screen (0.82 until 0.1.5, 0.76 until 0.1.7, 0.68 until 0.1.12, 0.64 until 0.1.13). */
const QUALITY = 0.61;
/** Longer than the window's longest view transition, so a picture is of the screen at rest. */
const SETTLE_MS = 900;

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
// The screens of Comforge Studio (#201: Overview, Workflows, Executions, Repositories, Settings;
// #208: a job's files in the viewer; #223: a repository first, its health and its architecture). A capture id keeps its name while the screen it shows exists, so pages need not change.
const SHOTS: Shot[] = [
  {
    id: "inbox",
    scenario: "inbox",
    heading: "Overview",
    alt: "The overview: the first job that needs a person, with one button to review its approval, then one row for the repository, the other waiting jobs (a blocked one, a pull request to review) and the running job.",
    shows:
      "The overview recommends one next step, here an approval, then says who is working where and what else waits: a blocked job and a pull request to review.",
  },
  {
    id: "workflows",
    scenario: "inbox",
    view: "workflows",
    heading: "Workflows",
    alt: "The workflow of one repository as a lane of stages, from specification to cleanup, with the jobs and the agent at the agent stage.",
    shows:
      "The lifecycle as a lane of stages, with who decides each, the jobs at each stage and the agents running them, as the dispatcher recorded them.",
  },
  {
    id: "execution",
    scenario: "inbox",
    view: "running",
    heading: "WIDGET-41",
    alt: "A running job: the specification handed from the dispatcher to the agent, and the execution as stages from specification to cleanup, the agent stage in progress, above its activity log.",
    shows:
      "A job shows who holds it: here the dispatcher handed the specification to the agent. Below it are the stages as recorded, and the dispatcher's own log of who did what.",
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
    alt: "A job waiting for an answer: the question on its way from the agent to you, its text marked as untrusted, with a field for the person's answer.",
    shows:
      "An agent's question stops the job and waits. Its text is marked as the agent's own; the answer is bound to that one request.",
  },
  {
    id: "file-viewer",
    scenario: "artifacts",
    view: "files",
    act: async (page) => {
      await activate(page, "Open execution-focus-concept.html");
      await page.locator('dialog.artifact-viewer .viewer-stage[aria-busy="false"]').waitFor();
      await page.getByRole("img", { name: /drawn as a picture/ }).waitFor();
    },
    heading: "WIDGET-42",
    alt: "The file viewer over a job: an HTML mockup drawn as a picture that fills the window, with one toolbar above it and the job's other files beside it.",
    shows:
      "A job's files open in the window, each checked against its manifest first. An HTML mockup is drawn as a picture: nothing in it runs or loads.",
  },
  {
    id: "blocked",
    scenario: "inbox",
    view: "blocked",
    heading: "WIDGET-18",
    alt: "A blocked job: the specification stopped at a launch check before it reached the agent, with the finding and what to do.",
    shows:
      "A blocked job shows where it stopped and why: here a check on this computer failed before launch, so no agent was started.",
  },
  {
    id: "repositories",
    scenario: "inbox",
    view: "repositories",
    heading: "Repositories",
    alt: "The repositories screen: the connected repository as a compact row with its state and one next step, and the control to add another.",
    shows:
      "Each repository is a route the dispatcher may take work from. Adding one never queues its existing backlog.",
  },
  {
    id: "policy-review",
    scenario: "inbox",
    view: "governance",
    act: async (page) => {
      await page.locator("summary", { has: page.locator("#policy-editor") }).focus();
      await page.keyboard.press("Enter");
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
    id: "repository",
    scenario: "workspace",
    view: "repository",
    heading: "example/widgets",
    alt: "A repository's overview: one next step (five findings to look at), then six cards (health, governance, architecture, knowledge, validation and capabilities), each with what is known now.",
    shows:
      "A repository opens on one next step and six things to do, each with what is known now. Everything above the agent executions works without the dispatcher.",
  },
  {
    id: "health",
    scenario: "workspace",
    view: "health",
    heading: "Repository Health",
    alt: "Repository Health: one audited commit, seven areas with what was checked and what was not, and a list of findings beside the evidence of the selected one.",
    shows:
      "An audit reads one exact commit. Each finding has its evidence beside the list, what was not checked is said, and there is no score.",
  },
  {
    id: "architecture",
    scenario: "workspace",
    view: "architecture",
    heading: "example/widgets",
    alt: "A repository's architecture: its domains drawn with the imports between them, and below them the import a rule reported, with its file and line.",
    shows:
      "Architecture draws the imports the analyzers counted between the repository's domains, and names the ones its rules reported.",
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
      // A view changes with a short transition (0.1.5 and later): the picture is of the screen at
      // rest, after the fonts and the transition have settled.
      await page.evaluate(() => document.fonts.ready);
      // The dispatcher's state is read once more after the first paint: a picture is of the state
      // read, not of the check in progress (a scenario with no dispatcher never shows it).
      await page
        .getByText("Checking…", { exact: true })
        .first()
        .waitFor({ state: "hidden", timeout: 10_000 });
      await page.waitForTimeout(SETTLE_MS);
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
  if (VIDEO) {
    const tour = await recordTour(photographer, base, work);
    const media = path.join(site, "public", "desktop", "media", version);
    rmSync(media, { recursive: true, force: true });
    mkdirSync(media, { recursive: true });
    const put = (name: string, bytes: Buffer) => {
      writeFileSync(path.join(media, name), bytes);
      return {
        file: `desktop/media/${version}/${name}`,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.byteLength,
      };
    };
    const video = put("studio-tour.mp4", readFileSync(tour.video));
    // The poster: the execution screen of the same release, as the tour shows it.
    const context = await photographer.newContext({
      viewport: TOUR_VIEWPORT,
      deviceScaleFactor: SCALE,
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto(`${base}/preview.html?scenario=inbox&view=running`);
    await page.locator("h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(SETTLE_MS);
    const still = await page.screenshot({ type: "png" });
    await context.close();
    const posterBytes = Buffer.from(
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
        { data: still.toString("base64"), quality: 0.7 },
      ),
      "base64",
    );
    const poster = put("studio-tour-poster.webp", posterBytes);
    const captions = put("studio-tour.vtt", Buffer.from(toVtt(tour.cues)));
    const manifest = {
      schema: "comforge-media/v1",
      media: [
        {
          id: "studio-tour",
          title: `Comforge Studio ${version}: a tour`,
          summary:
            "A job approved and followed to its pull request, a question answered, a job's files opened, a blocked job, the workflow lane.",
          kind: "fixture-recording",
          statement:
            "The released window's interface, recorded from the release commit's own sources over the application's synthetic test data: not the packaged application on a desktop, and no real repository, account or run.",
          release: { version: record.version, tag: record.tag, commit: record.commit },
          recording: {
            script: "apps/website/scripts/capture-desktop.ts",
            renderer: `WebKit (Playwright ${playwright}), ${TOUR_VIEWPORT.width}×${TOUR_VIEWPORT.height} CSS pixels, recorded at ${tour.width}×${tour.height}; H.264 (libx264, CRF 30), 30 frames a second`,
            scenarios: ["inbox", "question", "artifacts", "inbox (blocked)", "inbox (workflows)"],
            timing:
              "Real time, without editing inside a take; the pauses between actions are the script's, and the four takes are joined at their chapters.",
            theme: "light",
            audio: "none",
          },
          video: {
            ...video,
            mime: "video/mp4",
            width: tour.width,
            height: tour.height,
            duration: tour.duration,
          },
          poster: {
            ...poster,
            width: TOUR_VIEWPORT.width * SCALE,
            height: TOUR_VIEWPORT.height * SCALE,
          },
          captions: { ...captions, lang: "en" },
          chapters: tour.chapters,
          transcript: tour.cues,
          limitations: [
            "The job's progress comes from the preview's synthetic engine, changed the way the engine's records change; no agent ran.",
            "The version numbers in the window's footer are the synthetic data's, not this release's.",
            "Light theme only; the window's dark theme is in the captures.",
          ],
        },
      ],
    };
    writeFileSync(path.join(site, "data", "media.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(
      `studio-tour.mp4 ${(video.bytes / 1000).toFixed(0)} kB, ${tour.duration}s; poster ${(poster.bytes / 1000).toFixed(0)} kB`,
    );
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
