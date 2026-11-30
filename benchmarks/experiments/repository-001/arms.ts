/**
 * Cost: none — writes one run's arm configuration
 *
 * The arms of a repository-001 plan. Every arm has the same ordinary tools (shell, read,
 * search, Git, plus the plan's `clientTools`) on the same prepared repository and the same task
 * text. They differ only in what is added:
 *
 *   A  nothing
 *   B  the published `comforge` CLI on PATH, its `knowledge` command withheld
 *   C  the published MCP server, read-only, `investigation` tool set, lexical knowledge
 *   D  C with hybrid knowledge over a frozen vector snapshot
 *   E  C plus the plan's skills, rendered by the pinned CLI, and its guidance, as untracked
 *      project assets of the run's checkout: C and E differ only in those files
 *
 * No arm is told to use its tool: the interface note says only how to reach it. Every note is
 * returned verbatim so the run record carries exactly what each arm was told.
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const EXPERIMENT_DIR = import.meta.dir;
export const ARMS = ["A", "B", "C", "D", "E"] as const;
export type ArmId = (typeof ARMS)[number];
export const ARM_LABELS: Record<ArmId, string> = {
  A: "vanilla",
  B: "cli-without-knowledge",
  C: "mcp-lexical",
  D: "mcp-hybrid",
  E: "mcp-lexical-guided",
};
/** The arms that run the MCP server. */
export const MCP_ARMS: readonly ArmId[] = ["C", "D", "E"];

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

interface PinnedSkill {
  name: string;
  description: string;
  body: string;
}
/**
 * The skills the pinned CLI ships, rendered exactly as `comforge agent install` writes them. A
 * deep import of the installed package file: the package exports no skills entry point.
 */
export async function pinnedSkills(): Promise<{ name: string; text: string; sha256: string }[]> {
  const assets = (await import(path.join(pkg("@comforge/cli"), "dist", "agentAssets.js"))) as {
    SKILLS: PinnedSkill[];
    skillFile: (s: PinnedSkill) => string;
  };
  return assets.SKILLS.map((s) => {
    const text = assets.skillFile(s);
    return { name: s.name, text, sha256: sha256(text) };
  });
}

const sha256 = (t: string) => createHash("sha256").update(t).digest("hex");
const SKILL_NAME = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * Arm E's treatment: the named skills under the checkout's `.claude/skills/`, and the plan's
 * guidance as `.claude/CLAUDE.md` (project instructions the client loads, like the repository's
 * own). Both are untracked and excluded through `.git/info/exclude`, so `git status` and
 * history are C's. The prepared tip must hold no `.claude` at all (the plan excludes it), so
 * nothing tracked is shadowed or merged. Every directory and file under it is created here,
 * exclusively, so none can be a pre-existing symlink; an existing `.claude` (even a dangling
 * link), a symlinked exclude file, or an unknown or unsafe name refuses the install.
 */
export async function installTreatment(
  repository: string,
  names: readonly string[],
  guidance?: string,
): Promise<{ skills: { name: string; sha256: string }[]; guidanceSha256: string | null }> {
  const shipped = await pinnedSkills();
  const chosen = names.map((n) => {
    if (!SKILL_NAME.test(n)) throw new Error(`unsafe skill name: ${n}`);
    const s = shipped.find((x) => x.name === n);
    if (!s) throw new Error(`skill ${n} is not shipped by the pinned @comforge/cli`);
    return s;
  });
  const claude = path.join(repository, ".claude");
  if (lexists(claude))
    throw new Error(
      "the checkout already has .claude: the plan must exclude it, so no arm loads tracked assets",
    );
  const exclude = path.join(repository, ".git", "info", "exclude");
  if (lexists(exclude) && lstatSync(exclude).isSymbolicLink())
    throw new Error(".git/info/exclude must not be a symlink");
  mkdirSync(claude);
  mkdirSync(path.join(claude, "skills"));
  for (const s of chosen) {
    mkdirSync(path.join(claude, "skills", s.name));
    writeFileSync(path.join(claude, "skills", s.name, "SKILL.md"), s.text, { flag: "wx" });
  }
  if (guidance !== undefined)
    writeFileSync(path.join(claude, "CLAUDE.md"), guidance, { flag: "wx" });
  mkdirSync(path.dirname(exclude), { recursive: true });
  appendFileSync(exclude, "/.claude/\n");
  return {
    skills: chosen.map((s) => ({ name: s.name, sha256: s.sha256 })),
    guidanceSha256: guidance === undefined ? null : sha256(guidance),
  };
}

const lexists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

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
  /** E: the skills installed into the checkout, by digest. */
  skills: { name: string; sha256: string }[];
  /** E: the guidance file's digest. */
  guidanceSha256: string | null;
}

export async function prepareArm(o: {
  arm: ArmId;
  runRoot: string;
  repository: string;
  /** The plan's repository id, used when the revision has no comforge.config.json. */
  repositoryId: string;
  usageLog: string;
  toolLog: string;
  /** D only: the frozen vector snapshot, copied into the run so no run can change it. */
  vectorSnapshot?: string | null;
  /** Tools every arm gets in addition to the ordinary four, for example ToolSearch and Skill. */
  clientTools?: readonly string[];
  /** E only: the skill names to install, and the guidance. */
  skills?: readonly string[];
  guidance?: string;
}): Promise<ArmSetup> {
  // The sandbox denies ~/.gitconfig (it can hold credentials), and git aborts on a config file
  // it cannot read: every session and the MCP server run git without global or system config.
  const gitEnv = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const base = {
    tools: ["Bash", "Read", "Glob", "Grep", ...(o.clientTools ?? [])],
    extraEnv: { BENCH_TOOL_LOG: o.toolLog, ...gitEnv } as Record<string, string>,
    pathPrepend: [] as string[],
    skills: [] as { name: string; sha256: string }[],
    guidanceSha256: null as string | null,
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
      skills: [],
      guidanceSha256: null,
    };
  }
  const hybrid = o.arm === "D";
  let vectors: string | null = null;
  if (hybrid) {
    if (!o.vectorSnapshot) throw new Error("arm D needs the frozen vector snapshot");
    vectors = path.join(o.runRoot, "vectors.sqlite");
    copyFileSync(o.vectorSnapshot, vectors);
  }
  let treatment: Awaited<ReturnType<typeof installTreatment>> = {
    skills: [],
    guidanceSha256: null,
  };
  if (o.arm === "E") {
    if (!o.skills?.length) throw new Error("arm E needs the plan's skills");
    treatment = await installTreatment(o.repository, o.skills, o.guidance);
  } else if (o.skills?.length || o.guidance !== undefined)
    throw new Error(`arm ${o.arm} gets no skills or guidance`);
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
    ...treatment,
  };
}
