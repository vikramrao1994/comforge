import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { claudeCode, opencode } from "../src/agents/clients.ts";
import { type JobRecord, scopeApproved, secretScope } from "../src/index.ts";
import { effectivePolicy } from "../src/policy.ts";
import { config, DIGEST, newWorld, REPO, REPO_ID, rig, signedAuthorization } from "./harness.ts";

// The owner's revision of issue #178, R1: an explicit secret scope for the independent
// verification step, beside the agent's. Deterministic doubles and runtime-built dummy values.

const KEY = `dummy-openrouter-${"0123456789abcdef".repeat(2)}`;
const KEY_2 = `dummy-rotated-${"fedcba9876543210".repeat(2)}`;
const NPM = `npm_${"publishCANARY".repeat(3)}`;

type Signer = { key: { keyId: string; publicKeyPem: string }; privateKey: KeyObject };
function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

const policy = (pass: unknown[]) => ({
  secrets: { acknowledge: "agent-reads-values", source: "environment", pass },
});
function cfg(
  pass: unknown[] | null,
  over: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        ...(pass ? { agentPolicy: policy(pass) } : {}),
        ...over,
      },
      ...extra,
    },
  });
}
const BASE_ENV = { OPENROUTER_API_KEY: KEY, NPM_TOKEN: NPM, JAVA_HOME: "/opt/java" };

const agentRuns = (r: ReturnType<typeof rig>) =>
  r.world.spawned.filter((s) => !["--version", "auth", "login"].includes(s.args[0] as string));
const verifyEnv = (r: ReturnType<typeof rig>, n = 0) => r.world.verifyOptions?.[n]?.environment;

async function run(r: ReturnType<typeof rig>, launches = 2) {
  await r.dispatcher.scan({ record: true });
  const id = ((await r.store.list())[0] as JobRecord).operationId;
  await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: launches });
  await r.dispatcher.runOnce({ execute: true });
  return id;
}

