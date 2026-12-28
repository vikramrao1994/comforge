import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { useFeedback } from "../feedback.ts";
import {
  applyProfile,
  atLeast,
  candidates,
  changesFor,
  chooseSource,
  type EnvDiscovery,
  importsByFile,
  limitOf,
  selectEligible,
  setLimit,
  setResearch,
} from "../permissions.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DispatchConfig } from "../types.ts";
import ui from "../ui.ts";
import { type Fake, fakeBridge } from "./fake.ts";

// Issue #198: repository permissions. Pure drafts and discovery merging, then the mounted screen
// over the recording fake (synthetic names only; the fake never has a value to show).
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

const PRECEDENCE = [".env", ".env.development", ".env.local", ".env.development.local", ".env.test", ".env.test.local"];
const discovery = (): EnvDiscovery => ({
  repository: "widgets",
  precedence: PRECEDENCE,
  problems: [],
  files: [
    {
      handle: "env-2",
      file: ".env.local",
      template: false,
      modified: 1,
      bytes: 40,
      entries: [{ name: "OPENROUTER_API_KEY", line: 1, status: "ok" }],
    },
    {
      handle: "env-1",
      file: ".env",
      template: false,
      modified: 1,
      bytes: 90,
      entries: [
        { name: "OPENROUTER_API_KEY", line: 1, status: "ok" },
        { name: "DATABASE_URL", line: 2, status: "ok" },
        { name: "GITHUB_TOKEN", line: 3, status: "reserved" },
        { name: "EMPTY_ONE", line: 4, status: "empty" },
      ],
    },
    {
      handle: "env-3",
      file: ".env.example",
      template: true,
      modified: 1,
      bytes: 30,
      entries: [{ name: "SENTRY_DSN", line: 1, status: "empty" }],
    },
  ],
});
const config = (): DispatchConfig => ({
  schema: "comforge-dispatch-config/v1",
  repositories: { widgets: { repository: "example/widgets", repositoryId: 4242, checkout: "/work/widgets" } },
  agents: { default: "claude-code", allowed: ["claude-code"] },
});

describe("environment discovery", () => {
  test("files merge by precedence; a name set twice says so; a template only lists what is expected", () => {
    const list = candidates(discovery(), []);
    const by = Object.fromEntries(list.map((c) => [c.name, c]));
    expect(by.OPENROUTER_API_KEY).toMatchObject({ file: ".env.local", handle: "env-2", sources: [".env", ".env.local"] });
    expect(by.SENTRY_DSN?.status).toBe("template-only");
    expect(by.GITHUB_TOKEN?.status).toBe("reserved");
    // The person can take it from the other file instead.
    const chosen = chooseSource(list, discovery(), "OPENROUTER_API_KEY", ".env");
    expect(chosen.find((c) => c.name === "OPENROUTER_API_KEY")).toMatchObject({ file: ".env", handle: "env-1" });
  });

  test("select all eligible takes only the importable names discovered now, for the phase chosen", () => {
    const list = candidates(discovery(), []);
    const both = selectEligible(list, {}, "both");
    expect(Object.keys(both).sort()).toEqual(["DATABASE_URL", "OPENROUTER_API_KEY"]);
    const verify = selectEligible(list, {}, "verify");
    expect(verify.DATABASE_URL).toEqual({ agent: false, verify: true });
    // Imports are grouped by the file each value comes from.
    expect(importsByFile(list, both)).toEqual([
      { handle: "env-1", file: ".env", names: ["DATABASE_URL"] },
      { handle: "env-2", file: ".env.local", names: ["OPENROUTER_API_KEY"] },
    ]);
  });

  test("select all stops at the import limit; the rest stay for the next import", () => {
    const many = Array.from({ length: 70 }, (_, i) => ({
      name: `KEY_${String(i).padStart(2, "0")}_API`,
      file: ".env",
      handle: "env-1",
      status: "ok" as const,
      sources: [".env"],
      bound: null,
    }));
    const first = selectEligible(many, {}, "both");
    expect(Object.keys(first)).toHaveLength(64);
    expect(first.KEY_64_API).toBeUndefined();
    // A smaller limit, with some chosen already: only up to the limit in total.
    expect(Object.keys(selectEligible(many, { KEY_69_API: { agent: true, verify: false } }, "verify", 3))).toHaveLength(3);
  });
});

