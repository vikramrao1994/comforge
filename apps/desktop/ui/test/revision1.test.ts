/**
 * Issue #223, revision R1: the block vocabulary, the one next step and one item at a time. The contracts
 * as tables; then the window over a fake engine: at most one solid button per screen, a place in the
 * list that is true, nothing that moves on by itself or is sent, and choices that survive a reload.
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { openDraft, saveChoices, savedChoices } from "../auditSession.ts";
import { useAudits } from "../auditStore.ts";
import { action, ROLE_WORDS, STATES } from "../blocks.ts";
import { commands } from "../commands.ts";
import { ICONS } from "../icon-names.ts";
import { jobLabel } from "../model.ts";
import { overviewStep, rowAction } from "../overview.ts";
import { inbox } from "../presentation.ts";
import { keepSession, restoreSession } from "../session.ts";
import { emptyDraft, saveDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { JobSummary, RepositoryHandle } from "../types.ts";
import ui from "../ui.ts";
import { type Facts, stepBlock } from "../workspace.ts";
import { COMMIT, fakeAudits, report, run } from "./auditFixtures.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

const id = (n: number) => `job-${String(n).repeat(32)}`;
const waits = (n: number, over: Partial<JobSummary> = {}) => job({ jobId: id(n), issue: n, ticket: `WIDGET-${n}`, ...over });

describe("states", () => {
  test("each has words and a glyph of its own, and the glyph is in the bundle", () => {
    const all = Object.values(STATES);
    expect(all).toHaveLength(10);
    expect(new Set(all.map((s) => s.icon)).size).toBe(10);
    expect(new Set(all.map((s) => s.label)).size).toBe(10);
    for (const s of all) expect(ICONS as readonly string[]).toContain(s.icon.replace("i-lucide-", ""));
    expect(Object.values(ROLE_WORDS).every(Boolean)).toBe(true);
  });
  test.each([
    ["running", "running"],
    ["awaiting_authorization", "needs-input"],
    ["blocked", "blocked"],
    ["failed", "failed"],
    ["uncertain", "unknown"],
    ["cancelled", "cancelled"],
    ["ready", "pending"],
  ])("a job that is %s is drawn as %s", (state, drawn) => {
    expect(jobLabel(job({ state })).state).toBe(drawn);
  });
  test("a state this build does not know is given no state of ours", () => {
    expect(jobLabel(job({ state: "quantum" })).state).toBeUndefined();
  });
});

describe("the overview's next step", () => {
  const none = { inbox: [], configured: true, stale: false, runtime: "listening", drafts: [], last: null };
  const draft = { id: "spec", label: "Continue your draft", route: { name: "new" as const } };
  const last = { name: "example/widgets", route: { name: "repository" as const, repositoryKey: "widgets" } };
  const waiting = inbox([waits(1), waits(2)]);
  test("what waits comes first, with why, and the unfinished draft beside it", () => {
    const s = overviewStep({ ...none, inbox: waiting, runtime: "crashed", drafts: [draft], last });
    expect(s?.block).toMatchObject({ role: "attention", state: "needs-input", primaryAction: { label: "Review approval", needsAuthorisation: true } });
    expect(s?.block.secondaryActions?.map((a) => a.label)).toEqual(["One at a time", "Continue your draft"]);
    expect(s?.block.primaryAction?.consequence).toContain("Nothing is approved");
  });
  test("then a dispatcher that ended by itself, the draft, a stopped dispatcher, the place left; else nothing", () => {
    const role = (over: object) => overviewStep({ ...none, ...over })?.block;
    expect(role({ runtime: "crashed", drafts: [draft] })?.role).toBe("recovery");
    expect(role({ runtime: "stopped", drafts: [draft] })?.label).toBe("Continue your draft");
    expect(role({ runtime: "stopped", last })?.primaryAction?.label).toBe("Start listening");
    expect(role({ last })?.primaryAction?.label).toBe("Open repository");
    expect(role({})).toBeUndefined();
  });
  test("a queue that could not be read recommends nothing from it, and says so of what it knew", () => {
    expect(overviewStep({ ...none, stale: true, runtime: "stopped", last })).toBeNull();
    expect(overviewStep({ ...none, stale: true, inbox: waiting })?.block.staleReason).toContain("could not be read");
  });
  test("a row and the step lead to the same place", () => {
    expect(rowAction("approval", "j")?.go).toEqual({ name: "approval", jobId: "j" });
    expect(rowAction("review", "j")?.go).toBe("pull");
    expect(rowAction(undefined, "j")).toBeNull();
  });
});

test("a workspace with nothing to do says so and makes up no button; one that cannot act says why", () => {
  const f: Facts = {
    key: null,
    handle: "repo-7",
    policies: {},
    audit: run(1, { counts: {}, state: "completed" }),
    onboarding: { state: "ready-governed" } as never,
    audits: true,
  };
  expect(stepBlock(f, false, false)).toMatchObject({ role: "status", state: "complete" });
  expect(stepBlock(f, false, false)?.primaryAction).toBeUndefined();
  expect(stepBlock({ ...f, audit: undefined }, false, false)).toBeNull();
  expect(stepBlock({ ...f, audit: null }, false, true)?.primaryAction).toMatchObject({ availability: "unavailable", reason: expect.any(String) });
  expect(action("a", "b")).toMatchObject({ availability: "available", needsAuthorisation: false, pending: false });
});

describe("what is kept of Repository Health across a reload", () => {
  beforeEach(() => sessionStorage.clear());
  test("only choices of the right shape come back", () => {
    sessionStorage.setItem(
      "comforge.studio.audits.v1",
      JSON.stringify({
        "local:repo-1": { open: 7, tab: "nonsense", filter: "x", selected: ["a", 2], finding: null, drafting: { run: "r" }, focus: "yes" },
        elsewhere: { open: "x" },
        "key:w": null,
      }),
    );
    expect(savedChoices()).toEqual({
      "local:repo-1": {
        open: null,
        tab: "findings",
        filter: { scope: "all", severity: "all", query: "" },
        selected: ["a"],
        finding: null,
        drafting: null,
        focus: false,
      },
    });
    sessionStorage.setItem("comforge.studio.audits.v1", "{");
    expect(savedChoices()).toEqual({});
  });
  test("an edited draft is found again, one nobody touched is not", () => {
    const left = (edited: boolean) => ({
      ...Object.values({
        a: {
          open: null,
          tab: "findings" as const,
          filter: { scope: "all" as const, severity: "all" as const, query: "" },
          selected: [],
          finding: null,
          focus: false,
        },
      })[0],
      drafting: { run: "r", from: [], ticket: "T", title: "Mine", body: "b", risk: "low", edited },
    });
    saveChoices({ "key:widgets": left(false) as never });
    expect(openDraft()).toBeNull();
    saveChoices({ "key:widgets": left(true) as never });
    expect(openDraft()).toEqual({ title: "Mine", repositoryKey: "widgets" });
  });
});

test("the palette leads to one at a time, only while something waits", () => {
  const none = { repositories: [], jobs: [] };
  expect(commands("", { ...none, waiting: 2 })[0]?.target).toEqual({ name: "inbox", query: "focus" });
  expect(commands("", none).some((c) => c.id === "here:next")).toBe(false);
});

// ── The window ─────────────────────────────────────────────────────────────────────────────
const ENGINE = { cli: "0.29.0", dispatch: "0.9.0" };
const folder: RepositoryHandle = { handle: "repo-7", path: "/work/local-7", repository: null, remote: "none", head: COMMIT, branch: "main" };
let wrapper: VueWrapper;
let bridge: Fake;
const store = () => useDispatcher();
const settle = async () => {
  await flushPromises();
  await flushPromises();
};
async function open(state: Partial<Fake["state"]>, before: () => void = () => {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  bridge = fakeBridge({ engine: ENGINE, ...state });
  useBridge(bridge);
  before();
  wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await settle();
}
async function go(route: Parameters<ReturnType<typeof useDispatcher>["go"]>[0]) {
  store().go(route);
  await settle();
}
const click = async (label: string) => {
  const b = wrapper.findAll("button").find((x) => x.text() === label);
  if (!b) throw new Error(`no button ${label}: ${wrapper.findAll("button").map((x) => x.text())}`);
  await b.trigger("click");
  await settle();
};
const placeText = () => wrapper.get(".focus-place").text();
const key = async (k: string) => {
  await wrapper.get(".focus-frame").trigger("keydown", { key: k });
  await settle();
};
const writes = () => bridge.calls.filter((c) => /^control:|runtimeStart|repositoryApply|configSave|openLink|auditStart/.test(c.name));
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
});

describe("what needs you, one at a time", () => {
  test("the same order as the list, a true place, arrows and Escape, focus back on the row, nothing sent", async () => {
    await open({ jobs: [waits(1), waits(2), waits(3)] });
    const order = store().inbox.map((i) => i.job.jobId);
    await click("One at a time");
    expect(wrapper.find(".rows").exists()).toBe(false);
    expect(placeText()).toBe("1 of 3");
    await key("ArrowLeft");
    expect(placeText()).toBe("1 of 3");
    await key("ArrowRight");
    await key("ArrowRight");
    await key("ArrowRight");
    expect(placeText()).toBe("3 of 3");
    expect(store().focusJob).toBe(order[2]);
    await key("Escape");
    expect(document.activeElement?.closest("[data-job]")?.getAttribute("data-job")).toBe(order[2]);
    expect(writes()).toEqual([]);
  });
  test("one that is dealt with elsewhere stays, says so, and the next is chosen by the person", async () => {
    await open({ jobs: [waits(1), waits(2), waits(3)] });
    await click("One at a time");
    const first = store().focusJob;
    const status = store().status;
    if (!status) throw new Error("not read");
    status.jobs = status.jobs.map((j) => (j.jobId === first ? { ...j, state: "running", authorized: true } : j));
    await settle();
    expect(store().focusJob).toBe(first);
    expect(wrapper.text()).toContain("does not need you now");
    expect(placeText()).toBe("2 left");
    await key("ArrowRight");
    expect(placeText()).toBe("1 of 2");
  });
  test("it is there again after its review was opened and left, and after a reload", async () => {
    await open({ jobs: [waits(1), waits(2)] });
    const stop = keepSession(store());
    await click("One at a time");
    await key("ArrowRight");
    const at = store().focusJob;
    await click("Review approval");
    expect(store().route.name).toBe("approval");
    await go({ name: "inbox" });
    expect(placeText()).toBe("2 of 2");
    stop();
    wrapper.unmount();
    await open({ jobs: [waits(1), waits(2)] }, () => restoreSession(store()));
    expect(store().focusJob).toBe(at);
    expect(placeText()).toBe("2 of 2");
  });
});

describe("findings, one at a time", () => {
  const audited = () => {
    const r = run(1);
    return fakeAudits({ runs: [r], reports: { [r.runId]: report(r) } });
  };
  test("the filter's own list, drafted from in one press, and back on the row", async () => {
    await open({ local: [folder], audit: audited() });
    await go({ name: "health", handle: "repo-7" });
    const total = wrapper.findAll(".finding").length;
    await click("One at a time");
    expect(placeText()).toBe(`1 of ${total}`);
    expect(wrapper.find(".finding-list").exists()).toBe(false);
    // Past the unverified one, which no draft is made from.
    await key("ArrowRight");
    await key("ArrowRight");
    const at = useAudits().finding;
    await click("Draft specification");
    expect(wrapper.get("#remediation-title").text()).toBe("Specification draft");
    expect(useAudits().drafting?.from).toEqual([at]);
    await wrapper.get('[aria-label="Close"]').trigger("click");
    await settle();
    expect(placeText()).toBe(`3 of ${total}`);
    await key("Escape");
    expect(document.activeElement?.id).toBe(`finding-${at}`);
    expect(writes()).toEqual([]);
  });
  test("a reload gives back the finding, the filter and the edited words, and the overview offers them", async () => {
    await open({ local: [folder], audit: audited() });
    await go({ name: "health", handle: "repo-7" });
    await click("One at a time");
    // Past the unverified one, which no draft is made from.
    await key("ArrowRight");
    await key("ArrowRight");
    const at = useAudits().finding;
    await click("Draft specification");
    await wrapper.get<HTMLTextAreaElement>("textarea.editor-text").setValue("my words");
    await settle();
    expect(sessionStorage.getItem("comforge.studio.audits.v1")).not.toContain("/work/");
    wrapper.unmount();
    await open({ local: [folder], audit: audited(), jobs: [] });
    expect(wrapper.get(".next-step").text()).toContain("Continue where you left off");
    await click("Open the draft");
    expect(useAudits().finding).toBe(at);
    expect(wrapper.get<HTMLTextAreaElement>("textarea.editor-text").element.value).toBe("my words");
  });
});

test("an unpublished specification is offered on the overview, and opened as it was", async () => {
  saveDraft({ ...emptyDraft("bug"), title: "Half written", body: "words" });
  await open({ jobs: [] });
  expect(wrapper.get(".next-step").text()).toContain("Half written");
  await click("Open the draft");
  expect(store().route.name).toBe("new");
});

test("governance keeps its next step in sight and the rest folded, opened when it is asked for", async () => {
  await open({ jobs: [] });
  await go({ name: "repository", repositoryKey: "widgets", query: "governance" });
  const folds = () => wrapper.findAll("details.fold");
  expect(folds().length).toBeGreaterThanOrEqual(5);
  expect(folds().every((d) => !(d.element as HTMLDetailsElement).open)).toBe(true);
  expect(folds().every((d) => d.get("h2").text().length > 0)).toBe(true);
});
