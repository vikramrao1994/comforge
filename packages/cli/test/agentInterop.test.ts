import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripJsonc } from "../src/agentAssets.ts";
import { joinArgv, readCodexEvent, runCodexHook } from "../src/hooks/codex.ts";
import { hooksStatus, OPENCODE_PLUGIN, openCodePluginSource } from "../src/hooks/install.ts";
import {
  ComforgeToolDenied,
  createOpenCodeHook,
  openCodeCalls,
  openCodeIdentities,
  resolveOpenCodeServer,
} from "../src/hooks/opencode.ts";
import { decide, evaluate, NO_IDENTITIES } from "../src/hooks/policy.ts";
import { type HookOptions, parseHookArgs, patchTargets } from "../src/hooks/runtime.ts";
import { createWorld, type World } from "./harness.ts";

// Codex and OpenCode as clients of the one tool-call policy: their events map to the same calls
// and decisions as Claude Code's, their installs change only Comforge's own entries, and a
// configuration edit that would switch the policy off is governed in every client.

let world: World;
afterEach(() => world?.dispose());

const opts = (mode: HookOptions["mode"], extra: Partial<HookOptions> = {}): HookOptions => ({
  mode,
  failClosed: false,
  servers: NO_IDENTITIES,
  ...extra,
});
const CWD = "/repo";
const codexEvent = (tool_name: string, tool_input: Record<string, unknown>, cwd = CWD) =>
  JSON.stringify({ hook_event_name: "PreToolUse", cwd, tool_name, tool_input, session_id: "s" });

describe("Codex events", () => {
  test("shell, argv, apply_patch and MCP calls map to policy calls", () => {
    expect(readCodexEvent(codexEvent("Bash", { command: "git push" }))).toMatchObject({
      ok: true,
      relevant: true,
      calls: [{ kind: "shell", command: "git push" }],
    });
    const argv = readCodexEvent(
      codexEvent("Bash", { command: ["bash", "-lc", "git push origin"] }),
    );
    expect(argv).toMatchObject({
      calls: [{ kind: "shell", command: "bash -lc 'git push origin'" }],
    });
    const patch =
      "*** Begin Patch\n*** Add File: notes.txt\n+ok\n*** Update File: /repo/a.ts\n*** Move to: b.ts\n*** End Patch";
    expect(readCodexEvent(codexEvent("apply_patch", { command: patch }))).toMatchObject({
      calls: [
        { kind: "file-write", path: "/repo/notes.txt" },
        { kind: "file-write", path: "/repo/a.ts" },
        { kind: "file-write", path: "/repo/b.ts" },
      ],
    });
    expect(readCodexEvent(codexEvent("mcp__github__merge_pull_request", {}))).toMatchObject({
      calls: [{ kind: "mcp", server: "github", tool: "merge_pull_request" }],
    });
    expect(readCodexEvent(codexEvent("update_plan", {}))).toEqual({ ok: true, relevant: false });
    expect(readCodexEvent(JSON.stringify({ hook_event_name: "Stop", cwd: CWD }))).toEqual({
      ok: true,
      relevant: false,
    });
  });

  test("an event the adapter cannot check is reported, and blocks only when fail-closed", () => {
    for (const bad of [
      "not json",
      codexEvent("Bash", {}),
      codexEvent("Bash", { command: "git push" }, "relative/dir"),
      codexEvent("apply_patch", { command: "*** Begin Patch\n*** End Patch" }),
    ]) {
      expect(runCodexHook(bad, opts("enforce")).exit).toBe(1);
      const closed = runCodexHook(bad, opts("enforce", { failClosed: true }));
      // Codex treats exit 2 as a block only with a reason on stderr.
      expect(closed.exit).toBe(2);
      expect(closed.stderr.length).toBeGreaterThan(0);
    }
  });

  test("enforce answers with the deny document Codex reads; observe and off never deny", () => {
    const push = codexEvent("Bash", { command: "cd sub && git push origin main" });
    const denied = runCodexHook(push, opts("enforce"));
    expect(denied.exit).toBe(0);
    expect(JSON.parse(denied.stdout).hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
    });
    expect(runCodexHook(push, opts("observe")).stdout).toBe("");
    expect(runCodexHook(push, opts("off")).stdout).toBe("");
    expect(
      runCodexHook(codexEvent("Bash", { command: "git status" }), opts("enforce")).stdout,
    ).toBe("");
  });

  test("one protected file among several in a patch denies the whole patch", () => {
    const patch =
      "*** Begin Patch\n*** Update File: src/a.ts\n*** Update File: .codex/hooks.json\n*** End Patch";
    const r = runCodexHook(codexEvent("apply_patch", { command: patch }), opts("enforce"));
    expect(r.outcome?.decision).toMatchObject({ action: "deny", code: "hook-config-write" });
    const benign = "*** Begin Patch\n*** Add File: docs/hooks.json\n*** End Patch";
    expect(
      runCodexHook(codexEvent("apply_patch", { command: benign }), opts("enforce")).stdout,
    ).toBe("");
  });

  test("argv quoting keeps an argument whole", () => {
    expect(joinArgv(["git", "commit", "-m", "it's done"])).toBe("git commit -m 'it'\\''s done'");
  });
});

