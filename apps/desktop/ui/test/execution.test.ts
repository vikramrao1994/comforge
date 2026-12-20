/**
 * The execution projection as a truth table (issue #201): each fixture is a job as the dispatcher
 * records it, and the map must say exactly what the record shows, stage by stage.
 */
import { describe, expect, test } from "vitest";
import { type ExecutionRecord, execution, stageOfState, WORKFLOW, workflowView } from "../execution.ts";
import type { DispatchEvent, JobSummary } from "../types.ts";
import { event, job } from "./fake.ts";

const ID = `job-${"1".repeat(32)}`;
const t = (from: string, to: string, sequence: number, reasonCode?: string): DispatchEvent =>
  event(ID, sequence, { type: "transition", from, to, ...(reasonCode ? { reasonCode } : {}) });
const states = (j: JobSummary, events: DispatchEvent[] = [], record: ExecutionRecord | null = null, context?: { listening: boolean; stale: boolean }) =>
  Object.fromEntries(execution(j, events, record, context).stages.map((s) => [s.id, s.state]));
const authorized = {
  authorized: true,
  reason: null,
  authorization: { source: "native", authorizationId: "a1", delivery: "draft", expiresAt: "2026-12-25T00:00:00.000Z" },
};

describe("the workflow template", () => {
  test("names every stage once, in order, and maps each job state to one stage", () => {
    expect(WORKFLOW.map((s) => s.id)).toEqual(["specification", "authorization", "agent", "verification", "delivery", "checks", "review", "cleanup"]);
    expect(stageOfState("running")).toBe("agent");
    expect(stageOfState("verifying")).toBe("verification");
    expect(stageOfState("awaiting_authorization")).toBe("authorization");
    expect(stageOfState("blocked")).toBeNull();
  });
});

