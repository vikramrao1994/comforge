import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Ledger } from "@comforge/ledger";
import { createMemoryLedger } from "@comforge/ledger";
import { DispatchError, type JobRecord, jobIdFor, type StoredRecord } from "../src/index.ts";
import { transition } from "../src/store.ts";
import { redact } from "../src/supervisor.ts";
import { config, DIGEST, ownerKey, rig, signedAuthorization } from "./harness.ts";

// Regression tests for the findings of the independent review of the dispatcher
// (docs/reports/dispatch-001.md#independent-review): each test names its finding.

const only = async (r: ReturnType<typeof rig>): Promise<JobRecord> => {
  const jobs = await r.store.list();
  expect(jobs.length).toBe(1);
  return jobs[0] as JobRecord;
};
const authorized = async (r: ReturnType<typeof rig>, over: Record<string, unknown> = {}) => {
  await r.dispatcher.scan({ record: true });
  const job = await only(r);
  await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST, ...over });
  return (await only(r)).operationId;
};
const refusal = async (p: Promise<unknown>): Promise<DispatchError> => {
  try {
    await p;
  } catch (error) {
    if (error instanceof DispatchError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};
const claimRunning = async (
  r: ReturnType<typeof rig>,
  jobId: string,
  extra: Partial<JobRecord> = {},
) => {
  const claimed = await r.store.claim(jobId, { global: 1, repository: 1, leaseSeconds: 60 });
  const token = claimed?.lease?.token as number;
  await r.store.update(jobId, (j) => transition(j, "preparing", "2026-12-15T10:00:01Z"), {
    lease: token,
  });
  await r.store.update(
    jobId,
    (j) => ({ ...transition(j, "running", "2026-12-15T10:00:02Z"), ...extra }),
    { lease: token },
  );
  return token;
};

describe("lifecycle review", () => {
  test("LC-1: a crash between creating a job and indexing it is repaired by the next discovery", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: false });
    const ledger = r.ledger;
    // Simulate the crash: the job exists, the index does not name it.
    const ref = await (async () => {
      await r.dispatcher.scan({ record: true });
      return only(r);
    })();
    await ledger.replace(
      "control",
      (await ledger.get("control"))?.version as number,
      {
        ...((await ledger.get("control")) as StoredRecord & { jobs: string[] }),
        version: ((await ledger.get("control"))?.version as number) + 1,
        jobs: [],
      } as StoredRecord,
    );
    expect(await r.store.list()).toEqual([]);
    await r.dispatcher
      .enqueue({
        schema: "comforge-dispatch-enqueue/v1",
        repository: "acme/widgets",
        kind: "initial",
        issue: 12,
      })
      .catch(() => {});
    expect((await only(r)).operationId).toBe(ref.operationId);
  });

  test("LC-2: an owner's cancel of a claimed job survives the holder's death", async () => {
    const r = rig();
    const jobId = await authorized(r);
    await r.store.claim(jobId, { global: 1, repository: 1, leaseSeconds: 60 });
    expect((await r.dispatcher.cancel(jobId)).cancelRequested).toBe(true);
    r.clock.now += 120_000;
    await r.dispatcher.reconcile();
    expect(await only(r)).toMatchObject({ state: "cancelled", reason: "cancelled-by-owner" });
    expect((await r.dispatcher.runOnce({ execute: true })).reason).toBe("empty");
    expect(r.world.spawned.filter((s) => s.args[0] === "-p")).toEqual([]);
  });

  test("LC-3: an unrecorded process is never assumed ended; the owner's --confirm resolves it", async () => {
    const r = rig();
    const jobId = await authorized(r);
    await claimRunning(r, jobId, {
      attempts: [
        {
          n: 1,
          agent: "claude-code",
          agentVersion: null,
          startedAt: "2026-12-15T10:00:02Z",
          endedAt: null,
          phase: "launching",
          process: null,
          exit: null,
          outcome: null,
          outputDigest: null,
          outputTail: null,
        },
      ],
    });
    r.clock.now += 120_000;
    expect(
      (await r.dispatcher.recover(jobId, { execute: false, terminate: false })).resolution,
    ).toBe("confirm-required");
    expect(
      (await refusal(r.dispatcher.recover(jobId, { execute: true, terminate: false }))).code,
    ).toBe("conflict");
    expect(
      (await r.dispatcher.recover(jobId, { execute: true, terminate: false, confirm: true })).state,
    ).toBe("blocked");
  });

  test("LC-3: an ambiguous delivery needs the lifecycle's recovery (or the owner's confirmation)", async () => {
    const r = rig();
    r.world.lifecycle.deliver = "throws";
    await authorized(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job.state).toBe("uncertain");
    expect(
      (await r.dispatcher.recover(job.operationId, { execute: false, terminate: false }))
        .resolution,
    ).toBe("confirm-required");
    // `comforge recover` published it: the dispatcher reads that and completes.
    (r.world.initiatives.get("ACME-101") as { stage: string }).stage = "published";
    expect(
      (await r.dispatcher.recover(job.operationId, { execute: true, terminate: false })).state,
    ).toBe("completed");
  });

  test("LC-4: cancel never bypasses recovery of an uncertain job", async () => {
    const r = rig();
    const jobId = await authorized(r);
    await claimRunning(r, jobId);
    r.clock.now += 120_000;
    await r.dispatcher.reconcile();
    // Never closed directly: its process is not known to have ended. The request is kept
    // and the reconciliation that follows honours it.
    const asked = await r.dispatcher.cancel(jobId);
    expect([asked.state, asked.cancelRequested]).toEqual(["uncertain", true]);
    expect((await only(r)).state).toBe("uncertain");
    const done = await r.dispatcher.recover(jobId, {
      execute: true,
      terminate: true,
      confirm: true,
    });
    expect(["cancelled", "uncertain"]).toContain(done.state);
  });

  test("LC-5: retention keeps failed (retriable) jobs indexed", async () => {
    const r = rig();
    r.world.agent.behaviour = "exit-1";
    await authorized(r);
    await r.dispatcher.runOnce({ execute: true });
    r.clock.now += 400 * 86_400_000;
    expect((await r.store.retain(30)).dropped).toBe(0);
    expect((await only(r)).state).toBe("failed");
  });

  test("LC-7: an uncertain job keeps its concurrency slot until recovery", async () => {
    const r = rig();
    r.world.issues.set(13, {
      open: true,
      digestMatches: true,
      ticket: "ACME-102",
      digest: "e".repeat(64),
    });
    r.world.discoverable.push({ repositoryId: 4242, kind: "initial", issue: 13 });
    await r.dispatcher.scan({ record: true });
    const [first, second] = await r.store.list();
    for (const j of [first, second] as JobRecord[])
      await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: j.candidate.specDigest });
    await claimRunning(r, (first as JobRecord).operationId);
    r.clock.now += 120_000;
    await r.dispatcher.reconcile();
    // The first job's agent may still run: the global limit of 1 holds the second back.
    expect(
      await r.store.claim((second as JobRecord).operationId, {
        global: 1,
        repository: 1,
        leaseSeconds: 60,
      }),
    ).toBeNull();
  });

  test("LC-8: a dispatcher shutdown during the run leaves a retriable job, not a cancelled one", async () => {
    const r = rig();
    r.world.agent.behaviour = "hang-until-abort";
    await authorized(r);
    const ac = new AbortController();
    r.world.agent.beforeExit = () => {
      setTimeout(() => ac.abort(), 10);
    };
    await r.dispatcher.runOnce({ execute: true, signal: ac.signal });
    expect(await only(r)).toMatchObject({ state: "failed", reason: "agent-cancelled" });
  });

  test("LC-9: one job held back does not stall the queue", async () => {
    const r = rig({
      config: config({ limits: { globalConcurrent: 2, perRepositoryConcurrent: 1 } }),
    });
    r.world.issues.set(13, {
      open: true,
      digestMatches: true,
      ticket: "ACME-102",
      digest: "e".repeat(64),
    });
    r.world.discoverable.push({ repositoryId: 4242, kind: "initial", issue: 13 });
    await r.dispatcher.scan({ record: true });
    for (const j of await r.store.list())
      await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: j.candidate.specDigest });
    // A stale slot entry of this same process for one job (a release that failed).
    const [first] = await r.store.list();
    const slots = (await r.ledger.get("slots")) as (StoredRecord & { holdings: unknown[] }) | null;
    const holdings = [
      {
        jobId: (first as JobRecord).operationId,
        repositoryId: 99,
        holder: "test-holder",
        at: "2026-12-15T09:00:00.000Z",
      },
    ];
    if (slots)
      await r.ledger.replace("slots", slots.version, {
        ...slots,
        version: slots.version + 1,
        holdings,
      } as StoredRecord);
    else
      await r.ledger.create({
        schema: "comforge-dispatch-slots/v1",
        operationId: "slots",
        version: 1,
        holdings,
      } as unknown as StoredRecord);
    r.clock.now += 3_600_000;
    expect((await r.dispatcher.runOnce({ execute: true })).ran).toBe(true);
  });

  test("LC-10: watch removes its wake listeners every cycle", async () => {
    const r = rig();
    const drain = new AbortController();
    let added = 0;
    let removed = 0;
    const sig = drain.signal;
    const add = sig.addEventListener.bind(sig);
    const remove = sig.removeEventListener.bind(sig);
    sig.addEventListener = ((...a: Parameters<typeof add>) => {
      added += 1;
      return add(...a);
    }) as typeof sig.addEventListener;
    sig.removeEventListener = ((...a: Parameters<typeof remove>) => {
      removed += 1;
      return remove(...a);
    }) as typeof sig.removeEventListener;
    await r.dispatcher.watch({
      drain: sig,
      abort: new AbortController().signal,
      maxCycles: 5,
      sleep: async () => {},
    });
    expect(removed).toBe(added);
  });

  test("LC-12: the same signed authorization again for the same job: refused as already carried, launches never reset", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const envelope = signedAuthorization(owner);
    await r.dispatcher.authorize({ jobId: job.operationId, envelope });
    expect(
      (await refusal(r.dispatcher.authorize({ jobId: job.operationId, envelope }))).detail.reason,
    ).toBe("authorization-replayed");
    // A crash after spending the nonce but before the write: the same authorization is accepted once.
    const second = signedAuthorization(owner);
    await r.store.useNonce(second.authorization.nonce, {
      jobId: job.operationId,
      authorizationId: second.authorization.authorizationId,
    });
    const j = await only(r);
    await r.store.update(j.operationId, (x) => ({ ...x, state: "failed" }));
    // The first grant is still live (unspent): replacing it is explicit since 0.5.0 (issue #175).
    expect(
      (await r.dispatcher.authorize({ jobId: job.operationId, envelope: second, replace: true }))
        .authorizationId,
    ).toBe(second.authorization.authorizationId);
    // Another job can never use that nonce.
    expect(
      await r.store.useNonce(second.authorization.nonce, {
        jobId: jobIdFor({ ...job.candidate, issue: 99 }),
        authorizationId: second.authorization.authorizationId,
      }),
    ).toBe(false);
  });
});