describe("drafts and review", () => {
  test("research enforces the policy, and its widening is listed first", () => {
    const after = setResearch(config(), "widgets", { webSearch: true, webFetch: false });
    expect(after.repositories.widgets?.agentPolicy).toMatchObject({ mode: "enforce", research: { webSearch: true, webFetch: false } });
    const changes = changesFor(config(), after, "widgets");
    expect(changes[0]).toEqual({ text: "Research: web search allowed", widens: true });
  });

  test("the security review profile takes secrets from the agent phase, never from verification", () => {
    const withSecrets = config();
    (withSecrets.repositories.widgets as Record<string, unknown>).agentPolicy = {
      secrets: {
        acknowledge: "agent-reads-values",
        source: "environment",
        pass: [
          { name: "A_KEY", from: "CFDS_WIDGETS__A_KEY", phases: ["agent", "verify"] },
          { name: "B_KEY", from: "CFDS_WIDGETS__B_KEY", phases: ["agent"] },
        ],
      },
    };
    const after = applyProfile(withSecrets, "widgets", "security-review");
    expect(after.repositories.widgets?.agentPolicy?.secrets?.pass).toEqual([{ name: "A_KEY", from: "CFDS_WIDGETS__A_KEY", phases: ["verify"] }]);
    expect(changesFor(withSecrets, after, "widgets").every((c) => !c.widens || c.text.startsWith("Policy"))).toBe(true);
  });

  test("limits stay within the engine's bounds", () => {
    expect(limitOf(setLimit(config(), "maxAttempts", 9), "maxAttempts")).toBe(2);
    expect(limitOf(setLimit(config(), "maxAttempts", 3), "maxAttempts")).toBe(3);
    expect(changesFor(config(), setLimit(config(), "maxAttempts", 3), "widgets")[0]?.widens).toBe(true);
  });

  test("engine versions compare as versions", () => {
    expect([atLeast("0.7.0", "0.7.0"), atLeast("0.10.1", "0.7.0"), atLeast("0.6.9", "0.7.0"), atLeast(undefined, "0.7.0")]).toEqual([true, true, false, false]);
  });
});

