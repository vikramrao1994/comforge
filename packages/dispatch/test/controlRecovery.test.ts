import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto";
import { keyIdFor } from "@comforge/core";
import { createMemoryLedger, type Ledger } from "@comforge/ledger";
import {
  type Command,
  type CommandAction,
  commandSigningBytes,
  controlComment,
  type JobRecord,
  MAX_CONTROL_ISSUES,
  SCHEMAS,
  type StoredRecord,
} from "../src/index.ts";
import {
  config,
  crashingLedger,
  DIGEST,
  newWorld,
  REPO,
  REPO_ID,
  rig,
  signedAuthorization,
  type World,
} from "./harness.ts";

// R1 and R2 of the revision: a verified command can never silently disappear or apply twice
// (process death at every boundary, concurrent pollers, a comment deleted after reservation,
// a nonce reused with another payload, a revocation written by another poller, delivery in
// flight); and control polling is fair and bounded (more open issues than one poll reads, more
// than 200 comments, watermarks, failed reads, restarts). Deterministic doubles throughout.

const T0 = Date.parse("2026-12-15T10:00:00Z");
type Signer = { key: { keyId: string; publicKeyPem: string }; privateKey: KeyObject };

function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

function cfg(
  owner: Signer,
  over: { authorization?: Record<string, unknown>; limits?: Record<string, unknown> } = {},
) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        signers: { keys: [owner.key] },
      },
    },
    authorization: { issueComments: true, commands: true, ...over.authorization },
    ...(over.limits ? { limits: over.limits } : {}),
  });
}

function command(
  owner: Signer,
  action: CommandAction,
  jobId: string,
  authorizationId: string,
  over: Partial<Command> = {},
) {
  const c: Command = {
    schema: SCHEMAS.command,
    commandId: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    action,
    repository: REPO,
    repositoryId: REPO_ID,
    jobId,
    authorizationId,
    issuedAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 3_600_000).toISOString(),
    ...over,
  };
  return {
    command: c,
    keyId: owner.key.keyId,
    signature: sign(null, commandSigningBytes(c), owner.privateKey).toString("base64url"),
  };
}

let stamp = 0;
const post = (world: World, issue: number, body: string) => {
  const list = world.comments.get(issue) ?? [];
  stamp += 1;
  list.push({
    commentId: 1000 + stamp,
    body,
    updatedAt: new Date(T0 + stamp * 1000).toISOString(),
  });
  world.comments.set(issue, list);
};
const commentOf = (env: unknown) => controlComment(env as never).body;

/** One repository, one specification, one job authorized locally (ready). */
async function readyJob(
  over: { ledger?: Ledger<StoredRecord>; world?: World; owner?: Signer; launches?: number } = {},
) {
  const owner = over.owner ?? signer();
  const r = rig({
    config: cfg(owner, over.launches ? { limits: { maxAttempts: 5 } } : {}),
    ...(over.world ? { world: over.world } : {}),
    ...(over.ledger ? { ledger: over.ledger } : {}),
  });
  await r.dispatcher.scan({ record: true });
  const [job] = await r.store.list();
  const a = await r.dispatcher.authorize({
    jobId: (job as JobRecord).operationId,
    expectDigest: DIGEST,
    ...(over.launches ? { maxLaunches: over.launches } : {}),
  });
  return { r, owner, jobId: a.jobId, authorizationId: a.authorizationId as string };
}

const restart = (r: ReturnType<typeof rig>, owner: Signer, ledger: Ledger<StoredRecord>) =>
  rig({ world: r.world, config: cfg(owner), ledger, clock: r.clock });

