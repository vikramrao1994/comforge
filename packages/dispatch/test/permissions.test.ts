import { describe, expect, test } from "bun:test";
import { claudeCode, claudePolicyTools, codex, opencode } from "../src/agents/clients.ts";
import { type JobRecord, parseDispatchConfig } from "../src/index.ts";
import { effectivePolicy, policyDigest } from "../src/policy.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Issue #198: repository permissions a desktop can set for future jobs. Research tools are a
// client tool permission (never a network boundary), the test-first mode reaches the lifecycle,
// and an authorization binds the effective policy it approved.

function repo(over: Record<string, unknown> = {}) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        ...over,
      },
    },
  });
}
const enforced = (policy: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  repo({ agentPolicy: { mode: "enforce", ...policy }, ...over });

describe("research tools", () => {
  test("Claude Code is given exactly the research tools the repository allows", () => {
    const p = effectivePolicy(enforced({ research: { webSearch: true } }), "widgets", claudeCode);
    expect(p.research).toEqual({ webSearch: true, webFetch: false, enforcement: "enforced" });
    expect(p.refusals).toEqual([]);
    const tools = claudePolicyTools(p);
    expect(tools).toContain("WebSearch");
    expect(tools).not.toContain("WebFetch");
    const off = claudePolicyTools(effectivePolicy(enforced({}), "widgets", claudeCode));
    expect(off.filter((t) => t.startsWith("Web"))).toEqual([]);
  });

  test("a client that cannot enforce it is refused, unless the operator acknowledged that", () => {
    for (const adapter of [codex, opencode]) {
      const refused = effectivePolicy(
        enforced({
          research: { webFetch: true },
          unenforced: { [adapter.id]: { commands: "acknowledged", mcp: "acknowledged" } },
        }),
        "widgets",
        adapter,
      );
      expect(refused.research?.enforcement).toBe("unenforceable");
      expect(refused.refusals).toContainEqual({
        capability: "research",
        reason: "policy-unenforceable",
        agent: adapter.id,
      });
      const acknowledged = effectivePolicy(
        enforced({
          research: { webFetch: true },
          unenforced: {
            [adapter.id]: {
              commands: "acknowledged",
              mcp: "acknowledged",
              research: "acknowledged",
            },
          },
        }),
        "widgets",
        adapter,
      );
      expect(acknowledged.research?.enforcement).toBe("acknowledged-unenforced");
      expect(acknowledged.refusals).toEqual([]);
    }
  });

  test("under inherit the client's own settings decide: reported, never refused", () => {
    const p = effectivePolicy(
      repo({ agentPolicy: { research: { webSearch: true } } }),
      "widgets",
      codex,
    );
    expect(p.research?.enforcement).toBe("inherited");
    expect(p.refusals).toEqual([]);
  });

  test("an unknown research tool is refused by the schema", () => {
    expect(() => enforced({ research: { browse: true } })).toThrow();
    expect(() =>
      parseDispatchConfig({
        ...repo(),
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/x",
            tdd: "strict",
          },
        },
      }),
    ).toThrow();
  });
});

describe("the policy digest", () => {
  test("research and test-first mode are part of it only when set", () => {
    const plain = effectivePolicy(enforced({}), "widgets", claudeCode).digest;
    const research = effectivePolicy(
      enforced({ research: { webSearch: false } }),
      "widgets",
      claudeCode,
    ).digest;
    const tdd = effectivePolicy(enforced({}, { tdd: "enforce" }), "widgets", claudeCode);
    expect(new Set([plain, research, tdd.digest]).size).toBe(3);
    expect(tdd.tdd).toBe("enforce");
    // The bound digest has no checkout in it: the same before and at a launch.
    expect(policyDigest(enforced({}), "widgets", claudeCode)).toBe(plain);
  });
});

describe("the dispatcher", () => {
  async function queued(r: ReturnType<typeof rig>): Promise<string> {
    await r.dispatcher.scan({ record: true });
    return ((await r.store.list())[0] as JobRecord).operationId;
  }
  const agentRuns = (r: ReturnType<typeof rig>) =>
    r.world.spawned.filter((s) => !["--version", "auth", "login"].includes(s.args[0] as string));

  test("a new initiative asks the lifecycle for the repository's test-first mode", async () => {
    const r = rig({ config: repo({ tdd: "observe" }) });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    expect(r.world.calls).toContain("prepare:initial:ACME-101+tdd=observe");
  });

  test("an authorization binds the policy it approved; a changed policy needs a new one", async () => {
    const before = enforced({ research: { webSearch: false } });
    const after = enforced({ research: { webSearch: true } });
    const r1 = rig({ config: before });
    const id = await queued(r1);
    await r1.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    const bound = (await r1.store.get(id))?.authorization?.authorization.policy;
    expect(bound).toEqual({ "claude-code": policyDigest(before, "widgets", claudeCode) });
    // The operator widened the policy (research allowed) before the job launched.
    const r2 = rig({ world: r1.world, config: after, ledger: r1.ledger, clock: r1.clock });
    await r2.dispatcher.runOnce({ execute: true });
    let job = (await r2.store.get(id)) as JobRecord;
    expect(job.reason).toBe("policy-changed");
    expect(agentRuns(r2)).toHaveLength(0);
    // A new authorization for the policy in force now launches, with the research tool allowed.
    await r2.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, replace: true });
    await r2.dispatcher.retry(id, { execute: true });
    await r2.dispatcher.runOnce({ execute: true });
    job = (await r2.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    const args = agentRuns(r2)[0]?.args ?? [];
    expect(args.join(" ")).toContain("WebSearch");
  });
});
