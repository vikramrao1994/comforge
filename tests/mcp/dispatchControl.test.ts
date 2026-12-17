import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import type { GitHubWriter, WriteOperation, WriteOutcome } from "@comforge/github";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { controlComment, deliverWebhooks, fileWebhookState, type JobRecord } from "../../packages/dispatch/src/index.ts";
import { createDispatchReceiver, openEventStore, RECEIVER_CONFIG_SCHEMA, ReceiverConfigSchema } from "../../packages/dispatch/src/receiver.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "../../packages/dispatch/test/harness.ts";
import type { Principal } from "../../packages/mcp/src/contracts.ts";
import {
  type ApprovalRequest,
  type ControlRepository,
  createDispatchControl,
  type DispatchControl,
  type DispatchControlHost,
} from "../../packages/mcp/src/dispatchControl.ts";
import { createStoreDispatch } from "../../packages/mcp/src/dispatchStore.ts";
import type { RemoteHost } from "../../packages/mcp/src/host.ts";
import { createHttpHandler } from "../../packages/mcp/src/http.ts";

// Remote dispatch control, composed by a host. A principal asks → the host admits it → the owner
// approves the exact digest (someone other than the requester) → the host's own signing port
// signs → the signature is checked against the dispatcher's pinned keys → the host's writer
// publishes one marked comment → a real dispatcher finds it on its own poll, verifies it and
// acts. The GitHub writer is a test double of `@comforge/github`'s interface: this simulates the
// transport, it is not a real GitHub write.

const REPOSITORY: ControlRepository = {
  id: "widgets",
  owner: "acme",
  name: "widgets",
  repositoryId: REPO_ID,
};
const PERSON: Principal = { id: "owner-session", profiles: ["publisher"], repositories: ["widgets"] };
const READER: Principal = { id: "reader", profiles: ["read-only"], repositories: ["widgets"] };
const STRANGER: Principal = { id: "other", profiles: ["publisher"], repositories: ["gadgets"] };

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { keyId: keyIdFor(publicKeyPem), publicKeyPem, privateKey };
}

function world(clock?: { now: number }) {
  const owner = keyPair();
  const r = rig({
    ...(clock ? { clock } : {}),
    config: config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          signers: { keys: [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem }] },
        },
      },
      authorization: { issueComments: true, commands: true },
    }),
  });
  const approvals: ApprovalRequest[] = [];
  const written: WriteOperation[] = [];
  const state = {
    approve: "yes" as "yes" | "no" | "other-digest" | "self" | "anonymous" | "throws",
    signer: owner as ReturnType<typeof keyPair> | null,
    writeStatus: "verified" as WriteOutcome["status"],
    breakHook: null as null | "signer" | "pinnedKeys" | "writer" | "comments",
  };
  const published = new Set<string>();
  const outcome = (op: { operationId: string; kind: string }, replayed: boolean): WriteOutcome =>
    ({
      status: state.writeStatus,
      operationId: op.operationId,
      kind: op.kind,
      repository: REPO,
      descriptorDigest: "0".repeat(64),
      replayed,
      recovered: false,
      resource: { type: "comment", id: 5000, url: "https://github.com/acme/widgets#c" },
      verification: "matched",
      mismatches: [],
      recorded: true,
    }) as unknown as WriteOutcome;
  const writer = {
    repository: REPO,
    capabilities: ["issues:comment"],
    async prepare() {
      throw new Error("not used");
    },
    async execute(op: WriteOperation) {
      written.push(op);
      // Like the real writer: one operation id is one write, a repeat is answered from its ledger.
      const replayed = published.has(op.operationId);
      if (!replayed && op.kind === "issue.comment") {
        published.add(op.operationId);
        const list = r.world.comments.get(op.issueNumber) ?? [];
        list.push({ commentId: 5000 + list.length, body: op.body });
        r.world.comments.set(op.issueNumber, list);
      }
      return outcome(op, replayed);
    },
    async reconcile(operationId: string) {
      return { ...outcome({ operationId, kind: "issue.comment" }, false), status: "verified" };
    },
    async abandon() {},
  } as unknown as GitHubWriter;
  const broken = (name: typeof state.breakHook) => {
    if (state.breakHook === name) throw new Error("ENOENT: /srv/host/config/secret");
  };
  const host: DispatchControlHost = {
    repositories: [REPOSITORY],
    admit: ({ principal }) => principal.id !== "banned",
    async approve(request) {
      approvals.push(request);
      if (state.approve === "throws") throw new Error("/private/approval/path failed");
      if (state.approve === "no") return { approved: false, reason: "owner-declined" };
      return {
        approved: true,
        payloadDigest: state.approve === "other-digest" ? "0".repeat(64) : request.payloadDigest,
        approvedBy: state.approve === "self" ? request.requestedBy.id : state.approve === "anonymous" ? "" : "owner-device",
      };
    },
    signer: () => {
      broken("signer");
      const s = state.signer;
      return s ? { keyId: s.keyId, publicKeyPem: s.publicKeyPem, sign: async (b) => sign(null, b, s.privateKey) } : null;
    },
    pinnedKeys: () => {
      broken("pinnedKeys");
      return [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem }];
    },
    writer: () => {
      broken("writer");
      return writer;
    },
    comments: async (_repo, issue) => {
      broken("comments");
      return r.world.comments.get(issue) ?? [];
    },
    now: () => r.clock.now,
  };
  return { r, owner, host, approvals, written, state };
}

