/**
 * Cost: none — writes a small Git repository
 *
 * The smoke stage's source repository: generic, synthetic and public, so a smoke run sends no
 * private content to a model. Two commits give it a history (a retry policy changed, with the
 * decision and its rejected alternative written down) so a session can show whether it reaches
 * for history, for code navigation, or for both. Fixed identities and dates make the commit ids
 * the same on every machine. The fixture changed after the first smoke run, which used the
 * version at 02eb901 (commit d0a2d18b); that run's evidence stays bound to it.
 *
 *   bun smokeFixture.ts DIR     # DIR must not exist; prints { commit, tree }
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { git } from "./world.ts";

const FIRST: Record<string, string> = {
  "README.md": `# relay-queue

A small job queue: producers enqueue jobs, one worker delivers them to a webhook and retries
failed deliveries. Run the tests with \`bun test\`.
`,
  "CLAUDE.md": "Repository guidance for agents. Run the tests before you finish.\n",
  "src/retry.ts": `/** Delay before the next delivery attempt, in milliseconds. */
export function nextDelayMs(attempt: number): number {
  return 500 * 2 ** attempt;
}
`,
  "src/worker.ts": `import { nextDelayMs } from "./retry.ts";

export interface Job {
  id: string;
  attempts: number;
}

/** Schedules a failed job again. */
export function reschedule(job: Job, now: number): { job: Job; at: number } {
  const attempts = job.attempts + 1;
  return { job: { ...job, attempts }, at: now + nextDelayMs(attempts) };
}
`,
};

const SECOND: Record<string, string> = {
  "src/retry.ts": `/** The most attempts a job gets; see docs/decisions/retry-policy.md. */
export const MAX_ATTEMPTS = 6;

/** Delay before the next delivery attempt, in milliseconds: fixed, not exponential. */
export function nextDelayMs(_attempt: number): number {
  return 30_000;
}
`,
  "src/worker.ts": `import { MAX_ATTEMPTS, nextDelayMs } from "./retry.ts";

export interface Job {
  id: string;
  attempts: number;
}

/** Schedules a failed job again, or gives it up after MAX_ATTEMPTS. */
export function reschedule(job: Job, now: number): { job: Job; at: number } | { deadLetter: Job } {
  const attempts = job.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) return { deadLetter: { ...job, attempts } };
  return { job: { ...job, attempts }, at: now + nextDelayMs(attempts) };
}
`,
  "docs/decisions/retry-policy.md": `# Retry policy

Status: accepted.

## Decision

Failed deliveries are retried at a fixed 30-second interval, at most six attempts in all
(\`MAX_ATTEMPTS\` in \`src/retry.ts\`). A job that fails its sixth attempt goes to the dead-letter
list in \`src/worker.ts\` instead of being scheduled again.

## Rejected alternative

Exponential backoff (500 ms doubled per attempt) was the first design. It had no ceiling, so a
permanently broken receiver kept a job retrying with ever longer gaps and never reported it.
Six attempts 30 seconds apart bound the retry window at 150 seconds after the first failure and
end in the dead-letter list, where an operator can see the job.
`,
  "docs/reports/retry-ceiling-report.md": `# Report: retry ceiling

The worker now gives up after six attempts and keeps the job on a dead-letter list. The five
retries after the first attempt span 150 seconds. On the staging receiver the 95th-percentile
recovery time was 110 seconds, inside that window. Follow-up: an operator command to replay the
dead-letter list (not started).
`,
};

function write(dir: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
}

export function buildSmokeFixture(dir: string): { commit: string; tree: string } {
  if (existsSync(dir)) throw new Error(`${dir} exists; the fixture is built into a new directory`);
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  write(dir, FIRST);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "feat: deliver jobs with exponential retry"]);
  write(dir, SECOND);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "feat(retry): fixed retry interval with a six-attempt ceiling"]);
  return { commit: git(dir, ["rev-parse", "HEAD"]), tree: git(dir, ["rev-parse", "HEAD^{tree}"]) };
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("bun smokeFixture.ts DIR");
    process.exit(2);
  }
  console.log(JSON.stringify(buildSmokeFixture(path.resolve(dir))));
}
