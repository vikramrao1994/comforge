/** Issue #211: a screen's code is read when it is needed. What if it cannot be, or not yet? */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, expect, test, vi } from "vitest";
import App from "../App.vue";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import * as screens from "../views.ts";
import { fakeBridge } from "./fake.ts";

const kept = { ...screens.views };
afterEach(() => void Object.assign(screens.views, kept));

vi.mock("../views.ts", async (original) => {
  const real = await original<typeof import("../views.ts")>();
  return { ...real, loadView: vi.fn(real.loadView), loadViews: vi.fn(real.loadViews) };
});

test("screens that cannot be read say so, each its own, and the last one chosen is shown when it can", async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  useBridge(fakeBridge());
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  screens.views.settings = undefined;
  screens.views.jobs = undefined;
  const refuse: Record<string, () => void> = {};
  vi.mocked(screens.loadView).mockImplementation(
    (name) =>
      new Promise((_, reject) => {
        refuse[name] = () => reject(new Error("unread"));
      }),
  );
  const store = useDispatcher();
  store.go({ name: "settings" });
  await flushPromises();
  expect(wrapper.find("main .skeleton").exists()).toBe(true);
  store.go({ name: "jobs" });
  await flushPromises();
  // The later screen fails first; the earlier one's failure must not hide it.
  refuse.jobs?.();
  await flushPromises();
  refuse.settings?.();
  await flushPromises();
  expect(wrapper.find("main h1").text()).toBe("This screen could not be opened");
  expect(wrapper.find(".rail").exists()).toBe(true);
  vi.mocked(screens.loadView).mockImplementation(async (name) => {
    screens.views[name] = kept[name];
  });
  await wrapper
    .findAll("main button")
    .find((b) => b.text() === "Try again")
    ?.trigger("click");
  await flushPromises();
  expect(wrapper.find("main h1").text()).toBe("Executions");
  wrapper.unmount();
});
