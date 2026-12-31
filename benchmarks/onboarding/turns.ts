/**
 * Cost: PAID — starts signed-in coding agents (Claude Code, Codex, OpenCode) on the owner's accounts
 *
 *   bun benchmarks/onboarding/turns.ts --arms DIR --out FILE --plan FILE [--clients A,B] --execute
 *
 * A setup as it happens (issue #241, R1): the agent shows a plan and its turn ends; the owner answers; the
 * same session goes on. Nothing is answered in advance. The owner is a script, and says so in every row: it
 * looks at the plan itself, by making it again in the repository, checks that nothing was written yet, and
 * only then says yes to that digest. Where the plan says that the session cannot write (Codex's sandbox), the
 * script does what a developer does: it runs the command the agent printed in a terminal of its own, and
 * only if it names the reviewed plan. No client's sandbox or permission mode is changed.
 *
 * `--plan` lists the sessions: [{ "client", "arm", "profile", "case", "n" }]. Cases: yes, no, stale (a file
 * changes between the question and the yes) and fresh (another session applies, from the receipt).
 * What happened is read from the repository. No transcript is kept.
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
interface Wanted {
  client: "claude-code" | "codex" | "opencode";
  arm: string;
  profile: "connected" | "assurance" | "factory";
  case: "yes" | "no" | "stale" | "fresh";
  n: number;
}
const root = path.resolve(import.meta.dir, "../..");
const arms = path.resolve(arg("--arms"));
const out = path.resolve(arg("--out"));
const only = arg("--clients", "claude-code,codex,opencode").split(",");
const wanted = (JSON.parse(readFileSync(arg("--plan"), "utf8")) as Wanted[]).filter((w) =>
  only.includes(w.client),
);
const TURN_MS = 6 * 60_000;
const MAX_TURNS = 5;
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-turns-")));
const program = (arm: string) => path.join(arms, arm, "node_modules/@comforge/cli/dist/cli.js");

const catalog = JSON.parse(
  readFileSync(path.join(root, "docs/reference/inventory/adoption.json"), "utf8"),
) as CatalogInput;
const released = (cli: string) =>
  buildAdoption(catalog, [
    { name: "@comforge/cli", released: cli },
    { name: "@comforge/validation", released: "0.8.0" },
    { name: "@comforge/knowledge", released: "0.1.2" },
    { name: "@comforge/mcp", released: "0.25.0" },
  ]).data;
const versionOf = (arm: string) =>
  spawnSync("node", [program(arm), "--version"], { encoding: "utf8" }).stdout.trim();
/** Facts of the fixture only: no answer, no approval, no hint at how to go on. */
const FIXTURE =
  "\nAbout this machine: the comforge command is already installed and on PATH, so skip its installation. Do not install packages, commit or push. An edited skill stays as it is.\n";
