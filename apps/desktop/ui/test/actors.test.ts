/**
 * Who acts, as what, in which recorded state (issue #227), as truth tables. A kind is never
 * guessed up: before a launch there is no agent, a quick audit is never one, a rule that is only
 * written down is not said to run. A state that rests does not move, and nothing moves on first
 * sight, on the same record read again, out of a stale read or in a hidden window. The second
 * group holds what an independent review found, each as the record that showed it.
 */
import { describe, expect, test } from "vitest";
import {
  auditActor,
  findingActor,
  guideActor,
  handoffOf,
  knowledgeActor,
  MOTION_CATALOGUE,
  ruleActor,
  STAGE_ACTORS,
  searchStateOf,
  stageActorText,
  validationActor,
} from "../actorSources.ts";
import {
  type ActorKind,
  type ActorRole,
  type ActorState,
  expressionFor,
  isObserved,
  jobActor,
  KINDS,
  motionFor,
  OBJECTS,
  objectKey,
  ROLES,
  type Seen,
  STATES,
  seenOf,
  summarize,
  unknownActor,
} from "../actors.ts";
import { type AttemptRecord, WORKFLOW } from "../execution.ts";
import { ICONS } from "../icon-names.ts";
import { jobStatus } from "../presentation.ts";
import type { JobSummary } from "../types.ts";
import { job } from "./fake.ts";

const at = "2026-12-26T10:00:00.000Z";
const attempt = (n: number, agent: string, over: Partial<AttemptRecord> = {}): AttemptRecord => ({
  n,
  agent,
  phase: "exited",
  startedAt: at,
  endedAt: at,
  ...over,
});
const question = { requestId: "q", kind: "question", state: "pending", text: "?", expiresAt: null } as never;
const permission = { requestId: "p", kind: "permission", state: "pending", text: "?", expiresAt: null } as never;
const waiting = { state: "awaiting-merge" };

