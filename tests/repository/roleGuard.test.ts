import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run as contractCli } from "../../tooling/agents/contract.ts";
import { judge } from "../../tooling/agents/ownership.ts";
import {
  CONTRACT_SCHEMA,
  type Context,
  type Contract,
  decide,
  EXPLORER,
  globToRegExp,
  type HookEvent,
  hardDeny,
  IMPLEMENTER,
  isProtected,
  parseContract,
} from "../../tooling/agents/policy.ts";

const REPO = path.resolve(import.meta.dir, "../..");
const WT = "/work/repo";
const NOW = new Date("2026-12-08T12:00:00Z");

const contract = (over: Partial<Contract> = {}): Contract => ({
  schema: CONTRACT_SCHEMA,
  task: "T1",
  role: IMPLEMENTER,
  worktree: WT,
  allowedWrites: ["tooling/docs/**", "tests/docs/pages.test.ts"],
  commands: ["bun tooling/docs/generate.ts --check"],
  createdAt: "2026-12-08T11:00:00Z",
  expiresAt: "2026-12-08T15:00:00Z",
  ...over,
});

const ctx = (over: Partial<Context> = {}): Context => ({
  readRoots: [WT, "/tmp"],
  contracts: [contract()],
  contractProblems: [],
  facts: (p) => ({ realPath: p, isSymlink: false }),
  ...over,
});

const call = (agent_type: string | undefined, tool_name: string, tool_input: Record<string, unknown>): HookEvent => ({
  hook_event_name: "PreToolUse",
  agent_type,
  agent_id: agent_type ? "a1" : undefined,
  tool_name,
  tool_input,
  cwd: WT,
});

const allowed = (e: HookEvent, c = ctx()) => decide(e, c).allow;

describe("identity: only the two guarded roles are narrowed", () => {
  test("the primary session (no agent_type) and built-in agents pass through unchanged", () => {
    for (const t of [undefined, "general-purpose", "Explore", "Plan", "claude-code-guide"]) {
      expect(allowed(call(t, "Bash", { command: "git push origin main" }), ctx({ contracts: [] }))).toBe(true);
      expect(allowed(call(t, "Write", { file_path: `${WT}/.claude/settings.json` }), ctx({ contracts: [] }))).toBe(true);
    }
  });
  test("an agent_id alone does not make a call guarded, and does not lock out the primary", () => {
    expect(allowed({ ...call(undefined, "Bash", { command: "rm -rf x" }), agent_id: "a9" })).toBe(true);
  });
});