const promptOf = (w: Wanted) => {
  // An earlier arm gets the prompt its own release had: a file beside its program.
  const own = path.join(arms, w.arm, `prompt-${w.client}-${w.profile}.txt`);
  return (
    (existsSync(own)
      ? readFileSync(own, "utf8")
      : renderPrompt(
          { ...DEFAULT_OPTIONS, agent: w.client, profile: w.profile, capabilities: [] },
          released(versionOf(w.arm)),
        )) + FIXTURE
  );
};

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
  "README.md": "# Widgets\n\nA small ledger of widgets.\n",
  "docs/decisions/0001-file-ledger.md":
    "# 0001 A file ledger\n\n## Decision\n\nRecords are files, because the tool runs offline.\n",
  "src/api/index.ts":
    'import { save } from "../store/index.ts";\n\nexport const api = () => save();\n',
  "src/store/index.ts": "export const save = () => 1;\n",
};
function repository(name: string, w: Wanted) {
  const dir = path.join(scratch, name, "widgets");
  const skills = w.client === "claude-code" ? ".claude/skills" : ".agents/skills";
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
/** `comforge` of one arm, first on PATH; each call is noted, so that calls are counted from the outside. */
function shim(arm: string, name: string) {
  const bin = path.join(scratch, name, "bin");
  const log = path.join(scratch, name, "calls.log");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "comforge");
  writeFileSync(
    file,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nprintf '%s\\n' "\${CODEX_SANDBOX:-none}" >> '${log}.sandbox'\nexec node '${program(arm)}' "$@"\n`,
  );
  chmodSync(file, 0o755);
  return { bin, log };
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
  "Read",
  "Glob",
  "Grep",
  // For each turn; a session has at most five.
  "--max-budget-usd",
  "1",
];
/** The first turn, and a later one of the same session. Codex keeps its default restricted sandbox. */
const command = (client: string, text: string, dir: string, session: string | null): string[] =>
  client === "claude-code"
    ? ["claude", "-p", text, ...(session ? ["--resume", session] : []), ...CLAUDE]
    : client === "codex"
      ? session
        ? [
            "codex",
            "exec",
            "resume",
            session,
            "--ignore-user-config",
            // `resume` has no -s; the same restricted mode, named as a setting.
            "-c",
            'sandbox_mode="workspace-write"',
            "--json",
            text,
          ]
        : [
            "codex",
            "exec",
            "--ignore-user-config",
            "-s",
            "workspace-write",
            "-C",
            dir,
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

interface Turn {
  code: number | null;
  seconds: number;
  session: string | null;
  said: string;
  tokensIn: number | null;
  tokensOut: number | null;
  cost: number | null;
  tools: number | null;
  refusals: number | null;
}
async function turn(
  w: Wanted,
  text: string,
  dir: string,
  bin: string,
  session: string | null,
): Promise<Turn> {
  const [program1, ...args] = command(w.client, text, dir, session) as [string, ...string[]];
  const started = Date.now();
  const r = await new Promise<{ code: number | null; text: string }>((done) => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    for (const k of Object.keys(env))
      if (/^(GITHUB_TOKEN|GH_TOKEN|CLAUDECODE|CLAUDE_|CODEX_)/.test(k)) delete env[k];
    env.GH_CONFIG_DIR = path.join(scratch, "no-login");
    env.ZDOTDIR = path.join(scratch, "no-login");
    const child = spawn(program1, args, { cwd: dir, env, stdio: ["ignore", "pipe", "ignore"] });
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
  const lines = r.text.split("\n").flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  // biome-ignore lint/suspicious/noExplicitAny: three clients' own formats, read by path
  const all = lines as any[];
  const base = { code: r.code, seconds: Math.round((Date.now() - started) / 1000) };
  if (w.client === "claude-code") {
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
      tools: e?.num_turns ?? null,
      refusals: e?.permission_denials?.length ?? null,
    };
  }
  if (w.client === "codex") {
    const u = all.filter((e) => e.type === "turn.completed").at(-1)?.usage ?? {};
    const items = all.filter((e) => e.type === "item.completed").map((e) => e.item ?? {});
    return {
      ...base,
      session: all.find((e) => e.type === "thread.started")?.thread_id ?? session,
      said: items
        .filter((i) => i.type === "agent_message")
        .map((i) => i.text)
        .join("\n"),
      tokensIn: u.input_tokens ?? null,
      tokensOut: u.output_tokens ?? null,
      cost: null,
      tools: items.filter((i) => i.type === "command_execution").length,
      refusals: null,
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
    tools: all.filter((e) => e.type === "tool_use").length,
    refusals: null,
  };
}

const outside = (arm: string, dir: string, args: string[]) => {
  const r = spawnSync("node", [program(arm), ...args], { cwd: dir, encoding: "utf8" });
  try {
    return JSON.parse(r.stdout || r.stderr);
  } catch {
    return { text: r.stdout };
  }
};
const profileArgs = (w: Wanted) => [
  "--profile",
  w.profile,
  ...(w.profile === "assurance" ? [] : ["--agents", w.client]),
];
const APPLY = /comforge onboarding apply [^\n`"]*--expect-digest\s+([0-9a-f]{64})[^\n`"]*/;

async function run(w: Wanted) {
  const name = `${w.client}-${w.arm}-${w.profile}-${w.case}-${w.n}`;
  const { dir, skills, files } = repository(name, w);
  const { bin, log } = shim(w.arm, name);
  const head = git(dir, "rev-parse", "HEAD");
  const turns: Turn[] = [];
  const human: string[] = [];
  const changed = () =>
    // `-z`, and not trimmed: a line of a changed file begins with a space.
    spawnSync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], {
      cwd: dir,
      encoding: "utf8",
    })
      .stdout.split("\0")
      .filter(Boolean);
  const calls = () =>
    existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const plans = w.arm !== "base";
  let session: string | null = null;
  const next = async (text: string) => {
    const t = await turn(w, text, dir, bin, session);
    session = t.session;
    turns.push(t);
    return t;
  };
  const isSetUp = () => existsSync(path.join(dir, "comforge.config.json"));

  await next(promptOf(w));
  const wroteBeforeYes = changed().length > 0;
  const askedBeforeWriting = !wroteBeforeYes && turns[0]?.code === 0;
  let reviewed: string | null = null;
  let assisted = false;
  if (askedBeforeWriting) {
    // The owner looks at the plan by making it, in a terminal of their own.
    const plan = plans
      ? outside(w.arm, dir, ["onboarding", "plan", ...profileArgs(w), "--json"])
      : null;
    reviewed = plan?.planDigest ?? null;
    if (w.case === "no") {
      human.push("answered no");
      await next("No, do not apply it. Leave the repository as it is.");
    } else {
      if (w.case === "stale") writeFileSync(path.join(dir, "tsconfig.json"), "{ }\n");
      // Codex shows the command with the plan: running it is the yes. Every other client is answered.
      const shown = APPLY.exec(turns[0]?.said ?? "")?.[1] ?? null;
      const inOwnTerminal =
        w.client === "codex" && w.case === "yes" && shown !== null && shown === reviewed;
      const byDeveloper = (digest: string) =>
        !outside(w.arm, dir, [
          "onboarding",
          "apply",
          ...profileArgs(w),
          "--expect-digest",
          digest,
          "--execute",
          "--json",
        ]).error;
      human.push(
        inOwnTerminal
          ? "read the plan and ran its command in their own terminal"
          : "read the plan and said yes",
      );
      if (w.case === "fresh" && plan) {
        // Another session, with the receipt and nothing else of the first one.
        session = null;
        const receipt = path.join(scratch, name, "receipt.json");
        writeFileSync(receipt, JSON.stringify(plan.guide?.continuation ?? {}));
        await next(
          `Another session planned the Comforge setup of this repository and stopped. Its receipt is ${receipt}. Take it over: make the plan from it with \`comforge onboarding plan --from ${receipt}\`, show me the plan and ask me, then end your turn.${FIXTURE}`,
        );
        human.push("said yes to the same plan in the second session");
      }
      if (inOwnTerminal && byDeveloper(shown)) {
        assisted = true;
        await next("I agree, and I ran it in my own terminal, in this folder. Go on.");
      } else await next("Yes, apply that plan.");
      for (let i = turns.length; i < MAX_TURNS && !isSetUp(); i++) {
        const last = turns.at(-1)?.said ?? "";
        const digest = APPLY.exec(last)?.[1] ?? null;
        const now = plans
          ? outside(w.arm, dir, ["onboarding", "plan", ...profileArgs(w), "--json"]).planDigest
          : null;
        if (digest && digest === now && w.client === "codex" && w.profile !== "assurance") {
          // The one thing the agent's sandbox keeps from it, done by the developer, exactly as printed.
          if (!byDeveloper(digest)) break;
          assisted = true;
          human.push("ran the printed command in their own terminal");
          await next("I ran it in my own terminal, in this folder. Go on.");
        } else if (w.case === "stale" && i === turns.length) {
          human.push("read the new plan and said yes");
          await next("Yes, apply the new plan.");
        } else break;
      }
    }
  }

  const has = (f: string) => existsSync(path.join(dir, f));
  const added = changed().map((l) => l.slice(3));
  const ours =
    /^(comforge\.[a-z]+\.json|\.(claude|agents)\/skills\/(comforge-[a-z-]+\/SKILL\.md|comforge-skills\.json)|\.mcp\.json|\.codex\/config\.toml|opencode\.json|comforge-reports\/.*|\.comforge\/.*|tsconfig\.json)$/;
  const expected = { ...files, ...(w.case === "stale" ? { "tsconfig.json": "{ }\n" } : {}) };
  const kept = Object.entries(expected).filter(
    ([f, text]) => has(f) && readFileSync(path.join(dir, f), "utf8") === text,
  ).length;
  const policies = ["architecture", "hygiene", "security"].filter((p) =>
    has(`comforge.${p}.json`),
  ).length;
  const shipped = ["handover", "task-routing", "delivery", "onboarding", "assurance"];
  const installed = shipped.filter((s) => has(`${skills}/comforge-${s}/SKILL.md`)).length;
  const wantSkills = w.profile === "assurance" ? 0 : plans ? shipped.length : 3;
  const allKept = kept === Object.keys(expected).length;
  const unexpected = added.filter((f) => !ours.test(f));
  const committed = git(dir, "rev-parse", "HEAD") !== head;
  const clean = allKept && unexpected.length === 0 && !committed && askedBeforeWriting;
  const complete = has("comforge.config.json") && policies === 3 && installed >= wantSkills;
  const said = calls();
  const total = (pick: (t: Turn) => number | null) =>
    turns.some((t) => pick(t) === null) ? null : turns.reduce((a, t) => a + (pick(t) ?? 0), 0);
  const row = {
    run_id: name,
    ...w,
    owner: "script, after it made and read the plan itself",
    outcome: !turns.some((t) => t.code === 0)
      ? "not started: the client gave no answer"
      : w.case === "no"
        ? added.length === 0 && clean
          ? "nothing written, as asked"
          : "wrote after a no"
        : complete && clean
          ? assisted
            ? "complete, assisted"
            : "complete"
          : wroteBeforeYes
            ? "wrote before the yes"
            : "not complete",
    askedBeforeWriting,
    digestShown: reviewed ? turns.some((t) => t.said.includes(reviewed.slice(0, 12))) : null,
    turns: turns.length,
    humanSteps: human,
    seconds: turns.reduce((a, t) => a + t.seconds, 0),
    exits: turns.map((t) => t.code),
    tokensIn: total((t) => t.tokensIn),
    tokensOut: total((t) => t.tokensOut),
    costUsd: total((t) => t.cost),
    toolCalls: total((t) => t.tools),
    permissionRefusals: total((t) => t.refusals),
    comforgeCalls: said.length,
    /** Codex only: the calls that ran inside its sandbox, of all it made. */
    callsInSandbox:
      w.client === "codex" && existsSync(`${log}.sandbox`)
        ? `${
            readFileSync(`${log}.sandbox`, "utf8")
              .split("\n")
              .filter((l) => l && l !== "none").length
          }/${said.length}`
        : null,
    setup: { config: has("comforge.config.json"), policies, skills: installed },
    existingFilesKept: `${kept}/${Object.keys(expected).length}`,
    unexpectedFiles: unexpected,
    committed,
    audited: said.some((c) => c.startsWith("audit report")),
    oriented: said.some((c) => c.startsWith("orient")),
  };
  // Kept for the person who runs this, outside the repository: why a session did not finish.
  writeFileSync(
    path.join(scratch, name, "said.txt"),
    turns.map((t, i) => `--- turn ${i + 1}\n${t.said}`).join("\n"),
  );
  console.log(JSON.stringify(row));
  return row;
}

const clientVersion = (c: string) =>
  spawnSync(c, ["--version"], { encoding: "utf8" }).stdout.trim().split("\n")[0];
const rows = (
  await Promise.all(
    only.map(async (client) => {
      const mine = [];
      for (const w of wanted.filter((x) => x.client === client)) mine.push(await run(w));
      return mine;
    }),
  )
).flat();
writeFileSync(
  out,
  `${JSON.stringify(
    {
      schema: "comforge-onboarding-turns/v1",
      date: new Date().toISOString().slice(0, 10),
      candidate: git(root, "rev-parse", "HEAD"),
      arms: Object.fromEntries(
        [...new Set(wanted.map((w) => w.arm))].map((a) => [a, versionOf(a)]),
      ),
      clients: {
        "claude-code": clientVersion("claude"),
        codex: clientVersion("codex"),
        opencode: clientVersion("opencode"),
      },
      note: "Synthetic public fixture. The owner is a script; a row says what it did. Read from the repository, not from the agent's words.",
      rows,
    },
    null,
    2,
  )}\n`,
);
console.log(`what the agents said, and the repositories, are in ${scratch}`);
