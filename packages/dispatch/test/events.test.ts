import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CLOUD_EVENT_TYPES,
  ConfigError,
  type DispatchCloudEvent,
  type DispatchEvent,
  deliverWebhooks,
  fileWebhookState,
  type JobRecord,
  parseDispatchConfig,
  SCHEMAS,
  signWebhook,
  subscribe,
  toCloudEvent,
  verifyWebhook,
  type WebhookTarget,
} from "../src/index.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Made per run: a signing key is never a committed literal, even in a test.
const SECRET = randomBytes(24).toString("base64url");
const env = { HOOK_SECRET: SECRET };
const servers: { stop(force?: boolean): void }[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop(true);
});

/** A real HTTP receiver on loopback that verifies, deduplicates and can be made to fail. */
function receiver(clock: () => number = Date.now) {
  const state = {
    mode: "up" as "up" | "down" | "lose-first-ack",
    requests: 0,
    accepted: [] as DispatchCloudEvent[],
    seen: new Set<string>(),
    rejected: 0,
    lostAcks: 0,
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      state.requests++;
      const body = await req.text();
      if (state.mode === "down") return new Response("down", { status: 503 });
      const v = verifyWebhook({ body, headers: req.headers, secret: SECRET, nowMs: clock() });
      if (!v.ok) {
        state.rejected++;
        return new Response(v.reason, { status: 401 });
      }
      // Durable acceptance first (deduplicated by id), then the answer.
      if (!state.seen.has(v.id)) {
        state.seen.add(v.id);
        state.accepted.push(JSON.parse(body));
      }
      if (state.mode === "lose-first-ack" && state.lostAcks === 0) {
        state.lostAcks++;
        return new Response("accepted, but the answer is lost", { status: 500 });
      }
      return new Response(null, { status: 204 });
    },
  });
  servers.push(server);
  return { state, url: `http://127.0.0.1:${server.port}/hooks` };
}

function event(n: number, repository = REPO, repositoryId = REPO_ID): DispatchEvent {
  return {
    schema: SCHEMAS.event,
    eventId: `job-${repository.replace("/", "-")}:${n}`,
    jobId: `job-${repository.replace("/", "-")}`,
    sequence: n,
    at: `2026-12-15T10:00:${String(n).padStart(2, "0")}.000Z`,
    type: n === 1 ? "discovered" : "transition",
    repositoryId,
    repository,
    ticket: "ACME-101",
    kind: "initial",
    ...(n === 1
      ? {}
      : { from: "ready" as const, to: n === 3 ? ("blocked" as const) : ("running" as const) }),
  };
}

/** A journal as an event source, paged like the dispatcher's. */
function journal(events: DispatchEvent[]) {
  const key = (e: DispatchEvent) => `${e.at}|${e.jobId}|${String(e.sequence).padStart(10, "0")}`;
  return {
    async events(o: { since?: string; limit?: number }) {
      const all = [...events].sort((a, b) => key(a).localeCompare(key(b)));
      const after = o.since ? all.filter((e) => key(e) > (o.since as string)) : all;
      const page = after.slice(0, o.limit ?? 100);
      return {
        events: page,
        nextCursor: page.at(-1) ? key(page.at(-1) as DispatchEvent) : null,
        more: after.length > page.length,
      };
    },
  };
}

const target = (url: string, over: Partial<WebhookTarget> = {}): WebhookTarget => ({
  id: "hooks",
  url,
  secretEnv: "HOOK_SECRET",
  repositories: [REPO],
  ...over,
});

describe("CloudEvents envelope", () => {
  test("a run's journal maps to CloudEvents 1.0 with stable ids, identifiers only", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.list())[0] as JobRecord;
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const page = await r.dispatcher.events({});
    expect(page.events.length).toBeGreaterThan(2);
    const cloud = page.events.map(toCloudEvent);
    for (const c of cloud) {
      expect(c.specversion).toBe("1.0");
      expect(c.source).toBe(`urn:comforge:repository:${REPO_ID}:dispatcher`);
      expect(Object.values(CLOUD_EVENT_TYPES)).toContain(c.type);
      expect(c.subject).toBe(`jobs/${job.operationId}`);
      expect(c.data.schemaVersion).toBe(1);
      expect(c.data.repositoryId).toBe(String(REPO_ID));
      expect(c.data.correlationId).toBe(job.operationId);
    }
    expect(new Set(cloud.map((c) => c.id)).size).toBe(cloud.length);
    // The same journal event always gives the same envelope.
    expect(toCloudEvent(page.events[0] as DispatchEvent)).toEqual(cloud[0] as DispatchCloudEvent);
    // No host path, prompt or output: the checkout path never appears.
    expect(JSON.stringify(cloud)).not.toContain(r.world.root);
  });

  test("severity follows the state: blocked and uncertain warn, failed is an error", () => {
    expect(toCloudEvent(event(3)).data.severity).toBe("warning");
    expect(toCloudEvent({ ...event(2), to: "failed" }).data.severity).toBe("error");
    expect(toCloudEvent(event(1)).data.severity).toBe("info");
  });
});

