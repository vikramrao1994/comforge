/**
 * The models of @comforge/verification against the code they stand for. A model proves something
 * about itself; these tests say that each guard it has is one that the real functions have, and
 * that its one counterexample happens in the real dispatcher. They need no engine.
 */
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { type ActionContext, createGrantProtocol, keyIdFor } from "@comforge/core";
import { diffPolicy } from "@comforge/validation";
import { DIGEST, rig } from "../../packages/dispatch/test/harness.ts";

describe("policy-relaxation/v1", () => {
  const protocol = createGrantProtocol({
    grantScheme: "acme-grant/v1",
    repository: "acme/widgets",
    ticketPattern: /^ACME-\d+$/,
    branchForTicket: (t) => `agent/${t.toLowerCase()}`,
  });
  const keys = generateKeyPairSync("ed25519");
  const publicKeyPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
  const trusted = [{ keyId: keyIdFor(publicKeyPem), publicKeyPem, label: "test owner" }];
  const now = new Date("2026-12-28T12:00:00Z");
  const candidate = "c".repeat(40);
  const base = "b".repeat(40);

  const accepts = (over: { grant?: Record<string, unknown>; context?: Partial<ActionContext>; at?: Date } = {}): boolean => {
    const grant = {
      schema: "acme-grant/v1",
      grantId: randomUUID(),
      nonce: "0".repeat(32),
      repository: "acme/widgets",
      ticket: "ACME-1",
      issue: 7,
      specDigest: "d".repeat(64),
      mode: "validation",
      capabilities: ["accept-validation-changes"],
      base: { kind: "exact", sha: base },
      maxAttempts: 1,
      issuedAt: "2026-12-28T11:00:00Z",
      expiresAt: "2026-12-29T11:00:00Z",
      validation: { candidateSha: candidate },
      ...over.grant,
    };
    const signature = sign(null, protocol.signingBytes(grant as never), keys.privateKey);
    const envelope = { grant, keyId: trusted[0]?.keyId, signature: signature.toString("base64url") };
    try {
      protocol.authorizeAction(
        envelope,
        trusted,
        {
          action: "validate",
          ticket: "ACME-1",
          specification: { ticketId: "ACME-1", digest: "d".repeat(64), digestMatches: true },
          issue: 7,
          revoked: false,
          attemptsUsed: 0,
          baseSha: base,
          candidateSha: candidate,
          ...over.context,
        },
        over.at ?? now,
      );
      return true;
    } catch {
      return false;
    }
  };

  test("the grant's guards are the real ones: candidate, repository, base, expiry, revocation", () => {
    expect(accepts()).toBe(true);
    expect({
      candidate: accepts({ context: { candidateSha: "e".repeat(40) } }),
      repository: accepts({ grant: { repository: "acme/other" } }),
      base: accepts({ context: { baseSha: "e".repeat(40) } }),
      expiry: accepts({ at: new Date("2026-12-29T11:00:00Z") }),
      revocation: accepts({ context: { revoked: true } }),
    }).toEqual({ candidate: false, repository: false, base: false, expiry: false, revocation: false });
    // A grant for any base does not bind one: the model's `any base`.
    expect(accepts({ grant: { base: { kind: "origin-main" } }, context: { baseSha: "e".repeat(40) } })).toBe(true);
  });

  test("the classes are the real ones: unknown before all, both directions are mixed, dropped coverage is unknown", () => {
    const policy = (over: Record<string, unknown> = {}) =>
      JSON.stringify({
        schema: "comforge-architecture-policy/v1",
        analyzers: { typescript: { extensions: [".ts"] } },
        coverage: { require: ["typescript"] },
        domains: [
          { id: "a", root: "src/a", description: "A.", mayImport: ["c"] },
          { id: "b", root: "src/b", description: "B." },
          { id: "c", root: "src/c", description: "C." },
        ],
        rules: [{ id: "d", type: "domain-dependencies", severity: "error" }],
        ...over,
      });
    const domains = (mayImport: string[]) => [
      { id: "a", root: "src/a", description: "A.", mayImport },
      { id: "b", root: "src/b", description: "B." },
      { id: "c", root: "src/c", description: "C." },
    ];
    const cls = (over: Record<string, unknown>) => diffPolicy("architecture", "comforge.architecture.json", policy(), policy(over)).classification;
    expect({
      relaxes: cls({ domains: domains(["b", "c"]) }),
      tightens: cls({ domains: domains([]) }),
      both: cls({ domains: domains(["b"]) }),
      dropsCoverage: cls({ coverage: { require: [] } }),
      dropsCoverageAndTightens: cls({ coverage: { require: [] }, domains: domains([]) }),
    }).toEqual({
      relaxes: "relaxed",
      tightens: "tightened",
      both: "mixed",
      dropsCoverage: "unknown",
      dropsCoverageAndTightens: "unknown",
    });
  });
});

describe("dispatcher-completion/v1", () => {
  /**
   * The model's counterexample, step by step, in the real dispatcher. It pins a gap, not a wish: when
   * `recover` compares the job's checkout with its verified head, this test and the model change with it.
   */
  test("recover completes a job although its second attempt left work that nobody checked", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    const id = (await r.store.list())[0]?.operationId as string;
    const job = async () => (await r.store.get(id)) as NonNullable<Awaited<ReturnType<typeof r.store.get>>>;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);

    // The first attempt is verified and delivered, and the answer is lost.
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    const first = await job();
    expect(first.state).toBe("uncertain");
    expect(first.verifiedHead).toBe(first.head as string);
    const lifecycleSays = (stage: string) => {
      const record = r.world.initiatives.get(first.initiative as string);
      if (record) record.stage = stage;
    };

    // The lifecycle does not know of it yet; the owner confirms that it ended, and retries.
    lifecycleSays("verified");
    const held = await r.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
    expect(held.state).toBe("blocked");
    await r.dispatcher.retry(id, { execute: true });

    // The second agent commits; its lease expires before anything is checked.
    r.world.agent.beforeExit = async () => {
      r.clock.now += 100 * 60_000;
      await r.dispatcher.reconcile();
    };
    await r.dispatcher.runOnce({ execute: true });
    const second = await job();
    expect([second.state, second.reason, second.attempts.length]).toEqual(["uncertain", "lease-lost", 2]);

    // The first delivery is found, and the job is recovered.
    lifecycleSays("published");
    const done = await r.dispatcher.recover(id, { execute: true, terminate: false });
    expect(done.state).toBe("completed");
    const checkout = [...r.world.heads.values()][0]?.sha;
    expect(checkout).not.toBe((await job()).verifiedHead as string);
    // What was delivered had been verified, once: only the newer work goes unmentioned.
    expect(r.world.pushes).toBe(1);
  });
});
