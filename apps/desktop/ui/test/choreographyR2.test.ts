/**
 * Issue #227, revision R2. What a record proves about a launch, and what is therefore drawn: the
 * dispatcher writes the state `running`, the runner's name, the attempt and the spent launch before it
 * spawns the process, so none of them moves the specification to an agent. Then the verbs: one mapping
 * from the record to a shape, a place and two poses, which differ without their labels.
 */
import ui from "@nuxt/ui/vue-plugin";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { domainFlow, type Handoff, type HandoffRecord, handoffOf, PROPS, ruleFlow, searchFlow, VERBS, type Verb } from "../actorSources.ts";
import { type ActorPresentation, jobActor } from "../actors.ts";
import ActorHandoff from "../components/ActorHandoff.vue";
import StageTicks from "../components/StageTicks.vue";
import { type AttemptRecord, execution, WORKFLOW } from "../execution.ts";
import { ICONS } from "../icon-names.ts";
import { jobStatus, launchProof } from "../presentation.ts";
import type { JobSummary } from "../types.ts";
import { job } from "./fake.ts";

const plugins = { global: { plugins: [ui] } };
const at = "2026-12-27T09:00:00.000Z";
const attempt = (n: number, agent: string | undefined, over: Partial<AttemptRecord> = {}): AttemptRecord => ({
  n,
  agent,
  startedAt: at,
  endedAt: null,
  ...over,
});
const running = (over: Partial<JobSummary> = {}) =>
  job({ jobId: "job-1", state: "running", authorized: true, attempts: 1, agent: "codex", checkpoint: null, ...over });
const see = (j: JobSummary, attempts: AttemptRecord[] = [], context = {}, record: HandoffRecord | null = null) => {
  const actor = jobActor(j, attempts, context);
  return {
    actor,
    flow: handoffOf(actor, j, record),
    status: jobStatus(j, attempts),
    stage: execution(j, [], { attempts }).stages.find((s) => s.id === "agent"),
  };
};

