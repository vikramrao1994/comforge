import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { loadDetailSigner } from "../src/detailSigner.ts";
import { type JobRecord, toCloudEvent, type WebhookState } from "../src/index.ts";
import {
  ANSWER_SCHEMA,
  AnswerSchema,
  answerComment,
  answerSigningBytes,
  generateDetailSigningKeys,
  INTERVENTION_DETAIL_EVENT_TYPE,
  interventionBinding,
  interventionDetailEvent,
  openInterventionDetail,
  parseInterventionDetailEvent,
  sealAnswerText,
} from "../src/intervention.ts";
import {
  createDispatchReceiver,
  openEventStore,
  openStoreReader,
  RECEIVER_CONFIG_SCHEMA,
  ReceiverConfigSchema,
} from "../src/receiver.ts";
import { generateSealKeys, openSeal, seal } from "../src/seal.ts";
import { config, DIGEST, REPO, REPO_ID, rig, type World } from "./harness.ts";

// Issue #175, owner revision 2 (R7): a request's detail reaches a remote host sealed to its own
// pinned key; everything else stays metadata-only. Deterministic doubles; no network.

const T0 = Date.parse("2026-12-15T10:00:00Z");
const JOB = `job-${"a".repeat(32)}`;
const REQ = `req-${"b".repeat(32)}`;
const HEAD = "1".repeat(40);
const record = (over: Record<string, unknown> = {}) => ({
  requestId: REQ,
  kind: "question" as const,
  text: "Which colour?",
  options: ["red", "blue"],
  capability: null,
  attempt: 1,
  specDigest: DIGEST,
  head: HEAD,
  createdAt: new Date(T0).toISOString(),
  expiresAt: new Date(T0 + 72 * 3_600_000).toISOString(),
  ...over,
});
const ctx = { repositoryId: REPO_ID, repository: REPO, jobId: JOB };

describe("R7: sealing", () => {
  test("opens only with the recipient's key and only under the binding it was sealed for", () => {
    const a = generateSealKeys();
    const b = generateSealKeys();
    const s = seal(a.publicKeyPem, "hello", "binding-1");
    expect(openSeal(s, a.privateKeyPem, "binding-1")).toBe("hello");
    expect(() => openSeal(s, b.privateKeyPem, "binding-1")).toThrow();
    expect(() => openSeal(s, a.privateKeyPem, "binding-2")).toThrow();
  });
});

describe("R7: the detail contract, from the host's side", () => {
  const hostA = generateSealKeys();
  const hostB = generateSealKeys();
  const expect1 = {
    repositoryId: REPO_ID,
    jobId: JOB,
    requestId: REQ,
    head: HEAD,
    specDigest: DIGEST,
  };

  test("the host it was sealed for reads the question as untrusted, bounded data", () => {
    const e = interventionDetailEvent(record(), ctx, hostA);
    expect(JSON.stringify(e)).not.toContain("Which colour");
    const r = openInterventionDetail(e, hostA.privateKeyPem, expect1, T0);
    expect(r).toEqual({
      ok: true,
      detail: {
        requestId: REQ,
        kind: "question",
        text: "Which colour?",
        options: ["red", "blue"],
        capability: null,
        head: HEAD,
        expiresAt: record().expiresAt,
        untrusted: true,
        authenticated: false,
      },
    });
  });

  test("another host's key, another job or head, an expired request, a forged id: refused", () => {
    const e = interventionDetailEvent(record(), ctx, hostA);
    expect(openInterventionDetail(e, hostB.privateKeyPem, expect1, T0)).toEqual({
      ok: false,
      reason: "detail-wrong-recipient",
    });
    expect(
      openInterventionDetail(
        e,
        hostA.privateKeyPem,
        { ...expect1, jobId: `job-${"c".repeat(32)}` },
        T0,
      ),
    ).toEqual({ ok: false, reason: "detail-mismatch" });
    expect(
      openInterventionDetail(e, hostA.privateKeyPem, { ...expect1, head: "2".repeat(40) }, T0),
    ).toEqual({ ok: false, reason: "detail-mismatch" });
    expect(openInterventionDetail(e, hostA.privateKeyPem, expect1, T0 + 73 * 3_600_000)).toEqual({
      ok: false,
      reason: "detail-expired",
    });
    expect(
      openInterventionDetail(
        { ...e, id: `detail-${"0".repeat(40)}` },
        hostA.privateKeyPem,
        expect1,
        T0,
      ),
    ).toEqual({ ok: false, reason: "detail-malformed" });
  });

  test("a sealed question moved onto another request does not open (substitution)", () => {
    const e = interventionDetailEvent(record(), ctx, hostA);
    const other = interventionDetailEvent(
      record({ requestId: `req-${"d".repeat(32)}`, text: "Delete it?" }),
      ctx,
      hostA,
    );
    // The other request's metadata with this request's ciphertext: the binding no longer matches.
    const swapped = { ...other, data: { ...other.data, sealed: e.data.sealed } };
    expect(
      openInterventionDetail(
        swapped,
        hostA.privateKeyPem,
        { ...expect1, requestId: other.data.requestId },
        T0,
      ),
    ).toEqual({ ok: false, reason: "detail-undecryptable" });
  });
});