describe("webhook signatures", () => {
  const body = JSON.stringify(toCloudEvent(event(1)));
  const now = Date.parse("2026-12-15T10:00:00Z");
  const ts = Math.floor(now / 1000);
  const headers = {
    "webhook-id": "job-acme-widgets:1",
    "webhook-timestamp": String(ts),
    "webhook-signature": signWebhook(SECRET, "job-acme-widgets:1", ts, body),
  };

  test("a delivery verifies over the exact raw body", () => {
    expect(verifyWebhook({ body, headers, secret: SECRET, nowMs: now })).toEqual({
      ok: true,
      id: "job-acme-widgets:1",
      timestamp: ts,
    });
  });

  test("an altered body, another secret, a stale timestamp or missing headers are refused", () => {
    expect(verifyWebhook({ body: `${body} `, headers, secret: SECRET, nowMs: now })).toMatchObject({
      reason: "bad-signature",
    });
    expect(verifyWebhook({ body, headers, secret: "other", nowMs: now })).toMatchObject({
      reason: "bad-signature",
    });
    expect(verifyWebhook({ body, headers, secret: SECRET, nowMs: now + 301_000 })).toMatchObject({
      reason: "stale",
    });
    expect(
      verifyWebhook({
        body,
        headers: { ...headers, "webhook-id": undefined },
        secret: SECRET,
        nowMs: now,
      }),
    ).toMatchObject({ reason: "missing-headers" });
  });

  test("several signatures (a secret being rotated): one valid is enough", () => {
    const rotated = { ...headers, "webhook-signature": `v1,AAAA ${headers["webhook-signature"]}` };
    expect(verifyWebhook({ body, headers: rotated, secret: SECRET, nowMs: now }).ok).toBe(true);
  });
});

describe("webhook delivery: down, retry, restart, replay, deduplicate", () => {
  test("a receiver that is down keeps the cursor; after its backoff and a restart everything arrives once", async () => {
    const rx = receiver(() => now);
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const events = [event(1), event(2), event(3)];
    let now = Date.parse("2026-12-15T11:00:00Z");
    const pass = (state = fileWebhookState(dir)) =>
      deliverWebhooks({
        targets: [target(rx.url)],
        source: journal(events),
        state,
        env,
        fetch,
        now: () => now,
      });

    rx.state.mode = "down";
    const [down] = await pass();
    expect(down).toMatchObject({ status: "failed", delivered: 0, lastStatus: 503 });
    expect(fileWebhookState(dir).read("hooks")).toMatchObject({ cursor: null, failures: 1 });

    // Before its backoff ends nothing is sent at all.
    const before = rx.state.requests;
    const [waiting] = await pass();
    expect(waiting?.status).toBe("waiting");
    expect(rx.state.requests).toBe(before);

    // The receiver is back; the dispatcher restarted (a new state store over the same directory).
    rx.state.mode = "lose-first-ack";
    now += 31_000;
    const [first] = await pass(fileWebhookState(dir));
    // The first event was accepted but its answer was lost: the pass stops there.
    expect(first?.status).toBe("failed");
    now += 61_000;
    const [replay] = await pass(fileWebhookState(dir));
    expect(replay).toMatchObject({ status: "ok", delivered: 3 });
    // At least once on the wire, exactly once after the receiver's deduplication.
    expect(rx.state.accepted.map((e) => e.id)).toEqual(events.map((e) => e.eventId));
    expect(rx.state.rejected).toBe(0);
    expect(fileWebhookState(dir).read("hooks")).toMatchObject({ failures: 0, delivered: 3 });

    // Caught up: the next pass sends nothing.
    const sent = rx.state.requests;
    const [idle] = await pass(fileWebhookState(dir));
    expect(idle).toMatchObject({ status: "caught-up", delivered: 0 });
    expect(rx.state.requests).toBe(sent);
  });

  test("the backoff is bounded: 30 s doubling, never more than an hour", async () => {
    const { webhookBackoffMs } = await import("../src/events.ts");
    expect([1, 2, 3, 10, 50].map(webhookBackoffMs)).toEqual([
      30_000, 60_000, 120_000, 3_600_000, 3_600_000,
    ]);
  });

  test("a missing secret sends nothing", async () => {
    const rx = receiver();
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const [r] = await deliverWebhooks({
      targets: [target(rx.url)],
      source: journal([event(1)]),
      state: fileWebhookState(dir),
      env: {},
      fetch,
      now: Date.now,
    });
    expect(r?.status).toBe("secret-missing");
    expect(rx.state.requests).toBe(0);
  });

  test("a redirect is not followed: it counts as a failure", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.redirect("https://example.invalid/", 307),
    });
    servers.push(server);
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const [r] = await deliverWebhooks({
      targets: [target(`http://127.0.0.1:${server.port}/`)],
      source: journal([event(1)]),
      state: fileWebhookState(dir),
      env,
      fetch,
      now: Date.now,
    });
    expect(r).toMatchObject({ status: "failed", lastStatus: 307 });
  });
});

