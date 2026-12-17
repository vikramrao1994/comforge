import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  DispatchError,
  type JobRecord,
  jobIdFor,
  SCHEMAS,
  type WebhookState,
  type WebhookStateStore,
} from "../src/index.ts";
import {
  config,
  DIGEST,
  DIGEST_2,
  newWorld,
  ownerKey,
  REPO,
  REPO_ID,
  rig,
  signedAuthorization,
  type World,
} from "./harness.ts";

/**
 * Issue #175: hardening of the local dispatcher found by its first real consumer. Each describe
 * block names the acceptance row it covers (AUTH-02, AUTH-06, OPS-01, RUN-01, RUN-04, SEC-01).
 */

const grantComment = (envelope: unknown) =>
  `Approved.\n\n<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(envelope)}\n\`\`\``;

const post = (world: World, issue: number, body: string) => {
  const list = world.comments.get(issue) ?? [];
  list.push({ commentId: 1000 + issue * 10 + list.length, body });
  world.comments.set(issue, list);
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

/** A backlog of two published specifications that predate the dispatcher's first scan. */
function backlog(world: World) {
  world.issues.set(13, { open: true, digestMatches: true, ticket: "ACME-102", digest: DIGEST_2 });
  world.discoverable = [
    { repositoryId: REPO_ID, kind: "initial", issue: 12 },
    { repositoryId: REPO_ID, kind: "initial", issue: 13 },
  ];
}

const previewConfig = (over: Record<string, unknown> = {}) =>
  config({
    sources: [
      {
        kind: "github-poll",
        repositories: ["widgets"],
        pollIntervalSeconds: 60,
        bootstrap: "preview",
      },
    ],
    authorization: { issueComments: true },
    ...over,
  });

const candidateOf = (issue: number, ticket: string, digest: string) => ({
  schema: SCHEMAS.candidate,
  kind: "initial" as const,
  repository: REPO,
  repositoryId: REPO_ID,
  ticket,
  issue,
  specDigest: digest,
  baseBranch: "main",
});

// --- AUTH-02 -------------------------------------------------------------------------------------

describe("AUTH-02: an owner-signed approval of a specification that predates the first scan", () => {
  test("the first (preview) scan materializes and authorizes exactly the approved job; the rest of the backlog stays unqueued", async () => {
    const world = newWorld();
    backlog(world);
    const owner = ownerKey(world);
    post(world, 12, grantComment(signedAuthorization(owner)));
    const r = rig({ world, config: previewConfig() });

    const { items, controls } = await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    expect(jobs.map((j) => j.candidate.issue)).toEqual([12]);
    expect(jobs[0]?.state).toBe("ready");
    expect(jobs[0]?.authorization?.source.kind).toBe("signed");
    // The unapproved backlog item is reported, never queued.
    expect(
      items.find(
        (i) => i.ref?.issue === 13 || i.jobId === jobIdFor(candidateOf(13, "ACME-102", DIGEST_2)),
      )?.action,
    ).toBe("bootstrap-preview");
    expect(items.find((i) => i.jobId === jobs[0]?.operationId)?.action).toBe("queued");
    expect(controls.some((c) => c.type === "authorization" && c.outcome === "applied")).toBe(true);
  });

  test("a grant for another digest, another issue or an untrusted key queues nothing", async () => {
    const world = newWorld();
    backlog(world);
    const owner = ownerKey(world);
    // Bound to issue 12 but posted on 13; and a stale digest on 12; and a key nobody trusts.
    post(world, 13, grantComment(signedAuthorization(owner)));
    post(world, 12, grantComment(signedAuthorization(owner, { specDigest: DIGEST_2 })));
    const stranger = ownerKey(newWorld());
    post(world, 12, grantComment(signedAuthorization(stranger)));
    const r = rig({ world, config: previewConfig() });
    await r.dispatcher.scan({ record: true });
    expect(await r.store.list()).toEqual([]);
  });

  test("without issueComments the backlog is never read for grants (baseline unchanged)", async () => {
    const world = newWorld();
    backlog(world);
    const owner = ownerKey(world);
    post(world, 12, grantComment(signedAuthorization(owner)));
    const r = rig({ world, config: previewConfig({ authorization: { issueComments: false } }) });
    await r.dispatcher.scan({ record: true });
    expect(await r.store.list()).toEqual([]);
    expect(world.commentReads).toEqual([]);
  });

  test("a later scan of the same approved backlog item is idempotent: one job, one spent nonce", async () => {
    const world = newWorld();
    backlog(world);
    const owner = ownerKey(world);
    post(world, 12, grantComment(signedAuthorization(owner)));
    const r = rig({ world, config: previewConfig() });
    await r.dispatcher.scan({ record: true });
    // A later poll (the fake tracker lists the whole backlog again, as an edited issue would be).
    await r.dispatcher.scan({ record: true });
    const approved = (await r.store.list()).filter((j) => j.candidate.issue === 12);
    expect(approved.length).toBe(1);
    expect(approved[0]?.authorizationHistory?.length).toBe(1);
    expect(approved[0]?.state).toBe("ready");
  });
});

// --- AUTH-06 -------------------------------------------------------------------------------------

describe("AUTH-06: one effective grant, never silently substituted", () => {
  test("a signed grant does not replace a live local grant without an explicit replace", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
    const e = await refusal(
      r.dispatcher.authorize({
        jobId: id,
        envelope: signedAuthorization(owner, { maxLaunches: 1 }),
      }),
    );
    expect(e.detail.reason).toBe("authorization-conflict");
    const kept = await r.store.get(id);
    expect(kept?.authorization?.source.kind).toBe("local");
    expect(kept?.authorization?.authorization.maxLaunches).toBe(2);
  });

  test("an explicit replace records what it replaced and never merges budgets", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    const local = await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
    const localId = local.authorizationId;
    await r.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner, { maxLaunches: 1 }),
      replace: true,
    });
    const replaced = (await r.store.get(id)) as JobRecord;
    expect(replaced.authorization?.source.kind).toBe("signed");
    expect(replaced.authorization?.authorization.maxLaunches).toBe(1);
    const event = [...replaced.events].reverse().find((e) => e.type === "authorized");
    expect(event?.detail?.replaces).toBe(localId);
  });

  test("a grant whose budget is spent may be followed by a new one without replace", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    r.world.agent.behaviour = "blocked";
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(id))?.state).toBe("blocked");
    await r.dispatcher.authorize({ jobId: id, envelope: signedAuthorization(owner) });
    expect((await r.store.get(id))?.authorization?.source.kind).toBe("signed");
  });

  test("a signed comment that conflicts with a live local grant is reported, not applied", async () => {
    const r = rig({ config: config({ authorization: { issueComments: true } }) });
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    // The job left awaiting_authorization through a local grant; a comment arrives afterwards.
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    post(r.world, 12, grantComment(signedAuthorization(owner)));
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.authorization?.source.kind).toBe("local");
  });

  test("status names the effective grant: source, id, signer key, budget used and remaining", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    const env = signedAuthorization(owner, { maxLaunches: 1 });
    await r.dispatcher.authorize({ jobId: id, envelope: env });
    const s = (await r.dispatcher.inspect(id)).job;
    const summary = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(summary?.authorization).toMatchObject({
      source: "signed",
      authorizationId: env.authorization.authorizationId,
      keyId: owner.key.keyId,
    });
    expect(summary?.launches).toMatchObject({ used: 0, authorized: 1, remaining: 1 });
    expect(s.operationId).toBe(id);
  });
});

