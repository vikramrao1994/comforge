import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import App from "../App.vue";
import { execution } from "../execution.ts";
import { checksNote } from "../model.ts";
import { changesFor, setFollowUp } from "../permissions.ts";
import { checksNeedYou, inbox, jobStatus } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DispatchConfig, JobChecks, JobSummary } from "../types.ts";
import ui from "../ui.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

// Issue #198, second revision: what follows a delivery, in the window. Synthetic data only.

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
});
async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, store: useDispatcher() };
}
const button = (wrapper: ReturnType<typeof mount>, text: string) => {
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

const HEAD = "c".repeat(40);
const checks = (over: Partial<JobChecks> = {}): JobChecks => ({
  state: "failing",
  verdict: "failing",
  complete: true,
  requiredKnown: true,
  head: HEAD,
  checkedAt: "2026-12-20T10:00:00.000Z",
  actionable: ["test"],
  infrastructure: [],
  ...over,
});
const delivered = (over: Partial<JobSummary> = {}) =>
  job({
    jobId: `job-${"1".repeat(32)}`,
    state: "completed",
    reason: null,
    authorized: true,
    attempts: 1,
    pullRequest: 61,
    nextAction: null,
    ci: checks(),
    ...over,
  });

describe("checks and follow-up in the model", () => {
  test("a failing head needs the owner unless a round of its own runs for that head", () => {
    const root = delivered();
    expect(checksNeedYou(root)).toBe(true);
    expect(inbox([root]).map((i) => i.category)).toEqual(["checks"]);
    expect(jobStatus(root).headline).toBe("Pull request #61 failed its checks: test.");
    const round = job({
      jobId: `job-${"2".repeat(32)}`,
      kind: "revision",
      state: "ready",
      reviewedHead: HEAD,
      followUpOf: { root: root.jobId, round: 1, trigger: "ci", evidence: ["test"] },
    });
    expect(checksNeedYou(root, [root, round])).toBe(false);
    expect(inbox([root, round]).map((i) => i.category)).toEqual([]);
    // Passing, pending or no checks: nothing for the checks row.
    expect(checksNeedYou(delivered({ ci: checks({ verdict: "passing", state: "passing", actionable: [] }) }))).toBe(false);
    expect(checksNeedYou(delivered({ ci: null }))).toBe(false);
  });

  test("the execution shows a checks stage, and never calls incomplete evidence ready", () => {
    const stage = (j: JobSummary) => execution(j, [], { pullRequest: 57, delivery: { result: "complete" } }).stages.find((s) => s.id === "checks");
    expect(stage(delivered({ ci: null }))?.state).toBe("unknown");
    expect(stage(delivered())).toMatchObject({ state: "failed", summary: "Failed: test." });
    const unknownRequired = delivered({ ci: checks({ verdict: "passing", state: "passing", actionable: [], complete: false, requiredKnown: false }) });
    expect(stage(unknownRequired)?.state).toBe("unknown");
    expect(stage(unknownRequired)?.summary).toContain("not called ready");
    expect(checksNote(delivered({ ci: checks({ verdict: "infrastructure", infrastructure: ["e2e"], actionable: [] }) }))).toContain("not the code: e2e");
  });

  test("allowing corrections or reviews from a budget is a widening; observing is not", () => {
    const base: DispatchConfig = {
      schema: "comforge-dispatch-config/v1",
      repositories: { widgets: { repository: "example/widgets", repositoryId: 1, checkout: "/w" } },
    };
    const observe = setFollowUp(base, "widgets", { ci: "observe" });
    expect(changesFor(base, observe, "widgets")).toEqual([{ text: "After delivery, CI: off → observe", widens: false }]);
    const correct = setFollowUp(observe, "widgets", { ci: "correct", reviews: "authorized", requiredChecks: ["test"] });
    expect(
      changesFor(observe, correct, "widgets")
        .filter((c) => c.widens)
        .map((c) => c.text),
    ).toEqual(["After delivery, CI: observe → correct", "After delivery, trusted reviews: manual → authorized"]);
    // Back to off and manual with nothing else: the setting goes away entirely.
    expect(setFollowUp(setFollowUp(observe, "widgets", { ci: "off" }), "widgets", {}).repositories.widgets?.followUp).toBeUndefined();
  });
});

describe("the screens", () => {
  const scenario = (over: Partial<Fake["state"]> = {}) =>
    fakeBridge({
      engine: { dispatch: "0.7.0", cli: "0.27.0" },
      followUp: { ci: "correct", reviews: "authorized", rounds: 2, hours: 72 },
      ...over,
    });

  test("a delivered job shows its checks and budget; the owner stops the rounds through a native confirmation", async () => {
    const root = delivered({
      followUp: {
        ci: true,
        reviews: false,
        reviewers: null,
        rounds: { used: 1, authorized: 2 },
        launches: { reserved: 2, authorized: 4 },
        // Live for the test, whenever it runs (issue #206 R4: no wall-clock fixture).
        expiresAt: new Date(Date.now() + 46 * 3_600_000).toISOString(),
        stopped: null,
        jobs: [{ jobId: `job-${"2".repeat(32)}`, round: 1, trigger: "ci", head: HEAD, at: "2026-12-20T10:00:05.000Z" }],
      },
    });
    const bridge = scenario({ jobs: [root] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: root.jobId });
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain("After delivery");
    expect(text).toContain("Checks failed");
    expect(text).toContain("1 used · 1 left");
    expect(text).toContain("correcting failed CI checks");
    expect(text).toContain("Round 1");
    await button(wrapper, "Stop follow-up rounds").trigger("click");
    await flushPromises();
    expect(bridge.calls.find((c) => c.name === "control:followUp")?.args).toEqual([{ jobId: root.jobId, action: "stop" }]);
    wrapper.unmount();
  });

  test("an approval offers a budget only where the repository and the engine allow it, and sends exactly what was chosen", async () => {
    const pending = job();
    const bridge = scenario({ jobs: [pending] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "approval", jobId: pending.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("After delivery (optional)");
    const ci = wrapper.findAll("label").find((l) => l.text().includes("Correct failed CI checks"));
    await wrapper.find(`#${ci?.attributes("for")}`).trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("and up to 2 follow-up rounds on its pull request for 72 hours");
    await button(wrapper, "Approve").trigger("click");
    await flushPromises();
    const sent = bridge.calls.find((c) => c.name === "control:authorizeLocal")?.args[0] as Record<string, unknown>;
    expect(sent.followUp).toEqual({ ci: true, reviews: false, rounds: 2, hours: 72 });
    wrapper.unmount();

    // The engine this build bundles: not offered, and nothing is sent.
    pinia = createPinia();
    setActivePinia(pinia);
    const old = scenario({ jobs: [pending], engine: { dispatch: "0.6.0", cli: "0.26.0" } });
    const second = await open(old);
    second.store.go({ name: "approval", jobId: pending.jobId });
    await flushPromises();
    expect(second.wrapper.text()).not.toContain("After delivery (optional)");
    second.wrapper.unmount();
  });

  test("Capabilities shows the follow-up modes only with an engine that honours them", async () => {
    const next = scenario();
    const { wrapper, store } = await open(next);
    store.go({ name: "repository", repositoryKey: "widgets", query: "capabilities" });
    await flushPromises();
    // Released modes only, as a segmented choice named by its row.
    const row = wrapper.findAll(".pref-row").find((r) => r.text().startsWith("Correct CI failures"));
    expect(row?.findAll('[role="radio"]').map((r) => r.text())).toEqual(["Off", "Report", "Correct"]);
    expect(wrapper.text()).toContain("A correction never disables a test");
    wrapper.unmount();

    pinia = createPinia();
    setActivePinia(pinia);
    const old = await open(fakeBridge({ engine: { dispatch: "0.6.0", cli: "0.26.0" } }));
    old.store.go({ name: "repository", repositoryKey: "widgets", query: "capabilities" });
    await flushPromises();
    expect(old.wrapper.text()).not.toContain("Correct CI failures");
    expect(old.wrapper.text()).toContain("Needs dispatch 0.7.0");
    old.wrapper.unmount();
  });
});
