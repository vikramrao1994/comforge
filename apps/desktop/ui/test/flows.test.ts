/**
 * The state-driven flows of issue #192, in the mounted window over the recording fake: a review
 * that goes stale when the job changes, a question replaced while it is being answered, delivery
 * that is not confirmed, a stale write refused without losing the draft, no double submit, no
 * motion or announcement on a refresh that read nothing new, and the place kept on the way back.
 */
import { type DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { appearance, reducedMotion, setAppearance } from "../appearance.ts";
import { POLL_MS, useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => {
  vi.useRealTimers();
  setAppearance({ theme: "system", motion: "system" });
});

async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, store: useDispatcher() };
}
const tick = async () => {
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await flushPromises();
};
type W = Awaited<ReturnType<typeof open>>["wrapper"] | Omit<DOMWrapper<Element>, "exists">;
const button = (wrapper: W, text: string) => {
  const found = wrapper.findAll("button").find((b) => b.text().includes(text));
  if (!found)
    throw new Error(
      `no button "${text}" in: ${wrapper
        .findAll("button")
        .map((b) => b.text())
        .join(" | ")}`,
    );
  return found;
};
const later = (minutes: number) => new Date(Date.UTC(2026, 11, 18, 10, minutes)).toISOString();

describe("an approval under review", () => {
  test("goes stale when the job's digest changes, cannot be approved, and is reviewed again", async () => {
    const bridge = fakeBridge();
    const { wrapper } = await open(bridge);
    await button(wrapper, "Review approval").trigger("click");
    await flushPromises();
    expect(button(wrapper, "Approve 1 launch").attributes("disabled")).toBeUndefined();
    // The issue's specification changes while the review is open: a new digest, a new record.
    bridge.state.digest = "b".repeat(64);
    bridge.state.jobs = [job({ updatedAt: later(5) })];
    await tick();
    expect(wrapper.text()).toContain("This job changed while you were reviewing it.");
    expect(button(wrapper, "Approve 1 launch").attributes("disabled")).toBeDefined();
    // What is shown is still the old digest: nothing replaced it behind the person's back.
    expect(wrapper.text()).toContain("a".repeat(64));
    await button(wrapper, "Review again").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("b".repeat(64));
    expect(wrapper.text()).not.toContain("This job changed while you were reviewing it.");
    await button(wrapper, "Approve 1 launch").trigger("click");
    await flushPromises();
    expect(bridge.calls.filter((c) => c.name === "control:authorizeLocal").map((c) => (c.args[0] as { expectDigest: string }).expectDigest)).toEqual([
      "b".repeat(64),
    ]);
    wrapper.unmount();
  });

  test("shows the exact digest beside the scope, not behind a disclosure", async () => {
    const { wrapper } = await open(fakeBridge());
    await button(wrapper, "Review approval").trigger("click");
    await flushPromises();
    const packet = wrapper.get(".packet[data-bound]");
    expect(packet.text()).toContain("a".repeat(64));
    expect(packet.element.closest("details")).toBeNull();
    wrapper.unmount();
  });
});

describe("a question", () => {
  const asking = (requestId: string, updatedAt: string) =>
    job({
      state: "running",
      authorized: true,
      attempts: 1,
      updatedAt,
      intervention: { requestId, kind: "question", state: "pending", text: `Question ${requestId}` },
    });

  test("replaced while it is being answered: the draft is kept and is not sent to the new one by itself", async () => {
    const bridge = fakeBridge({ jobs: [asking("req-1", later(0))] });
    const { wrapper } = await open(bridge);
    await button(wrapper, "Answer").trigger("click");
    await flushPromises();
    await wrapper.get("#answer").setValue("Version 2");
    bridge.state.jobs = [asking("req-2", later(3))];
    await tick();
    expect(wrapper.text()).toContain("A newer question replaced the one you were answering.");
    expect((wrapper.get("#answer").element as HTMLTextAreaElement).value).toBe("Version 2");
    expect(button(wrapper, "Send answer").attributes("disabled")).toBeDefined();
    await button(wrapper, "Answer this question").trigger("click");
    await flushPromises();
    await button(wrapper, "Send answer").trigger("click");
    await flushPromises();
    expect(bridge.calls.filter((c) => c.name === "control:answer").map((c) => (c.args[0] as { requestId: string }).requestId)).toEqual(["req-2"]);
    wrapper.unmount();
  });

  test("sent is not answered: the window waits for the record, and says answered only then", async () => {
    const bridge = fakeBridge({ jobs: [asking("req-1", later(0))] });
    const { wrapper } = await open(bridge);
    await button(wrapper, "Answer").trigger("click");
    await flushPromises();
    await wrapper.get("#answer").setValue("Version 2");
    await button(wrapper, "Send answer").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Answer sent. Waiting for the dispatcher to record it.");
    expect(wrapper.text()).not.toContain("Answered.");
    bridge.state.jobs = [
      job({ state: "running", authorized: true, attempts: 1, updatedAt: later(4), intervention: { requestId: "req-1", kind: "question", state: "answered" } }),
    ];
    await tick();
    expect(wrapper.text()).toContain("Answered.");
    expect(bridge.count("control:answer")).toBe(1);
    wrapper.unmount();
  });
});

