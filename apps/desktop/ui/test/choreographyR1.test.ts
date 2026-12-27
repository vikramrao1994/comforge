/**
 * Revision R1 of issue #227: a handoff is drawn, with what was passed, where it stopped and what
 * comes next; and four things an actor may not claim. A job that was going on is not said to be
 * going on from a read that failed; a deep audit's agent is not shown before a launch is evidenced;
 * a window that was away plays nothing of what happened meanwhile; a face is a runner that was
 * recorded, never a state or a count. The later groups hold what three blinded readers and two
 * independent reviews found in the revision itself, each as the record that showed it.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";
import { auditActor, auditFlow, type HandoffRecord, handoffOf, ruleActor, ruleFlow, searchFlow } from "../actorSources.ts";
import { jobActor, shownStatus } from "../actors.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import ActorHandoff from "../components/ActorHandoff.vue";
import ActorScene from "../components/ActorScene.vue";
import StageLane from "../components/StageLane.vue";
import type { AttemptRecord } from "../execution.ts";
import { beats, hush, isQuiet, moved, readBegins, readEnded, watching } from "../motion.ts";
import { jobStatus } from "../presentation.ts";
import type { JobSummary } from "../types.ts";
import ui from "../ui.ts";
import { job } from "./fake.ts";

const plugins = { global: { plugins: [ui] } };
const at = "2026-12-26T10:00:00.000Z";
const attempt = (n: number, agent: string, over: Partial<AttemptRecord> = {}): AttemptRecord => ({
  n,
  agent,
  phase: "exited",
  startedAt: at,
  endedAt: at,
  ...over,
});
const flow = (over: Partial<JobSummary>, attempts: AttemptRecord[] = [], context = {}, record: HandoffRecord | null = null) => {
  const j = job({ jobId: "job-1", ...over });
  return handoffOf(jobActor(j, attempts, context), j, record);
};
const waiting = { state: "awaiting-merge" };
const show = (state: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};
/** One read of the records, as the store makes it: it begins, brings what it brings, and ends well. */
const read = (bring: () => void = () => undefined) => {
  readBegins();
  bring();
  readEnded();
};
/** A visible window that has been read twice since anything quieted it: what comes now is news. */
const calm = () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  read();
  read();
};
/** Something that has been on screen for longer than a load settles. */
const settled = () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  return () => clock.mockReturnValue(5000);
};
beforeEach(calm);
afterEach(() => {
  vi.restoreAllMocks();
  calm();
});

