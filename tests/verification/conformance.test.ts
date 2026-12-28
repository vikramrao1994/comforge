/**
 * The models of @comforge/verification against the code they stand for. A model proves something
 * about itself; these tests say that each guard it has is one that the real functions have, and
 * that its counterexamples happen in the real dispatcher. They need no engine.
 */
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { type ActionContext, createGrantProtocol, keyIdFor } from "@comforge/core";
import { diffPolicy } from "@comforge/validation";
import { DIGEST, newWorld, processes, rig } from "../../packages/dispatch/test/harness.ts";

describe("policy-relaxation/v1", () => {
  const protocol = createGrantProtocol({
    grantScheme: "acme-grant/v1",
    repository: "acme/widgets",
    ticketPattern: /^ACME-\d+$/,
    branchForTicket: (t) => `agent/${t.toLowerCase()}`,
  });
  const keys = generateKeyPairSync("ed25519");
  const publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
  const trusted = [{ keyId: keyIdFor(publicKeyPem), publicKeyPem, label: "test owner" }];
  const now = new Date("2026-12-28T12:00:00Z");
  const candidate = "c".repeat(40);
  const base = "b".repeat(40);

  const accepts = (over: { grant?: Record<string, unknown>; context?: Partial<ActionContext>; at?: Date } = {}): boolean => {
    const grant = {
      schema: "acme-grant/v1",
      grantId: randomUUID(),
      nonce: "0".repeat(32),
      repository: "acme/widgets",
      ticket: "ACME-1",
      issue: 7,
      specDigest: "d".repeat(64),
      mode: "validation",
      capabilities: ["accept-validation-changes"],
      base: { kind: "exact", sha: base },
      maxAttempts: 1,
      issuedAt: "2026-12-28T11:00:00Z",
      expiresAt: "2026-12-29T11:00:00Z",
      validation: { candidateSha: candidate },
      ...over.grant,
    };
    const signature = sign(null, protocol.signingBytes(grant as never), keys.privateKey);
    const envelope = { grant, keyId: trusted[0]?.keyId, signature: signature.toString("base64url") };
    try {
      protocol.authorizeAction(
        envelope,
        trusted,
        {
          action: "validate",
          ticket: "ACME-1",
          specification: { ticketId: "ACME-1", digest: "d".repeat(64), digestMatches: true },
          issue: 7,
          revoked: false,
          attemptsUsed: 0,
          baseSha: base,
          candidateSha: candidate,
          ...over.context,
        },
        over.at ?? now,
      );
      return true;
    } catch {
      return false;
    }
  };

  test("the grant's guards are the real ones: candidate, repository, base, expiry, revocation", () => {
    expect(accepts()).toBe(true);
    expect({
      candidate: accepts({ context: { candidateSha: "e".repeat(40) } }),
      repository: accepts({ grant: { repository: "acme/other" } }),
      base: accepts({ context: { baseSha: "e".repeat(40) } }),
      expiry: accepts({ at: new Date("2026-12-29T11:00:00Z") }),
      revocation: accepts({ context: { revoked: true } }),
    }).toEqual({ candidate: false, repository: false, base: false, expiry: false, revocation: false });
    // A grant for any base does not bind one: the model's `any base`.
    expect(accepts({ grant: { base: { kind: "origin-main" } }, context: { baseSha: "e".repeat(40) } })).toBe(true);
  });

  test("the classes are the real ones: unknown before all, both directions are mixed, dropped coverage is unknown", () => {
    const policy = (over: Record<string, unknown> = {}) =>
      JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        analyzers: { typescript: { extensions: [".ts"] } },
        coverage: { require: ["typescript"] },
        domains: [
          { id: "a", root: "src/a", description: "A.", mayImport: ["c"] },
          { id: "b", root: "src/b", description: "B." },
          { id: "c", root: "src/c", description: "C." },
        ],
        rules: [{ id: "d", type: "domain-dependencies", severity: "error" }],
        ...over,
      });
    const domains = (mayImport: string[]) => [
      { id: "a", root: "src/a", description: "A.", mayImport },
      { id: "b", root: "src/b", description: "B." },
      { id: "c", root: "src/c", description: "C." },
    ];
    const cls = (over: Record<string, unknown>) => diffPolicy("architecture", "comforge.architecture.json", policy(), policy(over)).classification;
    expect({
      relaxes: cls({ domains: domains(["b", "c"]) }),
      tightens: cls({ domains: domains([]) }),
      both: cls({ domains: domains(["b"]) }),
      dropsCoverage: cls({ coverage: { require: [] } }),
      dropsCoverageAndTightens: cls({ coverage: { require: [] }, domains: domains([]) }),
    }).toEqual({
      relaxes: "relaxed",
      tightens: "tightened",
      both: "mixed",
      dropsCoverage: "unknown",
      dropsCoverageAndTightens: "unknown",
    });
  });
});