// --- OPS-01 --------------------------------------------------------------------------------------

describe("OPS-01: one supported scan-and-run cycle, and an attended watch by explicit consent", () => {
  test("run --once --scan finds and runs an approved job without a separate scan", async () => {
    const world = newWorld();
    const owner = ownerKey(world);
    post(world, 12, grantComment(signedAuthorization(owner)));
    const r = rig({ world, config: config({ authorization: { issueComments: true } }) });
    const result = await r.dispatcher.runOnce({ execute: true, scan: true });
    expect(result.ran).toBe(true);
    expect(world.launchedAgents.length).toBe(1);
  });

  test("an attended deployment runs watch only with interactive consent, and says so", async () => {
    const attended = config({ isolation: { deployment: "attended" } });
    const drain = new AbortController();
    const abort = new AbortController();
    const refused = rig({ config: attended });
    const e = await refusal(
      refused.dispatcher.watch({ drain: drain.signal, abort: abort.signal, maxCycles: 1 }),
    );
    expect(e.detail.reason).toBe("isolation-unsupported");
    // Consent without a terminal a person owns is no consent.
    const headless = rig({ config: attended });
    const e2 = await refusal(
      headless.dispatcher.watch({
        drain: drain.signal,
        abort: abort.signal,
        maxCycles: 1,
        attended: { interactive: false },
      }),
    );
    expect(e2.detail.reason).toBe("attended-not-interactive");
    const ok = rig({ config: attended });
    const res = await ok.dispatcher.watch({
      drain: drain.signal,
      abort: abort.signal,
      maxCycles: 1,
      attended: { interactive: true },
      sleep: async () => {},
    });
    expect(res.cycles).toBe(1);
    expect(res.mode).toBe("attended");
  });

  test("attended consent never relaxes a declared unattended deployment whose checks fail", async () => {
    const r = rig({
      config: config({ isolation: { deployment: "dedicated-user" } }),
      host: { platform: "linux", uid: 0, home: "/root", exists: () => false, list: () => [] },
    });
    const drain = new AbortController();
    const e = await refusal(
      r.dispatcher.watch({
        drain: drain.signal,
        abort: drain.signal,
        maxCycles: 1,
        attended: { interactive: true },
      }),
    );
    expect(e.detail.reason).toBe("isolation-unsupported");
  });
});