describe("R1: a verified command survives process death at every boundary", () => {
  const boundaries: [string, (rec: StoredRecord) => boolean][] = [
    // Reserved in the journal, nonce not yet spent.
    [
      "after the reservation",
      (rec) =>
        (rec as JobRecord).schema === SCHEMAS.job &&
        ((rec as JobRecord).controlPending ?? []).length > 0,
    ],
    // Nonce spent, effect not yet written.
    [
      "after the nonce is spent",
      (rec) =>
        String((rec as { operationId?: string }).operationId).startsWith("nonce-") &&
        typeof (rec as { value?: { commandId?: unknown } }).value?.commandId === "string",
    ],
  ];
  for (const action of ["revoke", "cancel"] as const)
    for (const [where, when] of boundaries)
      test(`${action}: killed ${where}, the comment then deleted: applied after the restart`, async () => {
        const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
        const { r, owner, jobId, authorizationId } = await readyJob({ ledger: inner });
        const crashing = crashingLedger(inner, when);
        const dying = rig({ world: r.world, config: cfg(owner), ledger: crashing, clock: r.clock });
        post(r.world, 12, commentOf(command(owner, action, jobId, authorizationId)));
        await dying.dispatcher.scan({ record: true }).catch(() => {});
        expect(crashing.dead).toBe(true);
        // The comment is gone (deleted, or hidden): only the journal still knows the command.
        r.world.comments.set(12, []);
        const back = restart(r, owner, inner);
        const scan = await back.dispatcher.scan({ record: true });
        expect(scan.controls).toEqual([
          expect.objectContaining({ action, outcome: "applied", jobId }),
        ]);
        const job = (await back.store.get(jobId)) as JobRecord;
        expect(job.controlPending).toEqual([]);
        expect(job.state).toBe(action === "cancel" ? "cancelled" : "awaiting_authorization");
        // Read again later: nothing more happens.
        expect((await back.dispatcher.scan({ record: true })).controls).toEqual([]);
      });

  test("killed after the effect: the record is in the same write, so nothing repeats", async () => {
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, owner, jobId, authorizationId } = await readyJob({ ledger: inner });
    r.world.agent.script = ["exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    const crashing = crashingLedger(
      inner,
      (rec) => ((rec as JobRecord).controlHistory ?? []).length > 0,
    );
    const dying = rig({ world: r.world, config: cfg(owner), ledger: crashing, clock: r.clock });
    post(r.world, 12, commentOf(command(owner, "retry", jobId, authorizationId)));
    await dying.dispatcher.scan({ record: true }).catch(() => {});
    const back = restart(r, owner, inner);
    expect((await back.store.get(jobId))?.state).toBe("ready");
    expect((await back.dispatcher.scan({ record: true })).controls).toEqual([]);
    expect((await back.store.get(jobId))?.controlLog?.map((l) => l.outcome)).toEqual(["applied"]);
  });

  test("two pollers settling the same retry, with the job failing again in between: one re-queue", async () => {
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, owner, jobId, authorizationId } = await readyJob({ ledger: inner });
    r.world.agent.script = ["exit-1", "exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    post(r.world, 12, commentOf(command(owner, "retry", jobId, authorizationId)));
    const other = restart(r, owner, inner);
    const [a, b] = await Promise.all([
      r.dispatcher.scan({ record: true }),
      other.dispatcher.scan({ record: true }),
    ]);
    const applied = [...a.controls, ...b.controls].filter((c) => c.outcome === "applied");
    expect(applied.length).toBe(1);
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(jobId))?.state).toBe("failed");
    // A third poller, after the job failed again, reads the same comment: no second re-queue.
    const third = restart(r, owner, inner);
    expect((await third.dispatcher.scan({ record: true })).controls).toEqual([]);
    expect((await r.store.get(jobId))?.state).toBe("failed");
    expect(r.world.launchedAgents.length).toBe(2);
  });

  test("a poller that settles a retry another poller already applied, after the job failed again, re-queues nothing", async () => {
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, owner, jobId, authorizationId } = await readyJob({ ledger: inner, launches: 3 });
    r.world.agent.script = ["exit-1", "exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    let hooked = false;
    const wide = cfg(owner, { limits: { maxAttempts: 5 } });
    const other = rig({ world: r.world, config: wide, ledger: inner, clock: r.clock });
    // Poller A's ledger: right after A reserves the retry, poller B resumes it from the journal
    // and applies it, and the job runs and fails again, all before A goes on to settle it.
    const interleaved = {
      ...inner,
      get: (id: string) => inner.get(id),
      create: (rec: StoredRecord) => inner.create(rec),
      async replace(id: string, version: number, rec: StoredRecord) {
        const ok = await inner.replace(id, version, rec);
        const pending = ((rec as JobRecord).controlPending ?? []).some((p) => p.action === "retry");
        if (ok && pending && !hooked) {
          hooked = true;
          await other.dispatcher.scan({ record: true });
          await other.dispatcher.runOnce({ execute: true });
        }
        return ok;
      },
    } as unknown as Ledger<StoredRecord>;
    const a = rig({ world: r.world, config: wide, ledger: interleaved, clock: r.clock });
    post(r.world, 12, commentOf(command(owner, "retry", jobId, authorizationId)));
    await a.dispatcher.scan({ record: true });
    expect(hooked).toBe(true);
    const job = (await r.store.get(jobId)) as JobRecord;
    expect(job.state).toBe("failed");
    expect(job.controlLog?.map((l) => l.outcome)).toEqual(["applied"]);
    expect(r.world.launchedAgents.length).toBe(2);
  });

  test("a nonce reused with another payload is refused as a replay", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob();
    const first = command(owner, "revoke", jobId, authorizationId);
    post(r.world, 12, commentOf(first));
    await r.dispatcher.scan({ record: true });
    post(
      r.world,
      12,
      commentOf(command(owner, "cancel", jobId, authorizationId, { nonce: first.command.nonce })),
    );
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([
      expect.objectContaining({
        action: "cancel",
        outcome: "refused",
        reason: "authorization-replayed",
      }),
    ]);
    expect((await r.store.get(jobId))?.state).toBe("awaiting_authorization");
  });

  test("a revoke written by another poller while the agent runs stops the delivery", async () => {
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, owner, jobId, authorizationId } = await readyJob({ ledger: inner });
    r.world.agent.beforeExit = async () => {
      post(r.world, 12, commentOf(command(owner, "revoke", jobId, authorizationId)));
      await restart(r, owner, inner).dispatcher.scan({ record: true });
    };
    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run.job?.state).toBe("blocked");
    expect((await r.store.get(jobId))?.reason).toBe("authorization-revoked");
    expect(r.world.calls.filter((c) => c.startsWith("deliver:execute"))).toEqual([]);
  });

  test("a signer key revoked after acceptance stops the launch", async () => {
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const owner = signer();
    const r = rig({ config: cfg(owner), ledger: inner });
    await r.dispatcher.scan({ record: true });
    post(
      r.world,
      12,
      `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(signedAuthorization(owner))}\n\`\`\``,
    );
    await r.dispatcher.scan({ record: true });
    const rotated = rig({
      world: r.world,
      ledger: inner,
      clock: r.clock,
      config: cfg(owner, { authorization: { revokedKeys: [owner.key.keyId] } }),
    });
    const run = await rotated.dispatcher.runOnce({ execute: true });
    expect([run.job?.state, (await rotated.store.list())[0]?.reason]).toEqual([
      "blocked",
      "authorization-revoked",
    ]);
    expect(r.world.launchedAgents).toEqual([]);
  });

  test("a cancel during a delivery in flight is reported as requested; the delivery's outcome stands", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob();
    r.world.onDeliver = async () => {
      post(r.world, 12, commentOf(command(owner, "cancel", jobId, authorizationId)));
      const scan = await r.dispatcher.scan({ record: true });
      expect(scan.controls[0]).toMatchObject({ action: "cancel", outcome: "requested" });
    };
    const run = await r.dispatcher.runOnce({ execute: true });
    // The pull request was already being opened: the job completes and says so.
    expect(run.job?.state).toBe("completed");
    const job = (await r.store.get(jobId)) as JobRecord;
    // Requested while the delivery ran, then recorded as too late once it had happened.
    expect(job.controlLog?.map((l) => [l.action, l.outcome])).toEqual([
      ["cancel", "requested"],
      ["cancel", "too-late"],
    ]);
    expect(job.events.some((e) => e.detail?.cancel === "too-late")).toBe(true);
  });
});

