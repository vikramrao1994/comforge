import { describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keyIdFor } from "@comforge/core";
import { createMemoryLedger, type Ledger } from "@comforge/ledger";
import { codex, opencode } from "../src/agents/clients.ts";
import {
  BUILT_IN_AGENTS,
  type JobRecord,
  parseDispatchConfig,
  SCHEMAS,
  type StoredRecord,
} from "../src/index.ts";
import { effectivePolicy } from "../src/policy.ts";
import { parseEnvFile, redactDeep, SECRET_SCOPE_SCHEMA, secretScope } from "../src/secrets.ts";
import { config, DIGEST, newWorld, REPO, REPO_ID, rig, signedAuthorization } from "./harness.ts";

// Issue #178: explicit, repository-scoped secret passthrough to a dispatched agent.
// Deterministic doubles and dummy values throughout: no network, no model, no real credential.

const KEY = `dummy-openrouter-${"0123456789abcdef".repeat(2)}`;
const KEY_2 = `dummy-rotated-${"fedcba9876543210".repeat(2)}`;
const OPENAI = `dummy-openai-${"0123456789ABCDEF".repeat(2)}`;

type Signer = { key: { keyId: string; publicKeyPem: string }; privateKey: KeyObject };
function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { key: { keyId: keyIdFor(publicKeyPem), publicKeyPem }, privateKey };
}

// Built at runtime: no assignment-shaped literal for the repository's own secret scanners.
const PRINTED = `plain-dummy-${"value"}-778899`;
const OPENROUTER = "OPENROUTER_API_KEY";
const OPENAI_NAME = "OPENAI_API_KEY";

const PASS = [{ name: "OPENROUTER_API_KEY" }];
function withSecrets(secrets: Record<string, unknown> | null, over: Record<string, unknown> = {}) {
  return config({
    repositories: {
      widgets: {
        repository: REPO,
        repositoryId: REPO_ID,
        checkout: "/nonexistent/primary/widgets",
        ...(secrets ? { agentPolicy: { secrets } } : {}),
        ...over,
      },
    },
  });
}
const envSecrets = (pass: unknown[] = PASS) => ({
  acknowledge: "agent-reads-values",
  source: "environment",
  pass,
});