/**
 * The models' counterexamples, step by step, in the real dispatcher over its test rig. They pin gaps, not
 * wishes: when the dispatcher closes one, its test and its model change with it.
 */
describe("what the dispatcher models find", () => {
  /** A job whose first attempt was delivered and whose second one is `second`. */
  async function afterLostAnswer() {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const id = (await r.store.list())[0]?.operationId as string;
    const job = async () => (await r.store.get(id)) as NonNullable<Awaited<ReturnType<typeof r.store.get>>>;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
    // The first attempt is verified and delivered, and the answer is lost.
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    const first = await job();
    expect(first.state).toBe("uncertain");
    expect(first.verifiedHead).toBe(first.head as string);
    const lifecycleSays = (stage: string) => {
      const record = r.world.initiatives.get(first.initiative as string);
      if (record) Object.assign(record, { stage, pullRequest: 77 });
    };
    // The lifecycle does not know of it yet; the owner confirms that it ended, and retries.
    lifecycleSays("verified");
    const held = await r.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
    expect(held.state).toBe("blocked");
    await r.dispatcher.retry(id, { execute: true });
    return { r, id, job, lifecycleSays };
  }

  for (const by of ["recover", "reconcile"] as const)
    test(`dispatcher-completion/v1: ${by} completes a job over work that nobody checked`, async () => {
      const { r, id, job, lifecycleSays } = await afterLostAnswer();
      // The second agent commits; its lease expires before anything is checked.
      r.world.agent.beforeExit = async () => {
        r.clock.now += 100 * 60_000;
        await r.dispatcher.reconcile();
      };
      await r.dispatcher.runOnce({ execute: true });
      const second = await job();
      expect([second.state, second.reason, second.attempts.length]).toEqual(["uncertain", "lease-lost", 2]);
      lifecycleSays("published");
      if (by === "recover") await r.dispatcher.recover(id, { execute: true, terminate: false });
      else
        await r.dispatcher.reconcileDelivered(id, {
          pullRequest: 77,
          expectHead: second.verifiedHead as string,
          execute: true,
        });
      const done = await job();
      expect(done.state).toBe("completed");
      expect([...r.world.heads.values()][0]?.sha).not.toBe(done.verifiedHead as string);
      // What was delivered had been verified, once: only the newer work goes unmentioned.
      expect(r.world.pushes).toBe(1);
    });

  test("dispatcher-launch/v1: a worker that stalls after recording a launch starts its agent late", async () => {
    const world = newWorld();
    const real = processes(world);
    let most = 0;
    let stalled = false;
    let second: ReturnType<typeof rig> | null = null;
    let first: ReturnType<typeof rig> | null = null;
    const isAgent = (spec: { args: readonly string[] }) => !["--version", "login", "auth"].includes(spec.args[0] ?? "");
    const port: typeof real = {
      ...real,
      run: async (spec) => {
        if (!isAgent(spec) || stalled || !first || !second) return real.run(spec);
        stalled = true;
        // Worker 1 sleeps here: its launch is recorded, nothing is started. Its lease expires, no agent is
        // to be found, the owner says so truthfully, and retries.
        first.clock.now += 100 * 60_000;
        await second.dispatcher.reconcile();
        const id = (await second.store.list())[0]?.operationId as string;
        const r = await second.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
        expect([r.state, world.alive.size]).toEqual(["blocked", 0]);
        await second.dispatcher.retry(id, { execute: true });
        let woke = false;
        world.agent.beforeExit = async () => {
          if (woke) return;
          woke = true;
          // Worker 2's agent runs; worker 1 wakes and starts its own.
          await real
            .run({
              ...spec,
              onSpawn: async (p) => {
                most = Math.max(most, world.alive.size);
                await spec.onSpawn?.(p);
              },
            })
            .catch(() => {});
        };
        await second.dispatcher.runOnce({ execute: true });
        throw new Error("the end of the experiment");
      },
    };
    first = rig({ world, processes: port });
    second = rig({ world, ledger: first.ledger, clock: first.clock, holder: "second", processes: port });
    await first.dispatcher.scan({ record: true });
    const id = (await first.store.list())[0]?.operationId as string;
    await first.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
    await first.dispatcher.runOnce({ execute: true }).catch(() => {});
    expect(most).toBe(2);
  });
});
