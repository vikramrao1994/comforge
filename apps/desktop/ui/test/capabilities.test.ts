import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import App from "../App.vue";
import { readinessSummary, rootBlockers } from "../blockers.ts";
import { checksAllowed, declaredChecks, setChecks } from "../permissions.ts";
import { jobStatus } from "../presentation.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { DispatchConfig, JobSummary } from "../types.ts";
import ui from "../ui.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

// Issue #206 R3: capabilities as outcomes, one list of root blockers, four access modes.
const committed = {
  validation: {
    commands: [
      { name: "lint", run: ["bun", "run", "lint"] },
      { name: "e2e", run: ["bun", "run", "test:e2e"] },
    ],
  },
  verification: { optional: [{ name: "consumer", run: ["bun", "run", "consumer:verify"] }] },
};
const config = (): DispatchConfig => ({
  schema: "comforge-dispatch-config/v1",
  repositories: {
    widgets: { repository: "example/widgets", repositoryId: 4242, checkout: "/work/widgets", agentPolicy: { mode: "enforce", commands: ["make docs"] } },
  },
  agents: { default: "claude-code", allowed: ["claude-code"] },
});

describe("run the repository's checks", () => {
  test("allowed exactly, never a shorter prefix; other rules kept; off removes only the checks", () => {
    const checks = declaredChecks(committed);
    expect(checks.map((c) => [c.name, c.required])).toEqual([
      ["lint", true],
      ["e2e", true],
      ["consumer", false],
    ]);
    const on = setChecks(config(), "widgets", checks, true);
    expect(on.repositories.widgets?.agentPolicy?.commands).toEqual(["make docs", "bun run lint", "bun run test:e2e", "bun run consumer:verify"]);
    expect(checksAllowed(on.repositories.widgets, checks)).toHaveLength(3);
    // "bun run test" would not allow "bun run test:e2e": word by word, like the engine.
    const prefix = setChecks(config(), "widgets", [{ name: "t", run: ["bun", "run", "test"], required: true }], true);
    expect(checksAllowed(prefix.repositories.widgets, checks).map((c) => c.name)).toEqual([]);
    const off = setChecks(on, "widgets", checks, false);
    expect(off.repositories.widgets?.agentPolicy?.commands).toEqual(["make docs"]);
  });
});

describe("root blockers", () => {
  const base = {
    bindings: [] as { name: string; from?: string; phases?: string[] }[],
    credentialOf: () => "present" as const,
    policy: { status: "ready" as const, policies: [], revision: "r", readAt: 0 },
    activation: { state: "not-running" as const },
    routeAgent: null,
    allowedAgents: ["claude-code"],
  };
  const finding = (reason: string, subject: string, phase: "agent" | "verification" = "agent") => ({
    status: "missing" as const,
    reason,
    phase,
    subject,
    remedy: `fix ${subject}`,
  });

  test("one root cause is one line naming every check it stops; action before manual before unknown", () => {
    const blockers = rootBlockers({
      ...base,
      readiness: [
        {
          agent: "claude-code",
          declared: "trusted-base",
          problem: null,
          checks: [
            { name: "desktop", required: true, status: "missing", findings: [finding("program-missing", "cargo")] },
            { name: "native", required: true, status: "missing", findings: [finding("program-missing", "cargo")] },
            {
              name: "consumer",
              required: false,
              status: "unknown",
              findings: [{ ...finding("network-not-probed", "network", "verification"), status: "unknown" }],
            },
            { name: "e2e", required: true, status: "forbidden", findings: [{ ...finding("command-denied", "bun run test:e2e"), status: "forbidden" }] },
          ],
        },
      ],
      bindings: [{ name: "DEV_KEY", from: "CFDS_W__DEV_KEY", phases: ["verify"] }],
      credentialOf: () => "absent",
    });
    expect(blockers.map((b) => [b.level, b.title])).toEqual([
      ["action", "DEV_KEY has no stored value"],
      ["action", "cargo missing"],
      ["action", "bun run test:e2e not permitted"],
      ["manual", "Network required"],
    ]);
    expect(blockers[1]?.impact).toBe("desktop cannot run (the agent); native cannot run (the agent)");
    expect(blockers[2]?.fix).toEqual({ kind: "allow-command", command: "bun run test:e2e", label: "Allow exactly this" });
  });

  test("a check the approval may defer to the owner is not a blocker: the owner's to take on", () => {
    const b = rootBlockers({
      ...base,
      readiness: [
        {
          agent: "claude-code",
          declared: "trusted-base",
          problem: null,
          checks: [{ name: "native", required: true, status: "owner-pending", findings: [finding("program-missing", "xcodebuild", "verification")] }],
        },
      ],
    });
    expect(b.map((x) => [x.level, x.title])).toEqual([["manual", "native: yours to run, if you choose"]]);
    expect(readinessSummary(b, false, true)).toBe("manual");
  });

  test("a global ceiling over the route's agent is a blocker; no facts is unknown, never ready", () => {
    const capped = rootBlockers({ ...base, readiness: null, routeAgent: "codex" });
    expect(capped[0]?.title).toBe("codex is not allowed by this dispatcher");
    expect(readinessSummary([], false, false)).toBe("unknown");
    expect(readinessSummary([], false, true)).toBe("ready");
    expect(readinessSummary([], true, true)).toBe("checking");
  });
});