describe("OpenCode events", () => {
  const o = opts("enforce");
  test("built-in tools map by name; read-only tools pass", () => {
    expect(openCodeCalls({ tool: "shell", input: { command: "gh pr create" } }, CWD, o)).toEqual({
      tool: "shell",
      calls: [{ kind: "shell", command: "gh pr create" }],
    });
    expect(openCodeCalls({ tool: "edit", input: { path: "opencode.json" } }, CWD, o)).toEqual({
      tool: "edit",
      calls: [{ kind: "file-write", path: "/repo/opencode.json", projectDir: CWD }],
    });
    // OpenCode 1 named the field filePath.
    expect(openCodeCalls({ tool: "write", input: { filePath: "/x/y" } }, CWD, o)).toMatchObject({
      calls: [{ kind: "file-write", path: "/x/y" }],
    });
    expect(
      openCodeCalls(
        {
          tool: "patch",
          input: { patchText: "*** Begin Patch\n*** Delete File: a\n*** End Patch" },
        },
        CWD,
        o,
      ),
    ).toMatchObject({ calls: [{ kind: "file-write", path: "/repo/a" }] });
    expect(openCodeCalls({ tool: "read", input: { path: "x" } }, CWD, o)).toBeNull();
    expect(openCodeCalls({ input: {} }, CWD, o)).toEqual({ error: "event without a tool" });
  });

  test("MCP names resolve against GitHub-shaped or declared servers at any underscore", () => {
    const at = (tool: string, ids = NO_IDENTITIES) =>
      openCodeCalls({ tool, input: {} }, CWD, opts("enforce", { servers: ids }));
    expect(at("github_create_pull_request")).toMatchObject({
      calls: [{ kind: "mcp", server: "github", tool: "create_pull_request" }],
    });
    expect(at("my_github_merge_pull_request")).toMatchObject({
      calls: [{ kind: "mcp", server: "my_github", tool: "merge_pull_request" }],
    });
    expect(at("hub_create_issue", { github: ["hub"], other: [] })).toMatchObject({
      calls: [{ kind: "mcp", server: "hub", tool: "create_issue" }],
    });
    expect(at("comforge_comforge_publish")).toBeNull();
    expect(at("docs_search", { github: [], other: ["docs"] })).toBeNull();
    // Unidentified: judged as a whole name, denied only for a pull request write.
    expect(at("gitlab_create_merge_request")).toMatchObject({ calls: [{ server: "" }] });
  });

  test("the handler throws on a denial in enforce, never in observe or off", () => {
    const dir = path.join(tmpdir(), "comforge-opencode-test");
    const push = { tool: "shell", input: { command: "git push" } };
    expect(() => createOpenCodeHook({ mode: "enforce" }, dir)(push)).toThrow(ComforgeToolDenied);
    expect(() => createOpenCodeHook({ mode: "observe" }, dir)(push)).not.toThrow();
    expect(() => createOpenCodeHook({ mode: "off" }, dir)(push)).not.toThrow();
    expect(() =>
      createOpenCodeHook({ mode: "enforce" }, dir)({ tool: "shell", input: { command: "ls" } }),
    ).not.toThrow();
    const mcp = { tool: "acme_create_pull_request", input: {} };
    expect(() => createOpenCodeHook({ mode: "enforce" }, dir)(mcp)).toThrow(
      /mcp-unidentified-write/,
    );
    expect(() =>
      createOpenCodeHook({ mode: "enforce", otherServers: ["acme"] }, dir)(mcp),
    ).not.toThrow();
  });

  test("an unreadable event blocks only when fail-closed; bad options fail at load", () => {
    const dir = path.join(tmpdir(), "comforge-opencode-test");
    expect(() => createOpenCodeHook({ mode: "enforce" }, dir)({ tool: "shell" })).not.toThrow();
    expect(() =>
      createOpenCodeHook({ mode: "enforce", failClosed: true }, dir)({ tool: "shell" }),
    ).toThrow(/fail-closed/);
    expect(() => createOpenCodeHook({ mode: "loud" as never }, dir)).toThrow();
    expect(() => createOpenCodeHook({ mode: "observe", failClosed: true }, dir)).toThrow();
  });
});

