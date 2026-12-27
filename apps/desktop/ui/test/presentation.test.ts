/**
 * The presentation projection as truth tables: each row is an input the dispatcher can record (or
 * a local state of the window) and what the screen must say. The smoke rows reproduce, over
 * synthetic records, the three situations the owner's real smoke jobs met (#192, revision 1): a
 * launch budget used up after answers, a verified head blocked by a delivery refusal, and a
 * delivery that stopped part-way with or without a pull request on record.
 */

import { describe, expect, test } from "vitest";
import { execution } from "../execution.ts";
import {
  ageText,
  deliveryEvidence,
  emptyInbox,
  filterJobs,
  freshness,
  inbox,
  isFinished,
  jobStatus,
  launchBudget,
  questionState,
  readiness,
  reviewState,
  runtimeActions,
  scopeCounts,
  strip,
} from "../presentation.ts";
import type { Intervention, JobSummary, StatusResult } from "../types.ts";
import { job } from "./fake.ts";

const asking = (over: Partial<Intervention> = {}): Partial<JobSummary> => ({
  state: "running",
  authorized: true,
  attempts: 1,
  intervention: { requestId: "req-1", kind: "question", state: "pending", ...over },
});

describe("a job's canonical status", () => {
  // state (and extras) → phase, the one primary action, words that must appear in the headline.
  const rows: [string, Partial<JobSummary>, string, string | null, RegExp][] = [
    ["discovered", { state: "discovered" }, "needs-you", "review-approval", /not authorized/],
    ["awaiting approval", {}, "needs-you", "review-approval", /approval/],
    ["authorization expired", { reason: "authorization-expired" }, "needs-you", "review-approval", /expired/],
    ["ready", { state: "ready", authorized: true }, "waiting", null, /Waiting for the dispatcher/],
    ["claimed", { state: "claimed" }, "active", null, /Preparing/],
    ["preparing", { state: "preparing" }, "active", null, /Preparing/],
    ["running", { state: "running", attempts: 1 }, "active", null, /working/],
    ["question", asking(), "needs-you", "answer", /question/],
    ["permission", asking({ kind: "permission" }), "needs-you", "answer", /permission/],
    ["verifying", { state: "verifying" }, "active", null, /validation/],
    ["delivering", { state: "delivering" }, "active", null, /Delivering/],
    [
      "completed, PR awaiting merge",
      { state: "completed", pullRequest: 57, cleanup: { state: "awaiting-merge" } },
      "needs-you",
      "open-pull-request",
      /#57 is open/,
    ],
    ["completed, cleaned", { state: "completed", pullRequest: 57, cleanup: { state: "cleaned" } }, "done", null, /cleaned up/],
    ["completed, no PR", { state: "completed" }, "done", null, /^Completed/],
    ["blocked", { state: "blocked", reason: "preflight-failed" }, "stopped", "retry", /Stopped/],
    ["failed", { state: "failed", reason: "agent-exit" }, "stopped", "retry", /Failed/],
    ["uncertain", { state: "uncertain", reason: "process-unknown" }, "stopped", "reconcile", /unknown/],
    ["running, with no process recorded", { state: "running", attempts: 1, checkpoint: "launch-recorded" }, "active", null, /No agent process is recorded/],
    ["cancel requested", { state: "running", cancelRequested: true }, "waiting", null, /Cancellation requested/],
    ["cancelled", { state: "cancelled" }, "done", null, /Cancelled/],
    ["superseded", { state: "superseded" }, "done", null, /newer revision/],
    ["a state this build does not know", { state: "quarantined" }, "unknown", null, /quarantined/],
  ];
  for (const [name, over, phase, action, headline] of rows)
    test(name, () => {
      const s = jobStatus(job(over));
      expect(s.phase).toBe(phase);
      expect(s.action?.kind ?? null).toBe(action);
      expect(s.headline).toMatch(headline);
      expect(s.label.text.length).toBeGreaterThan(3);
    });

  test("a reason keeps its exact code apart from its words; an unknown code is shown as it is", () => {
    const known = jobStatus(job({ state: "blocked", reason: "verify-unavailable" }));
    expect(known.code).toBe("verify-unavailable");
    expect(known.reason?.summary).toMatch(/Validation could not run/);
    expect(known.next).toMatch(/without a new launch/);
    const unknown = jobStatus(job({ state: "blocked", reason: "some-future-code" }));
    expect(unknown.reason?.summary).toBe("some-future-code");
    expect(unknown.code).toBe("some-future-code");
  });

  test("there is at most one primary action, and never one for a finished or moving job", () => {
    for (const state of ["ready", "claimed", "running", "verifying", "delivering", "cancelled", "superseded"])
      expect(jobStatus(job({ state })).action).toBeNull();
  });
});

