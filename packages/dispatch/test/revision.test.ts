import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { claudeCode, claudePolicyTools, codex, opencode } from "../src/agents/clients.ts";
import {
  type Command,
  type CommandAction,
  commandSigningBytes,
  controlComment,
  deliverWebhooks,
  fileWebhookState,
  type JobRecord,
  LIFECYCLE_EVENT_TYPE,
  LIFECYCLE_REFUSAL_EVENT_TYPE,
  lifecycleCloudEvent,
  lifecycleEventKey,
  lifecycleRefusalEvent,
  parseLifecycleRefusalEvent,
  refusalEventKey,
  SCHEMAS,
} from "../src/index.ts";
import {
  ANSWER_SCHEMA,
  answerComment,
  answerSigningBytes,
  sanitizeText,
} from "../src/intervention.ts";
import { effectivePolicy, policySummary } from "../src/policy.ts";
import { hookWords, runPreflight } from "../src/preflight.ts";
import {
  type Behaviour,
  config,
  DIGEST,
  fakeClaudeOnPath,
  REPO,
  REPO_ID,
  rig,
  signedAuthorization,
  type World,
} from "./harness.ts";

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

    // Kept apart from the bounded receipt log, so it cannot age out.
    expect(held.refusedGrants).toEqual([g2.authorization.authorizationId]);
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

// --- R1: repository-scoped agent policy ----------------------------------------------------------

const CHECK = ["sh check.sh"];

/** A rig whose repository carries `agentPolicy`, with a fake client bin on the agent's PATH. */
function policyRig(
  agentPolicy: Record<string, unknown> | undefined,
  over: { agents?: Record<string, unknown>; world?: World } = {},
) {
  const r0 = rig(over.world ? { world: over.world } : {});
  const r = rig({
    world: r0.world,
    config: config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          ...(agentPolicy ? { agentPolicy } : {}),
        },
      },
      ...(over.agents ? { agents: over.agents } : {}),
    }),
  });
  return r;
}

const checkoutOf = (r: ReturnType<typeof rig>) => path.join(r.world.root, "agents", "acme-101");
const launchArgs = (r: ReturnType<typeof rig>) =>
  r.world.spawned.find((s) => s.args[0] === "-p" || s.args[0] === "exec")?.args ?? [];
const toolsOf = (args: readonly string[]) => args.slice(args.indexOf("--allowedTools") + 1);

async function readyLocal(r: ReturnType<typeof rig>, maxLaunches = 1, hours?: number) {
  await r.dispatcher.scan({ record: true });
  const id = ((await r.store.list())[0] as JobRecord).operationId;
  const agents = r.world.agent;
  void agents;
  await r.dispatcher.authorize({
    jobId: id,
    expectDigest: DIGEST,
    maxLaunches,
    ...(hours ? { hours } : {}),
  });
  return id;
}