describe("a handoff, as the record has it", () => {
  type Row = [string, Partial<JobSummary>, AttemptRecord[], string, string, string, "done" | "stopped" | "planned", "forward" | "back"];
  const question = { requestId: "q", kind: "question", state: "pending" } as never;
  const permission = { requestId: "p", kind: "permission", state: "pending" } as never;
  const rows: Row[] = [
    ["an approval is asked of the person", { state: "awaiting_authorization" }, [], "dispatcher", "human", "plan", "done", "forward"],
    ["queued: the launch is only planned", { state: "ready", authorized: true }, [], "dispatcher", "agent", "specification", "planned", "forward"],
    ["preparing: still planned", { state: "preparing", authorized: true }, [], "dispatcher", "agent", "context", "planned", "forward"],
    [
      "running: the specification was handed over",
      { state: "running", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "dispatcher",
      "agent",
      "specification",
      "done",
      "forward",
    ],
    [
      "a question goes to the person",
      { state: "running", attempts: 1, agent: "codex", intervention: question },
      [],
      "agent",
      "human",
      "question",
      "done",
      "forward",
    ],
    [
      "a permission goes to the person",
      { state: "running", attempts: 1, agent: "codex", intervention: permission },
      [],
      "agent",
      "human",
      "rule",
      "done",
      "forward",
    ],
    [
      "verifying: the changes are with validation",
      { state: "verifying", attempts: 1, agent: "codex" },
      [],
      "agent",
      "local-engine",
      "changes",
      "done",
      "forward",
    ],
    [
      "delivering: the result is with the dispatcher",
      { state: "delivering", attempts: 1, agent: "codex" },
      [],
      "local-engine",
      "dispatcher",
      "checks",
      "done",
      "forward",
    ],
    [
      "delivered: the pull request is with the person",
      { state: "completed", attempts: 1, pullRequest: 7, cleanup: waiting },
      [],
      "dispatcher",
      "human",
      "pull-request",
      "done",
      "forward",
    ],
    [
      "a launch check stopped it before any agent",
      { state: "blocked", reason: "preflight-failed", attempts: 0 },
      [],
      "dispatcher",
      "agent",
      "specification",
      "stopped",
      "forward",
    ],
    [
      "blocked at validation: no verdict on the work (R2)",
      { state: "blocked", reason: "verify-failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "agent",
      "local-engine",
      "changes",
      "stopped",
      "forward",
    ],
    [
      "validation failed: nothing went on to delivery",
      { state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "local-engine",
      "dispatcher",
      "checks",
      "stopped",
      "forward",
    ],
    [
      "failed checks went back as a follow-up",
      { state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } },
      [],
      "unknown",
      "agent",
      "context",
      "done",
      "back",
    ],
    [
      "a review went back as a follow-up",
      { state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 2, trigger: "review", evidence: [] } },
      [],
      "human",
      "agent",
      "context",
      "done",
      "back",
    ],
    [
      "continued by the person",
      { state: "blocked", attempts: 1, manual: { state: "active", takenAt: at, head: "a".repeat(40), returnedAt: null } },
      [],
      "dispatcher",
      "human",
      "context",
      "done",
      "forward",
    ],
  ];
  test.each(rows)("%s", (_name, over, attempts, from, to, object, status, way) => {
    const h = flow(over, attempts);
    expect([h?.from.kind, h?.to.kind, h?.object.kind, h?.status, h?.way]).toEqual([from, to, object, status, way]);
    expect(h?.text.length).toBeGreaterThan(0);
    // What stopped has a named boundary; what was passed on has none.
    expect(!!h?.boundary).toBe(status === "stopped");
  });

  test("no handoff where the record has none: a failure that is not validation's, a cancellation, a merge, an unknown outcome", () => {
    expect(flow({ state: "failed", attempts: 1, agent: "codex" }, [attempt(1, "codex", { outcome: { status: "failed" } })])).toBeNull();
    expect(flow({ state: "cancelled" })).toBeNull();
    expect(flow({ state: "uncertain", attempts: 1 })).toBeNull();
    expect(flow({ state: "completed", attempts: 1, pullRequest: 7, cleanup: "cleaned" })).toBeNull();
    expect(flow({ state: "completed", attempts: 1, pullRequest: null })).toBeNull();
    expect(flow({ state: "running", attempts: 1, agent: "codex", cancelRequested: true })).toBeNull();
    expect(flow({ state: "running", attempts: 0, agent: null })).toBeNull();
    expect(flow({ state: "verifying", attempts: 0, agent: null })).toBeNull();
    expect(flow({ state: "teleporting" })).toBeNull();
  });

  test("an end is a recorded runner's face only where the record names the runner", () => {
    const named = flow({ state: "running", attempts: 1, agent: "codex" });
    expect([named?.to.who, named?.to.client]).toEqual(["Codex", "codex"]);
    const unnamed = flow({ state: "running", attempts: 1, agent: null }, [], { configured: "claude-code" });
    expect([unnamed?.to.who, unnamed?.to.client]).toEqual(["the agent", null]);
    // A launch that is only planned never borrows the configured runner.
    const planned = flow({ state: "ready", authorized: true }, [], { configured: "claude-code" });
    expect([planned?.to.who, planned?.to.client, planned?.text]).toEqual(["the agent", null, "Next: the dispatcher starts an agent with the specification"]);
  });

  test("the same record read again is the same handoff; a later attempt is another", () => {
    const a = flow({ state: "running", attempts: 1, agent: "codex" });
    expect(flow({ state: "running", attempts: 1, agent: "codex" })?.id).toBe(a?.id);
    expect(flow({ state: "running", attempts: 2, agent: "codex" })?.id).not.toBe(a?.id);
    expect(flow({ state: "verifying", attempts: 1, agent: "codex" })?.id).not.toBe(a?.id);
  });

  test("a search's outcome and a quick audit's single part", () => {
    expect(searchFlow({ query: "q", state: "results", hits: 2 })?.status).toBe("done");
    expect(searchFlow({ query: "q", state: "failed" })?.boundary?.label).toBe("Search failed");
    expect(searchFlow({ query: "q", state: "empty" })?.boundary?.label).toBe("Nothing found");
    expect([searchFlow({ query: "q", state: "none" }), searchFlow({ query: "q", state: "searching" })]).toEqual([null, null]);
    const quick = { runId: "r", mode: "quick" as const, state: "running", commit: "a", current: true, checks: [] };
    expect(auditFlow(quick, auditActor(quick))).toBeNull();
  });
});

describe("what the second review of truthfulness found", () => {
  test("a blocked job is drawn as stopped only where the record says where: not for a limit, a moved head, a cancellation or a refused retry", () => {
    for (const reason of ["agent-usage-limit", "head-moved", "agent-cancelled", "agent-unavailable", "agent-blocked", null]) {
      const h = flow({ state: "blocked", reason, attempts: 1, agent: "codex", launches: { used: 1, authorized: 2, remaining: 1 } }, [attempt(1, "codex")]);
      expect([reason, h]).toEqual([reason, null]);
    }
    // Blocked at validation is no verdict (R2): a verdict makes a job "failed".
    const refused = flow({ state: "blocked", reason: "verify-failed", attempts: 1, agent: "codex" }, [attempt(1, "codex")]);
    expect([refused?.from.who, refused?.to.who, refused?.boundary?.label, refused?.text]).toEqual([
      "Codex",
      "Validation",
      "Not validated",
      "Stopped at validation, without a verdict on the work",
    ]);
    expect(refused?.text).not.toMatch(/did not reach validation|nothing went on to validation/);
  });

  test("a review that went back is a reviewer's, not said to be the person's; GitHub's checks are neither this computer's nor the dispatcher's", () => {
    const review = flow({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 2, trigger: "review", evidence: [] } });
    expect([review?.from.who, review?.from.kind]).toEqual(["A reviewer", "human"]);
    const ci = flow({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } });
    expect([ci?.from.who, ci?.from.kind, ci?.text]).toEqual(["GitHub's checks", "unknown", "Failed checks went back to Codex as follow-up round 1"]);
    const tile = mount(ActorHandoff, { props: { handoff: ci as never }, ...plugins }).get('.flow-end[data-end="from"]');
    expect([tile.get(".actor-avatar").attributes("data-kind"), tile.find(".agent-avatar").exists()]).toEqual(["unknown", false]);
  });

  test("changes that the person returned are the person's, also when validation then failed or refused them", () => {
    const manual = { state: "returned" as const, takenAt: at, head: "a".repeat(40), returnedAt: at };
    const verifying = flow(
      { state: "verifying", attempts: 1, agent: "claude-code", manual },
      [],
      {},
      { attempts: [{ n: 1, startedAt: "2026-01-01T00:00:00.000Z" }] },
    );
    expect([verifying?.from.kind, verifying?.object.label, verifying?.text]).toEqual(["human", "Your changes", "The changes you returned are with validation"]);
    const read = { attempts: [{ n: 1, startedAt: "2026-01-01T00:00:00.000Z" }] };
    const failed = flow({ state: "failed", reason: "verify-failed", attempts: 1, agent: "claude-code", manual }, [], {}, read);
    expect([failed?.object.label, failed?.from.who]).toEqual(["Result for your changes", "Validation"]);
    const held = flow({ state: "blocked", reason: "verify-failed", attempts: 1, agent: "claude-code", manual }, [], {}, read);
    expect([held?.object.label, held?.from.who, held?.boundary?.label]).toEqual(["Your changes", "You", "Not validated"]);
    for (const h of [failed, held]) expect(h?.text).not.toMatch(/Claude Code/);
  });

  test("a revision is handed over as a revision, and a retry is not called one", () => {
    expect(flow({ state: "running", attempts: 1, agent: "codex", kind: "revision" })?.text).toBe("The dispatcher started Codex with the revision");
    expect(flow({ state: "running", attempts: 2, agent: "codex" })?.text).toBe("The dispatcher started Codex with the specification");
    expect(jobActor(job({ state: "running", attempts: 2, agent: "codex" })).activityLabel).toBe("Implementing the specification, attempt 2");
    expect(jobActor(job({ state: "running", attempts: 1, agent: "codex", kind: "revision" })).activityLabel).toBe("Revising the change");
  });

  test("a rule that a command names is configured to run, not recorded as run; one that nothing names is not verified", () => {
    const rule = { id: "r", name: "Rule", standing: "base" as const };
    const named = ruleFlow({ ...rule, runs: true }, 'The validation command "security" runs it.');
    expect([named.status, named.boundary, named.text]).toEqual([
      "planned",
      null,
      'Declared: a rule. Configured to run: The validation command "security" runs it.',
    ]);
    expect(named.proof).toContain("No run is recorded here");
    const none = ruleFlow({ ...rule, runs: false }, "Not seen.");
    expect([none.status, none.boundary?.label]).toEqual(["stopped", "No run seen"]);
    expect(ruleActor({ ...rule, runs: true }).label).toEqual({ text: "Named by a command", tone: "info" });
  });

  test("a reason is drawn bounded, and a malformed record draws nothing instead of nonsense", () => {
    const long = flow({ state: "blocked", reason: `preflight-${"x".repeat(2000)}`, attempts: 0 });
    expect(long?.boundary?.detail?.length).toBe(80);
    expect(flow({ state: "completed", attempts: 1, pullRequest: {} as never, cleanup: waiting })).toBeNull();
    expect(flow({ state: "running", attempts: 1, agent: "codex", followUpOf: "x" as never })).toBeNull();
    const broken = { ...job({ state: "running" }), attempts: "many", agent: 7, launches: "x", followUpOf: 3 } as unknown as JobSummary;
    expect(() => handoffOf(jobActor(broken), broken)).not.toThrow();
    const none = { jobId: "j" } as unknown as JobSummary;
    expect([jobActor(none).kind, handoffOf(jobActor(none), none)]).toEqual(["unknown", null]);
  });
});