// --- The dispatcher sends it; a receiver keeps it; a host reads and answers -------------------

type Signer = { key: { keyId: string; publicKeyPem: string }; privateKey: KeyObject };
function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

function delivered() {
  const posted: { target: string; body: Record<string, unknown> }[] = [];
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
  return {
    posted,
    observability: {
      webhookState: {
        read: (id: string) => states.get(id) ?? structuredClone(empty),
        write: (id: string, s: WebhookState) => {
          states.set(id, s);
        },
      },
      fetch: (async (url: string, init?: RequestInit) => {
        posted.push({ target: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
        return new Response(null, { status: 204 });
      }) as typeof fetch,
      heartbeat: { read: () => null, write: () => {} },
    },
  };
}

async function asking(host: ReturnType<typeof generateSealKeys>, owner: Signer, world?: World) {
  const r0 = rig(world ? { world } : {});
  r0.world.agent.script = ["ask", "commit"];
  r0.world.gitDir = mkdtempSync(path.join(tmpdir(), "comforge-gitdir-"));
  const o = delivered();
  const r = rig({
    world: r0.world,
    observability: o.observability as never,
    config: config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          signers: { keys: [owner.key] },
        },
      },
      authorization: { issueComments: true, commands: true },
      events: {
        webhooks: [
          {
            id: "host",
            url: "http://127.0.0.1:9/host",
            secretEnv: "HOOK",
            repositories: [REPO],
            interventionDetail: {
              recipientKeyId: host.keyId,
              recipientPublicKeyPem: host.publicKeyPem,
            },
          },
          { id: "logs", url: "http://127.0.0.1:9/logs", secretEnv: "HOOK", repositories: [REPO] },
        ],
      },
    }),
  });
  r.env.HOOK = "s".repeat(32);
  await r.dispatcher.scan({ record: true });
  const id = ((await r.store.list())[0] as JobRecord).operationId;
  await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
  await r.dispatcher.runOnce({ execute: true });
  return { r, o, id, job: (await r.store.get(id)) as JobRecord };
}

