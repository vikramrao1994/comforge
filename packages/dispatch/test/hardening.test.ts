import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CloudEventProducer,
  DispatchError,
  fenceRepositories,
  type JobRecord,
  jobIdFor,
  releaseRepositories,
  SCHEMAS,
  scanCheckoutBoundary,
  type WebhookState,
  type WebhookStateStore,
} from "../src/index.ts";
import {
  LIFECYCLE_EVENT_TYPE,
  type LifecycleCloudEvent,
  lifecycleCloudEvent,
  lifecycleEventKey,
  parseLifecycleEvent,
} from "../src/lifecycle.ts";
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

  test("remaining never exceeds the launches limits.maxAttempts still allows (found on real GitHub)", async () => {
    const r = rig({ config: config({ limits: { maxAttempts: 2 } }) });
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner, { maxLaunches: 3 }),
    });
    const summary = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(summary?.launches).toMatchObject({ used: 0, authorized: 3, remaining: 2, limit: 2 });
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

// --- AUTH-07 -------------------------------------------------------------------------------------

describe("AUTH-07: one state directory per repository on this account", () => {
  const dirs = () => {
    const root = mkdtempSync(path.join(tmpdir(), "comforge-fence-"));
    return {
      registry: path.join(root, "owners"),
      a: path.join(root, "state-a"),
      b: path.join(root, "state-b"),
    };
  };
  const repos = [{ repository: REPO, repositoryId: REPO_ID }];

  test("a second state directory for the same repository is refused, naming the owner", () => {
    const d = dirs();
    // Claimed before the directory exists, then created: still the same owner.
    expect(
      fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos }).ok,
    ).toBe(true);
    mkdirSync(d.a, { recursive: true });
    expect(
      fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos }),
    ).toEqual({
      ok: true,
      conflicts: [],
    });
    // The same directory again (a restart, or a second process on the same ledger): allowed.
    expect(
      fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos }).ok,
    ).toBe(true);
    const other = fenceRepositories({
      registry: d.registry,
      stateDirectory: d.b,
      repositories: repos,
    });
    expect(other.ok).toBe(false);
    expect(other.conflicts).toEqual([
      { repository: REPO, repositoryId: REPO_ID, owner: realpathSync(d.a) },
    ]);
  });

  test("a renamed repository is the same repository: the id fences, not the name", () => {
    const d = dirs();
    fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos });
    const renamed = fenceRepositories({
      registry: d.registry,
      stateDirectory: d.b,
      repositories: [{ repository: "acme/renamed", repositoryId: REPO_ID }],
    });
    expect(renamed.ok).toBe(false);
  });

  test("releasing a repository lets another state directory take it, explicitly", () => {
    const d = dirs();
    fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos });
    releaseRepositories({ registry: d.registry, stateDirectory: d.b, repositories: repos });
    // Only the owner releases: another directory's release changed nothing.
    expect(
      fenceRepositories({ registry: d.registry, stateDirectory: d.b, repositories: repos }).ok,
    ).toBe(false);
    releaseRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos });
    expect(
      fenceRepositories({ registry: d.registry, stateDirectory: d.b, repositories: repos }).ok,
    ).toBe(true);
  });

  test("an unreadable or tampered registry entry fails closed", () => {
    const d = dirs();
    fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos });
    for (const f of readdirSync(d.registry)) writeFileSync(path.join(d.registry, f), "{not json");
    const r = fenceRepositories({ registry: d.registry, stateDirectory: d.a, repositories: repos });
    expect(r.ok).toBe(false);
    expect(r.conflicts[0]?.owner).toBe(null);
  });
});

// --- OPS-02 / AUTH-06: doctor names the keys and the checkout's exposure ---------------------------