describe("a job from a read that failed", () => {
  test("what was going on is not said to be going on: the tag is 'Out of date' and the sentence says when it was last read", () => {
    for (const state of ["ready", "claimed", "preparing", "running", "verifying", "delivering"]) {
      const j = job({ state, attempts: 1, agent: "codex", authorized: true });
      const s = shownStatus(j, jobStatus(j), { stale: true, at: "10:04 AM" });
      expect([state, s.label.text, s.label.tone, s.label.state]).toEqual([state, "Out of date", "warn", "stale"]);
      expect(s.headline).toMatch(/^Last read at 10:04 AM: .+ It may have moved on since\.$/);
      expect(shownStatus(j, jobStatus(j), { stale: false })).toEqual(jobStatus(j));
    }
  });

  test("what had stopped, finished or waits for the person is still that", () => {
    for (const over of [
      { state: "blocked", reason: "x", attempts: 1 },
      { state: "failed", attempts: 1 },
      { state: "completed", attempts: 1 },
      { state: "awaiting_authorization" },
      { state: "cancelled" },
      { state: "uncertain", attempts: 1 },
    ]) {
      const j = job(over);
      expect([over.state, shownStatus(j, jobStatus(j), { stale: true })]).toEqual([over.state, jobStatus(j)]);
    }
    const asked = job({ state: "running", attempts: 1, intervention: { requestId: "q", kind: "question", state: "pending" } as never });
    expect(shownStatus(asked, jobStatus(asked), { stale: true })).toEqual(jobStatus(asked));
  });

  test("the last handoff stays where it was, marked as last read: nothing of it says 'running', and it does not move", async () => {
    const leave = settled();
    const j = job({ jobId: "job-1", state: "running", attempts: 1, agent: "codex" });
    const fresh = jobActor(j, [attempt(1, "codex")]);
    const stale = jobActor(j, [attempt(1, "codex")], { stale: true });
    const last = handoffOf(stale, j);
    expect([stale.label.text, last?.lastRead, last?.status, last?.id]).toEqual(["Out of date", true, "done", handoffOf(fresh, j)?.id]);
    expect(last?.text).toBe("As last read: the dispatcher started Codex with the specification");
    const w = mount(ActorScene, { props: { actor: fresh, handoff: handoffOf(fresh, j), tag: true }, ...plugins, attachTo: document.body });
    leave();
    const packet = w.find(".flow-packet").element;
    await w.setProps({ actor: stale, handoff: last });
    // The same thing, in the same place: no page jump, and nothing arrives.
    expect(w.find(".flow-packet").element).toBe(packet);
    expect(w.find(".actor-flow").attributes("data-last-read")).toBe("true");
    expect(w.text()).not.toMatch(/Running|is working/);
    expect(w.find(".agent-avatar").attributes("data-active")).toBeUndefined();
    w.unmount();
  });
});

