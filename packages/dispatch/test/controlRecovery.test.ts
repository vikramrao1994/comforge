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
    expect(job.controlLog?.map((l) => [l.action, l.outcome])).toEqual([["cancel", "requested"]]);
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