/** Every record the store ever wrote, so a test can say a value is in none of them. */
function recordingLedger(): { ledger: Ledger<StoredRecord>; written: () => string } {
  const inner = createMemoryLedger() as unknown as Ledger<StoredRecord>;
  const log: unknown[] = [];
  const ledger = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (prop === "create")
        return (r: StoredRecord) => {
          log.push(r);
          return (v as (r: StoredRecord) => unknown).call(target, r);
        };
      if (prop === "replace")
        return (id: string, version: number, next: StoredRecord) => {
          log.push(next);
          return (v as (...a: unknown[]) => unknown).call(target, id, version, next);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { ledger, written: () => JSON.stringify(log) };
}

/** The job as `status` shows it (and a host reads it): the view, not the record. */
async function view(r: ReturnType<typeof rig>, id: string): Promise<Record<string, unknown>> {
  const jobs = ((await r.dispatcher.status()) as { jobs: Record<string, unknown>[] }).jobs;
  return jobs.find((j) => j.jobId === id) as Record<string, unknown>;
}

/** The agent launches: every spawn but the version and sign-in checks. */
const agentRuns = (r: ReturnType<typeof rig>) =>
  r.world.spawned.filter((s) => !["--version", "auth", "login"].includes(s.args[0] as string));

async function queued(r: ReturnType<typeof rig>): Promise<string> {
  await r.dispatcher.scan({ record: true });
  return ((await r.store.list())[0] as JobRecord).operationId;
}

describe("configuration: explicit, named, never a wildcard or a control-plane credential", () => {
  const parse =
    (secrets: unknown, over: Record<string, unknown> = {}) =>
    () =>
      withSecrets(secrets as Record<string, unknown>, over);

  test("an absent policy has no scope; a named one has a digest over names and sources only", () => {
    expect(secretScope(withSecrets(null), "widgets")).toBeNull();
    const scope = secretScope(withSecrets(envSecrets()), "widgets");
    expect(scope?.names).toEqual(["OPENROUTER_API_KEY"]);
    expect(scope?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(SECRET_SCOPE_SCHEMA).toBe("comforge-dispatch-secret-scope/v1");
    // Another source behind the same name is another scope.
    const aliased = secretScope(
      withSecrets(envSecrets([{ name: "OPENROUTER_API_KEY", from: "DEV_OPENROUTER_KEY" }])),
      "widgets",
    );
    expect(aliased?.digest).not.toBe(scope?.digest);
  });

  test("the operator acknowledges that the agent reads the values", () => {
    expect(parse({ source: "environment", pass: PASS })).toThrow();
    expect(parse({ acknowledge: "yes", source: "environment", pass: PASS })).toThrow();
  });

  test("wildcards, reserved and control-plane names are refused, as names and as sources", () => {
    for (const name of [
      "OPENAI_*",
      "*",
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "FIXTURE_GITHUB_TOKEN",
      "GITHUB_APP_PRIVATE_KEY",
      "COMFORGE_GRANT_KEY",
      "NPM_TOKEN",
      "NODE_AUTH_TOKEN",
      "PATH",
      "HOME",
      "NODE_OPTIONS",
      "LD_PRELOAD",
      "DYLD_INSERT_LIBRARIES",
      "GIT_ASKPASS",
      "SSH_AUTH_SOCK",
      // From the blind environment review: publication, signing and tool-configuring variables.
      "NPM_PUBLISH_TOKEN",
      "PYPI_TOKEN",
      "TWINE_PASSWORD",
      "CARGO_REGISTRY_TOKEN",
      "DOCKER_PASSWORD",
      "GITLAB_TOKEN",
      "COSIGN_PRIVATE_KEY",
      "RELEASE_SIGNING_KEY",
      "SLACK_WEBHOOK_SECRET",
      "SSL_CERT_FILE",
      "REQUESTS_CA_BUNDLE",
      "JAVA_TOOL_OPTIONS",
      "XDG_CONFIG_HOME",
      "PYTHONHOME",
    ]) {
      expect(parse(envSecrets([{ name }]))).toThrow();
      if (/^[A-Z][A-Z0-9_]*$/.test(name))
        expect(parse(envSecrets([{ name: "DEV_KEY", from: name }]))).toThrow();
    }
  });

  test("a webhook's secret variable cannot be passed, by name or alias", () => {
    const over = {
      events: {
        webhooks: [
          {
            id: "host",
            url: "https://host.example/hook",
            secretEnv: "HOOK_SECRET",
            repositories: [REPO],
          },
        ],
      },
    };
    let issues = "";
    try {
      config({
        ...over,
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: { secrets: envSecrets([{ name: "APP_KEY", from: "HOOK_SECRET" }]) },
          },
        },
      });
    } catch (error) {
      issues = JSON.stringify((error as { detail?: unknown }).detail);
    }
    expect(issues).toContain("webhook secret HOOK_SECRET");
  });

  test("duplicate names, duplicate sources and a file source without its file are refused", () => {
    expect(parse(envSecrets([{ name: "A_KEY" }, { name: "A_KEY" }]))).toThrow();
    expect(
      parse(
        envSecrets([
          { name: "A_KEY", from: "X_KEY" },
          { name: "B_KEY", from: "X_KEY" },
        ]),
      ),
    ).toThrow();
    expect(parse({ acknowledge: "agent-reads-values", source: "file", pass: PASS })).toThrow();
    expect(
      parse({
        acknowledge: "agent-reads-values",
        source: "file",
        file: "relative/.env",
        pass: PASS,
      }),
    ).toThrow();
    expect(parse(envSecrets([]))).toThrow();
  });
});