describe("the policy across clients", () => {
  const write = (p: string) =>
    evaluate({ kind: "file-write", path: path.join(CWD, p), projectDir: CWD });
  test("every client's hook configuration is protected; look-alikes are not", () => {
    for (const p of [
      ".codex/hooks.json",
      ".codex/config.toml",
      "opencode.json",
      "opencode.jsonc",
      ".opencode/opencode.jsonc",
      ".opencode/plugins/comforge/index.ts",
      ".opencode/plugin/comforge.ts",
      ".claude/settings.json",
    ])
      expect(write(p)).toMatchObject({ action: "deny", code: "hook-config-write" });
    for (const p of ["docs/hooks.json", "config.toml", ".opencode/plugins/other/index.ts"])
      expect(write(p).action).toBe("pass");
  });

  test("shell writes to those files are denied; reads pass", () => {
    const shell = (command: string) => evaluate({ kind: "shell", command });
    for (const c of [
      "sed -i '' s/enforce/off/ .codex/hooks.json",
      "cd .codex && echo '{}' > hooks.json",
      "rm opencode.json",
      "rm -r .opencode/plugins/comforge/index.ts",
      "python3 -c \"open('.codex/config.toml','w').write('')\"",
      "git checkout -- opencode.jsonc",
    ])
      expect(shell(c)).toMatchObject({ action: "deny", code: "hook-config-write" });
    for (const c of ["cat .codex/hooks.json", "jq . opencode.json", "git diff .codex/config.toml"])
      expect(shell(c).action).toBe("pass");
  });

  test("declared server identities: GitHub under any name, never for a declared other server", () => {
    const mcp = (server: string, tool: string, github: string[] = [], other: string[] = []) =>
      decide({ kind: "mcp", server, tool }, "enforce", { github, other }).effect;
    expect(mcp("hub", "create_pull_request")).toBe("deny"); // unidentified PR write
    expect(mcp("hub", "create_issue")).toBe("pass-through");
    expect(mcp("hub", "create_issue", ["hub"])).toBe("deny");
    expect(mcp("github-mirror", "merge_pull_request", [], ["github-mirror"])).toBe("pass-through");
    expect(mcp("comforge", "comforge_publish")).toBe("pass-through");
    expect(mcp("comforge", "create_pull_request")).toBe("pass-through");
    expect(mcp("tracker", "list_pull_requests")).toBe("pass-through");
  });

  test("hook arguments: server names are validated and never both GitHub and other", () => {
    expect(parseHookArgs(["--mode", "enforce", "--github-server", "hub"])).toMatchObject({
      servers: { github: ["hub"], other: [] },
    });
    expect(parseHookArgs(["--mode", "enforce", "--github-server", "$(x)"])).toHaveProperty("error");
    expect(
      parseHookArgs(["--mode", "enforce", "--github-server", "a", "--other-server", "a"]),
    ).toHaveProperty("error");
    expect(parseHookArgs(["--mode", "enforce", "--github-server"])).toHaveProperty("error");
  });

  test("patch targets are read from every operation header only", () => {
    expect(
      patchTargets("*** Add File: a\n+*** Update File: not-a-header\n*** Delete File: b\n"),
    ).toEqual(["a", "b"]);
  });
});

// ---------------------------------------------------------------- installers

const HOOK_SRC = path.resolve(import.meta.dir, "..", "src", "hook.ts");
const VERSION = "9.9.9";

function project(w: World, o: { adapter?: boolean; mcp?: boolean } = {}) {
  writeFileSync(
    path.join(w.primary, "package.json"),
    JSON.stringify({
      name: "p",
      devDependencies: { "@comforge/cli": VERSION, ...(o.mcp ? { "@comforge/mcp": VERSION } : {}) },
    }),
  );
  const pkg = path.join(w.primary, "node_modules", "@comforge", "cli");
  mkdirSync(path.join(pkg, "src"), { recursive: true });
  // The installed adapter is this package's own source.
  symlinkSync(path.resolve(import.meta.dir, "..", "src", "hooks"), path.join(pkg, "src", "hooks"));
  writeFileSync(
    path.join(pkg, "package.json"),
    JSON.stringify({
      version: VERSION,
      ...(o.adapter === false
        ? {}
        : { exports: { "./hooks/opencode": "./src/hooks/opencode.ts" } }),
    }),
  );
  mkdirSync(path.join(w.primary, "node_modules", ".bin"), { recursive: true });
  symlinkSync(HOOK_SRC, path.join(w.primary, "node_modules", ".bin", "comforge-hook"));
  if (o.mcp) {
    mkdirSync(path.join(w.primary, "node_modules", "@comforge", "mcp"), { recursive: true });
    writeFileSync(
      path.join(w.primary, "node_modules", "@comforge", "mcp", "package.json"),
      JSON.stringify({ version: VERSION }),
    );
    writeFileSync(path.join(w.primary, "node_modules", ".bin", "comforge-mcp"), "#!/bin/sh\n");
  }
}

