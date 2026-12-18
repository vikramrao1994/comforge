import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type DispatchCloudEvent,
  type DispatchEvent,
  deliverWebhooks,
  fileWebhookState,
  heartbeatEvent,
  type JobRecord,
  lifecycleRefusalEvent,
  SCHEMAS,
  signWebhook,
  toCloudEvent,
} from "../src/index.ts";
import { LIFECYCLE_EVENT_TYPE, lifecycleCloudEvent } from "../src/lifecycle.ts";
import {
  createDispatchReceiver,
  createFeedReader,
  type DispatchReceiver,
  type FeedStorePort,
  openEventStore,
  openStoreReader,
  parseDispatchEvent,
  RECEIVER_CONFIG_SCHEMA,
  type ReceiverConfig,
  ReceiverConfigSchema,
  repositoryKey,
  type StoredEvent,
} from "../src/receiver.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Made per run: a signing key is never a committed literal, even in a test.
const SECRET_A = randomBytes(24).toString("base64url");
const SECRET_B = randomBytes(24).toString("base64url");
const OTHER = "globex/tools";
const OTHER_ID = 777;
const JOB = `job-${"a".repeat(32)}`;
const JOB_2 = `job-${"b".repeat(32)}`;

const open: DispatchReceiver[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.close();
});

function cfg(over: Partial<ReceiverConfig> = {}): ReceiverConfig {
  return ReceiverConfigSchema.parse({
    schema: RECEIVER_CONFIG_SCHEMA,
    sources: [
      { id: "alice-laptop", secretEnv: "SOURCE_A", repositories: [REPO] },
      { id: "globex-ci", secretEnv: "SOURCE_B", repositories: [OTHER] },
    ],
    ...over,
  });
}

function setup(
  options: {
    env?: Record<string, string | undefined>;
    config?: ReceiverConfig;
    dir?: string;
    clock?: { now: number };
  } = {},
) {
  const dir = options.dir ?? mkdtempSync(path.join(tmpdir(), "comforge-receiver-"));
  const config = options.config ?? cfg();
  const clock = options.clock ?? { now: Date.parse("2026-12-16T10:00:00Z") };
  const store = openEventStore(dir, config.retention);
  const receiver = createDispatchReceiver({
    config,
    store,
    env: options.env ?? { SOURCE_A: SECRET_A, SOURCE_B: SECRET_B },
    now: () => clock.now,
  });
  open.push(receiver);
  const reader = openStoreReader(dir, {
    sources: config.sources,
    staleAfterSeconds: config.staleAfterSeconds,
    now: () => clock.now,
  });
  return { dir, receiver, reader, clock, config };
}

function journalEvent(
  n: number,
  over: Partial<DispatchEvent> = {},
  jobId = JOB,
): DispatchCloudEvent {
  return toCloudEvent({
    schema: SCHEMAS.event,
    eventId: `${jobId}:${n}`,
    jobId,
    sequence: n,
    at: new Date(Date.parse("2026-12-16T09:59:00Z") + n * 1000).toISOString(),
    type: n === 1 ? "discovered" : "transition",
    repositoryId: REPO_ID,
    repository: REPO,
    ticket: "ACME-101",
    kind: "initial",
    ...(n === 1 ? {} : { from: "ready" as const, to: "running" as const }),
    ...over,
  });
}

function delivery(
  event: unknown,
  secret: string,
  nowMs: number,
  over: { id?: string; body?: string } = {},
) {
  const body = over.body ?? JSON.stringify(event);
  const id = over.id ?? (event as { id: string }).id;
  const ts = Math.floor(nowMs / 1000);
  return new Request("https://receiver.example/hooks", {
    method: "POST",
    headers: {
      "content-type": "application/cloudevents+json",
      "webhook-id": id,
      "webhook-timestamp": String(ts),
      "webhook-signature": signWebhook(secret, id, ts, body),
    },
    body,
  });
}

const send = async (r: DispatchReceiver, req: Request) => {
  const res = await r.handle(req);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("receiver: what it accepts", () => {
  test("a signed event in scope is stored durably and read back through the feed", async () => {
    const s = setup();
    const out = await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    expect(out).toEqual({ status: 200, body: { accepted: "stored", seq: 1 } });
    await send(s.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now));
    const feed = s.reader.feed(REPO.toUpperCase());
    expect(feed?.status()).toMatchObject({
      repository: REPO,
      repositoryId: String(REPO_ID),
      events: { retained: 2, oldestSeq: 1, newestSeq: 2 },
      heartbeat: { state: "fresh", ageSeconds: 0 },
      jobs: { total: 1, byState: { running: 1 } },
    });
    expect(feed?.jobs().jobs[0]).toMatchObject({ jobId: JOB, state: "running", partial: false });
    expect(feed?.job(JOB)?.events.map((e) => e.seq)).toEqual([1, 2]);
    // Files are private to the receiver's user.
    const file = path.join(s.dir, "repositories", `${repositoryKey(REPO)}.jsonl`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test("a replayed or retried delivery is answered 2xx and stored once", async () => {
    const s = setup();
    const e = journalEvent(1);
    expect((await send(s.receiver, delivery(e, SECRET_A, s.clock.now))).body.accepted).toBe(
      "stored",
    );
    s.clock.now += 60_000;
    expect((await send(s.receiver, delivery(e, SECRET_A, s.clock.now))).body.accepted).toBe(
      "duplicate",
    );
    expect(s.reader.feed(REPO)?.status().events.retained).toBe(1);
    expect(s.receiver.stats()).toMatchObject({ stored: 1, duplicates: 1 });
  });

  test("a captured delivery replayed after the tolerance is refused as stale", async () => {
    const s = setup();
    const captured = delivery(journalEvent(1), SECRET_A, s.clock.now);
    s.clock.now += 301_000;
    expect((await send(s.receiver, captured)).status).toBe(401);
    expect(s.receiver.stats().rejected).toEqual({ stale: 1 });
    expect(s.reader.feed(REPO)?.status().events.retained).toBe(0);
  });

  test("a restarted receiver keeps deduplicating and never reuses a sequence", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    s.receiver.close();
    open.splice(0);
    const again = setup({ dir: s.dir, clock: s.clock });
    expect(
      (await send(again.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now))).body,
    ).toEqual({ accepted: "duplicate" });
    expect(
      (await send(again.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now))).body,
    ).toEqual({ accepted: "stored", seq: 2 });
  });

  test("one writer per store: a second receiver on the same directory is refused", () => {
    const s = setup();
    expect(() => openEventStore(s.dir, s.config.retention)).toThrow(/has a writer already/);
  });
});

