import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { keyIdFor } from "@comforge/core";
import type { GitHubWriter, WriteOperation } from "@comforge/github";
import type { JobRecord } from "../../packages/dispatch/src/index.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "../../packages/dispatch/test/harness.ts";
import type { Principal } from "../../packages/mcp/src/contracts.ts";
import { type ApprovalRequest, createDispatchControl, type DispatchControlHost } from "../../packages/mcp/src/dispatchControl.ts";

// Remote dispatch control, composed by a host, in one process: a principal asks → the host
// admits it → the owner approves the exact digest → the host's own signing port signs → the
// signature is checked against the dispatcher's pinned keys → the host's writer publishes one
// marked comment → a real dispatcher finds it on its own poll, verifies it and runs the job.
// The GitHub writer is a test double of `@comforge/github`'s interface (this is a simulation of
// the transport, not a real GitHub write).

const T0 = Date.parse("2026-12-15T10:00:00Z");
const REPOSITORY = { id: "widgets", owner: "acme", name: "widgets" };
const PERSON: Principal = { id: "owner-session", profiles: ["read-only"], repositories: ["widgets"] };
const STRANGER: Principal = { id: "other", profiles: ["read-only"], repositories: ["gadgets"] };

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { keyId: keyIdFor(publicKeyPem), publicKeyPem, privateKey };
}

function world() {
  const owner = keyPair();
  const r = rig({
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
    approve: "yes" as "yes" | "no" | "other-digest",
    signer: owner as ReturnType<typeof keyPair> | null,
    writeStatus: "verified" as "verified" | "indeterminate",
  };
  const published = new Set<string>();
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
      return {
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
      };
    },
    async reconcile() {
      throw new Error("not used");
    },
    async abandon() {},
  } as unknown as GitHubWriter;
  const host: DispatchControlHost = {
    admit: ({ principal }) => principal.id === PERSON.id,
    async approve(request) {
      approvals.push(request);
      if (state.approve === "no") return { approved: false, reason: "owner-declined" };
      return {
        approved: true,
        digest: state.approve === "other-digest" ? "0".repeat(64) : request.digest,
      };
    },
    signer: () =>
      state.signer
        ? {
            keyId: (state.signer as ReturnType<typeof keyPair>).keyId,
            publicKeyPem: (state.signer as ReturnType<typeof keyPair>).publicKeyPem,
            sign: async (bytes) => sign(null, bytes, (state.signer as ReturnType<typeof keyPair>).privateKey),
          }
        : null,
    pinnedKeys: () => [{ keyId: owner.keyId, publicKeyPem: owner.publicKeyPem }],
    writer: () => writer,
    comments: async (_repo, issue) => r.world.comments.get(issue) ?? [],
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
  repositoryId: REPO_ID,
  issue: 12,
  jobId: j.operationId,
  ticket: j.candidate.ticket,
  specDigest: DIGEST,
  kind: "initial",
  agents: ["claude-code"],
  maxLaunches: 1,
  delivery: "draft",
});