describe("R7: sent only to the opted-in target, once, while the request is pending", () => {
  test("the host target gets the sealed detail; the plain log target gets none, and no text anywhere", async () => {
    const host = generateSealKeys();
    const { r, o, id, job } = await asking(host, signer());
    await r.dispatcher.deliverEvents();
    await r.dispatcher.deliverEvents();
    const details = o.posted.filter((p) => p.body.type === INTERVENTION_DETAIL_EVENT_TYPE);
    expect(details.map((p) => p.target)).toEqual(["http://127.0.0.1:9/host"]);
    expect(JSON.stringify(o.posted)).not.toContain("Which colour");
    const opened = openInterventionDetail(
      details[0]?.body,
      host.privateKeyPem,
      {
        repositoryId: REPO_ID,
        jobId: id,
        requestId: job.intervention?.requestId as string,
        head: job.intervention?.head as string,
        specDigest: DIGEST,
      },
      r.clock.now,
    );
    expect(opened.ok && opened.detail.text).toContain("Which colour should the widget be?");
    expect(opened.ok && opened.detail.text).not.toContain("ghp_");
  });

  test("an answered or expired request sends no detail", async () => {
    const host = generateSealKeys();
    const details = (o: { posted: { body: Record<string, unknown> }[] }) =>
      o.posted.filter((p) => p.body.type === INTERVENTION_DETAIL_EVENT_TYPE).length;
    // A run cycle ends with a delivery pass: the pending request's detail may already be out.
    const a = await asking(host, signer());
    const sentA = details(a.o);
    await a.r.dispatcher.answer({
      jobId: a.id,
      requestId: a.job.intervention?.requestId as string,
      text: "blue",
      execute: true,
    });
    await a.r.dispatcher.deliverEvents();
    expect(details(a.o)).toBe(sentA);
    // Expired before any pass that could send it: never sent.
    const b = await asking(host, signer());
    const sentB = details(b.o);
    b.r.clock.now += 73 * 3_600_000;
    await b.r.dispatcher.deliverEvents();
    expect(details(b.o)).toBe(sentB);
  });

  test("a host that sees only the feed reads the question and submits the exact answer; the job continues", async () => {
    const host = generateSealKeys();
    const owner = signer();
    const { r, o, id, job } = await asking(host, owner);
    await r.dispatcher.deliverEvents();
    const event = o.posted.find((p) => p.body.type === INTERVENTION_DETAIL_EVENT_TYPE)?.body;
    // The receiver (the host's side) keeps it, scoped to its repository; an unopted source cannot.
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-receiver-"));
    const receiverConfig = ReceiverConfigSchema.parse({
      schema: RECEIVER_CONFIG_SCHEMA,
      sources: [
        { id: "laptop", secretEnv: "HOOK", repositories: [REPO], interventionDetail: true },
      ],
    });
    const receiver = createDispatchReceiver({
      config: receiverConfig,
      store: openEventStore(dir, receiverConfig.retention),
      env: { HOOK: "s".repeat(32) },
      now: () => r.clock.now,
    });
    // The receiver gets the job's journal events (its dispatcher's own) and then the detail.
    for (const e of ((await r.store.get(id)) as JobRecord).events)
      await receiver.handle(await signedDelivery(toCloudEvent(e), "s".repeat(32), r.clock.now));
    const signed = await signedDelivery(event, "s".repeat(32), r.clock.now);
    const stored = await receiver.handle(signed);
    expect(stored.status).toBe(200);
    const feed = openStoreReader(dir, {
      sources: receiverConfig.sources,
      now: () => r.clock.now,
    }).feed(REPO);
    const found = feed?.interventionDetail(id);
    expect(found?.state).toBe("available");
    const opened = openInterventionDetail(
      found?.event,
      host.privateKeyPem,
      {
        repositoryId: REPO_ID,
        jobId: id,
        requestId: job.intervention?.requestId as string,
        head: job.intervention?.head as string,
        specDigest: DIGEST,
      },
      r.clock.now,
    );
    expect(opened.ok).toBe(true);
    // The host's owner decides; the host signs and publishes the answer through the thread.
    const answer = {
      schema: ANSWER_SCHEMA,
      answerId: randomUUID(),
      nonce: randomBytes(16).toString("hex"),
      repository: REPO,
      repositoryId: REPO_ID,
      jobId: id,
      issue: 12,
      specDigest: DIGEST,
      requestId: job.intervention?.requestId as string,
      head: opened.ok ? opened.detail.head : "",
      text: "blue",
      issuedAt: new Date(r.clock.now).toISOString(),
      expiresAt: new Date(r.clock.now + 3_600_000).toISOString(),
    };
    const envelope = {
      answer,
      keyId: owner.key.keyId,
      signature: sign(null, answerSigningBytes(answer as never), owner.privateKey).toString(
        "base64url",
      ),
    };
    const list = r.world.comments.get(12) ?? [];
    list.push({
      commentId: 9001,
      body: answerComment(envelope as never).body,
      updatedAt: new Date(r.clock.now).toISOString(),
    });
    r.world.comments.set(12, list);
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.state).toBe("ready");
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(id))?.state).toBe("completed");
  });
});

