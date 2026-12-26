/**
 * The actor components (issue #227): only a recorded agent has a face, every kind has its own shape
 * and words, and a change of record is shown and said once: never on first sight, for the same
 * record read again, out of a stale read, in a hidden window, or for another subject in the same place.
 */
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";
import { auditActor, guideActor, handoffOf, ruleActor } from "../actorSources.ts";
import { type ActorPresentation, jobActor, unknownActor } from "../actors.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import ActorScene from "../components/ActorScene.vue";
import ActorSummary from "../components/ActorSummary.vue";
import { beats } from "../motion.ts";
import type { JobSummary } from "../types.ts";
import ui from "../ui.ts";
import { job } from "./fake.ts";

const plugins = { global: { plugins: [ui] } };
const of = (over: Partial<JobSummary>, context = {}) => jobActor(job({ jobId: "job-1", ...over }), [], context);
const running = { state: "running", attempts: 1, agent: "codex" };
afterEach(() => vi.restoreAllMocks());

describe("ActorAvatar", () => {
  test("only a recorded coding agent has the robot's face; every other kind is a tile of its own", () => {
    const face = mount(ActorAvatar, { props: { actor: of(running) }, ...plugins });
    expect(face.find(".agent-avatar").exists()).toBe(true);
    expect(face.find(".agent-avatar").attributes("data-variant")).toBe("codex");
    for (const actor of [
      of({ state: "ready", authorized: true }, { configured: "claude-code" }),
      of({ state: "verifying", attempts: 1 }),
      of({ state: "awaiting_authorization" }),
      guideActor({ id: "g", activity: "x" }),
      unknownActor("u"),
      auditActor(null),
    ]) {
      const w = mount(ActorAvatar, { props: { actor }, ...plugins });
      expect([actor.kind, w.find(".agent-avatar").exists(), w.find(".actor-tile").exists()]).toEqual([actor.kind, false, true]);
      expect(w.attributes("data-kind")).toBe(actor.kind);
    }
  });

  test("a runner that is only configured is never drawn, and an agent whose runner was not recorded has a neutral face", () => {
    const w = mount(ActorAvatar, { props: { actor: of({ state: "running", attempts: 1, agent: null }, { configured: "claude-code" }) }, ...plugins });
    expect(w.find(".agent-avatar").attributes("data-variant")).toBe("none");
    // Running is recorded, the runner is not: nothing is lit for a runner nobody recorded.
    expect(w.find(".agent-avatar").attributes("data-active")).toBeUndefined();
    const scene = mount(ActorScene, { props: { actor: of({ state: "running", attempts: 1, agent: null }, { configured: "claude-code" }) }, ...plugins }).text();
    expect(scene).toContain("Agent not recorded · attempt 1");
    // Said once: "not recorded" is not repeated beside the configured runner.
    expect(scene).toContain("Claude Code configured");
    expect(scene.match(/not recorded/g)?.length).toBe(1);
  });

  test("eyes are lit only for an observed activity, never from an out-of-date read", () => {
    expect(
      mount(ActorAvatar, { props: { actor: of(running) }, ...plugins })
        .find(".agent-avatar")
        .attributes("data-active"),
    ).toBeDefined();
    expect(
      mount(ActorAvatar, { props: { actor: of(running, { stale: true }) }, ...plugins })
        .find(".agent-avatar")
        .attributes("data-active"),
    ).toBeUndefined();
    expect(
      mount(ActorAvatar, { props: { actor: of({ state: "blocked", reason: "agent-blocked", attempts: 1, agent: "codex" }) }, ...plugins })
        .find(".agent-avatar")
        .attributes("data-active"),
    ).toBeUndefined();
  });

  test("decorative beside words, named where it stands alone", () => {
    const quiet = mount(ActorAvatar, { props: { actor: of(running) }, ...plugins });
    expect([quiet.attributes("aria-hidden"), quiet.attributes("role")]).toEqual(["true", undefined]);
    const named = mount(ActorAvatar, { props: { actor: of(running), label: "Codex: implementing" }, ...plugins });
    expect([named.attributes("role"), named.attributes("aria-label"), named.attributes("aria-hidden")]).toEqual(["img", "Codex: implementing", undefined]);
  });

  test("the role is at a face's shoulder only where there is room; a tile's glyph is its role", () => {
    expect(
      mount(ActorAvatar, { props: { actor: of(running), size: 24 }, ...plugins })
        .find(".actor-role")
        .exists(),
    ).toBe(false);
    expect(
      mount(ActorAvatar, { props: { actor: of(running), size: 44 }, ...plugins })
        .find(".actor-role")
        .exists(),
    ).toBe(true);
    expect(
      mount(ActorAvatar, { props: { actor: of({ state: "verifying", attempts: 1 }), size: 44 }, ...plugins })
        .find(".actor-role")
        .exists(),
    ).toBe(false);
  });
});

