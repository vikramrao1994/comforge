import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto";
import { keyIdFor } from "@comforge/core";
import {
  type Command,
  type CommandAction,
  commandSigningBytes,
  controlComment,
  type JobRecord,
  SCHEMAS,
} from "../src/index.ts";
import { config, DIGEST, REPO, REPO_ID, rig, signedAuthorization, type World } from "./harness.ts";

// The owner's revision of issue #175 (R1 to R6), one describe block per item and finding.
// Deterministic doubles throughout: no network, no model, no credential.

const T0 = Date.parse("2026-12-15T10:00:00Z");
type Signer = { key: { keyId: string; publicKeyPem: string }; privateKey: KeyObject };

function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

function cfg(owner: Signer, over: Record<string, unknown> = {}) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        signers: { keys: [owner.key] },
      },
    },
    authorization: { issueComments: true, commands: true },
    ...over,
  });
}

function command(owner: Signer, action: CommandAction, jobId: string, authorizationId: string) {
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
    commentId: 5000 + stamp,
    body,
    updatedAt: new Date(T0 + stamp * 1000).toISOString(),
  });
  world.comments.set(issue, list);
};
const commentOf = (env: unknown) => controlComment(env as never).body;
const grantOf = (owner: Signer, over: Record<string, unknown> = {}) =>
  signedAuthorization(owner as never, over);

describe("R5 and the real run's AUTH-06: every signed grant read gets a durable receipt", () => {
  test("a second grant posted while the first is live is observed, refused, and stays refused", async () => {
    const owner = signer();
    const r = rig({ config: cfg(owner) });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    const g1 = grantOf(owner, { maxLaunches: 1 });
    post(r.world, 12, commentOf(g1));
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.authorization?.authorization.authorizationId).toBe(
      g1.authorization.authorizationId,
    );

    // The second arrives while the first can still launch: read, refused, recorded.
    const g2 = grantOf(owner, { maxLaunches: 3 });
    post(r.world, 12, commentOf(g2));
    const second = await r.dispatcher.scan({ record: true });
    expect(second.controls.filter((c) => c.id === g2.authorization.authorizationId)).toMatchObject([
      { outcome: "refused", reason: "authorization-conflict" },
    ]);
    const held = (await r.store.get(id)) as JobRecord;
    expect(held.authorization?.authorization.authorizationId).toBe(
      g1.authorization.authorizationId,
    );
    expect(held.grantLog?.map((g) => [g.authorizationId, g.outcome, g.reason])).toEqual([
      [g1.authorization.authorizationId, "applied", null],
      [g2.authorization.authorizationId, "refused", "authorization-conflict"],
    ]);

    // Read again on the next poll: no second receipt.
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.grantLog).toHaveLength(2);

    // The owner revokes the first: the refused second is not applied in its place.
    post(r.world, 12, commentOf(command(owner, "revoke", id, g1.authorization.authorizationId)));
    await r.dispatcher.scan({ record: true });
    const after = (await r.store.get(id)) as JobRecord;
    expect(after.state).toBe("awaiting_authorization");
    expect(after.authorizationHistory).not.toContain(g2.authorization.authorizationId);

    // A new grant after the revoke applies.
    const g3 = grantOf(owner, { maxLaunches: 1 });
    post(r.world, 12, commentOf(g3));
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.authorization?.authorization.authorizationId).toBe(
      g3.authorization.authorizationId,
    );
  });

  test("status shows each receipt: applied, refused with its reason, never a forged one", async () => {
    const owner = signer();
    const stranger = signer();
    const r = rig({ config: cfg(owner) });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    // A grant signed by a key this repository does not trust: no receipt (anyone can comment).
    post(r.world, 12, commentOf(grantOf(stranger)));
    // An expired grant from the owner: a receipt, refused.
    const expired = grantOf(owner, {
      issuedAt: new Date(T0 - 3 * 3_600_000).toISOString(),
      expiresAt: new Date(T0 - 3_600_000).toISOString(),
    });
    post(r.world, 12, commentOf(expired));
    const good = grantOf(owner);
    post(r.world, 12, commentOf(good));
    await r.dispatcher.scan({ record: true });
    const summary = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(summary?.grants).toEqual([
      expect.objectContaining({
        authorizationId: expired.authorization.authorizationId,
        outcome: "refused",
        reason: "authorization-expired",
        keyId: owner.key.keyId,
      }),
      expect.objectContaining({
        authorizationId: good.authorization.authorizationId,
        outcome: "applied",
      }),
    ]);
    const notes = ((await r.store.get(id)) as JobRecord).events.filter(
      (e) => e.type === "note" && e.detail?.grant !== undefined,
    );
    // A refusal is a note; the applied grant's record is its `authorized` event.
    expect(notes.map((e) => e.detail?.outcome)).toEqual(["refused"]);
  });

  test("a local grant gets a receipt too", async () => {
    const owner = signer();
    const r = rig({ config: cfg(owner) });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    const a = await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    expect((await r.store.get(id))?.grantLog).toMatchObject([
      { authorizationId: a.authorizationId, outcome: "applied", via: "local", keyId: null },
    ]);
  });
});