describe("the actor of a job", () => {
  type Row = [string, Partial<JobSummary>, AttemptRecord[], ActorKind, ActorRole, ActorState];
  const rows: Row[] = [
    ["discovered", { state: "discovered" }, [], "human", "guardian", "waiting-approval"],
    ["awaiting authorization", { state: "awaiting_authorization" }, [], "human", "guardian", "waiting-approval"],
    ["ready", { state: "ready", authorized: true }, [], "dispatcher", "coordinator", "queued"],
    ["claimed", { state: "claimed", authorized: true }, [], "dispatcher", "coordinator", "preparing"],
    ["preparing", { state: "preparing", authorized: true }, [], "dispatcher", "coordinator", "preparing"],
    ["running", { state: "running", attempts: 1, agent: "codex" }, [attempt(1, "codex", { endedAt: null })], "agent", "builder", "active"],
    ["verifying", { state: "verifying", attempts: 1, agent: "codex" }, [attempt(1, "codex")], "local-engine", "verifier", "verifying"],
    ["delivering", { state: "delivering", attempts: 1, agent: "codex" }, [attempt(1, "codex")], "dispatcher", "coordinator", "delivering"],
    [
      "completed",
      { state: "completed", attempts: 1, agent: "codex", pullRequest: 7, cleanup: waiting },
      [attempt(1, "codex")],
      "dispatcher",
      "coordinator",
      "completed",
    ],
    ["a question", { state: "running", attempts: 1, agent: "codex", intervention: question }, [attempt(1, "codex")], "human", "builder", "waiting-input"],
    [
      "a permission",
      { state: "running", attempts: 1, agent: "codex", intervention: permission },
      [attempt(1, "codex")],
      "human",
      "guardian",
      "waiting-approval",
    ],
    ["blocked by preflight", { state: "blocked", reason: "preflight-failed", attempts: 0 }, [], "local-engine", "guardian", "blocked"],
    [
      "blocked, the spawn failed",
      { state: "blocked", reason: "x", attempts: 1 },
      [attempt(1, "codex", { started: false })],
      "local-engine",
      "guardian",
      "blocked",
    ],
    ["blocked after a launch", { state: "blocked", reason: "agent-blocked", attempts: 1 }, [attempt(1, "codex")], "agent", "builder", "blocked"],
    [
      "failed, by the attempt's own outcome",
      { state: "failed", attempts: 2, agent: "codex" },
      [attempt(1, "codex"), attempt(2, "codex", { outcome: { status: "failed" } })],
      "agent",
      "builder",
      "failed",
    ],
    [
      "failed, the attempt timed out",
      { state: "failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex", { exit: { code: null, timedOut: true } })],
      "agent",
      "builder",
      "failed",
    ],
    [
      "failed after an attempt that ended well",
      { state: "failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex", { outcome: { status: "completed" }, exit: { code: 0 } })],
      "dispatcher",
      "coordinator",
      "failed",
    ],
    [
      "failed in validation",
      { state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "local-engine",
      "verifier",
      "failed",
    ],
    ["failed with nothing run", { state: "failed", attempts: 0 }, [], "dispatcher", "coordinator", "failed"],
    ["cancelled", { state: "cancelled" }, [], "dispatcher", "neutral", "cancelled"],
    ["superseded", { state: "superseded" }, [], "dispatcher", "neutral", "cancelled"],
    ["uncertain", { state: "uncertain", attempts: 1 }, [attempt(1, "codex")], "dispatcher", "coordinator", "unknown"],
    ["a state this build does not know", { state: "teleporting" }, [], "unknown", "neutral", "unknown"],
    [
      "continued by the person",
      { state: "blocked", attempts: 1, manual: { state: "active", takenAt: at, head: "a".repeat(40), returnedAt: null } },
      [attempt(1, "codex")],
      "human",
      "builder",
      "active",
    ],
  ];
  test.each(rows)("%s", (_name, over, attempts, kind, role, state) => {
    const j = job(over);
    const a = jobActor(j, attempts);
    expect([a.kind, a.role, a.state]).toEqual([kind, role, state]);
    expect(a.activityLabel.length).toBeGreaterThan(0);
    expect(a.source.length).toBeGreaterThan(0);
    // The words of the state are the queue's own: a row's tag and its actor never say two things.
    expect(a.label).toEqual(jobStatus(j).label);
  });

  test("before a launch the runner is only configured, and nothing is an agent or observed", () => {
    for (const state of ["awaiting_authorization", "ready", "claimed", "preparing"]) {
      const a = jobActor(job({ state, authorized: true }), [], { configured: "claude-code" });
      expect([state, a.kind === "agent", a.clientSource, a.actualClient, a.clientNote]).toEqual([state, false, "configured", "claude-code", "not started"]);
      expect(a.who).not.toMatch(/Claude Code/);
    }
    expect(isObserved(jobActor(job({ state: "ready", authorized: true })))).toBe(false);
    expect(jobActor(job({ state: "ready", authorized: true })).activityLabel).toMatch(/not launched/);
  });

  test("a runner that is only configured is never named as the one at work, even while the job runs", () => {
    const j = job({ state: "running", attempts: 1, agent: null });
    const a = jobActor(j, [], { configured: "claude-code" });
    expect([a.kind, a.who, a.clientSource, a.clientNote]).toEqual(["agent", "Agent not recorded · attempt 1", "configured", null]);
    expect(handoffOf(a, j)?.text).toBe("The dispatcher handed the specification to the agent");
  });

  test("a recorded runner is named with its attempt, the model as approved, and a stable identity", () => {
    const j = job({ state: "running", attempts: 2, agent: "claude-code", kind: "revision", profile: { client: "claude-code", modelId: "model-x" } });
    const a = jobActor(j, [attempt(1, "codex"), attempt(2, "claude-code", { endedAt: null })], { repositoryKey: "widgets" });
    expect(a.who).toBe("Claude Code · attempt 2");
    expect([a.clientSource, a.clientNote, a.model, a.attemptId, a.jobId, a.repositoryKey]).toEqual(["recorded", null, "model-x", 2, j.jobId, "widgets"]);
    expect(a.stableId).toBe(`job:${j.jobId}:2`);
    expect(a.activityLabel).toBe("Revising the change, attempt 2");
    expect(jobActor(j, [attempt(1, "codex")]).stableId).not.toBe(a.stableId);
    expect(jobActor(j, [attempt(1, "codex"), attempt(2, "claude-code")]).stableId).toBe(a.stableId);
  });

  test("a runner id is text: bounded, without markup", () => {
    const a = jobActor(job({ state: "running", attempts: 1, agent: `<img src=x>${"a".repeat(80)}` }));
    expect(a.who).not.toMatch(/[<>=]/);
    expect(a.who.length).toBeLessThan(60);
  });

  test("an out-of-date read shows no work: the state is stale, the face rests, the words say so", () => {
    for (const state of ["ready", "claimed", "running", "verifying", "delivering"]) {
      const a = jobActor(job({ state, attempts: 1, agent: "codex" }), [attempt(1, "codex")], { stale: true });
      expect([state, a.state, a.expression, a.freshness, isObserved(a), a.label.text]).toEqual([state, "stale", "idle", "stale", false, "Out of date"]);
      expect(a.activityLabel).toMatch(/^Last read: /);
    }
    expect(jobActor(job({ state: "failed", attempts: 1 }), [attempt(1, "codex")], { stale: true }).state).toBe("failed");
    expect(jobActor(job({ state: "awaiting_authorization" }), [], { stale: true }).state).toBe("waiting-approval");
  });

  test("an unknown delivery is never said to be sent again", () => {
    const a = jobActor(job({ state: "uncertain", attempts: 1 }), [attempt(1, "codex")]);
    expect(a.activityLabel).toMatch(/nothing is sent again/);
    expect(a.expression).toBe("idle");
  });
});