describe("a deep audit before a launch is evidenced", () => {
  const run = (investigation: string, over: Record<string, unknown> = {}) => ({
    runId: "r",
    mode: "deep" as const,
    state: "running",
    commit: "a".repeat(40),
    current: true,
    checks: [
      { id: "validation.tests", state: "pass" },
      { id: "deep.investigation", state: investigation },
    ],
    ...over,
  });
  // The engine writes the client it chose into the report before any process exists, also when the
  // agent could not be started: a client is no evidence. Only a result of the investigation is.
  test.each([
    ["pending", "running", null, "local-engine"],
    ["running", "running", null, "local-engine"],
    ["running", "running", "claude-code", "local-engine"],
    ["not-checked", "completed", "claude-code", "local-engine"],
    ["not-applicable", "completed", null, "local-engine"],
    ["cancelled", "cancelled", "claude-code", "local-engine"],
    ["failed", "incomplete", "claude-code", "local-engine"],
    ["failed", "failed", null, "local-engine"],
    ["incomplete", "incomplete", "claude-code", "local-engine"],
    ["pass", "completed", null, "agent"],
    ["findings", "completed", "claude-code", "agent"],
  ])("investigation %s, run %s, report client %s → %s", (investigation, state, client, kind) => {
    const actor = auditActor(run(investigation, { state, client }));
    expect(actor.kind).toBe(kind);
    if (kind !== "agent") expect([actor.actualClient, actor.who.includes("Claude Code")]).toEqual([null, false]);
  });

  test("a spawn that failed, with the client the engine wrote: no agent, no name, a boundary", () => {
    const facts = run("failed", { state: "incomplete", client: "claude-code" });
    const actor = auditActor(facts);
    expect([actor.kind, actor.who, actor.clientSource]).toEqual(["local-engine", "Checks on this computer · the agent is not started", "none"]);
    const f = auditFlow(facts, actor);
    expect([f?.status, f?.boundary?.label, f?.to.client, f?.text]).toEqual([
      "stopped",
      "Failed",
      null,
      "The investigation failed. Whether an agent ran is not recorded",
    ]);
    const w = mount(ActorHandoff, { props: { handoff: f as never }, ...plugins });
    expect(w.find(".agent-avatar").exists()).toBe(false);
  });

  test("'running' is not a launch: the copy stays with the checks, and the agent is not confirmed", () => {
    const facts = run("running");
    const actor = auditActor(facts);
    expect([actor.kind, actor.who]).toEqual(["local-engine", "Checks on this computer · not AI"]);
    expect(actor.activityLabel).toBe("The investigation is recorded as started · the agent's launch is not confirmed");
    const f = auditFlow(facts, actor);
    expect([f?.status, f?.to.kind, f?.to.client]).toEqual(["unproven", "agent", null]);
    const w = mount(ActorHandoff, { props: { handoff: f as never }, ...plugins });
    expect(w.find(".agent-avatar").exists()).toBe(false);
    expect(w.text()).toContain("not confirmed");
  });

  test("an observed launch is an agent, named only as the report names it", () => {
    const facts = run("findings", { state: "completed", client: "claude-code" });
    const actor = auditActor(facts);
    expect([actor.kind, actor.who]).toEqual(["agent", "Claude Code · deep audit"]);
    expect(auditFlow(facts, actor)?.status).toBe("done");
    expect(auditActor(run("pass", { state: "completed" })).who).toBe("Agent · deep audit");
  });
});

