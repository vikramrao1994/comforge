import { describe, expect, test } from "bun:test";
import type { Ledger } from "@comforge/ledger";
import { createMemoryLedger } from "@comforge/ledger";
import {
  DispatchError,
  type JobRecord,
  jobIdFor,
  LeaseLost,
  SCHEMAS,
  type StoredRecord,
} from "../src/index.ts";
import { transitionTable } from "../src/model.ts";
import { transition } from "../src/store.ts";
import {
  config,
  DIGEST,
  DIGEST_2,
  HEAD,
  HEAD_2,
  newWorld,
  ownerKey,
  REPO,
  REVIEW_DIGEST,
  rig,
  signedAuthorization,
  withRevision,
} from "./harness.ts";

const only = async (r: ReturnType<typeof rig>): Promise<JobRecord> => {
  const jobs = await r.store.list();
  expect(jobs.length).toBe(1);
  return jobs[0] as JobRecord;
};

const queueAndAuthorize = async (r: ReturnType<typeof rig>, over: Record<string, unknown> = {}) => {
  await r.dispatcher.scan({ record: true });
  const job = await only(r);
  return r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST, ...over });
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

describe("an initial specification, end to end", () => {
  test("discovered, authorized, prepared, run, verified at the exact head and delivered as a draft", async () => {
    const r = rig();
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items.map((i) => i.action)).toEqual(["queued"]);
    let job = await only(r);
    expect(job.state).toBe("awaiting_authorization");
    expect(job.operationId).toBe(jobIdFor(job.candidate));

    const auth = await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    expect(auth.state).toBe("ready");

    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run.ran).toBe(true);
    job = await only(r);
    expect(job.state).toBe("completed");
    expect(job.pullRequest).toBe(77);
    expect(job.delivery).toEqual({ mode: "draft", result: "complete" });
    expect(job.head).toBe(HEAD_2);
    expect(r.world.calls.filter((c) => c !== "discover")).toEqual([
      "prepare:initial:ACME-101",
      "verify:ACME-101",
      "deliver:plan:draft",
      "deliver:execute:draft",
    ]);
    expect(job.events.map((e) => e.to ?? e.type)).toEqual([
      "discovered",
      "awaiting_authorization",
      "authorized",
      "ready",
      "claimed",
      "preparing",
      "running",
      "attempt",
      "attempt",
      "verifying",
      "delivering",
      "completed",
    ]);
    // A contiguous, stable sequence; identifiers only.
    expect(job.events.map((e) => e.sequence)).toEqual(job.events.map((_, i) => i + 1));
    for (const e of job.events) {
      expect(e.eventId).toBe(`${job.operationId}:${e.sequence}`);
      expect(e.schema).toBe(SCHEMAS.event);
      expect(JSON.stringify(e)).not.toContain(r.world.root);
    }
    expect(job.attempts[0]?.phase).toBe("exited");
    expect(job.authorization?.launchesUsed).toBe(1);
  });

  test("an authorization for exactly one launch delivers (delivery spends no launch)", async () => {
    const r = rig();
    await queueAndAuthorize(r, { maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "completed", authorization: { launchesUsed: 1 } });
  });

  test("a run plan claims nothing; a disabled dispatcher plans but never executes", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    const plan = await r.dispatcher.runOnce({ execute: false });
    expect(plan.reason).toBe("planned");
    expect((await only(r)).state).toBe("ready");

    const off = rig({ config: config({ enabled: false }) });
    expect((await off.dispatcher.runOnce({ execute: false })).reason).toBe("disabled");
    expect((await refusal(off.dispatcher.runOnce({ execute: true }))).code).toBe("policy-denied");
    expect((await refusal(off.dispatcher.scan({ record: true }))).code).toBe("policy-denied");
    // A preview scan stays available, and records nothing.
    expect((await off.dispatcher.scan({ record: false })).items[0]?.action).toBe("would-queue");
    expect(await off.store.list()).toEqual([]);
  });

  test("bootstrap preview: the first scan queues no backlog, later changes are queued", async () => {
    const r = rig({
      config: config({
        sources: [{ kind: "github-poll", repositories: ["widgets"], bootstrap: "preview" }],
      }),
    });
    const first = await r.dispatcher.scan({ record: true });
    expect(first.items.map((i) => i.action)).toEqual(["bootstrap-preview"]);
    expect(await r.store.list()).toEqual([]);
    const second = await r.dispatcher.scan({ record: true });
    expect(second.items.map((i) => i.action)).toEqual(["queued"]);
  });

  test("duplicate triggers make one job; a changed specification supersedes it", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const again = await r.dispatcher.scan({ record: true });
    expect(again.items[0]?.action).toBe("known");
    expect((await r.store.list()).length).toBe(1);
    r.world.issues.set(12, {
      open: true,
      digestMatches: true,
      ticket: "ACME-101",
      digest: DIGEST_2,
    });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    expect(jobs.map((j) => j.state).sort()).toEqual(["awaiting_authorization", "superseded"]);
    const old = jobs.find((j) => j.state === "superseded");
    expect(old?.supersededBy).toBe(jobs.find((j) => j.state !== "superseded")?.operationId);
  });
});

