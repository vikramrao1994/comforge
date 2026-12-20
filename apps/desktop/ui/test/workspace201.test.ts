/**
 * Issue #201 in the window: repositories are described once a minute and shown at once from what
 * was read; a refresh reads only what can have changed; the repository opens on its overview; the
 * workflow shows its executions at their stages; the execution map is keyboard-operable; the top
 * bar keeps three facts apart.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import App from "../App.vue";
import { POLL_MS, REPOSITORY_FRESH_MS, SLOW_READ_MS, useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { event, type Fake, fakeBridge, job } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => vi.useRealTimers());

async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, store: useDispatcher() };
}
const doctors = (b: Fake) => b.calls.filter((c) => c.name === "repositoryRead:repositoryDoctor").length;

describe("repositories", () => {
  test("a second visit within a minute runs no doctor and shows the rows at once; Refresh reads again", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repositories" });
    await flushPromises();
    expect(doctors(bridge)).toBe(1);
    expect(wrapper.text()).toContain("example/widgets");
    expect(wrapper.text()).toContain("Setup needed");
    store.go({ name: "inbox" });
    await flushPromises();
    store.go({ name: "repositories" });
    // Shown on the first render, before any read: the store kept it.
    await nextTick();
    expect(wrapper.text()).toContain("Setup needed");
    await flushPromises();
    expect(doctors(bridge)).toBe(1);
    await wrapper.get('[aria-label="Read every repository again"]').trigger("click");
    await flushPromises();
    expect(doctors(bridge)).toBe(2);
    // Older than a minute: read again on the next visit.
    await vi.advanceTimersByTimeAsync(REPOSITORY_FRESH_MS + 1);
    store.go({ name: "inbox" });
    await flushPromises();
    store.go({ name: "repositories" });
    await flushPromises();
    expect(doctors(bridge)).toBe(3);
    wrapper.unmount();
  });

  test("the doctors of several repositories run one at a time", async () => {
    const bridge = fakeBridge();
    const { store } = await open(bridge);
    if (store.config?.config) store.config.config.repositories.gadgets = { repository: "example/gadgets", repositoryId: 7, checkout: "/work/gadgets" };
    let inFlight = 0;
    let most = 0;
    const read = bridge.repositoryRead.bind(bridge);
    bridge.repositoryRead = async (...args: Parameters<typeof read>) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await Promise.resolve();
      try {
        return await read(...args);
      } finally {
        inFlight -= 1;
      }
    };
    await store.describeRepositories(true);
    expect(most).toBe(1);
    expect(Object.keys(store.repositories).sort()).toEqual(["gadgets", "widgets"]);
  });

  test("a repository opens on its overview: readiness, one next step, paths under Advanced", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets" });
    await flushPromises();
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("Overview");
    expect(wrapper.findAll('[role="tab"]').map((t) => t.text())).toEqual(["Overview", "Permissions", "Governance", "Automation"]);
    expect(wrapper.text()).toContain("Comforge is not set up in this repository.");
    expect(wrapper.get("#panel-overview details").attributes("open")).toBeUndefined();
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "Set up Comforge")
      ?.trigger("click");
    await flushPromises();
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("Governance");
    wrapper.unmount();
  });
});

describe("refreshes", () => {
  test("an idle refresh does not read the configuration again until a minute has passed", async () => {
    const bridge = fakeBridge();
    const { wrapper } = await open(bridge);
    const configs = () => bridge.calls.filter((c) => c.name === "read:configRead").length;
    const first = configs();
    for (let i = 0; i < 5; i += 1) await vi.advanceTimersByTimeAsync(POLL_MS);
    await flushPromises();
    expect(configs()).toBe(first);
    await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
    await flushPromises();
    expect(configs()).toBeGreaterThan(first);
    wrapper.unmount();
  });
});

describe("workflows and executions", () => {
  test("the workflow is a lane of stages over one inspector, with the executions and their agents at each stage", async () => {
    const bridge = fakeBridge({
      jobs: [job(), job({ jobId: `job-${"2".repeat(32)}`, issue: 7, ticket: "WIDGET-7", state: "running", authorized: true, attempts: 1, agent: "codex" })],
    });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "workflows" });
    await flushPromises();
    expect(wrapper.find("h1").text()).toBe("Workflows");
    const tabs = wrapper.findAll('.flow-lane [role="tab"]');
    expect(tabs.map((t) => t.get(".exec-name").text())).toEqual([
      "Specification",
      "Owner authorization",
      "Agent",
      "Verification",
      "Delivery",
      "Pull request checks",
      "Human review",
      "Cleanup",
    ]);
    // One short label per stage in the lane; the explanation is in the inspector's disclosure.
    expect(tabs[2]?.get(".exec-state").text()).toBe("Governed checkout");
    expect(tabs[2]?.text()).toContain("1 here");
    expect(wrapper.text()).toContain("1 need");
    // The agent stage is selected first: its execution, with the recorded agent.
    const panel = () => wrapper.get('[role="tabpanel"]');
    expect(panel().text()).toContain("#7 WIDGET-7");
    expect(panel().text()).toContain("Codex");
    expect(panel().text()).toContain("Running");
    await wrapper.get(".flow-lane").trigger("keydown", { key: "ArrowLeft" });
    await flushPromises();
    expect(panel().text()).toContain("#42 WIDGET-42");
    expect(panel().text()).toContain("you, in a system dialog");
    await panel()
      .findAll("button")
      .find((b) => b.text() === "Open execution")
      ?.trigger("click");
    await flushPromises();
    expect(wrapper.find("h1").text()).toBe("#42 WIDGET-42");
    wrapper.unmount();
  });

  test("a job's execution: stages as tabs over one inspector, arrows move, the inspector names its source", async () => {
    const id = `job-${"1".repeat(32)}`;
    const bridge = fakeBridge({
      jobs: [job({ state: "failed", reason: "verification-failed", authorized: true, attempts: 1 })],
      events: [
        event(id, 5, { type: "transition", from: "running", to: "verifying" }),
        event(id, 6, { type: "transition", from: "verifying", to: "failed", reasonCode: "verification-failed" }),
      ],
    });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: id });
    await flushPromises();
    const selected = () => wrapper.get('[role="tab"][aria-selected="true"]');
    expect(selected().text()).toContain("Verification");
    expect(selected().text()).toContain("Failed");
    const panel = wrapper.get('[role="tabpanel"]');
    expect(panel.text()).toContain("verification-failed");
    expect(panel.text()).toContain("Recorded event");
    expect(wrapper.findAll('.exec-stages [role="tab"]').filter((t) => t.attributes("tabindex") === "0")).toHaveLength(1);
    await wrapper.get(".exec-stages").trigger("keydown", { key: "ArrowLeft" });
    await flushPromises();
    expect(selected().text()).toContain("Agent");
    // Nothing in the map acts: no control is sent by reading it.
    expect(bridge.calls.some((c) => c.name === "control")).toBe(false);
    wrapper.unmount();
  });
});

describe("the top bar", () => {
  test("the dispatcher's state, a late heartbeat only when late, and this window's read are three facts", async () => {
    const bridge = fakeBridge({ runtime: "listening" });
    const { wrapper } = await open(bridge);
    const strip = () => wrapper.get(".strip").text();
    expect(strip()).toContain("Dispatcher");
    expect(strip()).not.toContain("Heartbeat late");
    expect(strip()).not.toContain("open decision");
    expect(strip()).toContain("Read ");
    bridge.state.fail.runtimeState = { code: "engine-lost", message: "the engine stopped", detail: {} };
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await flushPromises();
    expect(strip()).toContain("Out of date");
    wrapper.unmount();
  });
});
