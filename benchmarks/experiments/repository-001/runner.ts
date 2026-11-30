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
  claudeProjectDir,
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
  installTreatment,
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

export interface Gate {
  gate: string;
  task?: string;
  ok: boolean;
  detail: string;
}

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const same = (a: readonly string[], b: readonly string[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** The harness checkout's `benchmarks` tree, or null when that tree has local changes. */
export function harnessTree(): { tree: string | null; detail: string } {
  const root = path.resolve(EXPERIMENT_DIR, "../../..");
  const run = (a: string[]) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
  const dirty = run(["status", "--porcelain", "--", "benchmarks"]);
  if (dirty.status !== 0) return { tree: null, detail: "the harness is not a Git checkout" };
  if (dirty.stdout.trim() !== "")
    return { tree: null, detail: "the harness's benchmarks tree has local changes" };
  const tree = run(["rev-parse", "HEAD:benchmarks"]).stdout.trim();
  return { tree, detail: tree };
}

/**
 * Files the client loads on its own from a checkout: project settings, skills, agents, hooks,
 * MCP servers, local instructions. None may survive preparation (the plan excludes them), and
 * no other instruction file may mention Comforge, so only arm E's treatment adds any.
 */
export function autoloadProblems(dir: string, instructionFiles: readonly string[]): string[] {
  const files = spawnSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: dir,
    encoding: "utf8",
  })
    .stdout.split("\n")
    .filter(Boolean);
  const problems: string[] = [];
  for (const f of files) {
    const top = f.split("/")[0] as string;
    if (
      top === ".claude" ||
      top === ".claude-plugin" ||
      f === ".mcp.json" ||
      f === "CLAUDE.local.md"
    )
      problems.push(`client-loaded asset present: ${f}`);
    else if (/(^|\/)(CLAUDE|AGENTS)\.md$/.test(f) && !instructionFiles.includes(f)) {
      const text = readFileSync(path.join(dir, f), "utf8");
      if (/comforge/i.test(text)) problems.push(`instruction file mentions Comforge: ${f}`);
    }
  }
  return problems;
}

/** The pinned server's GitHub reads, which an offline arm must not list. */
async function trackerReads(): Promise<string[]> {
  const m = (await import(
    path.join(EXPERIMENT_DIR, "node_modules", "@comforge", "mcp", "dist", "contracts.js")
  )) as { TRACKER_READS: string[]; TOOLS: Record<string, { writes: boolean; executes: boolean }> };
  return [
    ...m.TRACKER_READS,
    ...Object.entries(m.TOOLS)
      .filter(([, t]) => t.writes || t.executes)
      .map(([n]) => n),
  ];
}

/**
 * Every gate a stage depends on, for the planned arms only. A failed gate makes the plan not
 * ready; `live` runs this before any session starts and refuses on the first failure.
 */