describe("the repository's settings (issue #206)", () => {
  const withFiles = (dispatch = "0.6.0", over: Partial<Fake["state"]> = {}) =>
    fakeBridge({ envFiles: discovery().files, engine: { dispatch, cli: "0.26.0" }, ...over });

  async function openTab(bridge: ReturnType<typeof fakeBridge>, tab: string) {
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: tab });
    // The screen is loaded on demand, and then reads: it is there, and has stopped changing.
    await vi.waitFor(() => expect(wrapper.find('[role="tab"][aria-selected="true"]').exists()).toBe(true), { timeout: 10_000 });
    for (let before = "", same = 0; same < 3; ) {
      await flushPromises();
      await new Promise((done) => setTimeout(done, 5));
      const now = wrapper.html();
      same = now === before ? same + 1 : 0;
      before = now;
    }
    return wrapper;
  }
  /** Opens the import sheet and selects every new, eligible, non-privileged name for `phase`. */
  async function selectNew(wrapper: ReturnType<typeof mount>, phase = "Verification") {
    await button(wrapper, "Import from .env").trigger("click");
    await flushPromises();
    const sheet = wrapper.get("dialog.env-sheet");
    const radio = sheet.findAll('[role="radio"]').find((r) => r.text() === phase);
    await radio?.trigger("click");
    await button(wrapper, "Select 2 new").trigger("click");
    await flushPromises();
  }

  test("discovered names are imported natively and bound for the chosen phase; no value is ever shown", async () => {
    const bridge = withFiles();
    const wrapper = await openTab(bridge, "environment");
    await selectNew(wrapper, "Both");
    await button(wrapper, "Review import").trigger("click");
    await flushPromises();
    // One import, one native confirmation, every selected file.
    expect(bridge.calls.filter((c) => c.name === "envImport").map((c) => c.args)).toEqual([
      [
        "widgets",
        [
          { handle: "env-1", names: ["DATABASE_URL"] },
          { handle: "env-2", names: ["OPENROUTER_API_KEY"] },
        ],
      ],
    ]);
    await button(wrapper, "Save").trigger("click");
    await flushPromises();
    const [draft] = bridge.calls.find((c) => c.name === "configSave")?.args as [DispatchConfig];
    expect(draft.repositories.widgets?.agentPolicy?.secrets?.pass).toEqual([
      { name: "DATABASE_URL", from: "CFDS_WIDGETS__DATABASE_URL", required: true, phases: ["agent", "verify"] },
      { name: "OPENROUTER_API_KEY", from: "CFDS_WIDGETS__OPENROUTER_API_KEY", required: true, phases: ["agent", "verify"] },
    ]);
    wrapper.unmount();
  });

  test("the bulk choice leaves privileged-looking names out; one is taken only by its own confirmation", async () => {
    const files = discovery().files.map((f) =>
      f.handle === "env-1" ? { ...f, entries: [...f.entries, { name: "PROD_ADMIN_TOKEN", line: 9, status: "ok" as const }] } : f,
    );
    const bridge = fakeBridge({ envFiles: files });
    const wrapper = await openTab(bridge, "environment");
    await selectNew(wrapper);
    const sheet = () => wrapper.get("dialog.env-sheet");
    expect(sheet().text()).toContain("1 name reads like an admin or production credential");
    expect(sheet().text()).toContain("2 selected");
    // Its own checkbox asks first; "Keep it out" leaves it unselected.
    await sheet().get('[aria-label="Import PROD_ADMIN_TOKEN"]').trigger("click");
    await flushPromises();
    expect(sheet().text()).toContain("PROD_ADMIN_TOKEN reads like an administrative or production credential");
    await button(wrapper, "Keep it out").trigger("click");
    await flushPromises();
    expect(sheet().text()).toContain("2 selected");
    await sheet().get('[aria-label="Import PROD_ADMIN_TOKEN"]').trigger("click");
    await button(wrapper, "Include PROD_ADMIN_TOKEN").trigger("click");
    await flushPromises();
    expect(sheet().text()).toContain("3 selected");
    wrapper.unmount();
  });

  test("an import that could not be undone names the values in an unknown state and keeps them unbound", async () => {
    const bridge = withFiles();
    bridge.state.fail.envImport = {
      code: "env-import-partial",
      message: "the import failed",
      detail: { unknown: ["DATABASE_URL"], restored: ["OPENROUTER_API_KEY"], withheld: true },
    };
    const wrapper = await openTab(bridge, "environment");
    await selectNew(wrapper);
    await button(wrapper, "Review import").trigger("click");
    await flushPromises();
    const toasts = useFeedback()
      .toasts.map((t) => `${t.title} ${t.detail}`)
      .join("\n");
    expect(toasts).toContain("Import failed: 1 value in an unknown state");
    expect(toasts).toContain("DATABASE_URL: jobs do not receive it");
    // Nothing was bound: no draft change to save.
    expect(wrapper.find(".save-bar").exists()).toBe(false);
    wrapper.unmount();
  });

  test("each bound value says whether the store holds it: available, missing, unreadable, not Studio's", async () => {
    const bridge = fakeBridge({
      bindings: [
        { name: "A_KEY", from: "CFDS_WIDGETS__A_KEY", phases: ["verify"] },
        { name: "B_KEY", from: "CFDS_WIDGETS__B_KEY", phases: ["agent", "verify"] },
        { name: "C_KEY", from: "CFDS_WIDGETS__C_KEY", phases: ["agent"] },
        { name: "D_KEY", from: "D_KEY", phases: ["verify"] },
      ],
      secrets: { CFDS_WIDGETS__B_KEY: "absent", CFDS_WIDGETS__C_KEY: "unreadable" },
    });
    const wrapper = await openTab(bridge, "environment");
    const row = (name: string) => wrapper.findAll(".env-row").find((r) => r.text().includes(name));
    expect(row("A_KEY")?.attributes("data-state")).toBe("present");
    expect(row("B_KEY")?.attributes("data-state")).toBe("absent");
    expect(row("B_KEY")?.text()).toContain("Missing value");
    expect(row("C_KEY")?.text()).toContain("Unreadable");
    expect(row("D_KEY")?.text()).toContain("Not stored by Studio");
    // Missing and unreadable values get the targeted recovery: enter that one value again.
    expect(row("B_KEY")?.text()).toContain("Resolve");
    expect(row("A_KEY")?.text()).not.toContain("Resolve");
    wrapper.unmount();
  });

  test("a store that cannot be asked makes every value unknown, never 'no value stored'", async () => {
    const bridge = fakeBridge({ bindings: [{ name: "A_KEY", from: "CFDS_WIDGETS__A_KEY", phases: ["verify"] }] });
    bridge.state.fail.secretStatus = { code: "secret-store-unavailable", message: "locked", detail: {} };
    const wrapper = await openTab(bridge, "environment");
    expect(wrapper.text()).toContain("every value below is unknown, not missing");
    expect(wrapper.text()).not.toContain("No value stored");
    wrapper.unmount();
  });

  test("unsaved changes keep a compact save bar in reach, with the review it counts", async () => {
    const wrapper = await openTab(withFiles(), "environment");
    expect(wrapper.find(".save-bar").exists()).toBe(false);
    await selectNew(wrapper, "Both");
    await button(wrapper, "Review import").trigger("click");
    await flushPromises();
    const bar = wrapper.get(".save-bar");
    expect(bar.attributes("aria-label")).toBe("Unsaved repository settings");
    await bar
      .findAll("button")
      .find((b) => b.text() === "Review")
      ?.trigger("click");
    await flushPromises();
    const listed = wrapper.findAll(".save-bar ul.changes li:not(.pref-description)").length;
    expect(listed).toBeGreaterThan(0);
    expect(wrapper.get(".save-bar").text()).toContain(`${listed} unsaved changes`);
    expect(wrapper.get(".save-bar").text()).toContain("widen what may run");
    expect(wrapper.get(".save-bar").text()).toContain("Saving authorizes no job");
    wrapper.unmount();
  });

  test("research and test-first are offered only with an engine that honours them", async () => {
    const old = await openTab(withFiles("0.6.0"), "capabilities");
    expect(old.findAll('[role="radio"]').some((r) => r.text() === "Search")).toBe(false);
    expect(old.text()).toContain("need dispatch");
    old.unmount();
    const ready = await openTab(withFiles("0.7.0"), "capabilities");
    expect(ready.text()).toContain("Research on the internet");
    expect(ready.findAll('[role="radio"]').some((r) => r.text() === "Search")).toBe(true);
    ready.unmount();
    // Test-first is one capability, in one place (not repeated under Governance).
    const tdd = await openTab(withFiles("0.7.0"), "capabilities");
    expect(tdd.text()).toContain("Test-first");
    expect(tdd.findAll('[role="radio"]').map((r) => r.text())).toEqual(expect.arrayContaining(["Committed", "Observe", "Enforce"]));
    tdd.unmount();
    const governance = await openTab(withFiles("0.7.0"), "governance");
    expect(governance.text()).not.toContain("Test-first for new jobs");
    governance.unmount();
  });

  test("the 0.1.5 Permissions route opens Capabilities; the policy is read by key and its state is said", async () => {
    const bridge = withFiles("0.7.0");
    const wrapper = await openTab(bridge, "permissions");
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("Capabilities");
    const reads = bridge.calls.filter((c) => c.name === "read:policy").map((c) => c.args[0]);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((p) => (p as Record<string, unknown>).repositoryKey === "widgets" && !("repository" in (p as object)))).toBe(true);
    expect(wrapper.text()).toContain("Read from the saved configuration");
    expect(wrapper.text()).not.toContain("save a configuration first");
    wrapper.unmount();
  });

  test("a policy the engine refuses is 'could not be read', with its reason and the next step", async () => {
    const bridge = withFiles("0.7.0");
    bridge.state.fail["read:policy"] = { code: "usage", message: "no repository widgets in the dispatch configuration", detail: {} };
    const wrapper = await openTab(bridge, "capabilities");
    expect(wrapper.text()).toContain("Could not be read");
    expect(wrapper.text()).toContain("no repository widgets in the dispatch configuration");
    expect(wrapper.text()).toContain("Reload the configuration");
    wrapper.unmount();
  });

  test("a profile lists what it would change before it drafts anything; an edited draft is Custom", async () => {
    const wrapper = await openTab(withFiles("0.7.0"), "capabilities");
    expect(wrapper.find(".save-bar").exists()).toBe(false);
    await wrapper
      .findAll(".profile-card")
      .find((c) => c.text().includes("Research"))
      ?.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Research drafts 3 changes");
    expect(wrapper.find(".save-bar").exists()).toBe(false);
    await button(wrapper, "Draft these changes").trigger("click");
    await flushPromises();
    expect(wrapper.find(".save-bar").exists()).toBe(true);
    expect(wrapper.get('.profile-card[aria-pressed="true"]').text()).toContain("Research");
    wrapper.unmount();
  });

  test("execution limits live in Settings; a repository shows them read-only, in human units", async () => {
    const wrapper = await openTab(withFiles("0.7.0"), "automation");
    expect(wrapper.text()).toContain("Attempt timeout");
    expect(wrapper.text()).toContain("2 h");
    expect(wrapper.find('input[aria-label="Attempt timeout"]').exists()).toBe(false);
    expect(button(wrapper, "Change in Settings").exists()).toBe(true);
    wrapper.unmount();
  });
});