describe("ActorScene", () => {
  test("says who acts, as what, what is observed, what it holds and the handoff, in words", () => {
    const j = job({ jobId: "job-1", ...running });
    const actor = jobActor(j, []);
    const w = mount(ActorScene, { props: { actor, handoff: handoffOf(actor, j) }, ...plugins });
    const text = w.text();
    for (const words of [
      "Builder",
      "Codex · attempt 1",
      "Implementing the specification",
      "Specification #42 WIDGET-42",
      "The dispatcher handed the specification to Codex",
      "About this actor",
    ])
      expect(text).toContain(words);
    // Its words are its name: no group label repeats them to assistive technology.
    expect([w.attributes("role"), w.attributes("aria-label")]).toEqual([undefined, undefined]);
  });

  test("what is not a coding agent says it is not AI, and a configured runner says it was not started", () => {
    const queued = mount(ActorScene, { props: { actor: of({ state: "ready", authorized: true }, { configured: "claude-code" }) }, ...plugins }).text();
    expect(queued).toContain("Dispatcher · not AI");
    expect(queued).toContain("Claude Code configured · not started");
    expect(mount(ActorScene, { props: { actor: auditActor(null) }, ...plugins }).text()).toContain("Checks on this computer · not AI");
    expect(
      mount(ActorScene, {
        props: { actor: ruleActor({ id: "r", name: "comforge.security.json", runs: false, standing: "other", stands: "In this folder" }) },
        ...plugins,
      }).text(),
    ).toContain("not known to be the base branch's");
  });

  test("the source, on request, names the kind, the role as a way of showing, the client, the model and the freshness", () => {
    const actor = jobActor(job({ jobId: "job-1", ...running, profile: { client: "codex", modelId: "model-x" } }), [], { stale: true });
    const text = mount(ActorScene, { props: { actor }, ...plugins })
      .find("details")
      .text();
    for (const words of ["Coding agent", "not another worker", "Client, as recorded", "Codex", "model-x", "Out of date: from the last read that worked"])
      expect(text).toContain(words);
  });

  test("the state's own words are shown where no tag beside the scene says them, with the tile in their tone", () => {
    const rule = ruleActor({ id: "r", name: "comforge.security.json", runs: false, standing: "base" });
    const w = mount(ActorScene, { props: { actor: rule, tag: true }, ...plugins });
    expect(w.find(".pill").text()).toBe("Not verified");
    expect(w.find(".actor-avatar").attributes("data-tone")).toBe("neutral");
    expect(
      mount(ActorScene, { props: { actor: rule }, ...plugins })
        .find(".pill")
        .exists(),
    ).toBe(false);
    const moved = auditActor({ runId: "r", mode: "quick", state: "completed", commit: "a".repeat(40), current: false, checks: [] });
    expect(mount(ActorScene, { props: { actor: moved, tag: true }, ...plugins }).text()).toContain("The ref has moved since: this is about an older commit");
  });

  test("a configured runner is 'not started' before a launch, and 'not recorded' after one", () => {
    const before = mount(ActorScene, { props: { actor: of({ state: "ready", authorized: true }, { configured: "codex" }) }, ...plugins }).text();
    expect(before).toContain("Codex configured · not started");
    const after = mount(ActorScene, { props: { actor: of({ state: "verifying", attempts: 1, agent: null }, { configured: "codex" }) }, ...plugins }).text();
    expect(after).toContain("Codex configured · the runner was not recorded");
    expect(after).not.toContain("not started");
  });

  test("the person has no role word, and a compact scene is one row with a smaller avatar", () => {
    const you = mount(ActorScene, { props: { actor: of({ state: "awaiting_authorization" }), compact: true }, ...plugins });
    expect(you.find(".actor-who b").exists()).toBe(false);
    expect(you.find(".actor-who").text()).toContain("You");
    expect([you.attributes("data-compact"), you.find(".actor-avatar").attributes("data-size")]).toEqual(["true", "32"]);
    const bare = mount(ActorScene, { props: { actor: of(running), held: false }, ...plugins });
    expect(bare.find(".actor-object").exists()).toBe(false);
  });

  test("an agent whose runner nobody recorded has no role at its shoulder", () => {
    const unnamed = mount(ActorAvatar, { props: { actor: of({ state: "running", attempts: 1, agent: null }), size: 44 }, ...plugins });
    expect([unnamed.find(".agent-avatar").exists(), unnamed.find(".actor-role").exists()]).toEqual([true, false]);
  });

  test("it offers no action and no control of its own", () => {
    const w = mount(ActorScene, { props: { actor: of({ state: "awaiting_authorization" }) }, ...plugins });
    expect(w.findAll("button, a, input, select").length).toBe(0);
  });
});