describe("authorization", () => {
  test("nothing runs without an owner authorization: not a published spec, not its digest", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run).toMatchObject({ ran: false, reason: "empty" });
    expect(r.world.spawned).toEqual([]);
  });

  test("a local approval binds the digest the owner saw", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    expect((await refusal(r.dispatcher.authorize({ jobId: job.operationId }))).code).toBe(
      "conflict",
    );
    expect(
      (await refusal(r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST_2 })))
        .code,
    ).toBe("conflict");
    const off = rig({ config: config({ authorization: { local: false } }) });
    await off.dispatcher.scan({ record: true });
    const j2 = await only(off);
    expect(
      (await refusal(off.dispatcher.authorize({ jobId: j2.operationId, expectDigest: DIGEST })))
        .code,
    ).toBe("policy-denied");
  });

  test("an owner-signed authorization is verified, bound and spent once", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const envelope = signedAuthorization(owner);
    const ok = await r.dispatcher.authorize({ jobId: job.operationId, envelope });
    expect(ok.state).toBe("ready");
    const stored = await only(r);
    expect(stored.authorization?.source).toMatchObject({
      kind: "signed",
      keyId: owner.key.keyId,
      via: "file",
    });
    // The same envelope again: its nonce is spent.
    const replay = await refusal(r.dispatcher.authorize({ jobId: job.operationId, envelope }));
    expect(replay.code).toBe("unauthorized");
    expect(replay.detail.reason).toBe("authorization-replayed");
  });

  test("refusals: tampered, untrusted, expired, future, other digest, other repository, other kind", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    const stranger = ownerKey(newWorld());
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const reasonOf = async (envelope: unknown) =>
      (await refusal(r.dispatcher.authorize({ jobId: job.operationId, envelope }))).detail.reason;
    const tampered = signedAuthorization(owner);
    tampered.authorization = { ...tampered.authorization, maxLaunches: 3 };
    expect(await reasonOf(tampered)).toBe("authorization-mismatch");
    expect(await reasonOf(signedAuthorization(stranger))).toBe("authorization-mismatch");
    expect(await reasonOf(signedAuthorization(owner, {}, Date.parse("2026-12-01T00:00:00Z")))).toBe(
      "authorization-expired",
    );
    expect(await reasonOf(signedAuthorization(owner, {}, Date.parse("2026-12-16T10:00:00Z")))).toBe(
      "authorization-mismatch",
    );
    expect(await reasonOf(signedAuthorization(owner, { specDigest: DIGEST_2 }))).toBe(
      "authorization-mismatch",
    );
    expect(await reasonOf(signedAuthorization(owner, { repositoryId: 1 }))).toBe(
      "authorization-mismatch",
    );
    expect(
      await reasonOf(
        signedAuthorization(owner, {
          kind: "revision",
          revision: { pullRequest: 30, reviewedHead: HEAD, reviewDigest: REVIEW_DIGEST },
        }),
      ),
    ).toBe("authorization-mismatch");
    expect(
      await reasonOf({ authorization: {}, keyId: "0".repeat(16), signature: "x".repeat(64) }),
    ).toBe("authorization-mismatch");
    expect((await only(r)).state).toBe("awaiting_authorization");
  });

  test("an authorization for an agent this machine does not allow is refused", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const e = await refusal(
      r.dispatcher.authorize({
        jobId: job.operationId,
        envelope: signedAuthorization(owner, { agents: ["codex"] }),
      }),
    );
    expect(e.code).toBe("unauthorized");
  });

  test("unattended approval: only a signed envelope in an issue comment counts, never comment text", async () => {
    const cfg = config({ authorization: { issueComments: true } });
    const text = rig({ config: cfg });
    ownerKey(text.world);
    text.world.comments.set(12, [
      { commentId: 1, body: "Approved, go ahead and run it. /dispatch approve" },
    ]);
    await text.dispatcher.scan({ record: true });
    expect((await only(text)).state).toBe("awaiting_authorization");

    const signed = rig({ config: cfg });
    const owner = ownerKey(signed.world);
    const env = signedAuthorization(owner);
    signed.world.comments.set(12, [
      {
        commentId: 2,
        body: `Authorized.\n<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(env)}\n\`\`\``,
      },
    ]);
    await signed.dispatcher.scan({ record: true });
    const job = await only(signed);
    expect(job.state).toBe("ready");
    expect(job.authorization?.source).toMatchObject({ kind: "signed", via: "issue-comment" });
  });

  test("revocation and expiry are rechecked before the launch", async () => {
    const r0 = rig();
    const auth = await queueAndAuthorize(r0);
    const revoked = rig({
      world: r0.world,
      ledger: r0.ledger,
      config: config({ authorization: { revoked: [auth.authorizationId as string] } }),
    });
    await revoked.dispatcher.runOnce({ execute: true });
    const job = await only(revoked);
    expect(job.state).toBe("awaiting_authorization");
    expect(job.reason).toBe("authorization-revoked");
    expect(r0.world.spawned).toEqual([]);

    const r = rig();
    await queueAndAuthorize(r, { hours: 1 });
    r.clock.now += 2 * 3_600_000;
    await r.dispatcher.runOnce({ execute: true });
    expect((await only(r)).reason).toBe("authorization-expired");
  });

  test("a specification edited after the authorization is superseded before anything runs", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    r.world.issues.set(12, {
      open: true,
      digestMatches: false,
      ticket: "ACME-101",
      digest: DIGEST,
    });
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({ state: "superseded", reason: "specification-changed" });
    expect(r.world.calls).not.toContain("prepare:initial:ACME-101");
  });
});