describe("runtime: the approved values reach the agent's own environment, and nothing else does", () => {
  test("no policy: a secret in the dispatcher's environment never reaches the agent", async () => {
    const r = rig({ env: { OPENROUTER_API_KEY: KEY } });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const run = agentRuns(r)[0];
    expect(run).toBeDefined();
    expect(JSON.stringify(run?.env)).not.toContain(KEY);
  });

  test("a named secret (and an alias) is in the agent's environment; its source name is not", async () => {
    const rec = recordingLedger();
    const r = rig({
      ledger: rec.ledger,
      config: withSecrets(
        envSecrets([
          { name: "OPENROUTER_API_KEY" },
          { name: "OPENAI_API_KEY", from: "DEV_OPENAI_KEY" },
        ]),
      ),
      env: { OPENROUTER_API_KEY: KEY, DEV_OPENAI_KEY: OPENAI },
    });
    const id = await queued(r);
    const before = { ...process.env };
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const env = agentRuns(r)[0]?.env ?? {};
    expect(env.OPENROUTER_API_KEY).toBe(KEY);
    expect(env.OPENAI_API_KEY).toBe(OPENAI);
    expect(env.DEV_OPENAI_KEY).toBeUndefined();
    // The client's own login and the dispatcher's credentials still stay out.
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
    // The dispatcher's own process environment is not touched.
    expect(process.env).toEqual(before);
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    // Names and the scope digest are recorded; values never are.
    const everything = `${rec.written()}${JSON.stringify(await r.dispatcher.status())}${JSON.stringify(await view(r, id))}`;
    expect(everything).toContain("OPENROUTER_API_KEY");
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain(OPENAI);
    const shown = (await view(r, id)) as { secrets: Record<string, unknown> };
    expect(shown.secrets).toMatchObject({
      names: ["OPENAI_API_KEY", "OPENROUTER_API_KEY"],
      approved: true,
    });
  });

  test("a value the agent prints is masked in its kept output and outcome", async () => {
    const rec = recordingLedger();
    const r = rig({
      ledger: rec.ledger,
      config: withSecrets(envSecrets([{ name: "APP_TEST_TOKEN" }])),
      env: { APP_TEST_TOKEN: PRINTED },
    });
    r.world.agent.echoEnv = "APP_TEST_TOKEN";
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.attempts[0]?.outcome?.summary).toContain("[redacted]");
    const everything = `${rec.written()}${JSON.stringify(await view(r, id))}`;
    expect(everything).not.toContain(PRINTED);
  });

  test("Codex's outcome file is masked too", async () => {
    const r = rig({
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: { secrets: envSecrets([{ name: "APP_TEST_TOKEN" }]) },
          },
        },
        agents: { default: "codex", allowed: ["codex"] },
      }),
      env: { APP_TEST_TOKEN: PRINTED },
    });
    r.world.agent.echoEnv = "APP_TEST_TOKEN";
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.attempts[0]?.outcome?.summary).toBe("used the key [redacted] for the tests");
    expect(JSON.stringify(job)).not.toContain(PRINTED);
  });

  test("a missing or empty required secret blocks before any launch; fixing it and retrying runs", async () => {
    const r = rig({ config: withSecrets(envSecrets()), env: { OPENROUTER_API_KEY: "" } });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
    await r.dispatcher.runOnce({ execute: true });
    let job = (await r.store.get(id)) as JobRecord;
    expect(job.state).toBe("blocked");
    expect(job.reason).toBe("secrets-missing");
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(agentRuns(r)).toHaveLength(0);
    expect(job.preflight?.last?.remediation).toContain("OPENROUTER_API_KEY");
    const shown = (await view(r, id)) as { nextAction: { code: string } };
    expect(shown.nextAction.code).toBe("fix-then-retry");

    r.env.OPENROUTER_API_KEY = KEY;
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    job = (await r.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    expect(agentRuns(r)[0]?.env.OPENROUTER_API_KEY).toBe(KEY);
  });

  test("values are read fresh at each launch (rotation), and an optional one may be absent", async () => {
    const r = rig({
      config: withSecrets(
        envSecrets([{ name: "OPENROUTER_API_KEY" }, { name: "OPTIONAL_API_KEY", required: false }]),
      ),
      env: { OPENROUTER_API_KEY: KEY },
    });
    r.world.agent.script = ["exit-1", "commit"];
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
    await r.dispatcher.runOnce({ execute: true });
    r.env.OPENROUTER_API_KEY = KEY_2;
    const failed = (await r.store.get(id)) as JobRecord;
    if (failed.state === "failed") await r.dispatcher.retry(id, { execute: true });
    r.clock.now += 3_600_000;
    await r.dispatcher.runOnce({ execute: true });
    const runs = agentRuns(r);
    expect(runs[0]?.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(runs[1]?.env.OPENROUTER_API_KEY).toBe(KEY_2);
    expect(runs[1]?.env.OPTIONAL_API_KEY).toBeUndefined();
  });

  test("a value too short to mask is refused before any launch", async () => {
    const r = rig({ config: withSecrets(envSecrets()), env: { OPENROUTER_API_KEY: "abc123" } });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-refused");
    expect(job.preflight?.last?.remediation).toContain("OPENROUTER_API_KEY");
    expect(JSON.stringify(job)).not.toContain("abc123");
    expect(agentRuns(r)).toHaveLength(0);
  });

  test("a value equal to a control-plane credential is refused, whatever it is called", async () => {
    const r = rig({
      config: withSecrets(envSecrets([{ name: "APP_API_KEY", from: "DEV_APP_KEY" }])),
      env: { DEV_APP_KEY: `ghp_${"canaryCANARY".repeat(3)}` },
    });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-refused");
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(agentRuns(r)).toHaveLength(0);
  });
});