describe("receiver: tenancy and credentials", () => {
  test("a source cannot write another tenant's repository, even with a valid signature", async () => {
    const s = setup();
    const foreign = journalEvent(1, { repository: OTHER, repositoryId: OTHER_ID });
    // Signed by A, who may report only acme/widgets.
    expect((await send(s.receiver, delivery(foreign, SECRET_A, s.clock.now))).status).toBe(403);
    expect(s.reader.feed(OTHER)?.status().events.retained).toBe(0);
    // B may report globex/tools, and only that.
    expect((await send(s.receiver, delivery(foreign, SECRET_B, s.clock.now))).status).toBe(200);
    expect((await send(s.receiver, delivery(journalEvent(2), SECRET_B, s.clock.now))).status).toBe(
      403,
    );
    expect(s.receiver.stats().rejected).toEqual({ "out-of-scope": 2 });
  });

  test("a revoked secret (removed from the receiver's environment) verifies nothing", async () => {
    const s = setup({ env: { SOURCE_B: SECRET_B } });
    expect((await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now))).status).toBe(
      401,
    );
    // A wrong or guessed secret is the same refusal.
    const guess = randomBytes(24).toString("base64url");
    expect((await send(s.receiver, delivery(journalEvent(1), guess, s.clock.now))).status).toBe(
      401,
    );
    expect(s.receiver.stats().rejected).toEqual({ "bad-signature": 2 });
  });

  test("a secret shorter than 16 bytes accepts nothing", async () => {
    const s = setup({ env: { SOURCE_A: "short", SOURCE_B: SECRET_B } });
    expect((await send(s.receiver, delivery(journalEvent(1), "short", s.clock.now))).status).toBe(
      401,
    );
  });

  test("a repository's id is pinned to its name: a second id for the same name is refused", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const sameNameOtherId = journalEvent(2, { repositoryId: 999 });
    expect((await send(s.receiver, delivery(sameNameOtherId, SECRET_A, s.clock.now))).status).toBe(
      409,
    );
  });

  test("a sender claiming another tenant's repository id first locks nobody out", async () => {
    const s = setup();
    // A reports its own repository under the id that belongs to globex/tools.
    const claim = journalEvent(1, { repositoryId: OTHER_ID });
    expect((await send(s.receiver, delivery(claim, SECRET_A, s.clock.now))).status).toBe(200);
    // The real owner of that id still reports its own repository.
    const real = journalEvent(1, { repository: OTHER, repositoryId: OTHER_ID }, JOB_2);
    expect((await send(s.receiver, delivery(real, SECRET_B, s.clock.now))).status).toBe(200);
    expect(
      s.reader
        .feed(OTHER)
        ?.jobs()
        .jobs.map((j) => j.jobId),
    ).toEqual([JOB_2]);
    expect(
      s.reader
        .feed(REPO)
        ?.jobs()
        .jobs.map((j) => j.jobId),
    ).toEqual([JOB]);
  });

  test("a declared repository has a feed before its first event: idle is seen by heartbeat", async () => {
    const s = setup();
    const feed = s.reader.feed(REPO);
    expect(feed?.status()).toMatchObject({
      schema: "comforge-dispatch-feed/v1",
      repositoryId: null,
      events: { retained: 0 },
      heartbeat: { state: "never" },
    });
    await send(
      s.receiver,
      delivery(heartbeatEvent(new Date(s.clock.now).toISOString()), SECRET_A, s.clock.now),
    );
    expect(feed?.status().heartbeat.state).toBe("fresh");
    expect(s.reader.feed("nobody/declared")).toBeNull();
  });

  test("a reader's heartbeat counts only the sources allowed that repository", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    s.clock.now += 1_000_000;
    // B's heartbeat says nothing about acme/widgets.
    const beat = heartbeatEvent(new Date(s.clock.now).toISOString());
    expect((await send(s.receiver, delivery(beat, SECRET_B, s.clock.now))).body).toEqual({
      accepted: "heartbeat",
    });
    expect(s.reader.feed(REPO)?.status().heartbeat).toMatchObject({
      state: "stale",
      ageSeconds: 1000,
    });
    await send(s.receiver, delivery(beat, SECRET_A, s.clock.now));
    expect(s.reader.feed(REPO)?.status().heartbeat).toMatchObject({
      state: "fresh",
      ageSeconds: 0,
    });
  });
});

