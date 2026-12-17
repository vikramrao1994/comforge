import { describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import {
  type ArtifactRead,
  type AuthorizedInput,
  type Command,
  CommandSchema,
  commandSigningBytes,
  commandsInComment,
  controlComment,
  controlOperationOf,
  DispatchError,
  envelopesInComment,
  inputSetDigest,
  type JobRecord,
  jobIdFor,
  parseDispatchConfig,
  prepareAuthorization,
  resolveDispatchKeys,
  SCHEMAS,
  safeInputName,
  signThrough,
  stageInputs,
  validateEnvelope,
} from "../src/index.ts";
import {
  config,
  DIGEST,
  HEAD,
  newWorld,
  ownerKey,
  REPO,
  REPO_ID,
  rig,
  signedAuthorization,
  type World,
  withRevision,
} from "./harness.ts";

const T0 = Date.parse("2026-12-15T10:00:00Z");

const only = async (r: ReturnType<typeof rig>): Promise<JobRecord> => {
  const jobs = await r.store.list();
  expect(jobs.length).toBe(1);
  return jobs[0] as JobRecord;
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

/** A key the owner pinned in the local dispatch configuration (not in the repository). */
function pinnedKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

function pinnedConfig(
  keys: { keyId: string; publicKeyPem: string }[],
  over: { lifecycleKeys?: boolean; authorization?: Record<string, unknown> } = {},
) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        signers: { keys, ...(over.lifecycleKeys ? { lifecycleKeys: true } : {}) },
      },
    },
    authorization: { issueComments: true, commands: true, ...over.authorization },
  });
}

const grantComment = (envelope: unknown) =>
  `Approved.\n\n<!-- comforge-dispatch-authorization:v1 -->\n\`\`\`json\n${JSON.stringify(envelope)}\n\`\`\``;

function command(
  signer: { key: { keyId: string }; privateKey: import("node:crypto").KeyObject },
  over: Partial<Command> & Pick<Command, "action" | "jobId" | "authorizationId">,
  at = T0,
) {
  const c: Command = {
    schema: SCHEMAS.command,
    commandId: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    repository: REPO,
    repositoryId: REPO_ID,
    issuedAt: new Date(at).toISOString(),
    expiresAt: new Date(at + 3_600_000).toISOString(),
    ...over,
  };
  return {
    command: c,
    keyId: signer.key.keyId,
    signature: sign(null, commandSigningBytes(c), signer.privateKey).toString("base64url"),
  };
}

const post = (world: World, body: string) => {
  const list = world.comments.get(12) ?? [];
  list.push({ commentId: 1000 + list.length, body });
  world.comments.set(12, list);
};

// --- U3: dispatch trust roots separate from the lifecycle's ---------------------------------------