describe("OPS-02: doctor diagnoses keys and the primary checkout per repository", () => {
  test("signed approval with no trusted key is a warning naming the repository; a key is listed by id", async () => {
    const r = rig({ config: config({ authorization: { issueComments: true } }) });
    const none = await r.dispatcher.doctor({ offline: true });
    expect(none.checks.find((c) => c.id === "keys:widgets")).toMatchObject({ status: "warn" });
    const owner = ownerKey(r.world);
    const one = await r.dispatcher.doctor({ offline: false });
    const keys = one.checks.find((c) => c.id === "keys:widgets");
    expect(keys?.status).toBe("pass");
    expect(keys?.detail).toContain(owner.key.keyId);
    expect(keys?.detail).toContain("restart");
  });

  test("a primary checkout holding .env files is a warning: the governed checkout must not link them", async () => {
    const world = newWorld();
    const primary = path.join(world.root, "primary");
    mkdirSync(primary, { recursive: true });
    writeFileSync(path.join(primary, ".env"), "SECRET=never-read\n");
    writeFileSync(path.join(primary, ".env.example"), "SECRET=\n");
    const r = rig({
      world,
      config: config({
        repositories: {
          widgets: { repository: REPO, repositoryId: REPO_ID, checkout: primary },
        },
      }),
    });
    const report = await r.dispatcher.doctor({ offline: true, repository: "widgets" });
    const env = report.checks.find((c) => c.id === "checkout:widgets");
    expect(env?.status).toBe("warn");
    expect(env?.detail).toContain(".env");
    expect(env?.detail).not.toContain(".env.example");
    expect(JSON.stringify(report)).not.toContain("never-read");
  });

  test("--repository scopes the repository checks to one entry; an unknown one is a usage error", async () => {
    const r = rig();
    const scoped = await r.dispatcher.doctor({ offline: true, repository: "widgets" });
    expect(scoped.checks.some((c) => c.id === "repository:widgets")).toBe(true);
    const e = await refusal(r.dispatcher.doctor({ offline: true, repository: "nope" }));
    expect(e.code).toBe("usage");
  });
});

// --- G: post-merge cleanup -----------------------------------------------------------------------