describe("repository-explorer", () => {
  const ex = (tool: string, input: Record<string, unknown>) => allowed(call(EXPLORER, tool, input));
  test("reads, read-only shell and knowledge reads are allowed", () => {
    expect(ex("Read", { file_path: `${WT}/packages/core/src/index.ts` })).toBe(true);
    expect(ex("Grep", { pattern: "decide", path: `${WT}/tooling` })).toBe(true);
    expect(ex("Bash", { command: "git log --oneline -5" })).toBe(true);
    expect(ex("Bash", { command: "rg -n routeTask tooling | head -20" })).toBe(true);
    expect(ex("Bash", { command: `cd ${WT} && git status --short` })).toBe(true);
    expect(ex("Bash", { command: 'bun run harness -- knowledge search "published harness" --json' })).toBe(true);
    expect(ex("Bash", { command: 'bun tooling/route.ts "release a package"' })).toBe(true);
    expect(ex("mcp__comforge__comforge_knowledge_search", { query: "x" })).toBe(true);
    expect(ex("SubagentHandback", { message: "FINDINGS" })).toBe(true);
  });
  test("writes, mutation, network, chaining and nesting are refused", () => {
    expect(ex("Write", { file_path: `${WT}/x.ts`, content: "" })).toBe(false);
    expect(ex("Edit", { file_path: `${WT}/x.ts` })).toBe(false);
    for (const command of [
      "git commit -m x",
      "git push",
      "git checkout -- .",
      "git -c core.pager=sh log",
      "git diff --output=/tmp/x",
      "git branch -D main",
      "echo x > file",
      "cat a >> b",
      "ls; rm -rf .",
      "ls && touch x",
      "echo $(whoami)",
      "echo `id`",
      "sed -i s/a/b/ f",
      "find . -delete",
      "find . -exec rm {} ;",
      "curl https://example.com",
      "gh pr merge 1",
      'python3 -c \'open("x","w")\'',
      "node -e 1",
      "bun -e 1",
      "awk '{print > \"x\"}' f",
      "xargs rm",
      "tee out.txt",
      "bun install",
      "bun run harness:install",
      "npx something",
      "cat 'unbalanced",
      "bun tooling/docs/generate.ts",
    ]) {
      expect({ command, allowed: ex("Bash", { command }) }).toEqual({ command, allowed: false });
    }
    expect(ex("Bash", { command: "git status", run_in_background: true })).toBe(false);
    expect(ex("Agent", { subagent_type: "bounded-implementer", prompt: "x" })).toBe(false);
    expect(ex("Task", { prompt: "x" })).toBe(false);
    expect(ex("SendMessage", { to: "a2", message: "x" })).toBe(false);
    expect(ex("WebFetch", { url: "https://example.com" })).toBe(false);
    expect(ex("mcp__github__create_pull_request", {})).toBe(false);
    expect(ex("mcp__plugin_github__merge_pull_request", {})).toBe(false);
    expect(ex("SomeFutureTool", {})).toBe(false);
  });
  test("credential paths and paths outside the checkouts are unreadable, by any tool", () => {
    expect(ex("Read", { file_path: `${WT}/apps/some-host/.dev.vars` })).toBe(false);
    expect(ex("Read", { file_path: `${WT}/.env.production` })).toBe(false);
    expect(ex("Read", { file_path: `${WT}/.ssh/id_ed25519` })).toBe(false);
    expect(ex("Read", { file_path: `${WT}/.config/gh/hosts.yml` })).toBe(false);
    expect(ex("Read", { file_path: `${WT}/../../etc/passwd` })).toBe(false);
    expect(ex("Bash", { command: "cat .env" })).toBe(false);
    expect(ex("Bash", { command: "cat ~/.npmrc" })).toBe(false);
    expect(ex("Bash", { command: "cd /etc && cat hosts" })).toBe(false);
  });
});

describe("bounded-implementer", () => {
  const im = (tool: string, input: Record<string, unknown>, c = ctx()) => allowed(call(IMPLEMENTER, tool, input), c);
  test("allowed writes and validation commands pass through to the native checks", () => {
    expect(im("Write", { file_path: `${WT}/tooling/docs/new.ts`, content: "" })).toBe(true);
    expect(im("Edit", { file_path: `${WT}/tests/docs/pages.test.ts` })).toBe(true);
    expect(im("Bash", { command: "bun test --isolate tests/docs/pages.test.ts" })).toBe(true);
    expect(im("Bash", { command: `cd ${WT} && bun run typecheck` })).toBe(true);
    expect(im("Bash", { command: "bunx biome check tooling/docs" })).toBe(true);
    expect(im("Bash", { command: "bun tooling/docs/generate.ts --check" })).toBe(true);
  });
  test("writes outside the contract, to protected paths and through links are refused", () => {
    expect(im("Write", { file_path: `${WT}/packages/core/src/index.ts` })).toBe(false);
    expect(im("Write", { file_path: `${WT}/tooling/docs/../../packages/core/src/x.ts` })).toBe(false);
    expect(im("Write", { file_path: "/elsewhere/tooling/docs/x.ts" })).toBe(false);
    expect(im("Write", { file_path: "tooling/docs/relative.ts" })).toBe(true); // resolved against cwd = worktree
    for (const p of [
      ".claude/settings.json",
      ".claude/agents/bounded-implementer.md",
      "comforge.security.json",
      "comforge.security-baseline.json",
      "harness/package.json",
      ".github/workflows/ci.yml",
      "releases/records/cli/0.18.2/RELEASE.json",
      "tooling/agents/policy.ts",
      "tooling/agent-hook.sh",
      "package.json",
      "packages/cli/package.json",
      "bun.lock",
      "CLAUDE.md",
      "skills/x/SKILL.md",
      "context/routing.json",
      ".git/config",
    ]) {
      // even a contract that tries to grant them
      const c = ctx({ contracts: [contract({ allowedWrites: ["**"] })] });
      expect({ p, allowed: im("Write", { file_path: `${WT}/${p}` }, c) }).toEqual({ p, allowed: false });
    }
    const link = ctx({ facts: () => ({ realPath: `${WT}/tooling/docs/x.ts`, isSymlink: true }) });
    expect(im("Write", { file_path: `${WT}/tooling/docs/x.ts` }, link)).toBe(false);
    const redirected = ctx({ facts: () => ({ realPath: "/etc/x.ts", isSymlink: false }) });
    expect(im("Write", { file_path: `${WT}/tooling/docs/x.ts` }, redirected)).toBe(false);
  });
  test("commands beyond the defaults and the contract are refused; a contract cannot grant forbidden ones", () => {
    expect(im("Bash", { command: "bun tooling/docs/snippets.ts" })).toBe(false);
    expect(im("Bash", { command: "git add -A" })).toBe(false);
    expect(im("Bash", { command: "bunx biome check --write ." })).toBe(false);
    expect(im("Bash", { command: "bun test --isolate x", run_in_background: true })).toBe(false);
    expect(im("Bash", { command: "cd /tmp && bun run lint" })).toBe(false);
    expect(parseContract({ ...contract(), commands: ["git push"] }, NOW)).toContain("never permitted");
    expect(parseContract({ ...contract(), commands: ["bun run lint && rm -rf ."] }, NOW)).toContain("never permitted");
  });
  test("a missing, malformed or expired contract refuses every call but the handback (fail-closed)", () => {
    const none = ctx({ contracts: [], contractProblems: ["T1.json: expired at 2026-12-08T10:00:00Z"] });
    expect(im("Read", { file_path: `${WT}/README.md` }, none)).toBe(false);
    expect(im("Bash", { command: "ls" }, none)).toBe(false);
    expect(im("SubagentHandback", { message: "BLOCKED" }, none)).toBe(true);
    expect(decide(call(IMPLEMENTER, "Read", { file_path: `${WT}/README.md` }), none)).toMatchObject({
      allow: false,
      reason: expect.stringContaining("expired"),
    });
  });
});