describe("R1: a repository's enforced agent policy is the whole policy", () => {
  test("enforced on Claude Code: only the policy's commands, strict MCP, project settings only", async () => {
    // The global client settings allow an unrestricted shell: an enforced policy never inherits it.
    const r = policyRig(
      { mode: "enforce", commands: CHECK },
      {
        agents: {
          default: "claude-code",
          allowed: ["claude-code"],
          clients: { "claude-code": { allowedTools: ["Read", "Bash(*)"] } },
        },
      },
    );
    await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const args = launchArgs(r);
    expect(args).toContain("--strict-mcp-config");
    expect(
      args.slice(args.indexOf("--setting-sources"), args.indexOf("--setting-sources") + 2),
    ).toEqual(["--setting-sources", "project"]);
    const tools = toolsOf(args);
    // Issue #181 (6): the command alone, or with arguments; never the legacy `:*` form.
    expect(tools).toContain("Bash(sh check.sh *)");
    expect(tools).not.toContain("Bash(*)");
    expect(tools.filter((t) => t.startsWith("Bash(") && !/^Bash\((git|comforge) /.test(t))).toEqual(
      ["Bash(sh check.sh)", "Bash(sh check.sh *)"],
    );
    // Exactly the policy's MCP servers: none.
    expect(JSON.parse(r.world.mcpConfigs?.[0] ?? "{}")).toEqual({ mcpServers: {} });
    const job = (await r.store.list())[0] as JobRecord;
    const attempt = job.events.find((e) => e.type === "attempt");
    expect(attempt?.detail).toMatchObject({ mode: "enforce", commands: 1, mcpServers: 0 });
  });

  test("inherit (absent) keeps the client's global settings exactly as before", async () => {
    const r = policyRig(undefined, {
      agents: {
        default: "claude-code",
        allowed: ["claude-code"],
        clients: { "claude-code": { allowedTools: ["Read", "Bash(bun test:*)"] } },
      },
    });
    await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const args = launchArgs(r);
    expect(args).not.toContain("--strict-mcp-config");
    expect(args).not.toContain("--setting-sources");
    expect(toolsOf(args)).toEqual(["Read", "Bash(bun test:*)"]);
  });

  test("two repositories' policies are disjoint: neither's commands reach the other", () => {
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/a",
          agentPolicy: { mode: "enforce", commands: ["sh check.sh"] },
        },
        gadgets: {
          repository: "acme/gadgets",
          repositoryId: 4343,
          checkout: "/nonexistent/b",
          agentPolicy: { mode: "enforce", commands: ["make test"] },
        },
      },
    });
    const a = claudePolicyTools(effectivePolicy(c, "widgets", claudeCode));
    const b = claudePolicyTools(effectivePolicy(c, "gadgets", claudeCode));
    expect(a).toContain("Bash(sh check.sh *)");
    expect(a).not.toContain("Bash(make test *)");
    expect(b).toContain("Bash(make test *)");
    expect(b).not.toContain("Bash(sh check.sh *)");
    expect(effectivePolicy(c, "widgets", claudeCode).digest).not.toBe(
      effectivePolicy(c, "gadgets", claudeCode).digest,
    );
  });

  test("a client that cannot enforce it is refused before a checkout, unless acknowledged", async () => {
    const agents = { default: "codex", allowed: ["codex"] };
    const r = policyRig({ mode: "enforce", commands: CHECK }, { agents });
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.state).toBe("blocked");
    expect(job.reason).toBe("policy-unenforceable");
    expect(job.reasonDetail).toMatchObject({
      check: "policy",
      capability: "commands",
      agent: "codex",
    });
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(r.world.calls.some((c) => c.startsWith("prepare:"))).toBe(false);
    expect(job.preflight?.last).toMatchObject({ check: "policy", retryable: true });

    const ok = policyRig(
      {
        mode: "enforce",
        commands: CHECK,
        unenforced: { codex: { commands: "acknowledged", mcp: "acknowledged" } },
      },
      { agents },
    );
    const okId = await readyLocal(ok);
    await ok.dispatcher.runOnce({ execute: true });
    expect((await ok.store.get(okId))?.authorization?.launchesUsed).toBe(1);
    const p = effectivePolicy(
      config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/x",
            agentPolicy: {
              mode: "enforce",
              unenforced: { codex: { commands: "acknowledged", mcp: "acknowledged" } },
            },
          },
        },
      }),
      "widgets",
      codex,
    );
    expect(p).toMatchObject({
      commands: { enforcement: "acknowledged-unenforced" },
      mcp: { enforcement: "acknowledged-unenforced", servers: [] },
      refusals: [],
    });
  });

  test("an unsupported adapter (no declared support) is refused for each part, never silently run", () => {
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: { mode: "enforce" },
        },
      },
    });
    const p = effectivePolicy(c, "widgets", opencode);
    expect(p.refusals.map((x) => x.capability).sort()).toEqual(["commands", "mcp"]);
  });

  test("issue #181 (6): a colon-named script is a policy command of its own, allowed exactly", () => {
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/a",
          agentPolicy: { mode: "enforce", commands: ["bun run test:affected"] },
        },
      },
    });
    const tools = claudePolicyTools(effectivePolicy(c, "widgets", claudeCode));
    expect(tools).toContain("Bash(bun run test:affected)");
    expect(tools).toContain("Bash(bun run test:affected *)");
    expect(tools.some((t) => t.endsWith(":*)") && t.includes("test"))).toBe(false);
  });

  test("issue #181 (10): benign env keys in the checkout's settings are not a widening", async () => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    const dir = path.join(checkoutOf(r), ".claude");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_MODEL: "sonnet", DISABLE_TELEMETRY: "1" } }),
    );
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).not.toBe("policy-widened");
    expect(job.authorization?.launchesUsed).toBe(1);
  });

  test("issue #181 (10): any other env key still widens, and is named", async () => {
    for (const env of [
      { ANTHROPIC_BASE_URL: "https://proxy.example" },
      { CLAUDE_CODE_SUBAGENT_MODEL: "sonnet", HTTPS_PROXY: "http://127.0.0.1:9" },
      { CLAUDE_CODE_SUBAGENT_MODEL: { nested: true } },
    ]) {
      const r = policyRig({ mode: "enforce", commands: CHECK });
      const dir = path.join(checkoutOf(r), ".claude");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ env }));
      const id = await readyLocal(r);
      await r.dispatcher.runOnce({ execute: true });
      const job = (await r.store.get(id)) as JobRecord;
      expect(job.reason).toBe("policy-widened");
      expect(job.reasonDetail).toMatchObject({ check: "client-settings", otherKeys: 1 });
      expect(String(job.reasonDetail?.envKeys)).not.toContain("DISABLE_TELEMETRY");
      expect(job.authorization?.launchesUsed).toBe(0);
    }
  });

  test("the checkout's own settings cannot widen an enforced policy", async () => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    const dir = path.join(checkoutOf(r), ".claude");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({ permissions: { allow: ["Bash(curl:*)"] } }),
    );
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("policy-widened");
    expect(job.reasonDetail).toMatchObject({ check: "client-settings", allowRules: 1 });
    expect(job.authorization?.launchesUsed).toBe(0);
  });

  test("an MCP server is given exactly as declared, with {checkout} filled in", async () => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    const server = path.join(r.world.root, "tools", "knowledge-mcp");
    mkdirSync(path.dirname(server), { recursive: true });
    writeFileSync(server, "#!/bin/sh\nexit 0\n");
    chmodSync(server, 0o755);
    const r2 = policyRig(
      {
        mode: "enforce",
        commands: CHECK,
        mcp: {
          knowledge: {
            command: server,
            args: ["--profile", "read-only", "--repository", "{checkout}"],
            tools: ["comforge_knowledge_search"],
            readOnly: true,
            mode: "declared",
          },
        },
      },
      { world: r.world },
    );
    await readyLocal(r2);
    await r2.dispatcher.runOnce({ execute: true });
    expect(JSON.parse(r2.world.mcpConfigs?.at(-1) ?? "{}")).toEqual({
      mcpServers: {
        knowledge: {
          type: "stdio",
          command: server,
          args: ["--profile", "read-only", "--repository", checkoutOf(r2)],
          env: {},
        },
      },
    });
    expect(toolsOf(launchArgs(r2))).toContain("mcp__knowledge__comforge_knowledge_search");
  });

  test("revision 2, R8: a proxied server starts behind the dispatcher's proxy with its allowlist and pins", async () => {
    const pin = "a".repeat(64);
    const r = policyRig({
      mode: "enforce",
      commands: CHECK,
      mcp: {
        knowledge: {
          command: "/bin/cat",
          args: ["--repository", "{checkout}"],
          tools: ["search", "get"],
          pins: { search: pin },
          readOnly: true,
        },
      },
    });
    await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const cfgJson = JSON.parse(r.world.mcpConfigs?.at(-1) ?? "{}");
    const k = cfgJson.mcpServers.knowledge;
    expect(k.command).toBe(process.execPath);
    expect(k.args[0]).toMatch(/mcpProxyBin\.(ts|js)$/);
    // Issue #206 R5: the client gets a relay to the attempt's broker, which starts the server
    // with its allowlist and pins (test/mcpBroker.test.ts): the client's config names neither
    // the server's command nor its arguments, tools or pins, and holds only the relay's token.
    expect(k.args.slice(1)).toEqual([
      "--broker",
      expect.stringMatching(/mcp\.sock$/),
      "--server",
      "knowledge",
    ]);
    expect(Object.keys(k.env)).toEqual(["COMFORGE_MCP_BROKER_TOKEN"]);
    expect(JSON.stringify(k)).not.toContain("/bin/cat");
    expect(JSON.stringify(k)).not.toContain(pin);
    // A proxied server without a tool list is refused by the schema; declared is shown as such.
    expect(() =>
      config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/x",
            agentPolicy: { mode: "enforce", mcp: { k: { command: "/bin/cat", readOnly: true } } },
          },
        },
      }),
    ).toThrow();
    const declared = effectivePolicy(
      config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/x",
            agentPolicy: {
              mode: "enforce",
              mcp: { k: { command: "/bin/cat", readOnly: true, mode: "declared" } },
            },
          },
        },
      }),
      "widgets",
      claudeCode,
    );
    expect(policySummary(declared).mcpDeclared).toBe(1);
  });

  test("a policy that is not read-only, or names a secret variable, is refused by the schema", () => {
    const bad = (agentPolicy: unknown) => () =>
      config({
        repositories: {
          widgets: { repository: REPO, repositoryId: REPO_ID, checkout: "/x", agentPolicy },
        },
      });
    expect(bad({ mcp: { w: { command: "/bin/x", readOnly: false } } })).toThrow();
    expect(bad({ env: ["GH_TOKEN"] })).toThrow();
    expect(bad({ commands: ["bun test; curl x"] })).toThrow();
    expect(bad({ commands: ["$(curl x)"] })).toThrow();
  });
});

// --- R2: one preflight on the launch path, and launch accounting ---------------------------------