describe("readiness (issue #206 R1)", () => {
  async function openReadiness(bridge: ReturnType<typeof fakeBridge>) {
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "readiness" });
    // The screen is loaded on demand, and then reads.
    await vi.waitFor(() => expect(bridge.calls.some((c) => c.name === "read:readiness")).toBe(true), { timeout: 10_000 });
    await flushPromises();
    return wrapper;
  }

  test("an engine without the planner is said to be one; its facts are shown, never summed into ready", async () => {
    const wrapper = await openReadiness(fakeBridge());
    expect(wrapper.text()).toContain("cannot check readiness: that needs CLI 0.28.0");
    expect(wrapper.text()).not.toContain("Ready to attempt");
    wrapper.unmount();
  });

  test("one row per declared check, with its status and the one remedy; asked by key", async () => {
    const bridge = fakeBridge({
      readiness: [
        {
          repository: "widgets",
          agent: "claude-code",
          declared: "trusted-base",
          problem: null,
          launchable: true,
          checks: [
            { name: "test", required: true, status: "ready", findings: [] },
            {
              name: "desktop",
              required: true,
              status: "missing",
              findings: [{ status: "missing", reason: "program-missing", phase: "agent", subject: "cargo", remedy: "Add cargo's folder to the agent's PATH." }],
            },
            {
              name: "e2e",
              required: true,
              status: "forbidden",
              findings: [
                { status: "forbidden", reason: "command-denied", phase: "agent", subject: "bun run test:e2e", remedy: 'Allow exactly "bun run test:e2e".' },
              ],
            },
          ],
          summary: { ready: 1, blocked: 2, unknown: 0, optional: 0 },
        },
      ],
    });
    const wrapper = await openReadiness(bridge);
    expect(bridge.calls.find((c) => c.name === "read:readiness")?.args[0]).toEqual({ repositoryKey: "widgets" });
    const rows = wrapper.findAll(".check-row");
    expect(rows.map((r) => r.attributes("data-status"))).toEqual(["ready", "missing", "forbidden"]);
    expect(rows[1]?.text()).toContain("Add cargo's folder to the agent's PATH.");
    expect(wrapper.get(".tally").text()).toContain("2blocking");
    wrapper.unmount();
  });
});
