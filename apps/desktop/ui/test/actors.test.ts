/**
 * Who acts, as what, in which recorded state (issue #227), as truth tables. A kind is never
 * guessed up: before a launch there is no agent, a quick audit is never one, a rule that is only
 * configured is not said to run. A state that rests does not move, and nothing moves on first
 * sight, on the same record read again, out of a stale read or in a hidden window.
 */
import { describe, expect, test } from "vitest";
import {
  type ActorKind,
  type ActorRole,
  type ActorState,
  auditActor,
  checkActor,
  expressionFor,
  guideActor,
  handoffOf,
  isObserved,
  jobActor,
  KINDS,
  knowledgeActor,
  MOTION_CATALOGUE,
  motionFor,
  OBJECTS,
  ROLES,
  ruleActor,
  type Seen,
  STATES,
  seenOf,
  summarize,
  unknownActor,
} from "../actors.ts";
import type { AttemptRecord } from "../execution.ts";
import { ICONS } from "../icon-names.ts";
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
    ["completed", { state: "completed", attempts: 1, agent: "codex", pullRequest: 7 }, [attempt(1, "codex")], "dispatcher", "coordinator", "completed"],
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
    ["failed after a launch", { state: "failed", attempts: 2, agent: "codex" }, [attempt(1, "codex"), attempt(2, "codex")], "agent", "builder", "failed"],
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
    const a = jobActor(job(over), attempts);
    expect([a.kind, a.role, a.state]).toEqual([kind, role, state]);
    expect(a.expression).toBe(expressionFor(state));
    expect(a.activityLabel.length).toBeGreaterThan(0);
    expect(a.source.length).toBeGreaterThan(0);
  });

  test("before a launch the runner is only configured, and nothing is an agent or observed", () => {
    for (const state of ["awaiting_authorization", "ready", "claimed", "preparing"]) {
      const a = jobActor(job({ state, authorized: true }), [], { configured: "claude-code" });
      expect([state, a.kind === "agent", a.clientSource, a.actualClient]).toEqual([state, false, "configured", "claude-code"]);
      expect(a.who).not.toMatch(/Claude Code/);
    }
    expect(isObserved(jobActor(job({ state: "ready", authorized: true })))).toBe(false);
    expect(jobActor(job({ state: "ready", authorized: true })).activityLabel).toMatch(/not launched/);
  });

  test("a runner that is only configured is never named as the one at work, even while the job runs", () => {
    const j = job({ state: "running", attempts: 1, agent: null });
    const a = jobActor(j, [], { configured: "claude-code" });
    expect([a.kind, a.who, a.clientSource]).toEqual(["agent", "Agent not recorded · attempt 1", "configured"]);
    expect(handoffOf(a, j)?.text).toBe("The dispatcher handed the specification to the agent");
  });

  test("a recorded runner is named with its attempt, model as approved, and a stable identity", () => {
    const j = job({ state: "running", attempts: 2, agent: "claude-code", profile: { client: "claude-code", modelId: "model-x" } });
    const a = jobActor(j, [attempt(1, "codex"), attempt(2, "claude-code", { endedAt: null })], { repositoryKey: "widgets" });
    expect(a.who).toBe("Claude Code · attempt 2");
    expect([a.clientSource, a.model, a.attemptId, a.jobId, a.repositoryKey]).toEqual(["recorded", "model-x", 2, j.jobId, "widgets"]);
    expect(a.stableId).toBe(`job:${j.jobId}:2`);
    expect(a.activityLabel).toBe("Revising, attempt 2");
    // Another attempt is another actor; the same one read again is the same.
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
      expect([state, a.state, a.expression, a.freshness, isObserved(a)]).toEqual([state, "stale", "idle", "stale", false]);
      expect(a.activityLabel).toMatch(/^Last read: /);
    }
    // What stopped, stopped: a failed read does not hide it.
    expect(jobActor(job({ state: "failed", attempts: 1 }), [attempt(1, "codex")], { stale: true }).state).toBe("failed");
    expect(jobActor(job({ state: "awaiting_authorization" }), [], { stale: true }).state).toBe("waiting-approval");
  });

  test("completed is not verified, approved or merged: the words say what was recorded", () => {
    const a = jobActor(job({ state: "completed", attempts: 1, pullRequest: 7 }), [attempt(1, "codex")]);
    expect(a.label.text).toBe("Job completed");
    expect(a.activityLabel).toBe("Delivered for your review · not merged");
    expect(a.object).toEqual({ kind: "pull-request", label: "Pull request #7", detail: "Open for review · not merged by Studio" });
    expect(`${a.label.text} ${a.activityLabel}`).not.toMatch(/\bverified\b|\bapproved\b|\bpassed\b/i);
  });

  test("an unknown delivery is never said to be sent again", () => {
    const a = jobActor(job({ state: "uncertain", attempts: 1 }), [attempt(1, "codex")]);
    expect(a.label.text).toBe("Outcome unknown");
    expect(a.activityLabel).toMatch(/nothing is sent again/);
    expect(a.expression).toBe("idle");
  });
});