/** A delivery signed as the dispatcher signs it (Standard Webhooks). */
async function signedDelivery(event: unknown, secret: string, nowMs: number): Promise<Request> {
  const { signWebhook } = await import("../src/events.ts");
  const body = JSON.stringify(event);
  const id = (event as { id: string }).id;
  const ts = Math.floor(nowMs / 1000);
  return new Request("http://receiver/events", {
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

describe("R7: answers sealed to the dispatcher's own key", () => {
  async function sealedRig(withKey: boolean) {
    const owner = signer();
    const dispatcherKey = generateSealKeys();
    const keyFile = path.join(
      mkdtempSync(path.join(tmpdir(), "comforge-answer-key-")),
      "answer.pem",
    );
    writeFileSync(keyFile, dispatcherKey.privateKeyPem, { mode: 0o600 });
    const r0 = rig();
    r0.world.agent.script = ["ask", "commit"];
    r0.world.gitDir = mkdtempSync(path.join(tmpdir(), "comforge-gitdir-"));
    const r = rig({
      world: r0.world,
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            signers: { keys: [owner.key] },
          },
        },
        authorization: {
          issueComments: true,
          commands: true,
          ...(withKey ? { answerKeyFile: keyFile } : {}),
        },
      }),
    });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    const answerFor = (pub: string, text = "use the blue one") => {
      const base = {
        schema: ANSWER_SCHEMA,
        answerId: randomUUID(),
        nonce: randomBytes(16).toString("hex"),
        repository: REPO,
        repositoryId: REPO_ID,
        jobId: id,
        issue: 12,
        specDigest: DIGEST,
        requestId: job.intervention?.requestId as string,
        head: job.intervention?.head as string,
        issuedAt: new Date(r.clock.now).toISOString(),
        expiresAt: new Date(r.clock.now + 3_600_000).toISOString(),
      };
      const answer = { ...base, sealedText: sealAnswerText(pub, text, base) };
      return {
        answer,
        keyId: owner.key.keyId,
        signature: sign(null, answerSigningBytes(answer as never), owner.privateKey).toString(
          "base64url",
        ),
      };
    };
    return { r, id, dispatcherKey, answerFor };
  }

  test("a sealed answer in the thread carries no plain text, opens with the dispatcher's key, and continues", async () => {
    const { r, id, dispatcherKey, answerFor } = await sealedRig(true);
    const body = answerComment(answerFor(dispatcherKey.publicKeyPem) as never).body;
    expect(body).not.toContain("use the blue one");
    r.world.comments.set(12, [
      { commentId: 9101, body, updatedAt: new Date(r.clock.now).toISOString() },
    ]);
    await r.dispatcher.scan({ record: true });
    const j = (await r.store.get(id)) as JobRecord;
    expect([j.state, j.intervention?.answer?.text]).toEqual(["ready", "use the blue one"]);
    const doctor = await r.dispatcher.doctor({ offline: true });
    expect(doctor.checks.find((c) => c.id === "answer-key")).toMatchObject({ status: "pass" });
    expect(doctor.checks.find((c) => c.id === "answer-key")?.detail).toContain(dispatcherKey.keyId);
  });

  test("without an answer key, or sealed to another key, a sealed answer is refused", async () => {
    const none = await sealedRig(false);
    expect(
      (
        await none.r.dispatcher
          .answer({
            jobId: none.id,
            envelope: none.answerFor(none.dispatcherKey.publicKeyPem),
            execute: true,
          })
          .catch((e) => e)
      ).detail?.reason,
    ).toBe("answer-sealed-unreadable");
    const other = await sealedRig(true);
    expect(
      (
        await other.r.dispatcher
          .answer({
            jobId: other.id,
            envelope: other.answerFor(generateSealKeys().publicKeyPem),
            execute: true,
          })
          .catch((e) => e)
      ).detail?.reason,
    ).toBe("answer-sealed-unreadable");
    expect((await other.r.store.get(other.id))?.intervention?.state).toBe("pending");
  });

  test("an answer with both text and sealedText is malformed", () => {
    expect(
      AnswerSchema.safeParse({
        schema: ANSWER_SCHEMA,
        answerId: randomUUID(),
        nonce: "a".repeat(32),
        repository: REPO,
        repositoryId: REPO_ID,
        jobId: JOB,
        issue: 12,
        specDigest: DIGEST,
        requestId: REQ,
        head: HEAD,
        text: "x",
        sealedText: seal(generateSealKeys().publicKeyPem, "x", "b"),
        issuedAt: new Date(T0).toISOString(),
        expiresAt: new Date(T0 + 60_000).toISOString(),
      }).success,
    ).toBe(false);
  });
});

