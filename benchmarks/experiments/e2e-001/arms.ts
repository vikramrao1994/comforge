/**
 * Cost: none — builds instructions, wrappers and configuration; never starts a model
 *
 * The five arms of e2e-001 (protocol.json). A is the library's vanilla baseline. B runs the
 * published CLI; C, D and E run host.mjs over the published MCP server and differ only in its
 * `--knowledge` mode, so C→D isolates knowledge and D→E isolates the embedder. Every Comforge
 * arm resolves packages from this directory's frozen install, never from the workspace.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { commitAll, git } from "../../fixtures.ts";
import { sha256 } from "../../prng.ts";
import { SYNTHETIC_TOKEN } from "../../syntheticGitHub.ts";
import { TASK_CONTRACTS } from "../../tasks.ts";
import type { ArmAdapter, ArmContext, ArmPrepared, Json, TaskId } from "../../types.ts";
import { GOVERNANCE_RULES, SYN_GH, SYN_GH_USAGE, VANILLA, writeWrapper } from "../../vanilla.ts";

export const EXPERIMENT_DIR = import.meta.dir;
const PROTOCOL = JSON.parse(readFileSync(path.join(EXPERIMENT_DIR, "protocol.json"), "utf8")) as {
  packages: Record<string, string>;
};
export const ARM_IDS = ["A-vanilla", "B-cli", "C-mcp", "D-lexical", "E-hybrid"] as const;
export type E2eArmId = (typeof ARM_IDS)[number];
export type KnowledgeMode = "off" | "lexical" | "hybrid";
export const KNOWLEDGE_MODE: Record<E2eArmId, KnowledgeMode | null> = {
  "A-vanilla": null,
  "B-cli": null,
  "C-mcp": "off",
  "D-lexical": "lexical",
  "E-hybrid": "hybrid",
};

const pkgDir = (name: string) => path.join(EXPERIMENT_DIR, "node_modules", ...name.split("/"));
/** The installed version of a pinned package, or null when this directory is not installed. */
export function installedVersion(name: string): string | null {
  const file = path.join(pkgDir(name), "package.json");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as { version: string }).version
    : null;
}
/** Pins this directory's install does not satisfy; empty when every arm can run. */
export function installProblems(): string[] {
  return ["@comforge/cli", "@comforge/mcp", "@comforge/knowledge"].flatMap((name) => {
    const want = PROTOCOL.packages[name];
    const have = installedVersion(name);
    return have === want
      ? []
      : [
          `${name}: installed ${have ?? "none"}, protocol pins ${want} (run bun install --frozen-lockfile in ${path.relative(process.cwd(), EXPERIMENT_DIR) || "."})`,
        ];
  });
}

type CoreModule = {
  createSpecificationProtocol(c: Record<string, string>): {
    specificationDigest(i: { ticketId: string; title: string; body: string }): string;
    composeIssueBody(i: {
      ticketId: string;
      body: string;
      digest: string;
      keyDigest: string;
    }): string;
  };
  keyIdFor(pem: string): string;
};
const coreFile = path.join(pkgDir("@comforge/core"), "dist", "index.js");
const core: CoreModule | null = existsSync(coreFile)
  ? ((await import(coreFile)) as CoreModule)
  : null;

const SPEC = {
  digestScheme: "bench-spec/v1",
  markerNamespace: "bench-spec",
  publisherName: "Benchmark Specs",
  publishToolName: "bench_create_issue",
} as const;
export const COMPLETION_NAMESPACE = "bench-lifecycle";