describe("receiver: the contract it enforces", () => {
  test("free text, unknown fields and inconsistent identities are refused before storage", async () => {
    const s = setup();
    const base = journalEvent(2);
    const cases: [string, unknown][] = [
      [
        "detail with prose",
        { ...base, data: { ...base.data, detail: { note: "the token is ghp_..." } } },
      ],
      ["unknown data field", { ...base, data: { ...base.data, output: "agent said" } }],
      ["unknown envelope field", { ...base, extension: "x" }],
      ["id not the job's", { ...base, id: `${JOB}:9` }],
      ["source of another repository", { ...base, source: "urn:comforge:repository:1:dispatcher" }],
      ["unknown type", { ...base, type: "io.comforge.dispatch.job.exploded.v1" }],
      ["transition without a state", { ...base, data: { ...base.data, to: undefined } }],
      ["not a state", { ...base, data: { ...base.data, to: "merged" } }],
    ];
    for (const [name, event] of cases) {
      const body = JSON.stringify(event);
      const id = (event as { id: string }).id;
      const out = await send(s.receiver, delivery(event, SECRET_A, s.clock.now, { id, body }));
      expect({ name, status: out.status }).toEqual({ name, status: 422 });
    }
    expect(s.reader.feed(REPO)?.status().events.retained).toBe(0);
  });

  test("a webhook-id that is not the event's id is refused", async () => {
    const s = setup();
    const e = journalEvent(1);
    const out = await send(s.receiver, delivery(e, SECRET_A, s.clock.now, { id: "other-id" }));
    expect(out).toEqual({ status: 422, body: { error: "id-mismatch" } });
  });

  test("a body over the bound is refused without being read further", async () => {
    const s = setup();
    const e = journalEvent(1);
    const body = JSON.stringify({ ...e, pad: "x".repeat(20_000) });
    expect((await send(s.receiver, delivery(e, SECRET_A, s.clock.now, { body }))).status).toBe(413);
  });

  test("the parser accepts exactly what toCloudEvent produces", () => {
    for (let n = 1; n <= 3; n++)
      expect(parseDispatchEvent(JSON.stringify(journalEvent(n))).ok).toBe(true);
    expect(parseDispatchEvent(JSON.stringify(heartbeatEvent("2026-12-16T10:00:00.000Z"))).ok).toBe(
      true,
    );
    expect(parseDispatchEvent("{not json")).toEqual({ ok: false, field: "body" });
  });

  test("events arriving out of order project the job by its highest sequence", async () => {
    const s = setup();
    const late = journalEvent(3, { from: "running", to: "completed" });
    await send(s.receiver, delivery(late, SECRET_A, s.clock.now));
    await send(s.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now));
    const job = s.reader.feed(REPO)?.jobs().jobs[0];
    expect(job).toMatchObject({ state: "completed", sequence: 3, partial: true });
  });
});

describe("receiver: retention and cursors", () => {
  test("retention drops the oldest, and a reader behind it is told about the gap", async () => {
    const s = setup({
      config: cfg({ retention: { maxEventsPerRepository: 100, maxAgeDays: 30 } }),
    });
    for (let n = 1; n <= 111; n++)
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    const feed = s.reader.feed(REPO);
    const status = feed?.status();
    expect(status?.events).toEqual({ retained: 100, oldestSeq: 12, newestSeq: 111 });
    const page = feed?.events({ after: 5, limit: 10 });
    expect(page?.gap).toEqual({ from: 6, to: 11 });
    expect(page?.events[0]?.seq).toBe(12);
    expect(page?.more).toBe(true);
    // A cursor inside what is retained has no gap, and pages to the end.
    let after = 50;
    let seen = 0;
    for (;;) {
      const p = feed?.events({ after, limit: 20 });
      expect(p?.gap).toBeNull();
      seen += p?.events.length ?? 0;
      if (!p?.more) break;
      after = p.nextCursor as number;
    }
    expect(seen).toBe(61);
    // The job lost its first events: its projection says so.
    expect(feed?.jobs().jobs[0]?.partial).toBe(true);
  });

  test("a type filter still advances the cursor past what it skips", async () => {
    const s = setup();
    for (let n = 1; n <= 4; n++)
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    const p = s.reader
      .feed(REPO)
      ?.events({ after: 0, types: ["io.comforge.dispatch.job.discovered.v1"] });
    expect(p?.events.map((e) => e.seq)).toEqual([1]);
    expect(p?.nextCursor).toBe(4);
  });

  test("the version changes on a new event and on a heartbeat, and not otherwise", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const feed = s.reader.feed(REPO);
    const v1 = feed?.version();
    expect(feed?.version()).toBe(v1 as string);
    s.clock.now += 61_000;
    await send(
      s.receiver,
      delivery(heartbeatEvent(new Date(s.clock.now).toISOString()), SECRET_A, s.clock.now),
    );
    const v2 = feed?.version();
    expect(v2).not.toBe(v1 as string);
    await send(s.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now));
    expect(feed?.version()).not.toBe(v2 as string);
  });
});

