import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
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

describe("the Permissions screen", () => {
  const withFiles = (dispatch = "0.6.0") => fakeBridge({ envFiles: discovery().files, engine: { dispatch, cli: "0.26.0" } });

  async function openPermissions(bridge: ReturnType<typeof fakeBridge>) {
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "permissions" });
    await flushPromises();
    return wrapper;
  }

  test("discovered names are imported natively and bound for the chosen phases; no value is ever shown", async () => {
    const bridge = withFiles();
    const wrapper = await openPermissions(bridge);
    expect(wrapper.text()).toContain("OPENROUTER_API_KEY");
    expect(wrapper.text()).toContain("Never given to an agent");
    await button(wrapper, "Select all eligible").trigger("click");
    await button(wrapper, "Import 2 selected").trigger("click");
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
    await button(wrapper, "Review and save").trigger("click");
    await flushPromises();
    const [draft] = bridge.calls.find((c) => c.name === "configSave")?.args as [DispatchConfig];
    expect(draft.repositories.widgets?.agentPolicy?.secrets?.pass).toEqual([
      { name: "DATABASE_URL", from: "CFDS_WIDGETS__DATABASE_URL", required: true, phases: ["agent", "verify"] },
      { name: "OPENROUTER_API_KEY", from: "CFDS_WIDGETS__OPENROUTER_API_KEY", required: true, phases: ["agent", "verify"] },
    ]);
    wrapper.unmount();
  });

  test("an import that could not be undone names the values in an unknown state and keeps them unbound", async () => {
    const bridge = withFiles();
    bridge.state.fail.envImport = {
      code: "env-import-partial",
      message: "the import failed",
      detail: { unknown: ["DATABASE_URL"], restored: ["OPENROUTER_API_KEY"], withheld: true },
    };
    const wrapper = await openPermissions(bridge);
    await button(wrapper, "Select all eligible").trigger("click");
    await button(wrapper, "Import 2 selected").trigger("click");
    await flushPromises();
    const toasts = useFeedback()
      .toasts.map((t) => `${t.title} ${t.detail}`)
      .join("\n");
    expect(toasts).toContain("Import failed: 1 value in an unknown state");
    expect(toasts).toContain("DATABASE_URL: jobs do not receive it");
    // Nothing was bound: no draft change to save.
    expect(wrapper.text()).not.toContain("Bound · ");
    wrapper.unmount();
  });

  test("unsaved changes keep a compact save bar in reach; it points at the full review", async () => {
    const wrapper = await openPermissions(withFiles());
    expect(wrapper.find(".save-bar").exists()).toBe(false);
    await button(wrapper, "Select all eligible").trigger("click");
    await button(wrapper, "Import 2 selected").trigger("click");
    await flushPromises();
    const bar = wrapper.find(".save-bar");
    expect(bar.exists()).toBe(true);
    expect(bar.attributes("aria-label")).toBe("Unsaved permission changes");
    // Its count is the review's own list: the exact list stays in the review section.
    const listed = wrapper.findAll("ul.changes li").length;
    expect(listed).toBeGreaterThan(0);
    expect(bar.text()).toContain(`${listed} unsaved changes`);
    expect(bar.text()).toContain("widen what may run");
    wrapper.unmount();
  });

  test("research and test-first are offered only with an engine that honours them", async () => {
    const old = await openPermissions(withFiles("0.6.0"));
    expect(old.text()).toContain("Available after the next engine update");
    expect(old.text()).not.toContain("Web search");
    old.unmount();
    const bridge = withFiles("0.7.0");
    const ready = await openPermissions(bridge);
    expect(ready.text()).toContain("Web search");
    expect(ready.text()).toContain("Test-first for new jobs");
    ready.unmount();
  });
});