describe("what proves a launch", () => {
  const rows: [string, Partial<JobSummary>, AttemptRecord[], ReturnType<typeof launchProof>][] = [
    ["a state and a counter, no record (the capture that contradicted itself)", {}, [], "recorded"],
    ["a runner's name, which is written with the launch", { agent: "claude-code" }, [], "recorded"],
    ["a spent launch, and a count of launches that may still fail", { launches: { used: 1, authorized: 1, remaining: 0, started: 1 } }, [], "recorded"],
    ["the checkpoint of the launch", { checkpoint: "launch-recorded" }, [], "recorded"],
    ["the checkpoint of the process", { checkpoint: "process-recorded" }, [], "started"],
    ["an attempt that is launching, with its startedAt", {}, [attempt(1, "codex", { phase: "launching" })], "recorded"],
    ["an attempt of an old record: a startedAt and nothing else", {}, [attempt(1, "codex")], "recorded"],
    ["an attempt whose process runs", {}, [attempt(1, "codex", { phase: "running" })], "started"],
    ["an attempt that ran and ended", {}, [attempt(1, "codex", { phase: "exited", endedAt: at })], "started"],
    ["an attempt whose spawn failed", {}, [attempt(1, "codex", { phase: "exited", started: false })], "not-started"],
    ["a truncated record: it ends before the attempt that is counted", { attempts: 2 }, [attempt(1, "codex", { phase: "exited" })], "recorded"],
    [
      "attempts out of order: the newest is the one with the highest number",
      { attempts: 2 },
      [attempt(2, "codex", { phase: "launching" }), attempt(1, "codex", { phase: "exited" })],
      "recorded",
    ],
    ["the record is newer than the summary", { attempts: 1 }, [attempt(1, "codex", { phase: "exited" }), attempt(2, "codex", { phase: "running" })], "started"],
    ["the summary is newer than the record", { checkpoint: "process-recorded" }, [attempt(1, "codex", { phase: "launching" })], "started"],
    ["a closed attempt with no failed spawn", { checkpoint: "agent-exited", launches: { used: 1, authorized: 1, remaining: 0, started: 1 } }, [], "started"],
    [
      "verified with no launch of its own: the person's work, after a spawn that failed",
      { checkpoint: "verified", launches: { used: 0, authorized: 1, remaining: 1, started: 0 } },
      [],
      "recorded",
    ],
    [
      "the summary's checkpoint is about the attempt before the record's newest",
      { checkpoint: "process-recorded" },
      [attempt(1, "codex", { phase: "running" }), attempt(2, "codex", { phase: "launching" })],
      "recorded",
    ],
    ["a closed attempt with a failed spawn", { checkpoint: "agent-exited", launches: { used: 0, authorized: 1, remaining: 1, started: 0 } }, [], "recorded"],
    ["running, and nothing was ever launched", { attempts: 0, agent: null }, [], "none"],
  ];
  test.each(rows)("%s", (_name, over, attempts, proof) => {
    const j = running(over);
    expect(launchProof(j, attempts)).toBe(proof);
    const { actor, flow, status, stage } = see(j, attempts);
    // Header, scene, line and stage say one thing.
    if (proof === "started" && actor.kind === "dispatcher") {
      // The process ran and ended: its start stands, and nobody is at work.
      expect(status.headline).toContain("process ended");
    } else if (proof === "started") {
      expect([actor.kind, actor.state, flow?.status, flow?.verb]).toEqual(["agent", "active", "done", "start"]);
      expect([status.label.text, stage?.label.text]).toEqual(["Running", "In progress"]);
      expect(flow?.text).toMatch(/^The dispatcher started /);
    } else {
      expect([actor.kind, actor.state, actor.expression]).toEqual(["dispatcher", "unconfirmed", "idle"]);
      expect([status.label.text, stage?.label.text]).toEqual(["Start not confirmed", "Unconfirmed"]);
      expect([flow?.status ?? "none"]).toEqual([proof === "none" ? "none" : proof === "not-started" ? "stopped" : "unproven"]);
      const said = [actor.activityLabel, actor.who, status.headline, stage?.summary, flow?.text].join(" ");
      expect(said).not.toMatch(/handed|is working|Implementing|took|accepted|received/);
    }
    // Never more than a start: no record says that the agent took the work in.
    expect(`${flow?.text ?? ""}`).not.toMatch(/accepted|received|acknowledged/);
  });

  test("the drawing: with no proof the thing is at its source, the line dashed, nobody at work and no face lit", () => {
    const of = (over: Partial<JobSummary>) => mount(ActorHandoff, { props: { handoff: see(running(over)).flow as Handoff }, ...plugins });
    const no = of({});
    expect([no.attributes("data-status"), no.attributes("data-verb")]).toEqual(["unproven", "hold"]);
    expect(no.get('[data-end="to"]').attributes()).toMatchObject({ "data-pose": "rest", "data-unreached": "true" });
    expect(no.get('[data-end="to"]').text()).toBe("Codex · not confirmed");
    expect(no.find("[data-active]").exists()).toBe(false);
    const yes = of({ checkpoint: "process-recorded" });
    expect([yes.attributes("data-status"), yes.get('[data-end="to"]').attributes("data-pose"), yes.find("[data-active]").exists()]).toEqual([
      "done",
      "work",
      true,
    ]);
  });

  test("a configured runner is never the one that started, and an unnamed agent whose process is recorded did start", () => {
    const configured = see(running({ agent: null }), [], { configured: "claude-code" });
    expect([configured.flow?.status, configured.flow?.to.client, configured.flow?.text]).toEqual([
      "unproven",
      null,
      "The specification is still with the dispatcher: that the agent started is not confirmed",
    ]);
    const unnamed = see(running({ agent: null, checkpoint: "process-recorded" }), [], { configured: "claude-code" });
    expect([unnamed.flow?.status, unnamed.flow?.to.client, unnamed.flow?.to.who]).toEqual(["done", null, "the agent"]);
  });

  test("two runners for one attempt: neither is shown, and the start stands on its own proof", () => {
    const { actor, flow } = see(running({ agent: "codex" }), [attempt(1, "claude-code", { phase: "running" })], { configured: "opencode" });
    expect([actor.clientSource, actor.clientNote, flow?.to.client, flow?.to.who, flow?.status]).toEqual(["configured", null, null, "the agent", "done"]);
    expect(actor.source).toContain("name different runners");
  });

  test("a retry that is only recorded does not inherit the start of the attempt before it", () => {
    const { flow } = see(running({ attempts: 2, checkpoint: "launch-recorded" }), [
      attempt(1, "codex", { phase: "exited" }),
      attempt(2, "codex", { phase: "launching" }),
    ]);
    expect([flow?.status, flow?.id]).toEqual(["unproven", "job:job-1:2:launch-recorded"]);
  });

  test("a follow-up round goes back to an agent only once its process is recorded", () => {
    const followUpOf = { root: "r", round: 1, trigger: "ci" as const, evidence: [] };
    expect([see(running({ followUpOf })).flow?.verb, see(running({ followUpOf, checkpoint: "process-recorded" })).flow?.verb]).toEqual(["hold", "return"]);
  });

  test("a boundary is named only by the reason that names it", () => {
    const stop = (over: Partial<JobSummary>, a: AttemptRecord[] = []) => {
      const { actor, flow } = see(job({ jobId: "job-1", state: "blocked", ...over }), a);
      return [actor.object?.label, flow?.boundary?.label ?? null];
    };
    expect(stop({ reason: "preflight-failed" })).toEqual(["Launch check", "Launch check"]);
    expect(stop({ reason: "authorization-expired" })).toEqual(["Not launched", "Not launched"]);
    expect(stop({ reason: "agent-unavailable", attempts: 1, agent: "codex" }, [attempt(1, "codex", { started: false })])).toEqual([
      "Not launched",
      "Not started",
    ]);
    expect(stop({ reason: "agent-usage-limit", attempts: 1, agent: "codex" })[1]).toBeNull();
  });

  test("the stages: a pass says passed, an agent that never ran is not said to be blocked, and the next one is said", () => {
    const words = (over: Partial<JobSummary>) => execution(job({ jobId: "job-1", authorized: true, ...over }), [], null).stages.map((s) => s.label.text);
    expect(words({ state: "delivering", attempts: 1 })).toEqual(["Found", "Approved", "Finished", "Verified", "In progress", "Next", "Not reached"]);
    expect(words({ state: "blocked", reason: "preflight-failed" })[2]).toBe("Not launched");
    expect(words({ state: "blocked", reason: "agent-usage-limit", attempts: 1 })[2]).toBe("Blocked");
    expect(words({ state: "blocked", reason: "manual-takeover", attempts: 1, manual: { state: "active", takenAt: at, head: "a", returnedAt: null } })[2]).toBe(
      "With you",
    );
  });
});