describe("the inbox", () => {
  test("decision, then question, then stopped, then a pull request to review; nothing else", () => {
    const items = inbox([
      job({ jobId: "approve", updatedAt: "2026-12-18T10:02:00Z" }),
      job({ jobId: "stopped", state: "blocked", updatedAt: "2026-12-18T10:03:00Z" }),
      job({ jobId: "asks", ...asking() }),
      job({ jobId: "review", state: "completed", pullRequest: 9, cleanup: { state: "awaiting-merge" } }),
      job({ jobId: "running", state: "running" }),
      job({ jobId: "done", state: "completed", cleanup: { state: "cleaned" }, pullRequest: 3 }),
      job({ jobId: "cancelled", state: "cancelled" }),
    ]);
    expect(items.map((i) => [i.job.jobId, i.category])).toEqual([
      ["approve", "approval"],
      ["asks", "question"],
      ["stopped", "blocked"],
      ["review", "review"],
    ]);
  });

  test("one row per job: a pending question supersedes the job's other reason", () => {
    const items = inbox([job({ jobId: "x", state: "blocked", intervention: { requestId: "r", kind: "question", state: "pending" } })]);
    expect(items).toHaveLength(1);
    expect(items[0]?.category).toBe("question");
  });

  test("inside a category: the soonest expiry first, then the newest change, then the id, so the order is stable", () => {
    const q = (id: string, expiresAt: string | null, updatedAt: string) => job({ jobId: id, updatedAt, ...asking({ requestId: `r-${id}`, expiresAt }) });
    const items = inbox([
      q("late", "2026-12-21T10:00:00Z", "2026-12-18T10:09:00Z"),
      q("none-old", null, "2026-12-18T10:01:00Z"),
      q("soon", "2026-12-20T10:00:00Z", "2026-12-18T10:00:00Z"),
      q("none-new", null, "2026-12-18T10:05:00Z"),
      q("none-new-b", null, "2026-12-18T10:05:00Z"),
    ]);
    expect(items.map((i) => i.job.jobId)).toEqual(["soon", "late", "none-new", "none-new-b", "none-old"]);
    // The same input in another order gives the same rows.
    expect(inbox([...items.map((i) => i.job)].reverse()).map((i) => i.job.jobId)).toEqual(items.map((i) => i.job.jobId));
  });

  test("an empty inbox says nothing needs you only after a successful read", () => {
    expect(emptyInbox("fresh", true).title).toBe("Nothing needs you");
    expect(emptyInbox("stale", true).title).not.toMatch(/Nothing needs you/);
    expect(emptyInbox("stale", true).body).toMatch(/could not be read/);
    expect(emptyInbox("loading", true).title).toMatch(/Reading/);
    expect(emptyInbox("fresh", false).title).not.toMatch(/Nothing needs you/);
    const status = { jobs: [] } as unknown as StatusResult;
    expect(freshness({ status: null, stale: false })).toBe("loading");
    expect(freshness({ status, stale: true })).toBe("stale");
    expect(freshness({ status, stale: false })).toBe("fresh");
  });
});