describe("security review", () => {
  test("SEC-3: an agent that changes the checkout's Git config or hooks stops the job before verify", async () => {
    const r = rig();
    const gitDir = path.join(r.world.root, "fake-git");
    mkdirSync(path.join(gitDir, "hooks"), { recursive: true });
    writeFileSync(path.join(gitDir, "config"), "[core]\n");
    r.world.gitDir = gitDir;
    r.world.tamperGit = true;
    await authorized(r);
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "blocked", reason: "checkout-tampered" });
    expect(r.world.calls.some((c) => c.startsWith("verify"))).toBe(false);
  });

  test("SEC-5: agent settings that differ from the base stop the job, before the launch or after the run", async () => {
    const before = rig();
    before.world.settingsChanged = [[".claude/settings.json"]];
    await authorized(before);
    await before.dispatcher.runOnce({ execute: true });
    expect(await only(before)).toMatchObject({
      state: "blocked",
      reason: "agent-settings-changed",
    });
    expect(before.world.spawned.filter((s) => s.args[0] === "-p")).toEqual([]);

    const after = rig();
    after.world.settingsChanged = [[], [".codex/config.toml"]];
    await authorized(after);
    await after.dispatcher.runOnce({ execute: true });
    expect(await only(after)).toMatchObject({ state: "blocked", reason: "agent-settings-changed" });
    expect(after.world.calls.some((c) => c.startsWith("verify"))).toBe(false);
  });

  test("SEC-6: the dispatcher's own credentials are masked in the captured output", async () => {
    const r = rig();
    await authorized(r);
    await r.dispatcher.runOnce({ execute: true });
    const launch = r.world.spawned.find((s) => s.args[0] === "-p");
    expect(launch?.redact).toEqual(
      expect.arrayContaining([r.env.GH_TOKEN, r.env.ANTHROPIC_API_KEY]),
    );
    expect(redact(`x ${r.env.COMFORGE_GRANT_KEY} y`, launch?.redact ?? [])).toBe("x [redacted] y");
  });
});

void createMemoryLedger;
void ({} as Ledger<StoredRecord>);