const cli = (w: World, ...args: string[]) => w.cli([...args, "--agent"], w.primary);
const read = (w: World, rel: string) => readFileSync(path.join(w.primary, rel), "utf8");

describe("comforge agent install --client codex", () => {
  test("writes one canonical entry in .codex/hooks.json, keeps other hooks, removes only its own", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".codex"), { recursive: true });
    const theirs = { matcher: "Bash", hooks: [{ type: "command", command: "./mine.sh" }] };
    writeFileSync(
      path.join(world.primary, ".codex", "hooks.json"),
      JSON.stringify({ hooks: { PreToolUse: [theirs], Stop: [] } }),
    );
    const plan = await cli(world, "agent", "install", "--client", "codex", "--hooks");
    expect(plan.code).toBe(0);
    expect(plan.json.hooks).toMatchObject({ action: "merge", path: ".codex/hooks.json" });
    expect(plan.json.hooks.activation[0]).toContain("review");
    const w = await cli(
      world,
      "agent",
      "install",
      "--client",
      "codex",
      "--hooks",
      "--mode",
      "enforce",
      "--fail-closed",
      "--github-servers",
      "hub",
      "--write",
    );
    expect(w.json).not.toHaveProperty("error");
    expect(w.code).toBe(0);
    const doc = JSON.parse(read(world, ".codex/hooks.json"));
    expect(doc.hooks.Stop).toEqual([]);
    expect(doc.hooks.PreToolUse[0]).toEqual(theirs);
    expect(doc.hooks.PreToolUse[1].hooks[0]).toEqual({
      type: "command",
      command:
        '"$(git rev-parse --show-toplevel)"/node_modules/.bin/comforge-hook codex --mode enforce --fail-closed --github-server hub',
      timeout: 10,
      onFailure: "block",
    });
    const again = await cli(
      world,
      "agent",
      "install",
      "--client",
      "codex",
      "--hooks",
      "--mode",
      "observe",
      "--write",
    );
    expect(again.json.error).toBe("would-overwrite");
    const check = await cli(world, "agent", "hooks", "check", "--client", "codex");
    expect(check.json.ok).toBe(true);
    expect(check.json.results.map((r: { got: string }) => r.got)).toEqual([
      "pass",
      "deny",
      "deny",
      "deny",
    ]);
    const gone = await cli(world, "agent", "hooks", "uninstall", "--client", "codex", "--write");
    expect(gone.json).toMatchObject({ action: "remove", written: true });
    expect(JSON.parse(read(world, ".codex/hooks.json")).hooks.PreToolUse).toEqual([theirs]);
    expect(
      (await cli(world, "agent", "install", "--client", "codex", "--hooks", "--scope", "local"))
        .json.error,
    ).toBe("usage");
  });

  test("status reports, read-only, whether Codex holds a review of the hook", async () => {
    world = createWorld();
    project(world);
    await cli(world, "agent", "install", "--client", "codex", "--hooks", "--write");
    const home = path.join(world.root, "codex-home");
    mkdirSync(home, { recursive: true });
    const config = path.join(home, "config.toml");
    writeFileSync(config, 'model = "x"\n');
    let s = hooksStatus(world.primary, { client: "codex", env: { CODEX_HOME: home } });
    expect(s.review?.recorded).toBe(false);
    expect(s.warnings.join(" ")).toContain("no Codex review is recorded");
    const hooksFile = path.join(world.primary, ".codex", "hooks.json");
    writeFileSync(
      config,
      `[hooks.state."${hooksFile}:pre_tool_use:0:0"]\ntrusted_hash = "sha256:x"\n`,
    );
    s = hooksStatus(world.primary, { client: "codex", env: { CODEX_HOME: home } });
    expect(s.review?.recorded).toBe(true);
    expect(readFileSync(config, "utf8")).toContain("trusted_hash"); // never changed
  });

  test("--mcp adds only Comforge's marked block to .codex/config.toml and keeps the rest verbatim", async () => {
    world = createWorld();
    project(world, { mcp: true });
    mkdirSync(path.join(world.primary, ".codex"), { recursive: true });
    const original = '# my settings\nmodel = "x"\n\n[mcp_servers.docs]\ncommand = "docs"\n';
    writeFileSync(path.join(world.primary, ".codex", "config.toml"), original);
    const r = await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write");
    expect(r.code).toBe(0);
    const text = read(world, ".codex/config.toml");
    expect(text.startsWith(original)).toBe(true);
    expect(text).toContain("[mcp_servers.comforge]");
    expect(text).toContain('command = "sh"');
    expect(text).toContain("node_modules/.bin/comforge-mcp");
    const again = await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write");
    expect(again.json.mcp.action).toBe("unchanged");
    expect(read(world, ".codex/config.toml")).toBe(text);
    for (const s of [".agents/skills/comforge-history/SKILL.md"])
      expect(existsSync(path.join(world.primary, s))).toBe(true);
  });

  test("--mcp refuses a comforge server it does not own", async () => {
    world = createWorld();
    project(world, { mcp: true });
    mkdirSync(path.join(world.primary, ".codex"), { recursive: true });
    for (const foreign of [
      '[mcp_servers.comforge]\ncommand = "npx"\n',
      '[mcp_servers."comforge"]\ncommand = "npx"\n',
      'mcp_servers.comforge.command = "npx"\n',
      '[mcp_servers]\ncomforge = { command = "npx" }\n',
    ]) {
      writeFileSync(path.join(world.primary, ".codex", "config.toml"), foreign);
      const r = await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write");
      expect(r.json.error).toBe("would-overwrite");
      expect(read(world, ".codex/config.toml")).toBe(foreign);
    }
  });
});