describe("receiver: a feed over another store's read side", () => {
  /** An in-memory store a consumer might keep in its own database: no files at all. */
  function memoryPort(): FeedStorePort & {
    put(e: StoredEvent): void;
    beat(source: string, at: string): void;
    drop(n: number): void;
  } {
    const events: StoredEvent[] = [];
    const beats = new Map<string, string>();
    let version = 0;
    return {
      repository: (name) =>
        name === REPO.toLowerCase() && events.length > 0
          ? { name: REPO, repositoryId: String(REPO_ID), nextSeq: (events.at(-1)?.seq ?? 0) + 1 }
          : null,
      events: (name) => (name === REPO.toLowerCase() ? events : []),
      lastHeartbeat: (sources) =>
        sources
          .map((s) => beats.get(s) ?? null)
          .reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null),
      stamp: () => String(version),
      put(e) {
        events.push(e);
        version++;
      },
      beat(source, at) {
        beats.set(source, at);
      },
      drop(n) {
        events.splice(0, n);
        version++;
      },
    };
  }

  test("gives exactly the file reader's answers for the same events, gaps and heartbeats", async () => {
    const s = setup({
      config: cfg({ retention: { maxEventsPerRepository: 100, maxAgeDays: 30 } }),
    });
    const port = memoryPort();
    const reader = createFeedReader(port, {
      sources: s.config.sources,
      staleAfterSeconds: s.config.staleAfterSeconds,
      now: () => s.clock.now,
    });
    for (let n = 1; n <= 111; n++) {
      const e = journalEvent(
        n,
        n === 111 ? { to: "completed", from: "delivering", pullRequest: 7 } : {},
      );
      await send(s.receiver, delivery(e, SECRET_A, s.clock.now));
      port.put({
        seq: n,
        receivedAt: new Date(s.clock.now).toISOString(),
        source: "alice-laptop",
        event: e,
      });
    }
    await send(s.receiver, delivery(journalEvent(1, {}, JOB_2), SECRET_A, s.clock.now));
    port.put({
      seq: 112,
      receivedAt: new Date(s.clock.now).toISOString(),
      source: "alice-laptop",
      event: journalEvent(1, {}, JOB_2),
    });
    // The file store trimmed to 100 at the 111th (seqs 12..111), then kept the 112th: so does the port.
    port.drop(11);
    port.beat("alice-laptop", new Date(s.clock.now).toISOString());
    const file = s.reader.feed(REPO);
    const mem = reader.feed(REPO);
    expect(mem?.status()).toEqual(file?.status() as never);
    expect(mem?.jobs({ limit: 100 })).toEqual(file?.jobs({ limit: 100 }) as never);
    expect(mem?.job(JOB)).toEqual(file?.job(JOB) as never);
    for (const after of [undefined, 0, 5, 50, 200])
      expect(mem?.events({ after, limit: 20 })).toEqual(
        file?.events({ after, limit: 20 }) as never,
      );
    // A repository no source declares and nothing was stored for has no feed, as with files.
    expect(reader.feed("initech/unknown")).toBeNull();
    // A declared repository with nothing stored yet still has one: idle is seen by heartbeat.
    expect(reader.feed(OTHER)?.status().heartbeat.state).toBe("never");
  });

  test("the version follows the port's stamp and the heartbeat's freshness", () => {
    const port = memoryPort();
    let now = Date.parse("2026-12-16T10:00:00Z");
    const reader = createFeedReader(port, {
      sources: cfg().sources,
      staleAfterSeconds: 60,
      now: () => now,
    });
    const feed = reader.feed(REPO);
    const v0 = feed?.version();
    port.put({
      seq: 1,
      receivedAt: new Date(now).toISOString(),
      source: "alice-laptop",
      event: journalEvent(1),
    });
    const v1 = feed?.version();
    expect(v1).not.toBe(v0);
    port.beat("alice-laptop", new Date(now).toISOString());
    const v2 = feed?.version();
    expect(v2).not.toBe(v1);
    now += 120_000;
    expect(feed?.version()).not.toBe(v2);
    expect(feed?.status().heartbeat.state).toBe("stale");
  });
});

describe("receiver: end to end from a real dispatcher journal", () => {
  test("a run's events reach the store through signed webhooks; a receiver outage loses nothing", async () => {
    const clock = { now: Date.parse("2026-12-16T10:00:00Z") };
    const s = setup({ clock });
    let down = true;
    const fetchToReceiver = (async (_url: string, init: RequestInit) => {
      if (down) throw new TypeError("fetch failed (receiver offline)");
      return s.receiver.handle(new Request("https://receiver.example/hooks", init as RequestInit));
    }) as unknown as typeof fetch;
    const r = rig({
      clock,
      config: config({
        events: {
          webhooks: [
            {
              id: "remote",
              url: "https://receiver.example/hooks",
              secretEnv: "SOURCE_A",
              repositories: [REPO],
              heartbeatSeconds: 60,
            },
          ],
        },
      }),
    });
    r.env.SOURCE_A = SECRET_A;
    await r.dispatcher.scan({ record: true });
    const job = (await r.store.list())[0] as JobRecord;
    await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const webhookState = fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-")));
    const pass = () =>
      deliverWebhooks({
        targets: [
          {
            id: "remote",
            url: "https://receiver.example/hooks",
            secretEnv: "SOURCE_A",
            repositories: [REPO],
            heartbeatSeconds: 60,
          },
        ],
        source: { events: (o) => r.dispatcher.events(o) },
        state: webhookState,
        env: { SOURCE_A: SECRET_A },
        fetch: fetchToReceiver,
        now: () => clock.now,
      });
    // Offline: nothing stored, the dispatcher's cursor stays put, and the job is unaffected.
    expect((await pass())[0]?.status).toBe("failed");
    expect(s.reader.feed(REPO)?.status().events.retained).toBe(0);
    // Back: everything arrives, once, in the job's final state.
    down = false;
    clock.now += 31_000;
    expect((await pass())[0]?.status).toBe("ok");
    const journal = (await r.dispatcher.events({})).events;
    const feed = s.reader.feed(REPO);
    expect(feed?.status().events.retained).toBe(journal.length);
    expect(feed?.job(job.operationId)?.job.state).toBe(
      (await r.store.get(job.operationId))?.state as string,
    );
    // A second pass (a restarted dispatcher re-reading its lookback) stores nothing twice.
    webhookState.write("remote", { ...webhookState.read("remote"), seen: {} });
    clock.now += 61_000;
    await pass();
    expect(feed?.status().events.retained).toBe(journal.length);
    // What is stored is the event, never a path, an output or the secret.
    const stored = readdirSync(path.join(s.dir, "repositories"))
      .map((f) => readFileSync(path.join(s.dir, "repositories", f), "utf8"))
      .join("");
    expect(stored).not.toContain(SECRET_A);
    expect(stored).not.toContain(tmpdir());
  });
});