describe("R1: what dispatcher-run verification receives", () => {
  test("no secrets: verification still gets no secret-looking or control-plane variable", async () => {
    // Control-plane variables whose names do not look secret are dropped too.
    const r = rig({
      config: cfg(null),
      env: {
        ...BASE_ENV,
        GIT_ASKPASS: "/usr/local/bin/askpass",
        GITHUB_REPOSITORY: "acme/widgets",
        NPM_CONFIG_REGISTRY: "https://registry.example",
      },
    });
    await run(r);
    const env = verifyEnv(r) as Record<string, string>;
    expect(env).toBeDefined();
    expect(env.JAVA_HOME).toBe("/opt/java");
    expect(env.PATH).toBeDefined();
    for (const name of [
      "OPENROUTER_API_KEY",
      "NPM_TOKEN",
      "GH_TOKEN",
      "ANTHROPIC_API_KEY",
      "COMFORGE_GRANT_KEY",
      "GIT_ASKPASS",
      "GITHUB_REPOSITORY",
      "NPM_CONFIG_REGISTRY",
    ])
      expect(env[name]).toBeUndefined();
  });

  test("agent only (the default): the agent has the key, verification does not", async () => {
    const r = rig({ config: cfg([{ name: "OPENROUTER_API_KEY" }]), env: BASE_ENV });
    const id = await run(r);
    expect(agentRuns(r)[0]?.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(verifyEnv(r)?.OPENROUTER_API_KEY).toBeUndefined();
    expect(((await r.store.get(id)) as JobRecord).state).toBe("completed");
  });

  test("verification only: verification has the key (and masks it), the agent does not", async () => {
    const r = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    const id = await run(r);
    expect(agentRuns(r)[0]?.env.OPENROUTER_API_KEY).toBeUndefined();
    expect(verifyEnv(r)?.OPENROUTER_API_KEY).toBe(KEY);
    expect(r.world.verifyOptions?.[0]?.redact).toEqual([KEY]);
    expect(verifyEnv(r)?.NPM_TOKEN).toBeUndefined();
    expect(((await r.store.get(id)) as JobRecord).state).toBe("completed");
    expect(JSON.stringify(await r.store.get(id))).not.toContain(KEY);
  });

  test("both phases: each gets it; an alias's source never reaches verification", async () => {
    const r = rig({
      config: cfg([
        { name: "OPENAI_API_KEY", from: "DEV_OPENAI_SOURCE", phases: ["agent", "verify"] },
      ]),
      env: { ...BASE_ENV, DEV_OPENAI_SOURCE: KEY_2 },
    });
    await run(r);
    expect(agentRuns(r)[0]?.env.OPENAI_API_KEY).toBe(KEY_2);
    expect(verifyEnv(r)?.OPENAI_API_KEY).toBe(KEY_2);
    // The source name is not secret-looking; verification still does not get it.
    expect(verifyEnv(r)?.DEV_OPENAI_SOURCE).toBeUndefined();
  });

  test("another repository's configured sources are kept out of verification too", async () => {
    const r = rig({
      config: cfg(
        null,
        {},
        {
          gadgets: {
            repository: "acme/gadgets",
            repositoryId: REPO_ID + 1,
            checkout: "/nonexistent/primary/gadgets",
            agentPolicy: policy([{ name: "LLM_CREDS", from: "PLAIN_SOURCE", phases: ["verify"] }]),
          },
        },
      ),
      env: { ...BASE_ENV, PLAIN_SOURCE: KEY_2 },
    });
    await run(r);
    expect(verifyEnv(r)?.PLAIN_SOURCE).toBeUndefined();
    expect(verifyEnv(r)?.LLM_CREDS).toBeUndefined();
  });

  test("a verification-only scope does not refuse a client that cannot carry agent secrets", () => {
    const scope = secretScope(
      cfg([{ name: "ANTHROPIC_API_KEY", from: "DEV_ANTHROPIC_SOURCE", phases: ["verify"] }]),
      "widgets",
    );
    expect(scope?.agentNames).toEqual([]);
    expect(scope?.verifyNames).toEqual(["ANTHROPIC_API_KEY"]);
    // Verification runs no client: neither Claude Code's login names nor OpenCode's lack of
    // support refuses a verification-only name.
    const c = cfg([
      { name: "ANTHROPIC_API_KEY", from: "DEV_ANTHROPIC_SOURCE", phases: ["verify"] },
    ]);
    expect(effectivePolicy(c, "widgets", claudeCode).secrets.client).toBe("none");
    expect(effectivePolicy(c, "widgets", opencode).secrets.client).toBe("none");
  });
});

describe("R1: scope and approval include the phases", () => {
  test("an agent-only scope keeps its digest whether phases is written or not", () => {
    const implicit = secretScope(cfg([{ name: "OPENROUTER_API_KEY" }]), "widgets");
    const explicit = secretScope(
      cfg([{ name: "OPENROUTER_API_KEY", phases: ["agent"] }]),
      "widgets",
    );
    expect(explicit?.digest).toBe(implicit?.digest as string);
    const both = secretScope(
      cfg([{ name: "OPENROUTER_API_KEY", phases: ["agent", "verify"] }]),
      "widgets",
    );
    expect(both?.digest).not.toBe(implicit?.digest as string);
  });

  test("a grant must name the verification names of the scope", () => {
    const scope = secretScope(
      cfg([{ name: "OPENROUTER_API_KEY", phases: ["agent", "verify"] }]),
      "widgets",
    );
    expect(
      scopeApproved(scope, { scope: scope?.digest as string, names: ["OPENROUTER_API_KEY"] }),
    ).toBe(false);
    expect(
      scopeApproved(scope, {
        scope: scope?.digest as string,
        names: ["OPENROUTER_API_KEY"],
        verify: ["OPENROUTER_API_KEY"],
      }),
    ).toBe(true);
  });

  test("widening to verification after approval blocks before any launch; a new grant runs", async () => {
    const owner = signer();
    const agentOnly = cfg([{ name: "OPENROUTER_API_KEY" }], { signers: { keys: [owner.key] } });
    const both = cfg([{ name: "OPENROUTER_API_KEY", phases: ["agent", "verify"] }], {
      signers: { keys: [owner.key] },
    });
    const r1 = rig({ config: agentOnly, env: BASE_ENV });
    await r1.dispatcher.scan({ record: true });
    const id = ((await r1.store.list())[0] as JobRecord).operationId;
    const s1 = secretScope(agentOnly, "widgets");
    await r1.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner as never, {
        config: agentOnly,
        secrets: { scope: s1?.digest as string, names: ["OPENROUTER_API_KEY"] },
      }),
    });
    const r2 = rig({
      world: r1.world,
      config: both,
      env: BASE_ENV,
      ledger: r1.ledger,
      clock: r1.clock,
    });
    await r2.dispatcher.runOnce({ execute: true });
    let job = (await r2.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-unapproved");
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(agentRuns(r2)).toHaveLength(0);
    const s2 = secretScope(both, "widgets");
    await r2.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner as never, {
        config: both,
        secrets: {
          scope: s2?.digest as string,
          names: ["OPENROUTER_API_KEY"],
          verify: ["OPENROUTER_API_KEY"],
        },
      }),
    });
    await r2.dispatcher.retry(id, { execute: true });
    await r2.dispatcher.runOnce({ execute: true });
    job = (await r2.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    expect(verifyEnv(r2)?.OPENROUTER_API_KEY).toBe(KEY);
  });

  test("a local authorization binds the verification names; the job view shows both phases", async () => {
    const r = rig({
      config: cfg([
        { name: "OPENROUTER_API_KEY", phases: ["agent", "verify"] },
        { name: "AGENT_ONLY_KEY" },
      ]),
      env: { ...BASE_ENV, AGENT_ONLY_KEY: KEY_2 },
    });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    expect((await r.store.get(id))?.authorization?.authorization.secrets?.verify).toEqual([
      "OPENROUTER_API_KEY",
    ]);
    const view = ((await r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs[0] as {
      secrets: Record<string, unknown>;
    };
    expect(view.secrets).toMatchObject({
      names: ["AGENT_ONLY_KEY", "OPENROUTER_API_KEY"],
      agent: ["AGENT_ONLY_KEY", "OPENROUTER_API_KEY"],
      verify: ["OPENROUTER_API_KEY"],
      approved: true,
    });
  });
});