describe("the status strip", () => {
  test("counts what needs the person, what is active (queued included) and the open decisions", () => {
    const status = {
      jobs: [
        job({ jobId: "a" }),
        job({ jobId: "b", ...asking() }),
        job({ jobId: "c", state: "blocked" }),
        job({ jobId: "d", state: "running" }),
        job({ jobId: "e", state: "ready", authorized: true }),
        job({ jobId: "f", state: "completed", cleanup: { state: "cleaned" } }),
      ],
      heartbeat: { at: null, ageSeconds: 7, stale: false },
    } as unknown as StatusResult;
    const s = strip(null, status, { text: "Listening", tone: "ok" });
    expect(s).toMatchObject({ needsYou: 3, decisions: 2, heartbeat: "heartbeat 7 s ago", heartbeatStale: false });
    // b is running with a question: active and needing the person at once.
    expect(s.active).toBe(3);
  });
  test("a heartbeat's age in words; none is said as none", () => {
    expect(ageText(null)).toBe("no heartbeat");
    expect(ageText(59)).toBe("heartbeat 59 s ago");
    expect(ageText(125)).toBe("heartbeat 2 min ago");
    expect(ageText(7300)).toBe("heartbeat 2 h ago");
  });
});

describe("the jobs list", () => {
  const jobs = [
    job({ jobId: "a", state: "blocked", ticket: "API-1", updatedAt: "2026-12-18T10:01:00Z" }),
    job({ jobId: "b", state: "uncertain", updatedAt: "2026-12-18T10:02:00Z" }),
    job({ jobId: "c", state: "completed", pullRequest: 4, cleanup: { state: "awaiting-merge" }, updatedAt: "2026-12-18T10:03:00Z" }),
    job({ jobId: "d", state: "completed", pullRequest: 5, cleanup: { state: "cleaned" }, updatedAt: "2026-12-18T10:04:00Z" }),
    job({ jobId: "e", state: "cancelled", updatedAt: "2026-12-18T10:05:00Z" }),
    job({ jobId: "f", updatedAt: "2026-12-18T10:06:00Z" }),
  ];
  test("open by default includes blocked, uncertain, awaiting and a pull request not yet merged", () => {
    expect(filterJobs(jobs, { scope: "open", query: "" }).map((j) => j.jobId)).toEqual(["f", "c", "b", "a"]);
    expect(filterJobs(jobs, { scope: "finished", query: "" }).map((j) => j.jobId)).toEqual(["e", "d"]);
    expect(filterJobs(jobs, { scope: "all", query: "" })).toHaveLength(6);
    expect(scopeCounts(jobs)).toEqual({ open: 4, finished: 2, all: 6 });
    expect(isFinished(job({ state: "superseded" }))).toBe(true);
  });
  test("search reads the repository, ticket, issue, reason and state", () => {
    expect(filterJobs(jobs, { scope: "all", query: "api-1" }).map((j) => j.jobId)).toEqual(["a"]);
    expect(filterJobs(jobs, { scope: "all", query: "uncertain" }).map((j) => j.jobId)).toEqual(["b"]);
  });
});

