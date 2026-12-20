/**
 * Settings as grouped preference rows (issue #201): a boolean is a switch that shows what the
 * native side saved, a small exclusive choice is a radio group with the keyboard of the pattern,
 * a refused save keeps what was shown, and the last crash is said once, in Advanced.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { type Fake, fakeBridge } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => vi.useRealTimers());

async function settings(bridge: Fake, query?: string) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  useDispatcher().go({ name: "settings", ...(query ? { query } : {}) });
  await flushPromises();
  return wrapper;
}

describe("settings", () => {
  test("four tabs, one tab stop, arrows move between them", async () => {
    const wrapper = await settings(fakeBridge());
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((t) => t.text())).toEqual(["General", "Notifications", "Updates", "Advanced"]);
    expect(tabs.map((t) => t.attributes("tabindex"))).toEqual(["0", "-1", "-1", "-1"]);
    await wrapper.get('[role="tablist"][aria-label="Settings"]').trigger("keydown", { key: "ArrowRight" });
    await flushPromises();
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("Notifications");
    expect(wrapper.find("#settings-panel-notifications").exists()).toBe(true);
    wrapper.unmount();
  });

  test("notifications: grouped switches named by their labels; a change is saved whole and shown as saved", async () => {
    const bridge = fakeBridge();
    const wrapper = await settings(bridge, "notifications");
    const switches = wrapper.findAll('[role="switch"]');
    expect(switches.length).toBe(9);
    // No checkbox for an on/off choice.
    expect(wrapper.findAll('[role="checkbox"], input[type="checkbox"]').length).toBe(0);
    const approval = switches[0];
    expect(wrapper.get(`label[for="${approval?.attributes("id")}"]`).text()).toBe("Approval required");
    expect(approval?.attributes("aria-checked")).toBe("false");
    expect(approval?.attributes("aria-describedby")).toBeTruthy();
    await approval?.trigger("click");
    await flushPromises();
    const [saved] = bridge.calls.find((c) => c.name === "prefsSave")?.args as [Record<string, unknown>];
    expect(saved).toMatchObject({ notifyApproval: true, notifyRuntime: true, closeBehavior: "ask", updateCheck: true });
    expect(wrapper.findAll('[role="switch"]')[0]?.attributes("aria-checked")).toBe("true");
    // The two groups are named for what they are: what needs you, and what is optional.
    expect(wrapper.text()).toContain("Needs you");
    expect(wrapper.text()).toContain("Optional");
    wrapper.unmount();
  });

  test("a refused save keeps what was shown and says so", async () => {
    const bridge = fakeBridge();
    bridge.state.fail.prefsSave = { code: "prefs-failed", message: "the preferences could not be written", detail: {} };
    const wrapper = await settings(bridge, "notifications");
    await wrapper.findAll('[role="switch"]')[0]?.trigger("click");
    await flushPromises();
    expect(wrapper.findAll('[role="switch"]')[0]?.attributes("aria-checked")).toBe("false");
    expect(document.body.textContent).toContain("The preference was not saved");
    wrapper.unmount();
  });

  test("general: a small exclusive choice is a radio group; arrows choose, and the choice is saved", async () => {
    const bridge = fakeBridge();
    const wrapper = await settings(bridge);
    const close = wrapper.findAll('[role="radiogroup"]').find((g) => g.text().includes("Keep in the tray"));
    expect(close?.attributes("aria-labelledby")).toBeTruthy();
    expect(close?.findAll('[role="radio"]').map((r) => r.attributes("tabindex"))).toEqual(["0", "-1", "-1"]);
    await close?.trigger("keydown", { key: "ArrowRight" });
    await flushPromises();
    const [saved] = bridge.calls.find((c) => c.name === "prefsSave")?.args as [Record<string, unknown>];
    expect(saved.closeBehavior).toBe("tray");
    wrapper.unmount();
  });

  test("advanced: the last run's crash is said, sanitized as the native side recorded it", async () => {
    const bridge = fakeBridge({
      lastCrash: {
        at: "2026-12-20T08:58:43Z",
        version: "0.1.3",
        thread: "tokio-runtime-worker",
        message: "Cannot start a runtime from within a runtime.",
        location: "tokio-1.47.1/src/runtime/context.rs:12",
      },
    });
    const wrapper = await settings(bridge, "advanced");
    expect(wrapper.text()).toContain("The last run stopped unexpectedly");
    expect(wrapper.text()).toContain("0.1.3");
    expect(wrapper.text()).toContain("tokio-1.47.1/src/runtime/context.rs:12");
    wrapper.unmount();
  });
});
