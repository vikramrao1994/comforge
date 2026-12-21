import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import App from "../App.vue";
import { activation } from "../activation.ts";
import { byIdentity, byKey } from "../identity.ts";
import { type Candidate, countsOf, filterCandidates, privileged, selectEligible } from "../permissions.ts";
import { credentialStates } from "../repositoryDraft.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DispatchConfig } from "../types.ts";
import ui from "../ui.ts";
import { durationText, joinDuration, splitDuration } from "../units.ts";
import { fakeBridge, job } from "./fake.ts";

// Issue #206 §1: a configuration key, a GitHub identity and a checkout are three things.
const config = (repositories: DispatchConfig["repositories"]): DispatchConfig => ({
  schema: "comforge-dispatch-config/v1",
  repositories,
  agents: { default: "claude-code", allowed: ["claude-code", "codex"] },
});
const entry = (repository: string, repositoryId: number, checkout = `/work/${repositoryId}`) => ({ repository, repositoryId, checkout });

describe("repository identity", () => {
  test("a default short key resolves to its GitHub identity; owner/name is not a key", () => {
    const c = config({ widgets: entry("example/widgets", 1) });
    expect(byKey(c, "widgets")).toMatchObject({ ok: true, key: "widgets", repository: "example/widgets", repositoryId: 1 });
    expect(byKey(c, "example/widgets")).toMatchObject({ ok: false, problem: "invalid-key" });
  });

  test("a custom key, and two repositories with the same short name, stay apart", () => {
    const c = config({ "team-a": entry("alpha/widgets", 1), "team-b": entry("beta/widgets", 2) });
    expect(byKey(c, "team-b")).toMatchObject({ ok: true, repository: "beta/widgets" });
    expect(byIdentity(c, { repository: "alpha/widgets", repositoryId: 1 })).toMatchObject({ ok: true, key: "team-a" });
    expect(byIdentity(c, { repository: "beta/widgets", repositoryId: 2 })).toMatchObject({ ok: true, key: "team-b" });
  });

  test("missing, ambiguous and renamed identities fail closed, each with a next step", () => {
    const c = config({ widgets: entry("example/widgets", 1), "widgets-2": entry("example/widgets", 1, "/other") });
    const twice = byIdentity(c, { repository: "example/widgets", repositoryId: 1 });
    expect(twice).toMatchObject({ ok: false, problem: "ambiguous" });
    expect(byKey(c, "widgets")).toMatchObject({ ok: false, problem: "ambiguous" });
    const one = config({ widgets: entry("example/widgets", 1) });
    expect(byIdentity(one, { repository: "example/gadgets", repositoryId: 9 })).toMatchObject({ ok: false, problem: "missing" });
    // The same id under another name: a rename or a look-alike, never followed.
    const renamed = byIdentity(one, { repository: "example/widgets-renamed", repositoryId: 1 });
    expect(renamed).toMatchObject({ ok: false, problem: "mismatch" });
    expect(renamed.ok ? "" : renamed.recovery).toContain("renamed");
    // A name without its id is not matched by name.
    expect(byIdentity(one, { repository: "example/widgets" })).toMatchObject({ ok: false, problem: "missing" });
    expect(byKey(null, "widgets")).toMatchObject({ ok: false, problem: "not-configured" });
    expect(byKey(one, "gadgets")).toMatchObject({ ok: false, problem: "missing" });
  });

  test("GitHub names compare as GitHub does (case); keys never", () => {
    const one = config({ widgets: entry("Example/Widgets", 1) });
    expect(byIdentity(one, { repository: "example/widgets", repositoryId: 1 })).toMatchObject({ ok: true });
    expect(byKey(one, "Widgets")).toMatchObject({ ok: false, problem: "invalid-key" });
  });
});

describe("saved, active, or waiting for a restart", () => {
  const running = { state: "listening" };
  const status = (configRevision: string | null) => ({
    heartbeat: {
      at: null,
      ageSeconds: null,
      stale: false,
      runtime: configRevision
        ? { pid: 1, instance: null, mode: "watch", startedAt: null, configRevision, sameHost: true, process: "running" as const, stoppedAt: null }
        : null,
    },
  });
  test("the engine's own revision decides; saved is never called active by itself", () => {
    expect(activation({ saved: "a", runtime: running, status: status("a"), lastSave: null })).toEqual({ state: "active", revision: "a" });
    // Saved since it started: taken on between jobs when the change allows (CLI 0.28.0+).
    expect(activation({ saved: "b", runtime: running, status: status("a"), lastSave: null })).toEqual({ state: "pending", saved: "b", active: "a" });
    const refused = { heartbeat: { ...status("a").heartbeat, runtime: { ...status("a").heartbeat.runtime, restartRequired: ["isolation"] } } };
    expect(activation({ saved: "b", runtime: running, status: refused as never, lastSave: null })).toMatchObject({
      state: "restart-needed",
      paths: ["isolation"],
    });
    expect(activation({ saved: "b", runtime: running, status: status(null), lastSave: null })).toEqual({ state: "unknown" });
    expect(activation({ saved: "b", runtime: running, status: status(null), lastSave: { restartRequired: true, revision: "b" } })).toMatchObject({
      state: "restart-needed",
    });
    expect(activation({ saved: "b", runtime: { state: "stopped" }, status: status("a"), lastSave: null })).toEqual({ state: "not-running" });
  });
});