describe("R2: the launch preflight runs in the launch's context and spends nothing", () => {
  test("a project hook whose program is not on the agent's PATH blocks before a launch; fixed, the same grant runs", async () => {
    const r = policyRig(undefined);
    const dir = path.join(checkoutOf(r), ".claude");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            { matcher: "*", hooks: [{ type: "command", command: "comforge-e2e-hook pre" }] },
          ],
        },
      }),
    );
    const id = await readyLocal(r, 1);
    await r.dispatcher.runOnce({ execute: true });
    const blocked = (await r.store.get(id)) as JobRecord;
    expect(blocked.reason).toBe("preflight-failed");
    expect(blocked.reasonDetail).toMatchObject({
      check: "hook-commands",
      hook: "PreToolUse",
      program: "comforge-e2e-hook",
      retryable: true,
    });
    expect(blocked.authorization?.launchesUsed).toBe(0);
    expect(blocked.attempts).toHaveLength(0);
    expect(blocked.preflight?.failures).toBe(1);
    // The operator puts the program on the agent's PATH (the client's own directory) and retries.
    const program = path.join(fakeClaudeOnPath(r.world), "comforge-e2e-hook");
    writeFileSync(program, "#!/bin/sh\nexit 0\n");
    chmodSync(program, 0o755);
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const ran = (await r.store.get(id)) as JobRecord;
    expect(ran.authorization?.launchesUsed).toBe(1);
    expect(ran.authorizationHistory).toHaveLength(1);
    expect(ran.state).toBe("completed");
  });

  test("a validation command the enforced policy denies blocks before a launch", async () => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    r.world.validation = [{ name: "test", run: ["sh", "-c", "true"] }];
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("preflight-failed");
    expect(job.reasonDetail).toMatchObject({
      check: "validation-commands",
      command: "test",
      problem: "denied-by-policy",
    });
    expect(job.authorization?.launchesUsed).toBe(0);
  });

  test("a missing declared program and a missing MCP server are named before a launch", async () => {
    const missingTool = policyRig({ requires: ["comforge-e2e-missing-tool"] });
    const a = await readyLocal(missingTool);
    await missingTool.dispatcher.runOnce({ execute: true });
    expect((await missingTool.store.get(a))?.reasonDetail).toMatchObject({
      check: "required-programs",
      missing: "comforge-e2e-missing-tool",
    });
    const missingMcp = policyRig({
      mode: "enforce",
      commands: CHECK,
      mcp: {
        knowledge: {
          command: "/nonexistent/knowledge-mcp",
          tools: ["search"],
          readOnly: true,
          mode: "declared",
        },
      },
    });
    const b = await readyLocal(missingMcp);
    await missingMcp.dispatcher.runOnce({ execute: true });
    const job = (await missingMcp.store.get(b)) as JobRecord;
    expect(job.reasonDetail).toMatchObject({
      check: "mcp-servers",
      server: "knowledge",
      problem: "unavailable",
    });
    expect(job.authorization?.launchesUsed).toBe(0);
  });

  test("a failed spawn spends no launch and is no attempt; the next launch runs under the same grant", async () => {
    const r = policyRig(undefined);
    r.world.agent.script = ["spawn-error", "commit"];
    const id = await readyLocal(r, 1);
    await r.dispatcher.runOnce({ execute: true });
    const failed = (await r.store.get(id)) as JobRecord;
    expect(failed.reason).toBe("agent-unavailable");
    expect(failed.authorization?.launchesUsed).toBe(0);
    expect(failed.attempts.map((x) => x.started)).toEqual([false]);
    const exit = failed.events.filter((e) => e.type === "attempt").at(-1);
    expect(exit?.detail?.started).toBe(false);
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const ran = (await r.store.get(id)) as JobRecord;
    expect(ran.state).toBe("completed");
    expect(ran.authorization?.launchesUsed).toBe(1);
    expect(ran.attempts.map((x) => x.started ?? true)).toEqual([false, true]);
    // Attempt ids stay unique: the next launch is a2, never a reused a1.
    expect(
      new Set(ran.events.filter((e) => e.type === "attempt").map((e) => e.attemptId)).size,
    ).toBe(2);
  });
});

describe("R2 review of the tests: limits count launches; an enforced policy sets the agent's PATH", () => {
  test("failed spawns do not use up limits.maxAttempts", async () => {
    const r0 = rig();
    const r = rig({
      world: r0.world,
      config: config({ limits: { maxAttempts: 2 } }),
    });
    r.world.agent.script = ["spawn-error", "spawn-error", "commit"];
    const id = await readyLocal(r, 1);
    for (let i = 0; i < 2; i++) {
      await r.dispatcher.runOnce({ execute: true });
      expect((await r.store.get(id))?.reason).toBe("agent-unavailable");
      await r.dispatcher.retry(id, { execute: true });
    }
    await r.dispatcher.runOnce({ execute: true });
    const ran = (await r.store.get(id)) as JobRecord;
    expect(ran.state).toBe("completed");
    expect(ran.attempts).toHaveLength(3);
    expect(ran.authorization?.launchesUsed).toBe(1);
  });

  test("enforced: the agent's PATH is the policy's, never the client's global directories", async () => {
    const r = policyRig(
      { mode: "enforce", commands: CHECK, path: ["/opt/policy-bin"] },
      {
        agents: {
          default: "claude-code",
          allowed: ["claude-code"],
          clients: { "claude-code": { path: ["/opt/client-bin"] } },
        },
      },
    );
    await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const spec = r.world.spawned.find((s) => s.args[0] === "-p");
    const dirs = (spec?.env.PATH ?? "").split(":");
    expect(dirs).toContain("/opt/policy-bin");
    expect(dirs).not.toContain("/opt/client-bin");
  });
});

describe("R2: the preflight checks, one by one", () => {
  const base = (over: Partial<Parameters<typeof runPreflight>[0]> = {}) => {
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: { mode: "enforce", commands: ["sh check.sh"] },
        },
      },
    });
    const checkout = mkdtempSync(path.join(tmpdir(), "comforge-preflight-"));
    writeFileSync(path.join(checkout, "check.sh"), "exit 0\n");
    return {
      checkout,
      policy: effectivePolicy(c, "widgets", claudeCode),
      agentPath: "/usr/bin:/bin",
      projectHooks: true,
      validation: [{ name: "check", run: ["sh", "check.sh"] }],
      envFiles: [],
      forbiddenRoots: [checkout],
      ...over,
    };
  };
  const failures = (f: ReturnType<typeof runPreflight>) =>
    f.filter((x) => !x.ok).map((x) => [x.check, x.reason, x.detail.problem ?? null]);

  test("everything in order: no failure", () => {
    expect(failures(runPreflight(base()))).toEqual([]);
  });
  test("issue #206 R1: a program a check declares, absent from the agent's PATH, refuses the launch", () => {
    const needs = (programs: string[]) =>
      base({ validation: [{ name: "check", run: ["sh", "check.sh"], requires: { programs } }] });
    expect(failures(runPreflight(needs(["cargo-not-installed-anywhere"])))).toEqual([
      ["validation-commands", "preflight-failed", "required-program-unavailable"],
    ]);
    expect(failures(runPreflight(needs(["sh"])))).toEqual([]);
  });
  test("a provisioned .env fails; a committed one passes; unknown fails closed", () => {
    expect(failures(runPreflight(base({ envFiles: [".env"], tracked: () => new Set() })))).toEqual([
      ["env-files", "checkout-unsafe", "env-file"],
    ]);
    expect(
      failures(runPreflight(base({ envFiles: [".env"], tracked: () => new Set([".env"]) }))),
    ).toEqual([]);
    expect(failures(runPreflight(base({ envFiles: [".env"], tracked: () => null })))).toEqual([
      ["env-files", "checkout-unsafe", "env-file-unverifiable"],
    ]);
  });
  test("a validation script the checkout does not hold, and a program not on PATH", () => {
    expect(
      failures(runPreflight(base({ validation: [{ name: "check", run: ["sh", "gone.sh"] }] }))),
    ).toEqual([["validation-commands", "preflight-failed", "script-missing"]]);
    expect(
      failures(
        runPreflight(base({ validation: [{ name: "t", run: ["comforge-e2e-absent", "x"] }] })),
      ),
    ).toEqual([["validation-commands", "preflight-failed", "program-unavailable"]]);
  });
  test("hook commands: the project directory variable and assignments are understood", () => {
    const b = base();
    expect(hookWords('"$CLAUDE_PROJECT_DIR"/tooling/hook.sh pre', b.checkout)).toEqual([
      `${b.checkout}/tooling/hook.sh`,
      "pre",
    ]);
    expect(hookWords("FOO=1 bun run hook", b.checkout)).toEqual(["bun", "run", "hook"]);
    expect(hookWords("$(curl x)", b.checkout)).toBeNull();
  });
  test("an allowed command whose program is missing is named", () => {
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: { mode: "enforce", commands: ["comforge-e2e-absent run"] },
        },
      },
    });
    expect(
      failures(
        runPreflight(base({ policy: effectivePolicy(c, "widgets", claudeCode), validation: null })),
      ),
    ).toEqual([["policy-commands", "preflight-failed", null]]);
  });
});

