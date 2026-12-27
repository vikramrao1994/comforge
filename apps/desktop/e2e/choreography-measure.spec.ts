import { appendFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/**
 * Issue #227, on demand, never in CI: how many presses it takes until a screen states an answer in
 * words, and how a change of record is drawn, on two builds over the same synthetic data.
 *
 *   DESKTOP_CHOREOGRAPHY=<file.jsonl> CHOREOGRAPHY_BUILDS=before=<url>,after=<url> bunx playwright test choreography-measure --project=chromium
 *
 * A task is a question, the presses that lead to its answer, and the facts an answer needs, as
 * patterns over what the screen says (its text and its accessible names). The same presses and
 * patterns run on every build: a build that never states a fact is recorded as "not stated", not as
 * slow. The counts are of the interface in a browser; the times are not the packaged application's,
 * and no person is measured here.
 */
const OUT = process.env.DESKTOP_CHOREOGRAPHY ?? "";
test.skip(!OUT, "set DESKTOP_CHOREOGRAPHY=<file> and CHOREOGRAPHY_BUILDS=<name>=<url>,… to measure");
const BUILDS = (process.env.CHOREOGRAPHY_BUILDS ?? "")
  .split(",")
  .filter(Boolean)
  .map((b) => [b.slice(0, b.indexOf("=")), b.slice(b.indexOf("=") + 1)] as const);
const RUNS = 5;
const write = (row: object) => appendFileSync(OUT, `${JSON.stringify(row)}\n`);

/** Everything the screen says: what is drawn as text, and the names given to assistive technology. */
const said = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("#main") ?? document.body;
    const names = [...main.querySelectorAll("[aria-label]")]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => el.getAttribute("aria-label"));
    return `${(main as HTMLElement).innerText}\n${names.join("\n")}`;
  });
/** Only what is drawn as text, for a reader who sees the screen. */
const drawn = (page: Page) => page.evaluate(() => ((document.querySelector("#main") ?? document.body) as HTMLElement).innerText);

