/**
 * Cost: `preflight` none (no model, no network). `live` reaches the model through the owner's
 * Claude Code subscription only, and the embedding provider for arm D under its cap; it never
 * starts without the owner's signed authorization for exactly the stage it runs.
 *
 *   bun runner.ts preflight --plan FILE --source DIR [--out DIR]
 *   bun runner.ts template  --plan FILE --stage smoke|comparative --model M
 *   bun runner.ts sign      --authorization FILE --key PEM            (the owner, never the agent)
 *   bun runner.ts live      --plan FILE --source DIR --stage S --model M --authorization FILE
 *                           --public-key PEM --out DIR [--vector-seed FILE --embedding-key-var VAR]
 *
 * Outputs go only to --out, a private directory outside both repositories, created 0700:
 * answers, sanitized traces, records and the attempt ledger. Nothing here commits, pushes or
 * publishes anything.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { parseClaudeStream } from "../../collectors.ts";
import { EGRESS_ALLOWLIST_RESIDUALS, RunLedger } from "../e2e-001/authorization.ts";
import {
  authPreflight,
  claudeArgs,
  clientEnv,
  clientSettings,
  isolatedCommand,
  seatbeltProfile,
  superviseSession,
} from "../e2e-001/client.ts";
import {
  CLIENT_HOSTS,
  type EgressProxy,
  EMBEDDING_HOSTS,
  startEgressProxy,
} from "../e2e-001/egress.ts";
import { startDriver } from "../e2e-001/mcpDriver.ts";
import { resolveClient } from "../e2e-001/runner.ts";
import { runUsage, scanTrace, sessionTelemetry } from "../e2e-001/telemetry.ts";
import {
  type ArmId,
  EXPERIMENT_DIR,
  installProblems,
  installSkills,
  MCP_ARMS,
  pinnedVersions,
  prepareArm,
} from "./arms.ts";
import {
  AUTHORIZATION_SCHEMA,
  AuthorizationRefusal,
  EMBEDDING_RESIDUAL,
  type RepositoryAuthorization,
  signAuthorization,
  verifyAuthorization,
} from "./authorization.ts";
import { type Plan, readPlan, stageRuns, type Task } from "./plan.ts";
import {
  type Preparation,
  type PreparedRepository,
  prepareRepository,
  verifyBoundary,
} from "./world.ts";

export const RECORD_SCHEMA = "repository-001-run/v1";

export function preparationFor(plan: Plan, task: Task): Preparation {
  return {
    commit: task.commit ?? plan.commit,
    exclude: plan.exclude,
    instructions: plan.instructions,
    instructionFiles: plan.instructionFiles,
    ...(task.review ? { review: task.review } : {}),
  };
}

/** A directory for private outputs: created 0700, refused inside either repository. */
export function privateDir(dir: string, forbiddenParents: string[]): string {
  const abs = path.resolve(dir);
  for (const p of forbiddenParents) {
    const rel = path.relative(path.resolve(p), abs);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
      throw new AuthorizationRefusal(
        "output-location",
        `${abs} is inside ${p}; private outputs stay outside every repository`,
      );
  }
  mkdirSync(abs, { recursive: true, mode: 0o700 });
  chmodSync(abs, 0o700);
  return abs;
}