describe("R2: fair, bounded control polling", () => {
  /** `n` specifications, each with one ready job. */
  async function many(n: number) {
    const owner = signer();
    const world = newWorld();
    world.issues.clear();
    world.discoverable = [];
    for (let i = 1; i <= n; i += 1) {
      world.issues.set(i, { open: true, digestMatches: true, ticket: `ACME-${i}`, digest: DIGEST });
      world.discoverable.push({ repositoryId: REPO_ID, kind: "initial", issue: i });
    }
    const r = rig({ world, config: cfg(owner, { limits: { maxQueued: 200 } }) });
    const limits = { ...r };
    await r.dispatcher.scan({ record: true });
    const jobs = new Map<number, { jobId: string; authorizationId: string }>();
    for (const j of await r.store.list()) {
      const a = await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: DIGEST });
      jobs.set(j.candidate.issue, {
        jobId: a.jobId,
        authorizationId: a.authorizationId as string,
      });
    }
    world.discoverable = [];
    world.commentReads = [];
    return { r: limits, owner, jobs };
  }

  test(`more open issues than one poll reads (${MAX_CONTROL_ISSUES}): every one is read within ceil(n / ${MAX_CONTROL_ISSUES}) polls`, async () => {
    const n = 60;
    const { r, owner, jobs } = await many(n);
    for (const [issue, j] of jobs)
      post(r.world, issue, commentOf(command(owner, "cancel", j.jobId, j.authorizationId)));
    let polls = 0;
    while ((await r.store.list()).some((j) => j.state !== "cancelled")) {
      polls += 1;
      await r.dispatcher.scan({ record: true });
      if (polls > 10) break;
    }
    expect(polls).toBe(Math.ceil(n / MAX_CONTROL_ISSUES));
  });

  test("continuous new work never starves an older job", async () => {
    const { r, owner, jobs } = await many(30);
    const oldest = jobs.get(1) as { jobId: string; authorizationId: string };
    // The first poll takes its turn, then the old issue gets a command.
    await r.dispatcher.scan({ record: true });
    post(r.world, 1, commentOf(command(owner, "cancel", oldest.jobId, oldest.authorizationId)));
    let polls = 0;
    let next = 100;
    while ((await r.store.get(oldest.jobId))?.state !== "cancelled" && polls < 10) {
      // New work keeps arriving on every poll, and is changed more recently than the old job.
      for (let k = 0; k < 5; k += 1, next += 1) {
        r.world.issues.set(next, {
          open: true,
          digestMatches: true,
          ticket: `NEW-${next}`,
          digest: DIGEST,
        });
        r.world.discoverable.push({ repositoryId: REPO_ID, kind: "initial", issue: next });
      }
      polls += 1;
      await r.dispatcher.scan({ record: true });
    }
    expect((await r.store.get(oldest.jobId))?.state).toBe("cancelled");
    // Bounded by the number of open issues at the time, not by how much new work arrives.
    expect(polls).toBeLessThanOrEqual(Math.ceil((30 + 5 * polls) / MAX_CONTROL_ISSUES) + 1);
  });

  test("a command followed by more than 200 comments is still found", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob();
    post(r.world, 12, commentOf(command(owner, "revoke", jobId, authorizationId)));
    for (let i = 0; i < 250; i += 1) post(r.world, 12, `comment ${i}`);
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(jobId))?.revokedAuthorizations).toEqual([authorizationId]);
  });

  test("a grant followed by more than 200 comments is still found", async () => {
    const owner = signer();
    const r = rig({ config: cfg(owner) });
    await r.dispatcher.scan({ record: true });
    post(
      r.world,
      12,
      `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(signedAuthorization(owner))}\n\`\`\``,
    );
    for (let i = 0; i < 250; i += 1) post(r.world, 12, `comment ${i}`);
    await r.dispatcher.scan({ record: true });
    expect((await r.store.list())[0]?.state).toBe("ready");
  });

  test("a watermark limits reads to what changed; a failed read moves nothing and is retried", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob();
    post(r.world, 12, "a first comment");
    await r.dispatcher.scan({ record: true });
    const first = r.world.commentReads.at(-1) as string;
    await r.dispatcher.scan({ record: true });
    // Only what changed since the newest comment already read.
    expect(r.world.commentReads.at(-1)).toMatch(/^12@/);
    expect(first).not.toBe(r.world.commentReads.at(-1));
    post(r.world, 12, commentOf(command(owner, "revoke", jobId, authorizationId)));
    r.world.commentFailures = 1;
    const failed = await r.dispatcher.scan({ record: true });
    expect(failed.controls).toEqual([
      expect.objectContaining({ outcome: "deferred", reason: "comments-unreadable" }),
    ]);
    const after = await r.dispatcher.scan({ record: true });
    expect(after.controls).toEqual([
      expect.objectContaining({ action: "revoke", outcome: "applied" }),
    ]);
  });

  test("the rotation survives a restart: the next dispatcher continues where the last stopped", async () => {
    const { r, owner, jobs } = await many(30);
    await r.dispatcher.scan({ record: true });
    const read = new Set(r.world.commentReads.map((x) => Number(x.split("@")[0])));
    expect(read.size).toBe(MAX_CONTROL_ISSUES);
    r.world.commentReads = [];
    const back = rig({
      world: r.world,
      config: cfg(owner, { limits: { maxQueued: 200 } }),
      ledger: r.ledger,
      clock: r.clock,
    });
    await back.dispatcher.scan({ record: true });
    const next = new Set(r.world.commentReads.map((x) => Number(x.split("@")[0])));
    // The five issues the first poll did not reach come first.
    for (const issue of [26, 27, 28, 29, 30]) expect(next.has(issue)).toBe(true);
    expect(jobs.size).toBe(30);
  });
});