describe("scope: a target receives only its own repositories", () => {
  test("another repository's events never reach it, and its cursor still moves past them", async () => {
    const rx = receiver();
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const events = [event(1), event(1, "other/tenant", 99), event(2), event(2, "other/tenant", 99)];
    const [r] = await deliverWebhooks({
      targets: [target(rx.url)],
      source: journal(events),
      state: fileWebhookState(dir),
      env,
      fetch,
      now: Date.now,
    });
    expect(r).toMatchObject({ delivered: 2, skipped: 2 });
    expect(rx.state.accepted.every((e) => e.data.repository === REPO)).toBe(true);
  });

  test("the configuration refuses a target for a repository it does not serve, plain HTTP off this machine, credentials in the URL, and a secret an agent would receive", () => {
    const base = (hook: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      schema: SCHEMAS.config,
      repositories: {
        widgets: { repository: REPO, repositoryId: REPO_ID, checkout: "/srv/agent/widgets" },
      },
      events: {
        webhooks: [
          {
            id: "hooks",
            url: "https://hooks.example.com/x",
            secretEnv: "HOOK_SECRET",
            repositories: [REPO],
            ...hook,
          },
        ],
      },
      ...extra,
    });
    expect(parseDispatchConfig(base({})).events.webhooks).toHaveLength(1);
    expect(() => parseDispatchConfig(base({ repositories: ["other/tenant"] }))).toThrow(
      ConfigError,
    );
    expect(() => parseDispatchConfig(base({ url: "http://hooks.example.com/x" }))).toThrow(
      ConfigError,
    );
    const withCredentials = new URL("https://hooks.example.com/x");
    withCredentials.username = "user";
    withCredentials.password = "pw";
    expect(() => parseDispatchConfig(base({ url: withCredentials.href }))).toThrow(ConfigError);
    expect(
      parseDispatchConfig(base({ url: "http://127.0.0.1:8080/x" })).events.webhooks,
    ).toHaveLength(1);
    expect(() =>
      parseDispatchConfig(
        base(
          {},
          {
            agents: {
              default: "claude-code",
              allowed: ["claude-code"],
              clients: { "claude-code": { passEnv: ["HOOK_SECRET"] } },
            },
          },
        ),
      ),
    ).toThrow(ConfigError);
  });
});