async function job(r: ReturnType<typeof rig>): Promise<JobRecord> {
  await r.dispatcher.scan({ record: true });
  const [j] = await r.store.list();
  return j as JobRecord;
}

const authorizeRequest = (j: JobRecord) => ({
  action: "authorize",
  issue: 12,
  jobId: j.operationId,
  ticket: j.candidate.ticket,
  specDigest: DIGEST,
  kind: "initial",
  agents: ["claude-code"],
  maxLaunches: 1,
  delivery: "draft",
});

const control = async (h: DispatchControlHost) => (await createDispatchControl(h)) as DispatchControl;

describe("remote dispatch control composed by a host", () => {
  test("request → owner approval of the exact digest → port signature → one published comment → the dispatcher's own poll runs it", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    expect(prepared).toMatchObject({ stage: "prepared", issue: 12, dispatcher: "not-observed" });
    // Both identities come from the host's binding, never from the caller.
    expect(prepared.payload).toMatchObject({ repository: REPO, repositoryId: REPO_ID, issue: 12 });
    expect(w.written).toEqual([]);

    const result = await c.submit(PERSON, "widgets", {
      payload: prepared.payload,
      payloadDigest: prepared.payloadDigest,
    });
    expect(result).toMatchObject({ stage: "published", dispatcher: "not-observed" });
    expect(w.approvals.map((a) => [a.payloadDigest, a.requestedBy.id, a.issue])).toEqual([[prepared.payloadDigest as string, PERSON.id, 12]]);
    expect(w.written.map((o) => [o.kind, (o as { issueNumber: number }).issueNumber])).toEqual([["issue.comment", 12]]);
    // The comment is the envelope and fixed text: no caller text at all.
    const body = (w.written[0] as { body: string }).body;
    expect(body.match(/<!--/g)?.length).toBe(2);
    expect(JSON.stringify(result)).not.toMatch(/launch|running|completed/);

    const scan = await w.r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([expect.objectContaining({ type: "authorization", id: prepared.id, outcome: "applied" })]);
    expect((await w.r.dispatcher.runOnce({ execute: true })).job?.state).toBe("completed");

    // A repeat of the same submission is the same operation: answered, not posted again.
    const again = await c.submit(PERSON, "widgets", {
      payload: prepared.payload,
      payloadDigest: prepared.payloadDigest,
    });
    expect(again.publication?.replayed).toBe(true);
    expect((w.r.world.comments.get(12) ?? []).length).toBe(1);
  });

  test("a command (cancel) is signed with its issue, published there, and applied by the dispatcher", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const p = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    await c.submit(PERSON, "widgets", { payload: p.payload, payloadDigest: p.payloadDigest });
    await w.r.dispatcher.scan({ record: true });
    const cancel = await c.prepare(PERSON, "widgets", {
      action: "cancel",
      issue: 12,
      jobId: j.operationId,
      authorizationId: p.id,
    });
    expect(cancel.payload).toMatchObject({ issue: 12, repositoryId: REPO_ID });
    const sent = await c.submit(PERSON, "widgets", {
      payload: cancel.payload,
      payloadDigest: cancel.payloadDigest,
    });
    expect(sent).toMatchObject({ stage: "published", issue: 12 });
    await w.r.dispatcher.scan({ record: true });
    expect((await w.r.store.get(j.operationId))?.state).toBe("cancelled");
  });

  test("nothing is signed or published without the served repository, the profile, preparation, the exact digest and another person's approval", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    expect((await c.prepare(PERSON, "gadgets", authorizeRequest(j))).reason).toBe("repository-not-served");
    expect((await c.prepare(STRANGER, "widgets", authorizeRequest(j))).reason).toBe("not-admitted");
    expect((await c.prepare(READER, "widgets", authorizeRequest(j))).reason).toBe("not-admitted");
    const bad = await c.prepare(PERSON, "widgets", { ...authorizeRequest(j), maxLaunches: 9 });
    expect([bad.reason, bad.issues?.[0]]).toEqual(["invalid-request", expect.stringMatching(/^maxLaunches/)]);
    const p = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const submit = (payload: unknown, payloadDigest: unknown, who = PERSON) => c.submit(who, "widgets", { payload, payloadDigest });

    // Altered after preparation: the digest no longer names it.
    expect((await submit({ ...(p.payload as object), maxLaunches: 3 }, p.payloadDigest)).reason).toBe("digest-mismatch");
    // A payload this service never prepared (a caller-made one with its own digest).
    const forged = { ...(p.payload as object), nonce: randomBytes(16).toString("hex") };
    const { prepareAuthorization } = await import("../../packages/dispatch/src/index.ts");
    expect((await submit(forged, prepareAuthorization(forged).payloadDigest)).reason).toBe("not-prepared");
    // Prepared for someone else.
    expect((await submit(p.payload, p.payloadDigest, { ...PERSON, id: "colleague" })).reason).toBe("prepared-by-another-principal");
    expect(w.approvals).toEqual([]);

    for (const [mode, reason] of [
      ["no", "owner-declined"],
      ["other-digest", "approved-another-digest"],
      ["self", "self-approval"],
      ["anonymous", "approver-unknown"],
      ["throws", "approval-failed"],
    ] as const) {
      w.state.approve = mode;
      const r = await submit(p.payload, p.payloadDigest);
      expect([r.stage, r.reason]).toEqual(["approval-denied", reason]);
      expect(JSON.stringify(r)).not.toContain("/private/");
    }
    w.state.approve = "yes";
    w.state.signer = null;
    expect((await submit(p.payload, p.payloadDigest)).reason).toBe("no-signer");
    // A signer whose key the dispatcher did not pin: the dispatcher would refuse it, so it is not sent.
    w.state.signer = keyPair();
    expect((await submit(p.payload, p.payloadDigest)).reason).toMatch(/^not-pinned/);
    expect(w.written).toEqual([]);
  });

  test("a host hook that fails is a typed refusal that names no host path", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const p = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    for (const [hook, reason] of [
      ["signer", "host-signer-unavailable"],
      ["pinnedKeys", "host-keys-unavailable"],
      ["writer", "host-writer-unavailable"],
    ] as const) {
      w.state.breakHook = hook;
      const r = await c.submit(PERSON, "widgets", { payload: p.payload, payloadDigest: p.payloadDigest });
      expect(r.reason).toBe(reason);
      expect(JSON.stringify(r)).not.toContain("/srv/");
    }
    w.state.breakHook = "comments";
    expect(await c.inspect(PERSON, "widgets", 12)).toEqual({ ok: false, reason: "comments-unreadable" });
  });

  test("a write whose read-back differed, or whose answer was lost, is said so; reconcile settles it", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    w.state.writeStatus = "accepted";
    const p1 = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    expect((await c.submit(PERSON, "widgets", { payload: p1.payload, payloadDigest: p1.payloadDigest })).stage).toBe("publication-unverified");
    w.state.writeStatus = "indeterminate";
    const p2 = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const lost = await c.submit(PERSON, "widgets", { payload: p2.payload, payloadDigest: p2.payloadDigest });
    expect(lost).toMatchObject({ stage: "publication-uncertain", dispatcher: "not-observed" });
    const settled = await c.reconcile(PERSON, "widgets", lost.publication?.operationId as string);
    expect(settled).toMatchObject({ ok: true, stage: "published", dispatcher: "not-observed" });
  });

  test("inspection is read-only, survives malformed comments, keeps the newest, binds to the repository and names no key material", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const p = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    await c.submit(PERSON, "widgets", { payload: p.payload, payloadDigest: p.payloadDigest });
    const list = w.r.world.comments.get(12) ?? [];
    // Malformed: JSON that is not an object, under a marker.
    list.push({ commentId: 6000, body: "<!-- comforge-dispatch-command:v1 -->\n```json\nnull\n```" });
    list.push({ commentId: 6001, body: "<!-- comforge-dispatch-authorization:v1 -->\n```json\n5\n```" });
    // A forged copy, signed by nobody the dispatcher pinned.
    list.push({
      commentId: 6002,
      body: (list[0]?.body ?? "").replace(/"signature":"[^"]+"/, `"signature":"${"A".repeat(86)}"`),
    });
    const before = w.written.length;
    const seen = await c.inspect(PERSON, "widgets", 12);
    expect(seen.ok).toBe(true);
    const envelopes = (seen as { envelopes: { valid: boolean; bound: boolean; payloadDigest: string | null }[] }).envelopes;
    expect(envelopes.map((e) => [e.valid, e.bound])).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(envelopes[0]?.payloadDigest).toBe(p.payloadDigest);
    expect(JSON.stringify(seen)).not.toMatch(/"signature"|PUBLIC KEY/);
    expect(w.written.length).toBe(before);
    expect((await c.inspect(STRANGER, "widgets", 12)).ok).toBe(false);

    // More than a hundred: the newest are kept, and it says it cut.
    for (let i = 0; i < 120; i += 1) list.push({ commentId: 7000 + i, body: list[0]?.body ?? "" });
    const many = (await c.inspect(PERSON, "widgets", 12)) as {
      envelopes: { commentId: number }[];
      truncated: boolean;
    };
    expect(many.truncated).toBe(true);
    expect(many.envelopes.at(-1)?.commentId).toBe(7119);
  });

  test("the comment carries no caller text: many fake marker blocks elsewhere never hide the real one", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const p = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    // Someone else's comment stuffed with marker blocks, posted first.
    const fake = Array.from({ length: 20 }, () => "<!-- comforge-dispatch-authorization:v1 -->\n```json\n{}\n```").join("\n");
    w.r.world.comments.set(12, [{ commentId: 1, body: fake }]);
    await c.submit(PERSON, "widgets", { payload: p.payload, payloadDigest: p.payloadDigest });
    await w.r.dispatcher.scan({ record: true });
    expect((await w.r.store.get(j.operationId))?.state).toBe("ready");
    expect(typeof controlComment).toBe("function");
  });
});