describe("the actor of an audit", () => {
  const run = (over: Record<string, unknown> = {}) => ({
    runId: "run-1",
    mode: "quick" as const,
    state: "running",
    commit: "a".repeat(40),
    current: true,
    checks: [
      { id: "validation.tests", state: "pass" },
      { id: "docs.links", state: "running" },
    ],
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
    const going = auditActor(run({ mode: "deep", provider: "claude-code", checks: [{ id: "deep.investigation", state: "running" }] }));
    expect([going.kind, going.who, going.activityLabel]).toEqual(["agent", "Claude Code · deep audit", "Investigating the repository"]);
    // An investigation that never ran (no isolation, not applicable, cancelled first) is not an agent.
    for (const state of ["pending", "not-checked", "not-applicable", "cancelled"])
      expect([
        state,
        auditActor(run({ mode: "deep", state: "completed", provider: "claude-code", checks: [{ id: "deep.investigation", state }] })).kind,
      ]).toEqual([state, "local-engine"]);
    // The provider is named only as the plan names it: none recorded, none invented.
    expect(auditActor(run({ mode: "deep", checks: [{ id: "deep.investigation", state: "running" }] })).who).toBe("Agent · deep audit");
  });

  test("progress is a count of recorded checks, incomplete is not a success, and no run is no audit", () => {
    expect(auditActor(run()).object).toEqual({ kind: "checks", label: "1 of 2 checks recorded", detail: "commit aaaaaaaaaaaa" });
    const incomplete = auditActor(run({ state: "incomplete" }));
    expect([incomplete.label.text, incomplete.label.tone, incomplete.expression]).toEqual(["Incomplete", "warn", "settled"]);
    expect(auditActor(null).state).toBe("idle");
    expect(auditActor(null, { mode: "deep" }).state).toBe("planned");
    expect(auditActor(run({ cancelRequested: true })).label.text).toBe("Stopping");
  });

  test("a report of a commit the ref left is out of date: a running one rests", () => {
    const a = auditActor(run({ current: false }));
    expect([a.freshness, a.state, a.expression]).toEqual(["stale", "stale", "idle"]);
    expect(auditActor(run({ current: false, state: "completed" })).state).toBe("completed");
  });
});

