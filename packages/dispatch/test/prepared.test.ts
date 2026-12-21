import { describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  exportPrepared,
  MAX_PREPARED_LIFETIME_MS,
  PREPARED_SCHEMA,
  PREPARED_VERSION,
  type PreparedRequest,
  prepareAuthorization,
  prepareCommand,
  preparedBytes,
  preparedDigestOf,
  restorePrepared,
  SCHEMAS,
} from "../src/index.ts";
import { DIGEST, HEAD, REPO, REPO_ID } from "./harness.ts";

/**
 * Portable prepared control requests. A record is untrusted input on the way back in, so every
 * test here removes exactly one guarantee and asserts the matching refusal: a record whose
 * payload was edited, whose digest was kept from an earlier version, whose identity no longer
 * agrees with its payload, whose expiry has passed, or that was written by another build.
 */

const T0 = Date.parse("2026-12-15T10:00:00Z");
const now = (ms = 0) => new Date(T0 + ms);
const JOB_ID = `job-${"1".repeat(32)}`;

function authorization(over: Record<string, unknown> = {}) {
  return prepareAuthorization({
    schema: SCHEMAS.authorization,
    authorizationId: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    repository: REPO,
    repositoryId: REPO_ID,
    ticket: "ACME-101",
    issue: 12,
    jobId: JOB_ID,
    specDigest: DIGEST,
    kind: "initial",
    agents: ["claude-code"],
    maxLaunches: 2,
    delivery: "draft",
    issuedAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 24 * 3_600_000).toISOString(),
    ...over,
  }).authorization as unknown as Record<string, unknown>;
}

function command(action: "cancel" | "revoke" | "retry" = "cancel") {
  return prepareCommand({
    schema: SCHEMAS.command,
    commandId: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    action,
    repository: REPO,
    repositoryId: REPO_ID,
    jobId: JOB_ID,
    authorizationId: randomUUID(),
    issue: 12,
    issuedAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 12 * 3_600_000).toISOString(),
  }).command as unknown as Record<string, unknown>;
}

const requestedBy = { principal: "session-7", binding: "widgets", profiles: ["publisher"] };

function exported(payload = authorization(), action: "authorize" | "cancel" = "authorize") {
  return exportPrepared({
    requestId: randomUUID(),
    action,
    payload,
    requestedBy,
    preparedAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + 30 * 60_000).toISOString(),
  });
}

const expectOk = (r: ReturnType<typeof restorePrepared>) => {
  if (!r.ok) throw new Error(`expected a restored record, got ${r.reason}: ${r.message}`);
  return r;
};

