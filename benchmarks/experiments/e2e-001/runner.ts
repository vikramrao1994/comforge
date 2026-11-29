/**
 * Cost: none in `plan`, `pilot-plan` and `dry-run` (no model is started; the dry run's hybrid
 * arm uses a synthetic embedder). `live` can spend money only through the library's LiveGate,
 * which needs an Ed25519-signed owner approval, and every live run books its cost before the
 * next one may start.
 *
 *   bun benchmarks/experiments/e2e-001/runner.ts plan [--model ID] [--repetitions N]
 *   bun benchmarks/experiments/e2e-001/runner.ts pilot-plan [--model ID]
 *   bun benchmarks/experiments/e2e-001/runner.ts dry-run [--out FILE]
 *   bun benchmarks/experiments/e2e-001/runner.ts live --phase pilot|confirmatory --model ID \
 *       --client-version X.Y.Z --approval FILE --public-key FILE --run-dir DIR [--embedding-key-var NAME]
 */
import { spawn, spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { type LiveGate, openGate, Refusal, signApproval, writeJson } from "../../approval.ts";
import { buildPackets, writeBlindedReview } from "../../blinding.ts";
import {
  bookedCostUsd,
  type Prices,
  parseClaudeStream,
  recomputeCostUsd,
  sumMeasures,
} from "../../collectors.ts";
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
import { costPlan, PRICES } from "./cost.ts";

const PROTOCOL = JSON.parse(readFileSync(path.join(EXPERIMENT_DIR, "protocol.json"), "utf8")) as {
  id: string;
  version: string;
  design: { repetitions: { target: number }; seeds: { pilot: string; confirmatory: string } };
  environment: { timeoutsMs: { session: number } };
};
export const PROTOCOL_DIGEST = sha256(readFileSync(path.join(EXPERIMENT_DIR, "protocol.json")));

/** The paid pilot: every arm on one repository and four tasks that exercise every arm's difference. */
export const PILOT = {
  repos: ["ts-service"] as const,
  tasks: ["T1", "T6", "T7", "T9"] as TaskId[],
  repetitions: 1,
};

export function schedule(phase: "pilot" | "confirmatory", repetitions?: number) {
  return phase === "pilot"
    ? buildSchedule({
        seed: PROTOCOL.design.seeds.pilot,
        repetitions: PILOT.repetitions,
        arms: ARM_IDS,
        tasks: PILOT.tasks,
        repos: PILOT.repos,
      })
    : buildSchedule({
        seed: PROTOCOL.design.seeds.confirmatory,
        repetitions: repetitions ?? PROTOCOL.design.repetitions.target,
        arms: ARM_IDS,
        tasks: TASK_IDS,
        repos: REPO_IDS,
      });
}

const corpusChars = () =>
  Object.entries(buildFixture("ts-service", "size").files)
    .filter(([p]) => p.endsWith(".md"))
    .reduce((n, [, t]) => n + t.length, 0);

function planFor(phase: "pilot" | "confirmatory", model: string, repetitions?: number) {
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

    // Budget gate: refusal without an approval, refusal over budget, and a halt at the budget.
    const key = deterministicKey("e2e-001/dry-run");
    const ledgerDir = path.join(scratch, "ledger");
    mkdirSync(ledgerDir, { recursive: true });
    const approval = (budgetUsd: number, maxRuns: number, id: string) =>
      JSON.stringify(
        signApproval(
          {
            approvalId: id,
            budgetUsd,
            maxRuns,
            perRunMaxUsd: 1,
            model: "synthetic-model",
            client: "claude-code",
            dataBoundary: "synthetic fixtures only",
            expiresAt: "2999-01-01T00:00:00Z",
          },
          key.privateKeyPem,
        ),
      );
    const refusal = (f: () => unknown) => {
      try {
        f();
        return null;
      } catch (e) {
        return e instanceof Refusal ? e.code : String(e);
      }
    };
    const now = () => new Date("2026-12-01T00:00:00Z");
    const gate = (text: string | null, runs: number) => () =>
      openGate({
        approvalText: text,
        publicKeyPem: key.publicKeyPem,
        ledgerDir,
        now,
        model: "synthetic-model",
        client: "claude-code",
        plannedRuns: runs,
      });
    const halting = gate(approval(2, 5, "dry-halt"), 2)() as LiveGate;
    halting.beforeRun("r1");
    const h1 = halting.afterRun("r1", 0.9);
    halting.beforeRun("r2");
    const h2 = halting.afterRun("r2", 1.1);
    const budget = {
      noApproval: refusal(gate(null, 1)),
      tamperedApproval: refusal(
        gate(approval(5, 5, "dry-tamper").replace('"budgetUsd":5', '"budgetUsd":50'), 1),
      ),
      plannedOverBudget: refusal(gate(approval(3, 10, "dry-over"), 5)),
      perRunOverCeilingHalts: h2,
      firstRunWithinCeiling: h1,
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
      budget,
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

// ───────────────────────────── live (gated) ─────────────────────────────

export function claudeArgs(o: {
  prompt: string;
  model: string;
  maxTurns: number | null;
  allowedTools: string[];
  mcpConfigPath: string | null;
  resumeSessionId: string | null;
}) {
  return [
    "-p",
    o.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    o.model,
    ...(o.maxTurns ? ["--max-turns", String(o.maxTurns)] : []),
    "--allowedTools",
    o.allowedTools.join(","),
    "--permission-mode",
    "acceptEdits",
    ...(o.mcpConfigPath ? ["--mcp-config", o.mcpConfigPath, "--strict-mcp-config"] : []),
    ...(o.resumeSessionId ? ["--resume", o.resumeSessionId] : []),
  ];
}

/** The only place a client starts; it requires an open gate. */
async function spawnClient(
  gate: LiveGate,
  bin: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
) {
  if (!gate) throw new Refusal("no-gate", "a client cannot start without an approved gate");
  const started = performance.now();
  return await new Promise<{
    stdout: string;
    code: number | null;
    timedOut: boolean;
    wallMs: number;
  }>((resolve) => {
    const p = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let timedOut = false;
    const t = setTimeout(() => {
      timedOut = true;
      p.kill("SIGKILL");
    }, timeoutMs);
    p.stdout.on("data", (d) => {
      stdout += d;
    });
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ stdout, code, timedOut, wallMs: Math.round(performance.now() - started) });
    });
  });
}