describe("environment helpers", () => {
  const c = (name: string, status: Candidate["status"] = "ok", bound = false): Candidate => ({
    name,
    file: ".env",
    handle: "env-1",
    status,
    sources: [".env"],
    bound: bound ? { name, from: `CFDS_W__${name}` } : null,
  });
  test("privileged-looking names are left out of a bulk choice, and only out of it", () => {
    expect(["PROD_DB_URL", "ADMIN_TOKEN", "STRIPE_LIVE_KEY", "GCP_PRIVATE_KEY", "SUPABASE_SERVICE_ROLE"].every(privileged)).toBe(true);
    expect(["DEV_API_KEY", "PRODUCT_ID", "ADMINISTRATIVE_AREA_CODE", "LIVELINESS"].some(privileged)).toBe(false);
    const list = [c("DEV_API_KEY"), c("PROD_DB_URL"), c("SHORT", "too-short")];
    expect(Object.keys(selectEligible(list, {}, "verify"))).toEqual(["DEV_API_KEY"]);
  });

  test("the import dialog's filters and counts, by exact name", () => {
    const list = [c("DEV_API_KEY"), c("BOUND_KEY", "ok", true), c("EXAMPLE", "template-only"), c("FLAG", "too-short")];
    const sel = { DEV_API_KEY: { agent: false, verify: true } };
    expect(countsOf(list, sel)).toEqual({ available: 1, existing: 1, ineligible: 2, selected: 1, all: 4 });
    expect(filterCandidates(list, "ineligible", "", sel).map((x) => x.name)).toEqual(["EXAMPLE", "FLAG"]);
    expect(filterCandidates(list, "all", "api", sel).map((x) => x.name)).toEqual(["DEV_API_KEY"]);
  });

  test("durations: the largest exact unit, never rounded", () => {
    expect(splitDuration(7200)).toEqual({ value: 2, unit: "hours" });
    expect(splitDuration(5400)).toEqual({ value: 90, unit: "minutes" });
    expect(splitDuration(61)).toEqual({ value: 61, unit: "seconds" });
    expect(joinDuration(90, "minutes")).toBe(5400);
    expect(joinDuration(1.5, "hours")).toBeNull();
    expect(durationText(5430)).toBe("1 h 30 min 30 s");
  });

  test("credential states: a 0.1.5 boolean, a state, or nothing at all", () => {
    expect(credentialStates(["A", "B", "C", "D"], { A: true, B: false, C: "unreadable" })).toEqual({
      A: "present",
      B: "absent",
      C: "unreadable",
      D: "unknown",
    });
    expect(credentialStates(["A"], null)).toEqual({ A: "unknown" });
  });
});

describe("approval resolves the job's repository exactly (issue #206)", () => {
  let pinia: ReturnType<typeof createPinia>;
  beforeEach(() => {
    localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
  });
  async function review(bridge: ReturnType<typeof fakeBridge>) {
    useBridge(bridge);
    const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    await flushPromises();
    const store = useDispatcher();
    store.go({ name: "approval", jobId: job().jobId });
    await flushPromises();
    return wrapper;
  }
  const approveButton = (w: ReturnType<typeof mount>) => w.findAll("button").find((b) => b.text().startsWith("Approve"));

  test("the policy is read by key for the route's agent, and its digest is that agent's", async () => {
    const bridge = fakeBridge();
    const wrapper = await review(bridge);
    expect(bridge.calls.find((c) => c.name === "read:policy")?.args[0]).toEqual({ repositoryKey: "widgets", client: "claude-code" });
    expect(wrapper.text()).toContain("d1");
    expect(approveButton(wrapper)?.attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  test("a job whose repository id is routed under another name cannot be approved", async () => {
    const bridge = fakeBridge({
      records: {
        [job().jobId]: { candidate: { repository: "example/look-alike", repositoryId: 4242, kind: "initial", specDigest: "a".repeat(64), issue: 42 } },
      },
    });
    const wrapper = await review(bridge);
    expect(wrapper.text()).toContain("repository id 4242 is routed as example/widgets");
    expect(approveButton(wrapper)?.attributes("disabled")).toBeDefined();
    expect(bridge.count("read:policy")).toBe(0);
    wrapper.unmount();
  });

  test("a policy that cannot be read blocks the approval", async () => {
    const bridge = fakeBridge();
    bridge.state.fail["read:policy"] = { code: "config-invalid", message: "the dispatch configuration is invalid", detail: {} };
    const wrapper = await review(bridge);
    expect(wrapper.text()).toContain("The effective policy could not be read.");
    expect(approveButton(wrapper)?.attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });
});