describe("exporting a prepared request", () => {
  test("states the identity read out of the payload, and derives the payload digest itself", () => {
    const payload = authorization();
    const { record, recordDigest } = exported(payload);
    expect(record.schema).toBe(PREPARED_SCHEMA);
    expect(record.version).toBe(PREPARED_VERSION);
    expect(record.repository).toBe(REPO);
    expect(record.repositoryId).toBe(REPO_ID);
    expect(record.issue).toBe(12);
    expect(record.jobId).toBe(JOB_ID);
    expect(record.payloadId).toBe(payload.authorizationId);
    expect(record.payloadDigest).toBe(prepareAuthorization(payload).payloadDigest);
    expect(record.binding?.ticket).toBe("ACME-101");
    expect(record.binding?.specDigest).toBe(DIGEST);
    expect(recordDigest).toBe(preparedDigestOf(record));
  });

  test("the record carries the payload byte for byte", () => {
    const payload = authorization();
    expect(exported(payload).record.payload).toEqual(payload);
  });

  test("a revision authorization carries its pull request, head and review digest", () => {
    const payload = authorization({
      kind: "revision",
      revision: { pullRequest: 30, reviewedHead: HEAD, reviewDigest: "c".repeat(64) },
    });
    const { record } = exported(payload);
    expect(record.binding?.revision).toEqual({
      pullRequest: 30,
      reviewedHead: HEAD,
      reviewDigest: "c".repeat(64),
    });
  });

  test("an authorization that binds artifact inputs carries them exactly", () => {
    const inputs = [
      {
        id: "art_18a6aa2a4283f015a8731ad2",
        sha256: "e".repeat(64),
        bytes: 15,
        filename: "brief.md",
        purpose: "input" as const,
        on: { kind: "issue" as const, number: 12 },
        required: true,
      },
    ];
    const payload = authorization({ inputs });
    const { record, recordDigest } = exported(payload);
    expect(record.binding?.inputs).toEqual(inputs);
    const r = expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expect(r.record.payload.inputs).toEqual(inputs);
    // An input swapped for other bytes in the store is caught, like any other edit.
    const edited = {
      ...record,
      payload: { ...record.payload, inputs: [{ ...inputs[0], sha256: "f".repeat(64) }] },
    };
    const bad = restorePrepared(edited, { now: now() });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("prepared-payload-mismatch");
  });

  test("issue #206 R2: the policy digests an authorization approves are bound into its record", () => {
    const policy = { "claude-code": "c".repeat(64) };
    const payload = authorization({ policy });
    const { record, recordDigest } = exported(payload);
    expect(record.binding?.policy).toEqual(policy);
    expectOk(restorePrepared(record, { now: now(), recordDigest }));
    // A store that swaps the payload's policy beside an unchanged binding is caught.
    const swapped = {
      ...record,
      payload: { ...record.payload, policy: { "claude-code": "e".repeat(64) } },
    };
    const bad = restorePrepared(swapped as never, { now: now() });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("prepared-payload-mismatch");
    // A 0.7 record (no bound policy) whose payload carries one is refused: prepare it again.
    const legacy = { ...record, binding: { ...record.binding, policy: undefined } };
    const old = restorePrepared(JSON.parse(JSON.stringify(legacy)), { now: now() });
    expect(old.ok).toBe(false);
  });

  test("issue #178: the secret scope an authorization approves is bound into its record", () => {
    const secrets = { scope: "d".repeat(64), names: ["OPENROUTER_API_KEY"] };
    const payload = authorization({ secrets });
    const { record, recordDigest } = exported(payload);
    expect(record.binding?.secrets).toEqual(secrets);
    const r = expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expect(r.record.payload.secrets).toEqual(secrets);
    // A store that widens the names beside an unchanged payload is caught.
    const widened = {
      ...record,
      binding: {
        ...record.binding,
        secrets: { ...secrets, names: ["OPENROUTER_API_KEY", "MORE_KEY"] },
      },
    };
    const bad = restorePrepared(widened as never, { now: now() });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("prepared-payload-mismatch");
    // And a record without the binding, for a payload that has one, as well.
    const { secrets: _s, ...unbound } = record.binding as Record<string, unknown>;
    const dropped = restorePrepared({ ...record, binding: unbound } as never, { now: now() });
    expect(dropped.ok).toBe(false);
  });

  test("a command record names the authorization it acts on and no binding", () => {
    const payload = command("revoke");
    const { record } = exportPrepared({
      requestId: randomUUID(),
      action: "revoke",
      payload,
      requestedBy,
      preparedAt: new Date(T0).toISOString(),
      expiresAt: new Date(T0 + 10 * 60_000).toISOString(),
    });
    expect(record.action).toBe("revoke");
    expect(record.authorizationId).toBe(payload.authorizationId);
    expect(record.binding).toBeUndefined();
  });

  test("never outlives the payload it carries", () => {
    const payload = authorization({ expiresAt: new Date(T0 + 5 * 60_000).toISOString() });
    const { record } = exported(payload);
    expect(record.expiresAt).toBe(new Date(T0 + 5 * 60_000).toISOString());
  });

  test("an action that disagrees with the payload's schema is refused", () => {
    expect(() =>
      exportPrepared({
        requestId: randomUUID(),
        action: "cancel",
        payload: authorization(),
        requestedBy,
        preparedAt: new Date(T0).toISOString(),
        expiresAt: new Date(T0 + 60_000).toISOString(),
      }),
    ).toThrow();
  });

  test("a preparation longer than the maximum lifetime is refused", () => {
    expect(() =>
      exportPrepared({
        requestId: randomUUID(),
        action: "authorize",
        payload: authorization(),
        requestedBy,
        preparedAt: new Date(T0).toISOString(),
        expiresAt: new Date(T0 + MAX_PREPARED_LIFETIME_MS + 1000).toISOString(),
      }),
    ).toThrow();
  });
});