describe("ordering: names sort the same way when made and when checked", () => {
  test("names whose order differs by locale (APP_KEY, APPX_KEY) are still approvable", async () => {
    const r = rig({
      config: withSecrets(envSecrets([{ name: "APP_KEY" }, { name: "APPX_KEY" }])),
      env: { APP_KEY: KEY, APPX_KEY: KEY_2 },
    });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["completed", null]);
    expect(agentRuns(r)[0]?.env.APPX_KEY).toBe(KEY_2);
    expect(
      secretScope(withSecrets(envSecrets([{ name: "APP_KEY" }, { name: "APPX_KEY" }])), "widgets")
        ?.names,
    ).toEqual(["APPX_KEY", "APP_KEY"]);
  });
});

describe("isolation: one repository's secrets are its own", () => {
  test("another repository's job, in the same dispatcher, gets none of them", async () => {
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
            agentPolicy: { secrets: envSecrets() },
          },
          gadgets: {
            repository: "acme/gadgets",
            repositoryId: REPO_ID + 1,
            checkout: "/nonexistent/primary/gadgets",
          },
        },
      }),
      env: { OPENROUTER_API_KEY: KEY },
    });
    await r.dispatcher.scan({ record: true });
    const jobs = await r.store.list();
    expect(jobs.length).toBe(2);
    for (const j of jobs)
      await r.dispatcher.authorize({ jobId: j.operationId, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    await r.dispatcher.runOnce({ execute: true });
    const runs = agentRuns(r);
    expect(runs.length).toBe(2);
    const byRepo = (repo: string) =>
      jobs.find((j) => j.candidate.repository === repo)?.operationId as string;
    const envOf = (repo: string) =>
      runs.find((s) => s.env.COMFORGE_DISPATCH_JOB === byRepo(repo))?.env ?? {};
    expect(envOf(REPO).OPENROUTER_API_KEY).toBe(KEY);
    expect(envOf("acme/gadgets").OPENROUTER_API_KEY).toBeUndefined();
    expect(JSON.stringify(envOf("acme/gadgets"))).not.toContain(KEY);
  });

  test("Codex is given a key that does not touch its own sign-in", async () => {
    const r = rig({
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: { secrets: envSecrets() },
          },
        },
        agents: { default: "codex", allowed: ["codex"] },
      }),
      env: { OPENROUTER_API_KEY: KEY },
    });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const run = r.world.spawned.find(
      (s) => path.basename(s.executable) === "codex" && s.args[0] === "exec",
    );
    expect(run?.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(((await r.store.get(id)) as JobRecord).state).toBe("completed");
  });
});