/** The prompt every arm gets for a task: its interface note, the question, the format. */
export function promptFor(
  plan: Plan,
  task: Task,
  interfaceNote: string,
  attachmentsDir: string | null,
): string {
  const attached = Object.keys(task.attachments ?? {});
  return [
    interfaceNote,
    task.question,
    attached.length && attachmentsDir
      ? `Provided with this task (outside the repository): ${attached.map((a) => path.join(attachmentsDir, a)).join(", ")}.`
      : "",
    task.review
      ? "The base and head are tagged `review-base` and `review-head` in this repository."
      : "",
    plan.answerFormat,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Builds a repository's index (and, for arm D, its vector snapshot) in a child process. It is
 * asynchronous on purpose: the egress proxy that carries the child's embedding requests runs in
 * this process, so a blocking spawn would starve the proxy and every request would time out.
 */
async function knowledgeIndex(
  repository: string,
  usageLog: string,
  vectors?: { out: string; seed: string | null; env: Record<string, string> },
): Promise<{ documents: number | null; sections: number | null }> {
  const child = spawn(
    "node",
    [
      path.join(EXPERIMENT_DIR, "index.mjs"),
      "--repository",
      repository,
      "--usage-log",
      usageLog,
      ...(vectors
        ? ["--vectors", vectors.out, ...(vectors.seed ? ["--seed", vectors.seed] : [])]
        : []),
    ],
    {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...(vectors?.env ?? {}) },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => {
    stdout += d;
  });
  child.stderr.on("data", (d) => {
    stderr = `${stderr}${d}`.slice(-4000);
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30 * 60_000);
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  if (code !== 0) throw new Error(`knowledge index failed: ${stderr.slice(0, 400)}`);
  return JSON.parse(stdout.trim().split("\n").at(-1) as string);
}

// ───────────────────────────── preflight: no model, no network ─────────────────────────────

/**
 * For every task: prepares the repository exactly as a run would, proves its boundary, builds
 * the lexical index, starts the MCP host and lists its tools, and runs the CLI arm's wrapper.
 * Nothing reaches a model or the network.
 */
export async function preflight(o: { planFile: string; source: string; out?: string }) {
  const { plan, digest } = readPlan(o.planFile);
  const install = installProblems();
  const scratch = mkdtempSync(path.join(tmpdir(), "repo001-preflight-"));
  const tasks = [...plan.tasks, plan.smoke.task];
  const report: Record<string, unknown>[] = [];
  try {
    for (const task of tasks) {
      const root = path.join(scratch, task.id);
      mkdirSync(root);
      const prep = preparationFor(plan, task);
      const repo = prepareRepository(o.source, path.join(root, "repo"), prep);
      const boundary = verifyBoundary(repo, prep, { forbiddenText: task.forbiddenText ?? [] });
      const row: Record<string, unknown> = { task: task.id, prepared: summary(repo), boundary };
      if (install.length === 0) {
        const usage = path.join(root, "usage.jsonl");
        row.index = await knowledgeIndex(repo.dir, usage);
        const b = await prepareArm({
          arm: "B",
          runRoot: root,
          repository: repo.dir,
          repositoryId: plan.repository,
          usageLog: usage,
          toolLog: path.join(root, "tools.jsonl"),
        });
        const cli = spawnSync(
          path.join(b.pathPrepend[0] as string, "comforge"),
          ["status", "--agent"],
          {
            cwd: repo.dir,
            encoding: "utf8",
            env: { PATH: process.env.PATH ?? "", HOME: root, ...b.extraEnv },
          },
        );
        const withheld = spawnSync(
          path.join(b.pathPrepend[0] as string, "comforge"),
          ["knowledge", "status"],
          {
            cwd: repo.dir,
            encoding: "utf8",
            env: { PATH: process.env.PATH ?? "", HOME: root, ...b.extraEnv },
          },
        );
        row.cli = { statusExit: cli.status, knowledgeWithheld: withheld.status === 2 };
        const c = await prepareArm({
          arm: "C",
          runRoot: root,
          repository: repo.dir,
          repositoryId: plan.repository,
          usageLog: usage,
          toolLog: path.join(root, "tools.jsonl"),
        });
        const server = c.mcpConfig.mcpServers.comforge as { command: string; args: string[] };
        const driver = await startDriver(
          {
            command: server.command,
            args: server.args,
            env: { PATH: process.env.PATH ?? "", HOME: root },
          },
          repo.dir,
        );
        try {
          const tools = driver.tools;
          const probe = await driver.call("comforge_knowledge_search", {
            repository: plan.repository,
            query: "architecture decision",
            limit: 3,
          });
          const data = (
            probe.structured as {
              data?: { results?: unknown[]; freshness?: { status?: string } };
            } | null
          )?.data;
          const sha = (t: string) => createHash("sha256").update(t).digest("hex");
          row.mcp = {
            server: driver.serverInfo,
            tools: tools.length,
            toolNames: tools,
            // What B and C (and E) are given at start, frozen by digest before any run.
            instructionsSha256: driver.instructions === null ? null : sha(driver.instructions),
            instructionsChars: driver.instructions?.length ?? 0,
            listingSha256: sha(JSON.stringify(driver.listing)),
            knowledgeSearch: probe.isError
              ? probe.code
              : { results: data?.results?.length ?? 0, freshness: data?.freshness?.status ?? null },
          };
        } finally {
          driver.stop();
        }
        if (plan.arms.includes("E")) {
          const skills = await installSkills(repo.dir, plan.skills);
          const status = spawnSync("git", ["status", "--porcelain", "--ignored=no"], {
            cwd: repo.dir,
            encoding: "utf8",
          }).stdout;
          row.skills = { installed: skills, checkoutClean: status.trim() === "" };
        }
      }
      report.push(row);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const result = {
    schema: "repository-001-preflight/v1",
    plan: {
      id: plan.id,
      digest,
      commit: plan.commit,
      tasks: plan.tasks.length,
      runs: plan.order.length,
    },
    packages: pinnedVersions(),
    installProblems: install,
    arms: plan.arms,
    clientTools: plan.clientTools,
    ok:
      install.length === 0 &&
      report.every(
        (r) =>
          (r.boundary as { ok: boolean }).ok &&
          (r.skills === undefined || (r.skills as { checkoutClean: boolean }).checkoutClean),
      ),
    tasks: report,
  };
  if (o.out)
    writeFileSync(
      path.join(
        privateDir(o.out, [o.source, path.resolve(EXPERIMENT_DIR, "../../..")]),
        "preflight.json",
      ),
      `${JSON.stringify(result, null, 2)}\n`,
    );
  return result;
}

/** One vector snapshot per prepared tree: the task's commit and its hidden paths decide it. */
export const vectorKey = (plan: Plan, task: Task) =>
  `${(task.commit ?? plan.commit).slice(0, 12)}${task.review ? `-review-${task.review.base.slice(0, 12)}` : ""}`;

const summary = (r: PreparedRepository) => ({
  head: r.head,
  sourceTree: r.sourceTree,
  preparedTree: r.preparedTree,
  review: r.review,
  inventoryDigest: r.inventoryDigest,
  trackedFiles: r.trackedFiles,
});

// ───────────────────────────── authorization template ─────────────────────────────

export function authorizationTemplate(o: {
  planFile: string;
  stage: "smoke" | "comparative";
  model: string;
  clientVersion: string | null;
}): RepositoryAuthorization {
  const { plan, digest } = readPlan(o.planFile);
  const runs = stageRuns(plan, o.stage);
  const hybrid = runs.some((r) => r.arm === "D");
  return {
    schema: AUTHORIZATION_SCHEMA,
    authorizationId: `${plan.id}-${o.stage}-${new Date().toISOString().slice(0, 10)}`,
    stage: o.stage,
    planDigest: digest,
    maxRuns: runs.length,
    maxAttemptsPerRun: 2,
    retryBudget: o.stage === "smoke" ? 1 : 2,
    client: { name: "claude-code", version: o.clientVersion ?? "SET-THE-INSTALLED-VERSION" },
    model: o.model,
    packages: pinnedVersions(),
    isolation: "owner-sandboxed-egress-allowlist",
    acceptedResiduals: [...EGRESS_ALLOWLIST_RESIDUALS, ...(hybrid ? [EMBEDDING_RESIDUAL] : [])],
    limits: { ...plan.limits },
    concurrency: 1,
    embedding: hybrid
      ? { model: "text-embedding-3-small", maxCalls: 400, maxInputTokens: 20_000_000, maxUsd: 2 }
      : null,
    dataBoundary: {
      kind: "approved-private-repository",
      repository: plan.repository,
      commit: plan.commit,
      providers: ["anthropic-subscription", ...(hybrid ? ["openai-embeddings"] : [])],
      excluded: plan.exclude,
      retention:
        "answers, traces and records only in the private --out directory on the owner's machine",
      publication: "sanitized-aggregates-only",
    },
    expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  };
}

// ───────────────────────────── live ─────────────────────────────

export interface LiveOptions {
  planFile: string;
  source: string;
  stage: "smoke" | "comparative";
  model: string;
  authorizationText: string | null;
  publicKeyPem: string | null;
  out: string;
  vectorSeed?: string | null;
  embeddingKeyVar?: string | null;
  claudeBin?: string;
  clientVersion?: string | null;
  isolate?: boolean;
  now?: () => Date;
  authCheck?: typeof authPreflight;
  egressTarget?: { ports: number[]; map: (h: string, p: number) => { host: string; port: number } };
}

const semver = (s: string | null) => s?.match(/\d+\.\d+\.\d+/)?.[0] ?? null;

export async function live(o: LiveOptions) {
  const now = o.now ?? (() => new Date());
  const { plan, digest } = readPlan(o.planFile);
  const runs = stageRuns(plan, o.stage);
  // The sessions get a sanitized PATH, so the client is resolved to an absolute path here, from
  // the operator's own PATH (it often lives in ~/.local/bin, outside the base PATH).
  const bin = resolveClient(o.claudeBin ?? "claude");
  const version =
    o.clientVersion !== undefined
      ? o.clientVersion
      : semver(spawnSync(bin, ["--version"], { encoding: "utf8" }).stdout ?? null);
  const needsEmbedding = runs.some((r) => r.arm === "D");
  const a = verifyAuthorization(o.authorizationText, o.publicKeyPem, {
    stage: o.stage,
    planDigest: digest,
    runs: runs.length,
    clientVersion: version,
    model: o.model,
    packages: pinnedVersions(),
    repository: plan.repository,
    commit: plan.commit,
    needsEmbedding,
    now: now(),
  });
  const refuse = (code: string, m: string): never => {
    throw new AuthorizationRefusal(code, m);
  };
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
    refuse("embedding-credential", "arm D needs --embedding-key-var naming a set variable");
  const out = privateDir(o.out, [o.source, path.resolve(EXPERIMENT_DIR, "../../..")]);
  const home = process.env.HOME ?? homedir();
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
    clientEnv({
      home,
      user,
      tmpdir: tmpdir(),
      path: [path.dirname(bin), basePath].join(path.delimiter),
      arm: {},
    }),
  );
  if (!auth.ok) refuse("auth", `subscription login check failed: ${auth.problem}`);

  const egress: EgressProxy = await startEgressProxy({
    allow: [...CLIENT_HOSTS, ...(needsEmbedding ? EMBEDDING_HOSTS : [])],
    ...(o.egressTarget ? { allowPorts: o.egressTarget.ports, target: o.egressTarget.map } : {}),
  });
  const embedEnv = (calls: number, tokens: number): Record<string, string> =>
    a.embedding && embeddingKey
      ? {
          HTTPS_PROXY: egress.url,
          NO_PROXY: "127.0.0.1,localhost",
          NODE_USE_ENV_PROXY: "1",
          BENCH_EMBED_URL: "https://api.openai.com/v1/embeddings",
          BENCH_EMBED_MODEL: a.embedding.model,
          BENCH_EMBED_DIMENSIONS: "1536",
          BENCH_EMBED_KEY: embeddingKey,
          BENCH_EMBED_MAX_CALLS: String(Math.max(0, calls)),
          BENCH_EMBED_MAX_TOKENS: String(Math.max(0, tokens)),
        }
      : {};
  const embeddingUsed = () => {
    let calls = 0;
    let tokens = 0;
    for (const f of [
      path.join(out, "vectors", "usage.jsonl"),
      ...runs.map((r) => path.join(out, "usage", `${r.runId}.jsonl`)),
    ])
      if (existsSync(f))
        for (const l of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
          const e = JSON.parse(l) as { kind: string; tokens?: number | null; chars?: number };
          if (e.kind === "embedding") {
            calls++;
            tokens += e.tokens ?? Math.ceil((e.chars ?? 0) / 3);
          }
        }
    return { calls, tokens };
  };
  try {
    const ledger = new RunLedger(out, a.authorizationId);
    for (const x of ledger.abandoned())
      ledger.finish(x.runId, x.attempt, "abandoned (process ended without a record)", null, now());
    mkdirSync(path.join(out, "answers"), { recursive: true });
    mkdirSync(path.join(out, "traces"), { recursive: true });
    mkdirSync(path.join(out, "usage"), { recursive: true });
    mkdirSync(path.join(out, "vectors"), { recursive: true });

    // One frozen vector snapshot per prepared tree that arm D reads, built once, under the cap.
    const snapshots = new Map<string, string>();
    if (needsEmbedding && a.embedding) {
      for (const run of runs.filter((r) => r.arm === "D")) {
        const prep = preparationFor(plan, run.task);
        const key = vectorKey(plan, run.task);
        if (snapshots.has(key)) continue;
        const file = path.join(out, "vectors", `${key}.sqlite`);
        if (!existsSync(file)) {
          // Built under another name and renamed only when complete: a stage that stops while
          // embedding never leaves a partial snapshot that a later launch would take as frozen.
          const building = `${file}.building`;
          for (const f of [building, `${building}-wal`, `${building}-shm`])
            rmSync(f, { force: true });
          const root = mkdtempSync(path.join(tmpdir(), "repo001-vectors-"));
          try {
            const repo = prepareRepository(o.source, path.join(root, "repo"), prep);
            const used = embeddingUsed();
            await knowledgeIndex(repo.dir, path.join(out, "vectors", "usage.jsonl"), {
              out: building,
              seed: o.vectorSeed ?? null,
              env: embedEnv(
                a.embedding.maxCalls - used.calls,
                a.embedding.maxInputTokens - used.tokens,
              ),
            });
            renameSync(building, file);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
        snapshots.set(key, file);
      }
    }

    let halted: { runId: string; reason: string } | null = null;
    let completed = 0;
    for (const run of runs) {
      if (ledger.completed(run.runId)) continue;
      let attempt: number;
      try {
        attempt = ledger.reserve(run.runId, a as never, now());
      } catch (e) {
        halted = { runId: run.runId, reason: (e as Error).message };
        break;
      }
      const egressFrom = egress.events.length;
      const root = mkdtempSync(path.join(tmpdir(), "repo001-run-"));
      try {
        const prep = preparationFor(plan, run.task);
        const repo = prepareRepository(o.source, path.join(root, "repo"), prep);
        const boundary = verifyBoundary(repo, prep, {
          forbiddenText: run.task.forbiddenText ?? [],
        });
        if (!boundary.ok) {
          ledger.finish(
            run.runId,
            attempt,
            `boundary: ${boundary.problems.join("; ")}`,
            null,
            now(),
          );
          halted = { runId: run.runId, reason: "boundary" };
          break;
        }
        const attachments = run.task.attachments ? path.join(root, "provided") : null;
        if (attachments) {
          mkdirSync(attachments);
          for (const [name, text] of Object.entries(run.task.attachments ?? {}))
            writeFileSync(path.join(attachments, name), text);
        }
        const usageLog = path.join(out, "usage", `${run.runId}.jsonl`);
        const toolLog = path.join(root, "tools.jsonl");
        const arm = await prepareArm({
          arm: run.arm as ArmId,
          runRoot: root,
          repository: repo.dir,
          repositoryId: plan.repository,
          usageLog: path.join(root, "host-usage.jsonl"),
          toolLog,
          vectorSnapshot:
            run.arm === "D" ? (snapshots.get(vectorKey(plan, run.task)) ?? null) : null,
          clientTools: plan.clientTools,
          ...(run.arm === "E" ? { skills: plan.skills } : {}),
        });
        const mcpArm = MCP_ARMS.includes(run.arm as ArmId);
        let index: unknown = null;
        if (mcpArm) index = await knowledgeIndex(repo.dir, path.join(root, "host-usage.jsonl"));
        if (run.arm === "D") {
          const used = embeddingUsed();
          const server = arm.mcpConfig.mcpServers.comforge as { env: Record<string, string> };
          server.env = {
            ...server.env,
            ...embedEnv(
              (a.embedding?.maxCalls ?? 0) - used.calls,
              (a.embedding?.maxInputTokens ?? 0) - used.tokens,
            ),
          };
        }
        const settingsFile = path.join(root, "settings.json");
        const mcpFile = path.join(root, "mcp.json");
        const profileFile = path.join(root, "seatbelt.sb");
        writeFileSync(settingsFile, JSON.stringify(clientSettings(mcpArm, plan.clientTools)));
        writeFileSync(mcpFile, JSON.stringify(arm.mcpConfig));
        writeFileSync(
          profileFile,
          seatbeltProfile({
            home,
            worldRoot: root,
            cwd: repo.dir,
            denyRead: [out, path.resolve(o.source)],
            allowRead: [EXPERIMENT_DIR],
            egress: "loopback-only",
          }),
        );
        mkdirSync(path.join(root, "tmp"), { recursive: true });
        const env = clientEnv({
          home,
          user,
          tmpdir: path.join(root, "tmp"),
          path: basePath,
          proxyUrl: egress.url,
          arm: {
            ...arm.extraEnv,
            PATH: [...arm.pathPrepend, path.dirname(bin), basePath].join(path.delimiter),
          },
        });
        const args = claudeArgs({
          sessionId: randomUUID(),
          resume: false,
          settingsFile,
          mcpConfigFile: mcpFile,
          tools: arm.tools,
          model: o.model,
        });
        const launch = isolate ? isolatedCommand(profileFile, bin, args) : { command: bin, args };
        const prompt = promptFor(plan, run.task, arm.interfaceNote, attachments);
        const outcome = await superviseSession({
          command: launch.command,
          args: launch.args,
          env,
          cwd: repo.dir,
          stdin: prompt,
          limits: {
            wallMs: a.limits.wallMsPerSession,
            inactivityMs: a.limits.inactivityMs,
            softMaxTurns: a.limits.softMaxTurns,
            softMaxContextTokens: a.limits.softMaxContextTokens,
          },
          requiredApiKeySource: "none",
        });
        if (existsSync(path.join(root, "host-usage.jsonl")))
          writeFileSync(usageLog, readFileSync(path.join(root, "host-usage.jsonl")));
        const parsed = parseClaudeStream(outcome.stdout);
        const telemetry = sessionTelemetry(outcome.stdout, outcome.lineTimes, {
          env,
          roots: { [root]: "<run>", [home]: "<home>" },
        });
        scanTrace(telemetry.trace, [
          path.resolve(o.source),
          out,
          ...(embeddingKey ? [embeddingKey] : []),
        ]);
        const lines = outcome.stdout
          .split("\n")
          .filter(Boolean)
          .map((l) => {
            try {
              return JSON.parse(l) as Record<string, unknown>;
            } catch {
              return null;
            }
          });
        const init = lines.find((l) => l?.type === "system" && l.subtype === "init") as
          | {
              mcp_servers?: { name: string; status: string }[];
              tools?: string[];
              skills?: string[];
              slash_commands?: string[];
              model?: string;
              claude_code_version?: string;
              apiKeySource?: string;
              permissionMode?: string;
            }
          | undefined;
        const result = [...lines].reverse().find((l) => l?.type === "result") as
          | { result?: string; is_error?: boolean }
          | undefined;
        const answer = typeof result?.result === "string" ? result.result : "";
        if (
          mcpArm &&
          init?.mcp_servers?.find((s) => s.name === "comforge")?.status !== "connected"
        ) {
          ledger.finish(
            run.runId,
            attempt,
            "interface-unavailable: comforge MCP server failed",
            null,
            now(),
          );
          halted = {
            runId: run.runId,
            reason: "interface-unavailable: comforge MCP server failed",
          };
          break;
        }
        if (outcome.quotaExhausted) {
          ledger.finish(run.runId, attempt, "quota", null, now());
          halted = { runId: run.runId, reason: "quota" };
          break;
        }
        if (outcome.stop === "api-key-source" || outcome.stop === "no-init") {
          ledger.finish(run.runId, attempt, outcome.stop, null, now());
          halted = { runId: run.runId, reason: outcome.stop };
          break;
        }
        writeFileSync(path.join(out, "answers", `${run.runId}.md`), answer);
        writeFileSync(
          path.join(out, "traces", `${run.runId}.attempt-${attempt}.jsonl`),
          `${telemetry.trace.map((e) => JSON.stringify(e)).join("\n")}\n`,
        );
        const tools = existsSync(toolLog)
          ? readFileSync(toolLog, "utf8")
              .split("\n")
              .filter(Boolean)
              .map((l) => JSON.parse(l))
          : [];
        const record = {
          schema: RECORD_SCHEMA,
          plan: { id: plan.id, digest },
          authorizationId: a.authorizationId,
          runId: run.runId,
          task: run.task.id,
          arm: run.arm,
          attempt,
          model: o.model,
          client: version,
          packages: pinnedVersions(),
          prepared: summary(repo),
          boundary: { ok: boundary.ok, commits: boundary.commits, refs: boundary.refs },
          index,
          interfaceNote: arm.interfaceNote,
          skills: arm.skills,
          // What the client reported at start, verbatim names only: observed, not inferred.
          startup: init
            ? {
                model: init.model ?? null,
                clientVersion: init.claude_code_version ?? null,
                apiKeySource: init.apiKeySource ?? null,
                permissionMode: init.permissionMode ?? null,
                tools: init.tools ?? null,
                mcpServers: init.mcp_servers ?? null,
                skills: init.skills ?? null,
                slashCommands: init.slash_commands ?? null,
              }
            : null,
          outcome: {
            stop: outcome.stop,
            code: outcome.code,
            wallMs: outcome.wallMs,
            observedTurns: outcome.observedTurns,
            peakContextTokens: outcome.peakContextTokens,
          },
          completed: outcome.stop === "exited" && result?.is_error !== true && answer.length > 0,
          answerChars: answer.length,
          usage: runUsage([telemetry]),
          stream: parsed.stream,
          client_result: parsed.result.measures,
          cliCalls: tools.length,
          egress: egress.events
            .slice(egressFrom)
            .map((e) => ({ host: e.host, allowed: e.allowed })),
          trace: {
            file: `traces/${run.runId}.attempt-${attempt}.jsonl`,
            events: telemetry.trace.length,
          },
        };
        ledger.finish(
          run.runId,
          attempt,
          record.completed ? "completed" : `stopped: ${outcome.stop}`,
          record,
          now(),
        );
        completed++;
      } catch (e) {
        ledger.finish(
          run.runId,
          attempt,
          `failed: ${(e as Error).message.slice(0, 300)}`,
          null,
          now(),
        );
        halted = { runId: run.runId, reason: `failed: ${(e as Error).message.slice(0, 200)}` };
        break;
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
    return { completed, halted, out, embedding: embeddingUsed() };
  } finally {
    await egress.close();
  }
}

// ───────────────────────────── command line ─────────────────────────────

async function main(argv: string[]) {
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const need = (name: string): string => {
    const v = flag(name);
    if (v === undefined) {
      console.error(`${argv[0]} needs ${name}`);
      process.exit(2);
    }
    return v;
  };
  switch (argv[0]) {
    case "preflight":
      console.log(
        JSON.stringify(
          await preflight({
            planFile: need("--plan"),
            source: need("--source"),
            out: flag("--out"),
          }),
          null,
          2,
        ),
      );
      return 0;
    case "template": {
      const v = semver(
        spawnSync(flag("--claude") ?? "claude", ["--version"], { encoding: "utf8" }).stdout ?? null,
      );
      console.log(
        JSON.stringify(
          authorizationTemplate({
            planFile: need("--plan"),
            stage: need("--stage") as "smoke",
            model: need("--model"),
            clientVersion: v,
          }),
          null,
          2,
        ),
      );
      return 0;
    }
    case "sign": {
      const a = JSON.parse(
        readFileSync(need("--authorization"), "utf8"),
      ) as RepositoryAuthorization;
      console.log(
        JSON.stringify(signAuthorization(a, readFileSync(need("--key"), "utf8")), null, 2),
      );
      return 0;
    }
    case "live": {
      const r = await live({
        planFile: need("--plan"),
        source: need("--source"),
        stage: need("--stage") as "smoke",
        model: need("--model"),
        authorizationText: readFileSync(need("--authorization"), "utf8"),
        publicKeyPem: readFileSync(need("--public-key"), "utf8"),
        out: need("--out"),
        vectorSeed: flag("--vector-seed") ?? null,
        embeddingKeyVar: flag("--embedding-key-var") ?? null,
      });
      console.log(JSON.stringify(r, null, 2));
      return r.halted ? 1 : 0;
    }
    default:
      console.error("usage: runner.ts preflight|template|sign|live (see the header)");
      return 2;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