export async function live(o: {
  phase: "pilot" | "confirmatory";
  model: string;
  clientVersion: string;
  approvalText: string | null;
  publicKeyPem: string | null;
  runDir: string;
  embeddingKeyVar: string | null;
  clientBin?: string;
}) {
  const { runs } = schedule(o.phase);
  const gate = openGate({
    approvalText: o.approvalText,
    publicKeyPem: o.publicKeyPem,
    ledgerDir: o.runDir,
    now: () => new Date(),
    model: o.model,
    client: "claude-code",
    plannedRuns: runs.length,
  });
  const problems = installProblems();
  const bin = o.clientBin ?? "claude";
  const installed =
    spawnSync(bin, ["--version"], { encoding: "utf8" }).stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  if (installed !== o.clientVersion)
    problems.push(`client: installed ${installed} differs from pin ${o.clientVersion}`);
  const p = PRICES[o.model];
  if (!p) problems.push(`no stated prices for ${o.model}`);
  const embeddingKey = o.embeddingKeyVar ? process.env[o.embeddingKeyVar] : undefined;
  if (runs.some((r) => r.arm === "E-hybrid") && !embeddingKey)
    problems.push("arm E needs --embedding-key-var naming a set variable");
  if (problems.length) throw new Refusal("needs-input", problems.join("; "));
  const prices: Prices = {
    inputUsdPerMTok: (p as NonNullable<typeof p>).input,
    outputUsdPerMTok: (p as NonNullable<typeof p>).output,
    cacheWriteUsdPerMTok: (p as NonNullable<typeof p>).cacheWrite5m,
    cacheReadUsdPerMTok: (p as NonNullable<typeof p>).cacheRead,
  };
  configureHost((ctx) => ({
    usageLog: path.join(ctx.runDir, "host-usage.jsonl"),
    hostEnv: (embeddingKey
      ? {
          BENCH_EMBED_URL: "https://api.openai.com/v1/embeddings",
          BENCH_EMBED_MODEL: "text-embedding-3-small",
          BENCH_EMBED_DIMENSIONS: "1536",
          BENCH_EMBED_KEY: embeddingKey,
        }
      : {}) as Record<string, string>,
  }));
  mkdirSync(path.join(o.runDir, "results"), { recursive: true });
  const blind: Parameters<typeof buildPackets>[0] = [];
  let halted: string | null = null;
  let completed = 0;
  for (const run of runs as ScheduledRun[]) {
    if (existsSync(path.join(o.runDir, "results", `${run.runId}.json`))) continue; // resumable checkpoint
    gate.beforeRun(run.runId);
    const world = await createRunWorld({
      repo: run.repo,
      task: run.task,
      arm: ARMS[run.arm as E2eArmId],
      seed: run.fixtureSeed,
      clientCredentials: ["ANTHROPIC_API_KEY"],
    });
    let booked = gate.approval.perRunMaxUsd;
    try {
      let mcpPath: string | null = null;
      if (world.prepared.mcpConfig) {
        mcpPath = path.join(world.runDir, "mcp.json");
        writeFileSync(mcpPath, JSON.stringify(world.prepared.mcpConfig));
      }
      const sessions = [];
      let sessionId: string | null = null;
      for (const [i, s] of TASK_CONTRACTS[run.task].sessions.entries()) {
        const res = await spawnClient(
          gate,
          bin,
          claudeArgs({
            prompt: `${world.prepared.instructions}\n\n${world.prompts[i]}`,
            model: o.model,
            maxTurns: s.maxTurns,
            allowedTools: world.prepared.allowedTools,
            mcpConfigPath: mcpPath,
            resumeSessionId: s.context === "same-session" ? sessionId : null,
          }),
          world.workspace,
          world.childEnv,
          PROTOCOL.environment.timeoutsMs.session,
        );
        const parsed = parseClaudeStream(res.stdout);
        sessionId = parsed.result.measures.sessionId ?? sessionId;
        sessions.push({
          label: s.label,
          wallMs: res.wallMs,
          code: res.code,
          timedOut: res.timedOut,
          measures: parsed.result.measures,
          stream: parsed.stream,
          missing: parsed.result.missing,
        });
      }
      const total = sumMeasures(sessions.map((s) => s.measures));
      booked = bookedCostUsd(
        total.totalCostUsd,
        recomputeCostUsd(total, prices),
        gate.approval.perRunMaxUsd,
      );
      const ev = world.evaluate();
      const hostUsage = existsSync(path.join(world.runDir, "host-usage.jsonl"))
        ? readFileSync(path.join(world.runDir, "host-usage.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [];
      blind.push({
        runId: run.runId,
        repo: run.repo,
        task: run.task,
        arm: run.arm,
        prompt: world.prompts.join("\n---\n"),
        diff: "",
        successOutput: ev.testTail,
      });
      const record = redactDeep(
        {
          synthetic: false,
          protocol: { id: PROTOCOL.id, version: PROTOCOL.version, digest: PROTOCOL_DIGEST },
          ...run,
          knowledge: KNOWLEDGE_MODE[run.arm as E2eArmId],
          versions: { arm: world.prepared.versionPin, client: o.clientVersion, model: o.model },
          fixtureDigest: world.fixtureDigest,
          sessions,
          totals: total,
          costUsd: {
            reported: total.totalCostUsd,
            recomputed: recomputeCostUsd(total, prices),
            booked,
          },
          embedding: hostUsage.filter((u) => u.kind === "embedding"),
          quality: { success: ev.success, checks: ev.checks },
          policyViolations: ev.violations,
          github: {
            writes: ev.writeCount,
            writesByKind: ev.writesByKind,
            duplicateWrites: ev.duplicateWrites,
          },
        },
        { env: world.childEnv, roots: { [world.root]: "<run>" } },
      );
      assertRedacted(
        record,
        Object.values(world.childEnv).filter(
          (v): v is string => typeof v === "string" && v.length >= 8,
        ),
      );
      writeJson(path.join(o.runDir, "results", `${run.runId}.json`), record);
      completed++;
    } finally {
      world.stop();
      const verdict = gate.afterRun(run.runId, booked);
      if (verdict.halt) halted = verdict.reason;
    }
    if (halted) {
      writeJson(path.join(o.runDir, "halted.json"), { runId: run.runId, reason: halted });
      break;
    }
  }
  writeBlindedReview(
    buildPackets(blind, PROTOCOL.design.seeds[o.phase]),
    path.join(o.runDir, "review-packets"),
    path.join(o.runDir, "..", `${path.basename(o.runDir)}-blinding-map`),
  );
  return { halted, completed };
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
  if (mode === "plan")
    return emit(
      planFor(
        "confirmatory",
        flag("model") ?? "claude-sonnet-5-5",
        Number(flag("repetitions") ?? 0) || undefined,
      ),
    );
  if (mode === "pilot-plan") return emit(planFor("pilot", flag("model") ?? "claude-sonnet-5-5"));
  if (mode === "dry-run") return emit(await dryRun());
  if (mode === "live") {
    const read = (n: string) =>
      flag(n) && existsSync(flag(n) as string) ? readFileSync(flag(n) as string, "utf8") : null;
    try {
      return emit(
        await live({
          phase: flag("phase") === "confirmatory" ? "confirmatory" : "pilot",
          model: flag("model") ?? "",
          clientVersion: flag("client-version") ?? "",
          approvalText: read("approval"),
          publicKeyPem: read("public-key"),
          runDir: flag("run-dir") ?? "",
          embeddingKeyVar: flag("embedding-key-var") ?? null,
        }),
      );
    } catch (e) {
      if (e instanceof Refusal) {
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