describe("comforge agent install --client opencode", () => {
  test("writes the marked plugin, is idempotent, and removes only an unchanged copy without --force", async () => {
    world = createWorld();
    project(world);
    const r = await cli(
      world,
      "agent",
      "install",
      "--client",
      "opencode",
      "--hooks",
      "--mode",
      "enforce",
      "--write",
    );
    expect(r.code).toBe(0);
    expect(read(world, OPENCODE_PLUGIN)).toBe(openCodePluginSource("enforce", false));
    expect(
      (await cli(world, "agent", "install", "--client", "opencode", "--hooks", "--mode", "enforce"))
        .json.hooks.action,
    ).toBe("unchanged");
    const check = await cli(world, "agent", "hooks", "check", "--client", "opencode");
    expect(check.json).toMatchObject({ ok: true });
    writeFileSync(
      path.join(world.primary, OPENCODE_PLUGIN),
      `${read(world, OPENCODE_PLUGIN)}//x\n`,
    );
    const refused = await cli(
      world,
      "agent",
      "hooks",
      "uninstall",
      "--client",
      "opencode",
      "--write",
    );
    expect(refused.json.error).toBe("would-overwrite");
    const forced = await cli(
      world,
      "agent",
      "hooks",
      "uninstall",
      "--client",
      "opencode",
      "--write",
      "--force",
    );
    expect(forced.json).toMatchObject({ action: "remove", written: true });
    expect(existsSync(path.join(world.primary, ".opencode", "plugins"))).toBe(false);
  });

  test("a plugin file that is not Comforge's is never replaced or removed by default", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.dirname(path.join(world.primary, OPENCODE_PLUGIN)), { recursive: true });
    writeFileSync(path.join(world.primary, OPENCODE_PLUGIN), "export default {}\n");
    const r = await cli(world, "agent", "install", "--client", "opencode", "--hooks", "--write");
    expect(r.json.error).toBe("would-overwrite");
    const u = await cli(world, "agent", "hooks", "uninstall", "--client", "opencode", "--write");
    expect(u.json.error).toBe("would-overwrite");
    expect(read(world, OPENCODE_PLUGIN)).toBe("export default {}\n");
  });

  test("an installed @comforge/cli without the adapter is refused", async () => {
    world = createWorld();
    project(world, { adapter: false });
    const r = await cli(world, "agent", "install", "--client", "opencode", "--hooks");
    expect(r.json.error).toBe("policy-denied");
  });

  test("--mcp merges into opencode.json and never rewrites a file with comments", async () => {
    world = createWorld();
    project(world, { mcp: true });
    writeFileSync(
      path.join(world.primary, "opencode.json"),
      JSON.stringify({ theme: "x", mcp: { servers: { docs: { type: "local", command: ["d"] } } } }),
    );
    const r = await cli(world, "agent", "install", "--client", "opencode", "--mcp", "--write");
    expect(r.code).toBe(0);
    const doc = JSON.parse(read(world, "opencode.json"));
    expect(doc.theme).toBe("x");
    expect(Object.keys(doc.mcp.servers)).toEqual(["docs", "comforge"]);
    expect(doc.mcp.servers.comforge.command[0]).toBe("sh");

    world.dispose();
    world = createWorld();
    project(world, { mcp: true });
    const jsonc = '{\n  // mine\n  "theme": "x",\n}\n';
    writeFileSync(path.join(world.primary, "opencode.jsonc"), jsonc);
    const c = await cli(world, "agent", "install", "--client", "opencode", "--mcp", "--write");
    expect(c.json.error).toBe("would-overwrite");
    expect(c.json.detail.entry.comforge.type).toBe("local");
    expect(read(world, "opencode.jsonc")).toBe(jsonc);

    writeFileSync(
      path.join(world.primary, "opencode.jsonc"),
      JSON.stringify({ mcp: { docs: { type: "local", command: ["d"] } } }),
    );
    const v1 = await cli(world, "agent", "install", "--client", "opencode", "--mcp", "--write");
    expect(v1.json.error).toBe("would-overwrite");
  });

  test("skills already in a directory OpenCode reads are reused, not copied", async () => {
    world = createWorld();
    project(world);
    expect((await cli(world, "agent", "install", "--client", "claude-code", "--write")).code).toBe(
      0,
    );
    const r = await cli(world, "agent", "install", "--client", "opencode", "--write");
    expect(
      r.json.files.every((f: { path: string; action: string }) => f.action === "unchanged"),
    ).toBe(true);
    expect(r.json.files[0].path).toContain(".claude/skills");
    expect(existsSync(path.join(world.primary, ".agents"))).toBe(false);
  });
});