describe("what comes next, and whose work it is", () => {
  const answered = { requestId: "q", kind: "question", state: "answered", answered: true } as never;
  const ready = (over: Partial<JobSummary> = {}) => job({ jobId: "job-1", state: "ready", authorized: true, attempts: 1, agent: "codex", ...over });
  test("an answer is yours to give once: used by a launch that ran, it is not drawn as still to be handed on", () => {
    const flow = (consumedBy: number | null, started?: boolean) =>
      see(ready({ intervention: answered }), [], {}, { intervention: { answer: { consumedBy } }, attempts: [{ n: 1, started }] }).flow?.verb;
    expect([flow(null), flow(1), flow(1, false)]).toEqual(["answer", "hold", "answer"]);
    // The summary does not say whether it was used: nothing is drawn.
    expect(see(ready({ intervention: answered })).flow).toBeNull();
  });
  test("work that is kept is validated next, with no launch; without the record nothing is said to come next", () => {
    const kept = see(ready(), [], {}, { resumeAt: "verify", attempts: [] }).flow;
    expect([kept?.to.who, kept?.status, kept?.text]).toEqual([
      "Validation",
      "planned",
      "Next: the work that is kept is validated. No agent is launched for it",
    ]);
    expect(see(ready()).flow).toBeNull();
    expect(see(ready(), [], {}, { recovery: { action: "deliver" }, attempts: [] }).flow).toBeNull();
    expect(see(ready({ attempts: 0 })).flow?.text).toContain("starts an agent");
  });
  test("changes are yours until a launch after your return; the summary alone does not tell whose", () => {
    const manual = { state: "returned" as const, takenAt: at, head: "a", returnedAt: "2026-12-27T10:00:00.000Z" };
    const who = (record: HandoffRecord | null) =>
      see(job({ jobId: "job-1", state: "verifying", attempts: 2, agent: "codex", manual }), [], {}, record).flow?.from.who;
    expect(who({ attempts: [{ n: 1, startedAt: at }] })).toBe("You");
    expect(
      who({
        attempts: [
          { n: 1, startedAt: at },
          { n: 2, startedAt: "2026-12-27T11:00:00.000Z" },
        ],
      }),
    ).toBe("Codex");
    expect(who(null)).toBe("The job's work");
  });
  test("a block is the agent's only by its own reason; a job you worked on did not stop before an agent", () => {
    const kind = (over: Partial<JobSummary>) => see(job({ jobId: "job-1", state: "blocked", attempts: 1, agent: "codex", ...over })).actor.kind;
    expect(
      ["agent-usage-limit", "completion-invalid", "policy-changed", "authorization-expired", "head-moved", "max-attempts"].map((reason) => kind({ reason })),
    ).toEqual(["agent", "agent", "dispatcher", "dispatcher", "dispatcher", "dispatcher"]);
    const manual = { state: "returned" as const, takenAt: at, head: "a", returnedAt: at };
    const mine = see(job({ jobId: "job-1", state: "blocked", attempts: 0, reason: "delivery-refused", manual }));
    expect([mine.actor.activityLabel, mine.flow]).toEqual(["Stopped and needs a look", null]);
  });
  test("blocked at validation is no verdict; a validation that could not run names no place", () => {
    const at = (reason: string) => see(job({ jobId: "job-1", state: "blocked", attempts: 1, agent: "codex", reason })).flow;
    expect([at("verify-failed")?.boundary?.label, at("verify-failed")?.text]).toEqual([
      "Not validated",
      "Stopped at validation, without a verdict on the work",
    ]);
    expect(at("verify-unavailable")).toBeNull();
  });
  test("a process that ended is not said to be working", () => {
    const { actor, status } = see(running({ checkpoint: "process-recorded" }), [attempt(1, "codex", { phase: "exited", endedAt: at })]);
    expect([actor.kind, status.headline]).toEqual(["dispatcher", "The agent's process ended. Its result is being read."]);
  });
});