describe("canonical bytes and digests", () => {
  test("the digest covers the schema as a domain separator and the canonical record", () => {
    const { record, recordDigest } = exported();
    const bytes = preparedBytes(record);
    expect(bytes.subarray(0, PREPARED_SCHEMA.length).toString()).toBe(PREPARED_SCHEMA);
    expect(recordDigest).toBe(createHash("sha256").update(bytes).digest("hex"));
  });

  test("a record is not hashed like the payload it carries: the domains are separate", () => {
    const payload = authorization();
    const { recordDigest, record } = exported(payload);
    expect(recordDigest).not.toBe(record.payloadDigest);
  });

  test("serializing and parsing the record as JSON keeps its exact bytes and digest", () => {
    const { record, recordDigest } = exported();
    const roundTripped = JSON.parse(JSON.stringify(record)) as unknown;
    const restored = expectOk(restorePrepared(roundTripped, { now: now(), recordDigest }));
    expect(preparedDigestOf(restored.record)).toBe(recordDigest);
    expect(preparedBytes(restored.record).equals(preparedBytes(record))).toBe(true);
  });

  test("key order in the stored JSON does not change the digest", () => {
    const { record, recordDigest } = exported();
    const reordered = Object.fromEntries(Object.entries(record).reverse()) as unknown;
    expect(expectOk(restorePrepared(reordered, { now: now(), recordDigest })).recordDigest).toBe(
      recordDigest,
    );
  });
});