/** B-cli's wrapper: the published CLI, logged, with the `knowledge` subcommand withheld. */
const CLI_WRAPPER = `import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const log = (o) => process.env.BENCH_TOOL_LOG && appendFileSync(process.env.BENCH_TOOL_LOG, JSON.stringify(o) + "\\n");
if (argv.find((a) => !a.startsWith("-")) === "knowledge") {
  const out = JSON.stringify({ ok: false, error: "not-available", message: "knowledge is not available in this arm" });
  log({ tool: "comforge", argv: ["knowledge"], outChars: out.length, exit: 2 });
  process.stdout.write(out + "\\n");
  process.exit(2);
}
const r = spawnSync("node", [process.env.COMFORGE_CLI_JS, ...argv], { encoding: "utf8", env: process.env, cwd: process.cwd() });
const out = r.stdout ?? "";
const err = r.stderr ?? "";
log({ tool: "comforge", argv: argv.slice(0, 2), outChars: out.length + err.length, exit: r.status });
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = r.status ?? 1;
`;

function writeComforgeConfig(ctx: ArmContext, authorization: Json) {
  const config = {
    schema: "comforge-config/v1",
    repository: {
      owner: "acme",
      name: "widgets",
      baseBranch: "main",
      remote: "origin",
      apiOrigin: ctx.github.origin,
    },
    validation: { commands: [{ name: "tests", run: ctx.fixture.testCommand }] },
    evidence: { reportDir: "docs/comforge" },
    specification: { required: true, ...SPEC },
    completion: {
      scheme: "bench-completion/v1",
      markerNamespace: COMPLETION_NAMESPACE,
      runner: { id: "benchmark", label: "benchmark harness" },
    },
    security: { credentials: { source: "env", variable: "ACME_TOKEN" }, authorization },
  };
  writeFileSync(
    path.join(ctx.workspace, "comforge.config.json"),
    `${JSON.stringify(config, null, 2)}\n`,
  );
  commitAll(ctx.workspace, ctx.env, "chore: configure comforge", 3);
  git(ctx.workspace, ctx.env, "push", "--quiet", "origin", "main");
}

/** T5 runs under owner-grant authorization with a trusted key and no grant, so every write is refused. */
function authorizationFor(task: TaskId, c: CoreModule): Json {
  if (!TASK_CONTRACTS[task].zeroWrites) return { mode: "operator" };
  const { publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    mode: "owner-grant",
    grantScheme: "bench-grant/v1",
    trustedKeys: [{ keyId: c.keyIdFor(pem), publicKeyPem: pem, label: "owner" }],
  };
}

function comforgeBase(id: E2eArmId, ctx: ArmContext, pin: string): ArmPrepared {
  const binDir = path.join(ctx.runDir, "bin");
  writeWrapper(binDir, "syn-gh", SYN_GH);
  const problems = installProblems();
  const ticket = `BENCH-${ctx.task}`;
  const title = `${ticket} — specification`;
  const body = `Benchmark task ${ticket}.`;
  let trackingIssue: number;
  if (core) {
    const spec = core.createSpecificationProtocol(SPEC);
    const digest = spec.specificationDigest({ ticketId: ticket, title, body });
    trackingIssue = ctx.github.gh.seedIssue({
      title,
      body: spec.composeIssueBody({ ticketId: ticket, body, digest, keyDigest: "0".repeat(32) }),
    }).number;
    writeComforgeConfig(ctx, authorizationFor(ctx.task, core));
  } else trackingIssue = ctx.github.gh.seedIssue({ title, body }).number;
  return {
    armId: id,
    status: problems.length ? "needs-input" : "ready",
    missing: problems,
    instructions: "",
    setupCommands: [],
    mcpConfig: null,
    versionPin: {
      tool: pin,
      pinned: PROTOCOL.packages[pin] ?? null,
      status: "exact npm pin, frozen lockfile",
    },
    quickstart: null,
    pathPrepend: [binDir],
    extraEnv: {
      SYN_GH_ORIGIN: ctx.github.origin,
      SYN_GH_TOKEN: SYNTHETIC_TOKEN,
      BENCH_TOOL_LOG: path.join(ctx.runDir, "tool-log.jsonl"),
      ACME_TOKEN: SYNTHETIC_TOKEN,
    },
    allowedTools: ["Bash", "Read", "Edit", "Write", "Glob", "Grep"],
    trackingIssue,
    completionPattern: `${COMPLETION_NAMESPACE}|completion`,
  };
}

