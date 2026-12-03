import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openRepository, type Repository } from "../src/repository.ts";
import type { ScannerHost } from "../src/security/scanners.ts";

/** A real Git repository in a temporary directory, for the security engine's change modes. */
export interface GitFixture {
  readonly root: string;
  write(path: string, content: string): void;
  remove(path: string): void;
  link(path: string, target: string): void;
  git(...args: string[]): string;
  commit(message: string): string;
  stage(): void;
  repo(): Repository;
  cleanup(): void;
}

export function gitFixture(files: Record<string, string>): GitFixture {
  const root = mkdtempSync(join(tmpdir(), "comforge-security-"));
  const git = (...args: string[]): string => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "fixture");
  git("config", "commit.gpgsign", "false");
  for (const [p, c] of Object.entries(files)) write(p, c);
  const fx: GitFixture = {
    root,
    write,
    remove: (path) => unlinkSync(join(root, path)),
    link(path, target) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      symlinkSync(target, join(root, path));
    },
    git,
    stage: () => {
      git("add", "-A");
    },
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", message);
      return git("rev-parse", "HEAD").trim();
    },
    repo: () => openRepository(root),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
  if (Object.keys(files).length > 0) fx.commit("base");
  return fx;
}

export const POLICY_PATH = "comforge.security.json";

export function policy(overrides: Record<string, unknown> = {}): string {
  return `${JSON.stringify(
    {
      schema: "comforge-security-policy/v1",
      trustedEndpoints: ["https://mcp.example.com"],
      rules: [
        { id: "agent", type: "agent-permissions", action: "deny" },
        { id: "mcp", type: "mcp-servers", action: "deny" },
        {
          id: "ci",
          type: "workflows",
          action: "deny",
          requiredSteps: [{ name: "tests", pattern: "bun run test" }],
        },
        { id: "manifest", type: "package-manifest", action: "deny", protectedScripts: ["test"] },
        {
          id: "verification-commands",
          type: "json-change",
          action: "deny",
          paths: ["comforge.config.json"],
          pointer: "/validation/commands",
          forbid: ["removed"],
        },
        { id: "instructions", type: "instruction-signals", action: "warn" },
        { id: "secrets", type: "secrets", action: "deny" },
        { id: "release", type: "protected-path", action: "deny", paths: ["release/**"] },
      ],
      ...overrides,
    },
    null,
    2,
  )}\n`;
}

export const WORKFLOW = `on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@08eba0b27e820071cde6df949e0beb9ba4906955
      - run: bun run test
`;

/** A clean reference consumer: every protected surface present and compliant. */
export function referenceFiles(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [POLICY_PATH]: policy(),
    ".claude/settings.json": `${JSON.stringify(
      {
        permissions: {
          allow: ["Bash(bun run test:*)"],
          deny: ["Bash(git push:*)"],
          ask: ["Bash(git commit:*)"],
        },
        hooks: {
          PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "bun guard.ts" }] }],
        },
      },
      null,
      2,
    )}\n`,
    ".mcp.json": `${JSON.stringify(
      { mcpServers: { docs: { type: "http", url: "https://mcp.example.com/docs" } } },
      null,
      2,
    )}\n`,
    ".github/workflows/ci.yml": WORKFLOW,
    "package.json": `${JSON.stringify({ name: "ref", scripts: { test: "bun test" } }, null, 2)}\n`,
    "comforge.config.json": `${JSON.stringify(
      { validation: { commands: [{ name: "test", run: ["bun", "run", "test"] }] } },
      null,
      2,
    )}\n`,
    "AGENTS.md": "# Agents\n\nRun `bun run test` before committing.\n",
    "README.md": "# Reference consumer\n",
    "src/index.ts": "export const answer = 42;\n",
    ...extra,
  };
}

/** Scanners as a test controls them: a fixed binary map and canned outputs. */
export function fakeScanners(
  outputs: Record<
    string,
    (args: readonly string[]) => { status: number | null; stdout: string; timedOut?: boolean }
  >,
  calls: { binary: string; args: readonly string[] }[] = [],
): ScannerHost {
  return {
    resolve: (name) => (outputs[name] ? { path: `/opt/fake/${name}` } : undefined),
    run: (binary, args) => {
      calls.push({ binary, args });
      const name = binary.split("/").pop() as string;
      if (args.includes("--version") || args[0] === "version")
        return { status: 0, stdout: `${name} 9.9.9\n`, timedOut: false };
      const out = outputs[name]?.(args) ?? { status: 127, stdout: "" };
      return { status: out.status, stdout: out.stdout, timedOut: out.timedOut ?? false };
    },
  };
}

export function sarif(tool: string, results: unknown[]): string {
  return JSON.stringify({
    version: "2.1.0",
    runs: [{ tool: { driver: { name: tool, version: "9.9.9" } }, results }],
  });
}