// The hosted composition over HTTP: the host's own authenticated route (Fetch API, bearer
// tokens per principal) asks for and submits control; the dispatcher polls; its signed events
// go to a receiver; a remote MCP client over Streamable HTTP reads what the dispatcher reported.
// Each step is observed where it happens; none is claimed by the step before it.
describe("hosted composition over HTTP", () => {
  test("a remote route publishes; acceptance and the run are seen only in the dispatcher's own feed", async () => {
    const clock = { now: Date.now() };
    const w = world(clock);
    const c = await control(w.host);
    const tokens = new Map<string, Principal>([
      ["owner-token", PERSON],
      ["reader-token", READER],
    ]);
    // The host's route: authentication is the host's; the service checks admission per call.
    const route = async (req: Request): Promise<Response> => {
      const principal = tokens.get((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
      if (!principal) return new Response("unauthorized", { status: 401 });
      const body = (await req.json()) as Record<string, unknown>;
      const url = new URL(req.url);
      const out =
        url.pathname === "/control/prepare"
          ? await c.prepare(principal, "widgets", body)
          : await c.submit(principal, "widgets", body as { payload: unknown; payloadDigest: unknown });
      return Response.json(out);
    };
    const call = async (token: string, p: string, body: unknown) =>
      (await route(
        new Request(`https://control.example.test${p}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ).then((r) => r.json())) as Record<string, unknown>;

    const j = await job(w.r);
    expect((await call("reader-token", "/control/prepare", authorizeRequest(j))).reason).toBe("not-admitted");
    const prepared = await call("owner-token", "/control/prepare", authorizeRequest(j));
    expect(prepared.stage).toBe("prepared");
    const published = await call("owner-token", "/control/submit", {
      payload: prepared.payload,
      payloadDigest: prepared.payloadDigest,
    });
    expect(published).toMatchObject({ stage: "published", dispatcher: "not-observed" });

    // The receiver and the remote MCP server, as in dispatch monitoring.
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-control-"));
    const secret = randomBytes(24).toString("base64url");
    const receiverConfig = ReceiverConfigSchema.parse({
      schema: RECEIVER_CONFIG_SCHEMA,
      sources: [{ id: "laptop", secretEnv: "SOURCE", repositories: [REPO] }],
    });
    const configFile = path.join(dir, "receiver.json");
    writeFileSync(configFile, JSON.stringify(receiverConfig));
    const store = path.join(dir, "store");
    const receiver = createDispatchReceiver({
      config: receiverConfig,
      store: openEventStore(store, receiverConfig.retention),
      env: { SOURCE: secret },
    });
    const dispatch = await createStoreDispatch({ directory: store, configFile });
    const mcp = createHttpHandler({
      repositories: [],
      remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
      remote: {
        trustedConfig: () => {
          throw new Error("not used");
        },
        credentials: () => {
          throw new Error("not used");
        },
      } as unknown as RemoteHost,
      host: { runtime: () => ({}) as never },
      ...(dispatch ? { dispatch } : {}),
      authenticate: (req) => tokens.get((req.headers.get("authorization") ?? "").replace(/^Bearer /, "")) ?? null,
      allowedHosts: ["monitor.example.test"],
      allowedOrigins: [],
    });
    const client = new Client({ name: "control-test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("https://monitor.example.test/mcp"), {
        fetch: (input, init) => {
          const r = new Request(input, init);
          r.headers.set("host", "monitor.example.test");
          r.headers.set("authorization", "Bearer reader-token");
          return mcp.handle(r);
        },
      }),
    );
    const deliver = () =>
      deliverWebhooks({
        targets: [{ id: "monitor", url: "https://receiver.example.test/hooks", secretEnv: "SOURCE", repositories: [REPO], heartbeatSeconds: 60 }],
        source: { events: (o) => w.r.dispatcher.events(o) },
        state: fileWebhookState(path.join(dir, "hooks")),
        env: { SOURCE: secret },
        fetch: ((_u: string, init: RequestInit) => receiver.handle(new Request("https://receiver.example.test/hooks", init))) as unknown as typeof fetch,
        now: () => clock.now,
      });
    const remoteJob = async () => {
      const out = await client.callTool({
        name: "comforge_dispatch_job",
        arguments: { repository: "widgets", job: j.operationId },
      });
      return (out as { structuredContent?: { data?: { job?: { state?: string } } } }).structuredContent?.data?.job;
    };

    // Before the dispatcher polls, the feed says it is still waiting: publication is not acceptance.
    await deliver();
    expect((await remoteJob())?.state).toBe("awaiting_authorization");
    await w.r.dispatcher.scan({ record: true });
    await deliver();
    expect((await remoteJob())?.state).toBe("ready");
    await w.r.dispatcher.runOnce({ execute: true });
    await deliver();
    expect((await remoteJob())?.state).toBe("completed");
    await client.close();
    receiver.close();
  });
});