describe("dispatch trust roots", () => {
  test("an operator-mode repository (no lifecycle keys) accepts a grant signed by a key its owner pinned locally", async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    // Operator mode: the repository's committed configuration names no owner-grant key.
    expect(r.world.keys).toEqual([]);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const ok = await r.dispatcher.authorize({
      jobId: job.operationId,
      envelope: signedAuthorization(owner),
    });
    expect(ok.state).toBe("ready");
    // Pinned alone: the lifecycle's keys are never even read.
    expect(r.world.calls).not.toContain("trusted-keys");
  });

  test("without pinned keys, the owner-grant lifecycle keys are used exactly as before", async () => {
    const r = rig();
    const owner = ownerKey(r.world);
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const ok = await r.dispatcher.authorize({
      jobId: job.operationId,
      envelope: signedAuthorization(owner),
    });
    expect(ok.state).toBe("ready");
  });

  test("pinned keys never silently inherit lifecycle authority; lifecycleKeys opts in", async () => {
    const pinned = pinnedKey();
    const strict = rig({ config: pinnedConfig([pinned.key]) });
    const lifecycleOwner = ownerKey(strict.world);
    await strict.dispatcher.scan({ record: true });
    const job = await only(strict);
    const e = await refusal(
      strict.dispatcher.authorize({
        jobId: job.operationId,
        envelope: signedAuthorization(lifecycleOwner),
      }),
    );
    expect(e.detail.reason).toBe("authorization-mismatch");

    const both = rig({ config: pinnedConfig([pinned.key], { lifecycleKeys: true }) });
    const lifecycle2 = ownerKey(both.world);
    await both.dispatcher.scan({ record: true });
    const job2 = await only(both);
    const ok = await both.dispatcher.authorize({
      jobId: job2.operationId,
      envelope: signedAuthorization(lifecycle2),
    });
    expect(ok.state).toBe("ready");
  });

  test("no key at all, an ambiguous key id and a revoked key all fail closed", async () => {
    const none = rig();
    await none.dispatcher.scan({ record: true });
    const j = await only(none);
    const owner = pinnedKey();
    const e = await refusal(
      none.dispatcher.authorize({ jobId: j.operationId, envelope: signedAuthorization(owner) }),
    );
    expect(e.code).toBe("authorization-required");
    expect(e.detail.reason).toBe("no-trusted-key");

    // The same key id for two different keys: the resolver refuses every key.
    const other = pinnedKey();
    const r = resolveDispatchKeys({
      pinned: [owner.key],
      lifecycleKeys: true,
      lifecycle: [{ keyId: owner.key.keyId, publicKeyPem: other.key.publicKeyPem }],
      revokedKeys: [],
    });
    expect(r).toMatchObject({ keys: [], ambiguous: true, source: "none" });

    const revoked = rig({
      config: pinnedConfig([owner.key], { authorization: { revokedKeys: [owner.key.keyId] } }),
    });
    await revoked.dispatcher.scan({ record: true });
    const jr = await only(revoked);
    const e2 = await refusal(
      revoked.dispatcher.authorize({ jobId: jr.operationId, envelope: signedAuthorization(owner) }),
    );
    expect(e2.code).toBe("authorization-required");
  });

  test("a pinned key whose id does not match it, and commands without comment polling, are configuration errors", () => {
    const a = pinnedKey();
    const b = pinnedKey();
    expect(() =>
      pinnedConfig([{ keyId: a.key.keyId, publicKeyPem: b.key.publicKeyPem }]),
    ).toThrow();
    expect(() => pinnedConfig([a.key, a.key])).toThrow();
    expect(() => config({ authorization: { commands: true } })).toThrow();
  });

  test("an authorization naming another job id is refused", async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const e = await refusal(
      r.dispatcher.authorize({
        jobId: job.operationId,
        envelope: signedAuthorization(owner, { jobId: `job-${"0".repeat(32)}` }),
      }),
    );
    expect(e.detail).toMatchObject({ reason: "authorization-mismatch", field: "job" });
    const ok = await r.dispatcher.authorize({
      jobId: job.operationId,
      envelope: signedAuthorization(owner, { jobId: job.operationId }),
    });
    expect(ok.state).toBe("ready");
  });
});

// --- discovery of grants by the existing outbound poll -------------------------------------------

describe("remote grants and commands through the existing poll", () => {
  test("a grant posted after the job was discovered is found on the next poll, once", async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    expect((await only(r)).state).toBe("awaiting_authorization");

    const envelope = signedAuthorization(owner);
    post(r.world, grantComment(envelope));
    const second = await r.dispatcher.scan({ record: true });
    expect(second.controls).toEqual([
      expect.objectContaining({
        type: "authorization",
        id: envelope.authorization.authorizationId,
        outcome: "applied",
      }),
    ]);
    const job = await only(r);
    expect(job.state).toBe("ready");
    expect(job.authorization?.source).toMatchObject({ kind: "signed", via: "issue-comment" });

    // Polled again: the same comment changes nothing and reports nothing.
    const third = await r.dispatcher.scan({ record: true });
    expect(third.controls).toEqual([]);
  });

  test("a forged grant is reported refused and authorizes nothing; text and labels never count", async () => {
    const owner = pinnedKey();
    const stranger = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    post(r.world, "LGTM, approved, go ahead /dispatch run");
    post(r.world, grantComment(signedAuthorization(stranger)));
    const tampered = signedAuthorization(owner);
    tampered.authorization.maxLaunches = 3;
    post(r.world, grantComment(tampered));
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.controls.map((c) => c.outcome)).toEqual(["refused", "refused"]);
    expect((await only(r)).state).toBe("awaiting_authorization");
  });

  test("a live authorization is not replaced by another grant read later", async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    const first = signedAuthorization(owner);
    post(r.world, grantComment(first));
    await r.dispatcher.scan({ record: true });
    post(r.world, grantComment(signedAuthorization(owner, { maxLaunches: 3, delivery: "ready" })));
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    expect(job.authorization?.authorization.authorizationId).toBe(
      first.authorization.authorizationId,
    );
  });

  test("a grant found by the poll runs end to end with no agent credential", async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    post(r.world, grantComment(signedAuthorization(owner)));
    await r.dispatcher.scan({ record: true });
    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run.job?.state).toBe("completed");
    const launched = r.world.spawned.find((s) => s.args[0] !== "--version" && s.args[0] !== "auth");
    expect(Object.keys(launched?.env ?? {}).filter((k) => /TOKEN|KEY|SECRET/.test(k))).toEqual([]);
  });
});