test("no sentence of the window says that an agent goes on with an answer: only that it is recorded", () => {
  const raw = import.meta.glob("../components/QuestionSurface.vue", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const text = Object.values(raw)[0] ?? "";
  expect(text).toContain("It is recorded, and goes with the next launch");
  expect(text).not.toMatch(/agent (continues|goes on|received|has) /i);
});

describe("the verbs", () => {
  test("one mapping: every verb has two poses, and every prop is a bundled glyph", () => {
    for (const v of Object.values(VERBS)) expect([v.from in PROPS, v.to in PROPS]).toEqual([true, true]);
    for (const icon of Object.values(PROPS)) if (icon) expect(ICONS).toContain(icon.replace("i-lucide-", ""));
  });

  const question = { requestId: "q", kind: "question", state: "pending" } as never;
  const answered = { requestId: "q", kind: "question", state: "answered", answered: true } as never;
  const rows: [Verb, Partial<JobSummary>, string, string][] = [
    ["start", { state: "running" }, "rest", "work"],
    ["check", { state: "verifying" }, "rest", "check"],
    ["result", { state: "delivering" }, "check", "rest"],
    ["ask", { state: "running", intervention: question }, "ask", "decide"],
    ["ask", { state: "awaiting_authorization", attempts: 0 }, "ask", "decide"],
    ["answer", { state: "ready", intervention: answered }, "rest", "rest"],
    ["deliver", { state: "completed", pullRequest: 7, cleanup: { state: "awaiting-merge" } }, "rest", "review"],
    ["stop", { state: "failed", reason: "verification-failed" }, "rest", "rest"],
    ["return", { state: "running", followUpOf: { root: "r", round: 1, trigger: "ci", evidence: [] } }, "stopped", "work"],
    ["return", { state: "running", followUpOf: { root: "r", round: 1, trigger: "review", evidence: [] } }, "rest", "work"],
    ["take", { state: "blocked", manual: { state: "active", takenAt: at, head: "a", returnedAt: null } }, "rest", "rest"],
  ];
  test.each(rows)("%s: its ends as the record has them", (verb, over, from, to) => {
    const { flow } = see(job({ jobId: "job-1", attempts: 1, agent: "codex", ...over }), [], {}, { attempts: [] });
    const w = mount(ActorHandoff, { props: { handoff: flow as Handoff }, ...plugins });
    expect([w.attributes("data-verb"), w.get('[data-end="from"]').attributes("data-pose"), w.get('[data-end="to"]').attributes("data-pose")]).toEqual([
      verb,
      from,
      to,
    ]);
    expect(flow?.proof.length).toBeGreaterThan(10);
  });

  test("a result is marked only where there is one: not on changes in validation, not on a pull request that waits", () => {
    const mark = (over: Partial<JobSummary>, record: HandoffRecord | null = { verifiedHead: "a" }) =>
      mount(ActorHandoff, { props: { handoff: see(job({ jobId: "job-1", attempts: 1, ...over }), [], {}, record).flow as Handoff }, ...plugins })
        .find(".flow-mark")
        .exists();
    expect([
      mark({ state: "verifying" }),
      mark({ state: "delivering" }),
      mark({ state: "completed", pullRequest: 7, cleanup: { state: "awaiting-merge" } }),
    ]).toEqual([false, true, false]);
    // Not from the summary alone, and not where checks were left to the owner and did not run.
    expect([
      mark({ state: "delivering" }, null),
      mark({ state: "delivering" }, { verifiedHead: "a", authorization: { authorization: { deferrals: ["e2e"] } } }),
    ]).toEqual([false, false]);
  });

  test("from an old read nobody holds anything, and the thing keeps its place", () => {
    const j = running({ checkpoint: "process-recorded" });
    const old: ActorPresentation = jobActor(j, [], { stale: true });
    const w = mount(ActorHandoff, { props: { handoff: handoffOf(old, j) as Handoff }, ...plugins });
    expect([
      w.attributes("data-status"),
      w.attributes("data-last-read"),
      w.get('[data-end="to"]').attributes("data-pose"),
      w.find("[data-active]").exists(),
    ]).toEqual(["done", "true", "rest", false]);
  });
});

describe("relations that are not work", () => {
  test("a rule: what is declared and what enforces it are said apart, and no agent is drawn", () => {
    const none = ruleFlow({ id: "r", name: "Domains", runs: false, standing: "base" }, "Not seen: no validation command names it.", "set to stop");
    expect(none.text).toBe("Declared: set to stop. Enforcement not verified: no validation command names it.");
    const w = mount(ActorHandoff, { props: { handoff: none }, ...plugins });
    // Nothing was stopped: what is known ends there, and it is drawn as a doubt.
    expect(w.get(".flow-boundary").attributes("data-unknown")).toBe("true");
    expect([w.get(".flow-boundary").text(), w.get('[data-end="to"]').text(), w.find('[data-kind="agent"]').exists()]).toEqual([
      "No run seen",
      "Validation · not known",
      false,
    ]);
  });
  test("a domain: listed, not listed, reported, and an analyzer that did not read everything", () => {
    const d = (over: Partial<Parameters<typeof domainFlow>[0]>) =>
      domainFlow({ id: "app", imports: [{ to: "core", listed: true }], findings: [], complete: true, ...over });
    expect([d({}).verb, d({}).status]).toEqual(["result", "done"]);
    expect(d({ imports: [{ to: "core", listed: false }] }).boundary?.label).toBe("1 not listed");
    expect(d({ imports: [{ to: "core", listed: false }] }).text).toBe("app imports core, which the policy's list does not name.");
    expect(d({ findings: ["app may not import store", "x"] }).text).toBe("Reported: app may not import store And 1 more, below.");
    const part = d({ complete: false });
    expect([part.verb, part.text]).toEqual(["relate", "Every import of app that was read is in the policy's list. Not everything was read"]);
    expect(d({ imports: [] }).status).toBe("planned");
  });
  test("a search that found sources fans them out; one that found none does not", () => {
    const sheets = (state: "results" | "empty", hits: number) =>
      mount(ActorHandoff, { props: { handoff: searchFlow({ query: "x", state, hits }) as Handoff }, ...plugins }).findAll(".flow-sheet").length;
    expect([sheets("results", 2), sheets("empty", 0)]).toEqual([2, 0]);
  });
  test("the marks of a row name the lane's own stages", () => {
    const words = (state: string) => mount(StageTicks, { props: { job: job({ state, attempts: 1 }), part: "marks" }, ...plugins }).text();
    const short = (id: string) => WORKFLOW.find((s) => s.id === id)?.short;
    expect(words("running")).toBe(`${short("agent")} · next ${short("verification")}`);
    expect(words("awaiting_authorization")).toBe(`${short("authorization")} · next ${short("agent")}`);
    expect(words("completed")).toBe(short("review"));
    // Where a stopped job stopped is in its events: a row that did not read them does not say.
    expect(words("blocked")).toBe("");
  });
});

describe("motion", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["performance"] }));
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.motion;
  });
  const flow = (over: Partial<JobSummary>) => see(running(over)).flow as Handoff;
  const moves = async (first: Handoff, then: Handoff) => {
    const w = mount(ActorHandoff, { props: { handoff: first }, ...plugins });
    vi.advanceTimersByTime(1500);
    await w.setProps({ handoff: then });
    await nextTick();
    return !w.attributes("data-still");
  };
  test("a launch that is only recorded moves nothing; its start moves once; the same start read again does not", async () => {
    const planned = see(job({ jobId: "job-1", state: "preparing", authorized: true })).flow as Handoff;
    expect(await moves(planned, flow({}))).toBe(false);
    expect(await moves(flow({}), flow({ checkpoint: "process-recorded" }))).toBe(true);
    expect(await moves(flow({ checkpoint: "process-recorded" }), flow({ checkpoint: "process-recorded" }))).toBe(false);
  });
});