describe("receiver: crash windows and retention (from the revision 6 reviews)", () => {
  test("a torn last line left by a crash is cut off on open, so the next event is readable", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    s.receiver.close();
    open.splice(0);
    const file = path.join(s.dir, "repositories", `${repositoryKey(REPO)}.jsonl`);
    appendFileSync(file, '{"seq":2,"receivedAt":"2026-12-16T10:0');
    const again = setup({ dir: s.dir, clock: s.clock });
    expect(
      (await send(again.receiver, delivery(journalEvent(3), SECRET_A, s.clock.now))).body,
    ).toEqual({ accepted: "stored", seq: 2 });
    expect(
      again.reader
        .feed(REPO)
        ?.events({ after: 0 })
        .events.map((e) => e.event.id),
    ).toEqual([`${JOB}:1`, `${JOB}:3`]);
  });

  test("a damaged state file stops the writer instead of reusing sequences", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    s.receiver.close();
    open.splice(0);
    writeFileSync(path.join(s.dir, "state.json"), "");
    expect(() => openEventStore(s.dir, s.config.retention)).toThrow(/damaged/);
  });

  test("without a state file, identities, sequences and dedupe are recovered from the files", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    await send(s.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now));
    s.receiver.close();
    open.splice(0);
    rmSync(path.join(s.dir, "state.json"));
    const again = setup({ dir: s.dir, clock: s.clock });
    expect(
      (await send(again.receiver, delivery(journalEvent(2), SECRET_A, s.clock.now))).body,
    ).toEqual({ accepted: "duplicate" });
    expect(
      (await send(again.receiver, delivery(journalEvent(3), SECRET_A, s.clock.now))).body,
    ).toEqual({ accepted: "stored", seq: 3 });
    const other = journalEvent(4, { repositoryId: 999 });
    expect((await send(again.receiver, delivery(other, SECRET_A, s.clock.now))).status).toBe(409);
  });

  test("age retention applies below the count bound", async () => {
    const s = setup({
      config: cfg({ retention: { maxEventsPerRepository: 5000, maxAgeDays: 1 } }),
    });
    for (let n = 1; n <= 5; n++)
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    s.clock.now += 10 * 86_400_000;
    await send(s.receiver, delivery(journalEvent(6), SECRET_A, s.clock.now));
    expect(s.reader.feed(REPO)?.status().events).toEqual({
      retained: 1,
      oldestSeq: 6,
      newestSeq: 6,
    });
  });

  test("an event dropped by retention moments ago is still a duplicate when replayed", async () => {
    const s = setup({
      config: cfg({ retention: { maxEventsPerRepository: 100, maxAgeDays: 30 } }),
    });
    const first = delivery(journalEvent(1), SECRET_A, s.clock.now);
    const replay = first.clone();
    await send(s.receiver, first);
    for (let n = 2; n <= 112; n++)
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    expect(s.reader.feed(REPO)?.status().events.oldestSeq).toBeGreaterThan(1);
    expect((await send(s.receiver, replay)).body).toEqual({ accepted: "duplicate" });
  });

  test("an empty lock left by a crash is taken over once it is old", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-receiver-"));
    mkdirSync(dir, { recursive: true });
    const lock = path.join(dir, "writer.lock");
    writeFileSync(lock, "");
    utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const w = openEventStore(dir, cfg().retention);
    expect(readFileSync(lock, "utf8")).toBe(String(process.pid));
    w.close();
  });

  test("a reader in another process never calls the newest cursor ahead after an append", async () => {
    const s = setup();
    for (let n = 1; n <= 3; n++)
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    // A fresh reader reads the state file, which an ordinary append does not rewrite.
    const other = openStoreReader(s.dir, {
      sources: s.config.sources,
      staleAfterSeconds: s.config.staleAfterSeconds,
      now: () => s.clock.now,
    });
    const page = other.feed(REPO)?.events({ after: 3 });
    expect(page?.ahead).toBeNull();
    expect(page?.nextCursor).toBe(3);
    expect(other.feed(REPO)?.events({ after: 4 })?.ahead).toEqual({ newestSeq: 3 });
  });

  test("a cursor past everything this store assigned says so, instead of waiting forever", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const p = s.reader.feed(REPO)?.events({ after: 500 });
    expect(p).toMatchObject({ events: [], gap: null, ahead: { newestSeq: 1 } });
  });

  test("the subscription version changes when the dispatcher goes quiet past stale", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const feed = s.reader.feed(REPO);
    const v = feed?.version();
    s.clock.now += (s.config.staleAfterSeconds + 1) * 1000;
    expect(feed?.version()).not.toBe(v as string);
  });

  test("a heartbeat counts by this receiver's clock, whatever the sender's says", async () => {
    const s = setup({ config: cfg({ staleAfterSeconds: 60 }) });
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    s.clock.now += 120_000;
    // The sender's clock is four minutes slow (inside the tolerance).
    const slow = new Date(s.clock.now - 240_000).toISOString();
    await send(s.receiver, delivery(heartbeatEvent(slow), SECRET_A, s.clock.now));
    expect(s.reader.feed(REPO)?.status().heartbeat.state).toBe("fresh");
  });

  test("a declared sender with no usable secret is named, so the operator sees it", () => {
    const s = setup({ env: { SOURCE_B: SECRET_B } });
    expect(s.receiver.unusableSources).toEqual(["alice-laptop"]);
  });

  test("a body without a length is still read only up to the bound", async () => {
    const s = setup();
    const huge = new ReadableStream({
      pull(c) {
        c.enqueue(new Uint8Array(8192));
      },
    });
    const req = new Request("https://receiver.example/hooks", {
      method: "POST",
      body: huge,
      // @ts-expect-error: Bun and Node need this for a streamed request body
      duplex: "half",
    });
    expect((await send(s.receiver, req)).status).toBe(413);
  });
});