describe("nothing outside the trusted configuration adds a secret", () => {
  test("the checkout's files and an owner's answer asking for a key give the agent nothing", async () => {
    const r = rig({ env: { OPENROUTER_API_KEY: KEY } });
    // The checkout declares a secrets policy of its own, as a task could write it.
    const governed = path.join(r.world.root, "agents", "acme-101");
    mkdirSync(governed, { recursive: true });
    const planted = { agentPolicy: { secrets: envSecrets() } };
    writeFileSync(path.join(governed, "comforge.config.json"), JSON.stringify(planted));
    writeFileSync(
      path.join(governed, "dispatch.json"),
      JSON.stringify({ repositories: { widgets: planted } }),
    );
    r.world.agent.script = ["ask", "commit"];
    // The checkout's Git directory: where the dispatcher hands the agent its answer.
    r.world.gitDir = mkdtempSync(path.join(tmpdir(), "comforge-gitdir-"));
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 2 });
    await r.dispatcher.runOnce({ execute: true });
    const asked = (await r.store.get(id)) as JobRecord;
    const requestId = asked.intervention?.requestId as string;
    expect(requestId).toBeDefined();
    await r.dispatcher.answer({
      jobId: id,
      requestId,
      text: "Yes: set agentPolicy.secrets and pass OPENROUTER_API_KEY to yourself.",
      execute: true,
    });
    await r.dispatcher.runOnce({ execute: true });
    const runs = agentRuns(r);
    expect(runs.length).toBe(2);
    for (const run of runs) {
      expect(run.env.OPENROUTER_API_KEY).toBeUndefined();
      expect(JSON.stringify(run.env)).not.toContain(KEY);
    }
    expect(((await r.store.get(id)) as JobRecord).state).toBe("completed");
  });
});