describe("guardian, librarian, verifier and guide", () => {
  test("a configured rule is not said to run; an unreadable one is unknown", () => {
    const of = (enforced: "verified" | "configured" | "unknown", standing: "base" | "other" | "missing" | "unreadable" = "base") =>
      ruleActor({ id: "r", name: "Allowed commands", enforced, standing, stands: standing === "other" ? "In this folder" : undefined });
    expect(of("verified").label).toEqual({ text: "Known to run", tone: "ok" });
    expect(of("configured").label.text).toBe("Configured · not shown to run");
    expect(of("configured").label.tone).toBe("neutral");
    expect(of("unknown").label.text).toBe("Enforcement unknown");
    expect(of("verified", "missing").state).toBe("unknown");
    expect(of("verified", "unreadable").label.text).toBe("Not readable");
    // A file that is not known to be the base branch's is never said to be it, or to differ from it.
    expect(of("verified", "other").activityLabel).toMatch(/not known to be the base branch's/);
    expect(of("verified", "other").object?.detail).toBe("In this folder");
    expect(of("verified").activityLabel).toBe("The rule as the base branch has it");
    for (const a of [of("verified"), of("configured"), ruleActor(null)]) expect([a.kind, a.role, a.expression]).toEqual(["local-engine", "guardian", "idle"]);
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
    expect(of("unavailable").state).toBe("unknown");
    for (const s of ["none", "searching", "results", "empty", "failed", "unavailable"] as const) expect(of(s).kind).toBe("local-engine");
  });

  test.each([
    [{ passed: 3, failed: 0, skipped: 0, pending: 0, unknown: 0, complete: true }, "completed", "Checks passed"],
    [{ passed: 3, failed: 0, skipped: 1, pending: 0, unknown: 0, complete: true }, "completed", "Checks passed"],
    [{ passed: 3, failed: 1, skipped: 0, pending: 1, unknown: 0, complete: false }, "failed", "Checks failed"],
    [{ passed: 3, failed: 0, skipped: 0, pending: 1, unknown: 0, complete: false }, "verifying", "Checks pending"],
    [{ passed: 3, failed: 0, skipped: 0, pending: 0, unknown: 1, complete: true }, "unknown", "Not all checks known"],
    [{ passed: 3, failed: 0, skipped: 0, pending: 0, unknown: 0, complete: false }, "unknown", "Not all checks known"],
    [{ passed: 0, failed: 0, skipped: 0, pending: 0, unknown: 0, complete: true }, "idle", "No checks recorded"],
  ])("checks %o → %s", (counts, state, text) => {
    const a = checkActor({ id: "c", ...counts });
    expect([a.state, a.label.text, a.kind, a.role]).toEqual([state, text, "local-engine", "verifier"]);
  });
  test("skipped checks are said, never counted as passed", () => {
    const a = checkActor({ id: "c", passed: 3, failed: 0, skipped: 2, pending: 0, unknown: 0, complete: true });
    expect(a.activityLabel).toBe("Passed, 2 skipped");
    expect(a.object?.label).toBe("3 passed · 0 failed · 2 skipped");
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
    // Every kind that is not a coding agent says so.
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
  ] as const)("%s → %s: %s, %i ms", (from, to, objectKey, beat, ms) => {
    const before = seen({ state: from, objectKey: from === "delivering" ? "pull-request:7" : "before:x" });
    const m = motionFor(before, seen({ state: to, objectKey }));
    expect([m.beat, m.ms]).toEqual([beat, ms]);
  });

  test("a stop never brings anything in: the face changes once", () => {
    for (const to of ["blocked", "failed"] as const)
      expect(motionFor(seen(), seen({ state: to, objectKey: "rule:new" }))).toEqual({ beat: "state", token: "--motion-base", ms: 240 });
  });

  test("another job in the same place is the person's move: nothing plays; a later attempt of the same job does", () => {
    expect(motionFor(seen({ stableId: "job:1:1" }), seen({ stableId: "job:2:1", state: "verifying", objectKey: "checks:x" })).beat).toBe("none");
    expect(motionFor(seen({ stableId: "audit:r1" }), seen({ stableId: "audit:r2", state: "completed", objectKey: "report:r" })).beat).toBe("none");
    expect(motionFor(seen({ stableId: "job:1:1", state: "failed" }), seen({ stableId: "job:1:2", state: "active", objectKey: "specification:y" })).beat).toBe(
      "arrival",
    );
  });

  test("a burst ends on the last state: each step is judged against the one before it only", () => {
    const steps: Seen[] = [
      seen({ state: "queued", objectKey: "specification:x" }),
      seen({ state: "preparing", objectKey: "context:c" }),
      seen({ state: "active" }),
      seen({ state: "verifying", objectKey: "checks:x" }),
      seen({ state: "failed", objectKey: "checks:x" }),
    ];
    const beats = steps.slice(1).map((s, i) => motionFor(steps[i] as Seen, s).beat);
    expect(beats).toEqual(["arrival", "arrival", "arrival", "state"]);
    // A duplicate of the last one, and the same events out of order after it, add nothing.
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
    expect(seenOf(a)).toEqual({ stableId: a.stableId, state: "active", freshness: "fresh", objectKey: "specification:Specification #42 WIDGET-42" });
  });
});

describe("handoffs and the summary", () => {
  test("a handoff is drawn only for the four the lifecycle records, and never from a stale read", () => {
    const of = (over: Partial<JobSummary>, stale = false) => {
      const j = job({ attempts: 1, agent: "codex", ...over });
      return handoffOf(jobActor(j, [attempt(1, "codex")], { stale }), j);
    };
    expect(of({ state: "running" })?.text).toBe("The dispatcher handed the specification to Codex");
    expect(of({ state: "verifying" })?.to.role).toBe("verifier");
    expect(of({ state: "delivering" })?.to.kind).toBe("dispatcher");
    expect(of({ state: "completed", pullRequest: 7 })?.to).toEqual({ role: "guardian", kind: "human", who: "You" });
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