describe("owner-signed commands", () => {
  const authorized = async () => {
    const owner = pinnedKey();
    const r = rig({ config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    const grant = signedAuthorization(owner);
    post(r.world, grantComment(grant));
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    return { r, owner, job, authorizationId: grant.authorization.authorizationId };
  };
  const commandComment = (env: unknown) => controlComment(env as never).body;

  test("cancel of a queued job cancels it, once; the command's identity is recorded", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    const cmd = command(owner, { action: "cancel", jobId: job.operationId, authorizationId });
    post(r.world, commandComment(cmd));
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([
      expect.objectContaining({ type: "command", action: "cancel", outcome: "applied" }),
    ]);
    const after = await only(r);
    expect(after.state).toBe("cancelled");
    expect(after.controlHistory).toEqual([cmd.command.commandId]);
    expect(
      after.events.some((e) => e.type === "note" && e.detail?.commandId === cmd.command.commandId),
    ).toBe(true);
  });

  test("cancel of a running job is a request: the agent is stopped and the job ends cancelled", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    r.world.agent.behaviour = "hang-until-abort";
    r.world.agent.beforeExit = async () => {
      post(
        r.world,
        commandComment(
          command(owner, { action: "cancel", jobId: job.operationId, authorizationId }),
        ),
      );
      // The dispatcher's own poll reads it while the agent runs.
      const scan = await r.dispatcher.scan({ record: true });
      expect(scan.controls[0]).toMatchObject({ action: "cancel", outcome: "requested" });
    };
    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run.job?.state).toBe("cancelled");
  });

  test("revoke withdraws the authorization: a ready job waits again and nothing is launched", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    post(
      r.world,
      commandComment(command(owner, { action: "revoke", jobId: job.operationId, authorizationId })),
    );
    await r.dispatcher.scan({ record: true });
    const after = await only(r);
    expect(after.state).toBe("awaiting_authorization");
    expect(after.reason).toBe("authorization-revoked");
    expect(after.revokedAuthorizations).toEqual([authorizationId]);
    const run = await r.dispatcher.runOnce({ execute: true });
    expect(run.ran).toBe(false);
    expect(r.world.launchedAgents).toEqual([]);
  });

  test("retry re-queues a failed job inside the launches it has left, never more", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    r.world.agent.script = ["exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    expect((await only(r)).state).toBe("failed");
    post(
      r.world,
      commandComment(command(owner, { action: "retry", jobId: job.operationId, authorizationId })),
    );
    const s1 = await r.dispatcher.scan({ record: true });
    expect(s1.controls[0]).toMatchObject({ action: "retry", outcome: "applied" });
    expect((await only(r)).state).toBe("ready");
    await r.dispatcher.runOnce({ execute: true });
    expect((await only(r)).state).toBe("failed");
    // The authorization covered two launches: a further signed retry is refused, not obeyed.
    post(
      r.world,
      commandComment(command(owner, { action: "retry", jobId: job.operationId, authorizationId })),
    );
    const s2 = await r.dispatcher.scan({ record: true });
    expect(s2.controls[0]).toMatchObject({
      action: "retry",
      outcome: "refused",
      reason: "authorization-exhausted",
    });
    expect((await only(r)).state).toBe("failed");
    expect(r.world.launchedAgents.length).toBe(2);
  });

  test("a forged, misbound, expired or unnamed command does nothing; an expired or unnamed retry is refused", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    const stranger = pinnedKey();
    const other = randomUUID();
    post(
      r.world,
      commandComment(
        command(stranger, { action: "cancel", jobId: job.operationId, authorizationId }),
      ),
    );
    post(
      r.world,
      commandComment(
        command(
          owner,
          { action: "retry", jobId: job.operationId, authorizationId },
          T0 - 2 * 3_600_000,
        ),
      ),
    );
    post(
      r.world,
      commandComment(
        command(owner, { action: "retry", jobId: job.operationId, authorizationId: other }),
      ),
    );
    post(
      r.world,
      commandComment(
        command(owner, {
          action: "cancel",
          jobId: job.operationId,
          authorizationId,
          repositoryId: 1,
        }),
      ),
    );
    // For another job entirely: not reported here.
    post(
      r.world,
      commandComment(
        command(owner, { action: "cancel", jobId: `job-${"f".repeat(32)}`, authorizationId }),
      ),
    );
    const scan = await r.dispatcher.scan({ record: true });
    // Cancels and revokes first (the forged one and the misbound one), then the retries.
    expect(scan.controls.map((c) => [c.outcome, c.reason])).toEqual([
      ["refused", "authorization-mismatch"],
      ["refused", "repository-mismatch"],
      ["refused", "authorization-expired"],
      ["refused", "authorization-mismatch"],
    ]);
    expect((await only(r)).state).toBe("ready");
  });

  test("a command is applied once across restarts: a new dispatcher on the same store ignores it", async () => {
    const { r, owner, job, authorizationId } = await authorized();
    r.world.agent.script = ["exit-1", "exit-1"];
    await r.dispatcher.runOnce({ execute: true });
    const cmd = command(owner, { action: "retry", jobId: job.operationId, authorizationId });
    post(r.world, commandComment(cmd));
    await r.dispatcher.scan({ record: true });
    await r.dispatcher.runOnce({ execute: true });
    expect((await only(r)).state).toBe("failed");
    // A restart: another dispatcher over the same ledger reads the same comment again.
    const again = rig({
      world: r.world,
      config: pinnedConfig([owner.key]),
      ledger: r.ledger,
      clock: r.clock,
    });
    const scan = await again.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([]);
    expect((await only(again)).state).toBe("failed");
  });

  test("commands are off unless configured", async () => {
    const owner = pinnedKey();
    const r = rig({
      config: pinnedConfig([owner.key], { authorization: { commands: false } }),
    });
    await r.dispatcher.scan({ record: true });
    const grant = signedAuthorization(owner);
    post(r.world, grantComment(grant));
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    post(
      r.world,
      commandComment(
        command(owner, {
          action: "cancel",
          jobId: job.operationId,
          authorizationId: grant.authorization.authorizationId,
        }),
      ),
    );
    const scan = await r.dispatcher.scan({ record: true });
    expect(scan.controls).toEqual([]);
    expect((await only(r)).state).toBe("ready");
  });
});