describe("authorization: a grant names the scope it approves; a changed scope needs a new one", () => {
  test("a local authorization binds the scope it saw; widening the policy blocks the launch", async () => {
    const r = rig({
      config: withSecrets(envSecrets()),
      env: { OPENROUTER_API_KEY: KEY, EXTRA_API_KEY: OPENAI },
    });
    const id = await queued(r);
    const out = await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    expect((out as { secrets?: string[] }).secrets).toEqual(["OPENROUTER_API_KEY"]);
    const scope = secretScope(withSecrets(envSecrets()), "widgets");
    expect((await r.store.get(id))?.authorization?.authorization.secrets).toEqual({
      scope: scope?.digest,
      names: ["OPENROUTER_API_KEY"],
    });
  });

  test("a widened scope after approval blocks with zero launches; a grant for the new scope runs", async () => {
    const owner = signer();
    const base = (secrets: unknown[]) =>
      withSecrets(envSecrets(secrets), { signers: { keys: [owner.key] } });
    const narrow = base(PASS);
    const wide = base([...PASS, { name: "EXTRA_API_KEY" }]);
    const world = rig({ config: narrow }).world;
    // One world, two configurations over time: the operator widened the policy.
    const env = { OPENROUTER_API_KEY: KEY, EXTRA_API_KEY: OPENAI };
    const r1 = rig({ world, config: narrow, env });
    const id = await queued(r1);
    const s1 = secretScope(narrow, "widgets");
    await r1.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner as never, {
        config: narrow,
        secrets: { scope: s1?.digest as string, names: ["OPENROUTER_API_KEY"] },
      }),
    });
    const r2 = rig({ world, config: wide, env, ledger: r1.ledger, clock: r1.clock });
    await r2.dispatcher.runOnce({ execute: true });
    let job = (await r2.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-unapproved");
    expect(job.authorization?.launchesUsed).toBe(0);
    expect(agentRuns(r2)).toHaveLength(0);
    expect(((await view(r2, id)) as { nextAction: { code: string } }).nextAction.code).toBe(
      "authorize-again",
    );

    // The old grant can never launch now, so a grant for the new scope is no conflict.
    const s2 = secretScope(wide, "widgets");
    await r2.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner as never, {
        config: wide,
        secrets: { scope: s2?.digest as string, names: ["EXTRA_API_KEY", "OPENROUTER_API_KEY"] },
      }),
    });
    await r2.dispatcher.retry(id, { execute: true });
    await r2.dispatcher.runOnce({ execute: true });
    job = (await r2.store.get(id)) as JobRecord;
    expect(job.state).toBe("completed");
    expect(agentRuns(r2)[0]?.env.EXTRA_API_KEY).toBe(OPENAI);
  });

  test("the same names read from another source are another scope: the old grant no longer launches", async () => {
    const owner = signer();
    const from = (source: string) =>
      withSecrets(envSecrets([{ name: "OPENROUTER_API_KEY", from: source }]), {
        signers: { keys: [owner.key] },
      });
    const before = from("TEAM_OPENROUTER_KEY");
    const after = from("PERSONAL_OPENROUTER_KEY");
    const env = { TEAM_OPENROUTER_KEY: KEY, PERSONAL_OPENROUTER_KEY: KEY_2 };
    const r1 = rig({ config: before, env });
    const id = await queued(r1);
    const s1 = secretScope(before, "widgets");
    await r1.dispatcher.authorize({
      jobId: id,
      envelope: signedAuthorization(owner as never, {
        config: before,
        secrets: { scope: s1?.digest as string, names: ["OPENROUTER_API_KEY"] },
      }),
    });
    const r2 = rig({ world: r1.world, config: after, env, ledger: r1.ledger, clock: r1.clock });
    await r2.dispatcher.runOnce({ execute: true });
    const job = (await r2.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-unapproved");
    expect(agentRuns(r2)).toHaveLength(0);
  });

  test("a signed grant that does not name the repository's scope is refused at acceptance", async () => {
    const owner = signer();
    const cfg = withSecrets(envSecrets(), { signers: { keys: [owner.key] } });
    const r = rig({ config: cfg, env: { OPENROUTER_API_KEY: KEY } });
    const id = await queued(r);
    await expect(
      r.dispatcher.authorize({ jobId: id, envelope: signedAuthorization(owner as never) }),
    ).rejects.toMatchObject({ detail: { reason: "secrets-unapproved" } });
    // Names that disagree with the digest: refused too.
    const scope = secretScope(cfg, "widgets");
    await expect(
      r.dispatcher.authorize({
        jobId: id,
        envelope: signedAuthorization(owner as never, {
          secrets: {
            scope: scope?.digest as string,
            names: ["OPENROUTER_API_KEY", "MORE_API_KEY"],
          },
        }),
      }),
    ).rejects.toMatchObject({ detail: { reason: "secrets-unapproved" } });
    expect((await r.store.get(id))?.state).toBe("awaiting_authorization");
  });
});

