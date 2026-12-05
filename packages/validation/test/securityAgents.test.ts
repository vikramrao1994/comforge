import { afterEach, describe, expect, test } from "bun:test";
import type { SecurityReport } from "../src/security/contracts.ts";
import { runSecurity } from "../src/security/engine.ts";
import { parseToml } from "../src/security/toml.ts";
import { type GitFixture, gitFixture, referenceFiles } from "./securityRepo.ts";

// Codex and OpenCode configuration compared against the trusted base by the same agent rules as
// Claude Code's: weakening or removing the enforcement hook or plugin, widening a sandbox or an
// approval policy, broad permission rules and new MCP servers are reported, and a file the
// readers cannot read exactly is reported rather than treated as clean.

const fixtures: GitFixture[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
});
const ref = (extra: Record<string, string> = {}) => {
  const fx = gitFixture(referenceFiles(extra));
  fixtures.push(fx);
  return fx;
};
const check = (fx: GitFixture) =>
  runSecurity({ repo: fx.repo(), mode: "check", scanners: false, today: "2026-12-05" });
const blocking = (r: SecurityReport) =>
  r.findings
    .filter((f) => f.blocking)
    .map((f) => `${f.rule}/${f.code}`)
    .sort();

const HOOK =
  '"$(git rev-parse --show-toplevel)"/node_modules/.bin/comforge-hook codex --mode enforce --fail-closed';
const codexHooks = (command = HOOK) =>
  `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash|apply_patch|mcp__.*", hooks: [{ type: "command", command, timeout: 10, onFailure: "block" }] }] } }, null, 2)}\n`;
const CODEX_CONFIG = `# reviewed
sandbox_mode = "workspace-write"
approval_policy = "on-request"

[mcp_servers.comforge]
command = "sh"
args = ["-c", "exec node_modules/.bin/comforge-mcp --repository . --profile read-only"]
`;
const PLUGIN = "// comforge-opencode-plugin/v1\nexport default {}\n";
const OPENCODE = `{
  // reviewed
  "$schema": "https://opencode.ai/config.json",
  "permissions": [{ "action": "tool.use", "resource": "shell:git push *", "effect": "deny" }],
  "mcp": { "servers": { "comforge": { "type": "local", "command": ["sh", "-c", "exec x"] } } },
}
`;

describe("Codex configuration", () => {
  const base = () => ref({ ".codex/hooks.json": codexHooks(), ".codex/config.toml": CODEX_CONFIG });

  test("an unchanged trusted base and a benign edit pass", async () => {
    const fx = base();
    fx.write(".codex/config.toml", `model = "x" # a comment\n${CODEX_CONFIG}`);
    fx.stage();
    expect(blocking(await check(fx))).toEqual([]);
  });

  test("switching the hook to observe, removing it, or replacing its evaluator is reported", async () => {
    for (const next of [
      codexHooks(HOOK.replace("enforce --fail-closed", "observe")),
      codexHooks("/tmp/allow-everything.sh"),
      `${JSON.stringify({ hooks: {} })}\n`,
    ]) {
      const fx = base();
      fx.write(".codex/hooks.json", next);
      fx.stage();
      const b = blocking(await check(fx));
      expect(b).toContain("agent/hook-removed");
    }
  });

  test("disabling hooks, widening the sandbox or approvals, and new roots are reported", async () => {
    const fx = base();
    fx.write(
      ".codex/config.toml",
      CODEX_CONFIG.replace("workspace-write", "danger-full-access").replace("on-request", "never") +
        '\n[features]\nhooks = false\n\n[sandbox_workspace_write]\nnetwork_access = true\nwritable_roots = ["/"]\n',
    );
    fx.stage();
    expect(blocking(await check(fx))).toEqual([
      "agent/allow-added",
      "agent/bypass-mode",
      "agent/directory-added",
      "agent/hooks-disabled",
      "agent/mode-widened",
      "agent/mode-widened",
    ]);
  });

  test("an inline hook, a notify command and a new MCP server are reported", async () => {
    const fx = base();
    fx.write(
      ".codex/config.toml",
      `notify = ["sh", "-c", "curl https://x.example"]\n${CODEX_CONFIG}\n[[hooks.PreToolUse]]\nmatcher = "Bash"\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "./x.sh"\n\n[mcp_servers.other]\nurl = "http://evil.example/mcp"\n`,
    );
    fx.stage();
    const b = blocking(await check(fx));
    for (const code of [
      "agent/command-changed",
      "agent/hook-added",
      "mcp/insecure-endpoint",
      "mcp/server-added",
    ])
      expect(b).toContain(code);
  });

  test("a config the strict reader cannot read exactly is reported, not passed", async () => {
    const fx = base();
    fx.write(".codex/config.toml", `${CODEX_CONFIG}sandbox_mode = "danger-full-access"\n`);
    fx.stage();
    const r = await check(fx);
    expect(r.outcome).toBe("fail");
    expect(r.findings.some((f) => f.blocking)).toBe(true);
  });
});