// --- R4: an observed merge is in the lifecycle's own record whatever the cleanup mode ----------

describe("R4: the merge is recorded as observed in every cleanup mode, and nothing else is run", () => {
  async function delivered(mode: "manual" | "plan" | "execute") {
    const r0 = rig();
    r0.world.cleanup = {
      steps: ["remove-checkout", "delete-local-branch", "mark-cleaned"],
      results: [],
      calls: [],
    };
    const r = rig({
      world: r0.world,
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            cleanup: { mode },
          },
        },
      }),
    });
    const id = await readyLocal(r, 1);
    await r.dispatcher.runOnce({ execute: true });
    const done = (await r.store.get(id)) as JobRecord;
    r.world.prs.set(77, {
      open: false,
      merged: true,
      headSha: done.verifiedHead ?? done.head ?? "",
      baseBranch: "main",
      sameRepository: true,
      initiative: { ticket: "ACME-101", issue: 12, digest: DIGEST },
    });
    return { r, id };
  }

  test("manual: observed and recorded in the lifecycle; no cleanup plan or run", async () => {
    const { r, id } = await delivered("manual");
    await r.dispatcher.reconcile();
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.cleanup).toMatchObject({
      state: "awaiting-authorization",
      reason: "cleanup-manual",
      lifecycleObserved: true,
    });
    expect(r.world.cleanup?.calls).toEqual([]);
    expect(r.world.cleanup?.observeCalls).toEqual(["ACME-101#77"]);
    expect(r.world.cleanup?.observed).toEqual(["ACME-101#77"]);
    const note = job.events
      .filter((e) => e.type === "note" && e.detail?.cleanup !== undefined)
      .at(-1);
    expect(note?.detail).toMatchObject({
      cleanup: "awaiting-authorization",
      lifecycleObserved: true,
    });
  });

  test("plan: observed once, the plan recorded, nothing executed", async () => {
    const { r, id } = await delivered("plan");
    await r.dispatcher.reconcile();
    r.clock.now += 10 * 60_000;
    await r.dispatcher.reconcile();
    expect((await r.store.get(id))?.cleanup).toMatchObject({
      state: "eligible",
      lifecycleObserved: true,
    });
    expect(r.world.cleanup?.observeCalls).toHaveLength(1);
    expect(r.world.cleanup?.calls.some((c) => c.startsWith("execute:"))).toBe(false);
  });

  test("a refused observation is asked again on a later recheck, never marked observed", async () => {
    const { r, id } = await delivered("manual");
    if (r.world.cleanup) r.world.cleanup.refuseObserve = 1;
    await r.dispatcher.reconcile();
    expect((await r.store.get(id))?.cleanup?.lifecycleObserved).toBe(false);
    r.clock.now += 10 * 60_000;
    await r.dispatcher.reconcile();
    expect((await r.store.get(id))?.cleanup?.lifecycleObserved).toBe(true);
    expect(r.world.cleanup?.observed).toEqual(["ACME-101#77"]);
  });
});

// --- R5: status that says what is needed, what happened, and which channel is healthy ----------

describe("R5: actionable status, bounded activity, separate health", () => {
  test("the poll's health is its own: a failed poll shows even when the heartbeat is fresh", async () => {
    const r = rig();
    await r.dispatcher.scan({ record: true });
    expect((await r.dispatcher.status()).polls.widgets).toMatchObject({
      failures: 0,
      lastErrorAt: null,
    });
    const ok = (await r.dispatcher.status()).polls.widgets?.lastOkAt;
    expect(ok).toBeTruthy();
    const down = Promise.reject(new Error("network down"));
    down.catch(() => {});
    r.world.discoverGate = down;
    r.clock.now += 60_000;
    await r.dispatcher.scan({ record: true });
    expect((await r.dispatcher.status()).polls.widgets).toMatchObject({
      failures: 1,
      lastOkAt: ok,
      lastErrorAt: new Date(r.clock.now).toISOString(),
    });
  });

  test("review: a poll that could not read grants (no trusted key) is not healthy", async () => {
    const r = rig({ config: config({ authorization: { issueComments: true } }) });
    await r.dispatcher.scan({ record: true });
    await r.dispatcher.scan({ record: true });
    expect((await r.dispatcher.status()).polls.widgets?.failures).toBeGreaterThan(0);
  });

  test("each job says what is needed next, with the preflight's remediation", async () => {
    const r = policyRig({ requires: ["comforge-e2e-missing-tool"] });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    const before = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(before?.nextAction).toEqual({ code: "authorize", detail: null });
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    const blocked = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(blocked?.nextAction?.code).toBe("fix-then-retry");
    expect(blocked?.nextAction?.detail).toContain("comforge-e2e-missing-tool");
    expect(blocked?.preflight).toMatchObject({ check: "required-programs", retryable: true });
    expect(blocked?.launches).toMatchObject({ used: 0, started: 0, remaining: 1 });
  });

  test("launches started and attempts are told apart; activity carries no agent output", async () => {
    const r = policyRig(undefined);
    r.world.agent.script = ["spawn-error", "commit"];
    const id = await readyLocal(r, 1);
    await r.dispatcher.runOnce({ execute: true });
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const s = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(s?.attempts).toBe(2);
    expect(s?.launches).toMatchObject({ used: 1, started: 1 });
    expect(s?.activity.last).toMatchObject({ type: expect.any(String), at: expect.any(String) });
    expect(s?.activity.running).toBeNull();
    const job = (await r.store.get(id)) as JobRecord;
    const tail = job.attempts.find((a) => a.outputTail)?.outputTail;
    expect(tail).toBeTruthy();
    expect(JSON.stringify(await r.dispatcher.status())).not.toContain(tail as string);
  });
});

// --- R3: intervention as a checkpoint and an answer ---------------------------------------------