// --- RUN-01 --------------------------------------------------------------------------------------

function observed() {
  const beats: string[] = [];
  const posted: string[] = [];
  const states = new Map<string, WebhookState>();
  const empty: WebhookState = {
    cursor: null,
    delivered: 0,
    failures: 0,
    nextAttemptAt: null,
    lastStatus: null,
    lastError: null,
    lastHeartbeatAt: null,
    seen: {},
    rejected: 0,
    lastRejected: null,
  };
  const store: WebhookStateStore = {
    read: (id) => states.get(id) ?? structuredClone(empty),
    write: (id, s) => {
      states.set(id, s);
    },
  };
  return {
    beats,
    posted,
    observability: {
      webhookState: store,
      fetch: (async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { type?: string };
        posted.push(String(body.type));
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch,
      heartbeat: {
        read: () => beats.at(-1) ?? null,
        write: (at: string) => {
          beats.push(at);
        },
      },
      pulseMs: 10,
    },
  };
}

describe("RUN-01: heartbeat and event delivery do not wait for the agent", () => {
  test("a long agent run keeps the heartbeat fresh and delivers the launch event before it exits", async () => {
    const o = observed();
    const r = rig({
      config: config({
        events: {
          webhooks: [
            {
              id: "host",
              url: "http://127.0.0.1:9/events",
              secretEnv: "COMFORGE_WEBHOOK_SECRET",
              repositories: [REPO],
            },
          ],
        },
      }),
      observability: o.observability as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    await r.dispatcher.authorize({ jobId: (job as JobRecord).operationId, expectDigest: DIGEST });
    let beatsAtExit = 0;
    let postedAtExit: string[] = [];
    r.world.agent.beforeExit = async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      beatsAtExit = o.beats.length;
      postedAtExit = [...o.posted];
    };
    await r.dispatcher.runOnce({ execute: true });
    expect(beatsAtExit).toBeGreaterThanOrEqual(2);
    expect(postedAtExit).toContain("io.comforge.dispatch.agent.attempt.v1");
  });
});

// --- SEC-01 --------------------------------------------------------------------------------------

describe("SEC-01: a checkout that links outside itself is refused before a launch is spent", () => {
  test("a .env symlink to a file outside the checkout blocks the job with zero launches", async () => {
    const r = rig();
    const outside = path.join(r.world.root, "secrets.env");
    writeFileSync(outside, "CANARY=do-not-read\n");
    const checkout = path.join(r.world.root, "agents", "acme-101");
    mkdirSync(checkout, { recursive: true });
    symlinkSync(outside, path.join(checkout, ".env"));
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const after = await r.store.get(id);
    expect(after?.state).toBe("blocked");
    expect(after?.reason).toBe("checkout-unsafe");
    expect(after?.authorization?.launchesUsed).toBe(0);
    expect(r.world.launchedAgents).toEqual([]);
    // Only the name and the kind of problem, never the target or its contents.
    expect(JSON.stringify(after)).not.toContain("do-not-read");
    expect(JSON.stringify(after)).not.toContain(outside);
  });

  test("a link that stays inside the checkout is allowed", async () => {
    const r = rig();
    const checkout = path.join(r.world.root, "agents", "acme-101");
    mkdirSync(path.join(checkout, "docs"), { recursive: true });
    writeFileSync(path.join(checkout, "docs", "a.md"), "a\n");
    symlinkSync(path.join(checkout, "docs", "a.md"), path.join(checkout, "README.md"));
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    await r.dispatcher.authorize({ jobId: (job as JobRecord).operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    expect(r.world.launchedAgents.length).toBe(1);
  });
});