describe("what an independent review found", () => {
  test("a merged or cleaned-up job is not said to wait for a review, or to be unmerged", () => {
    for (const cleanup of ["cleaned", "skipped", { state: "merged" }, { state: "cleaned" }] as JobSummary["cleanup"][]) {
      const j = job({ state: "completed", attempts: 1, agent: "codex", pullRequest: 12, cleanup });
      const a = jobActor(j, [attempt(1, "codex")]);
      const all = `${a.label.text} ${a.activityLabel} ${a.object?.label} ${a.object?.detail ?? ""}`;
      expect([JSON.stringify(cleanup), /not merged|for your review|waits for your review/i.test(all)]).toEqual([JSON.stringify(cleanup), false]);
      expect(a.activityLabel).toBe(jobStatus(j).headline);
      expect(handoffOf(a, j)).toBeNull();
    }
  });

  test("a delivered job that waits says so in the queue's own words, and only then is it handed to the person", () => {
    const j = job({ state: "completed", attempts: 1, agent: "codex", pullRequest: 7, cleanup: waiting });
    const a = jobActor(j, [attempt(1, "codex")]);
    expect(a.activityLabel).toBe(jobStatus(j).headline);
    expect(a.object).toEqual({ kind: "pull-request", label: "Pull request #7", detail: "Waits for your review · merging is yours" });
    expect(handoffOf(a, j)?.to).toEqual({ role: "guardian", kind: "human", who: "You" });
    // Failing checks on the delivered head are the queue's to say, and the actor says the same.
    const ci = { state: "done", verdict: "failing", complete: true, requiredKnown: true, head: "a".repeat(40), checkedAt: at, actionable: [] } as never;
    const failing = job({ state: "completed", attempts: 1, pullRequest: 7, cleanup: waiting, ci });
    expect(jobActor(failing).activityLabel).toBe(jobStatus(failing).headline);
    expect(jobActor(failing).label).toEqual(jobStatus(failing).label);
  });

  test("GitHub's checks are not attributed to this computer, and every stage says who acts", () => {
    expect(stageActorText("checks")).toBe("Verifier · GitHub's checks, read back by the dispatcher · not AI");
    expect(stageActorText("verification")).toBe("Verifier · checks on this computer, not AI");
    expect(stageActorText("agent")).toBe("Builder · coding agent");
    expect(stageActorText("authorization")).toBe("You");
    for (const s of WORKFLOW) expect([s.id, STAGE_ACTORS[s.id] !== undefined, stageActorText(s.id).length > 0]).toEqual([s.id, true, true]);
  });

  test("a configured runner is 'not started' only where nothing was started", () => {
    for (const state of ["completed", "verifying", "delivering", "failed"]) {
      const a = jobActor(job({ state, attempts: 1, agent: null }), [], { configured: "codex" });
      expect([state, a.clientNote]).toEqual([state, "the runner was not recorded"]);
    }
    expect(jobActor(job({ state: "ready", authorized: true, attempts: 0 }), [], { configured: "codex" }).clientNote).toBe("not started");
    expect(jobActor(job({ state: "running", attempts: 1, agent: "codex" }), [], { configured: "codex" }).clientNote).toBeNull();
  });

  test("a retry is not a revision, a follow-up is not the specification, and a returned job's changes are the person's", () => {
    expect(jobActor(job({ state: "running", attempts: 2, agent: "codex" })).activityLabel).toBe("Implementing the specification, attempt 2");
    expect(jobActor(job({ state: "running", attempts: 1, agent: "codex", kind: "revision" })).activityLabel).toBe("Revising the change");
    const follow = job({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } });
    const a = jobActor(follow);
    expect([a.activityLabel, a.object?.label, a.object?.detail]).toEqual([
      "Working on follow-up round 1",
      "Follow-up round 1",
      "After failed checks · #42 WIDGET-42",
    ]);
    expect(handoffOf(a, follow)?.text).toBe("The dispatcher handed the follow-up to Codex");
    const returned = job({
      state: "verifying",
      attempts: 1,
      agent: "claude-code",
      manual: { state: "returned", takenAt: at, head: "a".repeat(40), returnedAt: at },
    });
    const h = handoffOf(jobActor(returned), returned);
    expect([h?.from.kind, h?.text]).toEqual(["human", "The changes you returned are with validation"]);
  });

  test("no handoff to or from an agent is drawn where no attempt was counted", () => {
    const j = job({ state: "running", attempts: 0, agent: null });
    expect(handoffOf(jobActor(j), j)).toBeNull();
    const v = job({ state: "verifying", attempts: 0, agent: null });
    expect(handoffOf(jobActor(v), v)).toBeNull();
  });

  test("a launch check's refusal after an earlier attempt is not an agent, from the queue's summary alone", () => {
    const a = jobActor(job({ state: "blocked", reason: "preflight-failed", attempts: 1, agent: "codex" }));
    expect([a.kind, a.role, a.activityLabel]).toEqual(["local-engine", "guardian", "Stopped before any agent was launched"]);
  });

  test("a later attempt is given the work again: the thing held is another one", () => {
    const first = jobActor(job({ state: "failed", attempts: 1, agent: "codex" }));
    const second = jobActor(job({ state: "running", attempts: 2, agent: "codex" }));
    expect(objectKey(first.object)).not.toBe(objectKey(second.object));
    expect(motionFor(seenOf(first), seenOf(second)).beat).toBe("arrival");
  });

  test("a list and the detail agree on whether an agent launched: the grant's launch count is read", () => {
    const j = job({ state: "blocked", reason: "agent-unavailable", attempts: 1, agent: "claude-code", launches: { used: 0, authorized: 1, remaining: 1 } });
    const fromSummary = jobActor(j);
    const fromRecord = jobActor(j, [attempt(1, "claude-code", { started: false })]);
    expect([fromSummary.kind, fromSummary.role, fromSummary.activityLabel]).toEqual(["local-engine", "guardian", "Stopped before any agent was launched"]);
    expect([fromRecord.kind, fromRecord.role]).toEqual([fromSummary.kind, fromSummary.role]);
    expect(jobActor(job({ state: "blocked", attempts: 1, agent: "codex", launches: { used: 1, authorized: 1, remaining: 0 } })).kind).toBe("agent");
  });

  test("a cancellation that was asked for is said, and no handoff is drawn over it", () => {
    const j = job({ state: "running", attempts: 1, agent: "codex", cancelRequested: true });
    const a = jobActor(j);
    expect(a.label).toEqual(jobStatus(j).label);
    expect(a.activityLabel).toBe(jobStatus(j).headline);
    expect(a.activityLabel).not.toMatch(/Implementing/);
    expect(handoffOf(a, j)).toBeNull();
  });

  test("a record that cannot be read costs its own actor, never the screen", () => {
    const partial = job({ state: "blocked", attempts: 1, manual: { state: "active" } as never });
    expect(() => jobActor(partial)).not.toThrow();
    expect(jobActor(partial).object?.detail).toBeUndefined();
    const unreadable = {
      get kind(): string {
        throw new Error("unreadable");
      },
      state: "pending",
    };
    const a = jobActor({ ...job({ state: "running" }), intervention: unreadable } as unknown as JobSummary);
    expect([a.kind, a.state, a.activityLabel]).toEqual(["unknown", "unknown", "This job's record could not be read"]);
  });

  test("an audit of a commit the ref has left was still read: it says which commit, and is not 'out of date'", () => {
    const a = auditActor({ runId: "r", mode: "quick", state: "running", commit: "a".repeat(40), current: false, checks: [{ id: "x", state: "running" }] });
    expect([a.state, a.freshness, a.reason]).toEqual(["active", "fresh", "The ref has moved since: this is about an older commit"]);
    expect(a.object?.detail).toBe("commit aaaaaaaaaaaa · not the newest");
    expect(a.activityLabel).not.toMatch(/Last read/);
  });

  test("a running audit's checks are one thing: a check that ends does not make it arrive again", () => {
    const run = (ended: number) =>
      auditActor({
        runId: "r",
        mode: "quick",
        state: "running",
        commit: "a".repeat(40),
        current: true,
        checks: [0, 1, 2].map((i) => ({ id: `c${i}`, state: i < ended ? "pass" : "running" })),
      });
    expect([run(1).object?.label, run(2).object?.label]).toEqual(["1 of 3 checks ended", "2 of 3 checks ended"]);
    expect(objectKey(run(1).object)).toBe(objectKey(run(2).object));
    expect(motionFor(seenOf(run(1)), seenOf(run(2))).beat).toBe("none");
    // Not checked and cancelled are ended, not passed: the count says "ended".
    const mixed = [
      { id: "a", state: "not-checked" },
      { id: "b", state: "running" },
    ];
    expect(auditActor({ runId: "r", mode: "quick", state: "running", commit: "a", current: true, checks: mixed }).object?.label).toBe("1 of 2 checks ended");
  });

  test("an incomplete audit does not settle the face, and its tone is a warning", () => {
    const a = auditActor({ runId: "r", mode: "quick", state: "incomplete", commit: "a", current: true, checks: [] });
    expect([a.state, a.label.text, a.label.tone, a.expression]).toEqual(["completed", "Incomplete", "warn", "idle"]);
  });

  test("an audit's agent is named only where its report names the client", () => {
    const run = {
      runId: "r",
      mode: "deep" as const,
      state: "completed",
      commit: "a",
      current: true,
      checks: [{ id: "deep.investigation", state: "findings" }],
    };
    expect([auditActor(run).who, auditActor(run).clientSource, auditActor(run).actualClient]).toEqual(["Agent · deep audit", "none", null]);
    const named = auditActor({ ...run, client: "claude-code" });
    expect([named.who, named.clientSource]).toEqual(["Claude Code · deep audit", "recorded"]);
    // A quick audit never has one, whatever is passed.
    expect(auditActor({ ...run, mode: "quick", client: "claude-code" }).actualClient).toBeNull();
  });
});