describe("G: cleanup after an owner's merge, governed and opt-in", () => {
  const SAFE = ["remove-checkout", "delete-local-branch", "mark-cleaned"];
  async function delivered(
    mode: "manual" | "plan" | "execute",
    over: Record<string, unknown> = {},
    port = true,
  ) {
    const world = newWorld();
    world.cleanup = port ? { steps: [...SAFE], results: [], calls: [] } : null;
    const r = rig({
      world,
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            cleanup: { mode, ...over },
          },
        },
      }),
    });
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const done = (await r.store.get(id)) as JobRecord;
    expect([done.state, done.pullRequest]).toEqual(["completed", 77]);
    return { r, id, head: done.verifiedHead ?? done.head ?? "" };
  }
  const merge = (r: ReturnType<typeof rig>, head: string, merged = true, open = false) =>
    r.world.prs.set(77, {
      open,
      merged,
      headSha: head,
      baseBranch: "main",
      sameRepository: true,
      initiative: { ticket: "ACME-101", issue: 12, digest: DIGEST },
    });
  const cleanupOf = async (r: ReturnType<typeof rig>, id: string) =>
    ((await r.store.get(id)) as JobRecord).cleanup;

  test("open pull request: awaiting merge, nothing planned or run", async () => {
    const { r, id, head } = await delivered("execute");
    merge(r, head, false, true);
    await r.dispatcher.reconcile();
    expect((await cleanupOf(r, id))?.state).toBe("awaiting-merge");
    expect(r.world.cleanup?.calls).toEqual([]);
  });

  test("execute: a merge at the published head is observed, cleaned once, and the delivery stays completed", async () => {
    const { r, id, head } = await delivered("execute");
    merge(r, head);
    await r.dispatcher.reconcile();
    await r.dispatcher.reconcile();
    const c = await cleanupOf(r, id);
    expect(c).toMatchObject({ state: "cleaned", pullRequest: 77, mergedHead: head });
    expect(r.world.cleanup?.calls).toEqual(["plan:ACME-101#77", "execute:ACME-101#77"]);
    expect((await r.store.get(id))?.state).toBe("completed");
    // The status names it beside the delivery, never instead of it.
    const s = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(s?.cleanup).toMatchObject({ state: "cleaned" });
  });

  test("manual (the default): a merge is observed and waits for the owner; nothing is deleted", async () => {
    const { r, id, head } = await delivered("manual");
    merge(r, head);
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({
      state: "awaiting-authorization",
      reason: "cleanup-manual",
    });
    expect(r.world.cleanup?.calls).toEqual([]);
  });

  test("plan: the exact steps are recorded and nothing runs", async () => {
    const { r, id, head } = await delivered("plan");
    merge(r, head);
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({ state: "eligible", steps: SAFE });
    expect(r.world.cleanup?.calls).toEqual(["plan:ACME-101#77"]);
  });

  test("closed without a merge is skipped; a head other than the published one is blocked", async () => {
    const a = await delivered("execute");
    merge(a.r, a.head, false, false);
    await a.r.dispatcher.reconcile();
    expect(await cleanupOf(a.r, a.id)).toMatchObject({
      state: "skipped",
      reason: "closed-unmerged",
    });
    const b = await delivered("execute");
    merge(b.r, "f".repeat(40));
    await b.r.dispatcher.reconcile();
    expect(await cleanupOf(b.r, b.id)).toMatchObject({ state: "blocked", reason: "head-changed" });
    expect([...(a.r.world.cleanup?.calls ?? []), ...(b.r.world.cleanup?.calls ?? [])]).toEqual([]);
  });

  test("a step the dispatcher was not allowed (remote branch, primary) waits for the owner", async () => {
    const { r, id, head } = await delivered("execute");
    (r.world.cleanup as NonNullable<World["cleanup"]>).steps = [
      "remove-checkout",
      "delete-remote-branch",
      "mark-cleaned",
    ];
    merge(r, head);
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({
      state: "awaiting-authorization",
      reason: "step-not-allowed",
      steps: ["remove-checkout", "delete-remote-branch", "mark-cleaned"],
    });
    expect(r.world.cleanup?.calls).toEqual(["plan:ACME-101#77"]);
  });

  test("a refusal (dirty checkout) is blocked with its code; a failure is retried and recovers", async () => {
    const a = await delivered("execute");
    (a.r.world.cleanup as NonNullable<World["cleanup"]>).results = ["refused"];
    merge(a.r, a.head);
    await a.r.dispatcher.reconcile();
    expect(await cleanupOf(a.r, a.id)).toMatchObject({ state: "blocked", reason: "policy-denied" });
    const b = await delivered("execute");
    (b.r.world.cleanup as NonNullable<World["cleanup"]>).results = [
      "throws",
      "incomplete",
      "cleaned",
    ];
    merge(b.r, b.head);
    await b.r.dispatcher.reconcile();
    expect((await cleanupOf(b.r, b.id))?.state).toBe("failed");
    await b.r.dispatcher.reconcile();
    expect((await cleanupOf(b.r, b.id))?.state).toBe("failed");
    await b.r.dispatcher.reconcile();
    expect((await cleanupOf(b.r, b.id))?.state).toBe("cleaned");
    expect((await b.r.store.get(b.id))?.state).toBe("completed");
  });

  test("the lifecycle refusing for want of a grant is awaiting-authorization, not a failure", async () => {
    const { r, id, head } = await delivered("execute");
    (r.world.cleanup as NonNullable<World["cleanup"]>).results = ["authorization-required"];
    merge(r, head);
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({
      state: "awaiting-authorization",
      reason: "authorization-required",
    });
  });

  test("an embedder without a cleanup port: the merge is observed and nothing else happens", async () => {
    const { r, id, head } = await delivered("execute", {}, false);
    merge(r, head);
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({
      state: "awaiting-authorization",
      reason: "cleanup-unsupported",
    });
  });

  test("an active revision of the same pull request holds cleanup back", async () => {
    const { r, id, head } = await delivered("execute");
    merge(r, head);
    const job = (await r.store.get(id)) as JobRecord;
    // A queued revision job for pull request 77.
    await r.store.record(
      {
        ...job.candidate,
        kind: "revision",
        revision: {
          pullRequest: 77,
          reviewedHead: head,
          reviewDigest: "c".repeat(64),
          reviewCommentId: 1,
        },
      },
      { priority: 0, deadlineHours: 24, maxQueue: 50 },
    );
    await r.dispatcher.reconcile();
    expect(await cleanupOf(r, id)).toMatchObject({ state: "blocked", reason: "revision-active" });
    expect(r.world.cleanup?.calls).toEqual([]);
  });
});

// --- H: lifecycle events delivered beside the journal ---------------------------------------------