describe("heartbeat and polling", () => {
  test("status calls a dispatcher stale until a cycle ran, and again once its heartbeat ages", async () => {
    let beat: string | null = null;
    const r = rig({
      observability: {
        webhookState: fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-"))),
        fetch,
        heartbeat: {
          read: () => beat,
          write: (at) => {
            beat = at;
          },
        },
      },
    });
    expect((await r.dispatcher.status()).heartbeat).toMatchObject({ at: null, stale: true });
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.list())[0] as JobRecord;
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.dispatcher.status()).heartbeat).toMatchObject({ stale: false, ageSeconds: 0 });
    r.clock.now += 901_000;
    expect((await r.dispatcher.status()).heartbeat).toMatchObject({ stale: true, ageSeconds: 901 });
  });

  test("a run delivers to the configured webhook after its cycle, from the real journal", async () => {
    const clock = { now: Date.parse("2026-12-15T10:00:00Z") };
    const rx = receiver(() => clock.now);
    let beat: string | null = null;
    const r = rig({
      clock,
      config: config({ events: { webhooks: [target(rx.url)] } }),
      observability: {
        webhookState: fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-"))),
        fetch,
        heartbeat: {
          read: () => beat,
          write: (at) => {
            beat = at;
          },
        },
      },
    });
    r.env.HOOK_SECRET = SECRET;
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.list())[0] as JobRecord;
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const journalIds = (await r.dispatcher.events({})).events.map((e) => e.eventId);
    expect(rx.state.accepted.map((e) => e.id)).toEqual(journalIds);
    expect((await r.dispatcher.status()).webhooks[0]).toMatchObject({
      id: "hooks",
      delivered: journalIds.length,
      failures: 0,
    });
  });

  test("without MCP subscriptions a consumer polls by cursor; a failing handler resumes at the event it failed", async () => {
    const events = [event(1), event(2), event(3)];
    const handled: string[] = [];
    let saved: string | null = null;
    let fail = true;
    const handler = (e: DispatchCloudEvent) => {
      if (e.data.sequence === 2 && fail) {
        fail = false;
        throw new Error("consumer down");
      }
      handled.push(e.id);
    };
    await expect(
      subscribe(journal(events), handler, {
        once: true,
        checkpoint: (c) => {
          saved = c;
        },
      }),
    ).rejects.toThrow("consumer down");
    expect(handled).toEqual([events[0]?.eventId]);
    const resumed = await subscribe(journal(events), handler, {
      once: true,
      cursor: saved,
      checkpoint: (c) => {
        saved = c;
      },
    });
    // At least once: the restart re-reads the lookback window, so event 1 may come again; a
    // consumer deduplicates by id. Event 2, which failed, is delivered; nothing is skipped.
    expect([...new Set(handled)]).toEqual(events.map((e) => e.eventId));
    expect(handled.filter((id) => id === events[1]?.eventId)).toHaveLength(1);
    expect(resumed.delivered).toBeGreaterThanOrEqual(2);
  });

  test("an event committed late, behind the cursor, is still delivered once (the lookback)", async () => {
    const rx = receiver(() => Date.parse("2026-12-15T11:00:00Z"));
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const now = Date.parse("2026-12-15T11:00:00Z");
    // Job B's event is visible first; job A's, stamped earlier, commits after the first pass.
    const late = {
      ...event(2, REPO),
      jobId: "job-a",
      eventId: "job-a:1",
      sequence: 1,
      at: "2026-12-15T10:00:01.000Z",
    };
    const early = {
      ...event(1, REPO),
      jobId: "job-b",
      eventId: "job-b:1",
      at: "2026-12-15T10:00:05.000Z",
    };
    const visible: DispatchEvent[] = [early];
    const pass = () =>
      deliverWebhooks({
        targets: [target(rx.url)],
        source: journal(visible),
        state: fileWebhookState(dir),
        env,
        fetch,
        now: () => now,
      });
    await pass();
    visible.push(late);
    await pass();
    await pass();
    expect(rx.state.accepted.map((e) => e.id).sort()).toEqual(["job-a:1", "job-b:1"]);
    expect(rx.state.requests).toBe(2);
  });

  test("Standard Webhooks secrets (whsec_) sign with their decoded key; a short secret sends nothing", async () => {
    const { webhookKey } = await import("../src/events.ts");
    const raw = randomBytes(24);
    expect(webhookKey(`whsec_${raw.toString("base64")}`).equals(raw)).toBe(true);
    const rx = receiver();
    const [r] = await deliverWebhooks({
      targets: [target(rx.url)],
      source: journal([event(1)]),
      state: fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-"))),
      env: { HOOK_SECRET: "short" },
      fetch,
      now: Date.now,
    });
    expect(r?.status).toBe("secret-missing");
    expect(rx.state.requests).toBe(0);
  });

  test("a damaged or planted state file cannot skip events or suspend a target", async () => {
    const { writeFileSync } = await import("node:fs");
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-hooks-"));
    const { mkdirSync } = await import("node:fs");
    mkdirSync(path.join(dir, "webhooks"), { recursive: true });
    writeFileSync(
      path.join(dir, "webhooks", "hooks.json"),
      JSON.stringify({ cursor: "~", nextAttemptAt: "never" }),
    );
    expect(fileWebhookState(dir).read("hooks")).toMatchObject({
      cursor: null,
      nextAttemptAt: null,
    });
  });

  test("a header Node gives as an array gets a verdict, not an exception", () => {
    const v = verifyWebhook({
      body: "{}",
      headers: { "webhook-id": ["a", "b"] as unknown as string },
      secret: SECRET,
    });
    expect(v.ok).toBe(false);
  });

  test("a filter narrows the subscription by type and repository", async () => {
    const got: string[] = [];
    await subscribe(
      journal([event(1), event(2), event(1, "other/tenant", 99)]),
      (e) => {
        got.push(e.id);
      },
      {
        once: true,
        filter: { repositories: [REPO], types: [CLOUD_EVENT_TYPES.transition] },
      },
    );
    expect(got).toEqual([event(2).eventId]);
  });
});
