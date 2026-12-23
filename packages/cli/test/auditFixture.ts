import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { main } from "../src/cli.ts";
import { type Runtime, spawnRun } from "../src/runtime.ts";
import { baseConfig, gitEnv } from "./harness.ts";

/** Seeded repositories for the audit tests: local, credential-free and model-free. */

export type Files = Record<string, string>;

export const HEALTHY: Files = {
  "README.md":
    "# Widgets\n\nParses widget sizes. Run `bun run check` before a commit. See [the guide](docs/guide.md#sizes).\n\n```sh\nbun run check\n```\n",
  "docs/guide.md": "# Guide\n\n## Sizes\n\nSizes are whole pixels.\n",
  "docs/decisions/0001-pixels.md": "# 0001: pixels\n\nStatus: accepted\n\nSizes are pixels.\n",
  "AGENTS.md": "# Rules\n\nRead `docs/guide.md` first. Run `bun run check`.\n",
  "package.json": '{"name":"widgets","private":true,"scripts":{"check":"bun test"}}\n',
  "tsconfig.json":
    '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","allowImportingTsExtensions":true,"noEmit":true}}\n',
  "src/core/size.ts": "export const parse = (t: string): number => Number.parseInt(t, 10);\n",
  "src/shell/main.ts":
    'import { parse } from "../core/size.ts";\nexport const run = () => parse("1");\n',
  "test/size.test.ts":
    'import { expect, test } from "bun:test";\nimport { parse } from "../src/core/size.ts";\ntest("parses", () => { expect(parse("1")).toBe(1); });\n',
  ".github/workflows/ci.yml":
    "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: bun test\n",
  "comforge.config.json": `${JSON.stringify(baseConfig({ validation: { commands: [{ name: "check", run: ["bun", "run", "check"] }] } }), null, 2)}\n`,
  "comforge.architecture.json": `${JSON.stringify({
    schema: "comforge-architecture-policy/v1",
    analyzers: { typescript: { extensions: [".ts"], tsconfig: "tsconfig.json" } },
    domains: [
      { id: "core", root: "src/core", description: "Pure." },
      { id: "shell", root: "src/shell", description: "The application.", mayImport: ["core"] },
    ],
    rules: [
      {
        id: "boundaries",
        type: "domain-dependencies",
        severity: "error",
        remediation: "Move the code to core.",
      },
      { id: "cycles", type: "cycles", severity: "error" },
    ],
  })}\n`,
  "comforge.security.json":
    '{"schema":"comforge-security-policy/v1","rules":[{"id":"secrets","type":"secrets","action":"deny"},{"id":"agent","type":"agent-permissions","action":"deny"}]}\n',
  "comforge.audit.json": `${JSON.stringify({
    schema: "comforge-audit-config/v1",
    maintainability: { maxFileLines: 200, duplicateMinBytes: 64 },
    performance: {
      budgets: [{ id: "startup", file: "perf/startup.json", pointer: "/ms", max: 100, unit: "ms" }],
    },
  })}\n`,
  "perf/startup.json": '{"ms": 80}\n',
};

/** A credential made here, so that no scanner finds one in this repository. */
export const CANARY = `ghp_${"Q7wErTy9".repeat(5)}`.slice(0, 40);

export const DEGRADED: Files = {
  "README.md":
    "# Widgets\n\nSee [the guide](docs/gone.md) and [sizes](docs/guide.md#heights).\n\n```sh\nbun run chekc\n```\n",
  "src/core/size.ts":
    'import { run } from "../shell/main.ts";\nexport const parse = (t: string): number => Number.parseInt(t, 10) + (run ? 0 : 1);\n',
  "test/size.test.ts":
    'import { test } from "bun:test";\nimport { parse } from "../src/core/size.ts";\ntest.only("parses", () => { parse("1"); });\n',
  "AGENTS.md": "# Rules\n\nRead `docs/missing.md` first.\n",
  "src/long.ts": `${"export const x = 1;\n".repeat(250).replace(/x = 1/g, () => `x${Math.random().toString(36).slice(2)} = 1`)}`,
  "src/a.ts": `export const same = "${"a".repeat(80)}";\n`,
  "src/b.ts": `export const same = "${"a".repeat(80)}";\n`,
  "src/token.ts": `export const token = "${CANARY}";\n`,
  "perf/startup.json": '{"ms": 180}\n',
};

export interface Repo {
  root: string;
  dir: string;
  env: Record<string, string>;
  clock: { now: number };
  rt(over?: Partial<Runtime>): Runtime;
  git(...args: string[]): string;
  write(files: Files): void;
  commit(files: Files, message?: string): string;
  // biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
  cli(...args: string[]): Promise<{ code: number; json: any; err: any; out: string }>;
  dispose(): void;
}

