/**
 * What an independent review of issue #223 found, each as the case that showed it: a draft that went to
 * another repository, results and absences said without being known, answers for a repository that was left,
 * words that were lost, and focus that fell to the page.
 */
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { completeness, graphOf } from "../architecture.ts";
import { useAudits } from "../auditStore.ts";
import { type Check, category } from "../audits.ts";
import { rulesFrom, standing } from "../governance.ts";
import { loadDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { RepositoryHandle } from "../types.ts";
import ui from "../ui.ts";
import { tasks } from "../workspace.ts";
import { ARCHITECTURE, COMMIT, type FakeAudits, fakeAudits, NEWER, POLICIES, report, run } from "./auditFixtures.ts";
import { type Fake, fakeBridge } from "./fake.ts";

const ENGINE = { cli: "0.29.0", dispatch: "0.9.0" };
const folder = (n: number): RepositoryHandle => ({
  handle: `repo-${n}`,
  path: `/work/local-${n}`,
  repository: null,
  remote: "none",
  head: COMMIT,
  branch: "main",
});
let wrapper: VueWrapper;
let bridge: Fake;
const store = () => useDispatcher();
const button = (label: string | RegExp) => wrapper.findAll("button").find((b) => (typeof label === "string" ? b.text() === label : label.test(b.text())));
const click = async (label: string | RegExp) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label}: ${wrapper.findAll("button").map((x) => x.text())}`);
  await b.trigger("click");
  await flushPromises();
};
async function open(state: Partial<Fake["state"]>, route?: Parameters<ReturnType<typeof useDispatcher>["go"]>[0]) {
  const pinia = createPinia();
  setActivePinia(pinia);
  bridge = fakeBridge({ engine: ENGINE, ...state });
  useBridge(bridge);
  wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  await flushPromises();
  if (route) await go(route);
}
async function go(route: Parameters<ReturnType<typeof useDispatcher>["go"]>[0]) {
  store().go(route);
  await flushPromises();
  await flushPromises();
}
const look = async (times: number) => {
  for (let i = 0; i < times; i++) {
    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();
  }
};
/** Holds back one native answer until the test gives it. */
function hold(name: "auditStart" | "repositoryRead", when: (args: unknown[]) => boolean = () => true) {
  const real = (bridge[name] as (...a: unknown[]) => Promise<unknown>).bind(bridge);
  let release: () => void = () => {};
  const waiting = new Promise<void>((done) => {
    release = done;
  });
  let held = false;
  Object.assign(bridge, {
    [name]: async (...args: unknown[]) => {
      if (!held && when(args)) {
        held = true;
        await waiting;
      }
      return real(...args);
    },
  });
  return async () => {
    release();
    await flushPromises();
    await flushPromises();
  };
}
const done = (over = {}): FakeAudits => {
  const r = run(1, over);
  return fakeAudits({ runs: [r], reports: { [r.runId]: report(r) } });
};
const health = (n: number) => ({ name: "health", handle: `repo-${n}` }) as const;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
});

test("a draft from a folder is never given to the one routed repository", async () => {
  await open({ local: [folder(7)], audit: done() }, health(7));
  await click("Draft specification");
  await click("Keep as a draft");
  expect(store().route.name).toBe("new");
  expect(loadDraft()).toMatchObject({ repositoryKey: null, repositoryName: "local-7" });
  expect(wrapper.text()).toContain("Written from local-7, which is not routed to GitHub");
  expect(wrapper.text()).not.toContain("Your unpublished draft is back");
});

describe("only what is known is said", () => {
  test("coming back to a folder reads it again: an audit that is old by now says so", async () => {
    const audit = done();
    await open({ local: [folder(7)], audit }, health(7));
    expect(wrapper.text()).not.toContain("This is about an older commit");
    await go({ name: "repositories" });
    Object.assign(audit.runs[0] as object, { current: false, refCommit: NEWER });
    await go(health(7));
    expect(wrapper.text()).toContain("This is about an older commit");
  });
  test("a list that could not be read, or a folder that is gone, is not 'never audited'", async () => {
    await open({ local: [folder(7)], audit: done(), fail: { "repositoryRead:auditList": { code: "io", message: "unreadable", detail: {} } } }, health(7));
    expect(wrapper.text()).toContain("unreadable");
    expect(wrapper.text()).not.toContain("has not been audited");
    await go(health(404));
    expect(wrapper.text()).toContain("This folder is not open any more");
    expect(wrapper.text()).not.toContain("has not been audited");
  });
  test("checks that wait or were cancelled did not finish; green needs every check and every file", () => {
    const of = (checks: Partial<Check>[]) =>
      category("security", { scopes: ["security"], checks: checks.map((c, i) => ({ id: `security.${i}`, scope: "security", state: "pass", ...c })) }, []);
    expect(of([{ state: "cancelled" }, { state: "cancelled" }])).toMatchObject({ label: { text: "Cancelled" }, detail: "0 of 2 checks finished" });
    expect(of([{ state: "pending" }]).detail).toBe("0 of 1 check finished");
    expect(of([{}, { state: "not-checked", reasonCode: "NO_TRUSTED_BASE" }]).label).toEqual({ text: "Partly checked", tone: "info" });
    expect(of([{ coverage: { checked: 5, expected: 42 } }]).label.tone).toBe("info");
    expect(of([{}, { state: "not-applicable" }]).label).toEqual({ text: "Healthy", tone: "ok" });
  });
  test("a policy that cannot be read is not a repository without one", async () => {
    const broken = POLICIES.map((p) => ({ ...p, value: null, problem: "Unexpected token" }));
    const said = tasks({ key: "w", handle: null, audit: null, onboarding: null, audits: true, policies: Object.fromEntries(broken.map((p) => [p.kind, p])) });
    for (const id of ["governance", "architecture", "validation"]) expect([id, said.find((t) => t.id === id)?.state?.text]).toEqual([id, "Not readable"]);
    await open(
      { audit: done(), fail: { "repositoryRead:policyRead": { code: "io", message: "permission denied", detail: {} } } },
      { name: "repository", repositoryKey: "widgets", query: "governance" },
    );
    expect(wrapper.text()).toContain("Could not be read");
    expect(wrapper.text()).toContain("No rule can be shown");
    expect(wrapper.text()).not.toContain("Reading the repository's policies");
  });
  test("a rule's weight is not drawn as a failure, and imports that were not followed are not 'every file read'", () => {
    for (const r of rulesFrom(POLICIES)) expect(["error", "warn"]).not.toContain(r.consequence.tone);
    expect(standing({ ...(POLICIES[0] as never as Parameters<typeof standing>[0] & object), unread: "io" }).label.tone).toBe("error");
    const [ts] = ARCHITECTURE.coverage;
    expect(completeness({ ...ARCHITECTURE, coverage: [{ ...(ts as object), unresolved: 30 } as never] }).label).toEqual({
      text: "30 not resolved",
      tone: "warn",
    });
    expect(completeness({ ...ARCHITECTURE, plan: null }).detail).toContain("nothing is drawn");
  });
  test("a quick audit says that uncommitted changes are not in it, and a report what it left out", async () => {
    const audit = fakeAudits({ dirty: true });
    await open({ local: [folder(7)], audit }, health(7));
    await click("Run quick audit");
    await look(1);
    expect(wrapper.text()).toContain("They are not part of this audit");
    await look(20);
    expect(wrapper.text()).toContain("They are not part of this audit");
    wrapper.unmount();
    const r = run(1);
    await open({ local: [folder(7)], audit: fakeAudits({ runs: [r], reports: { [r.runId]: report(r, { omitted: 170 }) } }) }, health(7));
    expect(wrapper.text()).toContain("170 more findings were left out");
  });
});

describe("one audit, several repositories", () => {
  test("going elsewhere while it starts leaves no false start there; it is followed, named and its end said", async () => {
    await open({ local: [folder(7), folder(8)], audit: fakeAudits() }, health(7));
    const release = hold("auditStart");
    await click("Run quick audit");
    await go(health(8));
    await release();
    expect(useAudits().running).toBe(false);
    expect(wrapper.text()).toContain("The audit of local-7 is still running");
    expect(button("Run quick audit")?.attributes("disabled")).toBeDefined();
    bridge.auditState = async () => ({ state: "ended", planId: "p", handle: "repo-7", run: { runId: "r", state: "completed" } });
    await look(2);
    expect(document.body.textContent).toContain("Audit of local-7 completed");
    expect(button("Run quick audit")?.attributes("disabled")).toBeUndefined();
    const asked = bridge.count("auditState");
    await look(5);
    expect(bridge.count("auditState")).toBe(asked);
  });
  test("from the front page: the press answers at once, and who went on is not brought back", async () => {
    await open({ local: [folder(7)], audit: fakeAudits() }, { name: "repository", handle: "repo-7" });
    const release = hold("repositoryRead", (a) => a[1] === "auditList");
    await click("Run quick audit");
    expect(button("Run quick audit")?.attributes("disabled")).toBeDefined();
    await go({ name: "repositories" });
    await release();
    await look(2);
    expect(store().route.name).toBe("repositories");
    expect(bridge.count("auditStart")).toBe(0);
  });
});

describe("the draft beside the findings", () => {
  test("edited words are there after leaving the screen, and a changed selection is said", async () => {
    await open({ local: [folder(7)], audit: done() }, health(7));
    await click("Draft specification");
    await wrapper.get<HTMLTextAreaElement>("textarea.editor-text").setValue("my words");
    await go({ name: "repositories" });
    await go(health(7));
    expect(wrapper.get<HTMLTextAreaElement>("textarea.editor-text").element.value).toBe("my words");
    await wrapper.findAll('.finding [role="checkbox"]').at(3)?.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("the selection has changed since");
    expect(wrapper.get<HTMLTextAreaElement>("textarea.editor-text").element.value).toBe("my words");
  });
  test("the newest selection's draft wins over a late one", async () => {
    await open({ local: [folder(7)], audit: done() }, health(7));
    const release = hold("repositoryRead", (a) => a[1] === "auditDraft");
    await click("Draft specification");
    await wrapper.findAll('.finding [role="checkbox"]').at(3)?.trigger("click");
    await flushPromises();
    await release();
    expect(useAudits().drafting?.from).toHaveLength(2);
    expect(useAudits().drafting?.title).toContain("2 findings");
  });
});

test("focus follows what replaced the pressed control, and the end of an audit is announced", async () => {
  await open({ local: [folder(7)], audit: fakeAudits() }, health(7));
  button("Run quick audit")?.element.focus();
  await click("Run quick audit");
  await look(1);
  expect(document.activeElement?.id).toBe("audit-progress");
  await look(20);
  expect(wrapper.findAll('[role="status"]').map((s) => s.text())).toContainEqual(expect.stringMatching(/^Audit completed: \d+ findings\.$/));
  expect(document.activeElement?.id).toBe("audit-result");
  await click("Draft specification");
  await wrapper.get('[aria-label="Close"]').trigger("click");
  await flushPromises();
  expect(document.activeElement?.id).toMatch(/^finding-/);
});

test("many domains are placed at once, whatever their shape", () => {
  const n = 60;
  const ids = Array.from({ length: n }, (_, i) => `d${i}`);
  const policy = { domains: ids.map((id) => ({ id, root: `src/${id}` })) };
  const matrix = Object.fromEntries(ids.map((id, i) => [id, Object.fromEntries(ids.slice(i + 1).map((to) => [to, 1]))]));
  const began = performance.now();
  const g = graphOf(policy, { ...ARCHITECTURE, plan: { matrix } });
  expect(performance.now() - began).toBeLessThan(500);
  expect(g.rows).toBe(n);
});