describe("remote dispatch control composed by a host", () => {
  test("request → owner approval of the exact digest → port signature → one published comment → the dispatcher's own poll runs it", async () => {
    const w = world();
    const control = await createDispatchControl(w.host);
    expect(control).not.toBeNull();
    const c = control as NonNullable<typeof control>;
    const j = await job(w.r);
    const prepared = await c.prepare(PERSON, REPOSITORY, authorizeRequest(j));
    expect(prepared).toMatchObject({ stage: "prepared", dispatcher: "not-observed" });
    expect(w.written).toEqual([]);

    const result = await c.submit(PERSON, REPOSITORY, {
      payload: prepared.payload,
      digest: prepared.digest,
    });
    expect(result).toMatchObject({ stage: "published", dispatcher: "not-observed" });
    expect(w.approvals.map((a) => [a.digest, a.requestedBy.id])).toEqual([[prepared.digest as string, PERSON.id]]);
    // Through the writer's idempotent issue.comment operation; nothing else is written.
    expect(w.written.map((o) => [o.kind, (o as { issueNumber: number }).issueNumber])).toEqual([["issue.comment", 12]]);
    // The answer claims a publication, never a launch.
    expect(JSON.stringify(result)).not.toMatch(/launch|running|completed/);

    const scan = await w.r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([expect.objectContaining({ type: "authorization", id: prepared.id, outcome: "applied" })]);
    const run = await w.r.dispatcher.runOnce({ execute: true });
    expect(run.job?.state).toBe("completed");

    // A repeat of the same submission is the same operation: answered, not posted again.
    const again = await c.submit(PERSON, REPOSITORY, {
      payload: prepared.payload,
      digest: prepared.digest,
    });
    expect(again.publication?.replayed).toBe(true);
    expect((w.r.world.comments.get(12) ?? []).length).toBe(1);
  });

  test("a command (cancel) goes the same way and the dispatcher applies it", async () => {
    const w = world();
    const c = (await createDispatchControl(w.host)) as NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
    const j = await job(w.r);
    const p = await c.prepare(PERSON, REPOSITORY, authorizeRequest(j));
    await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest });
    await w.r.dispatcher.scan({ record: true });
    const cancel = await c.prepare(PERSON, REPOSITORY, {
      action: "cancel",
      repositoryId: REPO_ID,
      issue: 12,
      jobId: j.operationId,
      authorizationId: p.id,
    });
    const sent = await c.submit(PERSON, REPOSITORY, {
      payload: cancel.payload,
      digest: cancel.digest,
      issue: 12,
    });
    expect(sent.stage).toBe("published");
    await w.r.dispatcher.scan({ record: true });
    expect((await w.r.store.get(j.operationId))?.state).toBe("cancelled");
  });

  test("nothing is signed or published without admission, the exact digest and the owner's approval", async () => {
    const w = world();
    const c = (await createDispatchControl(w.host)) as NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
    const j = await job(w.r);
    expect((await c.prepare(STRANGER, REPOSITORY, authorizeRequest(j))).reason).toBe("not-admitted");
    const p = await c.prepare(PERSON, REPOSITORY, authorizeRequest(j));

    // Altered after preparation: the digest no longer names it.
    const widened = { ...(p.payload as object), maxLaunches: 3 };
    expect((await c.submit(PERSON, REPOSITORY, { payload: widened, digest: p.digest })).reason).toBe("digest-mismatch");
    // Another repository's binding.
    expect((await c.submit(PERSON, { ...REPOSITORY, name: "gadgets" }, { payload: p.payload, digest: p.digest })).reason).toBe("repository-mismatch");
    // A principal the host does not admit, even with a valid prepared payload.
    expect((await c.submit(STRANGER, REPOSITORY, { payload: p.payload, digest: p.digest })).reason).toBe("not-admitted");
    expect(w.approvals).toEqual([]);

    w.state.approve = "no";
    expect((await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest })).stage).toBe("approval-denied");
    w.state.approve = "other-digest";
    expect((await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest })).stage).toBe("approval-denied");
    w.state.approve = "yes";
    w.state.signer = null;
    expect((await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest })).reason).toBe("no-signer");
    // A signer whose key the dispatcher did not pin: the dispatcher would refuse it, so it is not sent.
    w.state.signer = keyPair();
    expect((await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest })).reason).toMatch(/^not-pinned/);
    expect(w.written).toEqual([]);
  });

  test("an uncertain write is reported as such, never as accepted", async () => {
    const w = world();
    w.state.writeStatus = "indeterminate";
    const c = (await createDispatchControl(w.host)) as NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
    const j = await job(w.r);
    const p = await c.prepare(PERSON, REPOSITORY, authorizeRequest(j));
    const r = await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest });
    expect(r).toMatchObject({ stage: "publication-uncertain", dispatcher: "not-observed" });
  });

  test("inspection is read-only, validates against the pinned keys and returns no key material", async () => {
    const w = world();
    const c = (await createDispatchControl(w.host)) as NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
    const j = await job(w.r);
    const p = await c.prepare(PERSON, REPOSITORY, authorizeRequest(j));
    await c.submit(PERSON, REPOSITORY, { payload: p.payload, digest: p.digest });
    // A forged copy, signed by nobody the dispatcher pinned.
    const forged = (w.r.world.comments.get(12)?.[0]?.body ?? "").replace(/"signature":"[^"]+"/, `"signature":"${"A".repeat(86)}"`);
    w.r.world.comments.get(12)?.push({ commentId: 6000, body: forged });
    const before = w.written.length;
    const seen = await c.inspect(PERSON, REPOSITORY, 12);
    expect(seen.ok).toBe(true);
    const envelopes = (seen as { envelopes: { valid: boolean; reason: string | null }[] }).envelopes;
    expect(envelopes.map((e) => [e.valid, e.reason])).toEqual([
      [true, null],
      [false, "authorization-mismatch"],
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/"signature"|PUBLIC KEY|base64/);
    expect(w.written.length).toBe(before);
    expect((await c.inspect(STRANGER, REPOSITORY, 12)).ok).toBe(false);
    expect(T0).toBeGreaterThan(0);
  });
});