describe("R3: an agent's request is kept, answered by its owner, and continued only within the grant", () => {
  const ask = async (
    script: Behaviour[],
    launches = 2,
    over: { config?: ReturnType<typeof config>; owner?: Signer; hours?: number } = {},
  ) => {
    const r0 = rig();
    r0.world.agent.script = script;
    // The checkout's Git directory: where the dispatcher hands an agent its input files.
    r0.world.gitDir = mkdtempSync(path.join(tmpdir(), "comforge-gitdir-"));
    const r = rig({ world: r0.world, ...(over.config ? { config: over.config } : {}) });
    const id = await readyLocal(r, launches, over.hours);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    return { r, id, job, requestId: job.intervention?.requestId as string };
  };
  const reasonOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (error) {
      return (error as { detail?: { reason?: string } }).detail?.reason ?? String(error);
    }
    return "no refusal";
  };

  test("a question becomes a durable pending request; its text is sanitized; the journal carries ids only", async () => {
    const { r, id, job, requestId } = await ask(["ask"]);
    expect([job.state, job.reason]).toEqual(["blocked", "awaiting-answer"]);
    expect(requestId).toMatch(/^req-[0-9a-f]{32}$/);
    expect(job.intervention).toMatchObject({
      kind: "question",
      state: "pending",
      options: ["red", "blue"],
      attempt: 1,
      specDigest: DIGEST,
    });
    expect(job.intervention?.text).not.toContain("\u0007");
    expect(job.intervention?.text).not.toContain("ghp_");
    expect(JSON.stringify(job.events)).not.toContain("colour");
    expect(job.events.some((e) => e.detail?.intervention === requestId)).toBe(true);
    const s = (await r.dispatcher.status()).jobs.find((j) => j.jobId === id);
    expect(s?.nextAction).toEqual({ code: "answer", detail: requestId });
    expect(s?.intervention).toMatchObject({
      requestId,
      kind: "question",
      state: "pending",
      untrusted: true,
    });
    // Durable: a new dispatcher over the same ledger sees it.
    const again = rig({ world: r.world, ledger: r.ledger, clock: r.clock });
    expect((await again.store.get(id))?.intervention?.state).toBe("pending");
  });

  test("a local answer continues under the same grant; the next launch reads it as data, once", async () => {
    const { r, id, requestId } = await ask(["ask", "commit"], 2);
    const a = await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    expect(a).toMatchObject({ jobId: id, requestId, outcome: "continued", executed: true });
    expect((await r.store.get(id))?.state).toBe("ready");
    await r.dispatcher.runOnce({ execute: true });
    const done = (await r.store.get(id)) as JobRecord;
    expect(done.state).toBe("completed");
    expect(done.authorization?.launchesUsed).toBe(2);
    expect(done.authorizationHistory).toHaveLength(1);
    expect(done.intervention?.answer).toMatchObject({
      text: "blue",
      consumedBy: 2,
      by: { source: "local" },
    });
    const prompt = r.world.prompts.at(-1) ?? "";
    expect(prompt).toContain("answer.json");
    expect(prompt).toContain("grants no permission");
    // Only a digest of the answer in the journal.
    expect(JSON.stringify(done.events)).not.toContain('"blue"');
  });

  test("refused: an unknown request, a second answer, an expired request, a cancelled job", async () => {
    const one = await ask(["ask", "commit"]);
    expect(
      await reasonOf(
        one.r.dispatcher.answer({
          jobId: one.id,
          requestId: `req-${"0".repeat(32)}`,
          text: "x",
          execute: true,
        }),
      ),
    ).toBe("answer-unknown-request");
    await one.r.dispatcher.answer({
      jobId: one.id,
      requestId: one.requestId,
      text: "blue",
      execute: true,
    });
    expect(
      await reasonOf(
        one.r.dispatcher.answer({
          jobId: one.id,
          requestId: one.requestId,
          text: "red",
          execute: true,
        }),
      ),
    ).toBe("answer-replayed");
    const two = await ask(["ask"]);
    two.r.clock.now += 73 * 3_600_000;
    expect(
      await reasonOf(
        two.r.dispatcher.answer({
          jobId: two.id,
          requestId: two.requestId,
          text: "blue",
          execute: true,
        }),
      ),
    ).toBe("answer-expired");
    expect((await two.r.store.get(two.id))?.intervention?.state).toBe("expired");
    const three = await ask(["ask"]);
    await three.r.dispatcher.cancel(three.id);
    expect(
      await reasonOf(
        three.r.dispatcher.answer({
          jobId: three.id,
          requestId: three.requestId,
          text: "blue",
          execute: true,
        }),
      ),
    ).toBe("answer-cancelled");
  });

  test("no launch left: the answer is recorded and nothing launches; the next step is a new authorization", async () => {
    const { r, id, requestId } = await ask(["ask", "commit"], 1);
    const a = await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    expect(a.outcome).toBe("recorded");
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason, job.intervention?.state]).toEqual([
      "blocked",
      "authorization-exhausted",
      "answered",
    ]);
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(id))?.authorization?.launchesUsed).toBe(1);
    expect((await r.dispatcher.status()).jobs.find((j) => j.jobId === id)?.nextAction?.code).toBe(
      "authorize-again",
    );
  });

  test("a permission request is answered with words: the next launch runs under exactly the same tools", async () => {
    const { r, id, requestId, job } = await ask(["ask-permission", "commit"]);
    expect(job.intervention).toMatchObject({
      kind: "permission",
      capability: "Bash(sh release.sh:*)",
    });
    const first = r.world.spawned.filter((s) => s.args[0] === "-p")[0]?.args ?? [];
    await r.dispatcher.answer({ jobId: id, requestId, text: "approved", execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const second = r.world.spawned.filter((s) => s.args[0] === "-p")[1]?.args ?? [];
    expect(toolsOf(second)).toEqual(toolsOf(first));
    expect(toolsOf(second)).not.toContain("Bash(sh release.sh:*)");
  });

  test("local answers follow the local authorization policy; the plan changes nothing", async () => {
    const { r, id, requestId } = await ask(["ask"]);
    const plan = await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: false });
    expect(plan.executed).toBe(false);
    expect((await r.store.get(id))?.intervention?.state).toBe("pending");
    const off = rig({
      world: r.world,
      ledger: r.ledger,
      clock: r.clock,
      config: config({ authorization: { local: false } }),
    });
    expect(
      await reasonOf(off.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true })),
    ).toBe("answer-local-disabled");
  });

  test("signed answers from the issue thread: bound to job, request and head; a stranger's is refused", async () => {
    const owner = signer();
    const stranger = signer();
    const { r, id, requestId, job } = await ask(["ask", "commit"], 2, { config: cfg(owner) });
    const head = job.intervention?.head as string;
    const signed = (by: Signer, over: Record<string, unknown> = {}) => {
      const answer = {
        schema: ANSWER_SCHEMA,
        answerId: randomUUID(),
        nonce: randomBytes(16).toString("hex"),
        repository: REPO,
        repositoryId: REPO_ID,
        jobId: id,
        issue: 12,
        specDigest: DIGEST,
        requestId,
        head,
        text: "blue",
        issuedAt: new Date(r.clock.now).toISOString(),
        expiresAt: new Date(r.clock.now + 3_600_000).toISOString(),
        ...over,
      };
      return {
        answer,
        keyId: by.key.keyId,
        signature: sign(null, answerSigningBytes(answer as never), by.privateKey).toString(
          "base64url",
        ),
      };
    };
    post(r.world, 12, answerComment(signed(stranger) as never).body);
    post(r.world, 12, answerComment(signed(owner, { head: "f".repeat(40) }) as never).body);
    const refused = await r.dispatcher.scan({ record: true });
    expect(
      refused.controls
        .filter((c) => c.type === "answer")
        .map((c) => c.reason)
        .sort(),
    ).toEqual(["answer-mismatch", "answer-untrusted"]);
    expect((await r.store.get(id))?.intervention?.state).toBe("pending");
    post(r.world, 12, answerComment(signed(owner) as never).body);
    const applied = await r.dispatcher.scan({ record: true });
    expect(
      applied.controls.filter((c) => c.type === "answer" && c.outcome === "applied"),
    ).toHaveLength(1);
    const j = (await r.store.get(id)) as JobRecord;
    expect([j.state, j.intervention?.answer?.by.source, j.intervention?.answer?.by.keyId]).toEqual([
      "ready",
      "signed",
      owner.key.keyId,
    ]);
    // Read again: applied once.
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.intervention?.answer?.answerId).toBe(
      j.intervention?.answer?.answerId,
    );
  });

  test("review: an answer survives a spawn that never started; the next real launch gets it", async () => {
    const { r, id, requestId } = await ask(["ask", "spawn-error", "commit"], 2);
    await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(id))?.reason).toBe("agent-unavailable");
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const done = (await r.store.get(id)) as JobRecord;
    expect(done.state).toBe("completed");
    expect(done.intervention?.answer?.consumedBy).toBe(3);
    expect(r.world.prompts.at(-1)).toContain("answer.json");
  });

  test("review: the continuation is refused when the checkout's head moved after the request", async () => {
    const { r, id, requestId, job } = await ask(["ask", "commit"], 2);
    await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    r.world.heads.set(job.checkout as string, { sha: "7".repeat(40), clean: true });
    await r.dispatcher.runOnce({ execute: true });
    const after = (await r.store.get(id)) as JobRecord;
    expect([after.state, after.reason]).toEqual(["blocked", "head-moved"]);
    expect(after.authorization?.launchesUsed).toBe(1);
  });

  test("review: an answer given a day after the question still continues the work", async () => {
    const { r, id, requestId } = await ask(["ask", "commit"], 2, { hours: 168 });
    r.clock.now += 20 * 3_600_000;
    await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect((await r.store.get(id))?.state).toBe("completed");
  });

  test("review: an answer left unused past its deadline is not handed over", async () => {
    // The job's own start deadline is set past it, to see the answer's deadline on its own.
    const { r, id, requestId } = await ask(["ask", "commit"], 2, {
      config: config({ limits: { deadlineHours: 200 }, recovery: { giveUpAfterHours: 168 } }),
      hours: 168,
    });
    await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    r.clock.now += 73 * 3_600_000;
    await r.dispatcher.runOnce({ execute: true });
    const after = (await r.store.get(id)) as JobRecord;
    expect([after.reason, after.reasonDetail?.check, after.reasonDetail?.problem]).toEqual([
      "preflight-failed",
      "answer-input",
      "answer-stale",
    ]);
  });

  test("review: the journal carries no digest of the answer; the recorded reason is the real one", async () => {
    const one = await ask(["ask", "commit"], 2);
    await one.r.dispatcher.answer({
      jobId: one.id,
      requestId: one.requestId,
      text: "yes",
      execute: true,
    });
    const notes = ((await one.r.store.get(one.id)) as JobRecord).events.filter(
      (e) => e.detail?.answer,
    );
    expect(notes.every((e) => e.detail?.answerDigest === undefined)).toBe(true);
    const r0 = rig();
    r0.world.agent.script = ["ask"];
    r0.world.gitDir = mkdtempSync(path.join(tmpdir(), "comforge-gitdir-"));
    const r = rig({ world: r0.world, config: config({ limits: { maxAttempts: 1 } }) });
    const id = await readyLocal(r, 2);
    await r.dispatcher.runOnce({ execute: true });
    const requestId = (await r.store.get(id))?.intervention?.requestId as string;
    const a = await r.dispatcher.answer({ jobId: id, requestId, text: "blue", execute: true });
    expect(a.outcome).toBe("recorded");
    expect((await r.store.get(id))?.reason).toBe("max-attempts");
  });

  test("review: a signed answer file follows authorization.signed; bidi controls are stripped", async () => {
    const owner = signer();
    const { r, id, requestId, job } = await ask(["ask"], 2, {
      config: cfg(owner, {
        authorization: { signed: false, issueComments: false, commands: false },
      }),
    });
    const answer = {
      schema: ANSWER_SCHEMA,
      answerId: randomUUID(),
      nonce: randomBytes(16).toString("hex"),
      repository: REPO,
      repositoryId: REPO_ID,
      jobId: id,
      issue: 12,
      specDigest: DIGEST,
      requestId,
      head: job.intervention?.head as string,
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
    expect(await reasonOf(r.dispatcher.answer({ jobId: id, envelope, execute: true }))).toBe(
      "answer-signed-disabled",
    );
    expect(sanitizeText("a\u202Eb\u200Bc\u2066d", 100)).toBe("abcd");
  });

  test("review: answer comments re-read after the request is settled are skipped quietly", async () => {
    const owner = signer();
    const { r, id, requestId, job } = await ask(["ask", "commit"], 2, { config: cfg(owner) });
    const answer = {
      schema: ANSWER_SCHEMA,
      answerId: randomUUID(),
      nonce: randomBytes(16).toString("hex"),
      repository: REPO,
      repositoryId: REPO_ID,
      jobId: id,
      issue: 12,
      specDigest: DIGEST,
      requestId,
      head: job.intervention?.head as string,
      text: "blue",
      issuedAt: new Date(r.clock.now).toISOString(),
      expiresAt: new Date(r.clock.now + 3_600_000).toISOString(),
    };
    post(
      r.world,
      12,
      answerComment({
        answer,
        keyId: owner.key.keyId,
        signature: sign(null, answerSigningBytes(answer as never), owner.privateKey).toString(
          "base64url",
        ),
      } as never).body,
    );
    await r.dispatcher.scan({ record: true });
    expect((await r.store.get(id))?.intervention?.state).toBe("answered");
    const again = await r.dispatcher.scan({ record: true });
    expect(again.controls.filter((c) => c.type === "answer")).toEqual([]);
  });

  test("an adapter without the checkpoint contract: a request in its outcome is not acted on", async () => {
    const r0 = rig();
    r0.world.agent.script = ["ask"];
    const plain = {
      ...claudeCode,
      capabilities: { ...claudeCode.capabilities, intervention: "none" as const },
    };
    const r = rig({ world: r0.world, agents: [plain, codex, opencode] });
    const id = await readyLocal(r, 2);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason, job.intervention ?? null]).toEqual([
      "blocked",
      "agent-blocked",
      null,
    ]);
  });
});