describe("an execution", () => {
  test("awaiting approval: the authorization needs you, nothing after it is reached", () => {
    const s = states(job());
    expect(s).toMatchObject({ specification: "done", authorization: "waiting-you", agent: "not-reached", delivery: "not-reached" });
    const e = execution(job(), [], null);
    expect(e.at).toBe("authorization");
    expect(e.stages.find((x) => x.id === "authorization")?.next).toBeTruthy();
    expect(e.layout).toBe("stepper");
  });

  test("running: the agent is in progress, and says so only from the record", () => {
    const j = job({ ...authorized, state: "running", attempts: 1, agent: "claude-code" });
    expect(states(j)).toMatchObject({ authorization: "done", agent: "current", verification: "not-reached" });
  });

  test("running while no dispatcher listens: the stage says it is not advancing", () => {
    const j = job({ ...authorized, state: "running", attempts: 1 });
    const agent = execution(j, [], null, { listening: false, stale: false }).stages.find((s) => s.id === "agent");
    expect(agent?.summary).toContain("not advancing");
  });

  test("a stale read never shows a stage as in progress", () => {
    const j = job({ ...authorized, state: "verifying", attempts: 1 });
    expect(states(j, [], null, { listening: true, stale: true }).verification).toBe("stale");
  });

  test("failed validation: the verification stage failed, with the code, and delivery was not reached", () => {
    const j = job({ ...authorized, state: "failed", reason: "verification-failed", attempts: 1 });
    const e = execution(j, [t("running", "verifying", 5), t("verifying", "failed", 6, "verification-failed")], null);
    const v = e.stages.find((s) => s.id === "verification");
    expect(v?.state).toBe("failed");
    expect(v?.code).toBe("verification-failed");
    expect(v?.source.kind).toBe("event");
    expect(e.stages.find((s) => s.id === "delivery")?.state).toBe("not-reached");
    expect(e.at).toBe("verification");
  });

  test("a blocked job whose stopping transition was not read: the first unrecorded stage, said to be inferred", () => {
    const j = job({ ...authorized, state: "blocked", reason: "preflight-failed", attempts: 0 });
    const e = execution(j, [], null);
    const agent = e.stages.find((s) => s.id === "agent");
    expect(agent?.state).toBe("blocked");
    expect(agent?.summary).toContain("not read");
    // Even when the queue no longer shows the authorization: the reason names the agent stage.
    expect(execution(job({ state: "blocked", reason: "preflight-failed" }), [], null).at).toBe("agent");
    // No reason it names: the first stage the record does not show (attempts alone are not a finished agent).
    expect(execution(job({ ...authorized, state: "blocked", reason: "something-else", attempts: 1 }), [], null).at).toBe("agent");
  });

  test("an ambiguous remote write: delivery is uncertain, never published", () => {
    const j = job({ ...authorized, state: "uncertain", reason: "delivery-incomplete", attempts: 1, pullRequest: 17 });
    const e = execution(j, [t("delivering", "uncertain", 9, "delivery-incomplete")], { pullRequest: 17 });
    expect(e.stages.find((s) => s.id === "delivery")?.state).toBe("uncertain");
    expect(e.stages.find((s) => s.id === "verification")?.state).toBe("done");
    expect(e.stages.find((s) => s.id === "review")?.state).toBe("not-reached");
  });

  test("delivered with checks pending: local completion is not GitHub's", () => {
    const ci = {
      state: "pending",
      verdict: "pending" as const,
      complete: false,
      requiredKnown: true,
      head: "a".repeat(40),
      checkedAt: "2026-12-18T11:00:00.000Z",
      actionable: [],
      infrastructure: [],
    };
    const j = job({ ...authorized, state: "completed", attempts: 1, pullRequest: 17, ci });
    const s = states(j, [], { pullRequest: 17, delivery: { result: "complete" } });
    expect(s).toMatchObject({ delivery: "done", checks: "current", review: "waiting-you", cleanup: "not-reached" });
  });

  test("delivered, checks passed but the required ones unknown: not called done", () => {
    const ci = {
      state: "passing",
      verdict: "passing" as const,
      complete: false,
      requiredKnown: false,
      head: "a".repeat(40),
      checkedAt: "2026-12-18T11:00:00.000Z",
      actionable: [],
      infrastructure: [],
    };
    const j = job({ ...authorized, state: "completed", attempts: 1, pullRequest: 17, ci });
    expect(states(j, [], { pullRequest: 17, delivery: { result: "complete" } }).checks).not.toBe("done");
  });

  test("checks failed on the delivered head", () => {
    const ci = {
      state: "failing",
      verdict: "failing" as const,
      complete: true,
      requiredKnown: true,
      head: "a".repeat(40),
      checkedAt: "2026-12-18T11:00:00.000Z",
      actionable: ["test"],
      infrastructure: [],
    };
    const j = job({ ...authorized, state: "completed", attempts: 1, pullRequest: 17, ci });
    const checks = execution(j, [], { pullRequest: 17 }).stages.find((s) => s.id === "checks");
    expect(checks?.state).toBe("failed");
    expect(checks?.summary).toContain("test");
    expect(checks?.source).toMatchObject({ kind: "queue", at: "2026-12-18T11:00:00.000Z" });
  });

  test("merged and cleaned: every stage the record shows is done, and nothing is current", () => {
    const j = job({ ...authorized, state: "completed", attempts: 1, pullRequest: 17, cleanup: "cleaned" });
    const e = execution(j, [], { pullRequest: 17, delivery: { result: "complete" } });
    expect(e.at).toBeNull();
    expect(e.stages.filter((s) => s.id !== "checks").every((s) => s.state === "done")).toBe(true);
  });

  test("a recovery after a lost launch: attempts are branches, the uncertain one says so, and the map is used", () => {
    const j = job({ ...authorized, state: "running", attempts: 2, agent: "codex" });
    const record: ExecutionRecord = {
      attempts: [
        { n: 1, agent: "claude-code", phase: "launching", startedAt: "2026-12-18T10:01:00.000Z", endedAt: null },
        { n: 2, agent: "codex", agentVersion: "1.2.0", phase: "running", startedAt: "2026-12-18T10:05:00.000Z", endedAt: null },
      ],
    };
    const e = execution(j, [], record);
    const agent = e.stages.find((s) => s.id === "agent");
    expect(agent?.branches.map((b) => [b.name, b.state, b.agent])).toEqual([
      ["Attempt 1", "uncertain", "claude-code"],
      ["Attempt 2", "current", "codex 1.2.0"],
    ]);
    expect(e.layout).toBe("map");
  });

  test("an attempt that timed out, then a retry that succeeded", () => {
    const j = job({ ...authorized, state: "verifying", attempts: 2 });
    const record: ExecutionRecord = {
      attempts: [
        {
          n: 1,
          agent: "claude-code",
          phase: "exited",
          startedAt: "2026-12-18T10:01:00.000Z",
          endedAt: "2026-12-18T10:30:00.000Z",
          exit: { code: null, timedOut: true },
        },
        {
          n: 2,
          agent: "claude-code",
          phase: "exited",
          startedAt: "2026-12-18T10:31:00.000Z",
          endedAt: "2026-12-18T10:40:00.000Z",
          exit: { code: 0 },
          outcome: { status: "completed" },
        },
      ],
    };
    const agent = execution(j, [], record).stages.find((s) => s.id === "agent");
    expect(agent?.state).toBe("done");
    expect(agent?.branches.map((b) => b.state)).toEqual(["failed", "done"]);
  });

  test("a question pending: the agent stage is in progress and the job's banner holds the answer", () => {
    const j = job({
      ...authorized,
      state: "running",
      attempts: 1,
      intervention: { requestId: "q1", kind: "question", state: "pending", text: "Which?", expiresAt: null } as JobSummary["intervention"],
    });
    const agent = execution(j, [], null).stages.find((s) => s.id === "agent");
    expect(agent?.state).toBe("current");
    expect(agent?.next).toContain("Answer");
  });

  test("cancelled while awaiting approval: it stopped at authorization; nothing after is pending", () => {
    const j = job({ state: "cancelled", reason: null });
    const s = states(j, [t("awaiting_authorization", "cancelled", 3)]);
    expect(s.authorization).toBe("stopped");
    expect(s.agent).toBe("not-reached");
  });

  test("cancelled while the agent ran: the agent stage says it stopped there, not that it finished", () => {
    const j = job({ ...authorized, state: "cancelled", reason: null, attempts: 1 });
    const s = states(j, [t("running", "cancelled", 7)]);
    expect(s.agent).toBe("stopped");
    expect(s.verification).toBe("not-reached");
  });

  test("authorized and waiting (a retry too): the agent stage is waiting, never in progress", () => {
    expect(states(job({ ...authorized, state: "ready" })).agent).toBe("pending");
    expect(states(job({ ...authorized, state: "ready", attempts: 1 })).agent).toBe("pending");
  });

  test("blocked while delivering: verification is recorded as passed", () => {
    const j = job({ ...authorized, state: "blocked", reason: "delivery-refused", attempts: 1 });
    const s = states(j, [t("delivering", "blocked", 9, "delivery-refused")]);
    expect(s.verification).toBe("done");
    expect(s.delivery).toBe("blocked");
  });

  test("superseded by a revision", () => {
    const j = job({ state: "superseded", reason: null });
    const e = execution(j, [t("awaiting_authorization", "superseded", 3)], null);
    expect(e.stages.find((s) => s.id === "authorization")?.summary).toContain("newer revision");
  });

  test("an unknown job state is never drawn as progress", () => {
    const j = job({ ...authorized, state: "teleporting", attempts: 1 });
    const e = execution(j, [], null);
    expect(e.stages.some((s) => s.state === "current")).toBe(false);
    expect(e.at).toBeNull();
  });

  test("only this job's events are sources", () => {
    const other = event(`job-${"2".repeat(32)}`, 1, { type: "authorized" });
    const s = execution(job({ ...authorized, state: "ready" }), [other], null).stages.find((x) => x.id === "authorization");
    expect(s?.source.kind).not.toBe("event");
  });
});