describe("where an execution is", () => {
  test("the stage a job is at is the stage of its state, only while it moves", () => {
    const at = (over: Partial<JobSummary>) => execution(job(over), [], null).at;
    expect(at({ state: "ready", authorized: true })).toBe("agent");
    expect(at({ state: "running", authorized: true, attempts: 1 })).toBe("agent");
    expect(at({ state: "verifying", authorized: true, attempts: 1 })).toBe("verification");
    expect(at({ state: "cancelled" })).toBeNull();
    // While the agent runs, nothing after it is called recorded (#196's "Verification passed · now").
    const stages = execution(job({ state: "running", authorized: true, attempts: 1 }), [], null).stages;
    for (const s of stages.slice(stages.findIndex((x) => x.id === "verification"))) expect(s.state).toBe("not-reached");
  });

  test("published, merged and cleaned up are different stages", () => {
    const of = (cleanup: string) =>
      Object.fromEntries(
        execution(job({ state: "completed", authorized: true, attempts: 1, pullRequest: 57, cleanup: { state: cleanup } }), [], {
          pullRequest: 57,
          delivery: { result: "complete" },
        }).stages.map((s) => [s.id, s.state]),
      );
    expect(of("awaiting-merge")).toMatchObject({ delivery: "done", review: "waiting-you", cleanup: "not-reached" });
    expect(of("failed")).toMatchObject({ review: "done", cleanup: "failed" });
    expect(of("cleaned")).toMatchObject({ review: "done", cleanup: "done" });
  });
});

describe("delivery evidence (smoke jobs 003 and 004, synthetic)", () => {
  const HEAD = "c0ffee".padEnd(40, "0");
  test("003: verified, then delivery refused before any write: a retry delivers without a launch", () => {
    const e = deliveryEvidence(job({ state: "blocked", reason: "delivery-refused", authorized: true, attempts: 1 }), { verifiedHead: HEAD, head: HEAD });
    expect(e.state).toBe("refused-before-write");
    expect(e.head).toBe(HEAD);
    expect(e.text).toMatch(/without a new launch/);
  });
  test("004: a pull request recorded at the reported head while delivery is not confirmed is shown as exactly that", () => {
    const j = job({ state: "uncertain", reason: "delivery-incomplete", pullRequest: 61, authorized: true, attempts: 1 });
    const e = deliveryEvidence(j, { head: HEAD, pullRequest: 61, delivery: { mode: "draft", result: "incomplete" } });
    expect(e.state).toBe("recorded-unconfirmed");
    expect(e.text).toBe("Pull request #61 is recorded at the reported head · delivery not confirmed.");
    expect(e.head).toBe(HEAD); // the full head, never shortened
    expect(e.text).not.toMatch(/complete|published|send/i);
  });
  test("004 without a pull request on record: unknown, not absent, and nothing is sent again", () => {
    const e = deliveryEvidence(job({ state: "uncertain", reason: "delivery-incomplete", authorized: true, attempts: 1 }), { head: HEAD, pullRequest: null });
    expect(e.state).toBe("unknown");
    expect(e.pullRequest).toBeNull();
    expect(e.text).toMatch(/unknown/);
    expect(e.text).toMatch(/does not look it up/);
    expect(e.text).toMatch(/nothing is sent again/);
  });
  test("published only when the record says delivery completed; left to the owner is its own state", () => {
    expect(deliveryEvidence(job({ state: "completed", pullRequest: 7 }), { pullRequest: 7, delivery: { mode: "draft", result: "complete" } }).state).toBe(
      "published",
    );
    expect(deliveryEvidence(job({ state: "completed" }), { delivery: { mode: "none", result: "left-to-owner" } }).state).toBe("left-to-owner");
    expect(deliveryEvidence(job({ state: "running" }), null).state).toBe("not-yet");
  });
});

describe("the launch budget (smoke job 002, synthetic)", () => {
  test("002: three of three used after answers: none left, said before any retry", () => {
    const b = launchBudget(job({ state: "blocked", reason: "authorization-exhausted", launches: { used: 3, authorized: 3, remaining: 0 } }));
    expect(b).toEqual({ text: "3 of 3 launches used · none left", exhausted: true });
    expect(launchBudget(job({ launches: { used: 0, authorized: 1, remaining: 1 } }))?.text).toBe("0 of 1 launch used");
    expect(launchBudget(job())).toBeNull();
  });
});