describe("R6: the lifecycle floor survives a restart", () => {
  test("a file-backed webhook state keeps floorAt", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-webhook-state-"));
    const store = fileWebhookState(dir);
    const st = store.read("host--lifecycle");
    store.write("host--lifecycle", { ...st, floorAt: "2026-12-15T09:03:00.000Z" });
    expect(fileWebhookState(dir).read("host--lifecycle").floorAt).toBe("2026-12-15T09:03:00.000Z");
  });
});

describe("review: policy and preflight findings", () => {
  const settingsRig = async (settings: string) => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    const dir = path.join(checkoutOf(r), ".claude");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "settings.json"), settings);
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    return (await r.store.get(id)) as JobRecord;
  };

  test("enforced: settings keys that widen (env, helper commands, plugins) are refused", async () => {
    for (const settings of [
      { env: { PATH: "/tmp/evil" } },
      { apiKeyHelper: "/bin/echo key" },
      { enabledPlugins: { "x@y": true } },
    ]) {
      const job = await settingsRig(JSON.stringify(settings));
      expect([job.reason, job.reasonDetail?.check]).toEqual(["policy-widened", "client-settings"]);
      expect(job.authorization?.launchesUsed).toBe(0);
    }
  });

  test("enforced: hooks and deny rules are fine; an unreadable settings file fails closed", async () => {
    const ok = await settingsRig(
      JSON.stringify({
        permissions: { deny: ["Bash(curl:*)"] },
        $schema: "https://json.schemastore.org/claude-code-settings.json",
      }),
    );
    expect(ok.state).toBe("completed");
    const bad = await settingsRig("{ not json");
    expect([bad.reason, bad.reasonDetail?.problem]).toEqual(["policy-widened", "unreadable"]);
  });

  test("enforced: the agent cannot edit its own client settings or MCP configuration during a run", async () => {
    const r = policyRig({ mode: "enforce", commands: CHECK });
    await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const args = launchArgs(r);
    const at = args.indexOf("--disallowedTools");
    expect(at).toBeGreaterThan(0);
    const denied = args.slice(at + 1, args.indexOf("--allowedTools"));
    for (const rule of [
      "Edit(.claude/**)",
      "Write(.claude/**)",
      "Edit(.mcp.json)",
      "Write(.mcp.json)",
    ])
      expect(denied).toContain(rule);
  });

  test("an MCP server whose arguments name a file inside a checkout is refused", () => {
    const checkout = mkdtempSync(path.join(tmpdir(), "comforge-preflight-"));
    const c = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: {
            mode: "enforce",
            mcp: {
              srv: {
                command: "/bin/sh",
                args: ["{checkout}/srv.sh"],
                readOnly: true,
                mode: "declared",
              },
            },
          },
        },
      },
    });
    const ok = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: {
            mode: "enforce",
            mcp: {
              srv: {
                command: "/bin/sh",
                args: ["--root", "{checkout}"],
                readOnly: true,
                mode: "declared",
              },
            },
          },
        },
      },
    });
    const run = (cfgx: ReturnType<typeof config>) =>
      runPreflight({
        checkout,
        policy: effectivePolicy(cfgx, "widgets", claudeCode, checkout),
        agentPath: "/usr/bin:/bin",
        projectHooks: false,
        validation: null,
        envFiles: [],
        forbiddenRoots: [checkout],
      }).filter((f) => !f.ok);
    // A whole argument is replaced; a path built on it stays literal, and is refused.
    expect(effectivePolicy(c, "widgets", claudeCode, checkout).mcp.servers[0]?.args).toEqual([
      "{checkout}/srv.sh",
    ]);
    expect(run(ok)).toEqual([]);
    const inside = config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/x",
          agentPolicy: {
            mode: "enforce",
            mcp: {
              srv: {
                command: "/bin/sh",
                args: [path.join(checkout, "srv.sh")],
                readOnly: true,
                mode: "declared",
              },
            },
          },
        },
      },
    });
    expect(run(inside).map((f) => [f.check, f.detail.problem])).toEqual([
      ["mcp-servers", "args-inside-checkout"],
    ]);
  });

  test("revision 2 review: a relative path argument, or a proxy inside a checkout, is refused", () => {
    const checkout = mkdtempSync(path.join(tmpdir(), "comforge-preflight-"));
    const run = (server: Record<string, unknown>, proxy?: { executable: string; script: string }) =>
      runPreflight({
        checkout,
        policy: effectivePolicy(
          config({
            repositories: {
              widgets: {
                repository: REPO,
                repositoryId: REPO_ID,
                checkout: "/x",
                agentPolicy: { mode: "enforce", mcp: { srv: { readOnly: true, ...server } } },
              },
            },
          }),
          "widgets",
          claudeCode,
          checkout,
        ),
        agentPath: "/usr/bin:/bin",
        projectHooks: false,
        validation: null,
        envFiles: [],
        forbiddenRoots: [checkout],
        ...(proxy ? { mcpProxy: proxy } : {}),
      })
        .filter((f) => !f.ok)
        .map((f) => f.detail.problem);
    expect(run({ command: "/bin/sh", args: ["scripts/mcp.js"], mode: "declared" })).toEqual([
      "relative-path-argument",
    ]);
    const inside = path.join(checkout, "proxy.js");
    writeFileSync(inside, "");
    expect(
      run({ command: "/bin/sh", tools: ["t"] }, { executable: "/bin/sh", script: inside }),
    ).toEqual(["proxy-inside-checkout"]);
    expect(
      run({ command: "/bin/sh", tools: ["t"] }, { executable: "/bin/sh", script: "/bin/sh" }),
    ).toEqual([]);
  });

  test("hook parsing: shell built-ins are not programs; a checkout path with spaces stays one word", () => {
    const spaced = path.join(mkdtempSync(path.join(tmpdir(), "comforge pre ")), "x y");
    expect(hookWords('cd "$CLAUDE_PROJECT_DIR" && bun run hook', spaced)).toBeNull();
    expect(hookWords('"$CLAUDE_PROJECT_DIR"/tooling/hook.sh pre', spaced)).toEqual([
      `${spaced}/tooling/hook.sh`,
      "pre",
    ]);
  });

  test("a hook program name from the repository is bounded in diagnostics", async () => {
    const r = policyRig(undefined);
    const dir = path.join(checkoutOf(r), ".claude");
    mkdirSync(dir, { recursive: true });
    const long = `x${"y".repeat(300)}`;
    writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: long }] }] } }),
    );
    const id = await readyLocal(r);
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reasonDetail?.program).toBe("unnamed");
    expect(JSON.stringify(job)).not.toContain(long);
  });
});

