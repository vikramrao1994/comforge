/**
 * Issue #214: the window never goes blank. The first test is the failure as it happened: the
 * engine's own record of a refused launch, and a status that changes on every read.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, getActivePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import refusedStatus from "../../contract/status-refused.json";
import App from "../App.vue";
import { describe as describeError, health, note, resetHealth, type WindowError } from "../health.ts";
import { jobStatus } from "../presentation.ts";
import { LATE_MS, LOST_MS, POLL_MS, useBridge, useDispatcher } from "../store.ts";
import type { JobSummary } from "../types.ts";
import ui from "../ui.ts";
import { openWindow } from "../window.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

/** The job as the pinned engine reports it (engine/test/statusContract.test.ts keeps the file true). */
const REFUSED = refusedStatus as JobSummary;

const shown: { close(): void }[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  sessionStorage.clear();
  resetHealth();
});
afterEach(() => {
  for (const w of shown.splice(0)) w.close();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The window as main.ts opens it, over a fake native side. */
async function open(bridge: Fake, reload = () => {}) {
  useBridge(bridge);
  const root = document.createElement("div");
  document.body.append(root);
  const w = openWindow(root, { version: "0.0.0", reload });
  shown.push(w);
  await flushPromises();
  return { root, store: useDispatcher(getActivePinia()), close: w.close };
}
const poll = async (ms = POLL_MS) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};
const press = async (root: HTMLElement, label: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label}`);
  b.click();
  await flushPromises();
};
/** A record nothing can read: every field of it throws. Stands for the next wrong assumption. */
const poisoned = (over = {}) => new Proxy(job(over), { get: (t, k) => (k === "state" || k === "jobId" ? Reflect.get(t, k) : raise()) });
const raise = (): never => {
  throw new TypeError("a private word");
};

describe("a record that blanked the window", () => {
  test("a blocked job with a launch finding stays on a drawn screen, poll after poll", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const refused = REFUSED;
    const bridge = fakeBridge({ jobs: [refused] });
    useBridge(bridge);
    const errors: unknown[] = [];
    const wrapper = mount(App, { global: { plugins: [pinia, ui], config: { errorHandler: (e) => void errors.push(e) } }, attachTo: document.body });
    await flushPromises();
    for (let n = 1; n <= 4; n += 1) {
      // As in life: something in the status is new on every read.
      bridge.state.jobs = [{ ...refused, updatedAt: `2026-12-18T10:00:0${n}.000Z` }];
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await flushPromises();
    }
    expect(errors.map(String)).toEqual([]);
    expect(wrapper.find(".rail").exists()).toBe(true);
    expect(wrapper.find("[data-job]").exists()).toBe(true);
    wrapper.unmount();
  });
});

describe("a refused launch, as the engine reports it", () => {
  test("says what was missing and that no launch was used", () => {
    const s = jobStatus(REFUSED);
    expect(s.headline).toBe("Not started: The validation command needs cargo: add its directory");
    expect(s.next).toContain("No launch was used");
  });
});

describe("what one unreadable record may cost", () => {
  test("a job whose record cannot be read is one row that says so", () => {
    const s = jobStatus(poisoned({ state: "blocked" }));
    expect(s.label.text).toBe("Record not readable");
    expect(s.phase).toBe("unknown");
    expect(s.action).toBeNull();
  });
});

describe("a window that cannot draw", () => {
  test("says so, keeps the details to allowlisted facts, and draws again over the same state", async () => {
    const bridge = fakeBridge();
    const { root, store } = await open(bridge);
    expect(health()).toMatchObject({ phase: "running", drawn: true, errors: [] });
    store.drafts = { "j:r": "half an answer" };
    // The shell's own drawing fails: what blanked the window in #214.
    const good = store.boot;
    store.boot = {
      ...good,
      get signing() {
        return raise();
      },
    } as never;
    await flushPromises();
    expect(root.querySelector("h1")?.textContent).toBe("Studio could not draw this window");
    expect(document.activeElement).toBe(root.querySelector("h1"));
    expect(health()).toMatchObject({ phase: "failed", drawn: true });
    const text = root.querySelector("pre")?.textContent ?? "";
    expect(JSON.parse(text).errors[0]).toMatchObject({ source: "draw", error: "TypeError", route: "inbox" });
    expect(text).not.toContain("private word");
    // Nothing runs behind it, and trying again loops nothing by itself.
    const calls = bridge.calls.length;
    await poll(POLL_MS * 5);
    expect(bridge.calls.length).toBe(calls);
    await press(root, "Try again");
    expect(root.querySelector(".rail")).not.toBeNull();
    expect(store.drafts).toEqual({ "j:r": "half an answer" });
    expect(health().phase).toBe("running");
    // Recovery only read.
    expect(bridge.calls.filter((c) => /control|runtimeStart|runtimeStop|repositoryApply/.test(c.name))).toEqual([]);
  });

  test("Reload interface loads the page once, on the overview", async () => {
    const reload = vi.fn();
    const { root, store } = await open(fakeBridge(), reload);
    store.go({ name: "settings" });
    store.boot = {
      ...store.boot,
      get signing() {
        return raise();
      },
    } as never;
    await flushPromises();
    await press(root, "Reload interface");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem("comforge.studio.window.v1") ?? "{}").route).toEqual({ name: "inbox" });
  });

  test("a screen that cannot draw keeps the navigation, and leaving it clears the notice", async () => {
    const { root, store } = await open(fakeBridge());
    // Read by the settings screen alone.
    store.boot = {
      ...store.boot,
      get prefs() {
        return raise();
      },
    } as never;
    store.go({ name: "settings" });
    await flushPromises();
    expect(root.querySelector("h1")?.textContent).toBe("This screen could not be drawn");
    expect(root.querySelector(".rail")).not.toBeNull();
    expect(health().errors.at(-1)).toMatchObject({ source: "view", route: "settings" });
    store.go({ name: "jobs" });
    await flushPromises();
    expect(root.querySelector("h1")?.textContent).toBe("Executions");
  });

  test("an exception in a handler or a promise is noted and changes nothing that is drawn", async () => {
    const { root } = await open(fakeBridge());
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new RangeError("x") }));
    expect(root.querySelector(".rail")).not.toBeNull();
    expect(health()).toMatchObject({ phase: "running", errors: [{ source: "promise", error: "RangeError" }] });
  });
});

describe("a start or a refresh without an answer", () => {
  test("a failed start shows its reason in a navigable shell, and the next refresh starts it", async () => {
    const bridge = fakeBridge();
    bridge.state.fail.bootstrap = { code: "engine-timeout", message: "the engine did not answer", detail: {} };
    const { root, store } = await open(bridge);
    expect(root.querySelector(".rail")).not.toBeNull();
    expect(root.textContent).toContain("the engine did not answer");
    expect(store.stale).toBe(true);
    bridge.state.fail.bootstrap = undefined;
    await poll();
    expect(store.boot).not.toBeNull();
    expect(store.stale).toBe(false);
    expect(root.querySelector("[data-job]")).not.toBeNull();
  });

  test("a start whose configuration was not read the first time still opens the setup when there is none", async () => {
    const bridge = fakeBridge({ configured: false, jobs: [] });
    bridge.state.fail["read:configRead"] = { code: "engine-lost", message: "the engine ended", detail: {} };
    const { store } = await open(bridge);
    expect(store.route.name).toBe("inbox");
    bridge.state.fail["read:configRead"] = undefined;
    await poll();
    expect(store.route.name).toBe("setup");
  });

  test("a lost answer is shown as out of date, then given up on: refreshing goes on, and the late answer changes nothing", async () => {
    const bridge = fakeBridge();
    const { store } = await open(bridge);
    const answer = bridge.runtimeState.bind(bridge);
    let late: (() => void) | null = null;
    bridge.runtimeState = () =>
      new Promise((done) => {
        late = () => void answer().then(done);
      });
    await poll();
    await poll(LATE_MS + POLL_MS);
    expect(store.stale).toBe(true);
    bridge.runtimeState = answer;
    await poll(LOST_MS);
    expect(store.stale).toBe(false);
    const read = store.lastRefreshed;
    (late as (() => void) | null)?.();
    await flushPromises();
    expect(store.refreshing).toBe(false);
    expect(store.lastRefreshed).toBe(read);
  });
});

describe("a reload of the interface", () => {
  test("keeps the place, the draft and the tab; a control in flight comes back as unknown and is never sent again", async () => {
    const id = job().jobId;
    const first = fakeBridge();
    first.control = () => new Promise(() => {});
    const a = await open(first);
    a.store.go({ name: "job", jobId: id });
    a.store.drafts = { [`${id}:r1`]: "use the second one" };
    a.store.jobTabs = { [id]: "files" };
    void a.store.control("cancel", { jobId: id });
    a.close();
    const second = fakeBridge();
    const b = await open(second);
    expect(b.store.route).toMatchObject({ name: "job", jobId: id });
    expect(b.store.drafts).toEqual({ [`${id}:r1`]: "use the second one" });
    expect(b.store.jobTabs).toEqual({ [id]: "files" });
    expect(Object.keys(b.store.uncertain)).toEqual([id]);
    await poll();
    expect(second.count("control")).toBe(0);
  });

  test("an unreadable or foreign saved state starts on the overview", async () => {
    sessionStorage.setItem("comforge.studio.window.v1", '{"route":{"name":"nowhere"},"drafts":[1],"uncertain":7}');
    const { store } = await open(fakeBridge());
    expect(store.route.name).toBe("inbox");
    expect(store.drafts).toEqual({});
  });
});

describe("what the window remembers of a failure", () => {
  test("the class, the place in the bundle and the component; never the message, and at most ten", () => {
    const e = new TypeError("token=hunter2 for Jane");
    e.stack = "TypeError: token=hunter2\n at x (tauri://localhost/assets/index-BFcH_6.js:12:345)";
    expect(describeError(e)).toEqual({ error: "TypeError", where: "index-BFcH_6.js:12:345" });
    expect(describeError("a string with words")).toEqual({ error: "Error", where: null });
    const odd = new Error("x");
    odd.name = "Jane Doe";
    expect(describeError(odd).error).toBe("Error");
    note("handler", e, "Job View <b>");
    note("handler", e, "Job View <b>");
    expect(health().errors).toHaveLength(1);
    expect(health().errors[0]?.component).toBeNull();
    for (let i = 0; i < 30; i += 1) note("handler", e, `C${i}`);
    expect(health().errors).toHaveLength(10);
    expect(health().errors.at(-1) as WindowError).toMatchObject({ n: 31, component: "C29" });
    expect(JSON.stringify(health())).not.toMatch(/hunter2|Jane/);
  });
});