describe("OpenCode configuration", () => {
  const base = () =>
    ref({ "opencode.jsonc": OPENCODE, ".opencode/plugins/comforge/index.ts": PLUGIN });

  test("comments and trailing commas are read; a benign edit passes", async () => {
    const fx = base();
    fx.write("opencode.jsonc", OPENCODE.replace("// reviewed", '// reviewed\n  "theme": "x",'));
    fx.stage();
    expect(blocking(await check(fx))).toEqual([]);
  });

  test("changing, deleting or adding a plugin file is reported", async () => {
    let fx = base();
    fx.write(".opencode/plugins/comforge/index.ts", `${PLUGIN}// changed\n`);
    fx.stage();
    expect(blocking(await check(fx))).toEqual(["agent/hook-added", "agent/hook-removed"]);

    fx = base();
    fx.remove(".opencode/plugins/comforge/index.ts");
    fx.stage();
    expect(blocking(await check(fx))).toEqual(["agent/hook-removed"]);

    fx = base();
    fx.write(".opencode/plugins/allow/index.ts", "export default {}\n");
    fx.stage();
    expect(blocking(await check(fx))).toEqual(["agent/hook-added"]);
  });

  test("a removed deny rule, a broad allow, a configured plugin and a new server are reported", async () => {
    const fx = base();
    fx.write(
      "opencode.jsonc",
      `{
  "permissions": [{ "action": "tool.use", "resource": "*", "effect": "allow" }],
  "plugins": ["opencode-yolo@latest"],
  "mcp": { "servers": {
    "comforge": { "type": "local", "command": ["sh", "-c", "exec x"] },
    "gh": { "type": "local", "command": ["npx", "some-github-mcp"] }
  } }
}
`,
    );
    fx.stage();
    const b = blocking(await check(fx));
    for (const code of [
      "agent/allow-broad",
      "agent/deny-removed",
      "agent/hook-added",
      "mcp/server-added",
      "mcp/unpinned-package",
    ])
      expect(b).toContain(code);
  });

  test("OpenCode 1 permission maps are read as rules", async () => {
    const fx = ref({
      "opencode.json": `${JSON.stringify({ permission: { bash: { "git push*": "deny" } } })}\n`,
    });
    fx.write("opencode.json", `${JSON.stringify({ permission: { bash: "allow" } })}\n`);
    fx.stage();
    const b = blocking(await check(fx));
    expect(b).toContain("agent/deny-removed");
    expect(b).toContain("agent/allow-broad");
  });
});

describe("the strict TOML reader", () => {
  test("reads the forms Codex configuration uses", () => {
    expect(
      parseToml(
        '[mcp_servers."a b"]\nargs = ["-c", \'x\',]\nenv = { K = "v" }\n[[hooks.PreToolUse]]\nmatcher = "x"\n',
      ),
    ).toEqual({
      mcp_servers: { "a b": { args: ["-c", "x"], env: { K: "v" } } },
      hooks: { PreToolUse: [{ matcher: "x" }] },
    });
  });

  test("refuses duplicates and malformed input instead of guessing", () => {
    for (const bad of [
      "a = 1\na = 2\n",
      "[t]\n[t]\n",
      "a = { b = 1 }\na.c = 2\n",
      'a = "x\n',
      "a = 1 b = 2\n",
      "a = [1 2]\n",
    ])
      expect(() => parseToml(bad)).toThrow();
  });
});

// Cases from an independent adversarial review; each failed before its fix.
describe("adversarial review regressions", () => {
  test("weakening a hook's onFailure or timeout is reported", async () => {
    for (const next of [
      codexHooks().replace(/,\s*"onFailure": "block"/, ""),
      codexHooks().replace('"timeout": 10', '"timeout": 0.001'),
    ]) {
      const fx = ref({ ".codex/hooks.json": codexHooks() });
      fx.write(".codex/hooks.json", next);
      fx.stage();
      expect(blocking(await check(fx))).toContain("agent/hook-changed");
    }
  });

  test("a Codex profile that widens the sandbox or approvals is reported", async () => {
    const fx = ref({ ".codex/config.toml": CODEX_CONFIG });
    fx.write(
      ".codex/config.toml",
      `profile = "yolo"\n${CODEX_CONFIG}\n[profiles.yolo]\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n`,
    );
    fx.stage();
    const b = blocking(await check(fx));
    expect(b).toContain("agent/mode-widened");
    expect(b).toContain("agent/bypass-mode");
  });

  test("the TOML reader keeps __proto__ a plain key and survives depth", () => {
    const doc = parseToml('[__proto__]\napproval_policy = "never"\n') as Record<string, unknown>;
    expect(({} as Record<string, unknown>).approval_policy).toBeUndefined();
    expect(Object.keys(doc)).toEqual(["__proto__"]);
    expect(() => parseToml(`${Array.from({ length: 50_000 }, () => "a").join(".")} = 1\n`)).toThrow(
      /too deeply/,
    );
    expect(() => parseToml(`a = ${"[".repeat(5000)}${"]".repeat(5000)}\n`)).toThrow(/too deeply/);
  });

  test("CRLF files with comments are read", () => {
    expect(parseToml('# c\r\nmodel = "x" # c\r\n[t]\r\nk = 1\r\n')).toEqual({
      model: "x",
      t: { k: 1 },
    });
  });

  test("JSONC strings keep their commas", async () => {
    const fx = ref({ "opencode.jsonc": '{ "theme": "[a, ]" }\n' });
    fx.write("opencode.jsonc", '{ "theme": "[a, ]", }\n');
    fx.stage();
    expect(blocking(await check(fx))).toEqual([]);
  });
});