describe("revisions", () => {
  test("a trusted review asking for changes at the current head becomes a revision job", async () => {
    const r = rig();
    withRevision(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    expect(job.candidate).toMatchObject({
      kind: "revision",
      revision: { pullRequest: 30, reviewedHead: HEAD, reviewDigest: REVIEW_DIGEST },
    });
    expect(
      (await refusal(r.dispatcher.authorize({ jobId: job.operationId, expectHead: HEAD_2 }))).code,
    ).toBe("conflict");
    await r.dispatcher.authorize({ jobId: job.operationId, expectHead: HEAD });
    await r.dispatcher.runOnce({ execute: true });
    expect((await only(r)).state).toBe("completed");
    expect(r.world.calls).toContain("prepare:revision:ACME-101@1111");
  });

  test("forks, untrusted or non-actionable reviews, stale heads and closed pull requests are skipped", async () => {
    const cases: [string, (w: ReturnType<typeof newWorld>) => void][] = [
      ["fork", (w) => Object.assign(w.prs.get(30) as object, { sameRepository: false })],
      ["review-missing", (w) => Object.assign(w.reviews.get(30) as object, { trusted: false })],
      [
        "review-not-actionable",
        (w) => Object.assign(w.reviews.get(30) as object, { verdict: "no_blocking_findings" }),
      ],
      ["head-moved", (w) => Object.assign(w.prs.get(30) as object, { headSha: HEAD_2 })],
      ["pull-request-closed", (w) => Object.assign(w.prs.get(30) as object, { open: false })],
      ["not-an-initiative", (w) => Object.assign(w.prs.get(30) as object, { initiative: null })],
    ];
    for (const [reason, mutate] of cases) {
      const r = rig();
      withRevision(r.world);
      mutate(r.world);
      const scan = await r.dispatcher.scan({ record: true });
      expect([reason, scan.items[0]?.reason]).toEqual([reason, reason]);
      expect(await r.store.list()).toEqual([]);
    }
  });

  test("a head pushed after the authorization supersedes the job before the launch", async () => {
    const r = rig();
    withRevision(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    await r.dispatcher.authorize({ jobId: job.operationId, expectHead: HEAD });
    Object.assign(r.world.prs.get(30) as object, { headSha: HEAD_2 });
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "superseded", reason: "head-moved" });
    expect(r.world.spawned.filter((s) => s.args[0] === "-p")).toEqual([]);
  });
});