// Regressions from the independent reviews (security SEC-n, recovery REC-n): each scenario a
// reviewer confirmed with a test of its own, restated here against the fixed code.
describe("review regressions", () => {
  const grantBody = (owner: Signer, over: Parameters<typeof signedAuthorization>[1] = {}) => {
    const g = signedAuthorization(owner, over);
    return {
      g,
      body: `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(g)}\n\`\`\``,
    };
  };
  const queued = async (owner: Signer, over: { authorization?: Record<string, unknown> } = {}) => {
    const r = rig({ config: cfg(owner, over) });
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    return { r, jobId: (job as JobRecord).operationId };
  };

  test("SEC-1, REC-1: a revoke posted after its grant, both unseen, wins: the grant never runs", async () => {
    const owner = signer();
    const { r, jobId } = await queued(owner);
    const { g, body } = grantBody(owner);
    post(r.world, 12, body);
    post(r.world, 12, commentOf(command(owner, "revoke", jobId, g.authorization.authorizationId)));
    post(r.world, 12, "a later comment");
    await r.dispatcher.scan({ record: true });
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.get(jobId)) as JobRecord;
    expect(job.state).toBe("awaiting_authorization");
    expect(job.revokedAuthorizations).toEqual([g.authorization.authorizationId]);
    expect((await r.dispatcher.runOnce({ execute: true })).ran).toBe(false);
  });

  test("SEC-1: a grant and its cancel on a job discovered in this very scan: cancelled, never launched", async () => {
    const owner = signer();
    const r = rig({ config: cfg(owner) });
    const { g, body } = grantBody(owner);
    post(r.world, 12, body);
    const jobId = `job-${"0".repeat(32)}`;
    // The job id a host computes for this work: the dispatcher's own.
    const { jobIdOf } = await import("../src/index.ts");
    const id = jobIdOf({
      repositoryId: REPO_ID,
      ticket: "ACME-101",
      issue: 12,
      specDigest: DIGEST,
    });
    expect(id).not.toBe(jobId);
    post(r.world, 12, commentOf(command(owner, "cancel", id, g.authorization.authorizationId)));
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.state).toBe("cancelled");
    expect(r.world.launchedAgents).toEqual([]);
  });

  test("REC-2: a cancel for a job queued this scan, on an issue another open job shares, is not dropped", async () => {
    const owner = signer();
    const { r, jobId } = await queued(owner);
    const first = signedAuthorization(owner);
    post(
      r.world,
      12,
      `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(first)}\n\`\`\``,
    );
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(jobId))?.state).toBe("ready");
    // A new specification revision: a second job on the same issue, with a grant and its cancel.
    r.world.issues.set(12, {
      open: true,
      digestMatches: true,
      ticket: "ACME-101",
      digest: "d".repeat(64),
    });
    const { jobIdOf } = await import("../src/index.ts");
    const second = jobIdOf({
      repositoryId: REPO_ID,
      ticket: "ACME-101",
      issue: 12,
      specDigest: "d".repeat(64),
    });
    const g2 = signedAuthorization(owner, { specDigest: "d".repeat(64) });
    post(
      r.world,
      12,
      `<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(g2)}\n\`\`\``,
    );
    post(
      r.world,
      12,
      commentOf(command(owner, "cancel", second, g2.authorization.authorizationId)),
    );
    post(r.world, 12, "later");
    await r.dispatcher.scan({ record: true });
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(second))?.state).toBe("cancelled");
  });

  test("REC-3: a revoke written between the pre-launch recheck and the launch record stops the launch", async () => {
    const owner = signer();
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const r = rig({ config: cfg(owner), ledger: inner });
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const jobId = (job as JobRecord).operationId;
    const a = await r.dispatcher.authorize({ jobId, expectDigest: DIGEST });
    // The completion template is read after the recheck, right before the launch is recorded.
    const other = rig({ world: r.world, config: cfg(owner), ledger: inner, clock: r.clock });
    r.world.gitDir = `${r.world.root}/gitdir`;
    (await import("node:fs")).mkdirSync(r.world.gitDir, { recursive: true });
    let fired = false;
    r.world.issues.set(12, { ...(r.world.issues.get(12) as never) });
    const original = r.world.agent.beforeExit;
    let reads = 0;
    r.world.onSpecificationRead = async () => {
      reads += 1;
      // The third read: after the pre-launch recheck, while the inputs for the launch are written.
      if (fired || reads < 3) return;
      fired = true;
      post(r.world, 12, commentOf(command(owner, "revoke", jobId, a.authorizationId as string)));
      await other.dispatcher.scan({ record: true });
    };
    const run = await r.dispatcher.runOnce({ execute: true });
    r.world.agent.beforeExit = original;
    expect(fired).toBe(true);
    expect([run.job?.state, (await r.store.get(jobId))?.reason]).toEqual([
      "blocked",
      "authorization-revoked",
    ]);
    expect(r.world.launchedAgents).toEqual([]);
    expect((await r.store.get(jobId))?.authorization?.launchesUsed).toBe(0);
  });

  test("SEC-2: a revoke read after its own expiry still revokes", async () => {
    const owner = signer();
    const { r, jobId } = await queued(owner);
    const { g, body } = grantBody(owner);
    post(r.world, 12, body);
    await r.dispatcher.scan({ record: true });
    post(
      r.world,
      12,
      commentOf(command(owner, "revoke", jobId, g.authorization.authorizationId, {})),
    );
    r.clock.now += 3 * 3_600_000; // the dispatcher was offline past the command's expiry
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(jobId))?.revokedAuthorizations).toEqual([
      g.authorization.authorizationId,
    ]);
  });

  test("SEC-4: turning signed authorization off stops jobs it already authorized", async () => {
    const owner = signer();
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const r = rig({ config: cfg(owner), ledger: inner });
    await r.dispatcher.scan({ record: true });
    post(r.world, 12, grantBody(owner).body);
    await r.dispatcher.scan({ record: true });
    const off = rig({
      world: r.world,
      ledger: inner,
      clock: r.clock,
      config: cfg(owner, {
        authorization: { signed: false, issueComments: false, commands: false },
      }),
    });
    const run = await off.dispatcher.runOnce({ execute: true });
    expect(run.job?.state).toBe("blocked");
    expect(r.world.launchedAgents).toEqual([]);
  });

  test("SEC-7: a reserved retry naming an authorization the job no longer carries is refused", async () => {
    const owner = signer();
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, jobId, authorizationId } = await readyJob({ ledger: inner, owner });
    r.world.agent.script = ["exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    const crashing = crashingLedger(
      inner,
      (rec) => ((rec as JobRecord).controlPending ?? []).length > 0,
    );
    const dying = rig({ world: r.world, config: cfg(owner), ledger: crashing, clock: r.clock });
    post(r.world, 12, commentOf(command(owner, "retry", jobId, authorizationId)));
    await dying.dispatcher.scan({ record: true }).catch(() => {});
    // Meanwhile the owner authorizes the failed job anew, locally. Its first grant still has a
    // launch left, so since 0.5.0 (issue #175) that replacement is explicit, never silent.
    const back = restart(r, owner, inner);
    await back.dispatcher.authorize({ jobId, expectDigest: DIGEST, replace: true });
    const scan = await back.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([
      expect.objectContaining({
        action: "retry",
        outcome: "refused",
        reason: "authorization-mismatch",
      }),
    ]);
  });

  test("REC-6: a retry never drops a cancel requested while the job was active", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob();
    r.world.lifecycle.deliver = "refused";
    r.world.onDeliver = async () => {
      post(r.world, 12, commentOf(command(owner, "cancel", jobId, authorizationId)));
      await r.dispatcher.scan({ record: true });
    };
    await r.dispatcher.runOnce({ execute: true });
    const held = (await r.store.get(jobId)) as JobRecord;
    expect([held.state, held.cancelRequested]).toEqual(["blocked", true]);
    const e = await r.dispatcher.retry(jobId, { execute: true }).catch((x) => x);
    expect(e.detail?.reason).toBe("cancel-requested");
  });

  test("REC-7: reserved cancels settle even after remote control was turned off", async () => {
    const owner = signer();
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const { r, jobId, authorizationId } = await readyJob({ ledger: inner, owner });
    const crashing = crashingLedger(
      inner,
      (rec) => ((rec as JobRecord).controlPending ?? []).length > 0,
    );
    const dying = rig({ world: r.world, config: cfg(owner), ledger: crashing, clock: r.clock });
    post(r.world, 12, commentOf(command(owner, "cancel", jobId, authorizationId)));
    await dying.dispatcher.scan({ record: true }).catch(() => {});
    const off = rig({
      world: r.world,
      ledger: inner,
      clock: r.clock,
      config: cfg(owner, { authorization: { issueComments: false, commands: false } }),
    });
    await off.dispatcher.scan({ record: true });
    expect((await r.store.get(jobId))?.state).toBe("cancelled");
  });

  test("REC-4: a settled command is never applied again, even after its job's history forgot it", async () => {
    const { r, owner, jobId, authorizationId } = await readyJob({ launches: 3 });
    r.world.agent.script = ["exit-1", "exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    post(r.world, 12, commentOf(command(owner, "retry", jobId, authorizationId)));
    await r.dispatcher.scan({ record: true });
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(jobId))?.state).toBe("failed");
    // The bounded history forgets it (as after 100 later commands).
    await r.store.update(jobId, (j) => ({ ...j, controlHistory: [], controlLog: [] }));
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([
      expect.objectContaining({
        action: "retry",
        outcome: "refused",
        reason: "authorization-replayed",
      }),
    ]);
    expect((await r.store.get(jobId))?.state).toBe("failed");
  });

  test("REC-8: two pollers reading one grant: exactly one reports it applied", async () => {
    const owner = signer();
    const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
    const r = rig({ config: cfg(owner), ledger: inner });
    await r.dispatcher.scan({ record: true });
    post(r.world, 12, grantBody(owner).body);
    const other = restart(r, owner, inner);
    const [a, b] = await Promise.all([
      r.dispatcher.scan({ record: true }),
      other.dispatcher.scan({ record: true }),
    ]);
    const applied = [...a.controls, ...b.controls].filter(
      (c) => c.type === "authorization" && c.outcome === "applied",
    );
    expect(applied.length).toBe(1);
  });
});