describe("sender: a permanent refusal does not block what follows", () => {
  test("a 422 is passed over and recorded; later events and the heartbeat still arrive", async () => {
    const s = setup();
    const state = fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-")));
    const events: DispatchEvent[] = [1, 2, 3].map((n) => ({
      schema: SCHEMAS.event,
      eventId: `${JOB}:${n}`,
      jobId: JOB,
      sequence: n,
      at: new Date(s.clock.now - 1000 + n).toISOString(),
      type: n === 1 ? "discovered" : "transition",
      repositoryId: REPO_ID,
      repository: REPO,
      // Event 2 names a ticket the contract refuses (a detail value no longer can: issue #181).
      ticket: n === 2 ? "not a ticket" : "ACME-101",
      kind: "initial",
      ...(n === 1 ? {} : { from: "ready" as const, to: "running" as const }),
    }));
    const target = {
      id: "remote",
      url: "https://receiver.example/hooks",
      secretEnv: "SOURCE_A",
      repositories: [REPO],
      heartbeatSeconds: 60,
    };
    const report = await deliverWebhooks({
      targets: [target],
      source: {
        async events() {
          return { events, nextCursor: null, more: false };
        },
      },
      state,
      env: { SOURCE_A: SECRET_A },
      fetch: ((_u: string, init: RequestInit) =>
        s.receiver.handle(
          new Request("https://receiver.example/hooks", init),
        )) as unknown as typeof fetch,
      now: () => s.clock.now,
    });
    expect(report[0]).toMatchObject({ status: "ok", delivered: 2, rejected: 1, heartbeat: true });
    expect(state.read("remote")).toMatchObject({
      rejected: 1,
      lastRejected: { id: `${JOB}:2`, status: 422 },
    });
    expect(
      s.reader
        .feed(REPO)
        ?.events({ after: 0 })
        .events.map((e) => e.event.id),
    ).toEqual([`${JOB}:1`, `${JOB}:3`]);
  });

  test("a 403 (configuration) is retried, never passed over", async () => {
    const s = setup();
    const state = fileWebhookState(mkdtempSync(path.join(tmpdir(), "comforge-hooks-")));
    const foreign = {
      schema: SCHEMAS.event,
      eventId: `${JOB}:1`,
      jobId: JOB,
      sequence: 1,
      at: new Date(s.clock.now).toISOString(),
      type: "discovered" as const,
      repositoryId: 31337,
      repository: "someone/else",
      ticket: "ACME-101",
      kind: "initial" as const,
    };
    const report = await deliverWebhooks({
      targets: [
        {
          id: "remote",
          url: "https://receiver.example/hooks",
          secretEnv: "SOURCE_A",
          repositories: ["someone/else"],
        },
      ],
      source: {
        async events() {
          return { events: [foreign], nextCursor: null, more: false };
        },
      },
      state,
      env: { SOURCE_A: SECRET_A },
      fetch: ((_u: string, init: RequestInit) =>
        s.receiver.handle(
          new Request("https://receiver.example/hooks", init),
        )) as unknown as typeof fetch,
      now: () => s.clock.now,
    });
    expect(report[0]).toMatchObject({ status: "failed", rejected: 0, lastStatus: 403 });
    expect(state.read("remote").cursor).toBeNull();
  });
});

describe("one contract: what the dispatcher emits is what a receiver accepts", () => {
  test("every journal event of every outcome parses, CloudEvents form and all", async () => {
    const behaviours = [
      "commit",
      "exit-1",
      "usage-limit",
      "timeout",
      "blocked",
      "no-outcome",
      "dirty",
      "outage",
    ];
    for (const behaviour of behaviours) {
      const r = rig({ config: config({ recovery: { enabled: true } }) });
      r.world.agent.behaviour = behaviour as never;
      if (behaviour === "commit") r.world.lifecycle.verify = "FAIL";
      await r.dispatcher.scan({ record: true });
      const job = (await r.store.list())[0] as JobRecord;
      await r.dispatcher.authorize({ jobId: job.operationId, expectDigest: DIGEST });
      for (let i = 0; i < 3; i++) {
        await r.dispatcher.runOnce({ execute: true });
        r.clock.now += 3_600_000;
      }
      for (const e of (await r.dispatcher.events({})).events) {
        const parsed = parseDispatchEvent(JSON.stringify(toCloudEvent(e)));
        expect({ behaviour, id: e.eventId, ok: parsed.ok }).toEqual({
          behaviour,
          id: e.eventId,
          ok: true,
        });
      }
    }
  });
});