describe("delivery and stopped jobs (smoke 002–004, synthetic)", () => {
  const HEAD = "c0ffee".padEnd(40, "0");
  test("004: a recorded pull request with delivery unconfirmed is shown as exactly that, with the full head, and is not retried", async () => {
    const stuck = job({ state: "uncertain", reason: "delivery-incomplete", authorized: true, attempts: 1, pullRequest: 61 });
    const bridge = fakeBridge({
      jobs: [stuck],
      records: { [stuck.jobId]: { head: HEAD, pullRequest: 61, delivery: { mode: "draft", result: "incomplete" } } },
    });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: stuck.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("Pull request #61 is recorded at the reported head · delivery not confirmed.");
    expect(wrapper.text()).toContain(HEAD);
    expect(wrapper.findAll("button").map((b) => b.text())).not.toContain("Retry…");
    expect(button(wrapper, "Reconcile").exists()).toBe(true);
    wrapper.unmount();
  });

  test("002: a used-up launch budget is said before a retry is offered", async () => {
    const spent = job({
      state: "blocked",
      reason: "authorization-exhausted",
      authorized: true,
      attempts: 3,
      launches: { used: 3, authorized: 3, remaining: 0 },
    });
    const { wrapper, store } = await open(fakeBridge({ jobs: [spent] }));
    store.go({ name: "job", jobId: spent.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("3 of 3 launches used · none left");
    expect(wrapper.text()).toContain("A retry needing a launch is refused");
    wrapper.unmount();
  });

  test("003: a verified head blocked by a delivery refusal says nothing was written, and that a retry needs no launch", async () => {
    const refused = job({ state: "blocked", reason: "delivery-refused", authorized: true, attempts: 1 });
    const { wrapper, store } = await open(fakeBridge({ jobs: [refused], records: { [refused.jobId]: { verifiedHead: HEAD, head: HEAD } } }));
    store.go({ name: "job", jobId: refused.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("delivery was refused before it wrote anything");
    expect(wrapper.text()).toContain(`verified head ${HEAD}`);
    wrapper.unmount();
  });
});

describe("writes", () => {
  test("a second click while the first control is in flight sends nothing", async () => {
    const stopped = job({ state: "blocked", reason: "preflight-failed" });
    const bridge = fakeBridge({ jobs: [stopped] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: stopped.jobId });
    await flushPromises();
    const retry = button(wrapper, "Retry");
    void retry.trigger("click");
    void retry.trigger("click");
    await flushPromises();
    expect(bridge.count("control:retry")).toBe(1);
    wrapper.unmount();
  });

  test("a control during a poll's read is followed by one more read, not dropped", async () => {
    const bridge = fakeBridge();
    const { store } = await open(bridge);
    const before = bridge.count("read:status");
    // A poll is reading; a control's refresh arrives meanwhile.
    const first = store.refresh();
    const second = store.refresh();
    await Promise.all([first, second]);
    await flushPromises();
    expect(bridge.count("read:status") - before).toBe(2);
  });

  test("a stale policy write keeps the draft and asks for a new preview, without an error alert", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "governance" });
    await flushPromises();
    const editor = () => wrapper.get('[aria-labelledby="policy-editor"]');
    await editor().get('input[aria-label="Command 1"]').setValue("go test -race ./...");
    await button(editor(), "Use these commands").trigger("click");
    await button(editor(), "Preview changes").trigger("click");
    await flushPromises();
    bridge.state.fail.repositoryApply = { code: "plan-stale", message: "that is not the preview you reviewed", detail: {} };
    await button(editor(), "Write file").trigger("click");
    await flushPromises();
    expect(editor().text()).toContain("Nothing was written: the file or the preview changed since you reviewed it.");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect((editor().get('input[aria-label="Command 1"]').element as HTMLInputElement).value).toBe("go test -race ./...");
    bridge.state.fail.repositoryApply = undefined;
    await button(editor(), "Preview again").trigger("click");
    await flushPromises();
    expect(bridge.count("repositoryPreview")).toBe(2);
    wrapper.unmount();
  });
});

describe("refreshes that read nothing new", () => {
  test("keep every status element and the live region's words as they were", async () => {
    // The first that waits is the next step's (#223, R1); this one has a row.
    const other = job({ jobId: `job-${"3".repeat(32)}`, issue: 77, ticket: "WIDGET-77", updatedAt: later(-9) });
    const bridge = fakeBridge({ jobs: [job(), other, job({ jobId: `job-${"2".repeat(32)}`, state: "running", authorized: true, attempts: 1 })] });
    const { wrapper } = await open(bridge);
    const badges = () => wrapper.findAll(".job-row [data-status]").map((w) => w.element);
    const live = () => wrapper.get('.strip [aria-live="polite"]').text();
    const [beforeBadges, beforeLive] = [badges(), live()];
    expect(beforeBadges).toHaveLength(2);
    await tick();
    await tick();
    expect(badges()).toEqual(beforeBadges);
    expect(badges().every((el, i) => el === beforeBadges[i])).toBe(true);
    expect(live()).toBe(beforeLive);
    // A real change replaces the one badge that changed, and only it.
    bridge.state.jobs = [job(), other, job({ jobId: `job-${"2".repeat(32)}`, state: "verifying", authorized: true, attempts: 1, updatedAt: later(9) })];
    await tick();
    const after = badges();
    expect(after[0]).toBe(beforeBadges[0]);
    expect(after[1]).not.toBe(beforeBadges[1]);
    wrapper.unmount();
  });

  test("the read time and the heartbeat's age are not in the live region; the dispatcher's state is", async () => {
    const { wrapper } = await open(fakeBridge());
    expect(wrapper.get(".strip").text()).toContain("Read ");
    const live = wrapper.get('.strip [aria-live="polite"]').text();
    expect(live).not.toContain("Read ");
    expect(live).not.toContain("heartbeat");
    expect(live).toContain("Dispatcher");
    expect(live).toContain("need");
    wrapper.unmount();
  });

  test("an inbox whose queue cannot be read is never shown as empty", async () => {
    const bridge = fakeBridge({ jobs: [] });
    const { wrapper } = await open(bridge);
    expect(wrapper.text()).toContain("Nothing needs you");
    bridge.state.fail["read:status"] = { code: "engine-lost", message: "the engine stopped", detail: {} };
    await tick();
    expect(wrapper.text()).not.toContain("Nothing needs you");
    expect(wrapper.text()).toContain("Not known right now");
    wrapper.unmount();
  });
});

describe("the place kept on the way back", () => {
  test("the jobs filter and search survive opening a job, and focus returns to its row", async () => {
    const bridge = fakeBridge({ jobs: [job(), job({ jobId: `job-${"3".repeat(32)}`, ticket: "WIDGET-7", issue: 7, state: "cancelled" })] });
    const { wrapper, store } = await open(bridge);
    await wrapper
      .findAll("nav button")
      .find((b) => b.text().startsWith("Executions"))
      ?.trigger("click");
    await flushPromises();
    await button(wrapper, "All").trigger("click");
    await wrapper.get("#job-search").setValue("WIDGET-7");
    await flushPromises();
    expect(wrapper.findAll(".job-row")).toHaveLength(1);
    await button(wrapper, "#7 WIDGET-7").trigger("click");
    await flushPromises();
    expect(wrapper.find("h1").text()).toBe("#7 WIDGET-7");
    await button(wrapper, "Executions").trigger("click");
    await flushPromises();
    expect(store.jobFilter).toEqual({ scope: "all", query: "WIDGET-7" });
    expect(wrapper.findAll(".job-row")).toHaveLength(1);
    expect(document.activeElement?.textContent?.trim()).toBe("#7 WIDGET-7");
    wrapper.unmount();
  });
});

describe("appearance", () => {
  test("a chosen theme and reduced motion apply to the whole window at once, and are kept", () => {
    setAppearance({ theme: "dark", motion: "reduce" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dataset.motion).toBe("reduce");
    expect(reducedMotion()).toBe(true);
    expect(JSON.parse(localStorage.getItem("comforge-desktop-appearance") ?? "{}")).toEqual({ theme: "dark", motion: "reduce" });
    setAppearance({ theme: "light", motion: "system" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.dataset.motion).toBeUndefined();
    expect(appearance.value).toEqual({ theme: "light", motion: "system" });
  });
});