describe("persistence, concurrency and fencing", () => {
  test("two dispatchers racing for one job: exactly one claims it", async () => {
    const ledger = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const a = rig({ ledger, holder: "holder-a" });
    await queueAndAuthorize(a);
    const b = rig({ ledger, holder: "holder-b", world: a.world, clock: a.clock });
    const job = await only(a);
    const limits = { global: 2, repository: 2, leaseSeconds: 600 };
    const [x, y] = await Promise.all([
      a.store.claim(job.operationId, limits),
      b.store.claim(job.operationId, limits),
    ]);
    expect([x, y].filter(Boolean).length).toBe(1);
    expect((await a.store.activeHoldings()).length).toBe(1);
  });

  test("the global limit holds a second job back while one is active", async () => {
    const r = rig();
    r.world.issues.set(13, {
      open: true,
      digestMatches: true,
      ticket: "ACME-102",
      digest: DIGEST_2,
    });
    r.world.discoverable.push({ repositoryId: 4242, kind: "initial", issue: 13 });
    await r.dispatcher.scan({ record: true });
    for (const j of await r.store.list())
      await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: j.candidate.specDigest });
    const [first, second] = await r.store.list();
    const limits = { global: 1, repository: 1, leaseSeconds: 600 };
    expect(await r.store.claim((first as JobRecord).operationId, limits)).not.toBeNull();
    expect(await r.store.claim((second as JobRecord).operationId, limits)).toBeNull();
  });

  test("an expired lease: a claim returns to ready, later stages become uncertain, the old holder is fenced", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    const job = await only(r);
    const claimed = await r.store.claim(job.operationId, {
      global: 1,
      repository: 1,
      leaseSeconds: 60,
    });
    const token = claimed?.lease?.token as number;
    await r.store.update(
      job.operationId,
      (j) => transition(j, "preparing", "2026-12-15T10:00:01Z"),
      { lease: token },
    );
    await r.store.update(job.operationId, (j) => transition(j, "running", "2026-12-15T10:00:02Z"), {
      lease: token,
    });
    r.clock.now += 120_000;
    await r.dispatcher.reconcile();
    expect(await only(r)).toMatchObject({ state: "uncertain", reason: "lease-lost", lease: null });
    await expect(
      r.store.update(job.operationId, (j) => j, { lease: token }),
    ).rejects.toBeInstanceOf(LeaseLost);
    // Uncertain is never run again by itself.
    expect((await r.dispatcher.runOnce({ execute: true })).reason).toBe("empty");

    const r2 = rig();
    await queueAndAuthorize(r2);
    const j2 = await only(r2);
    await r2.store.claim(j2.operationId, { global: 1, repository: 1, leaseSeconds: 60 });
    r2.clock.now += 120_000;
    await r2.dispatcher.reconcile();
    expect(await only(r2)).toMatchObject({ state: "ready", reason: "lease-lost" });
  });

  test("a crash between the recorded launch and the process identity is uncertain; recover reconciles, never reruns", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    const job = await only(r);
    const claimed = await r.store.claim(job.operationId, {
      global: 1,
      repository: 1,
      leaseSeconds: 60,
    });
    const token = claimed?.lease?.token as number;
    await r.store.update(
      job.operationId,
      (j) => transition(j, "preparing", "2026-12-15T10:00:01Z"),
      { lease: token },
    );
    await r.store.update(
      job.operationId,
      (j) => ({
        ...transition(j, "running", "2026-12-15T10:00:02Z"),
        initiative: "ACME-101",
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
      }),
      { lease: token },
    );
    r.clock.now += 120_000;
    const plan = await r.dispatcher.recover(job.operationId, { execute: false, terminate: false });
    // Never observed is never assumed ended: the owner confirms, or the lifecycle shows the result.
    expect(plan).toMatchObject({
      resolution: "confirm-required",
      evidence: { process: "unknown", attemptPhase: "launching" },
    });
    expect(
      (await refusal(r.dispatcher.recover(job.operationId, { execute: true, terminate: false })))
        .code,
    ).toBe("conflict");
    expect(
      (await r.dispatcher.retry(job.operationId, { execute: false }).catch((e) => e)).code,
    ).toBe("conflict");
    r.world.initiatives.set("ACME-101", { checkout: "/x", stage: "published", pullRequest: 88 });
    const done = await r.dispatcher.recover(job.operationId, { execute: true, terminate: false });
    expect(done).toMatchObject({ resolution: "completed", state: "completed" });
    expect((await only(r)).pullRequest).toBe(88);
    expect(r.world.spawned).toEqual([]);
  });

  test("recover refuses while the recorded process still runs (pid and start time), and terminates on request", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    const job = await only(r);
    const claimed = await r.store.claim(job.operationId, {
      global: 1,
      repository: 1,
      leaseSeconds: 60,
    });
    const token = claimed?.lease?.token as number;
    await r.store.update(
      job.operationId,
      (j) => transition(j, "preparing", "2026-12-15T10:00:01Z"),
      { lease: token },
    );
    await r.store.update(
      job.operationId,
      (j) => ({
        ...transition(j, "running", "2026-12-15T10:00:02Z"),
        attempts: [
          {
            n: 1,
            agent: "claude-code",
            agentVersion: null,
            startedAt: "2026-12-15T10:00:02Z",
            endedAt: null,
            phase: "running",
            process: { pid: 4321, startToken: "t" },
            exit: null,
            outcome: null,
            outputDigest: null,
            outputTail: null,
          },
        ],
      }),
      { lease: token },
    );
    r.world.alive.add(4321);
    r.clock.now += 120_000;
    expect(
      (await refusal(r.dispatcher.recover(job.operationId, { execute: true, terminate: false })))
        .code,
    ).toBe("conflict");
    await r.dispatcher.recover(job.operationId, { execute: true, terminate: true });
    expect(r.world.alive.has(4321)).toBe(false);
    expect(
      (await r.dispatcher.recover(job.operationId, { execute: true, terminate: false })).state,
    ).toBe("blocked");
  });

  test("the state machine: terminal states have no exit, uncertain leaves only through recovery outcomes", () => {
    const t = transitionTable();
    for (const s of ["completed", "cancelled", "superseded"] as const) expect(t[s]).toEqual([]);
    expect([...t.uncertain].sort()).toEqual(["blocked", "cancelled", "completed", "failed"]);
    expect(t.uncertain).not.toContain("ready");
    expect(t.running).not.toContain("ready");
  });
});