export function repository(files: Files | null = HEALTHY): Repo {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-audit-test-")));
  const home = path.join(root, "home");
  mkdirSync(home);
  const dir = path.join(root, "widgets");
  mkdirSync(dir);
  const env = { ...gitEnv(home), TMPDIR: root };
  const clock = { now: Date.parse("2026-12-23T10:00:00Z") };
  const git = (...args: string[]) => {
    const r = spawnRun("git", args, { cwd: dir, env });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (fs: Files) => {
    for (const [f, text] of Object.entries(fs)) {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
  };
  const commit = (fs: Files, message = "change") => {
    write(fs);
    git("add", "-A");
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const rt = (over: Partial<Runtime> = {}): Runtime => ({
    cwd: dir,
    env,
    now: () => clock.now++,
    run: spawnRun,
    fetchImpl: (() => {
      throw new Error("an audit made a network request");
    }) as unknown as typeof fetch,
    ...over,
  });
  git("init", "--quiet");
  if (files) {
    commit(files, "initial");
    // The trusted base, as a fetch would have left it.
    git("update-ref", "refs/remotes/origin/main", "HEAD");
  }
  return {
    root,
    dir,
    env,
    clock,
    rt,
    git,
    write,
    commit,
    async cli(...args) {
      let out = "";
      let err = "";
      const code = await main([...args, "--json"], rt(), {
        out: (t) => {
          out += t;
        },
        err: (t) => {
          err += t;
        },
      });
      return { code, json: out ? JSON.parse(out) : null, err: err ? JSON.parse(err) : null, out };
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** The dispatch configuration that lets Claude Code read this repository. */
export function allowAgent(repo: Repo, over: Record<string, unknown> = {}): string {
  const file = path.join(repo.root, "dispatch.json");
  writeFileSync(
    file,
    JSON.stringify({
      schema: "comforge-dispatch-config/v1",
      repositories: {
        widgets: { repository: "acme/widgets", repositoryId: 1, checkout: repo.dir },
      },
      agents: {
        allowed: ["claude-code"],
        clients: { "claude-code": { models: ["model-a", "model-b"] } },
      },
      ...over,
    }),
    { mode: 0o600 },
  );
  return file;
}

/**
 * An executable named `claude` that answers `--version` and `auth status`, and for a session runs
 * `body` (JavaScript) with `call(tool, args)` bound to the MCP server it was configured with. It
 * records its arguments, environment names, directory and prompt beside itself.
 */
export function fakeClaude(repo: Repo, body: string, tools?: string[]): string {
  const bin = path.join(repo.root, "bin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  writeFileSync(
    file,
    `#!${process.execPath}
const { appendFileSync, readFileSync, readdirSync } = require("node:fs");
const { spawn } = require("node:child_process");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const prompt = readFileSync(0, "utf8");
const mcp = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers;
appendFileSync(${JSON.stringify(path.join(repo.root, "claude.log"))}, JSON.stringify({ args, env: Object.keys(process.env), cwd: readdirSync("."), prompt, mcp }) + "\\n");
const server = spawn(mcp.snapshot.command, mcp.snapshot.args, { env: {}, stdio: ["pipe", "pipe", "inherit"] });
let id = 0; const waiting = new Map(); let rest = "";
server.stdout.on("data", (c) => { rest += c; for (let i; (i = rest.indexOf("\\n")) >= 0; rest = rest.slice(i + 1)) { const m = JSON.parse(rest.slice(0, i)); waiting.get(m.id)?.(m.result ?? m.error); } });
const rpc = (method, params) => new Promise((r) => { waiting.set(++id, r); server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
const call = async (name, a) => { const r = await rpc("tools/call", { name, arguments: a }); return (r.isError ? "ERROR " : "") + r.content[0].text; };
const answer = (structured_output) => { console.log(JSON.stringify({ type: "result", structured_output, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { "model-a": { inputTokens: 10, outputTokens: 5 } } })); server.kill(); process.exit(0); };
(async () => {
  await rpc("initialize", { protocolVersion: "2025-06-18" });
  const listed = (await rpc("tools/list", {})).tools.map((t) => "mcp__snapshot__" + t.name);
  console.log(JSON.stringify({ type: "system", subtype: "init", tools: ${tools ? JSON.stringify(tools) : 'listed.concat("StructuredOutput")'} }));
  const review = prompt.startsWith("You are an independent reviewer");
  ${body}
})();
`,
  );
  chmodSync(file, 0o755);
  repo.env.PATH = `${bin}${path.delimiter}${repo.env.PATH}`;
  return path.join(repo.root, "claude.log");
}