describe("R7 review: a detail is owned by the job's own dispatcher and bound fully", () => {
  const host = generateSealKeys();
  const exp = (over: Record<string, unknown> = {}) => ({
    repositoryId: REPO_ID,
    jobId: JOB,
    requestId: REQ,
    head: HEAD,
    specDigest: DIGEST,
    ...over,
  });

  test("the host's check needs the specification digest too; a non-JSON payload is malformed", () => {
    const e = interventionDetailEvent(record(), ctx, host);
    expect(
      openInterventionDetail(e, host.privateKeyPem, exp({ specDigest: "f".repeat(64) }), T0),
    ).toEqual({
      ok: false,
      reason: "detail-mismatch",
    });
    const d = e.data;
    const garbage = {
      ...e,
      data: {
        ...d,
        sealed: seal(host.publicKeyPem, "not json", interventionBinding(d)),
      },
    };
    expect(openInterventionDetail(garbage, host.privateKeyPem, exp(), T0)).toEqual({
      ok: false,
      reason: "detail-malformed",
    });
    // Valid JSON of the wrong shape (an extra field, a non-string text): malformed too.
    const shaped = {
      ...e,
      data: {
        ...d,
        sealed: seal(
          host.publicKeyPem,
          JSON.stringify({
            requestId: REQ,
            kind: "question",
            text: 42,
            options: [],
            capability: null,
          }),
          interventionBinding(d),
        ),
      },
    };
    expect(openInterventionDetail(shaped, host.privateKeyPem, exp(), T0)).toEqual({
      ok: false,
      reason: "detail-malformed",
    });
  });

  test("a second source scoped to the repository cannot plant a detail on another dispatcher's job", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-receiver-"));
    const cfgR = ReceiverConfigSchema.parse({
      schema: RECEIVER_CONFIG_SCHEMA,
      sources: [
        { id: "owner", secretEnv: "A", repositories: [REPO], interventionDetail: true },
        { id: "other", secretEnv: "B", repositories: [REPO], interventionDetail: true },
      ],
    });
    const receiver = createDispatchReceiver({
      config: cfgR,
      store: openEventStore(dir, cfgR.retention),
      env: { A: "a".repeat(32), B: "b".repeat(32) },
      now: () => T0,
    });
    const job = (n: number, over: Record<string, unknown> = {}) =>
      toCloudEvent({
        schema: "comforge-dispatch-event/v1",
        eventId: `${JOB}:${n}`,
        jobId: JOB,
        sequence: n,
        at: new Date(T0 + n * 1000).toISOString(),
        type: n === 1 ? "discovered" : "note",
        repositoryId: REPO_ID,
        repository: REPO,
        ticket: "ACME-101",
        kind: "initial",
        ...over,
      } as never);
    await receiver.handle(await signedDelivery(job(1), "a".repeat(32), T0));
    await receiver.handle(
      await signedDelivery(
        job(2, { detail: { intervention: REQ, kind: "question", state: "pending" } }),
        "a".repeat(32),
        T0,
      ),
    );
    // The other source seals its own text for the same job and request, and gets there first.
    const forged = interventionDetailEvent(
      record({ text: "Wire the money?", createdAt: new Date(T0 + 5000).toISOString() }),
      ctx,
      host,
    );
    await receiver.handle(await signedDelivery(forged, "b".repeat(32), T0));
    const feed = openStoreReader(dir, { sources: cfgR.sources, now: () => T0 }).feed(REPO);
    // Not the job's own dispatcher's: never offered (at worst the host sees none yet).
    expect(feed?.interventionDetail?.(JOB)?.event ?? null).toBeNull();
    // A detail from a source that did not opt in is refused outright.
    const plain = ReceiverConfigSchema.parse({
      schema: RECEIVER_CONFIG_SCHEMA,
      sources: [{ id: "owner", secretEnv: "A", repositories: [REPO] }],
    });
    const strict = createDispatchReceiver({
      config: plain,
      store: openEventStore(
        mkdtempSync(path.join(tmpdir(), "comforge-receiver-")),
        plain.retention,
      ),
      env: { A: "a".repeat(32) },
      now: () => T0,
    });
    const refusedDetail = await strict.handle(
      await signedDelivery(interventionDetailEvent(record(), ctx, host), "a".repeat(32), T0),
    );
    expect(refusedDetail.status).toBe(422);
    // Once the job's own events say it was answered, the detail is no longer offered.
    await receiver.handle(
      await signedDelivery(
        job(3, { detail: { intervention: REQ, state: "answered" } }),
        "a".repeat(32),
        T0,
      ),
    );
    expect(feed?.interventionDetail?.(JOB)).toMatchObject({ state: "answered", event: null });
  });
});

