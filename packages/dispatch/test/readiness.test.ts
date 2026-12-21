import { describe, expect, test } from "bun:test";
import type { EffectivePolicy } from "../src/policy.ts";
import {
  clientRuleAllows,
  type DeclaredCheck,
  mcpReadiness,
  planReadiness,
} from "../src/readiness.ts";

/** Programs per PATH, as a resolver sees them: nothing is run. */
const AGENT = "/agent/bin";
const VERIFY = "/usr/bin";
const on: Record<string, string[]> = { [AGENT]: ["bun", "git"], [VERIFY]: ["bun", "git", "cargo"] };
const resolve = (program: string, p: string) =>
  on[p]?.includes(program) ? `${p}/${program}` : null;

function policy(over: Partial<EffectivePolicy> = {}): EffectivePolicy {
  return {
    repository: "widgets",
    agent: "claude-code",
    mode: "enforce",
    source: "repository",
    commands: { allowed: ["bun run test", "bun run desktop:check"], enforcement: "enforced" },
    mcp: { servers: [], enforcement: "enforced" },
    userSettings: "enforced",
    env: [],
    path: [AGENT],
    requires: [],
    refusals: [],
    secrets: {
      names: [],
      verify: ["DEV_SEARCH_KEY"],
      source: "environment",
      scope: null,
      client: "supported",
      conflicts: [],
    },
    research: null,
    tdd: null,
    digest: "d".repeat(64),
    ...over,
  };
}

/** Issue #206 R1: the four prerequisite gaps of the owner's dispatched run, as declarations. */
const CHECKS: DeclaredCheck[] = [
  { name: "test", run: ["bun", "run", "test"], required: true },
  {
    name: "desktop",
    run: ["bun", "run", "desktop:check"],
    required: true,
    requires: { programs: ["cargo"] },
  },
  { name: "e2e", run: ["bun", "run", "test:e2e"], required: true, requires: { browser: true } },
  {
    name: "consumer",
    run: ["bun", "run", "consumer:verify"],
    required: false,
    requires: { network: true, values: ["DEV_REGISTRY_TOKEN"] },
  },
];

const plan = (over: Partial<Parameters<typeof planReadiness>[0]> = {}) =>
  planReadiness({
    checks: CHECKS,
    policy: policy(),
    agentPath: AGENT,
    verificationPath: VERIFY,
    verifyValues: ["DEV_SEARCH_KEY"],
    resolve,
    ...over,
  });

describe("issue #206 (R1): readiness of the declared checks, before any authorization", () => {
  test("a check whose programs resolve and whose command is allowed is ready to attempt", () => {
    const test = plan().checks.find((c) => c.name === "test");
    expect(test).toEqual({ name: "test", required: true, status: "ready", findings: [] });
  });

  test("Cargo, declared, missing from the agent's PATH only: missing for the agent, not verification", () => {
    const desktop = plan().checks.find((c) => c.name === "desktop");
    expect(desktop?.status).toBe("missing");
    expect(desktop?.findings).toEqual([
      expect.objectContaining({ reason: "program-missing", phase: "agent", subject: "cargo" }),
    ]);
  });

  test("a colon-named script is its own command: allowing `bun run test` does not allow `bun run test:e2e`", () => {
    const e2e = plan().checks.find((c) => c.name === "e2e");
    expect(e2e?.status).toBe("forbidden");
    expect(e2e?.findings.map((f) => f.reason)).toEqual(["command-denied", "browser-not-probed"]);
    // The remedy names the exact command, never a broader wildcard.
    expect(e2e?.findings[0]?.remedy).toContain('"bun run test:e2e"');
    expect(e2e?.findings[0]?.remedy).not.toContain("*");
  });

  test("an undeclared network need is never ready; a value is checked by its exact name", () => {
    const consumer = plan().checks.find((c) => c.name === "consumer");
    expect(consumer?.findings.map((f) => [f.reason, f.subject])).toEqual([
      ["command-denied", "bun run consumer:verify"],
      ["value-unbound", "DEV_REGISTRY_TOKEN"],
      ["network-not-probed", "network"],
    ]);
    // A similar name is not the name: no alias, no substitution.
    const near = plan({ verifyValues: ["DEV_REGISTRY_TOKENS", "REGISTRY_TOKEN"] }).checks.find(
      (c) => c.name === "consumer",
    );
    expect(near?.findings.some((f) => f.reason === "value-unbound")).toBe(true);
  });

  test("blockers count required checks only; unknown is never counted as ready", () => {
    expect(plan().summary).toEqual({
      ready: 1,
      blocked: 2,
      unknown: 0,
      optional: 1,
      ownerPending: 0,
    });
  });

  test("under the client's own settings, whether the agent may run a check is unknown, not allowed", () => {
    const r = plan({
      policy: policy({ mode: "inherit", commands: { allowed: [], enforcement: "inherited" } }),
    });
    expect(r.checks.find((c) => c.name === "test")).toMatchObject({
      status: "unknown",
      findings: [expect.objectContaining({ reason: "command-unchecked" })],
    });
    expect(r.summary.ready).toBe(0);
  });

  test("findings carry names only: no PATH directory or resolved location", () => {
    const text = JSON.stringify(plan());
    expect(text).not.toContain("/agent/bin");
    expect(text).not.toContain("/usr/bin");
  });

  test("under the client's own settings, Claude Code's rules decide what is known; a missing rule stays unknown", () => {
    const inherit = policy({
      mode: "inherit",
      commands: { allowed: [], enforcement: "inherited" },
    });
    const r = plan({
      policy: inherit,
      clientRules: ["Read", "Bash(bun run test:*)", "Bash(bun run desktop:check)"],
    });
    const by = Object.fromEntries(r.checks.map((c) => [c.name, c]));
    expect(by.test?.status).toBe("ready");
    expect(by.e2e?.findings.map((f) => f.reason)).toEqual([
      "command-not-in-client-rules",
      "browser-not-probed",
    ]);
    expect(by.e2e?.findings[0]?.remedy).toContain('"Bash(bun run test:e2e)"');
    // Allowed by a rule is not a promise: the missing program still blocks it.
    expect(by.desktop?.status).toBe("missing");
  });
});

