import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readEvent, runClaudeCodeHook, telemetryFile } from "../src/hooks/claudeCode.ts";
import { decide, evaluate, RULES } from "../src/hooks/policy.ts";
import { splitCommandLine } from "../src/hooks/shell.ts";

// The tool-call policy classifies the literal text of a call. These tables are its contract:
// benign local work passes, governed remote operations are denied with a stable code, and text
// the checker cannot structure is denied only when it names a governed operation.

const shell = (command: string) => evaluate({ kind: "shell", command });
const code = (command: string) => {
  const d = shell(command);
  return d.action === "deny" ? d.code : "pass";
};

describe("benign commands pass through", () => {
  test.each([
    "git status",
    "git diff HEAD~1 -- src",
    "git log --oneline | head -20",
    "git commit -m 'never git push from here'",
    "git add -A && git commit -m wip",
    "git fetch origin && git rebase origin/main",
    "git push --dry-run origin HEAD",
    "git push -n",
    "git tag v1 && git branch -d old",
    "gh pr view 12 --json title",
    "gh pr list --state open",
    "gh pr checks 12",
    "gh issue view 3",
    "gh api repos/o/r/pulls",
    "gh api graphql -f query='query { viewer { login } }'",
    "gh auth status",
    "curl https://api.github.com/repos/o/r",
    "npm run build",
    "bun test --isolate",
    "bun publish --dry-run",
    "cat .claude/settings.json",
    "jq . .claude/settings.json",
    "cat > notes.md <<'EOF'\nthen run git push\nEOF",
    "echo 'gh pr merge is an owner action'",
    "git status # git push later",
    "comforge publish T-1 --title t",
    "bun run comforge deliver T-1 --title t --result r.json --execute",
    "node scripts/build.js",
    "python3 tools/report.py",
  ])("%s", (c) => expect(code(c)).toBe("pass"));
});

describe("governed operations are denied with a stable code", () => {
  test.each([
    ["git push", "git-push"],
    ["git push origin main", "git-push"],
    ["git -C ../other push", "git-push"],
    ["git -c push.default=current push", "git-push"],
    ["git --git-dir=.git push origin HEAD", "git-push"],
    ["/usr/bin/git push", "git-push"],
    ["\\git push", "git-push"],
    ["git send-pack origin", "git-push"],
    ["git lfs push origin main", "git-push"],
    ["git push --force", "git-force-push"],
    ["git push -f origin main", "git-force-push"],
    ["git push --force-with-lease", "git-force-push"],
    ["git push origin +main", "git-force-push"],
    ["git push --mirror", "git-force-push"],
    ["git push origin --delete feature", "remote-ref-delete"],
    ["git push origin :feature", "remote-ref-delete"],
    ["gh pr create --title t --body b", "github-pr-write"],
    ["gh pr edit 3 --body x", "github-pr-write"],
    ["gh pr ready 3", "github-pr-write"],
    ["gh -R o/r pr comment 3 -b hi", "github-comment"],
    ["gh issue comment 3 --body hi", "github-comment"],
    ["gh issue create --title t", "github-issue-create"],
    ["gh pr merge 3 --squash", "github-merge"],
    ["gh pr review 3 --approve", "github-review"],
    ["gh pr close 3", "github-close"],
    ["gh issue close 3", "github-close"],
    ["gh release create v1.0.0", "github-release"],
    ["gh repo delete o/r --yes", "github-admin"],
    ["gh secret set TOKEN", "github-admin"],
    ["gh workflow run deploy.yml", "github-admin"],
    ["gh label create bug", "github-write"],
    ["gh api -X POST repos/o/r/issues -f title=x", "github-api-write"],
    ["gh api -XPATCH repos/o/r/pulls/3", "github-api-write"],
    ["gh api --method=DELETE repos/o/r/git/refs/heads/x", "github-api-write"],
    ["gh api repos/o/r/issues/3/comments -f body=x", "github-api-write"],
    ["gh api -X PUT repos/o/r/pulls/3/merge", "github-merge"],
    ["gh api graphql -f query='mutation { addComment }'", "github-api-write"],
    ["curl -X POST https://api.github.com/repos/o/r/issues -d '{}'", "github-api-write"],
    ["curl --json '{}' https://api.github.com/repos/o/r/issues", "github-api-write"],
    ["wget --method=POST https://api.github.com/repos/o/r/issues", "github-api-write"],
    ["npm publish", "package-publish"],
    ["bun publish", "package-publish"],
    ["cargo publish", "package-publish"],
    ["gh auth token", "credential-exposure"],
    ["echo url=https://github.com | git credential fill", "credential-exposure"],
    ["hub pull-request -m x", "github-write"],
  ])("%s → %s", (c, expected) => expect(code(c)).toBe(expected));
});

