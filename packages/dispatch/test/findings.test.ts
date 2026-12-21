import { describe, expect, test } from "bun:test";
import {
  type AgentAdapter,
  BUILT_IN_AGENTS,
  DispatchError,
  type DispatchEvent,
  effectivePolicy,
  type JobRecord,
  parseDispatchEvent,
  policySummary,
  SCHEMAS,
  toCloudEvent,
} from "../src/index.ts";
import { config, DIGEST, OTHER_HEAD, REPO, REPO_ID, rig } from "./harness.ts";

/**
 * Issue #181: findings from the first real end-to-end consumer runs of dispatch 0.5.0. Each test
 * fails on 0.5.0's behaviour. Credential-free and model-free: the harness's fake world.
 */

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

const lastTransition = (job: JobRecord) =>
  [...job.events].reverse().find((e) => e.type === "transition");

describe("issue #181 (1): every launch event validates under the receiver's contract", () => {
  test("the policy summary carries the count and scope, never the joined names", () => {
    const names = Array.from({ length: 13 }, (_, i) => `DEVELOPMENT_SERVICE_KEY_NUMBER_${i}`);
    const policy = {
      ...effectivePolicy(config(), "widgets", BUILT_IN_AGENTS[0] as AgentAdapter),
      secrets: { names, scope: "f".repeat(64) },
    } as unknown as Parameters<typeof policySummary>[0];
    const summary = policySummary(policy);
    expect(summary).not.toHaveProperty("secretNames");
    expect(summary).toMatchObject({ secrets: 13, secretScope: "f".repeat(16) });
    for (const v of Object.values(summary))
      if (typeof v === "string") expect(v.length).toBeLessThanOrEqual(200);
  });

  test("a detail value outside the bound is left out and counted; the event still validates", () => {
    const event: DispatchEvent = {
      schema: SCHEMAS.event,
      eventId: `job-${"a".repeat(32)}:4`,
      jobId: `job-${"a".repeat(32)}`,
      sequence: 4,
      at: "2026-12-15T10:00:00.000Z",
      type: "attempt",
      attemptId: "att-1",
      repositoryId: REPO_ID,
      repository: REPO,
      ticket: "ACME-101",
      kind: "initial",
      detail: {
        agent: "claude-code",
        n: 1,
        secretNames: Array.from({ length: 13 }, (_, i) => `A_LONG_SECRET_NAME_${i}`).join(","),
        note: "free text is not an identifier",
      },
    };
    const cloud = toCloudEvent(event);
    expect(cloud.data.detail).toEqual({ agent: "claude-code", n: 1, detailDropped: 2 });
    expect(parseDispatchEvent(JSON.stringify(cloud)).ok).toBe(true);
  });

  test("more than the contract's 32 detail fields is bounded too", () => {
    const detail = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
    const cloud = toCloudEvent({
      schema: SCHEMAS.event,
      eventId: `job-${"b".repeat(32)}:1`,
      jobId: `job-${"b".repeat(32)}`,
      sequence: 1,
      at: "2026-12-15T10:00:00.000Z",
      type: "note",
      repositoryId: REPO_ID,
      repository: REPO,
      ticket: "ACME-101",
      kind: "initial",
      detail,
    });
    expect(Object.keys(cloud.data.detail ?? {}).length).toBeLessThanOrEqual(32);
    expect(parseDispatchEvent(JSON.stringify(cloud)).ok).toBe(true);
  });
});

describe("issue #181 (2): a refused delivery says why, and is blocked, not uncertain", () => {
  test("a stage refused before its write: blocked with its stage and code", async () => {
    const r = rig();
    r.world.lifecycle.deliver = "stopped-refused";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({
      state: "blocked",
      reason: "delivery-refused",
      reasonDetail: { stage: "publish", code: "policy-denied" },
    });
    expect(lastTransition(job)).toMatchObject({
      to: "blocked",
      reasonCode: "delivery-refused",
      detail: { stage: "publish", code: "policy-denied" },
    });
  });

  test("a completion result the contract refused names its fields, for the agent to redo", async () => {
    const r = rig();
    r.world.lifecycle.deliver = "stopped-contract";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({
      state: "blocked",
      reason: "completion-invalid",
      reasonDetail: { stage: "publish", fields: "contract,execution.runner" },
    });
    // The agent must redo its result: no stale resume point keeps a retry from launching it.
    expect(job.resumeAt ?? null).toBeNull();
  });

  test("issue #206: a result refused by the write's own check is still the agent's to redo", async () => {
    const r = rig();
    r.world.lifecycle.deliver = "throws-contract";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({
      state: "blocked",
      reason: "completion-invalid",
      reasonDetail: { fields: "outcome,text.mention" },
    });
    // Not delivery-refused: a retry launches the agent to redo it, never resends the same result.
    expect(job.resumeAt ?? null).toBeNull();
  });

  test("a stop the lifecycle cannot vouch for stays uncertain, and now says where", async () => {
    const r = rig();
    r.world.lifecycle.deliver = "incomplete";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "uncertain", reason: "delivery-incomplete" });
  });

  test("a retry of a refused delivery delivers again without a launch", async () => {
    const r = rig();
    r.world.lifecycle.deliverScript = ["stopped-refused", "complete"];
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const id = (await only(r)).operationId;
    const spawned = r.world.launchedAgents.length;
    const plan = (await r.dispatcher.retry(id, { execute: false })) as {
      checks: { step: string; spendsLaunch: boolean };
    };
    expect(plan.checks).toMatchObject({ step: "verify", spendsLaunch: false });
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "completed" });
    expect(r.world.launchedAgents.length).toBe(spawned);
  });
});