describe("isolation regressions (ISO-n)", () => {
  test("ISO-1: a job with input files never runs beside another job, in either order", async () => {
    const owner = signer();
    const world = newWorld();
    world.issues.set(13, { open: true, digestMatches: true, ticket: "ACME-102", digest: DIGEST });
    world.discoverable.push({ repositoryId: REPO_ID, kind: "initial", issue: 13 });
    const r = rig({
      world,
      config: cfg(owner, { limits: { globalConcurrent: 4, perRepositoryConcurrent: 4 } }),
    });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    const plain = jobs.find((j) => j.candidate.issue === 12) as JobRecord;
    const withInputs = jobs.find((j) => j.candidate.issue === 13) as JobRecord;
    await r.dispatcher.authorize({ jobId: plain.operationId, expectDigest: DIGEST });
    const g = signedAuthorization(owner, {
      ticket: "ACME-102",
      issue: 13,
      inputs: [
        {
          id: `art_${"a".repeat(24)}`,
          sha256: "a".repeat(64),
          bytes: 5,
          filename: "brief.md",
          purpose: "input",
          on: { kind: "issue", number: 13 },
          required: true,
        },
      ],
    });
    await r.dispatcher.authorize({ jobId: withInputs.operationId, envelope: g });
    // The plain job is active: the job with inputs waits.
    await r.store.update(plain.operationId, (j) => ({ ...j, state: "running" }));
    const held = await r.dispatcher.runOnce({ execute: true });
    expect([held.ran, held.reason]).toEqual([false, "limits"]);
    // The job with inputs is active: nothing else starts.
    await r.store.update(plain.operationId, (j) => ({ ...j, state: "ready" }));
    await r.store.update(withInputs.operationId, (j) => ({ ...j, state: "running" }));
    const none = await r.dispatcher.runOnce({ execute: true });
    expect([none.ran, none.reason]).toEqual([false, "limits"]);
  });

  test("ISO-3, ISO-8: cleanup removes read-only nested directories and planted links, follows none, never throws", async () => {
    const { clearStagedInputs } = await import("../src/index.ts");
    const fs = await import("node:fs");
    const root = newWorld().root;
    const parent = `${root}/dispatch`;
    const outside = `${root}/outside`;
    fs.mkdirSync(`${parent}/inputs-a1/sub`, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(`${outside}/keep.txt`, "keep");
    fs.writeFileSync(`${parent}/inputs-a1/sub/f.txt`, "x");
    fs.symlinkSync(outside, `${parent}/inputs-a1/link`);
    fs.symlinkSync(outside, `${parent}/inputs-a2`);
    fs.writeFileSync(`${parent}/specification.md`, "spec");
    fs.chmodSync(`${parent}/inputs-a1/sub`, 0o500);
    fs.chmodSync(`${parent}/inputs-a1`, 0o500);
    const r = clearStagedInputs(parent, { all: true });
    expect(r).toEqual({ removed: 3, failed: 0 });
    expect(fs.readdirSync(parent)).toEqual([]);
    expect(fs.readFileSync(`${outside}/keep.txt`, "utf8")).toBe("keep");
  });

  test("ISO-4: the credential heuristic finds common tokens, also in UTF-16", async () => {
    const { containsCredential } = await import("../src/index.ts");
    const enc = (s: string) => new TextEncoder().encode(s);
    for (const t of [
      `ghp_${"a".repeat(36)}`,
      `sk-proj-${"a".repeat(40)}`,
      `ASIA${"A".repeat(16)}`,
      `npm_${"a".repeat(36)}`,
      `AIza${"a".repeat(35)}`,
      `sk_live_${"a".repeat(24)}`,
      "-----BEGIN PGP PRIVATE KEY BLOCK-----",
    ])
      expect([t, containsCredential(enc(`token: ${t}\n`))]).toEqual([t, true]);
    expect(
      containsCredential(new Uint8Array(Buffer.from(`x ghp_${"b".repeat(36)} y`, "utf16le"))),
    ).toBe(true);
    expect(containsCredential(enc("# Brief\nThe label is zebra.\n"))).toBe(false);
  });

  test("ISO-5: only allowed types, and the sniffed type must agree with the name", async () => {
    const { safeInputName, presentationMatches } = await import("../src/index.ts");
    for (const bad of [
      "run.py",
      "page.html",
      "icon.svg",
      "setup.deb",
      "binary",
      "x.terminal",
      "a.docm",
    ])
      expect([bad, safeInputName(bad)]).not.toEqual([bad, null]);
    for (const good of ["brief.md", "mockup.png", "data.csv", "spec.pdf"])
      expect(safeInputName(good)).toBeNull();
    expect(presentationMatches("mockup.png", "text")).toBe(false);
    expect(presentationMatches("notes.md", "image")).toBe(false);
    expect(presentationMatches("spec.pdf", "download")).toBe(true);
  });

  test("ISO-6: with inputs handed over, the prompt never sends the agent to GitHub for them", async () => {
    const { agentPrompt, SCHEMAS: S } = await import("../src/index.ts");
    const c = {
      schema: S.candidate,
      kind: "initial" as const,
      repository: REPO,
      repositoryId: REPO_ID,
      ticket: "ACME-101",
      issue: 12,
      specDigest: DIGEST,
      baseBranch: "main",
    };
    const p = agentPrompt(c, {
      initiative: "ACME-101",
      structuredOutput: true,
      inputs: { artifacts: "/x/inputs-a1/inputs.json" },
    });
    expect(p).not.toContain("comforge artifacts list");
    expect(p).toContain("/x/inputs-a1/inputs.json");
  });
});

describe("found on the real repository", () => {
  test("one candidate that cannot be read never stops the scan; the cursor waits for it", async () => {
    const owner = signer();
    const r = rig({ config: cfg(owner) });
    // A pull request whose read fails (in the real run: a repository without a review section),
    // listed before the specification issue that is perfectly readable.
    r.world.discoverable = [
      { repositoryId: REPO_ID, kind: "revision", pullRequest: 99 },
      { repositoryId: REPO_ID, kind: "initial", issue: 12 },
    ];
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.items.map((i) => i.action)).toEqual(["error", "queued"]);
    expect((await r.store.list()).map((j) => j.candidate.issue)).toEqual([12]);
    // Not past the unreadable one: the next poll reads it again.
    expect(await r.store.marker("cursor-widgets")).toBeNull();
  });
});