describe("R1: missing verification credentials, before and after the agent's work", () => {
  test("known before the launch: blocked by the preflight, nothing spent", async () => {
    const r = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: { ...BASE_ENV, OPENROUTER_API_KEY: "" },
    });
    const id = await run(r);
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["blocked", "secrets-missing"]);
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(agentRuns(r)).toHaveLength(0);
    expect(job.preflight?.last?.remediation).toContain("OPENROUTER_API_KEY");
  });

  test("gone after the agent's work: blocked at verification, work kept, retry verifies without a new launch", async () => {
    const r = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    // The key disappears while the agent runs.
    r.world.agent.beforeExit = () => {
      r.env.OPENROUTER_API_KEY = "";
    };
    const id = await run(r);
    let job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["blocked", "secrets-missing"]);
    expect(job.authorization?.launchesUsed).toBe(1);
    expect(r.world.verifyOptions ?? []).toHaveLength(0);
    const shown = ((await r.dispatcher.status()) as { jobs: Record<string, unknown>[] })
      .jobs[0] as {
      nextAction: { code: string };
    };
    expect(shown.nextAction.code).toBe("fix-then-retry");

    // Rotated back in with a new value: the retry verifies the same work, no relaunch.
    r.world.agent.beforeExit = undefined;
    r.env.OPENROUTER_API_KEY = KEY_2;
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    job = (await r.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    expect(agentRuns(r)).toHaveLength(1);
    expect(verifyEnv(r)?.OPENROUTER_API_KEY).toBe(KEY_2);
  });
});