describe("attempts, read against the dispatcher's schema", () => {
  const branches = (attempts: ExecutionRecord["attempts"], state = "failed") =>
    execution(job({ ...authorized, state, attempts: attempts?.length ?? 0 }), [], { attempts }).stages.find((s) => s.id === "agent")?.branches ?? [];
  const at = "2026-12-18T10:01:00.000Z";
  test("each recorded ending is its own state; a recorded end is not a success", () => {
    const b = branches([
      { n: 1, agent: "claude-code", started: false, phase: "exited", startedAt: at, endedAt: at },
      { n: 2, agent: "claude-code", phase: "exited", startedAt: at, endedAt: at, exit: { code: 0 }, outcome: { status: "blocked" } },
      { n: 3, agent: "codex", phase: "exited", startedAt: at, endedAt: at, exit: { code: 0 }, outcome: { status: "completed" } },
      { n: 4, agent: "codex", phase: "exited", startedAt: at, endedAt: at, exit: { code: 0 } },
      { n: 5, agent: "codex", phase: "exited", startedAt: at, endedAt: at, exit: { code: 0 }, outcome: { status: "teleported" } },
      { n: 6, agent: "codex", phase: "exited", startedAt: at, endedAt: at, exit: { code: 2 } },
      { n: 7, agent: "codex", phase: "exited", startedAt: at, endedAt: at, exit: { code: null, cancelled: true } },
      { n: 8, agent: "codex", phase: "running", startedAt: at, endedAt: null },
    ]);
    expect(b.map((x) => [x.name, x.state, x.label.text])).toEqual([
      ["Attempt 1", "blocked", "Not launched"],
      ["Attempt 2", "blocked", "Agent blocked"],
      ["Attempt 3", "done", "Finished its work"],
      ["Attempt 4", "unknown", "Ended, no outcome"],
      ["Attempt 5", "unknown", "Unknown"],
      ["Attempt 6", "failed", "Failed"],
      ["Attempt 7", "stopped", "Cancelled"],
      // Recorded as running while the job is no longer active: unknown, never "running".
      ["Attempt 8", "unknown", "Unknown"],
    ]);
  });

  test("an old record without phase, exit or outcome is unknown, never done", () => {
    expect(branches([{ n: 1, agent: "claude-code", startedAt: at }]).map((x) => x.state)).toEqual(["unknown"]);
  });

  test("a finished attempt does not make the job's checks or review done", () => {
    const j = job({ ...authorized, state: "verifying", attempts: 1 });
    const e = execution(j, [], { attempts: [{ n: 1, agent: "codex", phase: "exited", startedAt: at, endedAt: at, outcome: { status: "completed" } }] });
    expect(e.stages.find((s) => s.id === "verification")?.state).toBe("current");
    expect(e.stages.find((s) => s.id === "review")?.state).toBe("not-reached");
  });
});

