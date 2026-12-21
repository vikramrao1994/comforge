/**
 * Issue #208 §2: the overview at a glance. Per repository: what is configured (an agent named in
 * the configuration) kept apart from what is recorded now (who is working), and how many jobs
 * need the person, work, wait, stopped, finished or are unknown, each a filter of Executions.
 * "Needs you" grouped by kind, a few rows each. Nothing is counted twice; nothing is guessed.
 */
import { describe, expect, test } from "vitest";
import { inboxGroups, repositoryCards } from "../overview.ts";
import { filterJobs, inbox } from "../presentation.ts";
import { job } from "./fake.ts";

const id = (n: number) => `job-${String(n).padStart(32, "0")}`;
const config = {
  repositories: {
    widgets: { repository: "example/widgets", agent: "codex" },
    docs: { repository: "example/docs" },
  },
  agents: { default: "claude-code" },
};

describe("repository cards", () => {
  const jobs = [
    job({ jobId: id(1), repository: "example/widgets", state: "running", agent: "codex", authorized: true, attempts: 1, reason: null }),
    job({ jobId: id(2), repository: "example/widgets", state: "awaiting_authorization" }),
    job({ jobId: id(3), repository: "example/widgets", state: "blocked", reason: "preflight-failed", authorized: true }),
    job({ jobId: id(4), repository: "example/widgets", state: "ready", authorized: true, reason: null }),
    job({ jobId: id(5), repository: "example/widgets", state: "completed", authorized: true, pullRequest: 9, cleanup: { state: "cleaned" }, reason: null }),
    job({ jobId: id(6), repository: "example/other", state: "running", agent: "opencode", authorized: true, attempts: 1, reason: null }),
  ];
  const cards = repositoryCards(jobs, config as never, { stale: false });

  test("one card per configured repository, then any other repository the queue names", () => {
    expect(cards.map((c) => [c.key, c.repository, c.configured])).toEqual([
      ["widgets", "example/widgets", true],
      ["docs", "example/docs", true],
      [null, "example/other", false],
    ]);
  });
  test("counts by phase, each job once; the blocked job counts as needing the person, not as stopped twice", () => {
    expect(cards[0]?.counts).toEqual({ "needs-you": 2, active: 1, waiting: 1, stopped: 0, done: 1, unknown: 0 });
    expect(cards[1]?.counts).toEqual({ "needs-you": 0, active: 0, waiting: 0, stopped: 0, done: 0, unknown: 0 });
  });
  test("the configured agent and the agents recorded at work are kept apart", () => {
    expect(cards[0]?.configuredAgent).toBe("codex");
    expect(cards[1]?.configuredAgent).toBe("claude-code");
    expect(cards[0]?.working).toEqual(["codex"]);
    expect(cards[2]?.working).toEqual(["opencode"]);
    expect(cards[1]?.working).toEqual([]);
  });
  test("an out-of-date read shows no one as working, and says so", () => {
    const stale = repositoryCards(jobs, config as never, { stale: true });
    expect(stale[0]?.working).toEqual([]);
    expect(stale[0]?.stale).toBe(true);
  });
});

describe("what a repository is about now", () => {
  const at = (n: number) => `2026-12-18T10:0${n}:00.000Z`;
  const jobs = [
    job({ jobId: id(1), repository: "example/widgets", state: "running", agent: "codex", authorized: true, reason: null, updatedAt: at(1) }),
    job({ jobId: id(2), repository: "example/widgets", state: "verifying", agent: "codex", authorized: true, reason: null, updatedAt: at(3) }),
    job({ jobId: id(3), repository: "example/widgets", state: "awaiting_authorization", updatedAt: at(4) }),
    job({ jobId: id(4), repository: "example/docs", state: "blocked", reason: "preflight-failed", updatedAt: at(4) }),
    job({ jobId: id(5), repository: "example/docs", state: "awaiting_authorization", updatedAt: at(1) }),
  ];
  test("the newest running job, else the most urgent one that needs the person, else nothing", () => {
    const [widgets, docs] = repositoryCards(jobs, config as never, { stale: false });
    expect([widgets?.current?.job.jobId, widgets?.current?.kind]).toEqual([id(2), "working"]);
    expect([docs?.current?.job.jobId, docs?.current?.kind]).toEqual([id(5), "needs-you"]);
    expect(repositoryCards([], config as never, { stale: false })[0]?.current).toBeNull();
  });
  test("an out-of-date read names no running job as current", () => {
    expect(repositoryCards(jobs, config as never, { stale: true })[0]?.current?.kind).toBe("needs-you");
  });
});

describe("needs you, by kind", () => {
  test("groups in urgency order, each with its total and its first rows", () => {
    const jobs = [
      ...Array.from({ length: 7 }, (_, i) => job({ jobId: id(10 + i), issue: 10 + i, state: "awaiting_authorization" })),
      job({ jobId: id(30), state: "blocked", reason: "preflight-failed", authorized: true }),
    ];
    const groups = inboxGroups(inbox(jobs), 5);
    expect(groups.map((g) => [g.category, g.total, g.items.length, g.hidden])).toEqual([
      ["approval", 7, 5, 2],
      ["blocked", 1, 1, 0],
    ]);
  });
});

describe("a card's count opens Executions filtered by repository and phase", () => {
  test("the filter keeps only that repository's jobs in that phase", () => {
    const jobs = [
      job({ jobId: id(1), repository: "example/widgets", state: "running", authorized: true, reason: null }),
      job({ jobId: id(2), repository: "example/docs", state: "running", authorized: true, reason: null }),
      job({ jobId: id(3), repository: "example/widgets", state: "ready", authorized: true, reason: null }),
    ];
    expect(filterJobs(jobs, { scope: "all", query: "", repository: "example/widgets", phase: "active" }).map((j) => j.jobId)).toEqual([id(1)]);
  });
});