describe("contracts", () => {
  test("only a complete, bounded, unexpired contract parses", () => {
    expect(parseContract(contract(), NOW)).toMatchObject({ task: "T1" });
    expect(parseContract({ ...contract(), role: "repository-explorer" }, NOW)).toContain("role");
    expect(parseContract({ ...contract(), worktree: "relative/path" }, NOW)).toContain("worktree");
    expect(parseContract({ ...contract(), allowedWrites: [] }, NOW)).toContain("empty");
    expect(parseContract({ ...contract(), allowedWrites: ["../outside/**"] }, NOW)).toContain("repository-relative");
    expect(parseContract({ ...contract(), allowedWrites: ["/abs/**"] }, NOW)).toContain("repository-relative");
    expect(parseContract({ ...contract(), task: "../x" }, NOW)).toContain("identifier");
    expect(parseContract({ ...contract(), expiresAt: "2026-12-08T11:30:00Z" }, NOW)).toContain("expired");
    expect(parseContract({ ...contract(), expiresAt: "2026-12-10T11:00:00Z" }, NOW)).toContain("24 hours");
    expect(parseContract("nope", NOW)).toBe("not an object");
  });
  test("globs match within and across segments only as written", () => {
    expect(globToRegExp("tooling/docs/**").test("tooling/docs/a/b.ts")).toBe(true);
    expect(globToRegExp("tooling/docs/*").test("tooling/docs/a/b.ts")).toBe(false);
    expect(globToRegExp("tests/*.test.ts").test("tests/a.test.ts")).toBe(true);
    expect(globToRegExp("src/util/a").test("src/util/ab.ts")).toBe(false);
    expect(isProtected("apps/some-host/wrangler.jsonc")).toBe(true);
    expect(isProtected("apps/some-host/.dev.vars")).toBe(true);
    expect(isProtected("tooling/docs/pages.ts")).toBe(false);
  });
  test("hardDeny refuses the shell shapes the checker cannot follow", () => {
    expect(hardDeny("ls | head")).toBeNull();
    expect(hardDeny("ls || rm x")).not.toBeNull();
    expect(hardDeny("ls\nrm x")).not.toBeNull();
    expect(hardDeny("cat <<EOF")).not.toBeNull();
    expect(hardDeny("/usr/bin/curl x")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// The real hook process and the primary's contract tool, against scratch repositories.

const scratchRoots: string[] = [];
afterAll(() => {
  for (const r of scratchRoots) rmSync(r, { recursive: true, force: true });
});

function scratchRepo(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "role-guard-")));
  scratchRoots.push(root);
  const g = (...a: string[]) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.invalid");
  g("config", "user.name", "t");
  mkdirSync(path.join(root, "src"));
  mkdirSync(path.join(root, "docs"));
  writeFileSync(path.join(root, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(path.join(root, "src/b.ts"), "export const b = 1;\n");
  writeFileSync(path.join(root, "docs/x.md"), "# x\n");
  writeFileSync(path.join(root, "package.json"), "{}\n");
  g("add", "-A");
  g("commit", "-qm", "base");
  return root;
}

function hook(event: HookEvent | string) {
  return spawnSync("bun", [path.join(REPO, "tooling/agents/roleGuard.ts")], {
    input: typeof event === "string" ? event : JSON.stringify(event),
    encoding: "utf8",
    cwd: typeof event === "string" ? REPO : event.cwd,
  });
}

function cli(root: string, ...args: string[]) {
  const lines: string[] = [];
  const code = contractCli(args, root, (s) => lines.push(s));
  return { code, out: lines.join("\n") };
}

describe("tooling/agents/roleGuard.ts (the hook process)", () => {
  test("the primary passes with exit 0; malformed input is blocked with exit 2", () => {
    const root = scratchRepo();
    expect(hook({ tool_name: "Bash", tool_input: { command: "git push" }, cwd: root }).status).toBe(0);
    const bad = hook("not json");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("fail-closed");
  });
  test("an implementer without a contract is refused; with one, it is bounded by it", () => {
    const root = scratchRepo();
    const write = (p: string) =>
      hook({ agent_type: IMPLEMENTER, agent_id: "a1", tool_name: "Write", tool_input: { file_path: path.join(root, p), content: "" }, cwd: root });
    const before = write("src/a.ts");
    expect(before.status).toBe(2);
    expect(before.stderr).toContain("no valid delegation contract");
    expect(cli(root, "create", "--task", "T1", "--worktree", root, "--allow", "src/a.ts", "--allow", "src/new/**").code).toBe(0);
    expect(write("src/a.ts").status).toBe(0);
    expect(write("src/new/deep/c.ts").status).toBe(0);
    expect(write("src/b.ts").status).toBe(2);
    expect(write("package.json").status).toBe(2);
    // a symlinked directory inside the allowed set that points outside it
    symlinkSync(path.join(root, "docs"), path.join(root, "src/new"));
    expect(write("src/new/escape.md").status).toBe(2);
    rmSync(path.join(root, "src/new"));
  });
  test("a tampered or expired contract file is ignored, so the role fails closed", () => {
    const root = scratchRepo();
    expect(cli(root, "create", "--task", "T2", "--worktree", root, "--allow", "src/**").code).toBe(0);
    const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const file = path.join(common, "comforge-agents/contracts/T2.json");
    const c = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...c, expiresAt: "2020-01-01T00:00:00Z" }));
    const r = hook({ agent_type: IMPLEMENTER, tool_name: "Write", tool_input: { file_path: path.join(root, "src/a.ts") }, cwd: root });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T2.json");
  });
  test("the explorer is refused a write through the real process", () => {
    const root = scratchRepo();
    const r = hook({ agent_type: EXPLORER, tool_name: "Bash", tool_input: { command: "echo x > src/a.ts" }, cwd: root });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("repository-explorer guard");
  });
});

describe("ownership acceptance (contract.ts verify)", () => {
  test("in-contract edits pass; added, deleted, renamed, protected, linked and committed changes escape", () => {
    const root = scratchRepo();
    writeFileSync(path.join(root, "docs/owner-wip.md"), "owner's uncommitted work\n"); // dirty before delegation
    expect(cli(root, "create", "--task", "T3", "--worktree", root, "--allow", "src/a.ts", "--allow", "src/gen/**").code).toBe(0);
    writeFileSync(path.join(root, "src/a.ts"), "export const a = 2;\n");
    mkdirSync(path.join(root, "src/gen"));
    writeFileSync(path.join(root, "src/gen/c.ts"), "export const c = 1;\n");
    let v = cli(root, "verify", "--task", "T3");
    expect(v.code).toBe(0);
    expect(JSON.parse(v.out).changed).toEqual(["src/a.ts", "src/gen/c.ts"]);
    expect(JSON.parse(v.out).changed).not.toContain("docs/owner-wip.md");

    renameSync(path.join(root, "src/b.ts"), path.join(root, "src/gen/b.ts")); // rename out of the boundary
    writeFileSync(path.join(root, "package.json"), '{"scripts":{}}\n');
    symlinkSync("/etc/hosts", path.join(root, "src/gen/link"));
    writeFileSync(path.join(root, "docs/owner-wip.md"), "overwritten\n");
    v = cli(root, "verify", "--task", "T3");
    expect(v.code).toBe(1);
    const escapes = Object.fromEntries(
      (JSON.parse(v.out.split("\nOWNERSHIP_ESCAPE")[0] as string).escapes as { path: string; reason: string }[]).map((e) => [e.path, e.reason]),
    );
    expect(escapes["src/b.ts"]).toContain("allowed writes");
    expect(escapes["package.json"]).toBe("protected path");
    expect(escapes["src/gen/link"]).toBe("symbolic link");
    expect(escapes["docs/owner-wip.md"]).toContain("allowed writes");
    expect(v.out).toContain("OWNERSHIP_ESCAPE");
    // nothing was deleted or restored
    expect(readFileSync(path.join(root, "docs/owner-wip.md"), "utf8")).toBe("overwritten\n");

    spawnSync("git", ["commit", "-qam", "worker commit"], { cwd: root });
    v = cli(root, "verify", "--task", "T3");
    expect(v.out).toContain("HEAD moved");
  });
  test("a contract or baseline changed after create is refused by digest", () => {
    const root = scratchRepo();
    const created = cli(root, "create", "--task", "T4", "--worktree", root, "--allow", "src/a.ts");
    const digest = /Contract digest: ([0-9a-f]{64})/.exec(created.out)?.[1] as string;
    expect(cli(root, "verify", "--task", "T4", "--digest", digest).code).toBe(0);
    const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).stdout.trim();
    const file = path.join(common, "comforge-agents/contracts/T4.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"src/a.ts"', '"**"'));
    const v = cli(root, "verify", "--task", "T4", "--digest", digest);
    expect(v.code).toBe(1);
    expect(v.out).toContain("changed since create");
  });
  test("judge is pure and covers traversal", () => {
    expect(judge(["../x"], { allowedWrites: ["**"] }, {})).toEqual([{ path: "../x", reason: "path leaves the worktree" }]);
  });
});

describe("agent definitions", () => {
  const front = (f: string) => readFileSync(path.join(REPO, ".claude/agents", f), "utf8").split("---")[1] as string;
  test("both roles run the role guard from their frontmatter, cannot nest agents, and pin their model alias", () => {
    for (const [f, model] of [
      ["repository-explorer.md", "sonnet"],
      ["bounded-implementer.md", "haiku"],
    ] as const) {
      const fm = front(f);
      expect(fm).toContain(`model: ${model}`);
      expect(fm).toContain('command: bun "$CLAUDE_PROJECT_DIR"/tooling/agents/roleGuard.ts');
      expect(fm).toMatch(/matcher: "\.\*"/);
      expect(fm).toMatch(/disallowedTools: Agent,/);
      expect(fm).not.toMatch(/^tools:.*\bAgent\b/m);
    }
    expect(front("repository-explorer.md")).toMatch(/disallowedTools: .*Write, Edit/);
  });
  test("agent names are the guarded roles the policy knows", () => {
    for (const role of [EXPLORER, IMPLEMENTER]) expect(front(`${role}.md`)).toContain(`name: ${role}`);
  });
});

describe("release, deployment and harness installation stay primary-only", () => {
  test("by script name or file, not by quoted arguments", () => {
    for (const command of [
      "bun run release:plan",
      "bun run release:dispatch core",
      "bun tooling/release/pack.ts",
      "bun run harness:install",
      "bun run deploy:guarded",
      "bun run dogfood",
    ])
      expect({ command, why: hardDeny(command) }).toEqual({ command, why: "release, deployment or harness installation" });
    expect(hardDeny('bun run harness -- knowledge search "release published harness"')).toBeNull();
  });
});
