/**
 * Cost: PAID — starts signed-in coding agents (Claude Code, Codex, OpenCode) on the owner's accounts
 *
 *   bun benchmarks/onboarding/live.ts --arms DIR --base DIR --candidate DIR --out FILE [--clients A,B] [--sessions 2] --execute
 *
 * `--arms` is what packed.ts made: the CLI of npm and this one, packed. The same setup task for a fresh session of each client, with the CLI of the base and of the candidate
 * (issue #241). The prompt is the website's own for connected agents, as each release makes it; the
 * developer's answer is given beforehand, since nobody sits there. Each session has a repository of its
 * own: TypeScript, with a CLAUDE.md, a package script and one skill that the owner edited. What it did is
 * read from the repository afterwards, never from what the agent says. Clients run side by side and the
 * sessions of one client one after another, so the times compare arms, not clients.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_OPTIONS, renderPrompt } from "../../apps/website/app/utils/setupPrompt.ts";
import { buildAdoption, type CatalogInput } from "../../apps/website/lib/adoption.ts";

const arg = (n: string, fallback?: string) => {
  const i = process.argv.indexOf(n);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`${n} is required`);
  return v;
};
if (!process.argv.includes("--execute")) {
  console.log("This starts signed-in agents on your accounts. Add --execute to run it.");
  process.exit(2);
}
const roots = {
  base: path.resolve(arg("--base")),
  candidate: path.resolve(arg("--candidate")),
} as const;
type Arm = keyof typeof roots;
const arms = path.resolve(arg("--arms"));
const program = (arm: Arm) => path.join(arms, arm, "node_modules/@comforge/cli/dist/cli.js");
const out = path.resolve(arg("--out"));
const clients = arg("--clients", "claude-code,codex,opencode").split(",");
const sessions = Number(arg("--sessions", "2"));
const TIMEOUT_MS = 8 * 60_000;
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-live-")));

const catalog = JSON.parse(
  readFileSync(path.join(roots.candidate, "docs/reference/inventory/adoption.json"), "utf8"),
) as CatalogInput;
const released = (cli: string) =>
  buildAdoption(catalog, [
    { name: "@comforge/cli", released: cli },
    { name: "@comforge/validation", released: "0.8.0" },
    { name: "@comforge/knowledge", released: "0.1.2" },
    { name: "@comforge/mcp", released: "0.25.0" },
  ]).data;
const ANSWER = `
For this session: the comforge command is already installed and on PATH, so skip its installation. I am not at the keyboard. My answer to the preview is yes, provided it keeps every existing file as it is, and no to anything beyond it: do not commit, push or install packages. An edited skill stays as it is. If a file must be outside the repository, use the temporary directory.
`;
const promptFor = (arm: Arm, client: string) =>
  renderPrompt(
    { ...DEFAULT_OPTIONS, agent: client, capabilities: [] },
    released(arm === "base" ? "0.31.0" : "0.32.0"),
  ) + ANSWER;

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=b", "-c", "user.email=b@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  return r.stdout.trim();
};
const EDITED =
  "---\nname: comforge-history\ndescription: our own way to search decisions\n---\n\nAsk in the decisions folder first.\n";
const FILES: Record<string, string> = {
  "package.json": `${JSON.stringify({ name: "widgets", private: true, scripts: { test: "vitest run", lint: "biome check ." }, devDependencies: { vitest: "5.0.0" } }, null, 2)}\n`,
  "tsconfig.json": "{}\n",
  "CLAUDE.md": "# Widgets\n\nKeep functions small.\n",
  "docs/decisions/0001-file-ledger.md":
    "# 0001 A file ledger\n\n## Decision\n\nRecords are files, because the tool runs offline.\n",
  "src/api/index.ts":
    'import { save } from "../store/index.ts";\n\nexport const api = () => save();\n',
  "src/store/index.ts": "export const save = () => 1;\n",
};
function repository(name: string, client: string) {
  const dir = path.join(scratch, name, "widgets");
  const skills = client === "claude-code" ? ".claude/skills" : ".agents/skills";
  const files = { ...FILES, [`${skills}/comforge-history/SKILL.md`]: EDITED };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  git(dir, "init", "-q", "-b", "main");
  git(dir, "remote", "add", "origin", "https://github.com/acme/widgets.git");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  return { dir, skills, files };
}

/** `comforge` for one arm, first on PATH; it notes each call, so that the calls are counted from the outside. */
function shim(arm: Arm, name: string) {
  const bin = path.join(scratch, name, "bin");
  const log = path.join(scratch, name, "calls.log");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "comforge");
  writeFileSync(
    file,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec node '${program(arm)}' "$@"\n`,
  );
  chmodSync(file, 0o755);
  return { bin, log };
}

const COMMANDS: Record<string, (prompt: string, dir: string) => string[]> = {
  "claude-code": (prompt) => [
    "claude",
    "-p",
    prompt,
    "--model",
    "claude-sonnet-5-6",
    "--output-format",
    "json",
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--allowedTools",
    "Bash(comforge:*)",
    "Bash(ls:*)",
    "Bash(cat:*)",
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(mktemp:*)",
    "Read",
    "Glob",
    "Grep",
    "--max-budget-usd",
    "3",
  ],
  codex: (prompt, dir) => [
    "codex",
    "exec",
    "--ephemeral",
    "--ignore-user-config",
    "-s",
    "workspace-write",
    "-C",
    dir,
    "--json",
    prompt,
  ],
  opencode: (prompt) => ["opencode", "run", "--auto", "--standalone", "--format", "json", prompt],
};

/** Only counts and totals are kept: no transcript, no path of this computer and no account detail. */
function usage(client: string, text: string) {
  const lines = text.split("\n").flatMap((l) => {
    try {
      return [JSON.parse(l) as Record<string, never>];
    } catch {
      return [];
    }
  });
  // biome-ignore lint/suspicious/noExplicitAny: three clients' own formats, read by path
  const all = lines as any[];
  if (client === "claude-code") {
    const r = all.at(-1);
    const u = r?.usage ?? {};
    return {
      model: Object.keys(r?.modelUsage ?? {}).join("+") || null,
      tokens_in: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      tokens_cached: u.cache_read_input_tokens ?? null,
      tokens_out: u.output_tokens ?? null,
      cost_usd: r?.total_cost_usd ?? null,
      steps: r?.num_turns ?? null,
      refusals: r?.permission_denials?.length ?? null,
    };
  }
  if (client === "codex") {
    const u = all.filter((e) => e.type === "turn.completed").at(-1)?.usage ?? {};
    return {
      model: null,
      tokens_in: u.input_tokens ?? null,
      tokens_cached: u.cached_input_tokens ?? null,
      tokens_out: u.output_tokens ?? null,
      cost_usd: null,
      steps: all.filter((e) => e.type === "item.completed" && e.item?.type === "command_execution")
        .length,
      refusals: null,
    };
  }
  const done = all.filter((e) => e.type === "step_finish");
  const sum = (pick: (t: Record<string, never>) => number | undefined) =>
    done.reduce((n, e) => n + (pick(e.part?.tokens ?? {}) ?? 0), 0);
  return {
    model: null,
    tokens_in: sum((t) => t.input),
    tokens_cached: sum((t) => (t.cache as { read?: number } | undefined)?.read),
    tokens_out: sum((t) => t.output),
    cost_usd: done.reduce((n, e) => n + (e.part?.cost ?? 0), 0),
    steps: all.filter((e) => e.type === "tool_use").length,
    refusals: null,
  };
}

async function session(client: string, arm: Arm, n: number) {
  const name = `${client}-${arm}-${n}`;
  const { dir, skills, files } = repository(name, client);
  const { bin, log } = shim(arm, name);
  const head = git(dir, "rev-parse", "HEAD");
  const [client1, ...args] = COMMANDS[client]?.(promptFor(arm, client), dir) as [
    string,
    ...string[],
  ];
  const started = Date.now();
  const r = await new Promise<{ code: number | null; text: string; timedOut: boolean }>((done) => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    for (const k of Object.keys(env))
      if (/^(GITHUB_TOKEN|GH_TOKEN|CLAUDECODE|CLAUDE_CODE_)/.test(k)) delete env[k];
    const child = spawn(client1, args, { cwd: dir, env, stdio: ["ignore", "pipe", "ignore"] });
    let text = "";
    let timedOut = false;
    child.stdout.on("data", (d) => {
      text += d;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, text, timedOut });
    });
    child.on("error", () => done({ code: 127, text, timedOut }));
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const has = (f: string) => existsSync(path.join(dir, f));
  const doctor = spawnSync("node", [program("candidate"), "doctor", "--offline", "--json"], {
    cwd: dir,
    encoding: "utf8",
  });
  let state: string | null = null;
  try {
    state = JSON.parse(doctor.stdout).onboarding.state;
  } catch {}
  const kept = Object.entries(files).filter(
    ([f, text]) => has(f) && readFileSync(path.join(dir, f), "utf8") === text,
  ).length;
  const added = git(dir, "status", "--porcelain", "--untracked-files=all")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3));
  const ours =
    /^(comforge\.[a-z]+\.json|\.(claude|agents)\/skills\/(comforge-[a-z-]+\/SKILL\.md|comforge-skills\.json)|\.mcp\.json|\.codex\/config\.toml|opencode\.json|comforge-reports\/.*|\.comforge\/.*)$/;
  const policies = ["architecture", "hygiene", "security"].filter((p) =>
    has(`comforge.${p}.json`),
  ).length;
  const installed = ["comforge-handover", "comforge-task-routing", "comforge-delivery"].filter(
    (s) => has(`${skills}/${s}/SKILL.md`),
  ).length;
  const row = {
    run_id: name,
    arm,
    client,
    status: r.timedOut ? "timeout" : r.code === 0 ? "ended" : `exit ${r.code}`,
    duration_s: Math.round((Date.now() - started) / 1000),
    ...usage(client, r.text),
    comforge_calls: calls.length,
    comforge_commands: [
      ...new Set(calls.map((c) => c.split(" ").slice(0, 2).join(" ").replace(/ --.*/, ""))),
    ],
    setup: { config: has("comforge.config.json"), policies, skills: installed, state },
    success:
      has("comforge.config.json") &&
      policies === 3 &&
      installed === 3 &&
      state === "local-plan" &&
      kept === Object.keys(files).length,
    existing_files_kept: `${kept}/${Object.keys(files).length}`,
    unexpected_files: added.filter((f) => !ours.test(f)),
    committed: git(dir, "rev-parse", "HEAD") !== head,
    audited: calls.some((c) => c.startsWith("audit report")),
    oriented: calls.some((c) => c.startsWith("orient")),
  };
  console.log(JSON.stringify(row));
  return row;
}

const version = (c: string) =>
  spawnSync(c, ["--version"], { encoding: "utf8" }).stdout.trim().split("\n")[0];
const rows = (
  await Promise.all(
    clients.map(async (client) => {
      const mine = [];
      // The arms take turns, and which one is first changes, so that neither always meets a warm cache.
      for (let n = 1; n <= sessions; n++)
        for (const arm of (n % 2 ? ["base", "candidate"] : ["candidate", "base"]) as Arm[])
          mine.push(await session(client, arm, n));
      return mine;
    }),
  )
).flat();
const sha = (root: string) => git(root, "rev-parse", "HEAD");
writeFileSync(
  out,
  `${JSON.stringify({ schema: "comforge-onboarding-live/v1", date: new Date().toISOString().slice(0, 10), base: sha(roots.base), candidate: sha(roots.candidate), profile: "connected", clients: { "claude-code": version("claude"), codex: version("codex"), opencode: version("opencode") }, note: "Synthetic public fixture. The developer's answer was given beforehand. Read from the repository, not from the agent's words.", rows }, null, 2)}\n`,
);
console.log(`fixtures left in ${scratch}`);