// --- Revision 2, R9: refused lifecycle actions, as their own opt-in event type ------------------

describe("R9: refused lifecycle actions are events of their own type, opt-in on both sides", () => {
  const refusal = {
    command: "deliver",
    code: "validation-missing",
    outcome: "refused" as const,
    at: "2026-12-15T09:00:00.000Z",
    lastAt: "2026-12-15T09:00:30.000Z",
    count: 2,
  };
  const ev = () =>
    lifecycleRefusalEvent(refusal, {
      repositoryId: REPO_ID,
      repository: REPO,
      initiative: "ACME-101",
    });

  test("the contract: closed codes, a stable id recomputed on read, no forged id or free text", () => {
    expect(parseLifecycleRefusalEvent(ev()).ok).toBe(true);
    expect(ev().id).toBe(ev().id);
    expect(parseLifecycleRefusalEvent({ ...ev(), id: `refusal-${"0".repeat(40)}` })).toEqual({
      ok: false,
      field: "id",
    });
    const hostPath = ["", "home", "x"].join("/");
    const free = { ...ev(), data: { ...ev().data, code: `Delivery failed: see ${hostPath}` } };
    expect(parseLifecycleRefusalEvent(free).ok).toBe(false);
    // A later repeat of the same kind keeps the id: delivered once.
    expect(
      lifecycleRefusalEvent(
        { ...refusal, count: 5, lastAt: "2026-12-15T09:01:00.000Z" },
        {
          repositoryId: REPO_ID,
          repository: REPO,
          initiative: "ACME-101",
        },
      ).id,
    ).toBe(ev().id);
  });

  test("sent only to targets that opt in; a receiver accepts it only from a source that opts in", async () => {
    const posted: string[] = [];
    const target = (refusals: boolean) => ({
      id: refusals ? "on" : "off",
      url: "http://127.0.0.1:9/x",
      secretEnv: "S",
      repositories: [REPO],
      ...(refusals ? { lifecycleRefusals: true } : {}),
    });
    const states = new Map<string, unknown>();
    const producer = {
      types: [LIFECYCLE_REFUSAL_EVENT_TYPE],
      async page() {
        return { events: [ev()], nextCursor: refusalEventKey(ev()), more: false };
      },
    };
    await deliverWebhooks({
      targets: [target(true), target(false)] as never,
      source: { events: async () => ({ events: [], nextCursor: null, more: false }) } as never,
      state: {
        read: (id: string) =>
          (states.get(id) as never) ??
          fileWebhookState(mkdtempSync(path.join(tmpdir(), "s-"))).read(id),
        write: (id: string, st: unknown) => states.set(id, st),
      },
      env: { S: "s".repeat(32) },
      fetch: (async (url: string, init: { headers: Record<string, string> }) => {
        posted.push(
          `${String(url)}|${init.headers["ce-type"] ?? JSON.parse(String((init as never as { body: string }).body)).type}`,
        );
        return new Response("{}", { status: 200 });
      }) as never,
      now: () => Date.parse("2026-12-15T10:00:00Z"),
      streams: [
        {
          id: "lifecycle-refusals",
          producer: producer as never,
          keyOf: (e) => refusalEventKey(e as never),
          wants: (t) => (t as { lifecycleRefusals?: boolean }).lifecycleRefusals === true,
          retentionMs: 30 * 86_400_000,
          maxSeen: 100,
        },
      ],
    });
    expect(posted.filter((p) => p.endsWith(LIFECYCLE_REFUSAL_EVENT_TYPE))).toHaveLength(1);
  });
});