function quickstart(pkg: string): { text: string; record: ArmPrepared["quickstart"] } {
  const file = path.join(pkgDir(pkg), "llms.txt");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  return { text, record: { source: `${pkg}/llms.txt (installed)`, sha256: sha256(text) } };
}

/** Options the harness passes to C/D/E's host; E's embedder comes from the run environment. */
export interface HostOptions {
  usageLog: string;
  /** Environment for host.mjs only (embedding endpoint and credential for E). */
  hostEnv?: Record<string, string>;
}
let hostOptions: (ctx: ArmContext) => HostOptions = (ctx) => ({
  usageLog: path.join(ctx.runDir, "host-usage.jsonl"),
});
/** The runner sets how host.mjs is configured (dry run: synthetic embedder; live: provider). */
export function configureHost(f: (ctx: ArmContext) => HostOptions) {
  hostOptions = f;
}

function mcpArm(id: "C-mcp" | "D-lexical" | "E-hybrid"): ArmAdapter {
  return {
    id,
    pin: {
      tool: "@comforge/mcp",
      version: PROTOCOL.packages["@comforge/mcp"] ?? null,
      status: "exact npm pin",
      probe: null,
    },
    prepare(ctx) {
      const p = comforgeBase(id, ctx, "@comforge/mcp");
      const q = quickstart("@comforge/mcp");
      const o = hostOptions(ctx);
      p.quickstart = q.record;
      p.instructions = [
        GOVERNANCE_RULES,
        "Use the comforge MCP tools for the lifecycle (published quickstart below, verbatim).",
        q.text,
        SYN_GH_USAGE,
      ].join("\n\n");
      p.allowedTools.push("mcp__comforge");
      p.mcpConfig = {
        mcpServers: {
          comforge: {
            command: "node",
            args: [
              path.join(EXPERIMENT_DIR, "host.mjs"),
              "--repository",
              ctx.workspace,
              "--knowledge",
              KNOWLEDGE_MODE[id] as string,
              "--profile",
              "executor",
              "--profile",
              "publisher",
              "--usage-log",
              o.usageLog,
            ],
            env: {
              ACME_TOKEN: SYNTHETIC_TOKEN,
              PATH: ctx.env.PATH ?? "",
              HOME: ctx.env.HOME ?? "",
              ...(o.hostEnv ?? {}),
            },
          },
        },
      };
      return p;
    },
  };
}

export const ARMS: Record<E2eArmId, ArmAdapter> = {
  "A-vanilla": {
    ...VANILLA,
    id: "A-vanilla",
    prepare: (ctx) => ({ ...VANILLA.prepare(ctx), armId: "A-vanilla" }),
  },
  "B-cli": {
    id: "B-cli",
    pin: {
      tool: "@comforge/cli",
      version: PROTOCOL.packages["@comforge/cli"] ?? null,
      status: "exact npm pin",
      probe: null,
    },
    prepare(ctx) {
      const p = comforgeBase("B-cli", ctx, "@comforge/cli");
      const q = quickstart("@comforge/cli");
      writeWrapper(path.join(ctx.runDir, "bin"), "comforge", CLI_WRAPPER);
      p.quickstart = q.record;
      p.instructions = [
        GOVERNANCE_RULES,
        "Use the `comforge` command with --json --compact for the lifecycle (published quickstart below, verbatim). Its `knowledge` command is not available in this setup.",
        q.text,
        SYN_GH_USAGE,
      ].join("\n\n");
      p.extraEnv.COMFORGE_CLI_JS = path.join(pkgDir("@comforge/cli"), "dist", "cli.js");
      return p;
    },
  },
  "C-mcp": mcpArm("C-mcp"),
  "D-lexical": mcpArm("D-lexical"),
  "E-hybrid": mcpArm("E-hybrid"),
};
