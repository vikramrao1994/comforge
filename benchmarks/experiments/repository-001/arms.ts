/**
 * Cost: none — writes one run's arm configuration
 *
 * The four arms of a repository-001 plan. Every arm has the same ordinary tools (shell, read,
 * search, Git) on the same prepared repository and the same task text. They differ only in
 * what is added:
 *
 *   A  nothing
 *   B  the published `comforge` CLI on PATH, its `knowledge` command withheld
 *   C  the published MCP server, read-only, `investigation` tool set, lexical knowledge
 *   D  C with hybrid knowledge over a frozen vector snapshot
 *
 * No arm is told to use its tool: the interface note says only how to reach it. Every note is
 * returned verbatim so the run record carries exactly what each arm was told.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const EXPERIMENT_DIR = import.meta.dir;
export const ARMS = ["A", "B", "C", "D"] as const;
export type ArmId = (typeof ARMS)[number];
export const ARM_LABELS: Record<ArmId, string> = {
  A: "vanilla",
  B: "cli-without-knowledge",
  C: "mcp-lexical",
  D: "mcp-hybrid",
};

const PINNED = JSON.parse(readFileSync(path.join(EXPERIMENT_DIR, "package.json"), "utf8"))
  .dependencies as Record<string, string>;
const pkg = (name: string) => path.join(EXPERIMENT_DIR, "node_modules", ...name.split("/"));
export function installProblems(): string[] {
  return Object.entries(PINNED).flatMap(([name, want]) => {
    const f = path.join(pkg(name), "package.json");
    const have = existsSync(f)
      ? (JSON.parse(readFileSync(f, "utf8")) as { version: string }).version
      : null;
    return have === want
      ? []
      : [
          `${name}: installed ${have ?? "none"}, pinned ${want} (bun install --frozen-lockfile in this directory)`,
        ];
  });
}
export const pinnedVersions = () => ({ ...PINNED });

/** B's wrapper: the published CLI, every call logged, `knowledge` refused. */
const CLI_WRAPPER = `import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const log = (o) => process.env.BENCH_TOOL_LOG && appendFileSync(process.env.BENCH_TOOL_LOG, JSON.stringify({ at: Date.now(), ...o }) + "\\n");
if (argv.find((a) => !a.startsWith("-")) === "knowledge") {
  const out = JSON.stringify({ error: "not-available", message: "knowledge is not available in this setup", detail: {} });
  log({ tool: "comforge", argv: ["knowledge"], outChars: out.length, exit: 2 });
  process.stderr.write(out + "\\n");
  process.exit(2);
}
const r = spawnSync("node", [process.env.COMFORGE_CLI_JS, ...argv], { encoding: "utf8", env: process.env, cwd: process.cwd() });
const out = r.stdout ?? "";
const err = r.stderr ?? "";
log({ tool: "comforge", argv: argv.slice(0, 3), outChars: out.length, errChars: err.length, exit: r.status });
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = r.status ?? 1;
`;

export interface ArmSetup {
  arm: ArmId;
  /** Appended to the neutral instructions in the prompt, verbatim. */
  interfaceNote: string;
  tools: string[];
  mcpConfig: { mcpServers: Record<string, unknown> };
  extraEnv: Record<string, string>;
  pathPrepend: string[];
}

export function prepareArm(o: {
  arm: ArmId;
  runRoot: string;
  repository: string;
  /** The plan's repository id, used when the revision has no comforge.config.json. */
  repositoryId: string;
  usageLog: string;
  toolLog: string;
  /** D only: the frozen vector snapshot, copied into the run so no run can change it. */
  vectorSnapshot?: string | null;
}): ArmSetup {
  // The sandbox denies ~/.gitconfig (it can hold credentials), and git aborts on a config file
  // it cannot read: every session and the MCP server run git without global or system config.
  const gitEnv = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const base = {
    tools: ["Bash", "Read", "Glob", "Grep"],
    extraEnv: { BENCH_TOOL_LOG: o.toolLog, ...gitEnv } as Record<string, string>,
    pathPrepend: [] as string[],
  };
  if (o.arm === "A") return { arm: "A", interfaceNote: "", mcpConfig: { mcpServers: {} }, ...base };
  if (o.arm === "B") {
    const bin = path.join(o.runRoot, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(path.join(bin, "comforge-wrapper.mjs"), CLI_WRAPPER);
    writeFileSync(
      path.join(bin, "comforge"),
      `#!/bin/sh\nexec node "${path.join(bin, "comforge-wrapper.mjs")}" "$@"\n`,
    );
    chmodSync(path.join(bin, "comforge"), 0o755);
    return {
      arm: "B",
      interfaceNote:
        "The `comforge` command is installed (`comforge --help`). Its `knowledge` command is not available in this setup.",
      mcpConfig: { mcpServers: {} },
      tools: base.tools,
      extraEnv: {
        ...base.extraEnv,
        COMFORGE_CLI_JS: path.join(pkg("@comforge/cli"), "dist", "cli.js"),
      },
      pathPrepend: [bin],
    };
  }
  const hybrid = o.arm === "D";
  let vectors: string | null = null;
  if (hybrid) {
    if (!o.vectorSnapshot) throw new Error("arm D needs the frozen vector snapshot");
    vectors = path.join(o.runRoot, "vectors.sqlite");
    copyFileSync(o.vectorSnapshot, vectors);
  }
  return {
    arm: o.arm,
    interfaceNote: "An MCP server named `comforge` is connected; its tools are listed to you.",
    mcpConfig: {
      mcpServers: {
        comforge: {
          type: "stdio",
          command: "node",
          args: [
            path.join(EXPERIMENT_DIR, "host.mjs"),
            "--repository",
            o.repository,
            "--repository-id",
            o.repositoryId,
            "--knowledge",
            hybrid ? "hybrid" : "lexical",
            ...(vectors ? ["--vectors", vectors] : []),
            "--usage-log",
            o.usageLog,
          ],
          env: { ...gitEnv } as Record<string, string>,
        },
      },
    },
    tools: [...base.tools, "mcp__comforge"],
    extraEnv: base.extraEnv,
    pathPrepend: [],
  };
}