export async function readinessGates(o: {
  planFile: string;
  source: string;
}): Promise<{ gates: Gate[]; observed: Record<string, unknown>[]; harness: string | null }> {
  const { plan } = readPlan(o.planFile);
  const x = plan.expect;
  const gates: Gate[] = [];
  const g = (gate: string, ok: boolean, detail: string, task?: string) =>
    gates.push({ gate, ok, detail, ...(task ? { task } : {}) });
  const install = installProblems();
  g("install", install.length === 0, install.join("; ") || "pinned packages installed");
  const harness = harnessTree();
  // Binding only for a frozen plan; an unfrozen one (development, smoke) records the tree.
  g(
    "harness-tree",
    !x || harness.tree === x.harnessTree,
    x && harness.tree !== x.harnessTree
      ? `${harness.detail}; frozen ${x.harnessTree}`
      : harness.detail,
  );
  const mcpArms = plan.arms.some((a) => MCP_ARMS.includes(a));
  const forbidden = install.length === 0 && mcpArms ? await trackerReads() : [];
  const observed: Record<string, unknown>[] = [];
  const scratch = mkdtempSync(path.join(tmpdir(), "repo001-preflight-"));
  try {
    for (const task of [...plan.tasks, plan.smoke.task]) {
      const root = path.join(scratch, task.id);
      mkdirSync(root);
      const prep = preparationFor(plan, task);
      const repo = prepareRepository(o.source, path.join(root, "repo"), prep);
      const boundary = verifyBoundary(repo, prep, { forbiddenText: task.forbiddenText ?? [] });
      g("boundary", boundary.ok, boundary.problems.join("; ") || "ok", task.id);
      const autoload = autoloadProblems(repo.dir, plan.instructionFiles);
      g("no-client-loaded-assets", autoload.length === 0, autoload.join("; ") || "none", task.id);
      const frozen = x?.prepared[task.id];
      if (frozen)
        g(
          "prepared-tree",
          frozen.preparedTree === repo.preparedTree &&
            frozen.inventoryDigest === repo.inventoryDigest,
          `${repo.preparedTree} / ${repo.inventoryDigest.slice(0, 12)}`,
          task.id,
        );
      const row: Record<string, unknown> = { task: task.id, prepared: summary(repo), boundary };
      if (install.length > 0) {
        observed.push(row);
        continue;
      }
      const usage = path.join(root, "usage.jsonl");
      if (mcpArms) {
        const index = (await knowledgeIndex(repo.dir, usage).catch((e) => ({
          ok: false,
          error: String(e?.message ?? e),
        }))) as { ok?: boolean; documents?: number; sections?: number };
        row.index = index;
        g(
          "index",
          index.ok === true &&
            (index.documents ?? 0) > 0 &&
            (!frozen ||
              (index.documents === frozen.index.documents &&
                index.sections === frozen.index.sections)),
          JSON.stringify(index),
          task.id,
        );
        const c = await prepareArm({
          arm: "C",
          runRoot: root,
          repository: repo.dir,
          repositoryId: plan.repository,
          usageLog: usage,
          toolLog: path.join(root, "tools.jsonl"),
        });
        const server = c.mcpConfig.mcpServers.comforge as { command: string; args: string[] };
        let driver: Awaited<ReturnType<typeof startDriver>> | null = null;
        try {
          driver = await startDriver(
            {
              command: server.command,
              args: server.args,
              env: { PATH: process.env.PATH ?? "", HOME: root },
            },
            repo.dir,
          );
        } catch (e) {
          g("mcp-connect", false, String((e as Error).message).slice(0, 300), task.id);
        }
        if (driver) {
          try {
            const tools = driver.tools;
            const version = driver.serverInfo?.version ?? null;
            const instructionsSha256 =
              driver.instructions === null ? null : sha(driver.instructions);
            const listingSha256 = sha(JSON.stringify(driver.listing));
            g("mcp-connect", true, `${driver.serverInfo?.name} ${version}`, task.id);
            g(
              "mcp-version",
              version === pinnedVersions()["@comforge/mcp"] &&
                (!x?.mcp || version === x.mcp.version),
              `${version}`,
              task.id,
            );
            const bad = tools.filter((t) => forbidden.includes(t));
            g(
              "mcp-toolset",
              bad.length === 0 &&
                tools.includes("comforge_knowledge_search") &&
                tools.includes("comforge_knowledge_get") &&
                (!x?.mcp || same(tools, x.mcp.tools)),
              bad.length ? `forbidden: ${bad.join(", ")}` : tools.join(", "),
              task.id,
            );
            g(
              "mcp-digests",
              !x?.mcp ||
                (instructionsSha256 === x.mcp.instructionsSha256 &&
                  listingSha256 === x.mcp.listingSha256),
              `instructions ${instructionsSha256?.slice(0, 12)} listing ${listingSha256.slice(0, 12)}`,
              task.id,
            );
            const probe = await driver.call("comforge_knowledge_search", {
              repository: plan.repository,
              query: task.question.split(/\s+/).slice(0, 8).join(" "),
              limit: 3,
            });
            const data = (
              probe.structured as {
                data?: { results?: unknown[]; freshness?: { status?: string } };
              } | null
            )?.data;
            const results = data?.results?.length ?? 0;
            const freshness = data?.freshness?.status ?? null;
            g(
              "knowledge-probe",
              !probe.isError && results > 0 && freshness === "current",
              probe.isError
                ? `error ${probe.code}`
                : `${results} result(s), freshness ${freshness}`,
              task.id,
            );
            row.mcp = {
              server: driver.serverInfo,
              tools: tools.length,
              toolNames: tools,
              instructionsSha256,
              instructionsChars: driver.instructions?.length ?? 0,
              listingSha256,
              knowledgeSearch: probe.isError ? probe.code : { results, freshness },
            };
          } finally {
            driver.stop();
          }
        }
      }
      if (plan.arms.includes("B")) {
        const b = await prepareArm({
          arm: "B",
          runRoot: root,
          repository: repo.dir,
          repositoryId: plan.repository,
          usageLog: usage,
          toolLog: path.join(root, "tools.jsonl"),
        });
        const env = { PATH: process.env.PATH ?? "", HOME: root, ...b.extraEnv };
        const bin = path.join(b.pathPrepend[0] as string, "comforge");
        const cli = spawnSync(bin, ["status", "--agent"], { cwd: repo.dir, encoding: "utf8", env });
        const withheld = spawnSync(bin, ["knowledge", "status"], {
          cwd: repo.dir,
          encoding: "utf8",
          env,
        });
        row.cli = { statusExit: cli.status, knowledgeWithheld: withheld.status === 2 };
        g("cli", cli.status === 0 && withheld.status === 2, JSON.stringify(row.cli), task.id);
      }
      if (plan.arms.includes("E")) {
        // Installed into a copy, so the gates above saw the same checkout every arm starts from.
        const copy = path.join(root, "guided");
        spawnSync("cp", ["-R", repo.dir, copy]);
        try {
          const t = await installTreatment(copy, plan.skills, plan.guidance);
          const status = spawnSync("git", ["status", "--porcelain"], {
            cwd: copy,
            encoding: "utf8",
          }).stdout;
          row.skills = {
            installed: t.skills,
            guidanceSha256: t.guidanceSha256,
            checkoutClean: status.trim() === "",
          };
          g(
            "treatment",
            status.trim() === "" &&
              (!x ||
                (JSON.stringify(t.skills) === JSON.stringify(x.skills) &&
                  t.guidanceSha256 === (x.guidanceSha256 ?? null))),
            t.skills.map((s) => `${s.name} ${s.sha256.slice(0, 12)}`).join(", "),
            task.id,
          );
        } catch (e) {
          g("treatment", false, String((e as Error).message).slice(0, 300), task.id);
        }
      }
      observed.push(row);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { gates, observed, harness: harness.tree };
}

/**
 * Prepares every task's repository exactly as a run would and checks every gate the planned
 * arms depend on (see readinessGates). Nothing reaches a model or the network.
 */
export async function preflight(o: { planFile: string; source: string; out?: string }) {
  const { plan, digest } = readPlan(o.planFile);
  const { gates, observed, harness } = await readinessGates(o);
  const failed = gates.filter((x) => !x.ok);
  const result = {
    schema: "repository-001-preflight/v2",
    plan: {
      id: plan.id,
      digest,
      commit: plan.commit,
      tasks: plan.tasks.length,
      runs: plan.order.length,
      frozen: plan.expect !== undefined,
    },
    harnessTree: harness,
    packages: pinnedVersions(),
    arms: plan.arms,
    clientTools: plan.clientTools,
    ok: failed.length === 0,
    failed,
    gates,
    tasks: observed,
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

/**
 * The Seatbelt profile of one session. Transcripts of every other session (an author's key
 * drafts included), other projects' Claude Code temp folders (earlier runs and arms included)
 * and the plan's private locations stay unreadable; the session's own project and temp folder,
 * the client's temp root and the harness stay open.
 */
export function sessionProfile(o: {
  home: string;
  root: string;
  cwd: string;
  out: string;
  source: string;
  plan: Plan;
}): string {
  return seatbeltProfile({
    home: o.home,
    worldRoot: o.root,
    cwd: o.cwd,
    denyRead: [
      o.out,
      path.resolve(o.source),
      path.join(o.home, ".claude", "projects"),
      path.join(o.home, ".claude", "file-history"),
      ...o.plan.denyRead,
    ],
    allowRead: [
      EXPERIMENT_DIR,
      path.join(o.home, ".claude", "projects", claudeProjectDir(o.cwd)),
      path.join(claudeTmp, claudeProjectDir(o.cwd)),
    ],
    // The client needs /tmp/claude-<uid> itself, so only the per-project folders are denied.
    denyReadRegex: [`^${escapeRegex(claudeTmp)}/-`],
    egress: "loopback-only",
  });
}

/**
 * Starts the client once under the session profile with an empty prompt: it must get past
 * start-up and stop at the missing input, before any model call. A client that cannot start
 * in the sandbox is found here, not by spending an authorized start.
 */
export function clientStartProbe(o: {
  bin: string;
  home: string;
  user: string;
  path: string;
  out: string;
  source: string;
  plan: Plan;
  isolate: boolean;
}): { ok: boolean; detail: string } {
  const root = mkdtempSync(path.join(tmpdir(), "repo001-startprobe-"));
  try {
    const cwd = path.join(root, "repo");
    mkdirSync(cwd);
    mkdirSync(path.join(root, "tmp"));
    const profile = path.join(root, "seatbelt.sb");
    writeFileSync(
      profile,
      sessionProfile({ home: o.home, root, cwd, out: o.out, source: o.source, plan: o.plan }),
    );
    const args = ["-p", "--output-format", "stream-json", "--setting-sources", "project"];
    const launch = o.isolate ? isolatedCommand(profile, o.bin, args) : { command: o.bin, args };
    const r = spawnSync(launch.command, launch.args, {
      cwd,
      input: "",
      encoding: "utf8",
      timeout: 30_000,
      env: clientEnv({
        home: o.home,
        user: o.user,
        tmpdir: path.join(root, "tmp"),
        path: o.path,
        arm: {},
      }),
    });
    const err = `${r.stderr ?? ""}${r.stdout ?? ""}`.trim();
    const ok = /input must be provided/i.test(err) && !/EPERM|operation not permitted/i.test(err);
    return { ok, detail: err.slice(-300) || `exit ${r.status}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// ───────────────────────────── init check ─────────────────────────────

interface Init {
  mcp_servers?: { name: string; status: string }[];
  tools?: string[];
  skills?: string[];
  slash_commands?: string[];
  agents?: string[];
  plugins?: unknown[];
  model?: string;
  claude_code_version?: string;
  apiKeySource?: string;
  permissionMode?: string;
}

/** What the client reported at start, names only. It is not the text the model saw. */
const startupOf = (init: Init | undefined) =>
  init
    ? {
        model: init.model ?? null,
        clientVersion: init.claude_code_version ?? null,
        apiKeySource: init.apiKeySource ?? null,
        permissionMode: init.permissionMode ?? null,
        tools: init.tools ?? null,
        mcpServers: init.mcp_servers ?? null,
        skills: init.skills ?? null,
        slashCommands: init.slash_commands ?? null,
        agents: init.agents ?? null,
        plugins: init.plugins ?? null,
      }
    : null;

/**
 * The preregistered startup of one arm, against the client's init event: model, version,
 * permission mode, the connected server, the exact tools, and the skills. Comforge skills must
 * be exactly the arm's treatment (none outside E); every other skill must be the frozen client
 * set. Returns the first mismatch, or null.
 */
export function initProblem(
  init: Init,
  e: {
    model: string;
    clientVersion: string | null;
    mcp: boolean;
    tools: readonly string[];
    mcpTools: readonly string[] | null;
    forbiddenTools: readonly string[];
    comforgeSkills: readonly string[];
    clientSkills: readonly string[] | null;
  },
): string | null {
  if (init.model !== e.model) return `model ${init.model} is not ${e.model}`;
  if (e.clientVersion && init.claude_code_version !== e.clientVersion)
    return `client ${init.claude_code_version} is not ${e.clientVersion}`;
  if (init.permissionMode !== "dontAsk") return `permission mode ${init.permissionMode}`;
  const servers = init.mcp_servers ?? [];
  if (e.mcp) {
    if (
      servers.length !== 1 ||
      servers[0]?.name !== "comforge" ||
      servers[0]?.status !== "connected"
    )
      return `MCP servers ${JSON.stringify(servers)}; expected comforge connected`;
  } else if (servers.length)
    return `unexpected MCP servers ${servers.map((x) => x.name).join(", ")}`;
  const tools = init.tools ?? [];
  const mcpListed = tools.filter((t) => t.startsWith("mcp__"));
  const plain = tools.filter((t) => !t.startsWith("mcp__"));
  if (!same(plain, e.tools)) return `tools ${plain.join(", ")}; expected ${e.tools.join(", ")}`;
  if (!e.mcp && mcpListed.length) return `unexpected MCP tools ${mcpListed.join(", ")}`;
  if (e.mcp) {
    const names = mcpListed.map((t) => t.replace(/^mcp__comforge__/, ""));
    if (mcpListed.some((t) => !t.startsWith("mcp__comforge__")))
      return "a foreign MCP tool is listed";
    const bad = names.filter((n) => e.forbiddenTools.includes(n));
    if (bad.length) return `forbidden tools listed: ${bad.join(", ")}`;
    if (e.mcpTools && !same(names, e.mcpTools))
      return `MCP tools ${names.join(", ")}; expected ${e.mcpTools.join(", ")}`;
  }
  const skills = init.skills ?? [];
  const comforge = skills.filter((x) => x.startsWith("comforge"));
  if (!same(comforge, e.comforgeSkills))
    return `Comforge skills ${comforge.join(", ") || "none"}; expected ${e.comforgeSkills.join(", ") || "none"}`;
  if (
    e.clientSkills &&
    !same(
      skills.filter((x) => !x.startsWith("comforge")),
      e.clientSkills,
    )
  )
    return "the client's other skills are not the frozen set";
  return null;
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

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Claude Code's per-user temp root on macOS, which holds one folder per project. */
const claudeTmp = `/private/tmp/claude-${process.getuid?.() ?? 0}`;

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
  if (o.stage === "comparative" && !plan.expect)
    refuse("unfrozen", "a comparative stage needs a frozen plan (expect: digests, tools, skills)");
  // Every gate, before any session starts: nothing is spent on a stage that cannot be valid.
  const readiness = await readinessGates({ planFile: o.planFile, source: o.source });
  const notReady = readiness.gates.filter((x) => !x.ok);
  if (notReady.length)
    refuse(
      "preflight",
      notReady
        .map((x) => `${x.gate}${x.task ? ` (${x.task})` : ""}: ${x.detail}`)
        .join("; ")
        .slice(0, 1500),
    );
  if (plan.expect && version !== plan.expect.clientVersion)
    refuse("client-mismatch", `client ${version} is not the frozen ${plan.expect.clientVersion}`);
  const forbiddenTools = plan.arms.some((x) => MCP_ARMS.includes(x)) ? await trackerReads() : [];
  const startProbe = clientStartProbe({
    bin,
    home,
    user,
    path: [path.dirname(bin), basePath].join(path.delimiter),
    out: path.resolve(o.out),
    source: o.source,
    plan,
    isolate,
  });
  if (!startProbe.ok)
    refuse(
      "client-start",
      `the client does not start in the session sandbox: ${startProbe.detail}`,
    );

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
          ...(run.arm === "E"
            ? {
                skills: plan.skills,
                ...(plan.guidance !== undefined ? { guidance: plan.guidance } : {}),
              }
            : {}),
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
          sessionProfile({ home, root, cwd: repo.dir, out, source: o.source, plan }),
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
          initCheck: (init) =>
            initProblem(init as Init, {
              model: o.model,
              clientVersion: version,
              mcp: mcpArm,
              tools: arm.tools.filter((t) => t !== "mcp__comforge"),
              mcpTools: plan.expect?.mcp?.tools ?? null,
              forbiddenTools,
              comforgeSkills: run.arm === "E" ? plan.skills : [],
              clientSkills: plan.expect?.clientSkills ?? null,
            }),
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
          | Init
          | undefined;
        if (outcome.stop === "init-mismatch") {
          // Invalid, not retried: the attempt and its telemetry are kept, and the stage stops.
          writeFileSync(
            path.join(out, "traces", `${run.runId}.attempt-${attempt}.jsonl`),
            `${telemetry.trace.map((e) => JSON.stringify(e)).join("\n")}\n`,
          );
          const reason = `invalid: init-mismatch: ${outcome.initProblem ?? "unknown"}`;
          // Kept beside the results, never as one: a result marks the run complete.
          mkdirSync(path.join(out, "invalid"), { recursive: true });
          writeFileSync(
            path.join(out, "invalid", `${run.runId}.attempt-${attempt}.json`),
            `${JSON.stringify(
              {
                schema: RECORD_SCHEMA,
                plan: { id: plan.id, digest },
                authorizationId: a.authorizationId,
                runId: run.runId,
                task: run.task.id,
                arm: run.arm,
                attempt,
                completed: false,
                invalid: reason,
                startup: startupOf(init),
                usage: runUsage([telemetry]),
                outcome: { stop: outcome.stop, code: outcome.code, wallMs: outcome.wallMs },
              },
              null,
              2,
            )}\n`,
          );
          ledger.finish(run.runId, attempt, reason, null, now());
          halted = { runId: run.runId, reason };
          break;
        }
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
          harnessTree: readiness.harness,
          skills: arm.skills,
          guidanceSha256: arm.guidanceSha256,
          startup: startupOf(init),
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