describe("H: lifecycle events reach an opted-in webhook target, once, in scope", () => {
  const event = (
    key: string,
    repository = REPO,
    repositoryId = REPO_ID,
    at = "2026-12-15T09:00:00.000Z",
  ) =>
    lifecycleCloudEvent(
      { step: "verified", key, at, outcome: "succeeded", origin: "local-action" },
      { repositoryId, repository, initiative: "ACME-101" },
    );
  function producer(events: LifecycleCloudEvent[]): CloudEventProducer<LifecycleCloudEvent> {
    return {
      types: [LIFECYCLE_EVENT_TYPE],
      async page(cursor, limit) {
        const sorted = [...events].sort((a, b) =>
          lifecycleEventKey(a).localeCompare(lifecycleEventKey(b)),
        );
        const after = sorted
          .filter((e) => !cursor || lifecycleEventKey(e) > cursor)
          .slice(0, limit);
        return {
          events: after,
          nextCursor: after.at(-1)
            ? lifecycleEventKey(after.at(-1) as LifecycleCloudEvent)
            : cursor,
          more: false,
        };
      },
    };
  }
  const target = (lifecycle: boolean) =>
    config({
      events: {
        webhooks: [
          {
            id: "host",
            url: "http://127.0.0.1:9/events",
            secretEnv: "COMFORGE_WEBHOOK_SECRET",
            repositories: [REPO],
            ...(lifecycle ? { lifecycle: true } : {}),
          },
        ],
      },
    });

  test("in-scope events are sent once; another repository's are not; a target without the opt-in gets none", async () => {
    const o = observed();
    const events = [
      event("validations/0"),
      event("validations/1"),
      event("x/0", "globex/tools", 777),
    ];
    const r = rig({
      config: target(true),
      observability: { ...o.observability, lifecycle: producer(events) } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await r.dispatcher.deliverEvents();
    await r.dispatcher.deliverEvents();
    expect(o.posted.filter((t) => t === LIFECYCLE_EVENT_TYPE).length).toBe(2);

    const quiet = observed();
    const q = rig({
      config: target(false),
      observability: { ...quiet.observability, lifecycle: producer(events) } as never,
    });
    q.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await q.dispatcher.deliverEvents();
    expect(quiet.posted).not.toContain(LIFECYCLE_EVENT_TYPE);
  });

  test("issue #175 revision, R6: a fact older than the retention is never sent, and never resent each pass", async () => {
    const o = observed();
    const events = [
      event("validations/0", REPO, REPO_ID, "2026-10-01T09:00:00.000Z"),
      event("validations/1", REPO, REPO_ID, "2026-12-15T09:00:00.000Z"),
    ];
    const r = rig({
      config: target(true),
      observability: { ...o.observability, lifecycle: producer(events) } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    for (let i = 0; i < 3; i++) await r.dispatcher.deliverEvents();
    // Only the recent one, once: the old one is below the floor (the retention), not resent.
    expect(o.posted.filter((t) => t === LIFECYCLE_EVENT_TYPE).length).toBe(1);
  });

  test("issue #175 revision, R6: the delivered-id set is bounded; what falls out raises the floor, nothing is resent", async () => {
    const o = observed();
    const events = [1, 2, 3, 4].map((n) =>
      event(`validations/${n}`, REPO, REPO_ID, `2026-12-15T09:0${n}:00.000Z`),
    );
    const r = rig({
      config: target(true),
      observability: {
        ...o.observability,
        lifecycle: producer(events),
        lifecycleMaxSeen: 2,
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    for (let i = 0; i < 3; i++) await r.dispatcher.deliverEvents();
    expect(o.posted.filter((t) => t === LIFECYCLE_EVENT_TYPE).length).toBe(4);
    const st = o.observability.webhookState.read("host--lifecycle");
    expect(Object.keys(st.seen)).toHaveLength(2);
    // The floor is the newest time dropped; everything at or before it counts as sent.
    expect(st.floorAt).toBe("2026-12-15T09:02:00.000Z");
  });

  test("revision 2, R10: a late fact below the floor is not sent, and is reported as a gap", async () => {
    const o = observed();
    const events = [1, 2, 3, 4].map((n) =>
      event(`validations/${n}`, REPO, REPO_ID, `2026-12-15T09:0${n}:00.000Z`),
    );
    const r = rig({
      config: target(true),
      observability: {
        ...o.observability,
        lifecycle: producer(events),
        lifecycleMaxSeen: 2,
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    for (let i = 0; i < 3; i++) await r.dispatcher.deliverEvents();
    expect(o.observability.webhookState.read("host--lifecycle").gap?.lateBelowFloor ?? 0).toBe(0);
    // A fact recorded before the floor becomes readable only now (a repository unreadable for a while).
    events.push(event("validations/0", REPO, REPO_ID, "2026-12-15T09:00:30.000Z"));
    await r.dispatcher.deliverEvents();
    await r.dispatcher.deliverEvents();
    expect(o.posted.filter((t) => t === LIFECYCLE_EVENT_TYPE).length).toBe(4);
    const st = o.observability.webhookState.read("host--lifecycle");
    expect(st.gap?.lateBelowFloor).toBe(1);
    expect(st.gap?.lastAt).toBeTruthy();
    const s = (await r.dispatcher.status()).webhooks[0];
    expect(s?.lifecycle).toMatchObject({ floorAt: st.floorAt, lateBelowFloor: 1 });
  });

  test("issue #175 revision review: facts at the same instant as the floor are never resent", async () => {
    const o = observed();
    const events = [
      event("validations/1", REPO, REPO_ID, "2026-12-15T09:01:00.000Z"),
      event("validations/2", REPO, REPO_ID, "2026-12-15T09:02:00.000Z"),
      event("validations/3", REPO, REPO_ID, "2026-12-15T09:02:00.000Z"),
      event("validations/4", REPO, REPO_ID, "2026-12-15T09:03:00.000Z"),
    ];
    const r = rig({
      config: target(true),
      observability: {
        ...o.observability,
        lifecycle: producer(events),
        lifecycleMaxSeen: 2,
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    for (let i = 0; i < 5; i++) await r.dispatcher.deliverEvents();
    expect(o.posted.filter((t) => t === LIFECYCLE_EVENT_TYPE).length).toBe(4);
  });

  test("a receiver that is down keeps the lifecycle cursor where it was; the event arrives later", async () => {
    const o = observed();
    let up = false;
    const posted: string[] = [];
    const r = rig({
      config: target(true),
      observability: {
        ...o.observability,
        fetch: (async (_u: string, init?: RequestInit) => {
          if (!up) throw new Error("ECONNREFUSED");
          posted.push(JSON.parse(String(init?.body)).id);
          return new Response(null, { status: 204 });
        }) as unknown as typeof fetch,
        lifecycle: producer([event("validations/0")]),
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await r.dispatcher.deliverEvents();
    expect(posted).toEqual([]);
    up = true;
    r.clock.now += 24 * 3_600_000;
    await r.dispatcher.deliverEvents();
    expect(posted).toEqual([event("validations/0").id]);
  });
});

// --- review fixes (independent recovery/concurrency review) ---------------------------------------

describe("G review: cleanup claims, plans and revisions", () => {
  const SAFE = ["remove-checkout", "delete-local-branch", "mark-cleaned"];
  async function deliveredJob() {
    const world = newWorld();
    world.cleanup = { steps: [...SAFE], results: [], calls: [] };
    const r = rig({
      world,
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            cleanup: { mode: "execute" },
          },
        },
      }),
    });
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const done = (await r.store.get(id)) as JobRecord;
    const head = done.verifiedHead ?? done.head ?? "";
    r.world.prs.set(77, {
      open: false,
      merged: true,
      headSha: head,
      baseBranch: "main",
      sameRepository: true,
      initiative: { ticket: "ACME-101", issue: 12, digest: DIGEST },
    });
    return { r, id, head };
  }

  test("a stale cleaning claim (a crash after the claim) is taken again and finishes", async () => {
    const { r, id, head } = await deliveredJob();
    await r.store.update(id, (j) => ({
      ...j,
      cleanup: {
        state: "cleaning",
        reason: null,
        pullRequest: 77,
        mergedHead: head,
        publishedHead: head,
        mergeObservedAt: "2026-12-15T09:00:00.000Z",
        steps: SAFE,
        attempts: 1,
        claimedAt: "2026-12-15T09:00:00.000Z",
        updatedAt: "2026-12-15T09:00:00.000Z",
      },
    }));
    r.clock.now += 2 * 3_600_000;
    await r.dispatcher.reconcile();
    const c = ((await r.store.get(id)) as JobRecord).cleanup;
    expect(c).toMatchObject({ state: "cleaned", attempts: 2 });
    expect(r.world.cleanup?.calls.filter((x) => x.startsWith("execute"))).toEqual([
      "execute:ACME-101#77",
    ]);
  });

  test("a live claim of another process is left alone", async () => {
    const { r, id, head } = await deliveredJob();
    await r.store.update(id, (j) => ({
      ...j,
      cleanup: {
        state: "cleaning",
        reason: null,
        pullRequest: 77,
        mergedHead: head,
        publishedHead: head,
        mergeObservedAt: new Date(r.clock.now).toISOString(),
        steps: SAFE,
        attempts: 1,
        claimedAt: new Date(r.clock.now).toISOString(),
        updatedAt: new Date(r.clock.now).toISOString(),
      },
    }));
    await r.dispatcher.reconcile();
    expect(r.world.cleanup?.calls).toEqual([]);
  });

  test("a plan-only recover never runs a cleanup", async () => {
    const { r, id } = await deliveredJob();
    await r.dispatcher.recover(id, { execute: false, terminate: false }).catch(() => {});
    expect(r.world.cleanup?.calls).toEqual([]);
    expect(((await r.store.get(id)) as JobRecord).cleanup ?? null).toBe(null);
  });

  test("a cleaned job is never claimed again", async () => {
    const { r, id } = await deliveredJob();
    await r.dispatcher.reconcile();
    expect(((await r.store.get(id)) as JobRecord).cleanup?.state).toBe("cleaned");
    r.clock.now += 2 * 3_600_000;
    await r.dispatcher.reconcile();
    expect(r.world.cleanup?.calls.filter((x) => x.startsWith("execute")).length).toBe(1);
  });

  test("once a revision of the pull request is delivered, the original job leaves cleanup to it", async () => {
    const { r, id, head } = await deliveredJob();
    const job = (await r.store.get(id)) as JobRecord;
    const { job: revision } = await r.store.record(
      {
        ...job.candidate,
        kind: "revision",
        revision: {
          pullRequest: 77,
          reviewedHead: head,
          reviewDigest: "c".repeat(64),
          reviewCommentId: 1,
        },
      },
      { priority: 0, deadlineHours: 24, maxQueue: 50 },
    );
    await r.store.update(revision.operationId, (j) => ({ ...j, state: "completed" }));
    r.world.prs.set(77, {
      ...(r.world.prs.get(77) as NonNullable<ReturnType<typeof r.world.prs.get>>),
      headSha: "e".repeat(40),
    });
    await r.dispatcher.reconcile();
    expect(((await r.store.get(id)) as JobRecord).cleanup).toMatchObject({
      state: "skipped",
      reason: "revision-delivered",
    });
  });
});

describe("AUTH-06 review: a grant that can no longer launch is not live", () => {
  test("a grant bound to a specification that has since changed does not block a new one", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const [job] = await r.store.list();
    const id = (job as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    // The job's attempts are used up (limits.maxAttempts 2): its grant cannot launch again.
    await r.store.update(id, (j) => ({
      ...j,
      state: "failed",
      attempts: [1, 2].map((n) => ({
        n,
        agent: "claude-code",
        agentVersion: null,
        startedAt: new Date(r.clock.now).toISOString(),
        endedAt: new Date(r.clock.now).toISOString(),
        phase: "exited" as const,
        process: null,
        exit: null,
        outcome: null,
        outputDigest: null,
        outputTail: null,
      })),
    }));
    await r.dispatcher.authorize({ jobId: id, envelope: signedAuthorization(owner) });
    expect((await r.store.get(id))?.authorization?.source.kind).toBe("signed");
  });
});

describe("SEC-01 review: links deeper in the tree", () => {
  test("a .env link inside a package in node_modules, or a nested node_modules, is found", () => {
    const root = mkdtempSync(path.join(tmpdir(), "comforge-boundary-"));
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    writeFileSync(path.join(outside, ".env"), "X=1\n");
    const checkout = path.join(root, "checkout");
    mkdirSync(path.join(checkout, "node_modules", "pkg"), { recursive: true });
    symlinkSync(path.join(outside, ".env"), path.join(checkout, "node_modules", "pkg", ".env"));
    mkdirSync(path.join(checkout, "src", "node_modules", ".cache"), { recursive: true });
    symlinkSync(outside, path.join(checkout, "src", "node_modules", ".cache", "home"));
    const r = scanCheckoutBoundary(checkout);
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.name).sort()).toEqual([
      "node_modules/pkg/.env",
      "src/node_modules/.cache/home",
    ]);
  });
});

describe("H review: lifecycle delivery never skips, never drains", () => {
  const ev = (key: string, at: string, repository = REPO, repositoryId = REPO_ID) =>
    lifecycleCloudEvent(
      { step: "verified", key, at, outcome: "succeeded", origin: "local-action" },
      { repositoryId, repository, initiative: "ACME-101" },
    );
  const target = config({
    events: {
      webhooks: [
        {
          id: "host",
          url: "http://127.0.0.1:9/events",
          secretEnv: "COMFORGE_WEBHOOK_SECRET",
          repositories: [REPO],
          lifecycle: true,
        },
      ],
    },
  });
  function live(events: LifecycleCloudEvent[]): CloudEventProducer<LifecycleCloudEvent> {
    return {
      types: [LIFECYCLE_EVENT_TYPE],
      async page(cursor, limit) {
        const sorted = [...events].sort((a, b) =>
          lifecycleEventKey(a).localeCompare(lifecycleEventKey(b)),
        );
        const after = sorted.filter((e) => !cursor || lifecycleEventKey(e) > cursor);
        const page = after.slice(0, limit);
        return {
          events: page,
          nextCursor: page.at(-1) ? lifecycleEventKey(page.at(-1) as LifecycleCloudEvent) : cursor,
          more: after.length > page.length,
        };
      },
    };
  }

  test("a fact that appears later with an earlier time (an unreadable repository read again) is still sent", async () => {
    const o = observed();
    const events = [ev("validations/5", "2026-12-15T09:50:00.000Z")];
    const ids: string[] = [];
    const r = rig({
      config: target,
      observability: {
        ...o.observability,
        fetch: (async (_u: string, init?: RequestInit) => {
          ids.push(JSON.parse(String(init?.body)).id);
          return new Response(null, { status: 204 });
        }) as unknown as typeof fetch,
        lifecycle: live(events),
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await r.dispatcher.deliverEvents();
    // An hour older than what was delivered: a time cursor would pass it over.
    events.push(ev("validations/1", "2026-12-15T08:00:00.000Z"));
    await r.dispatcher.deliverEvents();
    await r.dispatcher.deliverEvents();
    expect(ids).toEqual([events[0]?.id, events[1]?.id]);
  });

  test("a receiver that refuses the type (not opted in) keeps the history for later, not drained", async () => {
    const o = observed();
    let accept = false;
    const ids: string[] = [];
    const r = rig({
      config: target,
      observability: {
        ...o.observability,
        fetch: (async (_u: string, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body));
          if (body.type === LIFECYCLE_EVENT_TYPE && !accept)
            return new Response(JSON.stringify({ error: "invalid:type" }), { status: 422 });
          ids.push(body.id);
          return new Response(null, { status: 204 });
        }) as unknown as typeof fetch,
        lifecycle: live([
          ev("validations/0", "2026-12-15T09:00:00.000Z"),
          ev("validations/1", "2026-12-15T09:01:00.000Z"),
        ]),
      } as never,
    });
    r.env.COMFORGE_WEBHOOK_SECRET = "s".repeat(32);
    await r.dispatcher.deliverEvents();
    expect(ids).toEqual([]);
    accept = true;
    r.clock.now += 24 * 3_600_000;
    await r.dispatcher.deliverEvents();
    expect(ids.length).toBe(2);
  });

  test("the contract refuses an absolute path as an identifier", () => {
    const e = ev("validations/0", "2026-12-15T09:00:00.000Z");
    const p = parseLifecycleEvent({
      ...e,
      data: { ...e.data, detail: { where: ["", "Users", "someone"].join("/") } },
    });
    expect(p.ok).toBe(false);
  });
});

describe("RUN-01 review: the heartbeat is the loop's, not the timer's", () => {
  test("a scan stuck on a hung read lets the heartbeat go stale; progress refreshes it", async () => {
    const o = observed();
    const r = rig({
      config: config({ events: { staleAfterSeconds: 60 } }),
      observability: o.observability as never,
    });
    let release: () => void = () => {};
    r.world.discoverGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const drain = new AbortController();
    const watching = r.dispatcher.watch({
      drain: drain.signal,
      abort: drain.signal,
      maxCycles: 1,
      sleep: async () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    // Past staleness while the scan hangs: the pulse keeps running but writes no heartbeat.
    r.clock.now += 5 * 60_000;
    const before = o.beats.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(o.beats.length).toBe(before);
    release();
    await watching;
    // The cycle finished: progress, and its heartbeat.
    expect(o.beats.length).toBeGreaterThan(before);
  });
});