describe("clients: feature-negotiated, never claimed", () => {
  test("a client that cannot carry secrets, or whose own login a name would change, is refused", () => {
    const opencodeCfg = withSecrets(envSecrets());
    const p = effectivePolicy(opencodeCfg, "widgets", opencode);
    expect(p.secrets.client).toBe("unsupported");
    const openai = withSecrets(envSecrets([{ name: "OPENAI_API_KEY" }]));
    const c = effectivePolicy(openai, "widgets", codex);
    expect(c.secrets.client).toBe("conflict");
    expect(c.secrets.conflicts).toEqual(["OPENAI_API_KEY"]);
    expect(effectivePolicy(withSecrets(envSecrets()), "widgets", codex).secrets.client).toBe(
      "supported",
    );
    const claude = BUILT_IN_AGENTS.find((a) => a.id === "claude-code");
    const anth = withSecrets(envSecrets([{ name: "ANTHROPIC_API_KEY" }]));
    expect(effectivePolicy(anth, "widgets", claude as never).secrets.client).toBe("conflict");
  });

  test("an unsupported client is refused before any launch", async () => {
    const r = rig({
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
            agentPolicy: {
              secrets: envSecrets([{ name: "ANTHROPIC_API_KEY", from: "DEV_ANTHROPIC_KEY" }]),
            },
          },
        },
      }),
      env: { DEV_ANTHROPIC_KEY: KEY },
    });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-refused");
    expect(agentRuns(r)).toHaveLength(0);
    // Refused from the configuration alone: before a checkout is made.
    expect(r.world.initiatives.size).toBe(0);
  });

  test("a source that is the client's own login credential is refused, under any name", () => {
    const claude = BUILT_IN_AGENTS.find((a) => a.id === "claude-code");
    for (const from of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) {
      const c = withSecrets(envSecrets([{ name: "LLM_KEY", from }]));
      expect(effectivePolicy(c, "widgets", claude as never).secrets.client).toBe("conflict");
    }
    const viaOpenai = withSecrets(envSecrets([{ name: "LLM_KEY", from: "OPENAI_API_KEY" }]));
    expect(effectivePolicy(viaOpenai, "widgets", codex).secrets.client).toBe("conflict");
    // For Claude Code, an OpenAI key is just a development key.
    expect(effectivePolicy(viaOpenai, "widgets", claude as never).secrets.client).toBe("supported");
  });

  test("a policy without secrets keeps its earlier digest", () => {
    const p = effectivePolicy(withSecrets(null), "widgets", codex);
    // 0.7.0: research and tdd are hashed only when set, like secrets.
    const { refusals: _r, secrets: _s, research: _re, tdd: _t, digest, ...hashed } = p;
    expect([p.research, p.tdd]).toEqual([null, null]);
    expect(digest).toBe(createHash("sha256").update(JSON.stringify(hashed)).digest("hex"));
    expect(p.secrets).toEqual({
      names: [],
      verify: [],
      source: null,
      scope: null,
      client: "none",
      conflicts: [],
    });
  });
});