describe("the record's limits", () => {
  const ci = (over: Partial<NonNullable<JobSummary["ci"]>>) => ({
    state: "passing",
    verdict: "passing" as const,
    complete: true,
    requiredKnown: true,
    head: "a".repeat(40),
    checkedAt: "2026-12-18T11:00:00.000Z",
    actionable: [],
    infrastructure: [],
    ...over,
  });
  test("checks are never ready from a stale read or a read about another head", () => {
    const delivered = (c: NonNullable<JobSummary["ci"]>, head = "a".repeat(40)) =>
      execution(job({ ...authorized, state: "completed", attempts: 1, pullRequest: 5, cleanup: { state: "awaiting-merge" }, ci: c }), [], {
        pullRequest: 5,
        verifiedHead: head,
        delivery: { result: "complete" },
      });
    expect(delivered(ci({})).stages.find((s) => s.id === "checks")?.state).toBe("done");
    const stale = delivered(ci({ state: "stale" }));
    expect(stale.stages.find((s) => s.id === "checks")?.state).toBe("stale");
    expect(stale.at).toBe("checks");
    const other = delivered(ci({}), "b".repeat(40));
    expect(other.stages.find((s) => s.id === "checks")?.state).toBe("stale");
    expect(other.stages.find((s) => s.id === "checks")?.summary).toContain("not the delivered head");
  });

  test("without attempt records, only a queue that counts none says no process was launched", () => {
    const none = execution(job({ ...authorized, state: "blocked", reason: "preflight-failed", attempts: 0 }), [], { attempts: [] }).stages.find(
      (s) => s.id === "agent",
    );
    expect(none?.historyNote).toContain("no agent process was launched");
    const unread = execution(job({ ...authorized, state: "running", attempts: 1 }), [], { attempts: [] }).stages.find((s) => s.id === "agent");
    expect(unread?.historyNote).toBe("The queue counts 1 attempt; their records were not read.");
  });

  test("blocked before launch: the agent stage says no agent was launched; an authorization the record no longer shows is unknown", () => {
    const e = execution(job({ state: "blocked", reason: "preflight-failed", attempts: 0, authorized: false }), [], { attempts: [] });
    const agent = e.stages.find((s) => s.id === "agent");
    expect(agent?.state).toBe("blocked");
    expect(e.stages.find((s) => s.id === "authorization")?.state).toBe("unknown");
    expect(e.stages.find((s) => s.id === "authorization")?.label.text).not.toBe("Needs you");
  });

  test("events out of order are read by sequence: the latest stop decides", () => {
    const j = job({ ...authorized, state: "failed", reason: "verification-failed", attempts: 1 });
    const evs = [t("verifying", "failed", 9, "verification-failed"), t("running", "failed", 4, "agent-failed")];
    expect(execution(j, evs, null).at).toBe("verification");
    expect(execution(j, [...evs].reverse(), null).at).toBe("verification");
  });
});

