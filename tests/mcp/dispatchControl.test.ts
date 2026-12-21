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
  type PreparedStore,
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

function world(clock?: { now: number }, over: { agentPolicy?: unknown; env?: Record<string, string> } = {}) {
  const owner = keyPair();
  const r = rig({
    ...(clock ? { clock } : {}),
    ...(over.env ? { env: over.env } : {}),
    config: config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          signers: { keys: [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem }] },
          ...(over.agentPolicy ? { agentPolicy: over.agentPolicy } : {}),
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

/** Issue #198: the policy digests each job's inspection shows, which a host signs in. */
const policies = new Map<string, Record<string, string>>();

async function job(r: ReturnType<typeof rig>): Promise<JobRecord> {
  await r.dispatcher.scan({ record: true });
  const [j] = await r.store.list();
  const shown = ((await r.dispatcher.status()) as { jobs: { jobId: string; policy: Record<string, string> }[] }).jobs;
  for (const v of shown) policies.set(v.jobId, v.policy);
  return j as JobRecord;
}

const authorizeRequest = (j: JobRecord) => ({
  policy: policies.get(j.operationId),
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

  test("issue #206 R2: the dispatcher's own prepared grant is signed unchanged, and applied; one for another job is refused", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    // What `comforge dispatch prepare JOB` prints, derived by the dispatcher itself.
    const derived = (await w.r.dispatcher.prepare({ jobId: j.operationId })) as { payload: Record<string, unknown>; payloadDigest: string };
    const { policy: _ignored, ...request } = authorizeRequest(j);
    const prepared = await c.prepare(PERSON, "widgets", { ...request, prepared: derived.payload });
    expect(prepared).toMatchObject({ stage: "prepared" });
    expect(prepared.payload).toEqual(derived.payload);
    expect(prepared.payloadDigest).toBe(derived.payloadDigest);
    await c.submit(PERSON, "widgets", { payload: prepared.payload, payloadDigest: prepared.payloadDigest });
    const scan = await w.r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([expect.objectContaining({ type: "authorization", outcome: "applied" })]);
    // A prepared grant for another issue, or without its policy, is never signed.
    const other = await c.prepare(PERSON, "widgets", { ...request, issue: 13, prepared: derived.payload });
    expect(other).toMatchObject({ reason: "invalid-request" });
    const { policy: _p, ...unbound } = derived.payload;
    const bare = await c.prepare(PERSON, "widgets", { ...request, prepared: unbound });
    expect(bare).toMatchObject({ reason: "invalid-request" });
  });

  test("issue #198: an approval that names no policy is refused by the dispatcher (policy-unbound)", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const { policy: _shown, ...withoutPolicy } = authorizeRequest(j);
    const bare = await c.prepare(PERSON, "widgets", withoutPolicy);
    await c.submit(PERSON, "widgets", { payload: bare.payload, payloadDigest: bare.payloadDigest });
    const refused = await w.r.dispatcher.scan({ record: true });
    expect(refused.controls).toEqual([expect.objectContaining({ type: "authorization", outcome: "refused", reason: "policy-unbound" })]);
  });

  test("issue #198: a signed follow-up budget is carried into the grant exactly as the owner approved it", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const followUp = { ci: true, reviews: false, rounds: 2, launches: 4, expiresAt: new Date(w.r.clock.now + 24 * 3_600_000).toISOString() };
    const prepared = await c.prepare(PERSON, "widgets", { ...authorizeRequest(j), followUp });
    expect(prepared.payload).toMatchObject({ followUp });
    await c.submit(PERSON, "widgets", { payload: prepared.payload, payloadDigest: prepared.payloadDigest });
    // The owner was asked about a payload that names the budget.
    expect(JSON.stringify(w.approvals.at(-1))).toContain('"rounds":2');
    const applied = await w.r.dispatcher.scan({ record: true });
    expect(applied.controls).toEqual([expect.objectContaining({ type: "authorization", outcome: "applied" })]);
    const stored = await w.r.store.get(j.operationId);
    expect(stored?.authorization?.authorization.followUp).toEqual(followUp);
    // A budget outside the bounds is refused before anything is signed.
    const bad = await c.prepare(PERSON, "widgets", { ...authorizeRequest(j), followUp: { ...followUp, rounds: 9 } });
    expect([bad.reason, bad.issues?.[0]]).toEqual(["invalid-request", expect.stringMatching(/^followUp/)]);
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
describe("issue #178: the owner approves the exact secret scope a host shows", () => {
  const KEY = `dummy-host-${"0123456789abcdef".repeat(2)}`;
  const policy = {
    secrets: { acknowledge: "agent-reads-values", source: "environment", pass: [{ name: "OPENROUTER_API_KEY" }] },
  };

  test("an approval without the scope is refused by the dispatcher; one naming it runs with the key", async () => {
    const w = world(undefined, { agentPolicy: policy, env: { OPENROUTER_API_KEY: KEY } });
    const c = await control(w.host);
    const j = await job(w.r);

    // What a host shows the owner before signing: names and the scope digest, never a value.
    const shown = ((await w.r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs[0] as {
      secrets: { names: string[]; scope: string; approved: boolean | null };
    };
    expect(shown.secrets).toMatchObject({ names: ["OPENROUTER_API_KEY"], approved: null });

    const bare = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    await c.submit(PERSON, "widgets", { payload: bare.payload, payloadDigest: bare.payloadDigest });
    const refused = await w.r.dispatcher.scan({ record: true });
    expect(refused.controls).toEqual([expect.objectContaining({ type: "authorization", outcome: "refused", reason: "secrets-unapproved" })]);

    const scoped = await c.prepare(PERSON, "widgets", {
      ...authorizeRequest(j),
      secrets: { scope: shown.secrets.scope, names: shown.secrets.names },
    });
    expect(scoped.payload).toMatchObject({ secrets: { scope: shown.secrets.scope, names: ["OPENROUTER_API_KEY"] } });
    await c.submit(PERSON, "widgets", { payload: scoped.payload, payloadDigest: scoped.payloadDigest });
    // The owner was asked about a payload that names the secrets.
    expect(JSON.stringify(w.approvals.at(-1))).toContain("OPENROUTER_API_KEY");
    expect(JSON.stringify(w.approvals)).not.toContain(KEY);
    const applied = await w.r.dispatcher.scan({ record: true });
    // The refused grant's comment is still read, and still refused; the scoped one applies.
    expect(applied.controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "authorization", id: scoped.id, outcome: "applied" }),
        expect.objectContaining({ id: bare.id, outcome: "refused" }),
      ]),
    );
    expect((await w.r.dispatcher.runOnce({ execute: true })).job?.state).toBe("completed");
    const run = w.r.world.spawned.find((s) => s.args[0] === "-p");
    expect(run?.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(JSON.stringify(w.written)).not.toContain(KEY);
  });
});

describe("issue #178 revision: the host shows and signs the verification phase", () => {
  const KEY = `dummy-host-verify-${"0123456789abcdef".repeat(2)}`;
  const policy = {
    secrets: {
      acknowledge: "agent-reads-values",
      source: "environment",
      pass: [{ name: "OPENROUTER_API_KEY", phases: ["agent", "verify"] }],
    },
  };

  test("an approval that leaves out the verification names is refused; one naming them applies", async () => {
    const w = world(undefined, { agentPolicy: policy, env: { OPENROUTER_API_KEY: KEY } });
    const c = await control(w.host);
    const j = await job(w.r);
    const shown = ((await w.r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs[0] as {
      secrets: { names: string[]; verify: string[]; scope: string };
    };
    expect(shown.secrets.verify).toEqual(["OPENROUTER_API_KEY"]);

    const agentOnly = await c.prepare(PERSON, "widgets", {
      ...authorizeRequest(j),
      secrets: { scope: shown.secrets.scope, names: shown.secrets.names },
    });
    await c.submit(PERSON, "widgets", { payload: agentOnly.payload, payloadDigest: agentOnly.payloadDigest });
    const refused = await w.r.dispatcher.scan({ record: true });
    expect(refused.controls).toEqual([expect.objectContaining({ id: agentOnly.id, outcome: "refused", reason: "secrets-unapproved" })]);

    const full = await c.prepare(PERSON, "widgets", {
      ...authorizeRequest(j),
      secrets: { scope: shown.secrets.scope, names: shown.secrets.names, verify: shown.secrets.verify },
    });
    expect(full.payload).toMatchObject({ secrets: { verify: ["OPENROUTER_API_KEY"] } });
    await c.submit(PERSON, "widgets", { payload: full.payload, payloadDigest: full.payloadDigest });
    const applied = await w.r.dispatcher.scan({ record: true });
    expect(applied.controls).toEqual(expect.arrayContaining([expect.objectContaining({ id: full.id, outcome: "applied" })]));
    expect((await w.r.dispatcher.runOnce({ execute: true })).job?.state).toBe("completed");
    expect(w.r.world.verifyOptions?.[0]?.environment?.OPENROUTER_API_KEY).toBe(KEY);
    expect(JSON.stringify(w.written)).not.toContain(KEY);
  });
});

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

// --- U5: durable, portable prepared approvals ----------------------------------------------------

/**
 * A host-owned prepared store, written the way a real one must be: records keyed by their own
 * request id, a durable claim that succeeds exactly once, and retention under the host's control.
 * Backed by a Map here; a real host uses its own authenticated table, and `bun:sqlite` or
 * `node:sqlite` is only one illustrative adapter.
 */
function preparedStore() {
  const rows = new Map<string, { recordDigest: string; expiresAt: string; record: Record<string, unknown>; claimed: boolean }>();
  const calls: string[] = [];
  const store: PreparedStore = {
    async put(entry) {
      calls.push(`put:${entry.requestId}`);
      // A real store writes the record as bytes; JSON here, so a test can edit what was "stored".
      rows.set(entry.requestId, {
        recordDigest: entry.recordDigest,
        expiresAt: entry.expiresAt,
        record: JSON.parse(JSON.stringify(entry.record)) as Record<string, unknown>,
        claimed: false,
      });
    },
    async get(requestId) {
      calls.push(`get:${requestId}`);
      const row = rows.get(requestId);
      return row ? { record: row.record, recordDigest: row.recordDigest } : null;
    },
    async claim(requestId) {
      calls.push(`claim:${requestId}`);
      const row = rows.get(requestId);
      if (!row || row.claimed) return false;
      row.claimed = true;
      return true;
    },
    async forget(requestId) {
      calls.push(`forget:${requestId}`);
      rows.delete(requestId);
    },
  };
  return { store, rows, calls };
}

describe("durable prepared approvals survive a restart", () => {
  const durable = async (w: ReturnType<typeof world>) => {
    const s = preparedStore();
    const c = await control({ ...w.host, prepared: () => s.store });
    return { s, c };
  };

  test("prepare stores the record; a fresh service submits it and publishes once", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    expect(prepared.stage).toBe("prepared");
    expect(prepared.prepared?.stored).toBe(true);
    expect(s.rows.size).toBe(1);
    expect(w.written).toEqual([]);

    // The process stops here. Everything in memory is gone; only the host's store remains.
    const after = await control({ ...w.host, prepared: () => s.store });
    const requestId = prepared.prepared?.requestId as string;
    const restored = await after.restore(PERSON, "widgets", { requestId });
    expect(restored).toMatchObject({ stage: "restored", issue: 12, jobId: j.operationId });
    // Exactly the bytes and digest the owner would have been shown before the restart.
    expect(restored.payload).toEqual(prepared.payload as Record<string, unknown>);
    expect(restored.payloadDigest).toBe(prepared.payloadDigest);

    const out = await after.submit(PERSON, "widgets", { requestId });
    expect(out).toMatchObject({ stage: "published", dispatcher: "not-observed" });
    expect(w.approvals.length).toBe(1);
    expect((w.r.world.comments.get(12) ?? []).length).toBe(1);
    const scan = await w.r.dispatcher.scan({ record: true });
    expect(scan.controls[0]).toMatchObject({ type: "authorization", outcome: "applied" });
  });

  test("the claim is durable and exactly once: a duplicate submit is `claimed`, never published twice", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    expect((await c.submit(PERSON, "widgets", { requestId })).stage).toBe("published");

    // Another process, the same record: the claim is taken, so nothing is approved or signed.
    const other = await control({ ...w.host, prepared: () => s.store });
    const again = await other.submit(PERSON, "widgets", { requestId });
    expect(again).toMatchObject({ stage: "claimed", reason: "already-claimed" });
    expect(w.approvals.length).toBe(1);
    expect((w.r.world.comments.get(12) ?? []).length).toBe(1);
  });

  test("the claim is taken before the owner is asked, so a denied approval is not retried blind", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    w.state.approve = "no";
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    expect(await c.submit(PERSON, "widgets", { requestId })).toMatchObject({
      stage: "approval-denied",
      reason: "owner-declined",
    });
    expect(s.calls.filter((k) => k.startsWith("claim:")).length).toBe(1);
    w.state.approve = "yes";
    expect((await c.submit(PERSON, "widgets", { requestId })).stage).toBe("claimed");
    expect(w.written).toEqual([]);
  });

  test("a payload edited in the host's store is refused, not signed as the approved one", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    const row = s.rows.get(requestId) as { record: Record<string, unknown> };
    const payload = row.record.payload as Record<string, unknown>;
    row.record.payload = { ...payload, maxLaunches: 3, delivery: "ready" };
    const out = await c.submit(PERSON, "widgets", { requestId });
    expect(out).toMatchObject({ stage: "stale", reason: "prepared-digest-mismatch" });
    expect(w.approvals).toEqual([]);
    expect(w.written).toEqual([]);
  });

  test("a record of another schema or version is refused, never partly read", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    const row = s.rows.get(requestId) as { record: Record<string, unknown>; recordDigest: string };
    row.record.version = 2;
    row.recordDigest = "0".repeat(64);
    expect(await c.submit(PERSON, "widgets", { requestId })).toMatchObject({
      stage: "stale",
      reason: "prepared-unsupported",
    });
  });

  test("an expired preparation is `expired` and is never refreshed", async () => {
    const clock = { now: Date.parse("2026-12-15T10:00:00Z") };
    const w = world(clock);
    const { c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    clock.now += 61 * 60_000;
    expect(await c.restore(PERSON, "widgets", { requestId })).toMatchObject({
      stage: "expired",
      reason: "prepared-expired",
    });
    expect(await c.submit(PERSON, "widgets", { requestId })).toMatchObject({ stage: "expired" });
    expect(w.approvals).toEqual([]);
  });

  test("a record is bound to its principal and its repository binding", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    const ELSE: Principal = {
      id: "someone-else",
      profiles: ["publisher"],
      repositories: ["widgets"],
    };
    expect(await c.submit(ELSE, "widgets", { requestId })).toMatchObject({
      stage: "stale",
      reason: "prepared-mismatch",
    });
    expect(w.approvals).toEqual([]);
    expect(s.calls).not.toContain(`claim:${requestId}`);
  });

  test("a caller-supplied record is still only a request: every later check still runs", async () => {
    const w = world();
    const { c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const record = prepared.prepared?.record as Record<string, unknown>;
    const recordDigest = prepared.prepared?.recordDigest as string;
    // Handed in rather than read from the store: accepted as a request, and the owner is still
    // asked, the signature still checked against the pinned keys, the publication still the
    // host's writer's.
    w.state.approve = "self";
    expect(await c.submit(PERSON, "widgets", { record, recordDigest })).toMatchObject({
      stage: "approval-denied",
      reason: "self-approval",
    });
    expect(w.written).toEqual([]);
  });

  test("without a store, a caller's record whose digest does not match its bytes is refused", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const record = prepared.prepared?.record as Record<string, unknown>;
    expect(await c.submit(PERSON, "widgets", { record, recordDigest: "1".repeat(64) })).toMatchObject({ stage: "stale", reason: "prepared-digest-mismatch" });
    expect(w.approvals).toEqual([]);
  });

  test("with a store, the store is the authority: a record it never held is not submittable", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const record = prepared.prepared?.record as Record<string, unknown>;
    const recordDigest = prepared.prepared?.recordDigest as string;
    // The host forgets it (retention, or it was never its own): a caller handing the same bytes
    // back gets `not-prepared`, not a publication, because the store decides what was prepared.
    await s.store.forget(record.requestId as string);
    expect(await c.submit(PERSON, "widgets", { record, recordDigest })).toMatchObject({
      reason: "not-prepared",
    });
    expect(w.approvals).toEqual([]);
    expect(w.written).toEqual([]);
  });

  test("restoring reads only: no approval, no signature, no claim, no publication", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    for (let i = 0; i < 3; i += 1) expect((await c.restore(PERSON, "widgets", { requestId })).stage).toBe("restored");
    expect(w.approvals).toEqual([]);
    expect(w.written).toEqual([]);
    expect(s.calls).not.toContain(`claim:${requestId}`);
    // Still submittable afterwards: a read changed nothing.
    expect((await c.submit(PERSON, "widgets", { requestId })).stage).toBe("published");
  });

  test("a reader may not submit, and an unserved repository is refused", async () => {
    const w = world();
    const { c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const requestId = prepared.prepared?.requestId as string;
    expect(await c.restore(STRANGER, "widgets", { requestId })).toMatchObject({
      reason: "not-admitted",
    });
    expect(await c.restore(PERSON, "gadgets", { requestId })).toMatchObject({
      reason: "repository-not-served",
    });
    // A record belongs to the principal that prepared it, so even another admitted principal
    // cannot read it back or submit it — the requester is part of what the record binds.
    expect(await c.restore(READER, "widgets", { requestId })).toMatchObject({
      stage: "stale",
      reason: "prepared-mismatch",
    });
    expect(await c.submit(READER, "widgets", { requestId })).toMatchObject({
      reason: "prepared-mismatch",
    });
    expect(w.written).toEqual([]);
  });

  test("without a store, control is ephemeral: the record is returned but nothing is persisted", async () => {
    const w = world();
    const c = await control(w.host);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    expect(prepared.prepared?.stored).toBe(false);
    expect(prepared.prepared?.recordDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(await c.restore(PERSON, "widgets", { requestId: prepared.prepared?.requestId as string })).toMatchObject({ reason: "no-prepared-store" });
    // The payload path still works exactly as before, in this process.
    const out = await c.submit(PERSON, "widgets", {
      payload: prepared.payload,
      payloadDigest: prepared.payloadDigest,
    });
    expect(out.stage).toBe("published");
  });

  test("a record holds no signature, key or credential", async () => {
    const w = world();
    const { c } = await durable(w);
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    const text = JSON.stringify(prepared.prepared?.record);
    for (const forbidden of ["signature", "keyId", "PRIVATE KEY", "ghp_", "sk-ant"]) expect(text).not.toContain(forbidden);
  });

  test("a store that refuses to write is a refusal, never a silently ephemeral preparation", async () => {
    const w = world();
    const c = await control({
      ...w.host,
      prepared: () => ({
        async put() {
          throw new Error("/srv/host/db is read-only");
        },
        async get() {
          return null;
        },
        async claim() {
          return true;
        },
        async forget() {},
      }),
    });
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    expect(prepared).toMatchObject({ stage: "refused", reason: "prepared-not-stored" });
    // The host's own path never leaks through a refusal.
    expect(JSON.stringify(prepared)).not.toContain("/srv/host");
  });

  test("a command is as portable as an authorization", async () => {
    const w = world();
    const { s, c } = await durable(w);
    const j = await job(w.r);
    const auth = await c.prepare(PERSON, "widgets", authorizeRequest(j));
    await c.submit(PERSON, "widgets", { requestId: auth.prepared?.requestId as string });
    await w.r.dispatcher.scan({ record: true });
    const cancel = await c.prepare(PERSON, "widgets", {
      action: "cancel",
      issue: 12,
      jobId: j.operationId,
      authorizationId: auth.id,
    });
    expect(cancel.prepared?.stored).toBe(true);
    const after = await control({ ...w.host, prepared: () => s.store });
    const out = await after.submit(PERSON, "widgets", {
      requestId: cancel.prepared?.requestId as string,
    });
    expect(out).toMatchObject({ stage: "published", action: "cancel", issue: 12 });
    await w.r.dispatcher.scan({ record: true });
    expect((await w.r.store.get(j.operationId))?.state).toBe("cancelled");
  });
});