describe("a job's precise blocker", () => {
  const blocked = (over: Partial<JobSummary>) => job({ state: "blocked", ...over });
  test("a launch refused before it started names its cause and says no launch was used", () => {
    const s = jobStatus(
      blocked({
        reason: "preflight-failed",
        preflight: [
          {
            check: "validation-commands",
            reason: "preflight-failed",
            remediation: "the validation command desktop needs cargo, which is not on the agent's PATH: add its directory",
          },
        ],
      }),
    );
    expect(s.headline).toBe("Not started: The validation command desktop needs cargo, which is not on the agent's PATH: add its directory");
    expect(s.next).toContain("No launch was used");
  });
  test("a changed policy needs a new approval, never a plain retry", () => {
    const s = jobStatus(blocked({ reason: "policy-changed" }));
    expect(s.action).toEqual({ kind: "review-approval", label: "Review approval" });
    expect(s.next).toContain("never widened");
  });
});

describe("the environment's four access modes (screen)", () => {
  let pinia: ReturnType<typeof createPinia>;
  beforeEach(() => {
    localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
  });
  async function environment(bridge: Fake) {
    useBridge(bridge);
    const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    await flushPromises();
    useDispatcher().go({ name: "repository", repositoryKey: "widgets", query: "environment" });
    await flushPromises();
    return wrapper;
  }
  const files = [
    {
      handle: "env-1",
      file: ".env",
      template: false,
      modified: 1,
      bytes: 10,
      entries: [
        { name: "DEV_SEARCH_KEY", line: 1, status: "ok" as const },
        { name: "FLAG", line: 2, status: "too-short" as const },
      ],
    },
  ];

  test("bound and discovered names share one list with the four modes; a name that cannot be imported offers none", async () => {
    const bridge = fakeBridge({ envFiles: files, bindings: [{ name: "A_KEY", from: "CFDS_WIDGETS__A_KEY", phases: ["verify"] }] });
    const wrapper = await environment(bridge);
    const select = wrapper.get('[aria-label="Who receives A_KEY"]');
    expect(select.text()).toContain("Verification only");
    // Discovered names are a filter of the same list, not a second table.
    await wrapper
      .findAll('[role="radio"]')
      .find((r) => r.text().startsWith("Discovered"))
      ?.trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("DEV_SEARCH_KEY");
    expect(wrapper.text()).toContain("Under 8 characters: a setting, not a credential");
    expect(wrapper.find('[aria-label="Who receives FLAG"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