describe("a question", () => {
  const pending = (over: Partial<Intervention> = {}): Intervention => ({ requestId: "r1", kind: "question", state: "pending", ...over });
  const local: { answering: string | null; submitting: boolean; sent: boolean; now: number } = {
    answering: "r1",
    submitting: false,
    sent: false,
    now: Date.parse("2026-12-19T10:00:00Z"),
  };
  const rows: [string, Intervention | null, Partial<typeof local>, string][] = [
    ["no question", null, { answering: null }, "none"],
    ["open", pending(), {}, "open"],
    ["the answer in flight", pending(), { submitting: true }, "submitting"],
    ["sent, the record not changed yet", pending(), { sent: true }, "sent"],
    ["answered on the record", pending({ state: "answered" }), { sent: true }, "answered"],
    ["sent, then the request is gone", null, { sent: true }, "answered"],
    ["expired by its time", pending({ expiresAt: "2026-12-19T09:00:00Z" }), {}, "expired"],
    ["expired on the record", pending({ state: "expired" }), {}, "expired"],
    ["a newer question replaced it", pending({ requestId: "r2" }), {}, "superseded"],
    ["withdrawn while being answered", null, {}, "superseded"],
    ["withdrawn on the record", pending({ state: "cancelled" }), {}, "superseded"],
  ];
  for (const [name, intervention, over, expected] of rows) test(name, () => expect(questionState(intervention, { ...local, ...over })).toBe(expected));
});

describe("an approval under review", () => {
  const D1 = "a".repeat(64);
  const D2 = "b".repeat(64);
  const rows: [string, Parameters<typeof reviewState>[0], string][] = [
    ["the binding shown is current", { job: job(), shown: D1, current: D1, pending: false }, "review"],
    ["the record has not been read yet", { job: job(), shown: null, current: null, pending: false }, "loading"],
    ["the digest changed during the review", { job: job(), shown: D1, current: D2, pending: false }, "stale"],
    ["confirming in the native dialog", { job: job(), shown: D1, current: D1, pending: true }, "pending"],
    ["the record says it is authorized", { job: job({ state: "ready", authorized: true }), shown: D1, current: D1, pending: false }, "applied"],
    ["cancelled during the review", { job: job({ state: "cancelled" }), shown: D1, current: D1, pending: false }, "closed"],
    ["gone from the queue", { job: null, shown: D1, current: D1, pending: false }, "closed"],
  ];
  for (const [name, input, expected] of rows) test(name, () => expect(reviewState(input)).toBe(expected));
});

describe("the runtime", () => {
  test("only the actions its state allows", () => {
    expect(runtimeActions("listening")).toEqual(["pause", "drain", "cancel"]);
    expect(runtimeActions("paused")).toEqual(["resume", "drain", "cancel"]);
    expect(runtimeActions("draining")).toEqual(["cancel"]);
    expect(runtimeActions("crashed")).toEqual(["start"]);
    expect(runtimeActions("external")).toEqual([]);
    expect(runtimeActions("unknown")).toEqual([]);
    expect(runtimeActions("not-configured")).toEqual(["setup"]);
  });
});

describe("a repository's readiness", () => {
  test("only a verified trusted baseline is ready; a local draft and an unread repository never are", () => {
    expect(readiness({ state: "ready-governed" }).label).toEqual({ text: "Ready", tone: "ok" });
    for (const state of ["local-plan", "awaiting-trusted-baseline", "ready-read-only", "awaiting-owner-authorization", "uninitialized"]) {
      const r = readiness({ state });
      expect([state, r.label.tone]).toEqual([state, "warn"]);
      expect(r.label.text).not.toBe("Ready");
      expect(r.action.primary).toBe(true);
    }
    expect(readiness({ state: "local-plan" }).label.text).toContain("not committed");
    expect(readiness(null).label.text).toBe("Checking…");
    expect(readiness({ state: "ready-governed" }, "the folder is not there any more").label).toEqual({ text: "Folder unavailable", tone: "error" });
    expect(readiness({ state: "quarantined" }).detail).toContain("does not know");
  });
});