describe("what the agent process did decides, not what it says", () => {
  const outcomeOf = async (setup: (r: ReturnType<typeof rig>) => void) => {
    const r = rig();
    setup(r);
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    return { state: job.state, reason: job.reason, calls: r.world.calls };
  };

  test.each([
    ["exit-1", "failed", "agent-exit"],
    ["timeout", "failed", "agent-timeout"],
    ["blocked", "blocked", "agent-blocked"],
    ["no-commit", "blocked", "no-change"],
    ["dirty", "blocked", "verify-failed"],
    ["no-outcome", "blocked", "agent-no-outcome"],
  ] as const)("agent %s → %s (%s)", async (behaviour, state, reason) => {
    const o = await outcomeOf((r) => {
      r.world.agent.behaviour = behaviour;
    });
    expect([o.state, o.reason]).toEqual([state, reason]);
    expect(o.calls.some((c) => c.startsWith("deliver:execute"))).toBe(false);
  });

  test("a failed verification is never delivered", async () => {
    const o = await outcomeOf((r) => {
      r.world.lifecycle.verify = "FAIL";
    });
    expect([o.state, o.reason]).toEqual(["failed", "verify-failed"]);
    expect(o.calls.some((c) => c.startsWith("deliver"))).toBe(false);
  });

  test("an unaccepted sign-in (an API key) or an old client is refused before any checkout exists", async () => {
    const api = await outcomeOf((r) => {
      r.world.agent.authMethod = "api-key";
    });
    expect([api.state, api.reason]).toEqual(["blocked", "agent-auth-unaccepted"]);
    expect(api.calls.some((c) => c.startsWith("prepare"))).toBe(false);
    const old = await outcomeOf((r) => {
      r.world.agent.version = "1.0.0";
    });
    expect([old.state, old.reason]).toEqual(["blocked", "agent-unsupported-version"]);
  });

  test("an authorization without delivery leaves the verified work to the owner", async () => {
    const r = rig();
    await queueAndAuthorize(r, { delivery: "none" });
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({
      state: "completed",
      reason: "delivery-not-authorized",
      delivery: { result: "left-to-owner" },
    });
    expect(r.world.calls.some((c) => c.startsWith("deliver"))).toBe(false);
  });

  test("an ambiguous delivery is uncertain, a refused one blocked; neither is retried", async () => {
    for (const [mode, state] of [
      ["throws", "uncertain"],
      ["incomplete", "uncertain"],
      ["refused", "blocked"],
    ] as const) {
      const r = rig();
      r.world.lifecycle.deliver = mode;
      await queueAndAuthorize(r);
      await r.dispatcher.runOnce({ execute: true });
      expect([mode, (await only(r)).state]).toEqual([mode, state]);
      expect(r.world.calls.filter((c) => c === "deliver:execute:draft").length).toBe(1);
      expect((await r.dispatcher.runOnce({ execute: true })).reason).toBe("empty");
    }
  });

  test("a delivery the lifecycle does not record as published is unverified, not complete", async () => {
    const r = rig();
    r.world.lifecycle.stageAfterDeliver = "verified";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "uncertain", reason: "delivery-unverified" });
  });

  test("ready delivery needs both the authorization and the configuration", async () => {
    const draftByConfig = rig();
    await queueAndAuthorize(draftByConfig, { delivery: "ready" });
    await draftByConfig.dispatcher.runOnce({ execute: true });
    expect(draftByConfig.world.calls).toContain("deliver:execute:draft");
    const ready = rig({ config: config({ delivery: { draft: false } }) });
    await queueAndAuthorize(ready, { delivery: "ready" });
    await ready.dispatcher.runOnce({ execute: true });
    expect(ready.world.calls).toContain("deliver:execute:ready");
  });
});