describe("a face is a runner that was recorded", () => {
  const avatar = (over: Partial<JobSummary>, context = {}) =>
    mount(ActorAvatar, { props: { actor: jobActor(job({ jobId: "job-1", ...over }), [], context), size: 44 }, ...plugins });
  test("a running job whose record names no runner has no face, whatever is configured and however many attempts were counted", () => {
    for (const attempts of [1, 2, 5]) {
      const w = avatar({ state: "running", attempts, agent: null }, { configured: "claude-code" });
      expect([attempts, w.find(".agent-avatar").exists(), w.find(".actor-tile").exists(), w.attributes("data-unnamed")]).toEqual([
        attempts,
        false,
        true,
        "true",
      ]);
      expect(w.find(".actor-role").exists()).toBe(false);
    }
    expect(jobActor(job({ state: "running", attempts: 1, agent: null })).who).toBe("An agent, its runner not recorded · attempt 1");
  });
  test("a recorded runner has its face, its accent and its role at its side", () => {
    const w = avatar({ state: "running", attempts: 1, agent: "codex" });
    expect([w.find(".agent-avatar").attributes("data-variant"), w.find(".actor-role").exists(), w.find(".agent-avatar").attributes("data-active")]).toEqual([
      "codex",
      true,
      "true",
    ]);
  });
  test("an end of a handoff without a recorded runner is a tile", () => {
    const of = (agent: string | null) => mount(ActorHandoff, { props: { handoff: flow({ state: "running", attempts: 1, agent }) as never }, ...plugins });
    expect(of(null).find(".agent-avatar").exists()).toBe(false);
    expect(of("codex").find(".agent-avatar").attributes("data-variant")).toBe("codex");
  });
});