describe("Claude Code's allow rules, as the client matches them", () => {
  const run = (c: string) => c.split(" ");
  test("exact, with arguments, the legacy colon form, and never a longer word", () => {
    expect(clientRuleAllows(["Bash(bun run test)"], run("bun run test"))).toBe(true);
    expect(clientRuleAllows(["Bash(bun run test)"], run("bun run test --watch"))).toBe(false);
    expect(clientRuleAllows(["Bash(bun run test *)"], run("bun run test --watch"))).toBe(true);
    expect(clientRuleAllows(["Bash(bun run test:*)"], run("bun run test"))).toBe(true);
    expect(clientRuleAllows(["Bash(bun run test:*)"], run("bun run test:e2e"))).toBe(false);
    expect(clientRuleAllows(["Bash(bun run test:e2e)"], run("bun run test:e2e"))).toBe(true);
    expect(clientRuleAllows(["Bash"], run("anything at all"))).toBe(true);
    expect(clientRuleAllows(["Read", "WebSearch"], run("bun run test"))).toBe(false);
  });
});

describe("#206 R4: MCP servers in readiness", () => {
  const SECRET = /(TOKEN|SECRET|KEY)$/;
  const run = (over: Partial<Parameters<typeof mcpReadiness>[0]> = {}) =>
    mcpReadiness({
      servers: [
        { id: "notes", command: "/opt/notes", env: [], mode: "proxied" },
        { id: "docs", command: "/opt/docs", env: ["DOCS_HOME", "DOCS_TOKEN"], mode: "proxied" },
        { id: "gone", command: "/opt/gone", env: [], mode: "proxied" },
        { id: "raw", command: "/opt/notes", env: [], mode: "declared" },
      ],
      enforcement: "enforced",
      env: {},
      executable: (f) => f !== "/opt/gone",
      secretEnv: SECRET,
      ...over,
    });

  test("ready, missing (with the names), stale and declared-unverified", () => {
    expect(run()).toEqual([
      { server: "notes", status: "ready", reasons: [], env: [] },
      {
        server: "docs",
        status: "missing",
        reasons: ["secret-env-withheld", "env-missing"],
        env: ["DOCS_TOKEN", "DOCS_HOME"],
      },
      { server: "gone", status: "missing", reasons: ["command-missing"], env: [] },
      { server: "raw", status: "unverified", reasons: ["declared-unverified"], env: [] },
    ]);
  });

  test("a client that cannot be held to the servers is unsupported for each", () => {
    expect(run({ enforcement: "unenforceable" }).map((r) => r.status)).toEqual([
      "unsupported",
      "unsupported",
      "unsupported",
      "unsupported",
    ]);
  });
});

describe("#206 R4: the owner's network and browser probes", () => {
  const checks: DeclaredCheck[] = [
    { name: "e2e", run: ["bun", "run", "test"], required: true, requires: { browser: true } },
    { name: "online", run: ["bun", "run", "test"], required: true, requires: { network: true } },
  ];
  const run = (probed: Parameters<typeof planReadiness>[0]["probed"]) =>
    planReadiness({
      checks,
      policy: policy(),
      agentPath: AGENT,
      verificationPath: VERIFY,
      verifyValues: [],
      resolve,
      probed,
    }).checks.map((c) => [c.name, c.status, c.findings.map((f) => f.reason)]);

  test("without a probe a declared need stays unknown, never ready", () => {
    expect(run(null)).toEqual([
      ["e2e", "unknown", ["browser-not-probed"]],
      ["online", "unknown", ["network-not-probed"]],
    ]);
  });
  test("a probe that found them makes them ready; one that did not names what is missing", () => {
    expect(run({ network: "reachable", browser: "found" })).toEqual([
      ["e2e", "ready", []],
      ["online", "ready", []],
    ]);
    expect(run({ network: "unreachable", browser: "not-found" })).toEqual([
      ["e2e", "missing", ["browser-missing"]],
      ["online", "missing", ["network-unreachable"]],
    ]);
  });
});