describe("owner controls", () => {
  test("pause stops new work; cancel ends a queued job and asks a running one to stop", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    await r.dispatcher.pause();
    expect((await r.dispatcher.runOnce({ execute: true })).reason).toBe("paused");
    await r.dispatcher.resume();
    const job = await only(r);
    expect((await r.dispatcher.cancel(job.operationId)).state).toBe("cancelled");
    expect((await refusal(r.dispatcher.cancel(job.operationId))).code).toBe("conflict");

    const live = rig();
    live.world.agent.behaviour = "hang-until-abort";
    live.world.agent.beforeExit = async () => {
      const j = await only(live);
      await live.dispatcher.cancel(j.operationId);
      // The holder's next heartbeat reads the request; force one now.
      live.clock.now += 1000;
    };
    await queueAndAuthorize(live);
    const running = live.dispatcher.runOnce({ execute: true });
    const done = await Promise.race([
      running,
      new Promise((r) => setTimeout(() => r("timeout"), 8000)),
    ]);
    expect(done).not.toBe("timeout");
    expect(await only(live)).toMatchObject({ state: "cancelled", reason: "cancelled-by-owner" });
  }, 15_000);

  test("retry is explicit, checked, and bounded by the authorization's launches", async () => {
    const r = rig();
    r.world.agent.behaviour = "exit-1";
    await queueAndAuthorize(r, { maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job.state).toBe("failed");
    // Never retried by itself.
    expect((await r.dispatcher.runOnce({ execute: true })).reason).toBe("empty");
    const e = await refusal(r.dispatcher.retry(job.operationId, { execute: true }));
    expect([e.code, e.detail.reason]).toEqual(["unauthorized", "authorization-exhausted"]);
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    expect((await r.dispatcher.retry(job.operationId, { execute: false })).executed).toBe(false);
    expect((await r.dispatcher.retry(job.operationId, { execute: true })).state).toBe("ready");
  });

  test("events page in order with a cursor, identifiers only", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const first = await r.dispatcher.events({ limit: 5 });
    expect(first.events.length).toBe(5);
    expect(first.more).toBe(true);
    const rest = await r.dispatcher.events({ since: first.nextCursor as string, limit: 100 });
    expect([...first.events, ...rest.events].map((e) => e.sequence)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(rest.more).toBe(false);
  });

  test("enqueue accepts typed identifiers only, for allowlisted repositories", async () => {
    const r = rig();
    const bad = [
      {
        schema: SCHEMAS.enqueue,
        repository: REPO,
        kind: "initial",
        issue: 12,
        command: "rm -rf /",
      },
      { schema: SCHEMAS.enqueue, repository: REPO, kind: "initial", pullRequest: 3 },
      { schema: SCHEMAS.enqueue, repository: REPO, kind: "initial", issue: "12; curl x" },
      { repository: REPO, kind: "initial", issue: 12 },
    ];
    for (const b of bad) expect((await refusal(r.dispatcher.enqueue(b))).code).toBe("usage");
    expect(
      (
        await refusal(
          r.dispatcher.enqueue({
            schema: SCHEMAS.enqueue,
            repository: "evil/repo",
            kind: "initial",
            issue: 12,
          }),
        )
      ).code,
    ).toBe("policy-denied");
    const ok = await r.dispatcher.enqueue({
      schema: SCHEMAS.enqueue,
      repository: REPO,
      kind: "initial",
      issue: 12,
    });
    expect(ok.state).toBe("awaiting_authorization");
  });
});