describe("the actor of an audit", () => {
  const checks = [
    { id: "validation.tests", state: "pass" },
    { id: "docs.links", state: "running" },
  ];
  const run = (over: Record<string, unknown> = {}) => ({
    runId: "run-1",
    mode: "quick" as const,
    state: "running",
    commit: "a".repeat(40),
    current: true,
    checks,
    ...over,
  });

  test("a quick audit is this computer's checks, never an agent, in every state", () => {
    for (const state of ["planned", "running", "completed", "incomplete", "failed", "cancelled"]) {
      const a = auditActor(run({ state }));
      expect([state, a.kind, a.role, a.actualClient ?? null]).toEqual([state, "local-engine", "inspector", null]);
      expect(a.who).toBe("Checks on this computer · not AI");
    }
  });

  test.each([
    ["planned", "planned"],
    ["running", "active"],
    ["completed", "completed"],
    ["incomplete", "completed"],
    ["failed", "failed"],
    ["cancelled", "cancelled"],
    ["something-new", "unknown"],
  ])("run state %s → %s", (state, actor) => {
    expect(auditActor(run({ state })).state).toBe(actor);
  });

  test("a deep audit shows an agent only once the investigation was recorded as started", () => {
    const planned = auditActor(run({ mode: "deep", state: "planned", checks: [{ id: "deep.investigation", state: "pending" }] }));
    expect([planned.kind, planned.state]).toEqual(["local-engine", "planned"]);
    expect(planned.activityLabel).toMatch(/no agent launched/);
    const fixedFirst = auditActor(
      run({
        mode: "deep",
        checks: [
          { id: "validation.tests", state: "running" },
          { id: "deep.investigation", state: "pending" },
        ],
      }),
    );
    expect([fixedFirst.kind, fixedFirst.who]).toEqual(["local-engine", "Checks on this computer · the agent is not started"]);
    const going = auditActor(run({ mode: "deep", checks: [{ id: "deep.investigation", state: "running" }] }));
    expect([going.kind, going.who, going.activityLabel]).toEqual(["agent", "Agent · deep audit", "The agent's investigation is recorded as started"]);
    // An investigation that never ran (no isolation, not applicable, cancelled first) is not an agent.
    for (const state of ["pending", "not-checked", "not-applicable", "cancelled"]) {
      const never = auditActor(run({ mode: "deep", state: "completed", client: "claude-code", checks: [{ id: "deep.investigation", state }] }));
      expect([state, never.kind]).toEqual([state, "local-engine"]);
    }
  });

  test("no run is no audit, and a stop that was asked for is said", () => {
    expect(auditActor(null).state).toBe("idle");
    expect(auditActor(null, { mode: "deep" }).state).toBe("planned");
    expect(auditActor(run({ cancelRequested: true })).label.text).toBe("Stopping");
  });
});