describe("restoring is a verification, not a reconstruction", () => {
  test("a record the host wrote restores to the same payload and digest", () => {
    const payload = authorization();
    const { record, recordDigest } = exported(payload);
    const r = expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expect(r.record.payload).toEqual(payload);
    expect(r.payloadDigest).toBe(prepareAuthorization(payload).payloadDigest);
    expect(r.recordDigest).toBe(recordDigest);
  });

  test("a payload edited in the store is refused, never signed as the approved one", () => {
    const { record, recordDigest } = exported();
    const tampered = {
      ...record,
      payload: { ...record.payload, maxLaunches: 3 },
    };
    // Even with the record digest recomputed over the edit, the payload no longer hashes to the
    // digest the record states, which is the digest an owner would have approved.
    const r = restorePrepared(tampered, {
      now: now(),
      recordDigest: preparedDigestOf(tampered as PreparedRequest),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
    expect(restorePrepared(tampered, { now: now(), recordDigest }).ok).toBe(false);
  });

  test("a payload digest swapped for another request's is refused", () => {
    const { record } = exported();
    const other = exported();
    const swapped = { ...record, payloadDigest: other.record.payloadDigest };
    const r = restorePrepared(swapped, { now: now() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
  });

  test("a record whose stated identity no longer agrees with its payload is refused", () => {
    const { record } = exported();
    for (const over of [
      { issue: 13 },
      { repositoryId: 9999 },
      { jobId: `job-${"2".repeat(32)}` },
      { payloadId: randomUUID() },
    ]) {
      const edited = { ...record, ...over };
      const r = restorePrepared(edited, { now: now() });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
    }
  });

  test("a binding edited away from the payload is refused", () => {
    const { record } = exported();
    const edited = {
      ...record,
      binding: { ...record.binding, agents: ["claude-code", "codex"] },
    };
    const r = restorePrepared(edited, { now: now() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
  });

  test("a stored digest that does not match the record's bytes is refused", () => {
    const { record } = exported();
    const r = restorePrepared(record, { now: now(), recordDigest: "f".repeat(64) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-digest-mismatch");
  });

  test("restoring mutates nothing: the same record restores identically twice", () => {
    const { record, recordDigest } = exported();
    const before = JSON.stringify(record);
    expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expect(JSON.stringify(record)).toBe(before);
  });
});

describe("expiry is never extended", () => {
  test("a record past its own expiry is refused", () => {
    const { record, recordDigest } = exported();
    const r = restorePrepared(record, { now: now(31 * 60_000), recordDigest });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-expired");
  });

  test("a record whose payload has expired is refused even when the record has not", () => {
    const payload = authorization({ expiresAt: new Date(T0 + 2 * 60_000).toISOString() });
    const { record } = exportPrepared({
      requestId: randomUUID(),
      action: "authorize",
      payload,
      requestedBy,
      preparedAt: new Date(T0).toISOString(),
      // The export already clamps this to the payload's expiry; assert the restore agrees.
      expiresAt: new Date(T0 + 30 * 60_000).toISOString(),
    });
    const r = restorePrepared(record, { now: now(3 * 60_000) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-expired");
  });

  test("restoring does not move the expiry forward", () => {
    const { record, recordDigest } = exported();
    const r = expectOk(restorePrepared(record, { now: now(60_000), recordDigest }));
    expect(r.record.expiresAt).toBe(record.expiresAt);
  });
});

describe("migration and malformed input", () => {
  test("another schema or version is refused as unsupported, never partly read", () => {
    const { record } = exported();
    for (const over of [{ schema: "comforge-dispatch-prepared/v2" }, { version: 2 }]) {
      const r = restorePrepared({ ...record, ...over }, { now: now() });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("prepared-unsupported");
    }
  });

  test("anything that is not a record object is refused", () => {
    for (const raw of [null, undefined, 7, "x", [], [{ schema: PREPARED_SCHEMA }]]) {
      const r = restorePrepared(raw, { now: now() });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("prepared-malformed");
    }
  });

  test("an unknown key is refused, not ignored", () => {
    const { record } = exported();
    const r = restorePrepared({ ...record, approvedBy: "owner" }, { now: now() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-malformed");
  });

  test("a record carrying a payload that is not an authorization or command is refused", () => {
    const { record } = exported();
    const r = restorePrepared({ ...record, payload: { schema: "nonsense" } }, { now: now() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
  });
});

describe("binding to the caller", () => {
  test("another repository, binding, principal, request or issue is refused", () => {
    const { record, recordDigest } = exported();
    const cases: Record<string, unknown>[] = [
      { repository: "acme/other" },
      { repositoryId: 1 },
      { binding: "other" },
      { principal: "session-8" },
      { requestId: randomUUID() },
      { issue: 99 },
    ];
    for (const expectation of cases) {
      const r = restorePrepared(record, { now: now(), recordDigest, expect: expectation });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("prepared-mismatch");
    }
  });

  test("the caller's own repository, binding, principal and issue restore", () => {
    const { record, recordDigest } = exported();
    expectOk(
      restorePrepared(record, {
        now: now(),
        recordDigest,
        expect: {
          repository: REPO.toUpperCase(),
          repositoryId: REPO_ID,
          binding: "widgets",
          principal: "session-7",
          requestId: record.requestId,
          issue: 12,
        },
      }),
    );
  });

  test("a command record restores and keeps its action and authorization", () => {
    const payload = command("retry");
    const { record, recordDigest } = exportPrepared({
      requestId: randomUUID(),
      action: "retry",
      payload,
      requestedBy,
      preparedAt: new Date(T0).toISOString(),
      expiresAt: new Date(T0 + 10 * 60_000).toISOString(),
    });
    const r = expectOk(restorePrepared(record, { now: now(), recordDigest }));
    expect(r.record.action).toBe("retry");
    expect(r.payloadDigest).toBe(prepareCommand(payload).payloadDigest);
  });

  test("a command whose action was edited away from its payload is refused", () => {
    const payload = command("cancel");
    const { record } = exportPrepared({
      requestId: randomUUID(),
      action: "cancel",
      payload,
      requestedBy,
      preparedAt: new Date(T0).toISOString(),
      expiresAt: new Date(T0 + 10 * 60_000).toISOString(),
    });
    const r = restorePrepared({ ...record, action: "revoke" }, { now: now() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("prepared-payload-mismatch");
  });

  test("a record holds no approval, signature, key or credential", () => {
    const { record } = exported();
    const text = JSON.stringify(record);
    for (const forbidden of ["signature", "keyId", "privateKey", "approvedBy", "token"])
      expect(text).not.toContain(forbidden);
  });
});
