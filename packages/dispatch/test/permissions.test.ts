import { describe, expect, test } from "bun:test";
import { claudeCode, claudePolicyTools, codex, opencode } from "../src/agents/clients.ts";
import { type JobRecord, parseDispatchConfig } from "../src/index.ts";
import { effectivePolicy, policyDigest } from "../src/policy.ts";
import { config, DIGEST, ownerKey, REPO, REPO_ID, rig, signedAuthorization } from "./harness.ts";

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

  /** The job as `status` shows it (and a host reads it). */
  async function view(r: ReturnType<typeof rig>, id: string) {
    const jobs = ((await r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs;
    return jobs.find((j) => j.jobId === id) as Record<string, unknown>;
  }

  test("P4: a grant from before 0.7.0 binds no policy: it launches nothing, whatever the policy is now", async () => {
    // Widened commands, an MCP server, research and test-first after the old grant: any of them
    // could be more than the person approved, so none may launch under it.
    const widened = [
      enforced({ commands: ["bun run test", "curl"] }),
      enforced({ research: { webSearch: true, webFetch: true } }),
      repo({ tdd: "observe" }),
      repo(),
    ];
    for (const after of widened) {
      const r1 = rig({ config: repo() });
      const id = await queued(r1);
      await r1.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
      // The record as 0.6.0 wrote it: no policy. Its other fields stay as they were.
      await r1.store.update(id, (j) => {
        if (!j.authorization) return null;
        const { policy: _dropped, ...legacy } = j.authorization.authorization;
        return { ...j, authorization: { ...j.authorization, authorization: legacy } };
      });
      const before = (await r1.store.get(id))?.authorization?.authorization;
      // Upgraded, restarted: a new dispatcher on the same store.
      const r2 = rig({ world: r1.world, config: after, ledger: r1.ledger, clock: r1.clock });
      await r2.dispatcher.runOnce({ execute: true });
      let job = (await r2.store.get(id)) as JobRecord;
      expect(job.reason).toBe("policy-unbound");
      expect(job.authorization?.launchesUsed).toBe(0);
      expect(agentRuns(r2)).toHaveLength(0);
      // The grant itself is kept exactly as it was: nothing rewrites an approval.
      expect(job.authorization?.authorization).toEqual(before as never);
      const shown = await view(r2, id);
      expect((shown.authorization as { policy: unknown }).policy).toEqual({
        "claude-code": "unbound",
      });
      expect(Object.keys(shown.policy as object)).toEqual(["claude-code"]);
      // A retry without a new authorization is still refused; a restart changes nothing.
      await r2.dispatcher.retry(id, { execute: true }).catch(() => undefined);
      const r3 = rig({ world: r1.world, config: after, ledger: r1.ledger, clock: r1.clock });
      await r3.dispatcher.runOnce({ execute: true });
      expect(agentRuns(r3)).toHaveLength(0);
      // A fresh authorization for the policy in force launches.
      await r3.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, replace: true });
      await r3.dispatcher.retry(id, { execute: true });
      await r3.dispatcher.runOnce({ execute: true });
      job = (await r3.store.get(id)) as JobRecord;
      // Past the policy checks (an allowlisted command this fake world lacks still blocks at its
      // own preflight check, which is not what this test is about).
      expect(["policy-unbound", "policy-changed"]).not.toContain(job.reason as string);
      if (!after.repositories.widgets?.agentPolicy?.commands?.length)
        expect(job.state).toBe("completed");
      expect(job.authorizationHistory?.length ?? 0).toBeGreaterThanOrEqual(1);
    }
  });

  test("P4: a signed grant that names no policy is refused with a receipt; one that names it runs", async () => {
    const r = rig({ config: repo() });
    const owner = ownerKey(r.world);
    const id = await queued(r);
    const unbound = signedAuthorization(owner, { policy: undefined });
    const refused = await r.dispatcher
      .authorize({ jobId: id, envelope: unbound })
      .catch((e: { detail?: { reason?: string } }) => e);
    expect((refused as { detail: { reason: string } }).detail.reason).toBe("policy-unbound");
    const receipts = (
      ((await view(r, id)) as { grants?: { reason: string | null }[] }).grants ?? []
    ).map((g) => g.reason);
    expect(receipts).toContain("policy-unbound");
    // The digests a host reads from the job's inspection, signed in: accepted, and it runs.
    const digests = (await view(r, id)).policy as Record<string, string>;
    await r.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner, { policy: digests }),
    });
    await r.dispatcher.runOnce({ execute: true });
    expect(((await r.store.get(id)) as JobRecord).state).toBe("completed");
  });
});