describe("projection: what counts as published", () => {
  test("a completion after a recovery is published; one that left delivery to the owner is not", async () => {
    const s = setup();
    const recovered = journalEvent(2, {
      from: "uncertain",
      to: "completed",
      reasonCode: "recovered",
      pullRequest: 101,
    });
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    await send(s.receiver, delivery(recovered, SECRET_A, s.clock.now));
    const leftToOwner = journalEvent(
      2,
      { from: "verifying", to: "completed", reasonCode: "delivery-not-authorized" },
      JOB_2,
    );
    await send(s.receiver, delivery(journalEvent(1, {}, JOB_2), SECRET_A, s.clock.now));
    await send(s.receiver, delivery(leftToOwner, SECRET_A, s.clock.now));
    const jobs = new Map(
      s.reader
        .feed(REPO)
        ?.jobs()
        .jobs.map((j) => [j.jobId, j]),
    );
    expect(jobs.get(JOB)).toMatchObject({ state: "completed", published: true, pullRequest: 101 });
    expect(jobs.get(JOB_2)).toMatchObject({
      state: "completed",
      published: false,
      verification: "passed",
    });
  });
});

// --- issue #175: launches counted as launches, and a newest-first tail -------------------------

describe("receiver: launches and the tail (issue #175)", () => {
  const attempt = (n: number, a: number, exited: boolean) =>
    journalEvent(n, {
      type: "attempt",
      attemptId: `${JOB}:a${a}`,
      from: undefined,
      to: undefined,
      detail: exited ? { exitCode: 0, outcome: "blocked" } : { agent: "claude-code", n: a },
    });

  test("RUN-02: two real launches are two launches, though each writes a start and an exit event", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    for (const [n, a, exited] of [
      [2, 1, false],
      [3, 1, true],
      [4, 2, false],
      [5, 2, true],
    ] as const)
      await send(s.receiver, delivery(attempt(n, a, exited), SECRET_A, s.clock.now));
    // A duplicate delivery of a launch event changes nothing.
    await send(s.receiver, delivery(attempt(4, 2, false), SECRET_A, s.clock.now));
    const job = s.reader.feed(REPO)?.jobs().jobs[0];
    expect(job?.launches).toBe(2);
    // `attempts` keeps its released meaning: agent.attempt events.
    expect(job?.attempts).toBe(4);
  });

  test("issue #175 revision, R2: a launch whose spawn failed is no launch, whichever event comes first", async () => {
    const s = setup();
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const notStarted = journalEvent(3, {
      type: "attempt",
      attemptId: `${JOB}:a1`,
      from: undefined,
      to: undefined,
      detail: { exitCode: null, started: false },
    });
    // The exit (started: false) arrives before the start: still not a launch.
    await send(s.receiver, delivery(notStarted, SECRET_A, s.clock.now));
    await send(s.receiver, delivery(attempt(2, 1, false), SECRET_A, s.clock.now));
    await send(s.receiver, delivery(attempt(4, 2, false), SECRET_A, s.clock.now));
    expect(s.reader.feed(REPO)?.jobs().jobs[0]?.launches).toBe(1);
  });

  test("issue #175 revision, R5: the feed carries each grant's receipt; an unobserved grant is absent", async () => {
    const s = setup();
    const G1 = "11111111-1111-4111-8111-111111111111";
    const G2 = "22222222-2222-4222-8222-222222222222";
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    await send(
      s.receiver,
      delivery(
        journalEvent(2, {
          type: "authorized",
          from: undefined,
          to: undefined,
          detail: { authorizationId: G1 },
        }),
        SECRET_A,
        s.clock.now,
      ),
    );
    await send(
      s.receiver,
      delivery(
        journalEvent(3, {
          type: "note",
          from: undefined,
          to: undefined,
          detail: { grant: G2, outcome: "refused", reason: "authorization-conflict" },
        }),
        SECRET_A,
        s.clock.now,
      ),
    );
    expect(s.reader.feed(REPO)?.jobs().jobs[0]?.grants).toEqual([
      { authorizationId: G1, outcome: "applied", reason: null },
      { authorizationId: G2, outcome: "refused", reason: "authorization-conflict" },
    ]);
  });

  test("EVT-03: the tail reads newest first and says where oldest-first replay resumes", async () => {
    const s = setup();
    for (const n of [1, 2, 3, 4, 5])
      await send(s.receiver, delivery(journalEvent(n), SECRET_A, s.clock.now));
    const feed = s.reader.feed(REPO);
    const tail = feed?.tail({ limit: 2 });
    expect(tail?.events.map((e) => e.seq)).toEqual([5, 4]);
    expect(tail?.resumeAfter).toBe(5);
    // The replay cursor is unchanged: oldest first, from the cursor.
    expect(feed?.events({ after: 3 }).events.map((e) => e.seq)).toEqual([4, 5]);
    // An empty feed has nothing to resume after.
    const empty = setup();
    await send(
      empty.receiver,
      delivery(heartbeatEvent(new Date(empty.clock.now).toISOString()), SECRET_A, empty.clock.now),
    );
    expect(empty.reader.feed(REPO)?.tail().events ?? []).toEqual([]);
  });
});

// --- issue #175, H: lifecycle events through the same receiver -----------------------------------