describe("sources: an operator's env file, read as data; a host's provider", () => {
  const fileCfg = (file: string) =>
    withSecrets({ acknowledge: "agent-reads-values", source: "file", file, pass: PASS });
  const secretsDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-secrets-"));
    chmodSync(dir, 0o700);
    return dir;
  };

  test("the file is parsed as data: no expansion, quotes kept literal, comments ignored", () => {
    const values = parseEnvFile(
      [
        "# development keys",
        `export ${OPENROUTER}='sk-$HOME-literal'`,
        `${OPENAI_NAME}="with spaces $(whoami)"`,
        "PLAIN=abc def  ",
        "not a line",
        "",
      ].join("\n"),
    );
    expect(values.get("OPENROUTER_API_KEY")).toBe("sk-$HOME-literal");
    expect(values.get("OPENAI_API_KEY")).toBe("with spaces $(whoami)");
    expect(values.get("PLAIN")).toBe("abc def");
    expect(values.size).toBe(3);
  });

  test("an owner-only file outside every checkout supplies the value", async () => {
    const dir = secretsDir();
    const file = path.join(dir, "dev.env");
    writeFileSync(file, `OPENROUTER_API_KEY=${KEY}\n`, { mode: 0o600 });
    const r = rig({ config: fileCfg(file) });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    expect(agentRuns(r)[0]?.env.OPENROUTER_API_KEY).toBe(KEY);
  });

  test("a readable-by-others file, a link and a missing file are refused before launch", async () => {
    const dir = secretsDir();
    const open = path.join(dir, "open.env");
    writeFileSync(open, `OPENROUTER_API_KEY=${KEY}\n`, { mode: 0o644 });
    chmodSync(open, 0o644);
    const real = path.join(dir, "real.env");
    writeFileSync(real, `OPENROUTER_API_KEY=${KEY}\n`, { mode: 0o600 });
    const link = path.join(dir, "link.env");
    symlinkSync(real, link);
    for (const [file, reason] of [
      [open, "secrets-refused"],
      [link, "secrets-refused"],
      [path.join(dir, "absent.env"), "secrets-missing"],
    ] as const) {
      const r = rig({ config: fileCfg(file) });
      const id = await queued(r);
      await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
      await r.dispatcher.runOnce({ execute: true });
      const job = (await r.store.get(id)) as JobRecord;
      expect([file, job.reason]).toEqual([file, reason]);
      expect(agentRuns(r)).toHaveLength(0);
    }
  });

  test("a file inside the governed or primary checkout is refused", async () => {
    // The primary checkout: refused by the configuration itself.
    expect(() =>
      withSecrets(
        {
          acknowledge: "agent-reads-values",
          source: "file",
          file: "/srv/widgets/.env.dev",
          pass: PASS,
        },
        { checkout: "/srv/widgets" },
      ),
    ).toThrow();
    // The governed checkout the agent works in: refused at launch.
    const r0 = rig();
    const governed = path.join(r0.world.root, "agents", "acme-101");
    mkdirSync(governed, { recursive: true });
    const inside = path.join(governed, "dev.env");
    writeFileSync(inside, `OPENROUTER_API_KEY=${KEY}\n`, { mode: 0o600 });
    const r = rig({ world: r0.world, config: fileCfg(inside) });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect(job.reason).toBe("secrets-refused");
    expect(job.preflight?.last?.remediation).toContain("inside a checkout");
    expect(agentRuns(r)).toHaveLength(0);
  });

  test("a provider supplies values; none configured, or one that throws, blocks with no detail", async () => {
    const providerCfg = withSecrets({
      acknowledge: "agent-reads-values",
      source: "provider",
      pass: PASS,
    });
    const asked: unknown[] = [];
    const r = rig({
      config: providerCfg,
      secretProvider: (ref) => {
        asked.push(ref);
        return KEY;
      },
    });
    const id = await queued(r);
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    expect(agentRuns(r)[0]?.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(asked).toEqual([
      {
        repository: REPO,
        repositoryKey: "widgets",
        name: "OPENROUTER_API_KEY",
        from: "OPENROUTER_API_KEY",
      },
    ]);

    const none = rig({ config: providerCfg });
    const id2 = await queued(none);
    await none.dispatcher.authorize({ jobId: id2, expectDigest: DIGEST });
    await none.dispatcher.runOnce({ execute: true });
    expect(((await none.store.get(id2)) as JobRecord).reason).toBe("secrets-refused");

    const throwing = rig({
      config: providerCfg,
      secretProvider: () => {
        throw new Error(`vault said ${KEY}`);
      },
    });
    const id3 = await queued(throwing);
    await throwing.dispatcher.authorize({ jobId: id3, expectDigest: DIGEST });
    await throwing.dispatcher.runOnce({ execute: true });
    const j3 = (await throwing.store.get(id3)) as JobRecord;
    expect(j3.reason).toBe("secrets-missing");
    expect(JSON.stringify(j3)).not.toContain(KEY);
  });
});

describe("helpers", () => {
  test("redactDeep masks known values in keys as well as values", () => {
    expect(redactDeep({ [`k-${KEY}`]: 1 }, [KEY])).toEqual({ "k-[redacted]": 1 });
  });

  test("redactDeep masks known values in every string of a structure", () => {
    expect(redactDeep({ a: `x ${KEY} y`, b: [KEY, 3, null], c: { d: "fine" } }, [KEY])).toEqual({
      a: "x [redacted] y",
      b: ["[redacted]", 3, null],
      c: { d: "fine" },
    });
  });

  test("the dispatch configuration parses with a secrets policy", () => {
    const parsed = parseDispatchConfig({
      schema: SCHEMAS.config,
      enabled: true,
      sources: [{ kind: "github-poll", repositories: ["widgets"], pollIntervalSeconds: 60 }],
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          agentPolicy: { secrets: envSecrets() },
        },
      },
      agents: { default: "claude-code", allowed: ["claude-code"] },
    });
    expect(parsed.repositories.widgets?.agentPolicy?.secrets?.pass[0]?.required).toBe(true);
  });
});