// --- U2: verified artifact handoff -----------------------------------------------------------------

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function artifact(
  id: string,
  filename: string,
  content: string | Uint8Array,
  over: Partial<AuthorizedInput> = {},
): { input: AuthorizedInput; read: ArtifactRead } {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const input: AuthorizedInput = {
    id,
    sha256: sha(bytes),
    bytes: bytes.byteLength,
    filename,
    purpose: "input",
    on: { kind: "issue", number: 12 },
    required: true,
    ...over,
  };
  return {
    input,
    read: {
      status: "ok",
      bytes,
      manifest: {
        id,
        filename,
        mime: "text/plain",
        bytes: bytes.byteLength,
        sha256: sha(bytes),
        purpose: input.purpose,
        repository: REPO,
        association: { kind: input.on.kind, number: input.on.number },
        expiresAt: null,
      },
    },
  };
}

const ID_A = `art_${"a".repeat(24)}`;
const ID_B = `art_${"b".repeat(24)}`;
// A PNG signature and a few bytes: an image, handed over byte-exact.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);

describe("verified artifact handoff", () => {
  const setup = (inputs: { input: AuthorizedInput; read: ArtifactRead | null }[], port = true) => {
    const owner = pinnedKey();
    const world = newWorld();
    world.gitDir = path.join(world.root, "gitdir");
    mkdirSync(world.gitDir, { recursive: true });
    world.artifacts = port ? new Map() : null;
    for (const i of inputs) if (i.read) world.artifacts?.set(i.input.id, i.read);
    const r = rig({ world, config: pinnedConfig([owner.key]) });
    const grant = signedAuthorization(owner, { inputs: inputs.map((i) => i.input) });
    return { r, owner, grant };
  };
  const authorizeAndRun = async (s: ReturnType<typeof setup>) => {
    await s.r.dispatcher.scan({ record: true });
    const job = await only(s.r);
    await s.r.dispatcher.authorize({ jobId: job.operationId, envelope: s.grant });
    return s.r.dispatcher.runOnce({ execute: true });
  };

  test("text and image inputs are verified, staged read-only for the attempt, named in the prompt and removed after", async () => {
    const text = artifact(ID_A, "brief.md", "# Brief\nMake the widget blue.\n");
    const image = artifact(ID_B, "mockup.png", PNG, { purpose: "reference" });
    const s = setup([text, image]);
    let seen: { files: string[]; manifest: Record<string, unknown>; modes: number[] } | null = null;
    s.r.world.agent.beforeExit = () => {
      const dir = path.join(s.r.world.gitDir as string, "comforge-dispatch", "inputs-a1");
      const files = readdirSync(dir).sort();
      seen = {
        files,
        manifest: JSON.parse(readFileSync(path.join(dir, "inputs.json"), "utf8")),
        modes: [dir, ...files.map((f) => path.join(dir, f))].map((p) => statSync(p).mode & 0o777),
      };
      expect(readFileSync(path.join(dir, `${ID_B}-mockup.png`))).toEqual(Buffer.from(PNG));
    };
    const run = await authorizeAndRun(s);
    expect(run.job?.state).toBe("completed");
    expect(seen).not.toBeNull();
    const got = seen as unknown as NonNullable<typeof seen>;
    expect(got.files).toEqual([`${ID_A}-brief.md`, `${ID_B}-mockup.png`, "inputs.json"]);
    expect(got.modes).toEqual([0o500, 0o400, 0o400, 0o400]);
    expect(got.manifest).toMatchObject({
      schema: "comforge-dispatch-inputs/v1",
      repository: REPO,
      issue: 12,
      authorizationId: s.grant.authorization.authorizationId,
      inputSetDigest: inputSetDigest([text.input, image.input]),
    });
    expect(s.r.world.prompts[0]).toContain("inputs-a1/inputs.json");
    expect(s.r.world.prompts[0]).toContain("untrusted");
    // Read by the supervisor, from this job's own issue only; gone once the attempt ended.
    expect(s.r.world.artifactReads).toEqual([`issue:12:${ID_A}`, `issue:12:${ID_B}`]);
    expect(
      existsSync(path.join(s.r.world.gitDir as string, "comforge-dispatch", "inputs-a1")),
    ).toBe(false);
    const job = await only(s.r);
    expect(job.inputs).toEqual({
      digest: inputSetDigest([text.input, image.input]),
      staged: 2,
      missing: 0,
    });
  });

  test("a missing required input blocks the job before a launch is spent", async () => {
    const text = artifact(ID_A, "brief.md", "brief");
    const s = setup([{ input: text.input, read: null }]);
    const run = await authorizeAndRun(s);
    expect(run.job?.state).toBe("blocked");
    const job = await only(s.r);
    expect(job.reason).toBe("input-missing");
    expect(job.attempts).toEqual([]);
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(s.r.world.launchedAgents).toEqual([]);
  });

  test("an optional input that is missing is reported, and the agent still runs", async () => {
    const text = artifact(ID_A, "brief.md", "brief");
    const extra = artifact(ID_B, "notes.txt", "notes", { required: false });
    const s = setup([text, { input: extra.input, read: { status: "revoked" } }]);
    const run = await authorizeAndRun(s);
    expect(run.job?.state).toBe("completed");
    expect((await only(s.r)).inputs).toMatchObject({ staged: 1, missing: 1 });
  });

  test("changed, revoked, untrusted, credential-bearing or unreadable inputs block with a typed reason", async () => {
    const cases: [ArtifactRead | "no-port", string][] = [
      [
        {
          ...artifact(ID_A, "brief.md", "brief").read,
          bytes: new TextEncoder().encode("brieF"),
        } as ArtifactRead,
        "input-changed",
      ],
      [{ status: "revoked" }, "input-revoked"],
      [{ status: "expired" }, "input-revoked"],
      [{ status: "untrusted" }, "input-changed"],
      [{ status: "integrity" }, "input-changed"],
      [{ status: "unavailable" }, "input-unavailable"],
      ["no-port", "input-unavailable"],
    ];
    for (const [read, reason] of cases) {
      const a = artifact(ID_A, "brief.md", "brief");
      const s = setup(
        [{ input: a.input, read: read === "no-port" ? null : read }],
        read !== "no-port",
      );
      const run = await authorizeAndRun(s);
      expect([run.job?.state, (await only(s.r)).reason]).toEqual(["blocked", reason]);
      expect(s.r.world.launchedAgents).toEqual([]);
    }
    const token = artifact(ID_A, "env.txt", `GH_TOKEN=ghp_${"x".repeat(36)}\n`);
    const s = setup([token]);
    await authorizeAndRun(s);
    expect((await only(s.r)).reasonDetail).toMatchObject({ problem: "credential" });
  });

  test("an input from another repository, or another thread, is refused", async () => {
    const a = artifact(ID_A, "brief.md", "brief");
    const elsewhere = {
      ...a.read,
      manifest: { ...(a.read as { manifest: object }).manifest, repository: "evil/widgets" },
    } as ArtifactRead;
    const s = setup([{ input: a.input, read: elsewhere }]);
    await authorizeAndRun(s);
    expect((await only(s.r)).reason).toBe("input-changed");

    // Authorized from another issue: refused when the grant is accepted.
    const other = artifact(ID_A, "brief.md", "brief", { on: { kind: "issue", number: 99 } });
    const s2 = setup([other]);
    await s2.r.dispatcher.scan({ record: true });
    const job = await only(s2.r);
    const e = await refusal(
      s2.r.dispatcher.authorize({ jobId: job.operationId, envelope: s2.grant }),
    );
    expect(e.detail).toMatchObject({
      reason: "authorization-mismatch",
      field: "input association",
    });
  });

  test("a revision may take inputs from its own pull request", async () => {
    const owner = pinnedKey();
    const world = newWorld();
    withRevision(world);
    world.gitDir = path.join(world.root, "gitdir");
    mkdirSync(world.gitDir, { recursive: true });
    const a = artifact(ID_A, "screenshot.png", PNG, { on: { kind: "pull-request", number: 30 } });
    world.artifacts = new Map([[ID_A, a.read]]);
    const r = rig({ world, config: pinnedConfig([owner.key]) });
    await r.dispatcher.scan({ record: true });
    const job = await only(r);
    const grant = signedAuthorization(owner, {
      kind: "revision",
      revision: { pullRequest: 30, reviewedHead: HEAD, reviewDigest: "c".repeat(64) },
      inputs: [a.input],
    });
    await r.dispatcher.authorize({ jobId: job.operationId, envelope: grant });
    await r.dispatcher.runOnce({ execute: true });
    expect(r.world.artifactReads).toEqual([`pull-request:30:${ID_A}`]);
  });

  test("unsafe names never reach an authorization", () => {
    for (const bad of [
      "../x",
      "a/b",
      ".env",
      "-rf",
      "x..y",
      "run.sh",
      "Setup.EXE",
      "open.command",
      "a b",
      "café.txt".normalize("NFD"),
      "dot.",
    ])
      expect([bad, safeInputName(bad)]).not.toEqual([bad, null]);
    expect(safeInputName("mockup-v2.png")).toBeNull();
    expect(() =>
      prepareAuthorization({
        ...signedAuthorization(pinnedKey()).authorization,
        inputs: [{ ...artifact(ID_A, "brief.md", "x").input, filename: "../../etc/passwd" }],
      }),
    ).toThrow();
  });

  test("staging never follows a link, clears stale attempts and is atomic", async () => {
    const root = newWorld().root;
    const a = artifact(ID_A, "brief.md", "brief");
    const candidate = {
      schema: SCHEMAS.candidate,
      kind: "initial" as const,
      repository: REPO,
      repositoryId: REPO_ID,
      ticket: "ACME-101",
      issue: 12,
      specDigest: DIGEST,
      baseBranch: "main",
    };
    const base = {
      label: "a2",
      jobId: jobIdFor(candidate),
      candidate,
      authorizationId: randomUUID(),
      inputs: [a.input],
      read: async () => a.read,
      now: new Date(T0).toISOString(),
    };
    // A link where the input directory should be: refused, nothing written through it.
    const target = path.join(root, "elsewhere");
    mkdirSync(target);
    const link = path.join(root, "link");
    symlinkSync(target, link);
    expect(await stageInputs({ ...base, parent: link })).toMatchObject({
      ok: false,
      reason: "input-unavailable",
    });
    expect(readdirSync(target)).toEqual([]);
    // A stale attempt's directory (and a half-staged one) are removed before staging.
    const parent = path.join(root, "dispatch");
    mkdirSync(path.join(parent, "inputs-a1"), { recursive: true });
    writeFileSync(path.join(parent, "inputs-a1", "old.txt"), "stale");
    mkdirSync(path.join(parent, ".staging-0123456789abcdef"));
    const ok = await stageInputs({ ...base, parent });
    expect(ok.ok).toBe(true);
    expect(readdirSync(parent)).toEqual(["inputs-a2"]);
    expect(lstatSync(path.join(parent, "inputs-a2")).isDirectory()).toBe(true);
  });
});

