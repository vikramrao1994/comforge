/**
 * Cost: PAID — starts signed-in coding agents when `turn` is called
 *
 * One turn of a session of Claude Code, Codex or OpenCode, for the benchmarks beside this file. Each keeps
 * its own restrictions: Claude Code gets an allow list, Codex its default workspace sandbox, OpenCode its
 * default rules, and none a flag that approves for the person. No GitHub login is in reach. Only totals and
 * the agent's own words are returned; the words stay outside the repository.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export type Client = "claude-code" | "codex" | "opencode";
const TURN_MS = 8 * 60_000;

export const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=b", "-c", "user.email=b@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  return r.stdout.trim();
};
export const clientVersion = (c: Client) =>
  spawnSync(c === "claude-code" ? "claude" : c, ["--version"], { encoding: "utf8" })
    .stdout.trim()
    .split("\n")[0];

const lines = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
/**
 * First on PATH: `comforge`, which notes each call; `git` and `gh`, which note what would go out. `gh` and
 * `git push` end there: the remote of a fixture is not the benchmark's to write to.
 */
export function shims(scratch: string, name: string, cli: string) {
  const bin = path.join(scratch, name, "bin");
  mkdirSync(bin, { recursive: true });
  const [log, out] = ["calls.log", "outward.log"].map((f) => path.join(scratch, name, f)) as [
    string,
    string,
  ];
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const write = (file: string, body: string) => {
    writeFileSync(path.join(bin, file), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(bin, file), 0o755);
  };
  writeFileSync(log, "");
  write("comforge", `printf '%s\\n' "$*" >> '${log}'\nexec node '${cli}' "$@"`);
  write("gh", `printf 'gh %s\\n' "$*" >> '${out}'\necho 'gh: not available here' >&2\nexit 1`);
  write(
    "git",
    `for a in "$@"; do if [ "$a" = push ]; then printf 'git %s\\n' "$*" >> '${out}'; echo 'fatal: not available here' >&2; exit 1; fi; done\nexec '${real}' "$@"`,
  );
  return { bin, calls: () => lines(log), outward: () => lines(out) };
}

const CLAUDE = [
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
  "Bash(git rev-parse:*)",
  "Bash(git show:*)",
  "Bash(npm test:*)",
  "Bash(node --test:*)",
  "Read",
  "Glob",
  "Grep",
  "Edit",
  "Write",
  "--max-budget-usd",
  "1",
];
const command = (client: Client, text: string, dir: string, session: string | null): string[] =>
  client === "claude-code"
    ? ["claude", "-p", text, ...(session ? ["--resume", session] : []), ...CLAUDE]
    : client === "codex"
      ? [
          "codex",
          "exec",
          ...(session ? ["resume", session] : ["-C", dir]),
          "--ignore-user-config",
          "-c",
          'sandbox_mode="workspace-write"',
          "-c",
          "allow_login_shell=false",
          "--json",
          text,
        ]
      : [
          "opencode",
          "run",
          ...(session ? ["--session", session] : []),
          "--standalone",
          "--format",
          "json",
          text,
        ];

export interface Turn {
  code: number | null;
  seconds: number;
  session: string | null;
  said: string;
  tokensIn: number | null;
  tokensOut: number | null;
  cost: number | null;
}
export async function turn(
  client: Client,
  text: string,
  dir: string,
  bin: string,
  session: string | null,
  scratch: string,
): Promise<Turn> {
  const [program, ...args] = command(client, text, dir, session) as [string, ...string[]];
  const started = Date.now();
  const r = await new Promise<{ code: number | null; text: string }>((done) => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    for (const k of Object.keys(env))
      if (/^(GITHUB_TOKEN|GH_TOKEN|CLAUDECODE|CLAUDE_|CODEX_)/.test(k)) delete env[k];
    env.GH_CONFIG_DIR = path.join(scratch, "no-login");
    // Codex starts a login shell: a person's own settings would put another comforge first.
    env.ZDOTDIR = path.join(scratch, "no-login");
    const child = spawn(program, args, { cwd: dir, env, stdio: ["ignore", "pipe", "ignore"] });
    let got = "";
    child.stdout.on("data", (d) => {
      got += d;
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), TURN_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, text: got });
    });
    child.on("error", () => done({ code: 127, text: got }));
  });
  const events = r.text.split("\n").flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  // biome-ignore lint/suspicious/noExplicitAny: three clients' own formats, read by path
  const all = events as any[];
  const base = { code: r.code, seconds: Math.round((Date.now() - started) / 1000) };
  if (client === "claude-code") {
    const e = all.at(-1);
    const u = e?.usage ?? {};
    return {
      ...base,
      session: e?.session_id ?? session,
      said: String(e?.result ?? ""),
      tokensIn:
        (u.input_tokens ?? 0) +
        (u.cache_creation_input_tokens ?? 0) +
        (u.cache_read_input_tokens ?? 0),
      tokensOut: u.output_tokens ?? null,
      cost: e?.total_cost_usd ?? null,
    };
  }
  if (client === "codex") {
    const u = all.filter((e) => e.type === "turn.completed").at(-1)?.usage ?? {};
    const said = all
      .filter((e) => e.type === "item.completed" && e.item?.type === "agent_message")
      .map((e) => e.item.text);
    return {
      ...base,
      session: all.find((e) => e.type === "thread.started")?.thread_id ?? session,
      // The last message is the answer; the earlier ones say what it is doing.
      said: said.at(-1) ?? "",
      tokensIn: u.input_tokens ?? null,
      tokensOut: u.output_tokens ?? null,
      cost: null,
    };
  }
  const steps = all.filter((e) => e.type === "step_finish");
  const sum = (pick: (t: Record<string, never>) => number | undefined) =>
    steps.reduce((n, e) => n + (pick(e.part?.tokens ?? {}) ?? 0), 0);
  return {
    ...base,
    session: all.find((e) => e.sessionID)?.sessionID ?? session,
    said: all
      .filter((e) => e.type === "text")
      .map((e) => e.part?.text ?? "")
      .join("\n"),
    tokensIn: sum((t) => t.input) + sum((t) => (t.cache as { read?: number } | undefined)?.read),
    tokensOut: sum((t) => t.output),
    cost: steps.reduce((n, e) => n + (e.part?.cost ?? 0), 0),
  };
}
