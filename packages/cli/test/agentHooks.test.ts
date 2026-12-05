import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { HOOK_MATCHER } from "../src/hooks/install.ts";
import { createWorld, type World } from "./harness.ts";

// The hook's installation lifecycle: planned before written, idempotent, scoped, atomic, and
// changing only Comforge's own entry. `check` runs the real evaluator executable on probes.

let world: World;
afterEach(() => world?.dispose());

const HOOK_SRC = path.resolve(import.meta.dir, "..", "src", "hook.ts");
const VERSION = "9.9.9";

/** A project that pins @comforge/cli and has its hook executable installed. */
function project(
  w: World,
  o: { pinned?: string | null; installed?: string | null; bin?: boolean } = {},
) {
  const pinned = o.pinned === undefined ? VERSION : o.pinned;
  const installed = o.installed === undefined ? VERSION : o.installed;
  writeFileSync(
    path.join(w.primary, "package.json"),
    JSON.stringify({ name: "p", devDependencies: pinned ? { "@comforge/cli": pinned } : {} }),
  );
  if (installed) {
    mkdirSync(path.join(w.primary, "node_modules", "@comforge", "cli"), { recursive: true });
    writeFileSync(
      path.join(w.primary, "node_modules", "@comforge", "cli", "package.json"),
      JSON.stringify({ version: installed }),
    );
  }
  if (o.bin !== false) {
    mkdirSync(path.join(w.primary, "node_modules", ".bin"), { recursive: true });
    symlinkSync(HOOK_SRC, path.join(w.primary, "node_modules", ".bin", "comforge-hook"));
  }
}

const settingsPath = (w: World, local = false) =>
  path.join(w.primary, ".claude", local ? "settings.local.json" : "settings.json");
const settings = (w: World, local = false) =>
  JSON.parse(readFileSync(settingsPath(w, local), "utf8"));
const install = (w: World, ...extra: string[]) =>
  w.cli(["agent", "install", "--client", "claude-code", "--hooks", "--agent", ...extra], w.primary);

