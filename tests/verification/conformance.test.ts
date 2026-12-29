/**
 * The models of @comforge/verification against the code they stand for. A model proves something
 * about itself; these tests say that each guard it has is one that the real functions have, and
 * that what they found is closed in the real dispatcher. They need no engine.
 */
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type ActionContext, createGrantProtocol, keyIdFor } from "@comforge/core";
import type { StoredRecord } from "@comforge/dispatch";
import { createMemoryLedger } from "@comforge/ledger";
import { diffPolicy } from "@comforge/validation";
import { config, DIGEST, newWorld, processes, rig } from "../../packages/dispatch/test/harness.ts";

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
 * What the dispatcher models are about, step by step, in the real dispatcher over its test rig. Both
 * were gaps when the models found them (issue #232).
 */
describe("what the dispatcher models found", () => {
  /** A job whose first attempt was delivered, and that was retried. */
  async function afterLostAnswer(more: Parameters<typeof rig>[0] = {}) {
    const r = rig(more);
    await r.dispatcher.scan({ record: true });
    const id = (await r.store.list())[0]?.operationId as string;
    const job = async () => (await r.store.get(id)) as NonNullable<Awaited<ReturnType<typeof r.store.get>>>;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    const first = await job();
    expect(first.state).toBe("uncertain");
    const lifecycleSays = (stage: string) => {
      const record = r.world.initiatives.get(first.initiative as string);
      if (record) Object.assign(record, { stage, pullRequest: 77 });
    };
    // The lifecycle does not know of the delivery yet; the owner confirms that the attempt ended, and retries.
    lifecycleSays("verified");
    await r.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
    await r.dispatcher.retry(id, { execute: true });
    return { r, id, job, lifecycleSays };
  }

  for (const by of ["recover", "reconcile"] as const)
    test(`dispatcher-completion/v1: ${by} does not complete a job over work that nobody checked`, async () => {
      const { r, id, job, lifecycleSays } = await afterLostAnswer();
      // The second agent commits; its lease expires before anything is checked.
      r.world.agent.beforeExit = async () => {
        r.clock.now += 100 * 60_000;
        await r.dispatcher.reconcile();
      };
      await r.dispatcher.runOnce({ execute: true });
      const second = await job();
      expect([second.state, second.reason, second.attempts.length]).toEqual(["uncertain", "lease-lost", 2]);
      const newer = [...r.world.heads.values()][0]?.sha as string;
      expect(newer).not.toBe(second.verifiedHead as string);
      lifecycleSays("published");
      if (by === "recover") {
        const done = await r.dispatcher.recover(id, { execute: true, terminate: false });
        expect(done).toMatchObject({ resolution: "blocked", state: "blocked", evidence: { checkout: "newer", checkoutHead: newer } });
        expect((await job()).reasonDetail).toMatchObject({ head: newer, publishedHead: second.verifiedHead as string });
      } else {
        const asked = r.dispatcher.reconcileDelivered(id, { pullRequest: 77, expectHead: second.verifiedHead as string, execute: true });
        await expect(asked).rejects.toThrow(/newer work/);
        expect((await job()).state).toBe("uncertain");
      }
      expect(r.world.pushes).toBe(1);
    });

  const recovering = (over = {}) => ({ config: config({ recovery: { enabled: true, ...over }, limits: { maxAttempts: 5 } }) });

  test("dispatcher-completion/v1: automatic recovery does not complete it over uncommitted work either", async () => {
    const world = newWorld();
    world.remote = { head: null, relation: "absent", pullRequest: null } as never;
    const { r, id, job, lifecycleSays } = await afterLostAnswer({ world, ...recovering() });
    // The delivery is refused for its description, so another agent is asked; it is cut off, uncommitted.
    world.lifecycle.deliverScript = ["throws-contract"];
    await r.dispatcher.runOnce({ execute: true });
    world.agent.beforeExit = async () => {
      const at = [...world.heads.values()][0];
      if (at) at.clean = false;
      r.clock.now += 100 * 60_000;
      throw new Error("killed");
    };
    r.clock.now += 3_600_000;
    await r.dispatcher.reconcile();
    await r.dispatcher.runOnce({ execute: true });
    world.agent.beforeExit = undefined;
    expect((await job()).attempts).toHaveLength(2);
    lifecycleSays("published");
    for (let i = 0; i < 4; i++) {
      r.clock.now += 900_000;
      await r.dispatcher.reconcile();
    }
    expect(await job()).toMatchObject({ state: "uncertain", recovery: { stopped: "delivery-unverified" } });
    const said = await r.dispatcher.recover(id, { execute: true, terminate: false });
    expect(said).toMatchObject({ resolution: "blocked", evidence: { checkout: "newer", uncommitted: true } });
  });

  test("after that a retry asks an agent again: what a cut-off one left is not delivered under an older description", async () => {
    const { r, id, job, lifecycleSays } = await afterLostAnswer(recovering());
    await r.store.update(id, (j) => ({ ...j, recovery: null }));
    r.world.agent.beforeExit = async () => {
      const at = [...r.world.heads.values()][0];
      if (at) at.sha = "d".repeat(40);
      r.clock.now += 100 * 60_000;
      await r.dispatcher.reconcile();
    };
    await r.dispatcher.runOnce({ execute: true });
    r.world.agent.beforeExit = undefined;
    lifecycleSays("published");
    expect((await job()).state).toBe("uncertain");
    expect(await r.dispatcher.recover(id, { execute: true, terminate: false })).toMatchObject({ resolution: "blocked" });
    const [agents, pushes] = [r.world.launchedAgents.length, r.world.pushes];
    r.world.agent.behaviour = "no-commit";
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect(r.world.launchedAgents.length).toBe(agents + 1);
    expect([pushes, (await job()).attempts.length]).toEqual([1, 3]);
  });

  test("a checkout that cannot be compared: the owner looks, and says that nothing newer is there", async () => {
    const world = newWorld();
    world.gitDir = path.join(world.root, "git");
    mkdirSync(world.gitDir, { recursive: true });
    writeFileSync(path.join(world.gitDir, "config"), "[core]\n");
    const { r, id, job, lifecycleSays } = await afterLostAnswer({ world });
    await r.store.update(id, (j) => ({ ...j, state: "blocked" }));
    lifecycleSays("published");
    // Any other `comforge start` of the repository writes to the configuration that its checkouts share.
    writeFileSync(path.join(world.gitDir, "config"), '[core]\n[branch "other"]\n');
    const ask = async (confirm: boolean) =>
      r.dispatcher.reconcileDelivered(id, { pullRequest: 77, expectHead: (await job()).verifiedHead as string, execute: true, confirm });
    await expect(ask(false)).rejects.toThrow(/--confirm/);
    expect(await ask(true)).toMatchObject({ state: "completed", evidence: { checkout: "unknown" } });
  });

  test("dispatcher-launch/v1: a worker that stalls after recording a launch starts no agent beside another", async () => {
    const world = newWorld();
    const real = processes(world);
    let most = 0;
    const watching: typeof real = {
      ...real,
      run: (spec) =>
        real.run({
          ...spec,
          ...(spec.onSpawn && {
            onSpawn: async (p) => {
              most = Math.max(most, world.alive.size);
              await spec.onSpawn?.(p);
            },
          }),
        }),
    };
    const ledger = createMemoryLedger<StoredRecord>();
    let stalled = false;
    let second: ReturnType<typeof rig> | null = null;
    const first = rig({
      world,
      processes: watching,
      ledger: {
        ...ledger,
        // Worker 1 sleeps right after the write that records its launch. Its lease expires, no agent is to
        // be found, the owner says so truthfully, and retries; worker 2 does the job.
        replace: async (id, version, record) => {
          const written = await ledger.replace(id, version, record);
          if (written && !stalled && second && (record as { state?: string }).state === "running") {
            stalled = true;
            first.clock.now += 100 * 60_000;
            await second.dispatcher.reconcile();
            const r = await second.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
            expect([r.state, world.alive.size]).toEqual(["blocked", 0]);
            await second.dispatcher.retry(id, { execute: true });
            await second.dispatcher.runOnce({ execute: true });
          }
          return written;
        },
      },
    });
    second = rig({ world, ledger, clock: first.clock, holder: "second", processes: watching });
    await first.dispatcher.scan({ record: true });
    const id = (await first.store.list())[0]?.operationId as string;
    await first.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
    await first.dispatcher.runOnce({ execute: true });
    expect(stalled).toBe(true);
    // Started, not only given work: the late worker finds its lease gone before it starts anything.
    const started = world.spawned.filter((s) => s.args[0] === "-p").length;
    expect([started, most, world.launchedAgents.length]).toEqual([1, 1, 1]);
    expect((await first.store.get(id))?.state).toBe("completed");
  });
});

test("the samples that the readers are tested with are the ones that the report shows", () => {
  const at = (folder: string, name: string) => readFileSync(path.join(import.meta.dir, "../..", folder, name), "utf8");
  for (const name of ["sample-report.json", "sample-report-before.json"])
    expect(at("packages/verification/test", name)).toBe(at("evidence/verification-001", name));
});