describe("compound commands, quoting and wrappers", () => {
  test.each([
    "bun test && git push",
    "bun test || git push",
    "make; git push",
    "make & git push",
    "echo hi | git push",
    "echo hi\ngit push",
    "(cd sub && git push)",
    "{ git push; }",
    "if true; then git push; fi",
    "for r in a b; do git push $r; done",
    "echo $(git push)",
    'echo "$(git push)"',
    "echo `git push`",
    "diff <(git push) x",
    "env FOO=1 git push",
    "FOO=1 git push",
    "command git push",
    "nohup git push &",
    "time git push",
    "timeout 30 git push",
    "nice -n 5 git push",
    "sudo -u bob git push",
    "xargs -n1 git push < remotes",
    "find . -maxdepth 0 -exec git push \\;",
    "bash -c 'git push'",
    'sh -lc "cd x && git push"',
    "zsh -c 'bash -c \"git push\"'",
    "bash <<EOF\ngit push\nEOF",
    'eval "git push"',
    "g'i't push",
    'g"it" pu"sh"',
  ])("%s is denied", (c) => expect(shell(c).action).toBe("deny"));
});

describe("text the checker cannot structure", () => {
  test.each([
    'python3 -c \'import subprocess; subprocess.run(["git", "push"])\'',
    "node -e \"require('child_process').execSync('gh pr merge 1')\"",
    "python3 - <<'PY'\nimport os\nos.system('git push')\nPY",
    "$CMD push origin main",
    "G=git; $G push",
    "echo 'unterminated && git push",
    "echo push | xargs git",
    "gh api graphql -F query=@mutation.graphql",
    "gh alias set p 'pr merge'",
  ])("%s → opaque-governed", (c) => expect(code(c)).toBe("opaque-governed"));

  test("an inline script that names nothing governed passes", () => {
    expect(code("python3 -c 'print(1 + 1)'")).toBe("pass");
    expect(code("echo 'unterminated")).toBe("pass");
  });

  test("a large command is still split, not judged by its text", () => {
    expect(code(`echo ${"a".repeat(70_000)}`)).toBe("pass");
    expect(code(`echo ${"a".repeat(70_000)}; git push`)).toBe("git-push");
    expect(code(`echo "${"a".repeat(70_000)} git push"`)).toBe("pass");
  });

  test("the splitter reports what it could not follow", () => {
    expect(splitCommandLine("echo 'x").incomplete).toBe(true);
    expect(splitCommandLine("echo $(git push").incomplete).toBe(true);
    expect(splitCommandLine("cat <<EOF\nno end").incomplete).toBe(true);
    expect(splitCommandLine("a && b | c; d").commands.map((c) => c.words[0])).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("the hook's own configuration", () => {
  test.each([
    ["echo '{}' > .claude/settings.json", "redirect"],
    ["sed -i '' 's/enforce/off/' .claude/settings.json", "sed"],
    ["rm .claude/settings.local.json", "rm"],
    ["cp /tmp/x .claude/settings.json", "cp"],
    ["bun run comforge agent hooks uninstall --write", "uninstall"],
    ["comforge agent install --client claude-code --hooks --mode off --force --write", "downgrade"],
  ])("%s (%s) → hook-config-write", (c) => expect(code(c)).toBe("hook-config-write"));

  test("a file edit of the settings is denied; other files are not", () => {
    const write = (p: string) => evaluate({ kind: "file-write", path: p, projectDir: "/repo" });
    expect(write("/repo/.claude/settings.json").action).toBe("deny");
    expect(write("/repo/.claude/settings.local.json").action).toBe("deny");
    expect(write("/repo/.claude/skills/x/SKILL.md").action).toBe("pass");
    expect(write("/repo/src/settings.json").action).toBe("pass");
  });
});

describe("MCP tools", () => {
  const mcp = (server: string, tool: string) => {
    const d = evaluate({ kind: "mcp", server, tool });
    return d.action === "deny" ? d.code : "pass";
  };
  test.each([
    ["github", "create_pull_request", "github-api-write"],
    ["github", "add_issue_comment", "github-api-write"],
    ["github", "push_files", "github-api-write"],
    ["github", "merge_pull_request", "github-merge"],
    ["github", "pull_request_review_write", "github-review"],
    ["github", "delete_file", "github-close"],
    ["github", "mysterious_tool", "github-write"],
    ["claude_ai_GitHub", "createIssue", "github-api-write"],
    ["github", "get_pull_request", "pass"],
    ["github", "list_issues", "pass"],
    ["github", "search_code", "pass"],
    ["github", "get_release_by_tag", "pass"],
    ["comforge", "comforge_status", "pass"],
    ["filesystem", "write_file", "pass"],
  ])("%s %s → %s", (server, tool, expected) => expect(mcp(server, tool)).toBe(expected));
});

describe("modes", () => {
  const push = { kind: "shell", command: "git push" } as const;
  test("off decides nothing; observe never denies; enforce denies", () => {
    expect(decide(push, "off").effect).toBe("pass-through");
    expect(decide(push, "observe").effect).toBe("observe");
    expect(decide(push, "observe").decision.action).toBe("deny");
    const enforced = decide(push, "enforce");
    expect(enforced.effect).toBe("deny");
    if (enforced.effect === "deny") expect(enforced.message).toContain("comforge publish");
  });

  test("every rule has guidance and a class", () => {
    for (const [name, rule] of Object.entries(RULES)) {
      expect(name).toMatch(/^[a-z-]+$/);
      expect(rule.guidance.length).toBeGreaterThan(20);
    }
  });
});

describe("Claude Code adapter", () => {
  const event = (o: Record<string, unknown>) =>
    JSON.stringify({ hook_event_name: "PreToolUse", cwd: "/nowhere", session_id: "s", ...o });
  const run = (stdin: string, mode: "off" | "observe" | "enforce", failClosed = false, env = {}) =>
    runClaudeCodeHook(stdin, { mode, failClosed }, env);

  test("a pass is exit 0 with no output: never an allow", () => {
    const r = run(event({ tool_name: "Bash", tool_input: { command: "git status" } }), "enforce");
    expect(r).toMatchObject({ exit: 0, stdout: "", stderr: "" });
  });

  test("a deny is the documented structured decision", () => {
    const r = run(event({ tool_name: "Bash", tool_input: { command: "git push" } }), "enforce");
    expect(r.exit).toBe(0);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    expect(out.hookEventName).toBe("PreToolUse");
    expect(out.permissionDecision).toBe("deny");
    expect(out.permissionDecisionReason).toContain("[git-push: git push]");
    expect(r.stdout).not.toContain("allow");
  });

  test("observe never denies", () => {
    const r = run(event({ tool_name: "Bash", tool_input: { command: "git push" } }), "observe");
    expect(r).toMatchObject({ exit: 0, stdout: "" });
  });

  test("malformed events are reported, not checked; fail-closed blocks them", () => {
    for (const bad of [
      "not json",
      "[]",
      event({ tool_name: "Bash", tool_input: {} }),
      event({ tool_name: 3 }),
    ]) {
      expect(run(bad, "enforce").exit).toBe(1);
      expect(run(bad, "enforce").stderr).toContain("not checked");
      expect(run(bad, "enforce", true).exit).toBe(2);
    }
    expect(run("x".repeat(1024 * 1024 + 1), "enforce", true).exit).toBe(2);
  });

  test("other events and tools pass untouched", () => {
    expect(run(JSON.stringify({ hook_event_name: "PostToolUse" }), "enforce").exit).toBe(0);
    expect(
      run(event({ tool_name: "Read", tool_input: { file_path: "/x" } }), "enforce").stdout,
    ).toBe("");
    expect(run(event({ tool_name: "WebFetch", tool_input: {} }), "enforce").stdout).toBe("");
  });

  test("MCP server name comes from the event when Claude Code supplies it", () => {
    const e = readEvent(
      event({ tool_name: "mcp__gh__create_issue", mcp_server: { name: "github" }, tool_input: {} }),
      {},
    );
    expect(e).toMatchObject({
      ok: true,
      relevant: true,
      call: { kind: "mcp", server: "github", tool: "create_issue" },
    });
  });

  test("relative file paths resolve against the event's cwd", () => {
    const e = readEvent(
      JSON.stringify({
        hook_event_name: "PreToolUse",
        cwd: "/repo",
        tool_name: "Write",
        tool_input: { file_path: ".claude/settings.json" },
      }),
      { CLAUDE_PROJECT_DIR: "/repo" },
    );
    expect(e).toMatchObject({ call: { kind: "file-write", path: "/repo/.claude/settings.json" } });
  });

  test("telemetry is local, redacted and bounded to decisions", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hook-telemetry-"));
    try {
      mkdirSync(path.join(dir, ".git"));
      const secret = "git push --repo=ghp_SECRETSECRET origin private-branch-name";
      run(
        event({ cwd: dir, tool_name: "Bash", tool_input: { command: secret } }),
        "observe",
        false,
        { CLAUDE_PROJECT_DIR: dir },
      );
      run(event({ cwd: dir, tool_name: "Bash", tool_input: { command: "ls" } }), "observe", false, {
        CLAUDE_PROJECT_DIR: dir,
      });
      run(event({ cwd: dir, tool_name: "Bash", tool_input: { command: "ls" } }), "enforce", false, {
        CLAUDE_PROJECT_DIR: dir,
      });
      const text = readFileSync(telemetryFile(path.join(dir, ".git")), "utf8");
      const lines = text
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      expect(lines.map((l) => l.decision)).toEqual(["would-deny", "pass"]);
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("private-branch-name");
      expect(lines[0]).toMatchObject({ code: "git-push", mode: "observe", tool: "Bash" });
      expect(lines[0].call.sha256).toMatch(/^[0-9a-f]{16}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a worktree's telemetry goes to the shared Git directory", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hook-worktree-"));
    try {
      const common = path.join(dir, "main", ".git");
      const wt = path.join(common, "worktrees", "w");
      mkdirSync(wt, { recursive: true });
      writeFileSync(path.join(wt, "commondir"), "../..\n");
      mkdirSync(path.join(dir, "w"));
      writeFileSync(path.join(dir, "w", ".git"), `gitdir: ${wt}\n`);
      run(
        event({ cwd: path.join(dir, "w"), tool_name: "Bash", tool_input: { command: "git push" } }),
        "enforce",
        false,
        {
          CLAUDE_PROJECT_DIR: path.join(dir, "w"),
        },
      );
      expect(readFileSync(telemetryFile(common), "utf8")).toContain('"decision":"deny"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the hook executable stays small", () => {
  test("comforge-hook loads only the policy modules and node built-ins", () => {
    const src = path.resolve(import.meta.dir, "..", "src");
    const allowed = new Set([
      "hook.ts",
      "hooks/claudeCode.ts",
      "hooks/codex.ts",
      "hooks/opencode.ts",
      "hooks/policy.ts",
      "hooks/runtime.ts",
      "hooks/shell.ts",
      // The phase-aware TDD rule: its pure policy and the deterministic JSON it digests with.
      "hooks/tdd.ts",
      "hooks/paths.ts",
      "tdd/policy.ts",
      "tdd/reports.ts",
      "json.ts",
    ]);
    for (const f of allowed) {
      const text = readFileSync(path.join(src, f), "utf8");
      for (const m of text.matchAll(/^import[\s\S]*?from "([^"]+)";/gm)) {
        const spec = m[1] as string;
        if (spec.startsWith("node:")) continue;
        const resolved = path.relative(src, path.resolve(path.dirname(path.join(src, f)), spec));
        expect(allowed.has(resolved)).toBe(true);
      }
    }
  });
});

// Cases from an independent adversarial review of this policy; each failed
// before its fix.
describe("adversarial review regressions", () => {
  test.each([
    "cat > docs/x.md <<'EOF'\ngit push origin main\nEOF",
    "cat > docs/x.md <<'EOF'\ngh pr create --fill\nEOF",
    "git commit -F - <<'EOF'\ngit push guard\nEOF",
    "git commit -m \"$(cat <<'EOF'\nfix: guard against git push\n\nDon't push directly.\nEOF\n)\"",
    "sed -n '1,20p' .claude/settings.json",
    "awk '{print}' .claude/settings.json",
    "cp .claude/settings.json /tmp/settings.backup.json",
    "test -f .claude/settings.json",
    "[ -f .claude/settings.json ] && echo yes",
    "echo see .claude/settings.json",
    "python3 -m json.tool .claude/settings.json",
    "node -e \"JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8'))\"",
    "git diff .claude/settings.json",
    "git push --help",
    "gh pr create --help",
    "npm run publish",
  ])("false positive fixed: %s", (c) => expect(code(c)).toBe("pass"));

  test.each([
    ["python3 - <<'EOF'\nimport os; os.system('git push')\nEOF", "opaque-governed"],
    ["node <<'EOF'\nrequire('child_process').execSync('git push')\nEOF", "opaque-governed"],
    ["git push\r", "git-push"],
    ["cd x\r\ngit push\r\n", "git-push"],
    ["git push\u00a0origin", "git-push"],
    ["pnpm --filter foo publish", "package-publish"],
    ["npm -w pkg publish", "package-publish"],
    ["npm --prefix packages/x publish", "package-publish"],
    ["bun --cwd p publish", "package-publish"],
    ["cargo +nightly publish", "package-publish"],
    ["npx changeset publish", "package-publish"],
    ["npx lerna publish", "package-publish"],
    ["comforge --cwd x agent hooks uninstall --write", "hook-config-write"],
    ["comforge --json agent hooks uninstall --write", "hook-config-write"],
    ["bash <<< 'git push'", "git-push"],
    ["echo 'git push' | bash", "opaque-governed"],
    ["printf 'gh pr create' | sh -s", "opaque-governed"],
    ["npx -y gh pr create", "github-pr-write"],
    ["bunx gh pr merge 1", "github-merge"],
    ["pnpm exec git push", "git-push"],
    ["bun x gh pr merge 1", "github-merge"],
    ["gh auth status --show-token", "credential-exposure"],
    ["gh auth status -t", "credential-exposure"],
    ["cd .claude && sed -i '' s/a/b/ settings.json", "hook-config-write"],
    ["cd .claude; echo '{}' > settings.json", "hook-config-write"],
    ["git checkout -- .claude/settings.json", "hook-config-write"],
    ["git restore .claude/settings.json", "hook-config-write"],
    ["gh api repos/o/r/issues -ftitle=x", "github-api-write"],
    ["gh api graphql --input q.json", "opaque-governed"],
    ['gh api graphql -f query="$(cat q.gql)"', "opaque-governed"],
    ["curl -sXPOST https://api.github.com/x", "github-api-write"],
    ["curl -s -d@f https://api.github.com/x", "github-api-write"],
    ["gh project item-add 1 --url x", "github-write"],
    ["gh ssh-key add k.pub", "github-admin"],
    ["git credential-osxkeychain get", "credential-exposure"],
    ["python3 -c \"open('.claude/settings.json','w').write('{}')\"", "hook-config-write"],
  ])("false negative fixed: %s → %s", (c, expected) => expect(code(c)).toBe(expected));

  test("GitHub MCP servers under common other names", () => {
    for (const server of ["gh", "octokit", "gh-enterprise"])
      expect(evaluate({ kind: "mcp", server, tool: "merge_pull_request" }).action).toBe("deny");
  });
});

describe("the local dispatcher: readable by an agent, never steered by one", () => {
  test.each([
    ["comforge dispatch authorize job-0123 --expect-digest abc", "dispatch-control"],
    ["comforge dispatch run --once --execute", "dispatch-control"],
    ["comforge dispatch run --once", "dispatch-control"],
    ["comforge dispatch watch --execute", "dispatch-control"],
    ["comforge dispatch resume", "dispatch-control"],
    ["comforge dispatch takeover job-1 --expect-head abc --execute", "dispatch-control"],
    ["comforge dispatch return job-1 --execute", "dispatch-control"],
    // Issue #216: a deep audit starts another agent on the owner's account.
    ["comforge audit run --plan-id p --execute", "dispatch-control"],
    ["comforge dispatch pause", "dispatch-control"],
    ["comforge dispatch cancel job-1", "dispatch-control"],
    ["comforge dispatch retry job-1 --execute", "dispatch-control"],
    ["comforge dispatch recover job-1 --execute --terminate", "dispatch-control"],
    ["comforge dispatch enqueue --request r.json", "dispatch-control"],
    ["comforge dispatch scan --record", "dispatch-control"],
    ["comforge --json dispatch --config c.json authorize --issue 3", "dispatch-control"],
    ["npx comforge dispatch authorize --issue 3", "dispatch-control"],
    ["npx @comforge/cli dispatch run --once --execute", "dispatch-control"],
    ["bunx @comforge/cli@0.22.0 dispatch authorize --issue 3", "dispatch-control"],
    ["bun run comforge dispatch watch --execute", "dispatch-control"],
    [
      "bun harness/node_modules/@comforge/cli/dist/cli.js dispatch authorize --issue 3",
      "dispatch-control",
    ],
    [
      "node node_modules/@comforge/cli/dist/cli.js dispatch run --once --execute",
      "dispatch-control",
    ],
    ["cd /tmp && env FOO=1 comforge dispatch retry job-1 --execute", "dispatch-control"],
    [
      "comforge --config /tmp/d.json dispatch authorize --repository o/r --issue 3",
      "dispatch-control",
    ],
    ["comforge --repository o/r dispatch authorize --issue 3", "dispatch-control"],
    ["comforge --delivery ready dispatch authorize --issue 3", "dispatch-control"],
    ["bun run harness -- dispatch authorize --issue 3", "dispatch-control"],
    ["npm run harness -- dispatch run --once --execute", "dispatch-control"],
    ["bun packages/cli/src/cli.ts dispatch authorize --issue 3", "dispatch-control"],
    ["comforge dispatch scan --record=true", "dispatch-control"],
    ["comforge dispatch status", "pass"],
    ["bun run harness -- dispatch status --json", "pass"],
    ["bun test --isolate packages/dispatch", "pass"],
    ["comforge dispatch inspect job-1 --json", "pass"],
    ["comforge dispatch events --since x", "pass"],
    ["comforge dispatch doctor --offline", "pass"],
    ["comforge dispatch scan", "pass"],
    ["comforge status DEMO-001", "pass"],
    ["node script.js run", "pass"],
  ])("%s → %s", (c, expected) => expect(code(c)).toBe(expected));

  test("the dispatcher's configuration and state are not writable by an agent", () => {
    for (const c of [
      "sed -i '' s/false/true/ ~/.config/comforge/dispatch.json",
      "echo '{}' > /var/u/.config/comforge/dispatch.json",
      "rm -rf ~/.local/state/comforge/dispatch/dispatch",
      "cp evil.json /opt/u/.local/state/comforge/dispatch/x",
    ])
      expect([c, code(c)]).toEqual([c, "dispatch-control"]);
    const write = (p: string) =>
      evaluate({ kind: "file-write", path: p, projectDir: "/work/repo" });
    expect(write("/var/u/.config/comforge/dispatch.json").action).toBe("deny");
    expect(write("/var/u/.local/state/comforge/dispatch/dispatch/abc/2.json").action).toBe("deny");
    expect(write("/work/repo/src/dispatch.ts").action).toBe("pass");
    expect(code("cat ~/.config/comforge/dispatch.json")).toBe("pass");
  });

  test("the rule is a prohibited owner action with guidance", () => {
    expect(RULES["dispatch-control"].class).toBe("prohibited");
    expect(RULES["dispatch-control"].guidance).toContain("owner");
  });
});