describe("what three blinded readers found in the revision", () => {
  test("a job the person took over is 'Continued by you', not 'Blocked'", () => {
    const j = job({ state: "blocked", attempts: 1, manual: { state: "active", takenAt: at, head: "a".repeat(40), returnedAt: null } });
    expect(shownStatus(j, jobStatus(j)).label).toEqual({ text: "Continued by you", tone: "info" });
    const held = job({ state: "blocked", attempts: 1 });
    expect(shownStatus(held, jobStatus(held)).label.text).not.toBe("Continued by you");
  });
  test("an approval says on the line itself that nothing was launched", () => {
    const h = flow({ state: "awaiting_authorization" });
    expect([h?.object.label, h?.text]).toEqual(["Approval request · nothing launched", "The dispatcher asks for your approval. Nothing has been launched"]);
  });
  test("the scene does not draw its actor twice: where it is an end of the handoff, the line draws it", () => {
    const j = job({ jobId: "job-1", state: "running", attempts: 1, agent: "codex" });
    const actor = jobActor(j);
    const lined = mount(ActorScene, { props: { actor, handoff: handoffOf(actor, j) }, ...plugins });
    expect([lined.attributes("data-lined"), lined.findAll(".agent-avatar").length, lined.find(".flow-end[data-focus]").attributes("data-end")]).toEqual([
      "to",
      1,
      "to",
    ]);
    // Validation that failed is the source of what did not go on: it is on the line too.
    const f = job({ jobId: "job-1", state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" });
    const verifier = jobActor(f);
    const failed = mount(ActorScene, { props: { actor: verifier, handoff: handoffOf(verifier, f) }, ...plugins });
    expect([failed.attributes("data-lined"), failed.find(".flow-boundary").text()]).toEqual(["from", "Failed"]);
    // The checks that stopped a launch are neither end: they are the boundary, and no third tile (R2).
    const b = job({ jobId: "job-1", state: "blocked", reason: "preflight-failed", attempts: 0 });
    const guard = jobActor(b);
    const own = mount(ActorScene, { props: { actor: guard, handoff: handoffOf(guard, b) }, ...plugins });
    expect([
      own.attributes("data-lined"),
      own.findAll(".actor-avatar").length,
      own.find(".flow-boundary").text(),
      own.text().includes("Checks on this computer"),
    ]).toEqual(["none", 2, "Launch check", true]);
  });
});

describe("the handoff, drawn", () => {
  const h = (over: Partial<JobSummary>) => flow(over) as NonNullable<ReturnType<typeof flow>>;
  test("both ends, the thing passed and the sentence are words", () => {
    const w = mount(ActorHandoff, { props: { handoff: h({ state: "running", attempts: 1, agent: "codex" }) }, ...plugins });
    expect(w.findAll(".flow-end").map((e) => e.text())).toEqual(["Dispatcher", "Codex"]);
    expect(w.find(".flow-packet").text()).toBe("Specification #42 WIDGET-42");
    expect(w.find(".flow-text").text()).toBe("The dispatcher started Codex with the specification");
    expect([w.attributes("data-status"), w.attributes("data-way")]).toEqual(["done", "forward"]);
  });
  test("it is said once to assistive technology: the drawing is hidden, the sentence is not, and nothing in it takes the focus", () => {
    const w = mount(ActorHandoff, {
      props: { handoff: h({ state: "blocked", reason: "preflight-failed", attempts: 0, preflight: { check: "validation-commands" } }), compact: true },
      ...plugins,
    });
    expect(w.findAll(".flow-end").map((e) => e.attributes("aria-hidden"))).toEqual(["true", "true"]);
    expect(w.find(".flow-track").attributes("aria-hidden")).toBe("true");
    expect([w.find(".flow-text").attributes("aria-hidden"), w.find(".flow-text").text()]).toEqual([
      undefined,
      "Stopped at a launch check (validation-commands)",
    ]);
    expect(w.findAll("button, a, input, [tabindex]").length).toBe(0);
  });
  test("what was stopped shows its boundary by name and a receiver that was not reached", () => {
    const w = mount(ActorHandoff, {
      props: { handoff: h({ state: "blocked", reason: "preflight-failed", attempts: 0, preflight: { check: "validation-commands" } }) },
      ...plugins,
    });
    expect(w.attributes("data-status")).toBe("stopped");
    expect(w.find(".flow-boundary").text()).toBe("Launch check");
    expect(w.findAll(".flow-end")[1]?.text()).toBe("the agent · not reached");
    expect(w.findAll(".flow-end")[1]?.attributes("data-unreached")).toBe("true");
    expect(w.find(".agent-avatar").exists()).toBe(false);
  });
  test("a planned handoff has no boundary and a receiver not reached; a return is marked on the thing itself", () => {
    const planned = mount(ActorHandoff, { props: { handoff: h({ state: "ready", authorized: true }) }, ...plugins });
    expect([planned.attributes("data-status"), planned.find(".flow-boundary").exists()]).toEqual(["planned", false]);
    const back = mount(ActorHandoff, {
      props: { handoff: h({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } }) },
      ...plugins,
    });
    expect(back.attributes("data-way")).toBe("back");
    expect(back.attributes("data-verb")).toBe("return");
  });
  test("compact keeps the sentence for assistive technology only, and what matters is on the line", () => {
    const w = mount(ActorHandoff, { props: { handoff: h({ state: "awaiting_authorization" }), compact: true }, ...plugins });
    expect(w.find(".flow-words").classes()).toContain("sr-only");
    expect(w.find(".flow-packet").text()).toBe("Approval request · nothing launched");
  });
});

describe("quiet: what comes now is not news", () => {
  test("a key moves only when it changed under the person's eyes: not on the first look, not read again", () => {
    const leave = settled();
    const key = ref<string | null>("a");
    const changed = moved(() => key.value);
    leave();
    expect(changed.value).toBe(false);
    key.value = "a";
    expect(changed.value).toBe(false);
    key.value = "b";
    expect(changed.value).toBe(true);
    key.value = null;
    expect(changed.value).toBe(false);
  });

  test("while a screen is still loading nothing moves", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const key = ref("a");
    const changed = moved(() => key.value);
    clock.mockReturnValue(400);
    key.value = "b";
    expect(changed.value).toBe(false);
  });

  test("a hidden window is quiet; on its return the first read is drawn quietly, and the read after it is news", () => {
    const leave = settled();
    const key = ref("a");
    const changed = moved(() => key.value);
    leave();
    show("hidden");
    expect([isQuiet(), document.documentElement.hasAttribute("data-quiet")]).toEqual([true, true]);
    read(() => {
      key.value = "b";
    });
    expect(changed.value).toBe(false);
    show("visible");
    expect(isQuiet()).toBe(true);
    // Nothing was read while it was away: what the first read brings happened meanwhile.
    read(() => {
      key.value = "c";
    });
    expect([changed.value, isQuiet()]).toEqual([false, true]);
    // The next read is news of now, and the window is not quiet any more.
    read(() => {
      key.value = "d";
    });
    expect([changed.value, isQuiet(), document.documentElement.hasAttribute("data-quiet")]).toEqual([true, false, false]);
  });

  test("a return, then a read that brings the same record, then a real change: the change is shown", () => {
    const leave = settled();
    const key = ref("a");
    const changed = moved(() => key.value);
    leave();
    show("hidden");
    show("visible");
    read();
    expect(changed.value).toBe(false);
    read(() => {
      key.value = "b";
    });
    expect(changed.value).toBe(true);
  });

  test("a visibility event without a change, and two returns in a row, quiet one read and no more", () => {
    const leave = settled();
    const key = ref("a");
    const changed = moved(() => key.value);
    leave();
    show("visible");
    show("visible");
    read();
    read(() => {
      key.value = "b";
    });
    expect(changed.value).toBe(true);
  });

  test("the first good read after a failed one is quiet, by the same rule", () => {
    const leave = settled();
    const of = (over: Partial<JobSummary>, context = {}) => jobActor(job({ jobId: "job-1", ...over }), [], context);
    const actor = ref(of({ state: "running", attempts: 1, agent: "codex" }));
    const { beat, said } = beats(() => actor.value);
    leave();
    read(() => {
      actor.value = of({ state: "running", attempts: 1, agent: "codex" }, { stale: true });
    });
    expect(beat.value.beat).toBe("none");
    // As the store does: the read that works again quiets the window before it brings anything.
    readBegins();
    hush();
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    readEnded();
    expect([beat.value.beat, said.value, isQuiet()]).toEqual(["none", "", true]);
    read(() => {
      actor.value = of({ state: "delivering", attempts: 1, agent: "codex", pullRequest: 7 });
    });
    expect([beat.value.beat, isQuiet()]).toEqual(["arrival", false]);
  });

  test("a burst ends on the last record: each change is one look, and a repeat is not a look at all", () => {
    const leave = settled();
    const key = ref("a");
    const looks: (string | null)[] = [];
    const changed = moved(() => {
      looks.push(key.value);
      return key.value;
    });
    leave();
    const seen: boolean[] = [];
    let before = looks.length;
    const news: boolean[] = [];
    for (const k of ["b", "b", "c", "b", "d", "d"]) {
      key.value = k;
      seen.push(changed.value);
      news.push(looks.length > before);
      before = looks.length;
    }
    // b, c, b and d are changes; the two repeats do not even reach the watcher.
    expect(news).toEqual([true, false, true, true, true, false]);
    expect(seen.every(Boolean)).toBe(true);
    expect(key.value).toBe("d");
    expect(watching()()).toBe(false);
  });

  test("the thing passed travels only for a handoff that a record brought, and keeps its element when read again", async () => {
    const leave = settled();
    const first = flow({ state: "running", attempts: 1, agent: "codex" }) as never;
    const w = mount(ActorHandoff, { props: { handoff: first }, ...plugins, attachTo: document.body });
    leave();
    const packet = w.find(".flow-packet").element;
    await w.setProps({ handoff: flow({ state: "running", attempts: 1, agent: "codex" }) as never });
    expect(w.find(".flow-packet").element).toBe(packet);
    await w.setProps({ handoff: flow({ state: "verifying", attempts: 1, agent: "codex" }) as never });
    await nextTick();
    expect(w.find(".flow-packet").element).not.toBe(packet);
    expect(w.find(".flow-packet").text()).toBe("Changes");
    w.unmount();
  });

  test("the stage a job is at comes from the stage before, from the one after when a failure sent it back, and from nowhere on a first look", async () => {
    const leave = settled();
    const items = ["specification", "agent", "verification", "delivery"].map((id) => ({
      id,
      short: id,
      icon: "i-lucide-circle",
      state: "pending",
      status: "Waiting",
    }));
    const w = mount(StageLane, {
      props: { items, selected: "agent", label: "Stages", idPrefix: "s", panelId: "p", at: "agent" },
      ...plugins,
      attachTo: document.body,
    });
    leave();
    expect(w.findAll(".lane-packet").length).toBe(1);
    await w.setProps({ at: "verification" });
    expect([w.find(".lane-item[data-at] .lane-name").text(), w.find(".lane-packet").attributes("data-way")]).toEqual(["verification", "forward"]);
    await w.setProps({ at: "agent" });
    expect([w.find(".lane-item[data-at] .lane-name").text(), w.find(".lane-packet").attributes("data-way")]).toEqual(["agent", "back"]);
    // A lane that is not one job's has no place to mark.
    const queue = mount(StageLane, { props: { items, selected: "agent", label: "Stages", idPrefix: "q", panelId: "p" }, ...plugins });
    expect(queue.findAll(".lane-packet").length).toBe(0);
    w.unmount();
  });
});