// --- the host contracts: prepare, sign through a port, serialize, validate -----------------------

describe("host contracts", () => {
  test("a host prepares, signs through its own port, serializes and validates without holding a key here", async () => {
    const owner = pinnedKey();
    const unsigned = signedAuthorization(owner).authorization;
    const prepared = prepareAuthorization(unsigned);
    expect(prepared.payloadDigest).toMatch(/^[0-9a-f]{64}$/);
    let signed = 0;
    const port = {
      keyId: owner.key.keyId,
      async sign(bytes: Uint8Array) {
        signed += 1;
        return sign(null, bytes, owner.privateKey);
      },
    };
    const envelope = await signThrough(prepared.authorization, port, owner.key.publicKeyPem);
    expect(signed).toBe(1);
    const { body, operationId } = controlComment(envelope);
    expect(controlOperationOf(body)).toBe(operationId);
    expect(body).not.toContain("sneaky -->");
    expect(envelopesInComment(body)).toEqual([JSON.parse(JSON.stringify(envelope))]);
    const v = validateEnvelope(envelopesInComment(body)[0], [owner.key], new Date(T0));
    expect(v).toMatchObject({ ok: true, type: "authorization", keyId: owner.key.keyId });
    expect(JSON.stringify(v)).not.toContain("PUBLIC KEY");
    // The same envelope is the same operation: a lost answer is found, not posted twice.
    expect(controlComment(envelope).operationId).toBe(operationId);
  });

  test("a signer holding another key, or returning a bad signature, is caught before publication", async () => {
    const owner = pinnedKey();
    const other = pinnedKey();
    const unsigned = signedAuthorization(owner).authorization;
    await expect(
      signThrough(
        unsigned,
        { keyId: owner.key.keyId, sign: async (b) => sign(null, b, other.privateKey) },
        owner.key.publicKeyPem,
      ),
    ).rejects.toThrow("does not verify");
    await expect(
      signThrough(
        unsigned,
        { keyId: other.key.keyId, sign: async (b) => sign(null, b, owner.privateKey) },
        owner.key.publicKeyPem,
      ),
    ).rejects.toThrow("key id");
  });

  test("commands round-trip through the comment transport and validate; their lifetime is at most a day", async () => {
    const owner = pinnedKey();
    const env = command(owner, {
      action: "revoke",
      jobId: `job-${"1".repeat(32)}`,
      authorizationId: randomUUID(),
    });
    const body = controlComment(env).body;
    expect(commandsInComment(body)).toEqual([env]);
    expect(validateEnvelope(env, [owner.key], new Date(T0))).toMatchObject({
      ok: true,
      type: "command",
    });
    expect(validateEnvelope(env, [], new Date(T0))).toMatchObject({
      ok: false,
      reason: "authorization-mismatch",
    });
    expect(
      CommandSchema.safeParse({
        ...env.command,
        expiresAt: new Date(T0 + 25 * 3_600_000).toISOString(),
      }).success,
    ).toBe(false);
  });

  test("an older-schema dispatcher's config still parses unchanged", () => {
    const c = parseDispatchConfig({ schema: SCHEMAS.config });
    expect(c.authorization).toMatchObject({
      commands: false,
      revokedKeys: [],
      issueComments: false,
    });
  });
});
