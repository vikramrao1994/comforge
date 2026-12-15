// An independent consumer of @comforge/dispatch with no GitHub, no network, no agent and no
// credential: a synthetic repository behind fixture ports, a scripted agent process, and an owner
// key generated here. Every step asserts its result.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import {
  AgentRegistry,
  type Authorization,
  claudeCode,
  createDispatcher,
  createDispatchStore,
  type LifecyclePort,
  type ProcessPort,
  parseDispatchConfig,
  SCHEMAS,
  signingBytes,
  type TrackerPort,
} from "@comforge/dispatch";
import { createMemoryLedger } from "@comforge/ledger";

const root = mkdtempSync(path.join(tmpdir(), "acme-dispatch-"));
const DIGEST = "a".repeat(64);
const BEFORE = "1".repeat(40);
const AFTER = "2".repeat(40);

// The owner's signing key: its public half is what the repository's committed configuration trusts.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const ownerKey = { keyId: keyIdFor(publicKeyPem), publicKeyPem };

const tracker: TrackerPort = {
  identity: async () => ({ repository: "acme/widgets", repositoryId: 4242, defaultBranch: "main" }),
  discover: async () => [{ repositoryId: 4242, kind: "initial", issue: 12 }],
  specification: async (issue) => ({ issue, open: true, digestMatches: true, ticket: "ACME-101", digest: DIGEST, isPullRequest: false }),
  pullRequest: async () => {
    throw new Error("no pull requests here");
  },
  latestReview: async () => null,
  comments: async () => [],
  trustedKeys: async () => [ownerKey],
};

let head = BEFORE;
const checkout = path.join(root, "widgets-agents", "acme-101");
let stage = "started";
const lifecycle: LifecyclePort = {
  prepare: async () => {
    mkdirSync(checkout, { recursive: true });
    return { initiative: "ACME-101", checkout };
  },
  status: async () => ({ stage, checkout, pullRequest: stage === "published" ? 7 : null }),
  head: async () => ({ sha: head, clean: true }),
  verify: async () => ({ status: "PASS", commit: head }),
  deliver: async ({ execute }) => {
    if (!execute) return { delivery: "planned", pullRequest: null };
    stage = "published";
    return { delivery: "complete", pullRequest: 7 };
  },
};

// A scripted "agent": answers the version and sign-in checks, then commits and reports.
const processes: ProcessPort = {
  async run(spec) {
    const done = { code: 0, signal: null, timedOut: false, cancelled: false, spawnError: null, stderr: "", truncated: false, outputDigest: "" };
    if (spec.args[0] === "--version") return { ...done, stdout: "2.1.276 (Claude Code)" };
    if (spec.args[0] === "auth") return { ...done, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }) };
    await spec.onSpawn?.({ pid: 1, startToken: null });
    head = AFTER;
    const outcome = { schema: SCHEMAS.outcome, status: "completed", summary: "Added widgets.", title: "ACME-101: widgets", completion: { outcome: "completed" } };
    return { ...done, stdout: JSON.stringify({ structured_output: outcome }) };
  },
  alive: () => false,
  terminate: () => {},
};

// A client executable must exist on PATH outside the repository; here, a harmless stand-in.
const bin = path.join(root, "bin");
mkdirSync(bin);
writeFileSync(path.join(bin, "claude"), "#!/bin/sh\nexit 0\n");
chmodSync(path.join(bin, "claude"), 0o755);

const config = parseDispatchConfig({
  schema: SCHEMAS.config,
  enabled: true,
  sources: [{ kind: "github-poll", repositories: ["widgets"], bootstrap: "record" }],
  repositories: { widgets: { repository: "acme/widgets", repositoryId: 4242, checkout: path.join(root, "widgets") } },
});
const now = Date.parse("2026-12-15T10:00:00Z");
const store = createDispatchStore({ ledger: createMemoryLedger() as never, clock: () => now });
const dispatcher = createDispatcher({
  config,
  store,
  agents: new AgentRegistry([claudeCode]),
  repositories: () => ({ tracker, lifecycle }),
  processes,
  clock: () => now,
  env: { PATH: bin, HOME: root },
  scratchParent: root,
});

// 1. Discovery queues the specification; it waits for the owner.
const scan = await dispatcher.scan({ record: true });
assert.equal(scan.items[0]?.action, "queued");
const jobId = scan.items[0]?.jobId as string;
assert.equal((await dispatcher.inspect(jobId)).job.state, "awaiting_authorization");

// 2. Nothing runs without the owner's authorization.
assert.equal((await dispatcher.runOnce({ execute: true })).reason, "empty");

// 3. The owner signs an authorization for exactly this work.
const authorization: Authorization = {
  schema: SCHEMAS.authorization,
  authorizationId: randomUUID(),
  nonce: randomBytes(16).toString("hex"),
  repository: "acme/widgets",
  repositoryId: 4242,
  ticket: "ACME-101",
  issue: 12,
  specDigest: DIGEST,
  kind: "initial",
  agents: ["claude-code"],
  maxLaunches: 1,
  delivery: "draft",
  issuedAt: new Date(now).toISOString(),
  expiresAt: new Date(now + 3_600_000).toISOString(),
};
const envelope = {
  authorization,
  keyId: ownerKey.keyId,
  signature: sign(null, signingBytes(authorization), privateKey).toString("base64url"),
};
assert.equal((await dispatcher.authorize({ jobId, envelope })).state, "ready");

// 4. One run: prepared, launched, verified at the new head, delivered as a draft.
const run = await dispatcher.runOnce({ execute: true });
assert.equal(run.ran, true);
const { job } = await dispatcher.inspect(jobId);
assert.equal(job.state, "completed");
assert.equal(job.pullRequest, 7);
assert.equal(job.head, AFTER);

// 5. The event stream carries identifiers only.
const { events } = await dispatcher.events({});
assert.ok(events.every((e) => !JSON.stringify(e).includes(root)));
console.log(`dispatch consumer: ${job.state}, pull request #${job.pullRequest}, ${events.length} events`);