describe("a change of record", () => {
  const visible = (state: "visible" | "hidden") => vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  /** A screen that has been open for longer than a load settles. */
  function watched(first: ActorPresentation) {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const actor = ref<ActorPresentation>(first);
    const b = beats(() => actor.value);
    clock.mockReturnValue(5000);
    return { actor, ...b };
  }

  test("the first look plays and says nothing", () => {
    const { beat, said } = watched(of(running));
    expect([beat.value.beat, said.value]).toEqual(["none", ""]);
  });

  test("what a load brings within its first second is only there", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const actor = ref(of({ state: "ready", authorized: true }));
    const { beat } = beats(() => actor.value);
    clock.mockReturnValue(400);
    actor.value = of(running);
    expect(beat.value.beat).toBe("none");
  });

  test("a recorded change plays once and is said once; the same record read again changes nothing", () => {
    visible("visible");
    const { actor, beat, said } = watched(of(running));
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect([beat.value.beat, beat.value.ms, said.value]).toEqual(["arrival", 520, "Verifying: Validating the changes"]);
    const [was, words] = [beat.value, said.value];
    for (let i = 0; i < 20; i += 1) actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect(beat.value).toBe(was);
    expect(said.value).toBe(words);
  });

  test("a stop changes the face once and brings nothing in", () => {
    visible("visible");
    const { actor, beat } = watched(of(running));
    actor.value = of({ state: "blocked", reason: "agent-blocked", attempts: 1, agent: "codex" });
    expect([beat.value.beat, beat.value.ms]).toEqual(["state", 240]);
  });

  test("an out-of-date read, and the first good read after it, play nothing", () => {
    visible("visible");
    const { actor, beat } = watched(of(running));
    actor.value = of(running, { stale: true });
    expect(beat.value.beat).toBe("none");
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect(beat.value.beat).toBe("none");
  });

  test("a failed read and the first good one after it are not said as a change of the job", () => {
    visible("visible");
    const { actor, said } = watched(of(running));
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    const words = said.value;
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" }, { stale: true });
    expect(said.value).toBe(words);
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect(said.value).toBe(words);
  });

  test("a running audit's count changes in place: the thing held keeps its element and nothing arrives", async () => {
    visible("visible");
    const run = (ended: number) =>
      auditActor({
        runId: "r",
        mode: "quick",
        state: "running",
        commit: "a".repeat(40),
        current: true,
        checks: [0, 1, 2].map((i) => ({ id: `c${i}`, state: i < ended ? "pass" : "running" })),
      });
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const w = mount(ActorScene, { props: { actor: run(1) }, ...plugins, attachTo: document.body });
    clock.mockReturnValue(5000);
    const held = w.find(".actor-object").element;
    await w.setProps({ actor: run(2) });
    expect(w.find(".actor-object").element).toBe(held);
    expect(w.find(".actor-object").text()).toContain("2 of 3 checks ended");
    expect(w.find(".actor-avatar").attributes("data-still")).toBeDefined();
    w.unmount();
  });

  test("a hidden window plays nothing, and still says what changed", () => {
    visible("hidden");
    const { actor, beat, said } = watched(of(running));
    actor.value = of({ state: "verifying", attempts: 1, agent: "codex" });
    expect([beat.value.beat, said.value]).toEqual(["none", "Verifying: Validating the changes"]);
  });

  test("another job in the same place plays and says nothing", () => {
    visible("visible");
    const { actor, beat, said } = watched(of(running));
    actor.value = jobActor(job({ jobId: "job-2", state: "verifying", attempts: 1 }));
    expect([beat.value.beat, said.value]).toEqual(["none", ""]);
  });

  test("the scene marks its face still unless a record changed, and keeps the held thing's element on a refresh", async () => {
    visible("visible");
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const w = mount(ActorScene, { props: { actor: of(running) }, ...plugins, attachTo: document.body });
    clock.mockReturnValue(5000);
    expect(w.find(".actor-avatar").attributes("data-still")).toBeDefined();
    const held = w.find(".actor-object").element;
    await w.setProps({ actor: of(running) });
    expect(w.find(".actor-object").element).toBe(held);
    expect(w.find(".actor-avatar").attributes("data-still")).toBeDefined();
    await w.setProps({ actor: of({ state: "verifying", attempts: 1, agent: "codex" }) });
    await nextTick();
    expect(w.find(".actor-avatar").attributes("data-still")).toBeUndefined();
    expect(w.find(".actor-object").element).not.toBe(held);
    expect(w.find("[role=status]").text()).toBe("Verifying: Validating the changes");
    w.unmount();
  });

  test("it holds no timer, frame or listener: nothing to leak when the screen goes", () => {
    const spies = [
      vi.spyOn(globalThis, "setTimeout"),
      vi.spyOn(globalThis, "setInterval"),
      vi.spyOn(globalThis, "requestAnimationFrame"),
      vi.spyOn(document, "addEventListener"),
      vi.spyOn(window, "addEventListener"),
    ];
    const w = mount(ActorScene, { props: { actor: of(running) }, ...plugins });
    w.unmount();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe("ActorSummary", () => {
  test("only groups with jobs are shown, each count named with who is in it, and a press opens that group", async () => {
    const groups = [
      { group: "needs-you", label: "Need you", count: 1, roles: [{ role: "guardian" as const, kind: "human" as const, count: 1 }] },
      {
        group: "active",
        label: "Working",
        count: 3,
        roles: [
          { role: "builder" as const, kind: "agent" as const, count: 2 },
          { role: "verifier" as const, kind: "local-engine" as const, count: 1 },
        ],
      },
      { group: "done", label: "Done", count: 0, roles: [] },
    ];
    const w = mount(ActorSummary, { props: { groups }, ...plugins });
    const buttons = w.findAll("button");
    // Who is at work is said in words, and only for the group that is at work.
    expect(buttons.map((b) => b.attributes("aria-label"))).toEqual(["1 need you: show them", "3 working (2 agents, 1 in validation): show them"]);
    expect(buttons[1]?.text()).toContain("2 agents, 1 in validation");
    expect(buttons[0]?.text()).not.toMatch(/guardian|coordinator/i);
    await buttons[1]?.trigger("click");
    expect(w.emitted("open")).toEqual([["active"]]);
  });
});