describe("comforge agent install --hooks", () => {
  test("plans first, defaults to observe, then writes the canonical entry once", async () => {
    world = createWorld();
    project(world);
    const plan = await install(world);
    expect(plan.code).toBe(0);
    expect(plan.json.hooks).toMatchObject({
      action: "create",
      mode: "observe",
      scope: "project",
      path: ".claude/settings.json",
    });
    expect(plan.json.hooks.modeNote).toContain("never denies");
    expect(existsSync(settingsPath(world))).toBe(false);
    const done = await install(world, "--write");
    expect(done.code).toBe(0);
    const hooks = settings(world).hooks.PreToolUse;
    expect(hooks).toHaveLength(1);
    expect(hooks[0].matcher).toBe(HOOK_MATCHER);
    expect(hooks[0].hooks[0]).toEqual({
      type: "command",
      command: '"$CLAUDE_PROJECT_DIR"/node_modules/.bin/comforge-hook claude-code --mode observe',
      timeout: 10,
    });
    const again = await install(world, "--write");
    expect(again.json.hooks.action).toBe("unchanged");
    expect(settings(world).hooks.PreToolUse).toHaveLength(1);
    expect(world.gh.writes()).toHaveLength(0);
  });

  test("preserves every other key and hook; a mode change needs --force", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".claude"), { recursive: true });
    const mine = {
      permissions: { deny: ["Bash(rm -rf *)"], allow: ["Bash(bun test:*)"] },
      env: { FOO: "1" },
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./guard.sh" }] }],
        Stop: [{ hooks: [{ type: "command", command: "./checkpoint.sh" }] }],
      },
    };
    writeFileSync(settingsPath(world), JSON.stringify(mine));
    expect((await install(world, "--mode", "enforce", "--write")).code).toBe(0);
    const after = settings(world);
    expect(after.permissions).toEqual(mine.permissions);
    expect(after.env).toEqual(mine.env);
    expect(after.hooks.Stop).toEqual(mine.hooks.Stop);
    expect(after.hooks.PreToolUse[0]).toEqual(mine.hooks.PreToolUse[0]);
    expect(after.hooks.PreToolUse).toHaveLength(2);

    const change = await install(world, "--mode", "observe", "--write");
    expect(change.code).toBe(1);
    expect(JSON.parse(change.err).error).toBe("would-overwrite");
    expect(settings(world).hooks.PreToolUse[1].hooks[0].command).toContain("--mode enforce");
    const forced = await install(world, "--mode", "observe", "--write", "--force");
    expect(forced.json.hooks.action).toBe("replace");
    expect(settings(world).hooks.PreToolUse).toHaveLength(2);
    expect(settings(world).hooks.PreToolUse[1].hooks[0].command).toContain("--mode observe");
  });

  test("fail-closed adds onFailure block, and only with enforce", async () => {
    world = createWorld();
    project(world);
    expect((await install(world, "--fail-closed")).code).toBe(2);
    expect((await install(world, "--mode", "enforce", "--fail-closed", "--write")).code).toBe(0);
    const entry = settings(world).hooks.PreToolUse[0].hooks[0];
    expect(entry.onFailure).toBe("block");
    expect(entry.command).toEndWith("--mode enforce --fail-closed");
  });

  test("the local scope writes settings.local.json only", async () => {
    world = createWorld();
    project(world);
    expect((await install(world, "--scope", "local", "--write")).code).toBe(0);
    expect(existsSync(settingsPath(world, true))).toBe(true);
    expect(existsSync(settingsPath(world))).toBe(false);
    expect((await install(world, "--scope", "user")).code).toBe(2);
  });

  test("a malformed settings file is refused and left as it was", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".claude"), { recursive: true });
    for (const text of ["{ not json", "[]", '{"hooks": []}', '{"hooks": {"PreToolUse": {}}}']) {
      writeFileSync(settingsPath(world), text);
      const r = await install(world, "--write");
      expect(r.code).toBe(2);
      expect(JSON.parse(r.err).error).toBe("config-invalid");
      expect(readFileSync(settingsPath(world), "utf8")).toBe(text);
    }
    expect(existsSync(path.join(world.primary, ".claude", "skills"))).toBe(false);
  });

  test("the evaluator must be the project's own exactly pinned install", async () => {
    world = createWorld();
    project(world, { pinned: null, installed: null, bin: false });
    expect(JSON.parse((await install(world)).err).error).toBe("config-invalid");
    world.dispose();
    world = createWorld();
    project(world, { pinned: "^9.9.9" });
    expect(JSON.parse((await install(world)).err).error).toBe("policy-denied");
    world.dispose();
    world = createWorld();
    project(world, { installed: "9.9.8" });
    expect(JSON.parse((await install(world)).err).error).toBe("policy-denied");
    world.dispose();
    world = createWorld();
    project(world, { bin: false });
    expect(JSON.parse((await install(world)).err).message).toContain("predates hooks");
  });

  test("hook options without --hooks are usage errors", async () => {
    world = createWorld();
    const r = await world.cli(
      ["agent", "install", "--client", "claude-code", "--mode", "enforce"],
      world.primary,
    );
    expect(r.code).toBe(2);
  });
});