interface Task {
  id: string;
  question: string;
  start: string;
  /** Presses, in order: a button's name, or a tab's. */
  presses: (string | RegExp)[];
  facts: Record<string, RegExp>;
}
const TASKS: Task[] = [
  {
    id: "T1-actor-and-phase",
    question: "Who acts on the running job now, in which attempt, doing what?",
    start: "scenario=inbox",
    presses: [/^#41 WIDGET-41$/],
    facts: {
      who: /Claude Code|Agent not recorded|agent not recorded|runner not recorded/,
      given: /handed the specification|Specification #41/i,
      attempt: /attempt 1/i,
      what: /Implementing the specification|The agent is working/,
    },
  },
  {
    id: "T2-blocked-reason-and-next",
    question: "Why is the blocked job stopped, did an agent run, and what can be done?",
    start: "scenario=inbox",
    presses: [/^#18 WIDGET-18$/],
    facts: {
      reason: /check before launch failed|validation command is not permitted/i,
      launched: /no agent was started|before any agent was launched/i,
      next: /Retry|Resolve|Review permissions/,
    },
  },
  {
    id: "T3-ready-validated-merged",
    question: "Is the delivered job validated, and is it merged?",
    start: "scenario=inbox",
    presses: [/^#39 WIDGET-39$/, /^Checks/],
    facts: {
      delivered: /Pull request/i,
      merged: /not merged|awaiting review|Merging stays yours/i,
      validated: /verified at|no verified head|Not validated|Validated/i,
      whoValidates: /repository's validation|not AI/i,
    },
  },
  {
    id: "T4-who-waits-for-approval",
    question: "Who has to act on the job that waits, and was anything launched?",
    start: "scenario=inbox",
    presses: [/Review approval/],
    facts: { who: /\bYou\b|your approval|Allow this job to run/i, launched: /Nothing has been launched|not launched|no authorization/i },
  },
  {
    id: "T5-deterministic-or-agent-audit",
    question: "Was this audit run by fixed checks or by an agent?",
    start: "scenario=health&view=health",
    presses: [/Choose checks/],
    facts: { kind: /not AI|No agent, no model|fixed checks and Claude Code|Also starts Claude Code/i },
  },
  {
    id: "T6-rule-enforcement",
    question: "Is the chosen rule known to run, and is its file the base branch's?",
    start: "scenario=workspace&view=rules",
    presses: [],
    facts: {
      runs: /Not verified|Not seen|Known to run|Enforcement unknown|runs it/i,
      stands: /On origin\/main|Committed, not on the base|In this folder|not known to be the base branch/i,
      what: /not AI|Policy as read/i,
    },
  },
  {
    id: "T7-manual-transfer",
    question: "Can the held job be continued by hand, and what authority does the copied prompt carry?",
    start: "scenario=handoff-offered&view=blocked",
    presses: [/^Continue manually/],
    facts: {
      offered: /Continue manually/,
      authority: /gives it no authority|uses its own permissions/i,
      copy: /Copy continuation prompt|Preview prompt/,
      launches: /Studio starts no agent|starts no agent/i,
    },
  },
  {
    id: "T8-first-local-audit",
    question: "With the dispatcher off, what runs a first audit of a local folder, and did it run?",
    start: "scenario=workspace-new",
    presses: [/Run quick audit/],
    facts: { ran: /checks done|Audit completed|Completed|Incomplete|\d+ findings?/i, kind: /fixed checks|not AI/i },
  },
];

async function press(page: Page, name: string | RegExp): Promise<boolean> {
  const target = page.locator("#main").getByRole("button", { name }).or(page.locator("#main").getByRole("tab", { name })).first();
  try {
    await target.waitFor({ timeout: 4_000 });
  } catch {
    return false;
  }
  await target.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  return true;
}

for (const [build, url] of BUILDS)
  for (const task of TASKS)
    test(`${task.id} on ${build}`, async ({ page }) => {
      test.setTimeout(120_000);
      for (let run = 0; run < RUNS; run += 1) {
        // Each run starts as a first start: nothing of the run before is kept in the page's storage.
        await page.goto(`${url}/preview.html?view=gallery`);
        await page.evaluate(() => {
          sessionStorage.clear();
          localStorage.clear();
        });
        await page.goto(`${url}/preview.html?${task.start}`);
        await expect(page.locator("h1")).toBeVisible();
        await page.waitForTimeout(900);
        const began = await page.evaluate(() => performance.now());
        const stated: Record<string, number | null> = Object.fromEntries(Object.keys(task.facts).map((k) => [k, null]));
        const visible: Record<string, number | null> = { ...stated };
        const look = async (presses: number) => {
          const [all, text] = [await said(page), await drawn(page)];
          for (const [fact, pattern] of Object.entries(task.facts)) {
            if (stated[fact] === null && pattern.test(all)) stated[fact] = presses;
            if (visible[fact] === null && pattern.test(text)) visible[fact] = presses;
          }
        };
        await look(0);
        let made = 0;
        const missed: string[] = [];
        for (const p of task.presses) {
          if (Object.values(visible).every((v) => v !== null)) break;
          if (await press(page, p)) made += 1;
          else missed.push(String(p));
          await look(made);
        }
        const ms = Math.round((await page.evaluate(() => performance.now())) - began);
        const all = Object.values(stated);
        write({
          kind: "task",
          build,
          task: task.id,
          run,
          presses: all.every((v) => v !== null) ? Math.max(...(all as number[])) : null,
          pressesDrawn: Object.values(visible).every((v) => v !== null) ? Math.max(...(Object.values(visible) as number[])) : null,
          facts: Object.keys(task.facts).length,
          factsStated: all.filter((v) => v !== null).length,
          factsDrawn: Object.values(visible).filter((v) => v !== null).length,
          stated,
          visible,
          missed,
          ms,
        });
      }
    });

/** A change of record on the execution screen: when the new state can be read, and when all is at rest. */
for (const [build, url] of BUILDS)
  test(`a job goes on to validation, on ${build}`, async ({ page }) => {
    test.setTimeout(180_000);
    for (let run = 0; run < 12; run += 1) {
      await page.goto(`${url}/preview.html?scenario=inbox&view=running`);
      await expect(page.locator("h1")).toBeVisible();
      await page.waitForTimeout(1_300);
      const result = await page.evaluate(async () => {
        const f = (window as unknown as { __fake: { state: { jobs: { jobId: string; state: string; updatedAt: string }[] } } }).__fake;
        const frames: number[] = [];
        let last = performance.now();
        let counting = true;
        const tick = (now: number) => {
          frames.push(now - last);
          last = now;
          if (counting) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        const began = performance.now();
        f.state.jobs = f.state.jobs.map((j) => (j.state === "running" ? { ...j, state: "verifying", updatedAt: new Date().toISOString() } : j));
        const main = document.querySelector("#main") as HTMLElement;
        const until = (ok: () => boolean) =>
          new Promise<number>((done) => {
            const look = () => (ok() ? done(performance.now() - began) : performance.now() - began > 20_000 ? done(-1) : requestAnimationFrame(look));
            look();
          });
        const read = await until(() => /Verifying|Validating/.test(main.innerText));
        let longest = 0;
        let count = 0;
        const rest = await until(() => {
          const moving = document.getAnimations();
          count = Math.max(count, moving.length);
          for (const a of moving) longest = Math.max(longest, Number(a.effect?.getComputedTiming().duration ?? 0));
          return moving.length === 0;
        });
        counting = false;
        return {
          read: Math.round(read),
          rest: Math.round(rest),
          settle: Math.round(rest - read),
          animations: count,
          longestMs: longest,
          frames: frames.length,
          over33: frames.filter((d) => d > 33.4).length,
          maxFrame: Math.round(Math.max(0, ...frames)),
        };
      });
      write({ kind: "change", build, run, ...result });
    }
  });