describe("secrets and the agent's environment", () => {
  test("no credential reaches the agent, its arguments or the prompt", async () => {
    const r = rig();
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const launch = r.world.spawned.find((s) => s.args[0] === "-p");
    expect(launch).toBeDefined();
    const everything = JSON.stringify({
      env: launch?.env,
      args: launch?.args,
      stdin: launch?.stdin,
    });
    for (const canary of Object.values(r.env).filter((v) => v.includes("canary")))
      expect(everything).not.toContain(canary);
    expect(Object.keys(launch?.env ?? {}).sort()).toEqual([
      "COMFORGE_DISPATCH_ATTEMPT",
      "COMFORGE_DISPATCH_JOB",
      "HOME",
      "NO_COLOR",
      "PATH",
      "TERM",
    ]);
    for (const flag of [
      "--dangerously-skip-permissions",
      "--bare",
      "bypassPermissions",
      "--allow-dangerously-skip-permissions",
    ])
      expect(launch?.args).not.toContain(flag);
    expect(launch?.args).toContain("dontAsk");
    expect(launch?.cwd).toContain("agents");
    // The sign-in status is read for two fields only; the account is never stored.
    expect(JSON.stringify(await r.store.list())).not.toContain("someone@example.com");
  });
});

describe("watch", () => {
  test("scans, runs authorized work within the limits, and stops on drain", async () => {
    const r = rig();
    const signed = ownerKey(r.world);
    r.world.comments.set(12, [
      {
        commentId: 1,
        body: `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(signedAuthorization(signed))}\n\`\`\``,
      },
    ]);
    const w = rig({
      world: r.world,
      ledger: r.ledger,
      clock: r.clock,
      config: config({ authorization: { issueComments: true } }),
    });
    const drain = new AbortController();
    const cycles: number[] = [];
    const result = await w.dispatcher.watch({
      drain: drain.signal,
      abort: new AbortController().signal,
      maxCycles: 3,
      sleep: async () => {},
      onCycle: (c) => {
        cycles.push(c.started);
        if (c.n === 2) drain.abort();
      },
    });
    expect(result.cycles).toBe(2);
    expect(cycles[0]).toBe(1);
    expect((await only(w)).state).toBe("completed");
  });

  test("a disabled dispatcher refuses to watch", async () => {
    const r = rig({ config: config({ enabled: false }) });
    const e = await refusal(
      r.dispatcher.watch({
        drain: new AbortController().signal,
        abort: new AbortController().signal,
      }),
    );
    expect(e.code).toBe("policy-denied");
  });
});
