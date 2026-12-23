/**
 * Repository Health and manual continuation (issue #216): what the words may claim, then the window
 * itself over a fake engine: scope, progress, findings, the draft, comparison, and a held job.
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { useAudits } from "../auditStore.ts";
import { askedScopes, auditScopes, category, filtered, notSelectable, reasonWords, SCOPES, supportsAudits } from "../audits.ts";
import { type ClientOptions, estimateWords, modelItems, NO_CHOICE, profileParams, usageWords } from "../profiles.ts";
import { loadDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import {
  CHECKS,
  CLAUDE_OPTIONS,
  COMMIT,
  ESTIMATE,
  type FakeAudits,
  FINDINGS,
  fakeAudits,
  fingerprint,
  HANDOFF,
  NEWER,
  report,
  run,
  runId,
} from "./auditFixtures.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

const ENGINE = { cli: "0.29.0", dispatch: "0.9.0" };

describe("words", () => {
  const all = run(1);
  test("a category is healthy only when every applicable check finished without a finding", () => {
    const say = (scope: Parameters<typeof category>[0], r = all, f: typeof FINDINGS | null = FINDINGS) => category(scope, r, f).label.text;
    expect(say("architecture")).toBe("Healthy");
    expect(say("validation")).toBe("2 high");
    expect(say("documentation")).toBe("2 findings");
    expect(say("performance")).toBe("Not checked");
    expect(say("agent-readiness", all, [])).toBe("Incomplete");
    // Not asked, not read yet, or still running: never "Healthy".
    expect(category("security", { ...all, scopes: ["documentation"] }, []).label.text).toBe("Not checked");
    expect(say("architecture", all, null)).not.toBe("Healthy");
    expect(say("architecture", { ...all, checks: CHECKS.map((c) => ({ ...c, state: "pending" as const })) })).toBe("Checking");
    expect(category("security", null, null).label.text).toBe("Not checked");
  });
  test("a button preselects its tab's scope and a route cannot smuggle another", () => {
    expect(askedScopes(auditScopes("governance"))).toEqual(["architecture", "security"]);
    expect(askedScopes(auditScopes("overview"))?.length).toBe(SCOPES.length);
    expect(askedScopes("audit:documentation,--execute")).toEqual(["documentation"]);
    expect([askedScopes("audit:"), askedScopes("files"), askedScopes(undefined)]).toEqual([null, null, null]);
  });
  test("filtering keeps the worst first; an unverified finding is not selectable; an unknown code is shown as it is", () => {
    expect(filtered(FINDINGS, { scope: "documentation", query: "" }).length).toBe(2);
    expect(filtered(FINDINGS, { scope: "all", query: "retried import" }).map((f) => f.severity)).toEqual(["high"]);
    expect(filtered([...FINDINGS].reverse(), { scope: "all", query: "" })[0]?.severity).toBe("high");
    expect(FINDINGS.filter((f) => notSelectable(f)).map((f) => f.assurance)).toEqual(["unverified"]);
    expect(reasonWords("SOMETHING_NEW")).toBe("SOMETHING_NEW");
  });
  test("an engine before 0.29.0 or a dispatcher before 0.9.0 has no audits", () => {
    expect([
      supportsAudits(ENGINE),
      supportsAudits({ ...ENGINE, cli: "0.28.0" }),
      supportsAudits({ ...ENGINE, dispatch: "0.8.0" }),
      supportsAudits(null),
    ]).toEqual([true, false, false, false]);
  });
  test("a model is offered only where the configuration leaves a choice", () => {
    const o = CLAUDE_OPTIONS as unknown as ClientOptions;
    expect(modelItems(o).map((i) => i.label)).toEqual(["Account default", "model-large", "model-small"]);
    expect(modelItems({ ...o, model: { ...o.model, policy: "pinned", default: "model-x" } })).toEqual([
      { label: "Configured default (model-x)", value: "default" },
    ]);
    expect(profileParams(NO_CHOICE)).toEqual({});
    expect(profileParams({ model: "m", effort: "default", maxOutputTokens: 8000 })).toEqual({ model: "m", maxOutputTokens: 8000 });
  });
  test("an estimate is a range or unavailable, and usage says when it is a lower bound", () => {
    expect(estimateWords(ESTIMATE as never)).toEqual({
      context: "~7.1k–11.4k tokens (approximation, from the text)",
      total: "Not available: 2 comparable launches in 90 days; 5 are needed",
    });
    expect(usageWords({ models: [], completeness: "lower-bound", input: 1200, output: 30 })).toBe("At least 1.2k input · 30 output");
    expect(usageWords({ models: [], completeness: "unavailable" })).toBe("Not reported by the client");
  });
});

let wrapper: VueWrapper;
let bridge: Fake;
const button = (label: string | RegExp) => wrapper.findAll("button").find((b) => (typeof label === "string" ? b.text() === label : label.test(b.text())));
const click = async (label: string | RegExp) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label}: ${wrapper.findAll("button").map((x) => x.text())}`);
  await b.trigger("click");
  await flushPromises();
};
async function open(state: Partial<Fake["state"]>, route: Parameters<ReturnType<typeof useDispatcher>["go"]>[0]) {
  const pinia = createPinia();
  setActivePinia(pinia);
  bridge = fakeBridge({ engine: ENGINE, ...state });
  useBridge(bridge);
  wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  useDispatcher().go(route);
  await flushPromises();
}
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
});
const look = async (times = 1) => {
  for (let i = 0; i < times; i++) {
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
  }
};
const health = { name: "health", repositoryKey: "widgets" } as const;

describe("the window", () => {
  test("an older engine is said to be one, and nothing is asked of it", async () => {
    await open({ engine: { cli: "0.28.0", dispatch: "0.8.0" } }, health);
    expect(wrapper.text()).toContain("bundled engine has no repository audits");
    expect(bridge.calls.some((c) => c.name.includes("audit"))).toBe(false);
  });

  test("an engine that refuses the command is the same, whatever its version says", async () => {
    await open({}, health);
    expect(wrapper.text()).toContain("bundled engine has no repository audits");
  });

  test("from a repository's tab: its scope preselected, a plan shown, one start, progress, then findings", async () => {
    const audit = fakeAudits({ dirty: true });
    await open({ audit }, { ...health, query: auditScopes("governance") });
    expect(bridge.calls.filter((c) => c.name === "repositoryRead:auditPlan").at(-1)?.args[1]).toMatchObject({
      scopes: ["architecture", "security"],
      mode: "quick",
      repositoryKey: "widgets",
    });
    expect(wrapper.text()).toContain("Your uncommitted changes are not part of it.");
    expect(bridge.count("auditStart")).toBe(0);
    await click("Run audit");
    await look();
    expect(wrapper.text()).toContain("Audit in progress");
    await look(8);
    expect(bridge.count("auditStart")).toBe(1);
    expect(wrapper.text()).toContain("2 of 7 categories checked");
    // Ended: the window stops asking.
    const asked = bridge.count("auditState");
    await look(5);
    expect(bridge.count("auditState")).toBe(asked);
  });

  test("a deep audit without isolation says only the fixed checks would run", async () => {
    await open({ audit: fakeAudits({ noIsolation: true }), launchOptions: [CLAUDE_OPTIONS] }, { ...health, query: "audit:documentation" });
    await click("Deep");
    expect(wrapper.text()).toContain("No agent can investigate here");
    expect(wrapper.text()).toContain("No allowed agent can be limited to reading the snapshot.");
  });

  test("declining the native confirmation starts nothing and is not an error", async () => {
    await open(
      { audit: fakeAudits(), fail: { auditStart: { code: "cancelled", message: "nothing was started", detail: {} } } },
      { ...health, query: "audit:security" },
    );
    await click("Run audit");
    await look(3);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(useAudits().running).toBe(false);
  });

  test("cancel is asked once and the cancelled run is shown as one", async () => {
    const audit = fakeAudits();
    await open({ audit }, { ...health, query: "audit:documentation" });
    await click("Run audit");
    await look();
    await click("Cancel audit");
    await look(3);
    expect(bridge.count("auditCancel")).toBe(1);
    expect(audit.runs[0]?.state).toBe("cancelled");
    expect(wrapper.text()).toContain("Cancelled");
    expect(wrapper.text()).not.toContain("Healthy");
  });

  const done = (over = {}): FakeAudits => {
    const r = run(1, over);
    return fakeAudits({ runs: [r, run(2, { commit: NEWER, current: false, refCommit: COMMIT, mode: "quick" })], reports: { [r.runId]: report(r) } });
  };

  test("a finding opens its evidence; repository text is text; an unverified one cannot be selected", async () => {
    await open({ audit: done() }, health);
    const row = wrapper.findAll(".finding").find((f) => f.text().includes("README names an option"));
    await row?.find(".finding-open").trigger("click");
    expect(row?.text()).toContain("widgets import --retry-count 3");
    expect(row?.text()).toContain("<img src=x onerror=alert(1)> stays text");
    expect(row?.find("img").exists()).toBe(false);
    const unverified = wrapper.findAll(".finding").find((f) => f.text().includes("retried forever"));
    expect(unverified?.find('[role="checkbox"]').attributes("disabled")).toBeDefined();
  });

  test("selected findings become a draft to edit; continuing opens New specification and publishes nothing", async () => {
    await open({ audit: done() }, health);
    for (const words of ["focused test", "Broken link"])
      await wrapper
        .findAll(".finding")
        .find((f) => f.text().includes(words))
        ?.find('[role="checkbox"]')
        .trigger("click");
    await click("Preview remediation");
    expect(bridge.calls.find((c) => c.name === "repositoryRead:auditDraft")?.args[1]).toMatchObject({ findings: [fingerprint(1), fingerprint(3)] });
    await wrapper.find<HTMLTextAreaElement>("textarea.editor-text").setValue("## Goal\n\nMy own words.\n");
    await click("Continue to review and publish");
    expect(useDispatcher().route.name).toBe("new");
    expect(loadDraft()).toMatchObject({ ticket: "HEALTH-20481632", repositoryKey: "widgets", body: "## Goal\n\nMy own words.\n" });
    expect(bridge.count("repositoryApply") + bridge.count("repositoryPreview")).toBe(0);
  });

  test("another unpublished draft is not replaced without being asked", async () => {
    await open({ audit: done() }, health);
    localStorage.setItem("comforge.desktop.spec-draft.v1", JSON.stringify({ title: "Mine", ticket: "WIDGET-9", body: "mine", template: "feature" }));
    await wrapper.find('.finding [role="checkbox"]').trigger("click");
    await click("Preview remediation");
    await click("Continue to review and publish");
    expect(loadDraft()?.title).toBe("Mine");
    await click("Replace it and continue");
    expect(loadDraft()?.title).not.toBe("Mine");
  });

  test("a stale result says so; two audits compare older to newer, with what cannot be told", async () => {
    await open({ audit: done({ current: false, refCommit: NEWER }) }, health);
    expect(wrapper.text()).toContain("This is about an older commit");
    await click(/^History/);
    await click("Compare");
    expect(bridge.calls.find((c) => c.name === "repositoryRead:auditCompare")?.args[1]).toMatchObject({ from: runId(2), to: runId(1) });
    expect(wrapper.text()).toContain("2 unknown");
    expect(wrapper.text()).toContain("an agent may report differently each time");
  });

  test("a failed read costs a notice, not the window", async () => {
    await open(
      {
        audit: done(),
        fail: { "repositoryRead:auditReport": { code: "io", message: "the audit report on disk is not the one that was written", detail: {} } },
      },
      health,
    );
    expect(wrapper.text()).toContain("not the one that was written");
    expect(wrapper.find("nav").exists()).toBe(true);
    expect(wrapper.text()).not.toContain("Healthy");
  });

  test("the audit goes on while the person is elsewhere, and its end is said once", async () => {
    await open({ audit: fakeAudits() }, { ...health, query: "audit:architecture" });
    await click("Run audit");
    await look();
    useDispatcher().go({ name: "settings" });
    await look(8);
    expect(document.body.textContent).toContain("Audit of widgets completed");
    expect(useAudits().timer).toBeNull();
  });
});

describe("a held job in the person's own terminal", () => {
  const held = job({ state: "failed", reason: "agent-usage-limit", authorized: true, attempts: 2 });
  const at = { name: "job", jobId: held.jobId } as const;

  test("looking changes nothing; the prompt is copied only after the takeover", async () => {
    await open({ jobs: [held], handoffs: { [held.jobId]: { handoff: HANDOFF(false) } } }, at);
    expect(bridge.count("read:handoff")).toBe(0);
    await click("Continue manually…");
    expect(wrapper.text()).toContain("3 files, kept as they are");
    expect(button("Copy continuation prompt")).toBeUndefined();
    expect(bridge.calls.some((c) => c.name.startsWith("control:"))).toBe(false);
    await click("Take over…");
    expect(bridge.calls.find((c) => c.name === "control:takeover")?.args[0]).toEqual({ jobId: held.jobId, expectHead: COMMIT });
  });

  test("while it may still be worked on, the reason is said and it cannot be taken", async () => {
    const problems = [{ code: "process-running", message: "the agent's process still runs" }];
    await open({ jobs: [held], handoffs: { [held.jobId]: { handoff: HANDOFF(false, { takeover: { possible: false, problems } }) } } }, at);
    await click("Continue manually…");
    expect(wrapper.text()).toContain("the agent's process still runs");
    expect(button("Take over…")?.attributes("disabled")).toBeDefined();
  });

  test("taken: the prompt can be copied; returning shows the engine's plan first, or why not", async () => {
    const mine = { ...held, reason: "manual-takeover", manual: { state: "active" as const, takenAt: held.updatedAt, head: COMMIT, returnedAt: null } };
    const entry: NonNullable<Fake["state"]["handoffs"]>[string] = {
      handoff: HANDOFF(true),
      returnPlan: { code: "conflict", message: "the checkout has uncommitted changes: commit or remove them, then return it", detail: {} },
    };
    await open({ jobs: [mine], handoffs: { [held.jobId]: entry } }, at);
    expect(button("Retry")).toBeUndefined();
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await click("Copy continuation prompt");
    expect(writeText.mock.calls[0]?.[0]).toMatch(/^You are Claude Code/);
    vi.unstubAllGlobals();
    await click("Return to the dispatcher…");
    expect(wrapper.text()).toContain("the checkout has uncommitted changes");
    entry.returnPlan = { head: NEWER, changed: true, outcome: "none" };
    await click("Return to the dispatcher…");
    expect(bridge.count("control:returnJob")).toBe(0);
    await click(/^Return at/);
    expect(bridge.calls.find((c) => c.name === "control:returnJob")?.args[0]).toEqual({ jobId: held.jobId, expectHead: NEWER });
  });

  test("an older engine offers none of it", async () => {
    await open({ jobs: [held], engine: { cli: "0.28.0", dispatch: "0.8.0" } }, at);
    expect(button("Continue manually…")).toBeUndefined();
  });
});

describe("the model of one approval", () => {
  const asking = job();
  test("the default sends nothing; no choice is offered by an older engine", async () => {
    await open({ launchOptions: [CLAUDE_OPTIONS], estimate: ESTIMATE }, { name: "approval", jobId: asking.jobId });
    expect(wrapper.text()).toContain("2 comparable launches in 90 days");
    await click("Approve 1 launch");
    const sent = bridge.calls.find((c) => c.name === "control:authorizeLocal")?.args[0];
    for (const k of ["model", "effort", "maxOutputTokens", "clients"]) expect(sent).not.toHaveProperty(k);
    wrapper.unmount();
    await open({ engine: { cli: "0.28.0", dispatch: "0.8.0" } }, { name: "approval", jobId: asking.jobId });
    expect(wrapper.text()).not.toContain("Agent and model");
  });
});