describe("R2: per-job scoping across repositories with their own files", () => {
  test("two repositories, two owner-only files: each job's agent gets only its own key", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-secrets-r2-"));
    chmodSync(dir, 0o700);
    const fileA = path.join(dir, "widgets.env");
    const fileB = path.join(dir, "gadgets.env");
    writeFileSync(fileA, `APP_DEV_KEY=${KEY}\n`, { mode: 0o600 });
    writeFileSync(fileB, `APP_DEV_KEY=${KEY_2}\n`, { mode: 0o600 });
    const fileSecrets = (file: string) => ({
      secrets: {
        acknowledge: "agent-reads-values",
        source: "file",
        file,
        pass: [{ name: "APP_DEV_KEY" }],
      },
    });
    const gadgets = newWorld();
    gadgets.identity = {
      repository: "acme/gadgets",
      repositoryId: REPO_ID + 1,
      defaultBranch: "main",
    };
    gadgets.discoverable = [{ repositoryId: REPO_ID + 1, kind: "initial", issue: 12 }];
    const r = rig({
      worlds: { gadgets },
      config: config({
        sources: [
          {
            kind: "github-poll",
            repositories: ["widgets", "gadgets"],
            pollIntervalSeconds: 60,
            bootstrap: "record",
          },
        ],
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: fileSecrets(fileA),
          },
          gadgets: {
            repository: "acme/gadgets",
            repositoryId: REPO_ID + 1,
            checkout: "/nonexistent/primary/gadgets",
            agentPolicy: fileSecrets(fileB),
          },
        },
        limits: { globalConcurrent: 2 },
      }),
    });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    for (const j of jobs)
      await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: DIGEST });
    await Promise.all([
      r.dispatcher.runOnce({ execute: true }),
      r.dispatcher.runOnce({ execute: true }),
    ]);
    const envOf = (repo: string) => {
      const id = jobs.find((j) => j.candidate.repository === repo)?.operationId;
      return agentRuns(r).find((s) => s.env.COMFORGE_DISPATCH_JOB === id)?.env ?? {};
    };
    expect(envOf(REPO).APP_DEV_KEY).toBe(KEY);
    expect(envOf("acme/gadgets").APP_DEV_KEY).toBe(KEY_2);
    expect(JSON.stringify(envOf(REPO))).not.toContain(KEY_2);
    expect(JSON.stringify(envOf("acme/gadgets"))).not.toContain(KEY);
  });
});

describe("revision review: verification boundary", () => {
  test("a verification entry may not read a client's login credential under another name", async () => {
    const r = rig({
      config: cfg([{ name: "LLM_TEST_KEY", from: "ANTHROPIC_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    const id = await run(r);
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-refused");
    expect(agentRuns(r)).toHaveLength(0);
    expect(r.world.verifyOptions ?? []).toHaveLength(0);
  });

  test("the job view names each secret's source, so an owner sees what a name is read from", async () => {
    const r = rig({
      config: cfg([{ name: "OPENAI_API_KEY", from: "DEV_OPENAI_SOURCE", phases: ["verify"] }]),
      env: { ...BASE_ENV, DEV_OPENAI_SOURCE: KEY_2 },
    });
    await r.dispatcher.scan({ record: true });
    const view = ((await r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs[0] as {
      secrets: { sources: Record<string, string> };
    };
    expect(view.secrets.sources).toEqual({ OPENAI_API_KEY: "DEV_OPENAI_SOURCE" });
  });

  test("a resumed verification refuses a head that moved; the marker does not outlive a verification", async () => {
    const r = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    r.world.agent.beforeExit = () => {
      r.env.OPENROUTER_API_KEY = "";
    };
    const id = await run(r);
    let job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-missing");
    expect(job.resumeAt).toBe("verify");
    // Someone commits in the checkout while the job waits.
    const head = r.world.heads.get(job.checkout as string);
    if (head) head.sha = "e".repeat(40);
    r.world.agent.beforeExit = undefined;
    r.env.OPENROUTER_API_KEY = KEY;
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["blocked", "head-moved"]);
    expect(r.world.verifyOptions ?? []).toHaveLength(0);

    // A verification that runs and fails clears the marker: the next retry is a new launch.
    const r2 = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    r2.world.agent.beforeExit = () => {
      r2.env.OPENROUTER_API_KEY = "";
    };
    const id2 = await run(r2);
    r2.world.agent.beforeExit = undefined;
    r2.env.OPENROUTER_API_KEY = KEY;
    r2.world.lifecycle.verify = "FAIL";
    await r2.dispatcher.retry(id2, { execute: true });
    await r2.dispatcher.runOnce({ execute: true });
    const failed = (await r2.store.get(id2)) as JobRecord;
    expect([failed.state, failed.reason]).toEqual(["failed", "verify-failed"]);
    expect(failed.resumeAt ?? null).toBeNull();
  });

  test("a grant that expires while the agent runs releases no verification secret", async () => {
    const r = rig({
      config: cfg([{ name: "OPENROUTER_API_KEY", phases: ["verify"] }]),
      env: BASE_ENV,
    });
    r.world.agent.beforeExit = () => {
      r.clock.now += 25 * 3_600_000;
    };
    const id = await run(r);
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["blocked", "authorization-expired"]);
    expect(r.world.verifyOptions ?? []).toHaveLength(0);
  });
});