describe("issue #181 (9): a request's detail is authenticated by the dispatcher", () => {
  const host = generateSealKeys();
  const dispatcherKey = generateDetailSigningKeys();
  const otherKey = generateDetailSigningKeys();
  const expected = {
    repositoryId: REPO_ID,
    jobId: JOB,
    requestId: REQ,
    head: HEAD,
    specDigest: DIGEST,
  };
  const trust = { dispatcherKeys: [dispatcherKey.publicKeyPem] };

  test("a detail the dispatcher signed opens under its pinned key, marked authenticated", () => {
    const e = interventionDetailEvent(record(), ctx, host, dispatcherKey);
    expect(e.data.signature).toMatchObject({ alg: "ed25519", keyId: dispatcherKey.keyId });
    expect(parseInterventionDetailEvent(JSON.parse(JSON.stringify(e))).ok).toBe(true);
    const r = openInterventionDetail(e, host.privateKeyPem, expected, T0, trust);
    expect(r).toMatchObject({ ok: true, detail: { text: "Which colour?", authenticated: true } });
  });

  test("a well-formed detail sealed by anyone else is refused once the host pins the key", () => {
    // What anyone holding the webhook secret can make: a valid seal to the host, with chosen text.
    const forged = interventionDetailEvent(record({ text: "Approve the deploy?" }), ctx, host);
    expect(openInterventionDetail(forged, host.privateKeyPem, expected, T0)).toMatchObject({
      ok: true,
      detail: { authenticated: false },
    });
    expect(openInterventionDetail(forged, host.privateKeyPem, expected, T0, trust)).toEqual({
      ok: false,
      reason: "detail-unsigned",
    });
    const byOther = interventionDetailEvent(record(), ctx, host, otherKey);
    expect(openInterventionDetail(byOther, host.privateKeyPem, expected, T0, trust)).toEqual({
      ok: false,
      reason: "detail-signature-invalid",
    });
  });

  test("a signature does not carry over: new text, another request or a copied signature fail", () => {
    const signed = interventionDetailEvent(record(), ctx, host, dispatcherKey);
    const other = interventionDetailEvent(record({ text: "Delete it?" }), ctx, host);
    // Another ciphertext under the signed detail's signature.
    const swapped = { ...other, data: { ...other.data, signature: signed.data.signature } };
    expect(openInterventionDetail(swapped, host.privateKeyPem, expected, T0, trust)).toEqual({
      ok: false,
      reason: "detail-signature-invalid",
    });
    // The signature claims the pinned key's id, but its bytes are another key's.
    const byOther = interventionDetailEvent(record(), ctx, host, otherKey);
    const relabelled = {
      ...byOther,
      data: {
        ...byOther.data,
        signature: { ...(byOther.data.signature as object), keyId: dispatcherKey.keyId },
      },
    };
    expect(openInterventionDetail(relabelled, host.privateKeyPem, expected, T0, trust)).toEqual({
      ok: false,
      reason: "detail-signature-invalid",
    });
    // A pinned list with no usable key accepts nothing.
    expect(
      openInterventionDetail(signed, host.privateKeyPem, expected, T0, { dispatcherKeys: [] }),
    ).toEqual({ ok: false, reason: "detail-signature-invalid" });
  });

  test("the signing key file: used only when it is safe, never an owner's key or in a checkout", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-detail-key-"));
    const file = path.join(dir, "detail.pem");
    writeFileSync(file, dispatcherKey.privateKeyPem, { mode: 0o600 });
    expect(loadDetailSigner(file, { forbiddenRoots: [], ownerKeys: [] })).toMatchObject({
      ok: true,
      keyId: dispatcherKey.keyId,
    });
    expect(loadDetailSigner(file, { forbiddenRoots: [dir], ownerKeys: [] })).toEqual({
      ok: false,
      problem: "inside-checkout",
    });
    expect(
      loadDetailSigner(file, { forbiddenRoots: [], ownerKeys: [dispatcherKey.publicKeyPem] }),
    ).toEqual({ ok: false, problem: "owner-key" });
    const open = path.join(dir, "open.pem");
    writeFileSync(open, dispatcherKey.privateKeyPem, { mode: 0o644 });
    expect(loadDetailSigner(open, { forbiddenRoots: [], ownerKeys: [] })).toEqual({
      ok: false,
      problem: "permissions",
    });
    const x = path.join(dir, "x25519.pem");
    writeFileSync(x, host.privateKeyPem, { mode: 0o600 });
    expect(loadDetailSigner(x, { forbiddenRoots: [], ownerKeys: [] })).toEqual({
      ok: false,
      problem: "not-ed25519",
    });
    expect(
      loadDetailSigner(path.join(dir, "missing.pem"), { forbiddenRoots: [], ownerKeys: [] }),
    ).toEqual({
      ok: false,
      problem: "unreadable",
    });
  });

  test("doctor says whether a host target's details are signed", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-detail-key-"));
    const file = path.join(dir, "detail.pem");
    writeFileSync(file, dispatcherKey.privateKeyPem, { mode: 0o600 });
    const target = (signingKeyFile?: string) => ({
      id: "host",
      url: "https://host.example/hooks",
      secretEnv: "HOST_SECRET",
      repositories: [REPO],
      interventionDetail: {
        recipientKeyId: host.keyId,
        recipientPublicKeyPem: host.publicKeyPem,
        ...(signingKeyFile ? { signingKeyFile } : {}),
      },
    });
    const check = async (t: ReturnType<typeof target>) => {
      const r = rig({ config: config({ events: { webhooks: [t] } }) });
      return (await r.dispatcher.doctor({ offline: true })).checks.find(
        (c) => c.id === "detail-signing:host",
      );
    };
    expect(await check(target())).toMatchObject({ status: "warn" });
    expect(await check(target(file))).toMatchObject({ status: "pass" });
    expect((await check(target(path.join(dir, "missing.pem"))))?.status).toBe("fail");
  });
});