describe("receiver: lifecycle events (issue #175, H)", () => {
  const lifecycleEvent = (key: string, repository = REPO, repositoryId = REPO_ID) =>
    lifecycleCloudEvent(
      {
        step: "verified",
        key,
        at: "2026-12-16T09:59:30.000Z",
        outcome: "succeeded",
        origin: "local-action",
        head: "1".repeat(40),
      },
      { repositoryId, repository, initiative: "ACME-101" },
    );
  const lifecycleCfg = () =>
    cfg({
      sources: [
        { id: "alice-laptop", secretEnv: "SOURCE_A", repositories: [REPO], lifecycle: true },
        { id: "globex-ci", secretEnv: "SOURCE_B", repositories: [OTHER] },
      ],
    });

  test("an opted-in source's lifecycle event is stored, deduplicated, and kept out of the job projection", async () => {
    const s = setup({ config: lifecycleCfg() });
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const e = lifecycleEvent("validations/0");
    expect((await send(s.receiver, delivery(e, SECRET_A, s.clock.now))).body.accepted).toBe(
      "stored",
    );
    expect((await send(s.receiver, delivery(e, SECRET_A, s.clock.now))).body.accepted).toBe(
      "duplicate",
    );
    const feed = s.reader.feed(REPO);
    expect(feed?.jobs().jobs.map((j) => j.jobId)).toEqual([JOB]);
    expect(feed?.events({ types: [LIFECYCLE_EVENT_TYPE] }).events.map((x) => x.event.id)).toEqual([
      e.id,
    ]);
    expect(feed?.tail({ limit: 1 }).events[0]?.event.id).toBe(e.id);
  });

  test("revision 2, R9: refused lifecycle actions need their own opt-in; then stored once", async () => {
    const refusal = lifecycleRefusalEvent(
      {
        command: "deliver",
        code: "validation-missing",
        outcome: "refused",
        at: "2026-12-16T09:00:00.000Z",
        lastAt: "2026-12-16T09:00:00.000Z",
        count: 1,
      },
      { repositoryId: REPO_ID, repository: REPO, initiative: "ACME-101" },
    );
    // Opted into lifecycle events only: the refusal type is refused.
    const only = setup({ config: lifecycleCfg() });
    const no = await send(only.receiver, delivery(refusal, SECRET_A, only.clock.now));
    expect([no.status, no.body.error]).toEqual([422, "invalid:type"]);
    const s = setup({
      config: cfg({
        sources: [
          {
            id: "alice-laptop",
            secretEnv: "SOURCE_A",
            repositories: [REPO],
            lifecycleRefusals: true,
          },
        ],
      }),
    });
    expect((await send(s.receiver, delivery(refusal, SECRET_A, s.clock.now))).body.accepted).toBe(
      "stored",
    );
    expect((await send(s.receiver, delivery(refusal, SECRET_A, s.clock.now))).body.accepted).toBe(
      "duplicate",
    );
  });

  test("a source that did not opt in is refused (422, so a sender passes over it visibly)", async () => {
    const s = setup();
    const out = await send(
      s.receiver,
      delivery(lifecycleEvent("validations/0"), SECRET_A, s.clock.now),
    );
    expect(out).toEqual({ status: 422, body: { error: "invalid:type" } });
  });

  test("another repository's lifecycle event is out of scope, and a look-alike id is an identity mismatch", async () => {
    const s = setup({ config: lifecycleCfg() });
    const other = lifecycleEvent("validations/0", OTHER, OTHER_ID);
    expect((await send(s.receiver, delivery(other, SECRET_A, s.clock.now))).status).toBe(403);
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const lookalike = lifecycleEvent("validations/1", REPO, 999);
    expect((await send(s.receiver, delivery(lookalike, SECRET_A, s.clock.now))).status).toBe(409);
  });

  test("a forged lifecycle event (reused id) is refused", async () => {
    const s = setup({ config: lifecycleCfg() });
    const a = lifecycleEvent("validations/0");
    const b = lifecycleEvent("validations/1");
    const forged = { ...b, id: a.id };
    const out = await send(s.receiver, delivery(forged, SECRET_A, s.clock.now));
    expect(out).toEqual({ status: 422, body: { error: "invalid:id" } });
  });
});

describe("issue #181 (8): a consumer learns the head a request was made at", () => {
  test("the announcing note carries the request's head, and the summary keeps it", async () => {
    const s = setup();
    const AT = "4".repeat(40);
    await send(s.receiver, delivery(journalEvent(1), SECRET_A, s.clock.now));
    const note = journalEvent(2, {
      type: "note",
      from: undefined,
      to: undefined,
      attemptId: "att-1",
      detail: {
        intervention: `req-${"c".repeat(32)}`,
        kind: "question",
        state: "pending",
        head: AT,
      },
    });
    expect((await send(s.receiver, delivery(note, SECRET_A, s.clock.now))).status).toBe(200);
    // A later note about the same request (answered) without a head keeps the one it was made at.
    const later = journalEvent(3, {
      type: "note",
      from: undefined,
      to: undefined,
      detail: { intervention: `req-${"c".repeat(32)}`, state: "answered" },
    });
    await send(s.receiver, delivery(later, SECRET_A, s.clock.now));
    const job = s.reader.feed(REPO)?.job(JOB)?.job;
    expect(job?.intervention).toEqual({
      requestId: `req-${"c".repeat(32)}`,
      kind: "question",
      state: "answered",
      head: AT,
    });
    // The job's own head is not the request's: it moves only at verification.
    expect(job?.head).toBeNull();
  });
});
