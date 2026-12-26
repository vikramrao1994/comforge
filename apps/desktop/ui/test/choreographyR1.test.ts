/**
 * Revision R1 of issue #227: a handoff is drawn, with what was passed, where it stopped and what
 * comes next; and four things an actor may not claim. A job that was going on is not said to be
 * going on from a read that failed; a deep audit's agent is not shown before a launch is evidenced;
 * a window that was away plays nothing of what happened meanwhile; a face is a runner that was
 * recorded, never a state or a count.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, describe, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";
import { auditActor, auditFlow, endActor, handoffOf, ruleFlow, searchFlow } from "../actorSources.ts";
import { jobActor, shownStatus } from "../actors.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import ActorHandoff from "../components/ActorHandoff.vue";
import ActorScene from "../components/ActorScene.vue";
import StageLane from "../components/StageLane.vue";
import type { AttemptRecord } from "../execution.ts";
import { beats, moved, watching } from "../motion.ts";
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
const flow = (over: Partial<JobSummary>, attempts: AttemptRecord[] = [], context = {}) => {
  const j = job({ jobId: "job-1", ...over });
  return handoffOf(jobActor(j, attempts, context), j);
};
const waiting = { state: "awaiting-merge" };
const show = (state: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-away");
});

describe("a handoff, as the record has it", () => {
  type Row = [string, Partial<JobSummary>, AttemptRecord[], string, string, string, "done" | "stopped" | "planned", "forward" | "back"];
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
      { state: "running", attempts: 1, agent: "codex", intervention: { requestId: "q", kind: "question", state: "pending" } as never },
      [],
      "agent",
      "human",
      "question",
      "done",
      "forward",
    ],
    [
      "a permission goes to the person",
      { state: "running", attempts: 1, agent: "codex", intervention: { requestId: "p", kind: "permission", state: "pending" } as never },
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
      "an agent stopped before validation",
      { state: "blocked", reason: "agent-blocked", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "agent",
      "local-engine",
      "changes",
      "stopped",
      "forward",
    ],
    [
      "validation failed: nothing was delivered",
      { state: "failed", reason: "verification-failed", attempts: 1, agent: "codex" },
      [attempt(1, "codex")],
      "agent",
      "dispatcher",
      "changes",
      "stopped",
      "forward",
    ],
    [
      "failed checks went back as a follow-up",
      { state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } },
      [],
      "dispatcher",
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

  test("no handoff where the record has none: a failure that is not validation's, a cancellation, a merge, an unknown outcome, a stale read", () => {
    expect(flow({ state: "failed", attempts: 1, agent: "codex" }, [attempt(1, "codex", { outcome: { status: "failed" } })])).toBeNull();
    expect(flow({ state: "cancelled" })).toBeNull();
    expect(flow({ state: "uncertain", attempts: 1 })).toBeNull();
    expect(flow({ state: "completed", attempts: 1, pullRequest: 7, cleanup: "cleaned" })).toBeNull();
    expect(flow({ state: "completed", attempts: 1, pullRequest: null })).toBeNull();
    expect(flow({ state: "running", attempts: 1, agent: "codex", cancelRequested: true })).toBeNull();
    expect(flow({ state: "running", attempts: 1, agent: "codex" }, [], { stale: true })).toBeNull();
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

  test("a retry is not a revision, and a returned job's changes are the person's", () => {
    expect(jobActor(job({ state: "running", attempts: 2, agent: "codex" })).activityLabel).toBe("Implementing the specification, attempt 2");
    expect(jobActor(job({ state: "running", attempts: 1, agent: "codex", kind: "revision" })).activityLabel).toBe("Revising the change");
    const back = flow({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } });
    expect([back?.from.who, back?.text]).toEqual(["GitHub's checks", "Failed checks went back to Codex as follow-up round 1"]);
    const returned = flow({
      state: "verifying",
      attempts: 1,
      agent: "claude-code",
      manual: { state: "returned", takenAt: at, head: "a".repeat(40), returnedAt: at },
    });
    expect([returned?.from.kind, returned?.text]).toEqual(["human", "The changes you returned are with validation"]);
  });

  test("the same record read again is the same handoff; a later attempt is another", () => {
    const a = flow({ state: "running", attempts: 1, agent: "codex" });
    expect(flow({ state: "running", attempts: 1, agent: "codex" })?.id).toBe(a?.id);
    expect(flow({ state: "running", attempts: 2, agent: "codex" })?.id).not.toBe(a?.id);
    expect(flow({ state: "verifying", attempts: 1, agent: "codex" })?.id).not.toBe(a?.id);
  });

  test("a rule's boundary, a search's outcome and a deep audit's two parts", () => {
    const rule = { id: "r", name: "comforge.security.json", standing: "base" as const };
    expect([ruleFlow({ ...rule, runs: true }, "x").status, ruleFlow({ ...rule, runs: false }, "x").boundary?.label]).toEqual(["done", "Not verified"]);
    expect(searchFlow({ query: "q", state: "results", hits: 2 })?.status).toBe("done");
    expect(searchFlow({ query: "q", state: "failed" })?.boundary?.label).toBe("Search failed");
    expect(searchFlow({ query: "q", state: "empty" })?.boundary?.label).toBe("Nothing found");
    expect([searchFlow({ query: "q", state: "none" }), searchFlow({ query: "q", state: "searching" })]).toEqual([null, null]);
    const quick = { runId: "r", mode: "quick" as const, state: "running", commit: "a", current: true, checks: [] };
    expect(auditFlow(quick, auditActor(quick))).toBeNull();
  });
});

describe("a job from a read that failed", () => {
  test("what was going on is not said to be going on: the tag is 'Out of date' and the sentence says when it was last read", () => {
    for (const state of ["ready", "claimed", "preparing", "running", "verifying", "delivering"]) {
      const j = job({ state, attempts: 1, agent: "codex", authorized: true });
      const s = shownStatus(j, jobStatus(j), { stale: true, at: "10:04 AM" });
      expect([state, s.label.text, s.label.tone, s.label.state]).toEqual([state, "Out of date", "warn", "stale"]);
      expect(s.headline).toMatch(/^Last read at 10:04 AM: .+ It may have moved on since\.$/);
      expect(s.headline).not.toMatch(/^The agent is working/);
      // A good read says what the queue says.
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

  test("the scene, the tag and the handoff agree: nothing of it says 'running'", () => {
    const j = job({ state: "running", attempts: 1, agent: "codex" });
    const actor = jobActor(j, [attempt(1, "codex")], { stale: true });
    const status = shownStatus(j, jobStatus(j), { stale: true });
    expect([actor.label.text, status.label.text, handoffOf(actor, j)]).toEqual(["Out of date", "Out of date", null]);
    const w = mount(ActorScene, { props: { actor, handoff: handoffOf(actor, j), tag: true }, ...plugins });
    expect(w.text()).not.toMatch(/Running|is working|Implementing the specification(?!\b)/);
    expect(w.text()).toContain("Last read: implementing the specification");
    expect(w.find(".agent-avatar").attributes("data-active")).toBeUndefined();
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
  test.each([
    ["pending", "running", null, "local-engine"],
    ["running", "running", null, "local-engine"],
    ["running", "running", "claude-code", "agent"],
    ["not-checked", "completed", null, "local-engine"],
    ["not-checked", "completed", "claude-code", "local-engine"],
    ["not-applicable", "completed", null, "local-engine"],
    ["cancelled", "cancelled", null, "local-engine"],
    ["failed", "failed", null, "local-engine"],
    ["failed", "failed", "claude-code", "agent"],
    ["incomplete", "incomplete", null, "local-engine"],
    ["pass", "completed", null, "agent"],
    ["findings", "completed", "claude-code", "agent"],
  ])("investigation %s, run %s, report client %s → %s", (investigation, state, client, kind) => {
    expect(auditActor(run(investigation, { state, client })).kind).toBe(kind);
  });

  test("'running' is not a launch: the words say that it is not confirmed, and the agent is drawn as not reached", () => {
    const facts = run("running");
    const actor = auditActor(facts);
    expect([actor.kind, actor.who]).toEqual(["local-engine", "Checks on this computer · an agent's launch is not confirmed"]);
    expect(actor.activityLabel).toBe("The investigation is recorded as started · the agent's launch is not confirmed");
    const f = auditFlow(facts, actor);
    expect([f?.status, f?.to.kind, f?.to.client]).toEqual(["planned", "agent", null]);
    expect(f?.text).toMatch(/not confirmed/);
    const w = mount(ActorHandoff, { props: { handoff: f as never }, ...plugins });
    expect(w.find(".agent-avatar").exists()).toBe(false);
    expect(w.text()).toContain("not reached");
  });

  test("a spawn that failed, a cancellation before launch and an agent that was unavailable are boundaries, not agents", () => {
    for (const [investigation, state, label] of [
      ["failed", "failed", "Failed"],
      ["cancelled", "cancelled", "Cancelled"],
      ["not-checked", "completed", "Not run"],
      ["not-applicable", "completed", "Not run"],
    ] as const) {
      const facts = run(investigation, { state });
      const f = auditFlow(facts, auditActor(facts));
      expect([investigation, f?.status, f?.boundary?.label]).toEqual([investigation, "stopped", label]);
    }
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
    const tile = mount(ActorAvatar, { props: { actor: endActor({ role: "builder", kind: "agent", who: "the agent", client: null }) }, ...plugins });
    expect(tile.find(".agent-avatar").exists()).toBe(false);
    const face = mount(ActorAvatar, { props: { actor: endActor({ role: "builder", kind: "agent", who: "Codex", client: "codex" }) }, ...plugins });
    expect(face.find(".agent-avatar").attributes("data-variant")).toBe("codex");
  });
  test("a record that is malformed costs its own actor and no handoff, never the screen", () => {
    const broken = { ...job({ state: "running" }), attempts: "many", agent: 7, launches: "x", followUpOf: 3 } as unknown as JobSummary;
    expect(() => jobActor(broken)).not.toThrow();
    expect(() => handoffOf(jobActor(broken), broken)).not.toThrow();
    const none = { jobId: "j" } as unknown as JobSummary;
    expect(jobActor(none).kind).toBe("unknown");
    expect(handoffOf(jobActor(none), none)).toBeNull();
  });
});

describe("the handoff, drawn", () => {
  const h = (over: Partial<JobSummary>) => flow(over) as NonNullable<ReturnType<typeof flow>>;
  test("both ends, the thing passed and the sentence are words; the drawing adds nothing they do not say", () => {
    const w = mount(ActorHandoff, { props: { handoff: h({ state: "running", attempts: 1, agent: "codex" }) }, ...plugins });
    expect(w.findAll(".flow-end").map((e) => e.text())).toEqual(["Dispatcher", "Codex"]);
    expect(w.find(".flow-packet").text()).toBe("Specification #42 WIDGET-42");
    expect(w.find(".flow-text").text()).toBe("The dispatcher handed the specification to Codex");
    expect([w.attributes("data-status"), w.attributes("data-way")]).toEqual(["done", "forward"]);
  });
  test("what was stopped shows its boundary by name and a receiver that was not reached", () => {
    const w = mount(ActorHandoff, {
      props: { handoff: h({ state: "blocked", reason: "preflight-failed", attempts: 0, preflight: { check: "validation-commands" } }) },
      ...plugins,
    });
    expect(w.attributes("data-status")).toBe("stopped");
    expect(w.find(".flow-boundary").text()).toBe("Launch check");
    expect(w.findAll(".flow-end")[1]?.text()).toBe("the agent · not reached");
    expect(w.find(".flow-text").text()).toContain("(validation-commands)");
    expect(w.find(".agent-avatar").exists()).toBe(false);
  });
  test("a planned handoff has no boundary and a receiver not reached; a return is marked", () => {
    const planned = mount(ActorHandoff, { props: { handoff: h({ state: "ready", authorized: true }) }, ...plugins });
    expect([planned.attributes("data-status"), planned.find(".flow-boundary").exists()]).toEqual(["planned", false]);
    const back = mount(ActorHandoff, {
      props: { handoff: h({ state: "running", attempts: 1, agent: "codex", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } }) },
      ...plugins,
    });
    expect([back.attributes("data-way"), back.find(".flow-back").exists()]).toEqual(["back", true]);
  });
  test("compact keeps the sentence for assistive technology only", () => {
    const w = mount(ActorHandoff, { props: { handoff: h({ state: "awaiting_authorization" }), compact: true }, ...plugins });
    expect(w.find(".flow-text").classes()).toContain("sr-only");
    expect(w.find(".flow-text").text()).toBe("The dispatcher asks for your approval");
  });
});

describe("what moves, and when it must not", () => {
  /** Something that has been on screen for longer than a load settles. */
  const open = () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    return clock;
  };

  test("a key moves only when it changed under the person's eyes: not on the first look, not read again", () => {
    const clock = open();
    show("visible");
    const key = ref<string | null>("a");
    const changed = moved(() => key.value);
    clock.mockReturnValue(5000);
    expect(changed.value).toBe(false);
    key.value = "a";
    expect(changed.value).toBe(false);
    key.value = "b";
    expect(changed.value).toBe(true);
    key.value = null;
    expect(changed.value).toBe(false);
  });

  test("while a screen is still loading nothing moves", () => {
    const clock = open();
    show("visible");
    const key = ref("a");
    const changed = moved(() => key.value);
    clock.mockReturnValue(400);
    key.value = "b";
    expect(changed.value).toBe(false);
  });

  test("a hidden window moves nothing, and the first change after it came back is the new baseline, not news", () => {
    const clock = open();
    show("visible");
    const key = ref("a");
    const changed = moved(() => key.value);
    clock.mockReturnValue(5000);
    show("hidden");
    expect(document.documentElement.hasAttribute("data-away")).toBe(true);
    key.value = "b";
    expect(changed.value).toBe(false);
    clock.mockReturnValue(9000);
    show("visible");
    expect(document.documentElement.hasAttribute("data-away")).toBe(false);
    // Nothing was read while it was away: what the first read brings happened meanwhile.
    clock.mockReturnValue(12000);
    key.value = "c";
    expect(changed.value).toBe(false);
    // The next one is news of now.
    clock.mockReturnValue(16000);
    key.value = "d";
    expect(changed.value).toBe(true);
  });

  test("the same holds for an actor's beat and what is said of it: quiet on return, the latest state shown", () => {
    const clock = open();
    show("visible");
    const of = (over: Partial<JobSummary>) => jobActor(job({ jobId: "job-1", ...over }));
    const actor = ref(of({ state: "running", attempts: 1, agent: "codex" }));
    const { beat } = beats(() => actor.value);
    clock.mockReturnValue(5000);
    show("hidden");
    clock.mockReturnValue(9000);
    show("visible");
    clock.mockReturnValue(12000);
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect(beat.value.beat).toBe("none");
    clock.mockReturnValue(16000);
    actor.value = of({ state: "delivering", attempts: 1, agent: "codex", pullRequest: 7 });
    expect(beat.value.beat).toBe("arrival");
  });

  test("a burst, a repeat and a reordering end on the last record, and each look is judged once", () => {
    const clock = open();
    show("visible");
    const key = ref("a");
    const changed = moved(() => key.value);
    clock.mockReturnValue(5000);
    const seen: boolean[] = [];
    for (const k of ["b", "b", "c", "b", "b", "d", "d"]) {
      key.value = k;
      seen.push(changed.value);
    }
    expect(seen).toEqual([true, true, true, true, true, true, true]);
    expect(key.value).toBe("d");
    const look = watching();
    clock.mockReturnValue(9000);
    expect([look(), look()]).toEqual([true, true]);
  });

  test("the thing passed travels only for a handoff that a record brought, and keeps its element when read again", async () => {
    const clock = open();
    show("visible");
    const first = flow({ state: "running", attempts: 1, agent: "codex" }) as never;
    const w = mount(ActorHandoff, { props: { handoff: first }, ...plugins, attachTo: document.body });
    clock.mockReturnValue(5000);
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
    const clock = open();
    show("visible");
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
    clock.mockReturnValue(5000);
    expect(w.findAll(".lane-packet").length).toBe(1);
    expect(w.find(".lane-item[data-at] .lane-name").text()).toBe("agent");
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

describe("the knowledge scene stays with the search that ran", () => {
  test("words typed after a search do not change what its outcome is about", async () => {
    const { default: App } = await import("../App.vue");
    const { fakeBridge } = await import("./fake.ts");
    const { useBridge, useDispatcher } = await import("../store.ts");
    const pinia = createPinia();
    setActivePinia(pinia);
    useBridge(fakeBridge({ engine: { cli: "0.29.0", dispatch: "0.9.0" } }));
    const w = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    for (let i = 0; i < 4; i += 1) await flushPromises();
    useDispatcher().go({ name: "knowledge", query: "retries" });
    for (let i = 0; i < 12; i += 1) await flushPromises();
    // The index returned sources to the person: the outcome names the search that ran.
    expect(w.find(".actor-flow .flow-text").text()).toContain("for “retries”");
    expect(w.find(".actor-flow").attributes("data-status")).toBe("done");
    await w.find("#knowledge-q").setValue("payments");
    await flushPromises();
    expect(w.find(".actor-flow .flow-text").text()).toContain("for “retries”");
    expect(w.find(".actor-flow .flow-text").text()).not.toContain("payments");
    w.unmount();
  });
});
