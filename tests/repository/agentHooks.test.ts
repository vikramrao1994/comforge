import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dir, "../..");
const read = (f: string) => readFileSync(path.join(REPO, f), "utf8");
const HARNESS = path.join(REPO, "harness", "node_modules");
const installed = existsSync(path.join(HARNESS, ".bin", "comforge-hook"));

const event = (command: string, cwd: string) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd });

/** A copy of the guard in a scratch repository whose harness/ is set up by `prepare`. */
function scratch(prepare: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "agent-hook-"));
  mkdirSync(path.join(root, "tooling"));
  mkdirSync(path.join(root, "harness"));
  cpSync(path.join(REPO, "tooling", "agent-hook.sh"), path.join(root, "tooling", "agent-hook.sh"));
  cpSync(path.join(REPO, "harness", "package.json"), path.join(root, "harness", "package.json"));
  prepare(root);
  return root;
}
function run(root: string, client: string, command: string) {
  return spawnSync(path.join(root, "tooling", "agent-hook.sh"), [client], { input: event(command, root), encoding: "utf8", cwd: root });
}

describe("agent configurations run the published harness, never the workspace candidate", () => {
  test("Claude Code and Codex hooks run the fail-closed guard", () => {
    const claude = JSON.parse(read(".claude/settings.json"));
    const codex = JSON.parse(read(".codex/hooks.json"));
    expect(claude.hooks.PreToolUse[0].hooks[0].command).toBe('"$CLAUDE_PROJECT_DIR"/tooling/agent-hook.sh claude-code');
    expect(codex.hooks.PreToolUse[0].hooks[0].command).toBe('"$(git rev-parse --show-toplevel)"/tooling/agent-hook.sh codex');
    expect(claude.hooks.PreToolUse[0].matcher).toContain("Bash");
    expect(codex.hooks.PreToolUse[0].matcher).toContain("Bash");
  });
  test("the guard enforces with fail-closed through harness/", () => {
    const guard = read("tooling/agent-hook.sh");
    expect(guard).toContain('hook="$root/harness/node_modules/.bin/comforge-hook"');
    expect(guard).toContain("--mode enforce --fail-closed");
  });
  test("MCP servers and the OpenCode adapter come from harness/", () => {
    for (const f of [".mcp.json", ".codex/config.toml", "opencode.json"]) {
      const text = read(f);
      expect(text).toContain("harness/node_modules/.bin/comforge-mcp");
      expect(text.replace(/"\s*,\s*"/g, " ")).toContain("--profile read-only");
      expect(text.replaceAll("harness/node_modules", "")).not.toContain("node_modules/.bin");
    }
    const plugin = read(".opencode/plugins/comforge/index.ts");
    expect(plugin).toContain("/harness/node_modules/@comforge/cli/dist/hooks/opencode.js");
    expect(plugin).not.toContain('import("@comforge/cli/hooks/opencode")');
    expect(plugin).toContain('"failClosed":true');
  });
});

describe("tooling/agent-hook.sh", () => {
  test("missing harness executable: every call is denied with the blocking exit", () => {
    const root = scratch(() => {});
    const r = run(root, "claude-code", "git status");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("not installed");
    expect(r.stderr).toContain("bun run harness:install");
    rmSync(root, { recursive: true, force: true });
  });

  test("version mismatch: an install that differs from the pin is denied", () => {
    const root = scratch((r) => {
      mkdirSync(path.join(r, "harness", "node_modules", ".bin"), { recursive: true });
      mkdirSync(path.join(r, "harness", "node_modules", "@comforge", "cli"), { recursive: true });
      writeFileSync(path.join(r, "harness", "node_modules", ".bin", "comforge-hook"), "#!/bin/sh\necho should-not-run\n", { mode: 0o755 });
      writeFileSync(path.join(r, "harness", "node_modules", "@comforge", "cli", "package.json"), '{"name":"@comforge/cli","version":"0.0.1"}\n');
    });
    const r = run(root, "codex", "git status");
    expect(r.status).toBe(2);
    expect(r.stdout).not.toContain("should-not-run");
    expect(r.stderr).toMatch(/is pinned in harness\/ but 0\.0\.1 is installed/);
    rmSync(root, { recursive: true, force: true });
  });

  test("a pin that is not exact, or an install without a version, is denied before the hook runs", () => {
    const fake = (r: string, installed: string | null, pin: string) => {
      mkdirSync(path.join(r, "harness", "node_modules", ".bin"), { recursive: true });
      mkdirSync(path.join(r, "harness", "node_modules", "@comforge", "cli"), { recursive: true });
      writeFileSync(path.join(r, "harness", "node_modules", ".bin", "comforge-hook"), "#!/bin/sh\necho should-not-run\n", { mode: 0o755 });
      if (installed)
        writeFileSync(path.join(r, "harness", "node_modules", "@comforge", "cli", "package.json"), `{"name":"@comforge/cli","version":"${installed}"}\n`);
      writeFileSync(path.join(r, "harness", "package.json"), `{"dependencies":{"@comforge/cli":"${pin}"}}\n`);
    };
    const range = scratch((r) => fake(r, "0.18.0", "^0.18.0"));
    const ranged = run(range, "claude-code", "git status");
    expect(ranged.status).toBe(2);
    expect(ranged.stderr).toContain("does not pin @comforge/cli exactly");
    expect(ranged.stdout).not.toContain("should-not-run");
    rmSync(range, { recursive: true, force: true });

    const empty = scratch((r) => fake(r, null, "0.18.0"));
    const unversioned = run(empty, "codex", "git status");
    expect(unversioned.status).toBe(2);
    expect(unversioned.stderr).toContain("0.18.0 is pinned in harness/ but nothing is installed");
    expect(unversioned.stdout).not.toContain("should-not-run");
    rmSync(empty, { recursive: true, force: true });
  });

  test("an unknown client is denied", () => {
    const root = scratch(() => {});
    expect(run(root, "cursor", "git status").status).toBe(2);
    expect(spawnSync(path.join(root, "tooling", "agent-hook.sh"), [], { input: event("git status", root), encoding: "utf8" }).status).toBe(2);
    rmSync(root, { recursive: true, force: true });
  });

  test.skipIf(!installed)("installed harness: direct push, merge and publish are denied; reads pass", () => {
    const root = scratch((r) => symlinkSync(HARNESS, path.join(r, "harness", "node_modules")));
    for (const [command, code] of [
      ["git push origin HEAD", "git-push"],
      ["gh pr merge 1 --squash", "github-merge"],
      ["npm publish", "package-publish"],
    ] as const) {
      for (const client of ["claude-code", "codex"]) {
        const r = run(root, client, command);
        expect([command, client, r.status]).toEqual([command, client, 0]);
        expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
        expect(r.stdout).toContain(code);
      }
    }
    const ok = run(root, "claude-code", "git status");
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim()).toBe("");
    rmSync(root, { recursive: true, force: true });
  });
});
