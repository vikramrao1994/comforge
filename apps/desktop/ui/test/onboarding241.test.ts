/**
 * Issue #241: setting up a repository in the window, over a fake engine. What the stages say follows from
 * what was read; a plan is only ever written as it was shown; and an answer that comes late, for another
 * choice, commit or repository, changes nothing on the screen.
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, type Pinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { type Choices, firstOpen, grouped, incomplete, planParams, refusal, shownStages, supportsOnboarding } from "../onboarding.ts";
import { useOnboarding } from "../onboardingStore.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { RepositoryHandle } from "../types.ts";
import ui from "../ui.ts";
import { loadView } from "../views.ts";
import { nextStep } from "../workspace.ts";
import { useWorkspace } from "../workspaceStore.ts";
import { fakeAudits } from "./auditFixtures.ts";
import { type Fake, fakeBridge } from "./fake.ts";
import { fakeOnboarding, inspectionOf } from "./onboardingFixtures.ts";

const ENGINE = { cli: "0.32.0", dispatch: "0.10.0" };
const folder = (n: number): RepositoryHandle => ({
  handle: `repo-${n}`,
  path: `/work/api-${n}`,
  repository: `example/api-${n}`,
  remote: "github",
  head: "c0ffee1234567890c0ffee1234567890c0ffee12",
  branch: "main",
});
let bridge: Fake;
let wrapper: VueWrapper;
let pinia: Pinia;
async function settle() {
  // What the window of the test before still finishes can make its own stores the active ones again.
  setActivePinia(pinia);
  for (let i = 0; i < 6; i++) await flushPromises();
}
async function open(state: Partial<Fake["state"]> = {}) {
  pinia = createPinia();
  setActivePinia(pinia);
  bridge = fakeBridge({
    engine: ENGINE,
    configured: false,
    jobs: [],
    runtime: "stopped",
    local: [folder(1), folder(2)],
    audit: fakeAudits(),
    onboarding: fakeOnboarding(),
    ...state,
  });
  useBridge(bridge);
  wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await settle();
  // The window opens the folder that was used last by itself; the person goes on from there.
  await vi.waitFor(() => {
    expect(useDispatcher(pinia).boot).not.toBeNull();
    expect(useWorkspace(pinia).local).not.toBeNull();
  });
  await settle();
  // A screen's code is read when it is first shown: waited for, so that a busy computer is no failure.
  await loadView("onboarding");
  useDispatcher(pinia).go({ name: "onboarding", handle: "repo-1" });
  await settle();
}
const button = (name: string | RegExp) => {
  const b = wrapper.findAll("button").find((x) => (typeof name === "string" ? x.text().startsWith(name) : name.test(x.text())));
  if (!b)
    throw new Error(
      `no button ${name}; there are: ${wrapper
        .findAll("button")
        .map((x) => x.text())
        .join(" | ")}`,
    );
  return b;
};
const click = async (name: string | RegExp) => {
  await button(name).trigger("click");
  await settle();
};
const path = async (value: string) => {
  await wrapper.get(`input[name="setup-path"][value="${value}"]`).setValue(true);
  await settle();
};
const asked = (name: string) => bridge.calls.filter((c) => c.name === name);
const stage = () => wrapper.get('[aria-current="step"]').text();
const setup = () => useOnboarding(pinia).of({ key: null, handle: "repo-1" });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => wrapper?.unmount());

describe("the projection", () => {
  const read = (files: string[], onBase = false) => inspectionOf({ files, onBase, head: "h", customized: false });
  test("continues where something is open, and never calls a local draft verified", () => {
    expect(firstOpen(read([]).stages)).toBe("configure");
    expect(firstOpen(read(["comforge.config.json"]).stages)).toBe("connect");
    const written = read(["comforge.config.json", ".claude/skills/comforge-history/SKILL.md"]);
    expect(firstOpen(written.stages)).toBe("verify");
    expect(written.stages.find((s) => s.id === "verify")?.state).toBe("open");
  });
  test("choices are asked for as they are, and an incomplete one says what is missing", () => {
    const c = { profile: "connected" as const, capabilities: ["mcp"], agents: [], baseBranch: "" };
    expect(incomplete(c)).toContain("coding agents");
    expect(incomplete({ ...c, profile: "custom", capabilities: [] })).toContain("at least one");
    expect(incomplete({ ...c, profile: "assurance", baseBranch: "--force" })).toContain("not a branch name");
    expect(planParams({ ...c, profile: "assurance", agents: ["codex"] })).toEqual({ profile: "assurance" });
    expect(planParams({ ...c, agents: ["codex"], baseBranch: "trunk" })).toEqual({ profile: "connected", agents: ["codex"], baseBranch: "trunk" });
  });
  test("an agent that is nowhere is left out; a refusal says what to do", () => {
    expect(grouped(read([]).observations).flatMap((g) => g.items.map((i) => i.id))).not.toContain("opencode");
    expect(refusal({ code: "stale", message: "x", detail: { reason: "HEAD_MOVED" } })).toEqual({ text: expect.stringContaining("new commit"), again: true });
    expect(refusal({ code: "io", message: "disk full" })).toEqual({ text: "disk full", again: false });
  });
  test("done is said of what the person chose, not of what the engine recommends", () => {
    const i = read(["comforge.config.json", ".claude/skills/comforge-history/SKILL.md"]);
    const of = (c: Partial<Choices>, now?: { adds: number | null; written: boolean }) =>
      Object.fromEntries(shownStages(i, { profile: "connected", capabilities: [], agents: ["claude-code"], baseBranch: "", ...c }, now).map((s) => [s.id, s]));
    expect(of({}).connect).toMatchObject({ state: "done" });
    expect(of({}).configure?.state).toBe("done");
    expect(of({ agents: ["codex"] }).connect).toMatchObject({ state: "open", detail: expect.stringContaining("Codex") });
    expect(of({ agents: ["codex"] }).configure?.state).toBe("unknown");
    expect(of({ profile: "factory" }).configure?.state).toBe("unknown");
    expect(of({ agents: ["codex"] }, { adds: 5, written: false }).configure?.state).toBe("open");
    expect(of({ agents: ["codex"] }, { adds: null, written: true }).configure?.state).toBe("done");
  });
  test("an engine without the plan keeps the earlier way", () => {
    expect([supportsOnboarding({ cli: "0.31.0" }), supportsOnboarding({ cli: "0.32.0" }), supportsOnboarding(null)]).toEqual([false, true, false]);
    const f = { key: null, handle: "r", policies: {}, audit: null, audits: true, onboarding: { state: "uninitialized" } as never };
    expect(nextStep(f)?.do).toBe("audit");
    expect(nextStep({ ...f, setup: true })?.do).toBe("setup");
  });
});

describe("the four stages", () => {
  test("opening only reads: files and Git, no write, no start, no other method", async () => {
    await open();
    expect(stage()).toContain("Discover");
    expect(wrapper.text()).toContain("Nothing of the repository ran");
    expect(asked("repositoryRead:onboardingInspect")).toHaveLength(1);
    expect(bridge.calls.filter((c) => /Preview|Apply|auditStart|control|runtimeStart|configSave/.test(c.name))).toEqual([]);
  });

  test("a folder is set up without a dispatcher: choose, read the plan, write it, look at the commit", async () => {
    await open();
    await click("Choose where to start");
    expect(wrapper.get('input[value="connected"]').element).toHaveProperty("checked", true);
    expect(wrapper.text()).toContain("Choosing one allows nothing");
    await click("Preview the files");
    expect(asked("repositoryPreview")[0]?.args).toEqual(["repo-1", "onboarding", { profile: "connected", agents: ["claude-code"] }]);
    expect(wrapper.text()).toContain("Nothing is written yet");
    expect(wrapper.text()).toContain("the trusted base branch is main");
    expect(wrapper.text()).not.toContain("Open questions");
    expect(wrapper.text()).toContain("npm install --save-dev --save-exact @comforge/mcp");
    expect(asked("repositoryApply")).toEqual([]);
    await click(/^Write 6 files/);
    expect(asked("repositoryApply")[0]?.args).toEqual(["plan-onboarding", "po1"]);
    // Written, read again, and still a draft: the engine's stages say so, not this window.
    expect(asked("repositoryRead:onboardingInspect")).toHaveLength(2);
    expect(stage()).toContain("Verify");
    expect(wrapper.text()).toContain("Local draft");
    expect(wrapper.text()).not.toContain("On the base branch");
    await click("Connect");
    expect(wrapper.text()).toContain("has the current skills. Each agent keeps");
    await click("Verify");
    await click("Run a quick audit");
    expect(useDispatcher(pinia).route.name).toBe("health");
    expect(asked("auditStart")).toHaveLength(1);
  });

  test("what the person edited is named and kept; the opt-ins are said and never written", async () => {
    await open({ onboarding: fakeOnboarding({ customized: true }) });
    await click("Choose where to start");
    await click("Preview the files");
    expect(wrapper.text()).toContain("Needs your decision");
    expect(wrapper.text()).toContain("comforge-handover");
    expect(wrapper.text()).toContain("Left off, for you to add yourself");
    await click(/^Write/);
    expect(bridge.state.onboarding?.setup.files).not.toContain(".claude/skills/comforge-handover/SKILL.md");
  });

  test("the plan can go on in a terminal: one command that names it by its digest, and nothing for a question that is open", async () => {
    await open();
    await click("Choose where to start");
    await click("Preview the files");
    const command = wrapper.get('[aria-label="Command that writes this plan"]').text();
    expect(command).toBe(`comforge onboarding apply --profile connected --agents claude-code --expect-digest ${"3".repeat(64)} --execute`);
    expect(wrapper.text()).toContain("with Comforge 0.32.0");
    expect(asked("repositoryApply")).toEqual([]);
    wrapper.unmount();
    await open({ onboarding: fakeOnboarding({ twoBases: true }) });
    await click("Choose where to start");
    await click("Preview the files");
    expect(wrapper.find('[aria-label="Command that writes this plan"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Two branches are named as the trusted base");
    // How it is decided is said, and the way to look again is there.
    expect(wrapper.text()).toContain("The owner.");
    bridge.state.onboarding = fakeOnboarding();
    await click("Preview again");
    expect(wrapper.text()).not.toContain("Two branches");
  });

  test("a base branch that nothing names is asked for in this window's words", async () => {
    await open({ onboarding: fakeOnboarding({ noBase: true }) });
    await click("Choose where to start");
    await click("Preview the files");
    expect(wrapper.text()).toContain("Which branch is the base?");
    expect(wrapper.text()).toContain("under Base branch");
    expect(wrapper.text()).not.toContain("--ask-remote");
  });

  test("while two bases are in question nothing can be written", async () => {
    await open({ onboarding: fakeOnboarding({ twoBases: true }) });
    await click("Choose where to start");
    await click("Preview the files");
    expect(button(/^Write/).element).toHaveProperty("disabled", true);
  });

  test("an audit without a report is never a clean one, and can be asked for again", async () => {
    await open();
    const run = { runId: "r", startedAt: "2026-12-31T08:00:00.000Z", commit: "c0ffee1234567890c0ffee1234567890c0ffee12", current: true, counts: {} };
    const look = async (over: object) => {
      useWorkspace(pinia).of({ key: null, handle: "repo-1" }).audit = { ...run, ...over } as never;
      await click("Verify");
      return wrapper.text();
    };
    for (const state of ["failed", "cancelled"]) {
      expect(await look({ state, hasReport: false })).not.toMatch(/nothing found|No finding/);
      expect(wrapper.text()).toContain("no report");
      button("Run a quick audit");
    }
    expect(await look({ state: "running", hasReport: false })).not.toMatch(/nothing found|No finding/);
    button("Watch the audit");
    expect(await look({ state: "completed", hasReport: true })).toContain("No finding");
    button("Open the report");
  });

  test("the focus goes to an answer only for the person who waited for it", async () => {
    let answer = () => {};
    await open();
    await click("Choose where to start");
    const real = bridge.repositoryPreview.bind(bridge);
    bridge.repositoryPreview = async (...args) => {
      await new Promise<void>((done) => {
        answer = done;
      });
      return real(...args);
    };
    const field = () => wrapper.get("#setup-base").element as HTMLInputElement;
    wrapper
      .findAll("details")
      .find((d) => d.text().startsWith("Base branch"))
      ?.element.setAttribute("open", "");
    (button("Preview the files").element as HTMLElement).focus();
    await button("Preview the files").trigger("click");
    field().focus();
    await wrapper.get("#setup-base").setValue("rel");
    answer();
    await settle();
    expect(document.activeElement).toBe(field());
    // Emptied again, the field is still there under the cursor.
    await wrapper.get("#setup-base").setValue("");
    await settle();
    expect(document.activeElement).toBe(field());
    expect((field().closest("details") as HTMLDetailsElement).open).toBe(true);
  });

  test("a new commit takes the plan away and says so; a merged setup is called no draft", async () => {
    await open();
    await click("Choose where to start");
    await click("Preview the files");
    (bridge.state.onboarding as ReturnType<typeof fakeOnboarding>).setup.head = "d".repeat(40);
    await click("Read again");
    expect(wrapper.text()).toContain("There is a new commit since you looked at the plan");
    await click("Preview the files");
    await click(/^Write/);
    expect(wrapper.text()).toContain("They are a local draft");
    (bridge.state.onboarding as ReturnType<typeof fakeOnboarding>).setup.onBase = true;
    await click("Read again");
    expect(wrapper.text()).not.toContain("local draft");
  });

  test("Codex is told who writes its skills; an agent after the setup is told not to set up again", async () => {
    await open();
    await click("Connect");
    expect(wrapper.text()).toContain("Codex keeps its own skills folder read-only");
    expect(wrapper.get('[aria-label="Text for a coding agent"]').text()).not.toContain("do not set it up again");
    await click("Configure");
    await click("Preview the files");
    await click(/^Write/);
    await click("Connect");
    expect(wrapper.get('[aria-label="Text for a coding agent"]').text()).toContain("do not set it up again");
  });

  test("assurance asks for no agent, and its Connect stage says it is not needed", async () => {
    await open();
    await click("Choose where to start");
    await path("assurance");
    expect(wrapper.text()).not.toContain("Coding agents that work here");
    await click("Preview the files");
    expect(asked("repositoryPreview")[0]?.args[2]).toEqual({ profile: "assurance" });
  });

  test("nothing written is no draft; a path without agents has no open agent step, and a write is said where the person is", async () => {
    await open();
    await click("Verify");
    expect(wrapper.text()).toContain("Nothing set up");
    expect(wrapper.text()).not.toContain("Local draft");
    await click("Configure");
    await path("assurance");
    await click("Preview the files");
    await click(/^Write 4 files/);
    expect(stage()).toContain("Verify");
    expect(wrapper.text()).toContain("4 files written here.");
    expect(wrapper.text()).toContain("Local draft");
    expect(button("Connect").text()).toContain("not part of this path");
  });

  test("custom needs a part before anything can be previewed", async () => {
    await open();
    await click("Choose where to start");
    await path("custom");
    expect(wrapper.text()).toContain("Choose at least one part.");
    expect(button("Preview the files").attributes("disabled")).toBeDefined();
  });
});

describe("late and refused answers", () => {
  /** Holds the next answer of a bridge method until it is let go. */
  function hold(name: "repositoryRead" | "repositoryPreview" | "repositoryApply") {
    const real = bridge[name] as (...a: unknown[]) => Promise<unknown>;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    (bridge as unknown as Record<string, unknown>)[name] = async (...a: unknown[]) => {
      const answer = await real(...a);
      await gate;
      return answer;
    };
    return () => {
      (bridge as unknown as Record<string, unknown>)[name] = real;
      release();
    };
  }

  test("a plan for an earlier choice never appears", async () => {
    await open();
    await click("Choose where to start");
    const release = hold("repositoryPreview");
    await click("Preview the files");
    await path("assurance");
    release();
    await settle();
    expect(setup().plan).toBeNull();
    expect(setup().planning).toBe(false);
    expect(wrapper.text()).not.toContain("The plan:");
  });

  test("an answer for a repository left meanwhile stays with it, and the choices are there on return", async () => {
    await open();
    await click("Choose where to start");
    await path("factory");
    const release = hold("repositoryPreview");
    await click("Preview the files");
    useDispatcher(pinia).go({ name: "onboarding", handle: "repo-2" });
    await settle();
    release();
    await settle();
    expect(wrapper.text()).toContain("example/api-2");
    expect(wrapper.text()).not.toContain("The plan:");
    useDispatcher(pinia).go({ name: "onboarding", handle: "repo-1" });
    await settle();
    expect(setup().choices?.profile).toBe("factory");
    expect(wrapper.text()).toContain("The plan:");
  });

  test("a plan of another commit is gone once the repository was read again", async () => {
    await open();
    await click("Choose where to start");
    await click("Preview the files");
    const fake = bridge.state.onboarding;
    if (fake) fake.setup.head = "d".repeat(40);
    await click("Read again");
    expect(setup().plan).toBeNull();
    expect(stage()).toContain("Configure");
  });

  test("a stale plan is refused in words, writes nothing, and can be made again", async () => {
    await open({ fail: { repositoryApply: { code: "stale", message: "not what this plan was made for", detail: { reason: "INPUT_CHANGED" } } } });
    await click("Choose where to start");
    await click("Preview the files");
    await click(/^Write/);
    expect(wrapper.text()).toContain("A file the plan was made from has changed.");
    expect(setup().written).toBeNull();
    await click("Preview the files");
    expect(wrapper.text()).toContain("The plan:");
  });

  test("declining the native question is no error", async () => {
    await open({ fail: { repositoryApply: { code: "cancelled", message: "nothing was written", detail: {} } } });
    await click("Choose where to start");
    await click("Preview the files");
    await click(/^Write/);
    expect(wrapper.text()).toContain("Nothing was written.");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  test("a person who went on while it was written stays where they are, and reads the outcome there", async () => {
    await open();
    await click("Choose where to start");
    await click("Preview the files");
    const release = hold("repositoryApply");
    await button(/^Write/).trigger("click");
    await click("Discover");
    release();
    await settle();
    expect(stage()).toContain("Discover");
    expect(wrapper.text()).toContain("6 files written here.");
  });

  test("a second press while it is being written asks once", async () => {
    await open();
    await click("Choose where to start");
    await click("Preview the files");
    const release = hold("repositoryApply");
    const write = button(/^Write/);
    await write.trigger("click");
    await write.trigger("click");
    await settle();
    release();
    await settle();
    expect(asked("repositoryApply")).toHaveLength(1);
  });

  test("a folder that is gone and an engine that cannot read it say so", async () => {
    await open({ fail: { "repositoryRead:onboardingInspect": { code: "usage", message: "is not inside a Git repository", detail: {} } } });
    expect(wrapper.text()).toContain("is not inside a Git repository");
    useDispatcher(pinia).go({ name: "onboarding", handle: "repo-9" });
    await settle();
    expect(wrapper.text()).toContain("not open any more");
  });

  test("an older engine leads to the earlier setup and is asked nothing", async () => {
    await open({ engine: { cli: "0.31.0", dispatch: "0.10.0" } });
    expect(wrapper.text()).toContain("This needs engine 0.32.0");
    expect(asked("repositoryRead:onboardingInspect")).toEqual([]);
  });
});
