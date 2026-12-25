/**
 * Issue #223, revision R1: the block vocabulary, the one next step and one item at a time. The contracts
 * as tables; then the window over a fake engine: at most one solid button per screen, a place in the
 * list that is true, nothing that moves on by itself or is sent, and choices that survive a reload.
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import App from "../App.vue";
import { openDraft, saveChoices, savedChoices } from "../auditSession.ts";
import { useAudits } from "../auditStore.ts";
import { action, ROLE_WORDS, STATES } from "../blocks.ts";
import { commands } from "../commands.ts";
import StatusTag from "../components/StatusTag.vue";
import { ICONS } from "../icon-names.ts";
import { jobLabel } from "../model.ts";
import { pace } from "../motion.ts";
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
  const none = { inbox: [], configured: true, stale: false, runtime: "listening", drafts: [], jobs: true, last: null };
  const draft = { id: "spec", label: "Continue your draft", detail: "Kept.", route: { name: "new" as const } };
  const last = { name: "example/widgets", route: { name: "repository" as const, repositoryKey: "widgets" } };
  const waiting = inbox([waits(1), waits(2)]);
  test("what waits comes first, with why, and the unfinished draft beside it", () => {
    const s = overviewStep({ ...none, inbox: waiting, runtime: "crashed", drafts: [draft], last });
    expect(s?.block).toMatchObject({ role: "attention", state: "needs-input", primaryAction: { label: "Review approval", needsAuthorisation: true } });
    expect(s?.block.secondaryActions?.map((a) => a.label)).toEqual(["One at a time", "Continue your draft"]);
  });
  test("then a dispatcher that ended by itself, the draft, a stopped dispatcher, the place left; else nothing", () => {
    const role = (over: object) => overviewStep({ ...none, ...over })?.block;
    expect(role({ runtime: "crashed", drafts: [draft] })?.role).toBe("recovery");
    expect(role({ runtime: "stopped", drafts: [draft] })?.label).toBe("Continue your draft");
    expect(role({ runtime: "stopped", last })?.primaryAction?.label).toBe("Start listening");
    expect(role({ last, configured: false })?.primaryAction?.label).toBe("Open repository");
    // Listening and nothing waits: the empty list says so, and no task is made up.
    expect(role({ last })).toBeUndefined();
    expect(role({ runtime: "crashed", jobs: false })?.detail).not.toContain("below");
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
  // Anything still open, and it is only the audit that found nothing.
  for (const open of [{ waiting: 1 }, { onboarding: { state: "local-plan" } as never }])
    expect(stepBlock({ ...f, ...open }, false, false)?.label).toBe("The newest audit found nothing");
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
  // A part that is read when it is first shown.
  await vi.dynamicImportSettled();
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

// ── What the blind review of the revision found ────────────────────────────────────────────
const change = async (to: (jobs: JobSummary[]) => JobSummary[]) => {
  const status = store().status;
  if (!status) throw new Error("not read");
  status.jobs = to(status.jobs);
  await settle();
};
const primary = () => wrapper.get<HTMLButtonElement>(".next-step [data-primary]");

test("the overview's button never becomes another job's under the person's finger, and says that something came", async () => {
  await open({ jobs: [waits(1, { state: "blocked", reason: "agent-failed" })] });
  expect(wrapper.get(".next-step").attributes("data-job")).toBe(id(1));
  primary().element.focus();
  await change((jobs) => [waits(2), ...jobs]);
  expect(wrapper.get(".next-step").attributes("data-job")).toBe(id(1));
  expect(wrapper.get(".next-step").text()).toContain("Something more urgent arrived");
  expect(wrapper.find(`.job-row[data-job="${id(2)}"]`).exists()).toBe(true);
  await change((jobs) => jobs.filter((j) => j.jobId !== id(1)));
  expect(document.activeElement).toBe(primary().element);
  expect(wrapper.get(".next-step").text()).toContain("does not need you any more");
  primary().element.blur();
  await settle();
  expect(wrapper.get(".next-step").attributes("data-job")).toBe(id(2));
});

test("one record is one row: the step's own job is not listed again below it", async () => {
  await open({ jobs: [waits(1), waits(2)] });
  const top = wrapper.get(".next-step").attributes("data-job");
  expect(wrapper.findAll(`[data-job="${top}"]`)).toHaveLength(1);
  expect(wrapper.get("#needs-you").text()).toBe("Also waiting");
});

test("the rail's Overview is the overview, and a row beyond the first ones is there on the way back", async () => {
  await open({ jobs: [1, 2, 3, 4, 5, 6].map((n) => waits(n)) });
  await click("One at a time");
  for (let i = 0; i < 5; i++) await key("ArrowRight");
  const at = store().focusJob;
  await key("Escape");
  expect(document.activeElement?.closest("[data-job]")?.getAttribute("data-job")).toBe(at);
  await click("One at a time");
  await wrapper.get('nav [title="Overview"]').trigger("click");
  await settle();
  expect(wrapper.find(".focus-frame").exists()).toBe(false);
});

describe("one finding at a time, as the review broke it", () => {
  const audited = (over = {}) => {
    const r = run(1);
    return fakeAudits({ runs: [r], reports: { [r.runId]: report(r, over) } });
  };
  const start = async (over = {}) => {
    await open({ local: [folder], audit: audited(over) });
    await go({ name: "health", handle: "repo-7" });
  };
  test("nothing moves while its draft is open, and closing it gives the keys back to the same finding", async () => {
    await start();
    await click("One at a time");
    await click("Draft specification");
    const place = placeText();
    await key("ArrowRight");
    expect(placeText()).toBe(place);
    expect(wrapper.findAll(".focus-bar button").map((b) => b.text())).toEqual(["Back to the list"]);
    await wrapper.get('[aria-label="Close"]').trigger("click");
    await settle();
    expect(document.activeElement?.id).toBe("finding-inspector-title");
    expect(placeText()).toBe(place);
  });
  test("what is drafted beside it and what the report left out are said; its name is announced with its place", async () => {
    await start({ omitted: 12 });
    await wrapper.findAll('.finding [role="checkbox"]').at(3)?.trigger("click");
    await click("One at a time");
    expect(wrapper.text()).toContain("One draft with the 1 other finding you selected");
    expect(wrapper.text()).toContain("12 more findings were left out");
    const title = wrapper.get("#finding-inspector-title").text();
    expect(wrapper.get('.focus-bar [role="status"]').text()).toMatch(new RegExp(`^1 of \\d+: ${title}$`));
  });
  test("asked for where there is nothing to look at, it does not open by itself later", async () => {
    await open({ local: [folder], audit: fakeAudits() });
    await go({ name: "health", handle: "repo-7", query: "focus" });
    expect(useAudits().focus).toBe(false);
  });
});

test("an edited policy that is folded away says that it is not saved", async () => {
  await open({ jobs: [] });
  await go({ name: "repository", repositoryKey: "widgets", query: "governance" });
  const editor = wrapper.get('[aria-labelledby="policy-editor"]');
  await editor.get('[aria-label="Command 1"]').setValue("go test -race ./...");
  await click("Use these commands");
  expect(wrapper.get("summary:has(#policy-editor)").text()).toContain("Not saved");
});

// ── Revision R2: motion says what changed, and nothing else ─────────────────────────────────
test("steps far apart are movements, steps close together are not", () => {
  let at = 0;
  const rapid = pace(() => at);
  const after = (ms: number) => {
    at += ms;
    return rapid();
  };
  expect([after(0), after(80), after(299), after(300), after(1000)]).toEqual([false, true, true, false, false]);
});

test("a new state is there with the change, the old one gone: nothing is said late or twice", async () => {
  await open({ jobs: [waits(1), waits(2)] });
  const pill = () => wrapper.findAll(`.job-row[data-job="${id(2)}"] .pill`).map((p) => p.attributes("data-status"));
  const row = wrapper.find(`.job-row[data-job="${id(2)}"]`).exists() ? id(2) : id(1);
  const status = store().status;
  if (!status) throw new Error("not read");
  status.jobs = status.jobs.map((j) => (j.jobId === row ? { ...j, state: "blocked", reason: "agent-failed" } : j));
  await nextTick();
  expect(wrapper.findAll(`.job-row[data-job="${row}"] .pill`).map((p) => p.attributes("data-status"))).toEqual(["Blocked"]);
  expect(pill().length).toBeLessThanOrEqual(1);
});

const came = () => wrapper.findAll("[data-arrived]").map((r) => r.attributes("data-job"));
test("only a job that was not there comes in: not a moved one, a filter, showing all, a stop or a burst", async () => {
  await open({ jobs: [1, 2, 3, 4, 5].map((n) => waits(n)) });
  expect(came()).toEqual([]);
  await click("Show all 4");
  expect(came()).toEqual([]);
  await change((jobs) => [...jobs, waits(6, { updatedAt: "2020-01-01T00:00:00.000Z" })]);
  expect(came()).toEqual([id(6)]);
  await change((jobs) => jobs.map((j) => (j.jobId === id(6) ? { ...j, attempts: 1 } : j)));
  expect(came()).toEqual([]);
  await change((jobs) => [...jobs, waits(7, { state: "failed", reason: "agent-failed" })]);
  expect(came()).toEqual([]);
  await go({ name: "jobs" });
  expect(came()).toEqual([]);
  await change((jobs) => [...jobs, waits(8)]);
  expect(came()).toEqual([id(8)]);
  store().jobFilter.query = "WIDGET-8";
  await nextTick();
  expect(came()).toEqual([]);
  store().jobFilter.query = "";
  await change((jobs) => [...jobs, ...Array.from({ length: 6 }, (_, i) => waits(9, { jobId: `job-burst-${i}` }))]);
  expect(came()).toEqual([]);
});

test("a stop, a warning and what a load brings are simply there; a state reached later settles in", async () => {
  const good = { text: "Running", tone: "info" as const };
  const tag = mount(StatusTag, { props: { label: good }, global: { plugins: [ui] } });
  const plays = () => tag.findAllComponents({ name: "Transition" })[0]?.props("css");
  expect(plays()).toBe(false);
  await vi.advanceTimersByTimeAsync(1500);
  await tag.setProps({ label: { text: "Verifying", tone: "info" } });
  expect(plays()).toBe(true);
  for (const tone of ["error", "warn"] as const) {
    await tag.setProps({ label: { text: tone, tone } });
    expect(plays()).toBe(false);
  }
  tag.unmount();
});

test("a refresh never takes the overview's button from under the person's focus, whatever it recommends", async () => {
  await open({ jobs: [], runtime: "stopped" });
  expect(primary().text()).toBe("Start listening");
  const button = primary().element;
  button.focus();
  await change(() => [waits(1)]);
  expect(document.activeElement).toBe(button);
  expect(primary().text()).toBe("Start listening");
  expect(wrapper.get(".next-step").text()).toContain("Something needs you");
  expect(wrapper.find(`.job-row[data-job="${id(1)}"]`).exists()).toBe(true);
  button.blur();
  await settle();
  expect(primary().text()).toBe("Review approval");
});

test("one at a time: the way is the person's, a quick second step has no movement, and leaving has none", async () => {
  await open({ jobs: [waits(1), waits(2), waits(3), waits(4)] });
  await click("One at a time");
  const step = () => wrapper.findAllComponents({ name: "Transition" }).find((t) => t.props("name") === "step");
  await vi.advanceTimersByTimeAsync(1000);
  await key("ArrowRight");
  expect([step()?.props("css"), wrapper.get(".focus-item").attributes("data-way")]).toEqual([true, "next"]);
  await key("ArrowRight");
  expect(step()?.props("css")).toBe(false);
  expect(wrapper.findAll(".focus-item")).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);
  await key("ArrowLeft");
  expect([step()?.props("css"), wrapper.get(".focus-item").attributes("data-way"), placeText()]).toEqual([true, "previous", "2 of 4"]);
  await key("Escape");
  expect(wrapper.find(".focus-frame").exists()).toBe(false);
});
