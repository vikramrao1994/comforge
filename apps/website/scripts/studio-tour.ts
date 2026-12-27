/**
 * The Comforge Studio tour (#203): a recording of the released window, made by
 * `bun scripts/capture-desktop.ts <version> --video` from the release commit's own preview bundle
 * (`base`), in WebKit, over the application's synthetic test data. Every state the window shows
 * comes from the preview's fake engine, changed the way the engine's records would change
 * (apps/desktop/e2e/record.spec.ts does the same); nothing here touches a repository, an account or
 * an agent, and nothing is drawn or generated.
 *
 * Four takes, each one continuous: a job approved and followed to its pull request; an agent's
 * question answered; a job's files opened (#208); a blocked job and the workflow lane. ffmpeg trims each take's page load and
 * joins them into one H.264 MP4 without sound. The chapters start where the takes and the
 * actions recorded them; the captions are written from the same cues as the transcript.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";

export const TOUR_VIEWPORT = { width: 1180, height: 780 };

interface Cue {
  at: number;
  text: string;
}
interface Chapter {
  id: string;
  title: string;
  at: number;
}
interface Take {
  chapters: Chapter[];
  cues: Cue[];
  /** Seconds of page load to cut from the start of the take. */
  trim: number;
  file: string;
  duration: number;
}

const JOB = `(id, over) => { const f = window.__fake; f.state.jobs = f.state.jobs.map((j) => j.jobId === id ? { ...j, ...over, updatedAt: new Date().toISOString() } : j); }`;
/** The window refreshes its records every four seconds; a recorded change shows within that. */
const REFRESH_MS = 4600;

async function take(
  browser: Browser,
  dir: string,
  name: string,
  act: (page: Page, mark: () => number) => Promise<{ chapters: Chapter[]; cues: Cue[] }>,
): Promise<Take> {
  const videoDir = path.join(dir, name);
  mkdirSync(videoDir, { recursive: true });
  const context = await browser.newContext({
    viewport: TOUR_VIEWPORT,
    colorScheme: "light",
    reducedMotion: "no-preference",
    recordVideo: { dir: videoDir, size: TOUR_VIEWPORT },
  });
  const started = Date.now();
  const page = await context.newPage();
  const mark = () => (Date.now() - started) / 1000;
  const { chapters, cues } = await act(page, mark);
  const duration = mark();
  await context.close();
  const file = path.join(
    videoDir,
    readdirSync(videoDir).find((f) => f.endsWith(".webm")) as string,
  );
  return { chapters, cues, trim: chapters[0]?.at ?? 0, file, duration };
}

const open = async (page: Page, base: string, scenario: string, view?: string) => {
  await page.goto(`${base}/preview.html?scenario=${scenario}${view ? `&view=${view}` : ""}`);
  await page.locator("h1").first().waitFor();
  await page.waitForTimeout(500);
};
const press = async (page: Page, name: string | RegExp, role: "button" | "tab" = "button") => {
  await page.getByRole(role, { name }).first().focus();
  await page.waitForTimeout(350);
  await page.keyboard.press("Enter");
};