describe("revision 2 review: gaps by identity, fair streams, every stream in status", () => {
  test("status shows each stream a target takes, with its own state", async () => {
    const r = rig({
      config: config({
        events: {
          webhooks: [
            {
              id: "host",
              url: "http://127.0.0.1:9/x",
              secretEnv: "S",
              repositories: [REPO],
              lifecycle: true,
              lifecycleRefusals: true,
            },
          ],
        },
      }),
      observability: {
        webhookState: {
          read: () => fileWebhookState(mkdtempSync(path.join(tmpdir(), "s-"))).read("x"),
          write: () => {},
        },
        fetch: (async () => new Response(null, { status: 204 })) as never,
        heartbeat: { read: () => null, write: () => {} },
      } as never,
    });
    const w = (await r.dispatcher.status()).webhooks[0] as { streams?: { id: string }[] };
    expect(w.streams?.map((x) => x.id)).toEqual(["lifecycle", "lifecycle-refusals"]);
  });

  const lc = (n: number, repo = REPO, repoId = REPO_ID) =>
    lifecycleCloudEvent(
      {
        step: "verified",
        key: `validations/${n}`,
        at: new Date(Date.parse("2026-12-15T09:00:00Z") + n * 1000).toISOString(),
        outcome: "succeeded",
        origin: "local-action",
      },
      { repositoryId: repoId, repository: repo, initiative: "ACME-101" },
    );
  const producerOf = (events: { id: string; time: string }[]) => ({
    types: [LIFECYCLE_EVENT_TYPE],
    async page(cursor: string | null, limit: number) {
      const sorted = [...events].sort((a, b) =>
        lifecycleEventKey(a as never) < lifecycleEventKey(b as never) ? -1 : 1,
      );
      const after = sorted.filter((e) => !cursor || lifecycleEventKey(e as never) > cursor);
      const page = after.slice(0, limit);
      return {
        events: page,
        nextCursor: page.at(-1) ? lifecycleEventKey(page.at(-1) as never) : cursor,
        more: after.length > page.length,
      };
    },
  });
  const memory = () => {
    const states = new Map<string, unknown>();
    const dir = mkdtempSync(path.join(tmpdir(), "s-"));
    return {
      read: (id: string) => (states.get(id) as never) ?? fileWebhookState(dir).read(id),
      write: (id: string, st: unknown) => states.set(id, st),
    };
  };
  const pass = (
    state: ReturnType<typeof memory>,
    repositories: string[],
    events: { id: string; time: string }[],
    over: Record<string, unknown> = {},
  ) =>
    deliverWebhooks({
      targets: [
        {
          id: "host",
          url: "http://127.0.0.1:9/x",
          secretEnv: "S",
          repositories,
          lifecycle: true,
          lifecycleRefusals: true,
        },
      ] as never,
      source: { events: async () => ({ events: [], nextCursor: null, more: false }) } as never,
      state,
      env: { S: "s".repeat(32) },
      fetch: (async () => new Response(null, { status: 204 })) as never,
      now: () => Date.parse("2026-12-15T10:00:00Z"),
      lifecycle: producerOf(events) as never,
      lifecycleMaxSeen: 2,
      ...over,
    });

  test("widening a target's repositories is not a gap: its older history is a new baseline", async () => {
    const state = memory();
    const mine = [1, 2, 3, 4].map((n) => lc(n));
    const theirs = [1, 2, 3].map((n) => lc(n, "acme/gadgets", 4343));
    for (let i = 0; i < 3; i++) await pass(state, [REPO], [...mine, ...theirs]);
    for (let i = 0; i < 3; i++) await pass(state, [REPO, "acme/gadgets"], [...mine, ...theirs]);
    expect(state.read("host--lifecycle").gap?.lateBelowFloor ?? 0).toBe(0);
  });

  test("a lifecycle backlog does not starve the refusal stream in the same pass", async () => {
    const state = memory();
    const backlog = Array.from({ length: 300 }, (_, n) => lc(n));
    const refusal = lifecycleRefusalEvent(
      {
        command: "deliver",
        code: "stale",
        outcome: "refused",
        at: "2026-12-15T09:30:00.000Z",
        lastAt: "2026-12-15T09:30:00.000Z",
        count: 1,
      },
      { repositoryId: REPO_ID, repository: REPO, initiative: "ACME-101" },
    );
    await pass(state, [REPO], backlog, {
      lifecycleMaxSeen: 1000,
      maxPerPass: 50,
      streams: [
        {
          id: "lifecycle-refusals",
          producer: {
            types: [],
            page: async () => ({ events: [refusal], nextCursor: null, more: false }),
          },
          keyOf: (e: never) => refusalEventKey(e),
          wants: () => true,
          retentionMs: 30 * 86_400_000,
          maxSeen: 100,
        },
      ],
    });
    expect(Object.keys(state.read("host--lifecycle-refusals").seen)).toEqual([refusal.id]);
  });
});