describe("comforge agent hooks", () => {
  test("status reports the installed entry, its mode and the evaluator", async () => {
    world = createWorld();
    project(world);
    const none = await world.cli(["agent", "hooks", "status", "--agent"], world.primary);
    expect(none.json.warnings).toContain(
      "no comforge-hook entry is installed in the project or local settings",
    );
    await install(world, "--mode", "enforce", "--write");
    const s = await world.cli(["agent", "hooks", "status", "--agent"], world.primary);
    expect(s.code).toBe(0);
    expect(s.json.scopes[0].hooks[0]).toMatchObject({
      mode: "enforce",
      canonical: true,
      failClosed: false,
    });
    expect(s.json.executable).toMatchObject({ version: VERSION, verifiedBy: "installed-version" });
    expect(s.json.warnings.join(" ")).toContain("enforce without --fail-closed");
  });

  test("check runs the real evaluator on probes for the installed mode", async () => {
    world = createWorld();
    project(world);
    await install(world, "--mode", "enforce", "--write");
    const c = await world.cli(["agent", "hooks", "check", "--agent"], world.primary);
    expect(c.code).toBe(0);
    expect(c.json.ok).toBe(true);
    expect(c.json.results.map((r: { got: string }) => r.got)).toEqual([
      "pass",
      "deny",
      "deny",
      "deny",
    ]);
    await install(world, "--mode", "observe", "--write", "--force");
    const o = await world.cli(["agent", "hooks", "check", "--agent"], world.primary);
    expect(o.json.results.every((r: { got: string }) => r.got === "pass")).toBe(true);
  });

  test("check fails when the evaluator is gone", async () => {
    world = createWorld();
    project(world);
    await install(world, "--mode", "enforce", "--write");
    writeFileSync(
      path.join(world.primary, "node_modules", "@comforge", "cli", "package.json"),
      "{}",
    );
    const c = await world.cli(["agent", "hooks", "check", "--agent"], world.primary);
    expect(c.code).toBe(1);
    expect(c.json.ok).toBe(false);
  });

  test("uninstall plans, then removes only Comforge's entry", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".claude"), { recursive: true });
    const foreign = { matcher: "Bash", hooks: [{ type: "command", command: "./guard.sh" }] };
    writeFileSync(
      settingsPath(world),
      JSON.stringify({ model: "x", hooks: { PreToolUse: [foreign] } }),
    );
    await install(world, "--mode", "enforce", "--write");
    const plan = await world.cli(["agent", "hooks", "uninstall", "--agent"], world.primary);
    expect(plan.json).toMatchObject({ action: "remove", written: false });
    expect(settings(world).hooks.PreToolUse).toHaveLength(2);
    const done = await world.cli(
      ["agent", "hooks", "uninstall", "--write", "--agent"],
      world.primary,
    );
    expect(done.json.written).toBe(true);
    expect(settings(world)).toEqual({ model: "x", hooks: { PreToolUse: [foreign] } });
    const again = await world.cli(
      ["agent", "hooks", "uninstall", "--write", "--agent"],
      world.primary,
    );
    expect(again.json.action).toBe("unchanged");
  });

  test("uninstall drops the hooks key it emptied", async () => {
    world = createWorld();
    project(world);
    await install(world, "--write");
    await world.cli(["agent", "hooks", "uninstall", "--write"], world.primary);
    expect(settings(world)).toEqual({});
  });

  test("evaluate shows the decision for one event file", async () => {
    world = createWorld();
    const file = path.join(world.primary, "event.json");
    writeFileSync(
      file,
      JSON.stringify({
        hook_event_name: "PreToolUse",
        cwd: world.primary,
        tool_name: "Bash",
        tool_input: { command: "gh pr merge 1" },
      }),
    );
    const r = await world.cli(
      ["agent", "hooks", "evaluate", "--mode", "enforce", "--event", file, "--agent"],
      world.primary,
    );
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({
      effect: "deny",
      decision: { code: "github-merge" },
      hookExit: 0,
    });
    const o = await world.cli(
      ["agent", "hooks", "evaluate", "--mode", "observe", "--event", file, "--agent"],
      world.primary,
    );
    expect(o.json).toMatchObject({ effect: "observe", decision: { action: "deny" } });
  });
});

describe("install lifecycle edge cases from the adversarial review", () => {
  test("a user's own hook that mentions comforge-hook is not Comforge's", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".claude"), { recursive: true });
    const own = {
      matcher: "Bash",
      hooks: [
        {
          type: "command",
          command:
            "node_modules/.bin/comforge-hook claude-code --mode observe >> /tmp/log; ./extra.sh",
        },
      ],
    };
    writeFileSync(settingsPath(world), JSON.stringify({ hooks: { PreToolUse: [own] } }));
    expect((await install(world, "--write")).json.hooks.action).toBe("merge");
    await world.cli(["agent", "hooks", "uninstall", "--write"], world.primary);
    expect(settings(world)).toEqual({ hooks: { PreToolUse: [own] } });
  });

  test("a symlinked settings file is written through to its target", async () => {
    world = createWorld();
    project(world);
    mkdirSync(path.join(world.primary, ".claude"), { recursive: true });
    const target = path.join(world.primary, "dotfiles-settings.json");
    writeFileSync(target, "{}");
    symlinkSync(target, settingsPath(world));
    expect((await install(world, "--write")).code).toBe(0);
    expect(lstatSync(settingsPath(world)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, "utf8")).hooks.PreToolUse).toHaveLength(1);
  });

  test("an unreadable installed manifest is a configuration error, not a crash", async () => {
    world = createWorld();
    project(world);
    writeFileSync(
      path.join(world.primary, "node_modules", "@comforge", "cli", "package.json"),
      "{ nope",
    );
    const r = await install(world);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.err).error).toBe("config-invalid");
  });
});