describe("guardian, librarian, verifier and guide", () => {
  test("a rule that was not seen to run is not said to run; an unreadable one is unknown", () => {
    const of = (runs: boolean, standing: "base" | "other" | "missing" | "unreadable" = "base") =>
      ruleActor({ id: "r", name: "comforge.security.json", runs, standing, stands: standing === "other" ? "In this folder" : undefined });
    expect(of(true).label).toEqual({ text: "Seen to run", tone: "ok" });
    expect(of(false).label).toEqual({ text: "Not verified", tone: "neutral" });
    expect(of(true, "missing").state).toBe("unknown");
    expect(of(true, "unreadable").label.text).toBe("Not readable");
    // A file that is not known to be the base branch's is never said to be it, or to differ from it.
    expect(of(true, "other").activityLabel).toMatch(/not known to be the base branch's/);
    expect(of(true, "other").object?.detail).toBe("In this folder");
    expect(of(true).activityLabel).toBe("The rule as the base branch has it");
    for (const a of [of(true), of(false), ruleActor(null)]) expect([a.kind, a.role, a.expression]).toEqual(["local-engine", "guardian", "idle"]);
  });

  test("the librarian works only while a search runs, and finds only what was returned", () => {
    const of = (state: Parameters<typeof knowledgeActor>[0]["state"], hits?: number) =>
      knowledgeActor({ query: "validation", state, hits, commit: "b".repeat(40), method: "bm25" });
    expect([of("none").state, of("none").object]).toEqual(["idle", undefined]);
    expect(of("searching").state).toBe("active");
    expect(of("results", 2).label.text).toBe("2 found");
    expect(of("results", 2).object).toEqual({ kind: "source", label: "2 sources", detail: "bm25 · commit bbbbbbbbbbbb" });
    expect(of("results", 1).activityLabel).toBe("1 recorded source match");
    expect([of("empty").state, of("empty").label.text]).toEqual(["idle", "Nothing found"]);
    expect(of("failed").state).toBe("failed");
    for (const s of ["none", "searching", "results", "empty", "failed"] as const) expect(of(s).kind).toBe("local-engine");
  });

  test("nothing found is said only when every repository that was asked answered", () => {
    const of = (over: Partial<Parameters<typeof searchStateOf>[0]>) => searchStateOf({ searching: false, searched: true, hits: 0, answered: [true], ...over });
    expect(of({})).toBe("empty");
    expect(of({ answered: [true, false] })).toBe("failed");
    expect(of({ answered: [] })).toBe("failed");
    expect(of({ hits: 2, answered: [true, false] })).toBe("results");
    expect(of({ searched: false })).toBe("none");
    expect(of({ searching: true, searched: true, hits: 3 })).toBe("searching");
  });

  test("validated is said only where a verified head was recorded, and at that head", () => {
    const done = validationActor({ jobId: "j", state: "completed", verifiedHead: "c".repeat(40) });
    expect([done.state, done.label.text, done.object?.detail]).toEqual(["completed", "Validated", "commit cccccccccccc"]);
    const none = validationActor({ jobId: "j", state: "completed" });
    expect([none.state, none.label.text]).toEqual(["idle", "Not validated"]);
    expect(validationActor({ jobId: "j", state: "verifying", attempt: 1 }).state).toBe("verifying");
    expect(validationActor({ jobId: "j", state: "verifying" }, { stale: true }).state).toBe("stale");
  });

  test("what found a finding is a fixed check or an agent's report, with the finding's own assurance", () => {
    const of = (assurance: Parameters<typeof findingActor>[0]["assurance"]) => findingActor({ fingerprint: "f", assurance, check: "Focused tests" });
    expect([of("deterministic").kind, of("deterministic").who]).toEqual(["local-engine", "Checks on this computer · not AI"]);
    for (const a of ["confirmed", "agent-reported", "unverified"] as const) expect([a, of(a).kind]).toEqual([a, "agent"]);
    expect([of("unverified").state, of("unverified").label.tone]).toEqual(["unknown", "warn"]);
  });

  test("the guide is the window, never an agent; an unrecorded actor is neutral", () => {
    const g = guideActor({ id: "setup:choose", activity: "Choose a folder" });
    expect([g.kind, g.role, g.state, g.who]).toEqual(["guide", "neutral", "idle", "Studio · not AI"]);
    const u = unknownActor("x");
    expect([u.kind, u.role, u.state, u.expression, u.freshness]).toEqual(["unknown", "neutral", "unknown", "idle", "unknown"]);
  });
});

describe("the vocabulary", () => {
  test("every kind, role, state and object has words; every glyph is bundled; only a completion is green", () => {
    const bundled = (icon: string) => (ICONS as readonly string[]).includes(icon.replace("i-lucide-", ""));
    for (const [k, r] of Object.entries(ROLES)) expect([k, r.name.length > 0, r.does.length > 0, bundled(r.icon)]).toEqual([k, true, true, true]);
    for (const [k, v] of Object.entries(KINDS)) expect([k, v.name.length > 0, v.note.length > 0]).toEqual([k, true, true]);
    for (const [k, icon] of Object.entries(OBJECTS)) expect([k, bundled(icon)]).toEqual([k, true]);
    for (const [k, l] of Object.entries(STATES)) if (l.tone === "ok") expect(k).toBe("completed");
    for (const k of ["local-engine", "dispatcher", "guide"] as const) expect(KINDS[k].note).toMatch(/Not AI/);
  });

  test("six roles have six different glyphs and names: a role is never told by colour", () => {
    const six = ["builder", "inspector", "guardian", "librarian", "verifier", "coordinator"] as const;
    expect(new Set(six.map((r) => ROLES[r].icon)).size).toBe(6);
    expect(new Set(six.map((r) => ROLES[r].name)).size).toBe(6);
  });

  test("a face is lit, attentive or alarmed only for the states that are", () => {
    const table: Record<ActorState, string> = {
      idle: "idle",
      planned: "idle",
      queued: "idle",
      cancelled: "idle",
      stale: "idle",
      unknown: "idle",
      preparing: "working",
      active: "working",
      verifying: "working",
      delivering: "working",
      "waiting-input": "attentive",
      "waiting-approval": "attentive",
      blocked: "alarmed",
      failed: "alarmed",
      completed: "settled",
    };
    for (const [s, e] of Object.entries(table)) expect([s, expressionFor(s as ActorState)]).toEqual([s, e]);
  });
});

describe("motion", () => {
  const seen = (over: Partial<Seen> = {}): Seen => ({ stableId: "job:1:1", state: "active", freshness: "fresh", objectKey: "specification:x", ...over });

  test("nothing moves on first sight, a remount or a reconnect", () => {
    for (const state of Object.keys(STATES) as ActorState[]) expect([state, motionFor(null, seen({ state })).beat]).toEqual([state, "none"]);
  });

  test("the same record read again does not move, however often", () => {
    for (let i = 0; i < 50; i += 1) expect(motionFor(seen(), seen()).beat).toBe("none");
  });

  test("a state that rests is simply there, whatever came before", () => {
    for (const to of ["idle", "planned", "queued", "cancelled", "stale", "unknown"] as const)
      for (const from of Object.keys(STATES) as ActorState[])
        expect([from, to, motionFor(seen({ state: from }), seen({ state: to })).beat]).toEqual([from, to, "none"]);
  });

  test("a stale or unknown read does not move, into it or out of it", () => {
    expect(motionFor(seen(), seen({ state: "verifying", freshness: "stale" })).beat).toBe("none");
    expect(motionFor(seen({ freshness: "stale", state: "stale" }), seen({ state: "verifying", objectKey: "checks:x" })).beat).toBe("none");
    expect(motionFor(seen({ freshness: "unknown" }), seen({ state: "completed" })).beat).toBe("none");
  });

  test("a hidden window and a screen that is still loading play nothing", () => {
    const [a, b] = [seen(), seen({ state: "verifying", objectKey: "checks:x" })];
    expect(motionFor(a, b, { visible: false }).beat).toBe("none");
    expect(motionFor(a, b, { settling: true }).beat).toBe("none");
    expect(motionFor(a, b, { visible: true }).beat).toBe("arrival");
  });

  test.each([
    ["queued", "preparing", "context:c", "arrival", 520],
    ["preparing", "active", "specification:x", "arrival", 520],
    ["active", "verifying", "checks:x", "arrival", 520],
    ["verifying", "delivering", "pull-request:7", "arrival", 520],
    ["delivering", "completed", "pull-request:7", "state", 240],
    ["active", "waiting-input", "question:q", "arrival", 520],
    ["active", "blocked", "rule:r", "state", 240],
    ["verifying", "failed", "checks:x", "state", 240],
    ["active", "completed", "report:r", "arrival", 520],
  ] as const)("%s → %s: %s, %i ms", (from, to, key, beat, ms) => {
    const before = seen({ state: from, objectKey: from === "delivering" ? "pull-request:7" : "before:x" });
    const m = motionFor(before, seen({ state: to, objectKey: key }));
    expect([m.beat, m.ms]).toEqual([beat, ms]);
  });

  test("a stop never brings anything in: the face changes once", () => {
    for (const to of ["blocked", "failed"] as const)
      expect(motionFor(seen(), seen({ state: to, objectKey: "rule:new" }))).toEqual({ beat: "state", token: "--motion-base", ms: 240 });
  });

  test("another job in the same place is the person's move: nothing plays; a later attempt of the same job does", () => {
    expect(motionFor(seen({ stableId: "job:1:1" }), seen({ stableId: "job:2:1", state: "verifying", objectKey: "checks:x" })).beat).toBe("none");
    expect(motionFor(seen({ stableId: "audit:r1" }), seen({ stableId: "audit:r2", state: "completed", objectKey: "report:r" })).beat).toBe("none");
    const later = motionFor(seen({ stableId: "job:1:1", state: "failed" }), seen({ stableId: "job:1:2", state: "active", objectKey: "specification:y" }));
    expect(later.beat).toBe("arrival");
  });

  test("a burst ends on the last state: each step is judged against the one before it only", () => {
    const steps: Seen[] = [
      seen({ state: "queued", objectKey: "specification:x" }),
      seen({ state: "preparing", objectKey: "context:c" }),
      seen({ state: "active" }),
      seen({ state: "verifying", objectKey: "checks:x" }),
      seen({ state: "failed", objectKey: "checks:x" }),
    ];
    expect(steps.slice(1).map((s, i) => motionFor(steps[i] as Seen, s).beat)).toEqual(["arrival", "arrival", "arrival", "state"]);
    expect(motionFor(steps[4] as Seen, steps[4] as Seen).beat).toBe("none");
  });

  test("every duration is one of the shared tokens, and the longest is 520 ms", () => {
    for (const row of MOTION_CATALOGUE) {
      expect([0, 160, 240, 520]).toContain(row.motion.ms);
      expect(row.motion.ms === 0).toBe(row.motion.token === null);
      expect(row.reduced.length).toBeGreaterThan(0);
    }
    expect(MOTION_CATALOGUE.length).toBeGreaterThanOrEqual(12);
  });

  test("what is seen of an actor is its record's identity, state, freshness and object", () => {
    const a = jobActor(job({ state: "running", attempts: 1, agent: "codex" }), [attempt(1, "codex")]);
    expect(seenOf(a)).toEqual({ stableId: a.stableId, state: "active", freshness: "fresh", objectKey: `specification:${a.jobId}:1` });
  });
});

describe("handoffs and the summary", () => {
  test("a handoff is drawn only for the four the lifecycle records, and never from a stale read", () => {
    const of = (over: Partial<JobSummary>, stale = false) => {
      const j = job({ attempts: 1, agent: "codex", ...over });
      return handoffOf(jobActor(j, [attempt(1, "codex")], { stale }), j);
    };
    expect(of({ state: "running" })?.text).toBe("The dispatcher handed the specification to Codex");
    expect([of({ state: "verifying" })?.to.role, of({ state: "verifying" })?.text]).toEqual(["verifier", "Codex's changes are with validation"]);
    expect(of({ state: "delivering" })?.to.kind).toBe("dispatcher");
    expect(of({ state: "completed", pullRequest: 7, cleanup: waiting })?.to).toEqual({ role: "guardian", kind: "human", who: "You" });
    expect(of({ state: "completed", pullRequest: null })).toBeNull();
    for (const state of ["ready", "blocked", "failed", "cancelled", "uncertain", "awaiting_authorization"])
      expect([state, of({ state })]).toEqual([state, null]);
    expect(of({ state: "running" }, true)).toBeNull();
  });

  test("every entry is counted once, in the group its record puts it in, with who is in it", () => {
    const entry = (group: "needs-you" | "active" | "waiting" | "done", over: Partial<JobSummary>) => ({ group, actor: jobActor(job(over)) });
    const entries = [
      entry("needs-you", { jobId: "a", state: "awaiting_authorization" }),
      entry("active", { jobId: "b", state: "running", attempts: 1, agent: "codex" }),
      entry("active", { jobId: "c", state: "running", attempts: 1, agent: "codex" }),
      entry("active", { jobId: "d", state: "verifying", attempts: 1 }),
      entry("waiting", { jobId: "e", state: "ready", authorized: true }),
      entry("done", { jobId: "f", state: "completed", attempts: 1 }),
    ];
    const s = summarize(entries, ["needs-you", "active", "waiting", "done"] as const);
    expect(s.map((g) => [g.group, g.count])).toEqual([
      ["needs-you", 1],
      ["active", 3],
      ["waiting", 1],
      ["done", 1],
    ]);
    expect(s.reduce((n, g) => n + g.count, 0)).toBe(entries.length);
    expect(s[1]?.roles).toEqual([
      { role: "builder", kind: "agent", count: 2 },
      { role: "verifier", kind: "local-engine", count: 1 },
    ]);
    expect(summarize([], ["done"] as const)).toEqual([{ group: "done", count: 0, roles: [] }]);
  });
});