export async function recordTour(browser: Browser, base: string, work: string) {
  const dir = path.join(work, "tour");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  const a = await take(browser, dir, "a", async (page, mark) => {
    await open(page, base, "inbox");
    const overview = mark();
    await page.waitForTimeout(3800);
    const id = await page.evaluate(
      () =>
        (
          window as unknown as { __fake: { state: { jobs: { jobId: string; state: string }[] } } }
        ).__fake.state.jobs.find((j) => j.state === "awaiting_authorization")?.jobId,
    );
    const approveAt = mark();
    await press(page, /Review approval/);
    await page.waitForTimeout(3600);
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(2600);
    await press(page, /Approve 1 launch/);
    await page.waitForTimeout(1800);
    const step = async (over: string) => {
      await page.evaluate(`(${JOB})(${JSON.stringify(id)}, ${over})`);
      await page.waitForTimeout(REFRESH_MS);
    };
    // Approving opens the job: its execution, as the dispatcher records it.
    const agentAt = mark();
    await step(`{ state: "ready", reason: null, authorized: true }`);
    // From 0.1.13 an agent is shown at work only once the record says that its process ran.
    await step(
      `{ state: "running", attempts: 1, agent: "claude-code", checkpoint: "process-recorded" }`,
    );
    const verifyAt = mark();
    await step(`{ state: "verifying" }`);
    await step(`{ state: "delivering" }`);
    const prAt = mark();
    await step(`{ state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } }`);
    await page.waitForTimeout(1200);
    return {
      chapters: [
        { id: "overview", title: "What needs you comes first", at: overview },
        { id: "approve", title: "Approve the exact specification", at: approveAt },
        { id: "agent", title: "Follow the agent", at: agentAt },
        { id: "deliver", title: "Verified, then a pull request", at: verifyAt },
      ],
      cues: [
        { at: overview, text: "Overview: a job that needs approval and a blocked job come first." },
        {
          at: approveAt,
          text: "The review shows what an approval allows: specification digest, agent, commands, launches, expiry.",
        },
        { at: approveAt + 6.2, text: "Approve one launch. Nothing starts without it." },
        {
          at: agentAt,
          text: "The job, as its execution: each stage as the dispatcher records it.",
        },
        {
          at: agentAt + REFRESH_MS / 1000,
          text: "The agent works in its own checkout. It is shown at work only once its process is recorded.",
        },
        { at: verifyAt, text: "Verification on the exact commit, then delivery." },
        { at: prAt, text: "A draft pull request. Merging it is yours." },
      ],
    };
  });

  const b = await take(browser, dir, "b", async (page, mark) => {
    await open(page, base, "question");
    const at = mark();
    await page.waitForTimeout(1800);
    await press(page, /^Answer/);
    await page.waitForTimeout(2600);
    const answer = page.getByLabel("Your answer");
    await answer.focus();
    await answer.pressSequentially("Version 2, the current one.", { delay: 45 });
    await page.waitForTimeout(900);
    await press(page, /Send answer/);
    await page.waitForTimeout(2600);
    return {
      chapters: [{ id: "question", title: "Answer the agent", at }],
      cues: [
        { at, text: "An agent's question stops the job and waits for you." },
        {
          at: at + 4.6,
          text: "Its text is the agent's own, marked untrusted. Your answer is bound to that one request.",
        },
      ],
    };
  });

  const files = await take(browser, dir, "files", async (page, mark) => {
    await open(page, base, "artifacts", "files");
    await page.getByRole("tab", { name: /^Files/ }).evaluate((el) => el.scrollIntoView());
    await page.waitForTimeout(400);
    const at = mark();
    await page.waitForTimeout(2600);
    const ready = page.locator('dialog.artifact-viewer .viewer-stage[aria-busy="false"]');
    await press(page, "Open execution-focus-concept.html");
    await ready.waitFor();
    const mockup = mark();
    await page.waitForTimeout(3600);
    const other = page.locator("dialog.artifact-viewer .viewer-file", {
      hasText: "release-notes.pdf",
    });
    await other.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    await ready.waitFor();
    const pdf = mark();
    await page.waitForTimeout(3200);
    return {
      chapters: [{ id: "files", title: "Open what the job works from", at }],
      cues: [
        { at, text: "Files: what the issue and the pull request carry, by kind." },
        {
          at: mockup,
          text: "Checked against its manifest, then shown. An HTML mockup is a picture: nothing in it runs.",
        },
        { at: pdf, text: "A PDF is drawn page by page, read only." },
      ],
    };
  });

  const c = await take(browser, dir, "c", async (page, mark) => {
    await open(page, base, "inbox", "blocked");
    const at = mark();
    await page.waitForTimeout(4200);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(2200);
    await open(page, base, "inbox", "workflows");
    const lane = mark();
    await page.waitForTimeout(2400);
    await press(page, /^Review/, "tab");
    await page.waitForTimeout(2600);
    await press(page, /^Agent/, "tab");
    await page.waitForTimeout(2800);
    return {
      chapters: [
        { id: "blocked", title: "A blocked job says why", at },
        { id: "workflows", title: "The workflow, stage by stage", at: lane },
      ],
      cues: [
        {
          at,
          text: "A check before launch failed: no agent was started, and the job says what to fix.",
        },
        {
          at: lane,
          text: "Workflows: every stage, who decides it, and the jobs and agents at each.",
        },
      ],
    };
  });

  // Join: each take from its first chapter, re-encoded alike, then concatenated without re-encoding.
  const takes = [a, b, files, c];
  const segments: string[] = [];
  let offset = 0;
  const chapters: { id: string; title: string; start: number }[] = [];
  const cues: { start: number; end: number; text: string }[] = [];
  // WebKit's recorder may draw the page smaller than the frame, on a grey margin (macOS): the
  // page's own box is measured once and every take is cropped to it, at its native size.
  const box = contentBox(a.file, a.trim + 1);
  for (const [i, t] of takes.entries()) {
    const out = path.join(dir, `segment-${i}.mp4`);
    ffmpeg([
      "-ss",
      t.trim.toFixed(3),
      "-i",
      t.file,
      // The recorder runs on after the last action: cut there, or every later chapter starts early.
      "-t",
      (t.duration - t.trim).toFixed(3),
      "-vf",
      `crop=${box.width}:${box.height}:0:0,fps=30,format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      // 30, not 24 (0.1.5): the tour with its files chapter stays under the repository's 1 MiB file limit.
      "30",
      "-tune",
      "stillimage",
      "-an",
      "-y",
      out,
    ]);
    segments.push(out);
    const length = t.duration - t.trim;
    for (const ch of t.chapters)
      chapters.push({ id: ch.id, title: ch.title, start: round(offset + ch.at - t.trim) });
    t.cues.forEach((cue, j) => {
      const next = t.cues[j + 1]?.at ?? t.duration;
      cues.push({
        start: round(offset + cue.at - t.trim),
        end: round(offset + next - t.trim - 0.05),
        text: cue.text,
      });
    });
    offset += length;
  }
  const list = path.join(dir, "segments.txt");
  writeFileSync(list, segments.map((s) => `file '${s}'`).join("\n"));
  const video = path.join(dir, "studio-tour.mp4");
  ffmpeg([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-y",
    video,
  ]);
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", video],
    { encoding: "utf8" },
  );
  const duration = round(Number(probe.stdout.trim()));
  return {
    video,
    duration,
    width: box.width,
    height: box.height,
    chapters,
    cues: cues.map((c) => ({ ...c, end: Math.min(c.end, duration) })),
  };
}

/**
 * The page's box in a recorded frame: everything up to the last column and row that differ from
 * the margin's colour (the bottom-right pixel), rounded down to even sizes for H.264.
 */
function contentBox(file: string, at: number) {
  const { width: W, height: H } = TOUR_VIEWPORT;
  const r = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      at.toFixed(2),
      "-i",
      file,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${W}x${H}`,
      "-",
    ],
    { maxBuffer: W * H * 4 },
  );
  const px = r.stdout as Buffer;
  if (r.status !== 0 || px.length !== W * H * 3)
    throw new Error("could not read a frame of the tour");
  const at3 = (x: number, y: number) => (y * W + x) * 3;
  const m = at3(W - 1, H - 1);
  const margin = [px[m], px[m + 1], px[m + 2]];
  const differs = (x: number, y: number) => {
    const i = at3(x, y);
    return (
      Math.abs((px[i] as number) - (margin[0] as number)) +
        Math.abs((px[i + 1] as number) - (margin[1] as number)) +
        Math.abs((px[i + 2] as number) - (margin[2] as number)) >
      24
    );
  };
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < H; y += 4)
    for (let x = W - 1; x > right; x--)
      if (differs(x, y)) {
        right = x;
        break;
      }
  for (let x = 0; x < W; x += 4)
    for (let y = H - 1; y > bottom; y--)
      if (differs(x, y)) {
        bottom = y;
        break;
      }
  const even = (n: number) => n - (n % 2);
  return { width: even(right + 1), height: even(bottom + 1) };
}

const round = (n: number) => Math.round(n * 10) / 10;
function ffmpeg(args: string[]) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args], {
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(" ")} failed:\n${r.stderr}`);
}