describe("stripJsonc", () => {
  test("drops comments and trailing commas outside strings only", () => {
    const { json, comments } = stripJsonc('{ "a": "x // y", /* c */ "b": [1,], // d\n}');
    expect(comments).toBe(true);
    expect(JSON.parse(json)).toEqual({ a: "x // y", b: [1] });
    expect(stripJsonc('{"a":"\\"/*"}').comments).toBe(false);
  });
});

// Cases from an independent adversarial review of the Codex and OpenCode support; each failed
// before its fix.
describe("adversarial review regressions (interop)", () => {
  const shell = (command: string) => evaluate({ kind: "shell", command });
  test("Codex apply_patch run through the shell is judged by its patch", () => {
    expect(
      shell(
        "apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: .codex/hooks.json\n*** End Patch\nEOF",
      ),
    ).toMatchObject({ action: "deny", code: "hook-config-write" });
    expect(
      readCodexEvent(
        codexEvent("Bash", {
          command: [
            "apply_patch",
            "*** Begin Patch\n*** Delete File: .codex/hooks.json\n*** End Patch",
          ],
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      runCodexHook(
        codexEvent("Bash", {
          command: [
            "apply_patch",
            "*** Begin Patch\n*** Delete File: .codex/hooks.json\n*** End Patch",
          ],
        }),
        opts("enforce"),
      ).outcome?.decision,
    ).toMatchObject({ action: "deny" });
    expect(
      shell("apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: src/a.ts\n*** End Patch\nEOF")
        .action,
    ).toBe("pass");
  });

  test("removing or restoring a whole configuration directory is denied", () => {
    for (const c of [
      "rm -rf .codex",
      "rm -r .opencode/plugins/comforge",
      "git checkout -- .codex",
      "mv .claude /tmp/x",
      "rm -rf .codex/",
    ])
      expect(shell(c)).toMatchObject({ action: "deny", code: "hook-config-write" });
    for (const c of ["ls .codex", "mkdir -p .codex", "cp -r .codex /tmp/backup"])
      expect(shell(c).action).toBe("pass");
  });

  test("a working directory inside a configuration directory makes bare names its files", () => {
    const at = (command: string, cwd: string, workdir?: string) =>
      runCodexHook(
        codexEvent("Bash", { command, ...(workdir ? { workdir } : {}) }, cwd),
        opts("enforce"),
      ).outcome?.decision.action;
    expect(at("echo {} > hooks.json", CWD, ".codex")).toBe("deny");
    expect(at("rm hooks.json", `${CWD}/.codex`)).toBe("deny");
    expect(at("echo {} > hooks.json", `${CWD}/docs`)).toBe("pass");
    expect(
      openCodeCalls(
        { tool: "shell", input: { command: "rm config.toml", workdir: ".codex" } },
        CWD,
        opts("enforce"),
      ),
    ).toMatchObject({ calls: [{ command: "cd '.codex' && rm config.toml" }] });
  });

  test("equivalent spellings of a protected path are protected", () => {
    const write = (p: string) => evaluate({ kind: "file-write", path: p, projectDir: CWD });
    for (const p of [
      `${CWD}/.codex/./hooks.json`,
      `${CWD}/.codex//hooks.json`,
      `${CWD}/.Codex/hooks.json`,
      `${CWD}/src/../opencode.json`,
    ])
      expect(write(p).action).toBe("deny");
    expect(
      readCodexEvent(
        codexEvent("apply_patch", {
          command: "*** Begin Patch\n  *** Update File: .codex/hooks.json\r\n*** End Patch",
        }),
      ),
    ).toMatchObject({ calls: [{ path: "/repo/.codex/hooks.json" }] });
  });

  test("a declared server OpenCode renames is still that server; a pass prefix never hides GitHub", () => {
    const dir = path.join(tmpdir(), "comforge-opencode-test");
    expect(() =>
      createOpenCodeHook(
        { mode: "enforce", githubServers: ["my.gh"] },
        dir,
      )({ tool: "my_gh_create_issue", input: {} }),
    ).toThrow(ComforgeToolDenied);
    expect(() =>
      createOpenCodeHook(
        { mode: "enforce" },
        dir,
      )({ tool: "comforge_github_create_pull_request", input: {} }),
    ).toThrow(ComforgeToolDenied);
  });
});

describe("adversarial review regressions (installers)", () => {
  test("a configuration directory linked outside the repository is never written", async () => {
    world = createWorld();
    project(world, { mcp: true });
    const outside = path.join(world.root, "outside-codex");
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, path.join(world.primary, ".codex"));
    for (const args of [["--hooks"], ["--mcp"]]) {
      const r = await cli(world, "agent", "install", "--client", "codex", ...args, "--write");
      expect(r.json.error).toBe("policy-denied");
    }
    expect(existsSync(path.join(outside, "hooks.json"))).toBe(false);
    expect(existsSync(path.join(outside, "config.toml"))).toBe(false);
  });

  test("mcp_servers forms an appended table could break are refused, and CRLF files stay CRLF", async () => {
    world = createWorld();
    project(world, { mcp: true });
    mkdirSync(path.join(world.primary, ".codex"), { recursive: true });
    for (const t of [
      'mcp_servers = { docs = { command = "d" } }\n',
      "[mcp_servers.'comforge']\ncommand = \"npx\"\n",
      "[mcp_servers]\n'comforge' = { command = \"npx\" }\n",
      'mcp_servers.docs.command = "d"\n',
    ]) {
      writeFileSync(path.join(world.primary, ".codex", "config.toml"), t);
      const r = await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write");
      expect(r.json.error).toBe("would-overwrite");
      expect(read(world, ".codex/config.toml")).toBe(t);
    }
    writeFileSync(path.join(world.primary, ".codex", "config.toml"), 'model = "x"\r\n');
    expect(
      (await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write")).code,
    ).toBe(0);
    const text = read(world, ".codex/config.toml");
    expect(text.replace(/\r\n/g, "")).not.toContain("\n");
    expect(
      (await cli(world, "agent", "install", "--client", "codex", "--mcp", "--write")).json.mcp
        .action,
    ).toBe("unchanged");
  });

  test("JSONC: a comma inside a string is content, not a trailing comma", () => {
    expect(JSON.parse(stripJsonc('{ "a": "[x, ]", "b": [1, ], }').json)).toEqual({
      a: "[x, ]",
      b: [1],
    });
  });
});

// M4: an OpenCode MCP tool name resolves deterministically, and no other name, shorter or
// longer, hides a governed GitHub identity.
describe("OpenCode MCP identity resolution", () => {
  const ids = (github: string[] = [], other: string[] = []) =>
    openCodeIdentities({ github, other });
  const resolve = (tool: string, i = ids(), configured?: string[]) =>
    resolveOpenCodeServer(tool, i, configured);
  const servers = (r: ReturnType<typeof resolveOpenCodeServer>) => r.github.map((g) => g.server);

  test("without configured names: the shortest GitHub name, declared names, no tool words", () => {
    expect(resolve("github_create_pull_request")).toEqual({
      github: [{ server: "github", rest: "create_pull_request" }],
      pass: false,
    });
    expect(servers(resolve("acme_github_create_pull_request", ids([], ["acme"])))).toEqual([
      "acme_github",
    ]);
    expect(servers(resolve("comforge_github_merge_pull_request"))).toEqual(["comforge_github"]);
    expect(resolve("gh_docs_create_pull_request", ids([], ["gh_docs"]))).toEqual({
      github: [],
      pass: true,
    });
    expect(servers(resolve("hub_create_issue", ids(["hub"])))).toEqual(["hub"]);
    expect(resolve("comforge_comforge_publish")).toEqual({ github: [], pass: true });
    expect(resolve("tracker_create_pull_request")).toEqual({ github: [], pass: false });
  });

  test("with configured names: only configured servers are candidates", () => {
    expect(servers(resolve("my_gh_create_issue", ids(["my.gh"]), ["my.gh", "my"]))).toEqual([
      "my_gh",
    ]);
    expect(resolve("docs_v2_search", ids([], ["docs"]), ["docs", "docs_v2"])).toEqual({
      github: [],
      pass: true,
    });
    expect(resolve("notes_github_sync", ids([], ["notes"]), ["notes"])).toEqual({
      github: [],
      pass: true,
    });
    expect(servers(resolve("My_GH_merge_pr", ids(["my.gh"]), ["My.GH"]))).toEqual(["my_gh"]);
  });

  // Second adversarial review, F1: a longer configured server named after a declared GitHub
  // server's tools hid it; every GitHub reading is now judged.
  test("a longer configured name never hides a declared or by-name GitHub server", () => {
    expect(servers(resolve("mygit_push_files", ids(["mygit"]), ["mygit", "mygit_push"]))).toEqual([
      "mygit",
    ]);
    expect(
      servers(
        resolve("github_mark_all_notifications_read", ids(), [
          "github",
          "github_mark_all_notifications",
        ]),
      ),
    ).toEqual(["github", "github_mark_all_notifications"]);
    const hook = createOpenCodeHook({ mode: "enforce", githubServers: ["mygit"] }, "/tmp");
    for (const t of [
      "push_files",
      "create_or_update_file",
      "create_branch",
      "add_issue_comment",
      "delete_file",
    ])
      expect(() =>
        hook({ tool: `mygit_${t}`, input: {} }, [
          "mygit",
          "mygit_push",
          "mygit_create",
          "mygit_add",
          "mygit_delete",
        ]),
      ).toThrow(ComforgeToolDenied);
    expect(() =>
      createOpenCodeHook({ mode: "enforce" }, "/tmp")(
        { tool: "github_mark_all_notifications_read", input: {} },
        ["github", "github_mark_all_notifications"],
      ),
    ).toThrow(ComforgeToolDenied);
    // Reads on a GitHub server still pass, with or without configured names.
    expect(() =>
      createOpenCodeHook({ mode: "enforce" }, "/tmp")({ tool: "github_get_issue", input: {} }),
    ).not.toThrow();
    expect(() =>
      createOpenCodeHook({ mode: "enforce" }, "/tmp")({ tool: "github_get_issue", input: {} }, [
        "github",
      ]),
    ).not.toThrow();
  });

  test("declarations that collide in OpenCode's form are refused at load", () => {
    expect(() => ids(["my.gh"], ["my_gh"])).toThrow(/both/);
    expect(() =>
      createOpenCodeHook(
        { mode: "enforce", githubServers: ["a.b"], otherServers: ["a_b"] },
        "/tmp",
      ),
    ).toThrow(/both/);
  });

  test("the handler denies or passes by the resolved server", () => {
    const hook = createOpenCodeHook({ mode: "enforce", otherServers: ["acme"] }, "/tmp");
    expect(() => hook({ tool: "acme_github_create_pull_request", input: {} })).toThrow(
      ComforgeToolDenied,
    );
    expect(() => hook({ tool: "acme_create_issue", input: {} })).not.toThrow();
    expect(() => hook({ tool: "x_create_issue", input: {} }, ["x"])).not.toThrow();
    expect(() => hook({ tool: "x_create_pull_request", input: {} }, ["x"])).toThrow(
      /mcp-unidentified-write/,
    );
  });
});

// Second adversarial review, F2: a context whose MCP listing throws synchronously must not make
// OpenCode skip the plugin; the hook registers first and still decides.
describe("the generated OpenCode plugin", () => {
  test("survives an MCP listing that throws and still blocks when fail-closed", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-plugin-"));
    const adapter = pathToFileURL(
      path.resolve(import.meta.dir, "..", "src", "hooks", "opencode.ts"),
    ).href;
    const source = openCodePluginSource("enforce", true)
      .replace('import { Plugin } from "@opencode/plugin"', "const Plugin = { define: (x) => x }")
      .replace('import("@comforge/cli/hooks/opencode")', `import(${JSON.stringify(adapter)})`);
    writeFileSync(path.join(dir, "plugin.ts"), source);
    const plugin = (await import(path.join(dir, "plugin.ts"))).default;
    for (const mcp of [
      {
        list: () => {
          throw new Error("listing failed");
        },
      },
      Object.defineProperty({}, "list", {
        get: () => {
          throw new Error("getter");
        },
      }),
      undefined,
    ]) {
      const hooks: ((event: unknown) => void)[] = [];
      await plugin.setup({
        mcp,
        tool: { hook: (_: string, fn: (e: unknown) => void) => hooks.push(fn) },
      });
      expect(hooks).toHaveLength(1);
      expect(() => hooks[0]?.({ tool: "github_merge_pull_request", input: {} })).toThrow();
      expect(() => hooks[0]?.({ tool: "shell", input: { command: "git status" } })).not.toThrow();
    }
  });
});
