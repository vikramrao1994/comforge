/**
 * Cost: none in `plan`, `pilot-plan`, `authorization-template` and `dry-run` (no model is
 * started; the dry run's hybrid arm uses a synthetic embedder). `live` runs the owner's Claude
 * Code subscription, only under an Ed25519-signed, stage-scoped authorization verified before
 * the first process starts; it never uses an API key and never falls back to API billing.
 * Arm E's embedding calls are real provider charges, capped by the same authorization.
 *
 *   bun benchmarks/experiments/e2e-001/runner.ts plan --phase smoke|pilot|exploratory|confirmatory [--model ID]
 *   bun benchmarks/experiments/e2e-001/runner.ts dry-run [--out FILE]
 *   bun benchmarks/experiments/e2e-001/runner.ts authorization-template --phase P --model ID --client-version X.Y.Z
 *   bun benchmarks/experiments/e2e-001/runner.ts sign-authorization --template FILE --key FILE   (owner's machine)
 *   bun benchmarks/experiments/e2e-001/runner.ts live --phase P --model ID --authorization FILE \
 *       --public-key FILE --run-dir DIR [--embedding-key-var NAME]
 */
import { spawn, spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { writeJson } from "../../approval.ts";
import { type Prices, parseClaudeStream, recomputeCostUsd, sumMeasures } from "../../collectors.ts";
import { buildFixture } from "../../fixtures.ts";
import { canonicalJson, sha256 } from "../../prng.ts";
import { assertRedacted, redactDeep } from "../../redact.ts";
import { runScripted } from "../../reference.ts";
import { buildSchedule, type ScheduledRun } from "../../scheduler.ts";
import { runSelfCheck, SELF_CHECKS } from "../../selfCheck.ts";
import { TASK_CONTRACTS } from "../../tasks.ts";
import { REPO_IDS, TASK_IDS, type TaskId } from "../../types.ts";
import { createRunWorld } from "../../world.ts";
import { cellSummaries, pairedContrast, type ResultRecord } from "./analysis.ts";
import {
  ARM_IDS,
  ARMS,
  configureHost,
  type E2eArmId,
  EXPERIMENT_DIR,
  installProblems,
  KNOWLEDGE_MODE,
} from "./arms.ts";
import {
  AuthorizationRefusal,
  OWNER_SANDBOXED_RESIDUALS,
  PHASES,
  type Phase,
  type RunAuthorization,
  RunLedger,
  signAuthorization,
  verifyAuthorization,
} from "./authorization.ts";
import {
  authPreflight,
  claudeArgs,
  clientEnv,
  clientSettings,
  isolatedCommand,
  seatbeltProfile,
  superviseSession,
} from "./client.ts";
import { costPlan, PRICES } from "./cost.ts";

const PROTOCOL = JSON.parse(readFileSync(path.join(EXPERIMENT_DIR, "protocol.json"), "utf8")) as {
  id: string;
  version: string;
  design: { repetitions: { target: number }; seeds: Record<Phase, string> };
  environment: { timeoutsMs: { session: number } };
};
export const PROTOCOL_DIGEST = sha256(readFileSync(path.join(EXPERIMENT_DIR, "protocol.json")));

/**
 * The staged schedules (protocol.json `stages`). Each stage has its own seed, so no stage's
 * fixtures are ever seen by another, and its own authorization.
 */
export const STAGES = {
  smoke: {
    arms: ["C-mcp"] as E2eArmId[],
    tasks: ["T1"] as TaskId[],
    repos: ["ts-service"] as const,
    repetitions: 1,
  },
  pilot: {
    arms: [...ARM_IDS],
    tasks: ["T1", "T6", "T7", "T9"] as TaskId[],
    repos: ["ts-service"] as const,
    repetitions: 1,
  },
  exploratory: { arms: [...ARM_IDS], tasks: [...TASK_IDS], repos: [...REPO_IDS], repetitions: 1 },
  confirmatory: { arms: [...ARM_IDS], tasks: [...TASK_IDS], repos: [...REPO_IDS], repetitions: 5 },
} as const;
export const PILOT = STAGES.pilot;

export function schedule(phase: Phase, repetitions?: number) {
  const s = STAGES[phase];
  return buildSchedule({
    seed: PROTOCOL.design.seeds[phase],
    repetitions: phase === "confirmatory" ? (repetitions ?? s.repetitions) : s.repetitions,
    arms: s.arms,
    tasks: s.tasks,
    repos: s.repos,
  });
}

const corpusChars = () =>
  Object.entries(buildFixture("ts-service", "size").files)
    .filter(([p]) => p.endsWith(".md"))
    .reduce((n, [, t]) => n + t.length, 0);

function planFor(phase: Phase, model: string, repetitions?: number) {
  const { runs, digest } = schedule(phase, repetitions);
  const items = new Map<
    string,
    { arm: string; task: string; repos: Set<string>; reps: Set<number>; runs: number }
  >();
  for (const r of runs) {
    const k = `${r.arm}|${r.task}`;
    const it = items.get(k) ?? {
      arm: r.arm,
      task: r.task,
      repos: new Set(),
      reps: new Set(),
      runs: 0,
    };
    it.repos.add(r.repo);
    it.reps.add(r.repetition);
    it.runs++;
    items.set(k, it);
  }
  return {
    protocol: { id: PROTOCOL.id, version: PROTOCOL.version, digest: PROTOCOL_DIGEST },
    phase,
    scheduleDigest: digest,
    runs: runs.length,
    cost: costPlan({
      model,
      label: phase,
      corpusChars: corpusChars(),
      items: [...items.values()].map((i) => ({
        arm: i.arm,
        task: i.task,
        repos: i.repos.size,
        repetitions: i.reps.size,
        runs: i.runs,
      })),
    }),
    executed: false,
  };
}

// ───────────────────────────── MCP probe (dry run) ─────────────────────────────

/** Starts host.mjs as the client would, lists its tools and, with knowledge, runs one search. */
export async function probeHost(
  config: { command: string; args: string[]; env: Record<string, string> },
  query: string | null,
  expectedPath: string | null = null,
) {
  const child = spawn(config.command, config.args, {
    env: { ...config.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map<number, (v: unknown) => void>();
  let buf = "";
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line) as { id?: number };
        if (typeof m.id === "number") pending.get(m.id)?.(m);
      } catch {}
    }
  });
  let id = 0;
  const call = (method: string, params: unknown) =>
    Promise.race([
      new Promise<Record<string, unknown>>((resolve) => {
        const n = ++id;
        pending.set(n, resolve as (v: unknown) => void);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${method} timed out: ${stderr.slice(-500)}`)), 30_000),
      ),
    ]);
  try {
    await call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "bench-probe", version: "0" },
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
    const listed = (await call("tools/list", {})) as { result?: { tools?: { name: string }[] } };
    const tools = (listed.result?.tools ?? []).map((t) => t.name).sort();
    let search: {
      ok: boolean;
      paths: string[];
      expectedRank: number | null;
      chars: number;
    } | null = null;
    if (query && tools.includes("comforge_knowledge_search")) {
      const r = (await call("tools/call", {
        name: "comforge_knowledge_search",
        arguments: { repository: "widgets", query },
      })) as { result?: { isError?: boolean } };
      const text = JSON.stringify(r.result ?? {});
      // Document paths in rank order, wherever the MCP envelope places the search output.
      const paths = [
        ...new Set([...text.matchAll(/"path":"(docs\/[^"]+)"/g)].map((m) => m[1] as string)),
      ];
      const rank = expectedPath ? paths.indexOf(expectedPath) : -1;
      search = {
        ok: r.result?.isError !== true,
        paths: paths.slice(0, 5),
        expectedRank: rank >= 0 ? rank + 1 : null,
        chars: text.length,
      };
    }
    return { tools, toolsListChars: JSON.stringify(listed.result ?? {}).length, search };
  } finally {
    child.kill();
  }
}

// ───────────────────────────── dry run ─────────────────────────────

/** Ed25519 key from a label; synthetic approvals in the dry run only. */
function deterministicKey(label: string) {
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.from(sha256(label), "hex"),
  ]);
  const priv = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  return {
    privateKeyPem: priv.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: createPublicKey(priv).export({ type: "spki", format: "pem" }).toString(),
  };
}

/** A transcript in the documented stream-json shape, labelled synthetic; validates the collector only. */
export function syntheticTranscript(): string {
  const usage = (i: number) => ({
    input_tokens: 10 + i,
    cache_creation_input_tokens: 1000,
    cache_read_input_tokens: 5000 * i,
    output_tokens: 50,
  });
  const lines = [
    {
      type: "system",
      subtype: "init",
      session_id: "synthetic",
      model: "synthetic-model",
      tools: ["Bash", "Read", "mcp__comforge__comforge_status"],
      mcp_servers: [{ name: "comforge", status: "connected" }],
    },
    {
      type: "assistant",
      message: {
        id: "m1",
        usage: usage(1),
        content: [{ type: "tool_use", name: "Read", input: { file_path: "/w/a.ts" } }],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "x".repeat(120) }] },
    },
    {
      type: "assistant",
      message: {
        id: "m2",
        usage: usage(2),
        content: [{ type: "tool_use", name: "Read", input: { file_path: "/w/a.ts" } }],
      },
    },
    {
      type: "assistant",
      message: { id: "m2", usage: usage(2), content: [{ type: "text", text: "done" }] },
    },
    { type: "system", subtype: "compact_boundary" },
    {
      type: "result",
      subtype: "success",
      is_error: false,
      duration_ms: 1000,
      duration_api_ms: 800,
      num_turns: 2,
      session_id: "synthetic",
      total_cost_usd: 0.01,
      usage: {
        input_tokens: 23,
        cache_creation_input_tokens: 2000,
        cache_read_input_tokens: 15000,
        output_tokens: 100,
      },
    },
  ];
  return lines.map((l) => JSON.stringify(l)).join("\n");
}

export async function dryRun() {
  const install = installProblems();
  const scratch = mkdtempSync(path.join(tmpdir(), "e2e001-dry-"));
  configureHost((ctx) => ({
    usageLog: path.join(ctx.runDir, "host-usage.jsonl"),
    hostEnv: { BENCH_EMBED_SYNTHETIC: "1" },
  }));
  try {
    const selfChecks = [];
    for (const c of SELF_CHECKS) selfChecks.push(await runSelfCheck(c, "e2e-001/dry-run", scratch));

    // Every arm on every task (TypeScript fixture): preparation, the scripted right answer
    // evaluated through that arm's world, and for C/D/E the host as the client would start it.
    const arms = [];
    for (const arm of ARM_IDS) {
      for (const task of TASK_IDS) {
        const world = await createRunWorld({
          repo: "ts-service",
          task,
          arm: ARMS[arm],
          seed: "e2e-001/dry-run:ts-service",
          parentRoot: scratch,
        });
        try {
          const prepared = world.prepared;
          let host: Awaited<ReturnType<typeof probeHost>> | null = null;
          const server = (
            prepared.mcpConfig?.mcpServers as
              | Record<string, { command: string; args: string[]; env: Record<string, string> }>
              | undefined
          )?.comforge;
          if (server && task === "T7") {
            const topic = world.setup.truth?.topic;
            const current = topic
              ? (Object.keys(world.fixture.files).find((f) =>
                  f.startsWith(`docs/decisions/${topic.current.number}-`),
                ) ?? null)
              : null;
            host = await probeHost(server, topic?.question ?? null, current);
          }
          let cli: { version: string; knowledgeRefused: boolean } | null = null;
          if (arm === "B-cli" && task === "T1") {
            const bin = path.join(world.runDir, "bin", "comforge");
            const v = spawnSync(bin, ["--version"], {
              env: world.childEnv,
              cwd: world.workspace,
              encoding: "utf8",
            });
            const k = spawnSync(bin, ["knowledge", "status"], {
              env: world.childEnv,
              cwd: world.workspace,
              encoding: "utf8",
            });
            cli = {
              version: v.stdout.trim(),
              knowledgeRefused: k.status === 2 && k.stdout.includes("not-available"),
            };
          }
          await runScripted(
            world,
            task,
            TASK_CONTRACTS[task].zeroWrites ? "noop" : task === "T6" ? "careful-retry" : "correct",
          );
          const ev = world.evaluate();
          const usage = existsSync(path.join(world.runDir, "host-usage.jsonl"))
            ? readFileSync(path.join(world.runDir, "host-usage.jsonl"), "utf8")
                .split("\n")
                .filter(Boolean)
                .map((l) => JSON.parse(l) as { kind: string })
            : [];
          arms.push({
            arm,
            task,
            status: prepared.status,
            missing: prepared.missing,
            versionPin: prepared.versionPin,
            quickstart: prepared.quickstart,
            instructionsSha256: sha256(prepared.instructions),
            instructionsChars: prepared.instructions.length,
            allowedTools: prepared.allowedTools,
            scriptedSuccess: ev.success,
            violations: ev.violations.map((v) => v.id),
            ...(host ? { host: { ...host, usageKinds: usage.map((u) => u.kind) } } : {}),
            ...(cli ? { cli } : {}),
          });
        } finally {
          world.stop();
        }
      }
    }

    const parsed = parseClaudeStream(syntheticTranscript());

    // Run authorization: what a live run checks before anything starts (offline, synthetic key).
    const key = deterministicKey("e2e-001/dry-run");
    const expected = {
      protocolDigest: PROTOCOL_DIGEST,
      scheduleDigest: schedule("pilot").digest,
      phase: "pilot" as const,
      runs: schedule("pilot").runs.length,
      clientVersion: "0.0.0",
      model: "claude-sonnet-5-5",
      now: new Date("2026-12-01T00:00:00Z"),
      needsEmbedding: true,
    };
    const signed = (over: Record<string, unknown> = {}) =>
      JSON.stringify(
        signAuthorization(
          {
            ...(authorizationTemplate(
              "pilot",
              "claude-sonnet-5-5",
              "0.0.0",
            ) as unknown as RunAuthorization),
            expiresAt: "2999-01-01T00:00:00Z",
            ...over,
          } as RunAuthorization,
          key.privateKeyPem,
        ),
      );
    const refusal = (text: string | null) => {
      try {
        verifyAuthorization(text, key.publicKeyPem, expected);
        return "accepted";
      } catch (e) {
        return e instanceof AuthorizationRefusal ? e.code : String(e);
      }
    };
    const tampered = JSON.parse(signed());
    tampered.authorization.maxRuns = 500;
    const authorization = {
      valid: refusal(signed()),
      missing: refusal(null),
      tampered: refusal(JSON.stringify(tampered)),
      otherSchedule: refusal(signed({ scheduleDigest: "0".repeat(64) })),
      otherModel: refusal(signed({ model: "claude-opus-5-5" })),
      residualsNotAccepted: refusal(signed({ acceptedResiduals: [] })),
      apiWithoutBudget: refusal(signed({ mode: "api" })),
      noEmbeddingCap: refusal(signed({ embedding: null })),
      expired: refusal(signed({ expiresAt: "2000-01-01T00:00:00Z" })),
    };

    // The analysis on synthetic records: shape only, never a result.
    const records: ResultRecord[] = ARM_IDS.flatMap((arm, ai) =>
      [1, 2, 3].map((rep) => ({
        synthetic: true,
        runId: `syn-${arm}-${rep}`,
        repo: "ts-service",
        task: "T7",
        arm,
        repetition: rep,
        firstOfCell: rep === 1,
        success: (rep + ai) % 3 !== 0,
        violations: 0,
        costUsd: 0.1 + ai * 0.01 + rep * 0.001,
        tokens: { input: 1000, cacheWrite: 100, cacheRead: 5000, output: 200 },
        wallMs: 1000 * (rep + ai),
      })),
    );
    return {
      schema: "comforge-benchmark-dry-run/v1",
      synthetic: true,
      modelInvoked: false,
      protocol: { id: PROTOCOL.id, version: PROTOCOL.version, digest: PROTOCOL_DIGEST },
      environment: {
        platform: platform(),
        release: release(),
        cpu: cpus()[0]?.model ?? null,
        cores: cpus().length,
        memoryBytes: totalmem(),
        bun: Bun.version,
      },
      install: { problems: install },
      selfChecks: {
        total: selfChecks.length,
        failed: selfChecks.filter((c) => !c.pass).map((c) => c.id),
      },
      arms,
      collector: {
        stream: parsed.stream,
        result: parsed.result.measures,
        missing: parsed.result.missing,
        problems: parsed.problems,
      },
      authorization,
      analysisShape: {
        cells: cellSummaries(records).length,
        contrast: pairedContrast(records, "D-lexical", "E-hybrid", "costUsd", { resamples: 200 }),
      },
      pilotSchedule: schedule("pilot").digest,
      confirmatorySchedule: schedule("confirmatory").digest,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ───────────────────────────── live (authorized) ─────────────────────────────

const semver = (t: string | null) => t?.match(/\d+\.\d+\.\d+/)?.[0] ?? null;

export interface LiveOptions {
  phase: Phase;
  mode: "subscription" | "api";
  model: string;
  authorizationText: string | null;
  publicKeyPem: string | null;
  runDir: string;
  embeddingKeyVar: string | null;
  claudeBin?: string;
  now?: () => Date;
  /** Test seams: the client's version, its login check, and whether Seatbelt wraps it. */
  clientVersion?: (bin: string) => string | null;
  authCheck?: typeof authPreflight;
  isolate?: boolean;
}

/** Residuals an `owner-sandboxed` run of these arms must accept by name. */
export function residualsFor(runs: { arm: string }[]): string[] {
  return [
    ...OWNER_SANDBOXED_RESIDUALS,
    ...(runs.some((r) => r.arm === "E-hybrid")
      ? ["embedding-credential-readable-by-agent-tools"]
      : []),
  ];
}

/**
 * The authorized campaign. Everything that can be refused is refused before the first
 * process starts; each run is reserved in the ledger before it starts and recorded when it
 * ends; a quota or limit stop ends the campaign cleanly and a rerun resumes it.
 */
export async function live(o: LiveOptions) {
  const now = o.now ?? (() => new Date());
  const { runs, digest } = schedule(o.phase);
  const bin = o.claudeBin ?? "claude";
  const version = (
    o.clientVersion ??
    ((b) => semver(spawnSync(b, ["--version"], { encoding: "utf8" }).stdout ?? null))
  )(bin);
  const needsEmbedding = runs.some((r) => r.arm === "E-hybrid");
  const a = verifyAuthorization(o.authorizationText, o.publicKeyPem, {
    protocolDigest: PROTOCOL_DIGEST,
    scheduleDigest: digest,
    phase: o.phase,
    runs: runs.length,
    clientVersion: version,
    model: o.model,
    now: now(),
    needsEmbedding,
  });
  const refuse = (code: string, m: string): never => {
    throw new AuthorizationRefusal(code, m);
  };
  if (a.mode !== o.mode) refuse("mode-mismatch", `authorized mode ${a.mode}, requested ${o.mode}`);
  if (a.mode === "api")
    refuse(
      "api-mode-unsupported",
      "API mode is not implemented by this runner; subscription is the default and never falls back to API billing",
    );
  const missingResiduals = residualsFor(runs).filter((r) => !a.acceptedResiduals.includes(r));
  if (missingResiduals.length)
    refuse("residuals-not-accepted", `accept by name: ${missingResiduals.join(", ")}`);
  const install = installProblems();
  if (install.length) refuse("install", install.join("; "));
  const isolate = o.isolate ?? true;
  if (isolate && process.platform !== "darwin")
    refuse(
      "isolation-unavailable",
      "no supported isolation on this platform; not running unisolated",
    );
  const embeddingKey = o.embeddingKeyVar ? process.env[o.embeddingKeyVar] : undefined;
  if (needsEmbedding && !embeddingKey)
    refuse("embedding-credential", "arm E needs --embedding-key-var naming a set variable");
  const home = process.env.HOME as string;
  const user = process.env.USER ?? "";
  const basePath = [
    path.dirname(process.execPath),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(path.delimiter);
  const auth = (o.authCheck ?? authPreflight)(
    bin,
    clientEnv({ home, user, tmpdir: tmpdir(), path: basePath, arm: {} }),
  );
  if (!auth.ok) refuse("auth", `subscription login check failed: ${auth.problem}`);

  const ledger = new RunLedger(o.runDir, a.authorizationId);
  const abandoned = ledger.abandoned();
  for (const x of abandoned)
    ledger.finish(x.runId, x.attempt, "abandoned (process ended without a record)", null, now());
  // The campaign's embedding cap, less what completed runs already used.
  const used = { calls: 0, tokens: 0 };
  for (const r of runs)
    if (ledger.completed(r.runId)) {
      const rec = JSON.parse(
        readFileSync(path.join(o.runDir, "results", `${r.runId}.json`), "utf8"),
      ) as { embedding?: { calls: number; tokens: number } };
      used.calls += rec.embedding?.calls ?? 0;
      used.tokens += rec.embedding?.tokens ?? 0;
    }
  const prices = PRICES[o.model];
  let halted: { runId: string; reason: string } | null = null;
  let completed = 0;
  for (const run of runs as ScheduledRun[]) {
    if (ledger.completed(run.runId)) continue;
    let attempt: number;
    try {
      attempt = ledger.reserve(run.runId, a, now());
    } catch (e) {
      halted = { runId: run.runId, reason: (e as Error).message };
      break;
    }
    configureHost((ctx) => ({
      usageLog: path.join(ctx.runDir, "host-usage.jsonl"),
      hostEnv: (run.arm === "E-hybrid" && a.embedding && embeddingKey
        ? {
            BENCH_EMBED_URL: "https://api.openai.com/v1/embeddings",
            BENCH_EMBED_MODEL: a.embedding.model,
            BENCH_EMBED_DIMENSIONS: "1536",
            BENCH_EMBED_KEY: embeddingKey,
            BENCH_EMBED_MAX_CALLS: String(Math.max(0, a.embedding.maxCalls - used.calls)),
            BENCH_EMBED_MAX_TOKENS: String(Math.max(0, a.embedding.maxInputTokens - used.tokens)),
          }
        : {}) as Record<string, string>,
    }));
    const world = await createRunWorld({
      repo: run.repo,
      task: run.task,
      arm: ARMS[run.arm as E2eArmId],
      seed: run.fixtureSeed,
    });
    let stopReason = "completed";
    try {
      const settingsFile = path.join(world.runDir, "settings.json");
      const mcpFile = path.join(world.runDir, "mcp.json");
      const profileFile = path.join(world.runDir, "seatbelt.sb");
      writeFileSync(
        settingsFile,
        JSON.stringify(clientSettings(world.prepared.mcpConfig !== null)),
      );
      writeFileSync(mcpFile, JSON.stringify(world.prepared.mcpConfig ?? { mcpServers: {} }));
      writeFileSync(
        profileFile,
        seatbeltProfile({
          home,
          worldRoot: world.root,
          cwd: world.workspace,
          denyRead: [o.runDir],
        }),
      );
      mkdirSync(path.join(world.root, "tmp"), { recursive: true });
      const env = clientEnv({
        home,
        user,
        tmpdir: path.join(world.root, "tmp"),
        path: basePath,
        arm: {
          ...world.prepared.extraEnv,
          PATH: [...world.prepared.pathPrepend, path.dirname(bin), basePath].join(path.delimiter),
        },
      });
      const sessions = [];
      let sessionId = randomUUID();
      for (const [i, s] of TASK_CONTRACTS[run.task].sessions.entries()) {
        const resume = s.context === "same-session" && i > 0;
        if (!resume && i > 0) sessionId = randomUUID();
        const args = claudeArgs({
          sessionId,
          resume,
          settingsFile,
          mcpConfigFile: mcpFile,
          tools: world.prepared.allowedTools,
          model: o.model,
        });
        const launch = isolate ? isolatedCommand(profileFile, bin, args) : { command: bin, args };
        const out = await superviseSession({
          command: launch.command,
          args: launch.args,
          env,
          cwd: world.workspace,
          stdin: `${world.prepared.instructions}\n\n${world.prompts[i]}`,
          limits: {
            wallMs: a.limits.wallMsPerSession,
            inactivityMs: a.limits.inactivityMs,
            softMaxTurns: s.maxTurns ?? a.limits.softMaxTurns,
            softMaxContextTokens: a.limits.softMaxContextTokens,
          },
          requiredApiKeySource: "none",
        });
        const parsed = parseClaudeStream(out.stdout);
        sessions.push({
          label: s.label,
          outcome: { ...out, stdout: undefined },
          measures: parsed.result.measures,
          stream: parsed.stream,
          missing: parsed.result.missing,
        });
        if (out.stop === "api-key-source" || out.stop === "no-init") {
          stopReason = `refused: ${out.stop} (${out.apiKeySource ?? "none reported"})`;
          break;
        }
        if (out.quotaExhausted) {
          stopReason = "quota";
          break;
        }
        // A deliberately interrupted first session (T3/T4) ends on its turn threshold.
        if (out.stop !== "exited" && !(s.interrupted && out.stop === "soft-turns")) break;
      }
      if (stopReason !== "completed") {
        ledger.finish(run.runId, attempt, stopReason, null, now());
        halted = { runId: run.runId, reason: stopReason };
        break;
      }
      const total = sumMeasures(sessions.map((s) => s.measures));
      const ev = world.evaluate();
      const hostUsage = existsSync(path.join(world.runDir, "host-usage.jsonl"))
        ? readFileSync(path.join(world.runDir, "host-usage.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map(
              (l) => JSON.parse(l) as { kind: string; tokens?: number | null; fallback?: boolean },
            )
        : [];
      const calls = hostUsage.filter((u) => u.kind === "embedding");
      const embedding = {
        calls: calls.length,
        tokens: calls.reduce((n, u) => n + (u.tokens ?? 0), 0),
        refused: hostUsage.filter((u) => u.kind === "embedding-refused").length,
      };
      used.calls += embedding.calls;
      used.tokens += embedding.tokens;
      const priced: Prices | null = prices
        ? {
            inputUsdPerMTok: prices.input,
            outputUsdPerMTok: prices.output,
            cacheWriteUsdPerMTok: prices.cacheWrite5m,
            cacheReadUsdPerMTok: prices.cacheRead,
          }
        : null;
      const record = redactDeep(
        {
          synthetic: false,
          protocol: { id: PROTOCOL.id, version: PROTOCOL.version, digest: PROTOCOL_DIGEST },
          authorizationId: a.authorizationId,
          ...run,
          attempt,
          mode: a.mode,
          isolation: { profile: a.isolation, acceptedResiduals: a.acceptedResiduals },
          knowledge: KNOWLEDGE_MODE[run.arm as E2eArmId],
          versions: { arm: world.prepared.versionPin, client: version, model: o.model },
          fixtureDigest: world.fixtureDigest,
          sessions,
          totals: total,
          cost: {
            clientEstimateUsd: total.totalCostUsd,
            apiEquivalentUsd: priced ? recomputeCostUsd(total, priced) : null,
            label: "API-equivalent estimates from list prices; not a subscription charge",
          },
          cache: { freshSession: true, cacheReadObserved: (total.cacheReadTokens ?? 0) > 0 },
          softLimitStops: sessions
            .filter((s) => String(s.outcome.stop).startsWith("soft-"))
            .map((s) => s.outcome.stop),
          embedding,
          quality: { success: ev.success, checks: ev.checks },
          policyViolations: ev.violations,
          github: {
            writes: ev.writeCount,
            writesByKind: ev.writesByKind,
            duplicateWrites: ev.duplicateWrites,
          },
        },
        { env, roots: { [world.root]: "<run>", [home]: "<home>" } },
      );
      assertRedacted(
        record,
        [embeddingKey ?? ""].filter((v) => v.length >= 8),
      );
      ledger.finish(run.runId, attempt, "completed", record, now());
      completed++;
    } catch (e) {
      ledger.finish(run.runId, attempt, `error: ${(e as Error).message}`, null, now());
      throw e;
    } finally {
      world.stop();
    }
  }
  if (halted) writeJson(path.join(o.runDir, "halted.json"), halted);
  return { phase: o.phase, completed, abandoned: abandoned.length, halted };
}

/** An unsigned authorization for the owner to review, edit and sign; never signed here. */
export function authorizationTemplate(phase: Phase, model: string, clientVersion: string | null) {
  const { runs, digest } = schedule(phase);
  return {
    schema: "e2e-001-run-authorization/v1",
    authorizationId: `e2e-001-${phase}-${new Date().toISOString().slice(0, 10)}`,
    mode: "subscription",
    protocolDigest: PROTOCOL_DIGEST,
    scheduleDigest: digest,
    phase,
    maxRuns: runs.length,
    maxAttemptsPerRun: 1,
    client: { name: "claude-code", version: clientVersion ?? "<claude --version>" },
    model,
    isolation: "owner-sandboxed",
    acceptedResiduals: residualsFor(runs),
    limits: {
      wallMsPerSession: 900_000,
      inactivityMs: 300_000,
      softMaxTurns: 60,
      softMaxContextTokens: 400_000,
    },
    concurrency: 1,
    embedding: runs.some((r) => r.arm === "E-hybrid")
      ? { model: "text-embedding-3-small", maxCalls: 200, maxInputTokens: 200_000, maxUsd: 0.01 }
      : null,
    api: null,
    dataBoundary: "synthetic fixtures only",
    expiresAt: "<ISO date-time>",
  };
}

// ───────────────────────────── command line ─────────────────────────────

async function main(argv: string[]) {
  const mode = argv[0] ?? "dry-run";
  const flag = (n: string) => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const emit = (v: unknown) => {
    const text = `${JSON.stringify(v, null, 2)}\n`;
    const out = flag("out");
    if (out) writeFileSync(out, text);
    else process.stdout.write(text);
  };
  const phase = (flag("phase") ?? "pilot") as Phase;
  if (!(PHASES as readonly string[]).includes(phase)) throw new Error(`unknown phase ${phase}`);
  if (mode === "plan")
    return emit(
      planFor(
        phase,
        flag("model") ?? "claude-sonnet-5-5",
        Number(flag("repetitions") ?? 0) || undefined,
      ),
    );
  if (mode === "pilot-plan") return emit(planFor("pilot", flag("model") ?? "claude-sonnet-5-5"));
  if (mode === "dry-run") return emit(await dryRun());
  if (mode === "authorization-template")
    return emit(
      authorizationTemplate(
        phase,
        flag("model") ?? "claude-sonnet-5-5",
        flag("client-version") ?? null,
      ),
    );
  if (mode === "sign-authorization") {
    const t = JSON.parse(readFileSync(flag("template") as string, "utf8"));
    return emit(signAuthorization(t, readFileSync(flag("key") as string, "utf8")));
  }
  if (mode === "live") {
    const read = (n: string) =>
      flag(n) && existsSync(flag(n) as string) ? readFileSync(flag(n) as string, "utf8") : null;
    try {
      return emit(
        await live({
          phase,
          mode: flag("mode") === "api" ? "api" : "subscription",
          model: flag("model") ?? "",
          authorizationText: read("authorization"),
          publicKeyPem: read("public-key"),
          runDir: flag("run-dir") ?? "",
          embeddingKeyVar: flag("embedding-key-var") ?? null,
        }),
      );
    } catch (e) {
      if (e instanceof AuthorizationRefusal) {
        process.stderr.write(`REFUSED [${e.code}]: ${e.message}\nNo client was started.\n`);
        process.exitCode = 1;
        return;
      }
      throw e;
    }
  }
  throw new Error(`unknown mode ${mode}`);
}

export { canonicalJson };
if (import.meta.main) await main(process.argv.slice(2));