describe("issue #181 (3): out of launches reaches consumers as state", () => {
  test("a retry refused for an exhausted grant restates the held job's reason", async () => {
    const r = rig();
    r.world.agent.script = ["ask"];
    await queueAndAuthorize(r, { maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const id = (await only(r)).operationId;
    expect(await only(r)).toMatchObject({ state: "blocked", reason: "awaiting-answer" });
    const e = await refusal(r.dispatcher.retry(id, { execute: true }));
    expect(e.detail.reason).toBe("authorization-exhausted");
    const job = await only(r);
    expect(job).toMatchObject({ state: "blocked", reason: "authorization-exhausted" });
    const t = lastTransition(job);
    expect(t).toMatchObject({
      from: "blocked",
      to: "blocked",
      reasonCode: "authorization-exhausted",
      detail: { previous: "awaiting-answer" },
    });
    const cloud = toCloudEvent(t as DispatchEvent);
    expect(parseDispatchEvent(JSON.stringify(cloud)).ok).toBe(true);
    expect(cloud.data).toMatchObject({ to: "blocked", reason: "authorization-exhausted" });
    // Said once: the same refusal again writes no second transition.
    const seq = job.seq;
    await refusal(r.dispatcher.retry(id, { execute: true }));
    expect((await only(r)).seq).toBe(seq);
  });

  test("a dry-run retry writes nothing", async () => {
    const r = rig();
    r.world.agent.script = ["ask"];
    await queueAndAuthorize(r, { maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const before = await only(r);
    await refusal(r.dispatcher.retry(before.operationId, { execute: false }));
    expect((await only(r)).seq).toBe(before.seq);
  });
});

describe("issue #181 (4): a retry after verify-unavailable verifies again", () => {
  test("no launch is spent: the same head is verified, then delivered", async () => {
    const r = rig();
    r.world.lifecycle.verifyScript = ["UNAVAILABLE", "PASS"];
    await queueAndAuthorize(r, { maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const held = await only(r);
    expect(held).toMatchObject({
      state: "blocked",
      reason: "verify-unavailable",
      resumeAt: "verify",
    });
    const spawned = r.world.launchedAgents.length;
    // The grant has no launch left, and the retry needs none.
    await r.dispatcher.retry(held.operationId, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "completed" });
    expect(r.world.launchedAgents.length).toBe(spawned);
    expect(r.world.calls.filter((c) => c.startsWith("verify:")).length).toBe(2);
  });

  test("a verification that throws keeps the resume point too", async () => {
    const r = rig();
    r.world.lifecycle.verifyScript = ["throws", "PASS"];
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ reason: "verify-unavailable", resumeAt: "verify" });
  });

  test("a resumed verification still refuses a head the agent did not leave", async () => {
    const r = rig();
    r.world.lifecycle.verifyScript = ["UNAVAILABLE", "PASS"];
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const held = await only(r);
    const checkout = held.checkout as string;
    r.world.heads.set(checkout, { sha: OTHER_HEAD, clean: true });
    await r.dispatcher.retry(held.operationId, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect(await only(r)).toMatchObject({ state: "blocked", reason: "head-moved" });
  });
});

describe("issue #181 (5): doctor and the launch check what verification needs", () => {
  const missing = {
    id: "security-engine",
    ok: false,
    remediation: "verification.security needs @comforge/validation next to the CLI",
  };

  test("doctor fails on a missing prerequisite and passes once it is there", async () => {
    const r = rig();
    r.world.verificationPrerequisites = [missing];
    const bad = await r.dispatcher.doctor({ offline: true });
    expect(bad.checks.find((c) => c.id === "verification:widgets:security-engine")).toMatchObject({
      status: "fail",
    });
    r.world.verificationPrerequisites = [{ ...missing, ok: true }];
    const good = await r.dispatcher.doctor({ offline: true });
    expect(good.checks.find((c) => c.id === "verification:widgets:security-engine")?.status).toBe(
      "pass",
    );
  });

  test("a launch is refused before a checkout or a launch is spent", async () => {
    const r = rig();
    r.world.verificationPrerequisites = [missing];
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect(job).toMatchObject({
      state: "blocked",
      reason: "verify-unavailable",
      reasonDetail: { check: "verification", prerequisite: "security-engine" },
      preflight: { last: { check: "verification", retryable: true } },
    });
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(r.world.launchedAgents.length).toBe(0);
    expect(r.world.calls.some((c) => c.startsWith("prepare"))).toBe(false);
  });
});

describe("issue #181 (6): doctor warns on allow rules that never match a colon-named script", () => {
  test("a legacy `:*` rule is named with the rules that say what was meant", async () => {
    const r = rig({
      config: config({
        agents: {
          default: "claude-code",
          allowed: ["claude-code"],
          clients: {
            "claude-code": { allowedTools: ["Read", "Bash(bun run test:*)", "Bash(git status *)"] },
          },
        },
      }),
    });
    const check = (await r.dispatcher.doctor({ offline: true })).checks.find(
      (c) => c.id === "allowed-tools:claude-code",
    );
    expect(check?.status).toBe("warn");
    expect(check?.detail).toContain("Bash(bun run test:*)");
    expect(check?.detail).toContain("Bash(bun run test *)");
    expect(check?.detail).not.toContain("git status");
  });

  test("space-wildcard rules raise nothing", async () => {
    const r = rig({
      config: config({
        agents: {
          default: "claude-code",
          allowed: ["claude-code"],
          clients: { "claude-code": { allowedTools: ["Read", "Bash(bun run test *)"] } },
        },
      }),
    });
    const ids = (await r.dispatcher.doctor({ offline: true })).checks.map((c) => c.id);
    expect(ids).not.toContain("allowed-tools:claude-code");
  });
});

describe("issue #181 (8): the note announcing a request carries the head it was made at", () => {
  test("the request's head, on the note and on the job's request", async () => {
    const r = rig();
    r.world.agent.script = ["ask"];
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    const note = job.events.find((e) => e.type === "note" && e.detail?.intervention !== undefined);
    expect(note?.detail?.head).toBe(job.intervention?.head);
    expect(String(note?.detail?.head)).toMatch(/^[0-9a-f]{40}$/);
    expect(parseDispatchEvent(JSON.stringify(toCloudEvent(note as DispatchEvent))).ok).toBe(true);
  });
});

describe("issue #206 R2: the owner reconciles work delivered outside the dispatcher", () => {
  const held = async () => {
    const r = rig();
    r.world.lifecycle.deliver = "stopped-refused";
    await queueAndAuthorize(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = await only(r);
    expect([job.state, job.verifiedHead]).toEqual(["blocked", job.head]);
    return { r, job };
  };
  const publish = (r: ReturnType<typeof rig>, initiative: string, pullRequest: number) => {
    const i = r.world.initiatives.get(initiative);
    if (!i) throw new Error("no initiative");
    r.world.initiatives.set(initiative, { ...i, stage: "published", pullRequest });
  };

  test("refused without the lifecycle's own record of a publication, or for another head", async () => {
    const { r, job } = await held();
    const head = job.verifiedHead as string;
    expect(
      (
        await refusal(
          r.dispatcher.reconcileDelivered(job.operationId, {
            pullRequest: 7,
            expectHead: head,
            execute: false,
          }),
        )
      ).message,
    ).toContain("records no publication");
    publish(r, job.initiative as string, 7);
    expect(
      (
        await refusal(
          r.dispatcher.reconcileDelivered(job.operationId, {
            pullRequest: 7,
            expectHead: OTHER_HEAD,
            execute: false,
          }),
        )
      ).message,
    ).toContain("does not name the head");
    expect(
      (
        await refusal(
          r.dispatcher.reconcileDelivered(job.operationId, {
            pullRequest: 8,
            expectHead: head,
            execute: false,
          }),
        )
      ).message,
    ).toContain("another pull request");
    expect((await only(r)).state).toBe("blocked");
  });

  test("an open pull request at another head on GitHub refuses it", async () => {
    const { r, job } = await held();
    publish(r, job.initiative as string, 7);
    r.world.remote = {
      head: OTHER_HEAD,
      relation: "diverged",
      pullRequest: { number: 7, headSha: OTHER_HEAD },
    };
    const head = job.verifiedHead as string;
    expect(
      (
        await refusal(
          r.dispatcher.reconcileDelivered(job.operationId, {
            pullRequest: 7,
            expectHead: head,
            execute: true,
          }),
        )
      ).message,
    ).toContain("moved away");
  });

  test("on the record, a plan first, then completed with its evidence; never retried after", async () => {
    const { r, job } = await held();
    publish(r, job.initiative as string, 7);
    const head = job.verifiedHead as string;
    const plan = await r.dispatcher.reconcileDelivered(job.operationId, {
      pullRequest: 7,
      expectHead: head,
      execute: false,
    });
    expect(plan).toMatchObject({ executed: false, resolution: "completed" });
    expect((await only(r)).state).toBe("blocked");
    await r.dispatcher.reconcileDelivered(job.operationId, {
      pullRequest: 7,
      expectHead: head,
      execute: true,
    });
    const done = await only(r);
    expect(done).toMatchObject({
      state: "completed",
      reason: "reconciled-by-owner",
      pullRequest: 7,
      delivery: { result: "complete" },
    });
    expect(lastTransition(done)).toMatchObject({
      to: "completed",
      detail: { pullRequest: 7, head },
    });
    await refusal(r.dispatcher.retry(done.operationId, { execute: true } as never));
  });
});