describe("a repository's workflow", () => {
  const config = {
    repositories: {
      widgets: {
        repository: "example/widgets",
        agentPolicy: { mode: "enforced", research: { webSearch: true } },
        tdd: "observe",
        followUp: { ci: "correct", reviews: "authorized", requiredChecks: ["test"], rounds: 2 },
      },
    },
    agents: { default: "claude-code", allowed: ["claude-code", "codex"] },
  };
  test("the template with this repository's configured facts, names only", () => {
    const w = workflowView("widgets", config, []);
    expect(w.map((s) => s.id)).toEqual(WORKFLOW.map((s) => s.id));
    const facts = Object.fromEntries(w.map((s) => [s.id, s.facts.join(" | ")]));
    expect(facts.agent).toContain("Agent: claude-code (allowed: claude-code, codex)");
    expect(facts.agent).toContain("Test-first: observe");
    expect(facts.agent).toContain("Research tools: web search");
    expect(facts.checks).toContain("After delivery, CI: correct");
    expect(facts.checks).toContain("Required checks: test");
    expect(facts.review).toContain("authorized, up to 2 rounds");
    expect(workflowView("other", config, [])).toEqual([]);
  });

  test("each execution is counted at the stage it is at, a stopped one where it stopped", () => {
    const jobs = [
      job({ jobId: "a", state: "awaiting_authorization" }),
      job({ jobId: "b", state: "running", authorized: true, attempts: 1 }),
      job({ jobId: "c", state: "failed", authorized: true, attempts: 1 }),
      job({ jobId: "d", state: "completed", authorized: true, attempts: 1, pullRequest: 5, cleanup: { state: "awaiting-merge" } }),
      job({ jobId: "e", state: "completed", authorized: true, attempts: 1, pullRequest: 6, cleanup: "cleaned" }),
      job({ jobId: "f", repository: "example/other", state: "running" }),
    ];
    const stop = event("c", 4, { type: "transition", from: "verifying", to: "failed" });
    const at = Object.fromEntries(workflowView("widgets", config, jobs, [stop]).map((s) => [s.id, s.jobs.map((j) => j.jobId).join(",")]));
    expect(at).toMatchObject({ authorization: "a", agent: "b", verification: "c", review: "d", cleanup: "" });
    expect(workflowView("widgets", config, jobs, [stop]).find((s) => s.id === "verification")?.stopped).toBe(1);
  });
});