describe("through the window itself", () => {
  const open = async (state: Record<string, unknown> = {}) => {
    const { default: App } = await import("../App.vue");
    const { fakeBridge } = await import("./fake.ts");
    const { useBridge, useDispatcher } = await import("../store.ts");
    const pinia = createPinia();
    setActivePinia(pinia);
    const bridge = fakeBridge({ engine: { cli: "0.29.0", dispatch: "0.9.0" }, ...state });
    useBridge(bridge);
    const w = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    for (let i = 0; i < 4; i += 1) await flushPromises();
    return { w, store: useDispatcher(), bridge };
  };

  test("the knowledge outcome stays with the search that ran while other words are typed", async () => {
    const { w, store } = await open();
    store.go({ name: "knowledge", query: "retries" });
    for (let i = 0; i < 12; i += 1) await flushPromises();
    expect(w.find(".actor-flow .flow-text").text()).toContain("for “retries”");
    expect(w.find(".actor-flow").attributes("data-status")).toBe("done");
    await w.find("#knowledge-q").setValue("payments");
    await flushPromises();
    expect(w.find(".actor-flow .flow-text").text()).toContain("for “retries”");
    expect(w.find(".actor-flow .flow-text").text()).not.toContain("payments");
    w.unmount();
  });

  test("one at a time, from a read that failed: a job that no longer needs the person is not said to be working", async () => {
    const { w, store } = await open({ jobs: [job({ jobId: "job-run", state: "running", attempts: 1, authorized: true, agent: "codex" })] });
    const running = store.jobs.find((j) => j.state === "running");
    expect(running).toBeTruthy();
    await import("../components/InboxFocus.vue");
    store.go({ name: "inbox" });
    store.focusJob = running?.jobId ?? null;
    store.stale = true;
    for (let i = 0; i < 10; i += 1) await flushPromises();
    const frame = w.find(".focus-frame");
    expect(frame.exists()).toBe(true);
    expect(frame.text()).toContain("Last read");
    expect(frame.text()).not.toContain("The agent is working.");
    expect(frame.text()).toContain("From the last read that worked");
    w.unmount();
  });

  test("the overview, from a read that failed: no count of what 'is working', and 'in progress' is said as last read", async () => {
    const { w, store } = await open();
    store.stale = true;
    for (let i = 0; i < 4; i += 1) await flushPromises();
    expect(w.find(".actor-summary").exists()).toBe(false);
    const heading = w.find("#in-progress");
    if (heading.exists()) expect(heading.text()).toBe("In progress, as last read");
    for (const chip of w.findAll(".count-chip")) expect(chip.attributes("aria-label")).toContain("as last read");
    w.unmount();
  });
});
