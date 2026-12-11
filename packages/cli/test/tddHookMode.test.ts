import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { evaluateHookEvent, type HookClient } from "../src/hooks/clients.ts";
import { hookCommand, openCodePluginSource, planHookInstall } from "../src/hooks/install.ts";
import { createOpenCodeHook } from "../src/hooks/opencode.ts";
import { gitCommonDir } from "../src/hooks/paths.ts";
import { NO_IDENTITIES } from "../src/hooks/policy.ts";
import { type HookOptions, parseHookArgs, telemetryFile } from "../src/hooks/runtime.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// The TDD rules under their own mode (`--tdd-mode`), independent of the
// general rules. A general denial is never lowered; omitted, everything is as before.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-303";

async function initiative(taskMode: "observe" | "enforce") {
  world = createWorld({
    config: baseConfig({
      workflow: {
        tdd: {
          mode: taskMode,
          testPaths: ["test/**"],
          runner: {
            kind: "bun",
            run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
          },
        },
      },
    }),
  });
  const issue = world.specIssue(TICKET);
  const r = await world.cli(["start", TICKET, "--issue", String(issue), "--no-provision"]);
  return r.json.checkout as string;
}

const HOOK_SRC = path.resolve(import.meta.dir, "..", "src", "hook.ts");

/** A project that pins @comforge/cli and has its hook executable installed (as agentHooks.test). */
function project(root: string) {
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "p", devDependencies: { "@comforge/cli": "9.9.9" } }),
  );
  mkdirSync(path.join(root, "node_modules", "@comforge", "cli"), { recursive: true });
  writeFileSync(
    path.join(root, "node_modules", "@comforge", "cli", "package.json"),
    JSON.stringify({
      version: "9.9.9",
      exports: { "./hooks/opencode": "./src/hooks/opencode.ts" },
    }),
  );
  mkdirSync(path.join(root, "node_modules", ".bin"), { recursive: true });
  symlinkSync(HOOK_SRC, path.join(root, "node_modules", ".bin", "comforge-hook"));
}

const event = (client: HookClient, dir: string, call: { write?: string; shell?: string }) => {
  if (client === "opencode")
    return call.write
      ? { tool: "write", input: { filePath: call.write } }
      : { tool: "bash", input: { command: call.shell } };
  const base = { hook_event_name: "PreToolUse", cwd: dir, session_id: "s" };
  return call.write
    ? { ...base, tool_name: "Write", tool_input: { file_path: call.write, content: "x" } }
    : { ...base, tool_name: "Bash", tool_input: { command: call.shell } };
};

function ask(
  client: HookClient,
  dir: string,
  call: { write?: string; shell?: string },
  mode: HookOptions["mode"],
  tddMode?: HookOptions["mode"],
) {
  const options: HookOptions = {
    mode,
    ...(tddMode ? { tddMode } : {}),
    failClosed: false,
    servers: NO_IDENTITIES,
  };
  // Codex sends file writes as apply_patch; Write is modelled for claude-code and opencode.
  const e =
    client === "codex" && call.write
      ? {
          hook_event_name: "PreToolUse",
          cwd: dir,
          session_id: "s",
          tool_name: "apply_patch",
          tool_input: {
            command: `*** Begin Patch\n*** Add File: ${call.write}\n+x\n*** End Patch`,
          },
        }
      : event(client, dir, call);
  const r = evaluateHookEvent(client, JSON.stringify(e), options, dir);
  const d = r.outcome?.decision as { action: string; code?: string } | undefined;
  return { effect: r.outcome?.effect ?? null, code: d?.action === "deny" ? d.code : null };
}

const CLIENTS: HookClient[] = ["claude-code", "codex", "opencode"];

describe("precedence", () => {
  test.each(
    CLIENTS,
  )("%s: general observe + TDD enforce denies an out-of-phase write of an enforce task", async (client) => {
    const checkout = await initiative("enforce");
    // Before: with --mode observe alone, the write is only recorded.
    expect(ask(client, checkout, { write: "src/sum.ts" }, "observe")).toEqual({
      effect: "observe",
      code: "tdd-implementation-before-red",
    });
    expect(ask(client, checkout, { write: "src/sum.ts" }, "observe", "enforce")).toEqual({
      effect: "deny",
      code: "tdd-implementation-before-red",
    });
    // A modelled shell write is denied the same way.
    expect(
      ask(client, checkout, { shell: "echo x > src/sum.ts" }, "observe", "enforce").effect,
    ).toBe("deny");
    // General rules stay observe: a push is recorded, not denied.
    expect(ask(client, checkout, { shell: "git push origin HEAD" }, "observe", "enforce")).toEqual({
      effect: "observe",
      code: "git-push",
    });
    // A permitted write still passes.
    expect(ask(client, checkout, { write: "README.md" }, "observe", "enforce").effect).not.toBe(
      "deny",
    );
  });

  test.each(CLIENTS)("%s: a general denial is never lowered by the TDD mode", async (client) => {
    const checkout = await initiative("enforce");
    for (const t of ["off", "observe", "enforce"] as const)
      expect(ask(client, checkout, { shell: "git push origin HEAD" }, "enforce", t).effect).toBe(
        "deny",
      );
  });

  test("general off + TDD enforce runs only the TDD rules", async () => {
    const checkout = await initiative("enforce");
    expect(ask("claude-code", checkout, { write: "src/sum.ts" }, "off", "enforce").effect).toBe(
      "deny",
    );
    expect(
      ask("claude-code", checkout, { shell: "git push origin HEAD" }, "off", "enforce"),
    ).toEqual({
      effect: "pass-through",
      code: null,
    });
    // Off for both: the hook does nothing.
    expect(ask("claude-code", checkout, { write: "src/sum.ts" }, "off", "off").effect).toBeNull();
  });

  test("general enforce + TDD off or observe does not deny TDD findings", async () => {
    const checkout = await initiative("enforce");
    expect(ask("claude-code", checkout, { write: "src/sum.ts" }, "enforce", "off")).toEqual({
      effect: "pass-through",
      code: null,
    });
    expect(ask("claude-code", checkout, { write: "src/sum.ts" }, "enforce", "observe")).toEqual({
      effect: "observe",
      code: "tdd-implementation-before-red",
    });
  });

  test("the task's pinned observe mode is never raised to a denial by the hook", async () => {
    const checkout = await initiative("observe");
    const r = ask("claude-code", checkout, { write: "src/sum.ts" }, "observe", "enforce");
    expect(r.effect).not.toBe("deny");
    expect(r.code).toBe("tdd-implementation-before-red");
  });

  test("no initiative: TDD enforce changes nothing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-tddmode-"));
    try {
      expect(ask("claude-code", dir, { write: "src/a.ts" }, "observe", "enforce").effect).toBe(
        "observe",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the decision log records the TDD mode only when it is set", async () => {
    const checkout = await initiative("enforce");
    ask("claude-code", checkout, { write: "src/sum.ts" }, "observe", "enforce");
    ask("claude-code", checkout, { write: "src/sum.ts" }, "observe");
    const lines = readFileSync(telemetryFile(gitCommonDir(checkout) as string), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines.slice(-2).map((l) => [l.mode, l.tddMode ?? null, l.decision])).toEqual([
      ["observe", "enforce", "deny"],
      ["observe", null, "would-deny"],
    ]);
  });
});

describe("arguments and installation", () => {
  test("parseHookArgs: --tdd-mode is optional and validated", () => {
    expect(parseHookArgs(["--mode", "observe"])).toEqual({
      mode: "observe",
      failClosed: false,
      servers: { github: [], other: [] },
    });
    expect(parseHookArgs(["--mode", "observe", "--tdd-mode", "enforce", "--fail-closed"])).toEqual({
      mode: "observe",
      tddMode: "enforce",
      failClosed: true,
      servers: { github: [], other: [] },
    });
    expect(parseHookArgs(["--mode=off", "--tdd-mode=observe"])).toMatchObject({
      mode: "off",
      tddMode: "observe",
    });
    expect(parseHookArgs(["--mode", "observe", "--tdd-mode", "strict"])).toEqual({
      error: "--tdd-mode takes off, observe, enforce",
    });
  });

  test("omitted, the installed entry and plugin are byte-identical to before", () => {
    expect(hookCommand("observe", false)).toBe(
      `"$CLAUDE_PROJECT_DIR"/node_modules/.bin/comforge-hook claude-code --mode observe`,
    );
    expect(hookCommand("observe", true, "codex", NO_IDENTITIES, "enforce")).toBe(
      `"$(git rev-parse --show-toplevel)"/node_modules/.bin/comforge-hook codex --mode observe --tdd-mode enforce --fail-closed`,
    );
    expect(openCodePluginSource("observe", false)).toContain(
      'const options = {"mode":"observe","failClosed":false,',
    );
    expect(openCodePluginSource("observe", true, NO_IDENTITIES, "enforce")).toContain(
      'const options = {"mode":"observe","tddMode":"enforce","failClosed":true,',
    );
  });

  test("OpenCode adapter honours tddMode and refuses an invalid one", async () => {
    const checkout = await initiative("enforce");
    const check = createOpenCodeHook({ mode: "observe", tddMode: "enforce" }, checkout);
    expect(() => check({ tool: "write", input: { filePath: "src/sum.ts" } })).toThrow(
      /tdd-implementation-before-red/,
    );
    expect(() =>
      createOpenCodeHook({ mode: "observe", tddMode: "loose" as never }, checkout),
    ).toThrow(/tddMode/);
    expect(() => createOpenCodeHook({ mode: "observe", failClosed: true }, checkout)).toThrow(
      /failClosed/,
    );
  });

  test.each(
    CLIENTS,
  )("%s: install plans, re-plans as unchanged, and status shows effective modes", async (client) => {
    await initiative("enforce");
    const root = world.primary;
    project(root);
    const plan = planHookInstall(root, {
      client,
      scope: "project",
      mode: "observe",
      tddMode: "enforce",
      failClosed: true,
      force: false,
    });
    expect(plan).toMatchObject({
      mode: "observe",
      tddMode: "enforce",
      effective: { general: "observe", tdd: "enforce" },
      failClosed: true,
    });
    const { applyHookInstall, hooksStatus } = await import("../src/hooks/install.ts");
    applyHookInstall(root, plan);
    const again = planHookInstall(root, {
      client,
      scope: "project",
      mode: "observe",
      tddMode: "enforce",
      failClosed: true,
      force: false,
    });
    expect(again.action).toBe("unchanged");
    // A different TDD mode is a different entry: refused without --force.
    expect(() =>
      planHookInstall(root, {
        client,
        scope: "project",
        mode: "observe",
        failClosed: false,
        force: false,
      }),
    ).toThrow(/force/);
    const status = hooksStatus(root, { client });
    const hook = status.scopes.flatMap((s) => s.hooks)[0] as Record<string, unknown>;
    expect(hook).toMatchObject({
      mode: "observe",
      tddMode: "enforce",
      effective: { general: "observe", tdd: "enforce" },
      failClosed: true,
      canonical: true,
    });
    expect(status.tdd).toContain("detected later");
    // The installed entry's arguments, run through the real evaluator executable (or adapter).
    if (client !== "opencode") {
      const { hooksCheck } = await import("../src/hooks/install.ts");
      const check = hooksCheck(root, { client });
      expect(check.ok).toBe(true);
    }
  });

  test("--fail-closed needs something that enforces", async () => {
    await initiative("enforce");
    project(world.primary);
    expect(() =>
      planHookInstall(world.primary, {
        scope: "project",
        mode: "observe",
        tddMode: "observe",
        failClosed: true,
        force: false,
      }),
    ).toThrow(/--fail-closed applies/);
  });

  test("CLI: agent install --hooks --tdd-mode and hooks evaluate", async () => {
    const checkout = await initiative("enforce");
    project(world.primary);
    const r = await world.cli([
      "agent",
      "install",
      "--client",
      "claude-code",
      "--hooks",
      "--mode",
      "observe",
      "--tdd-mode",
      "enforce",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.hooks).toMatchObject({ effective: { general: "observe", tdd: "enforce" } });
    const bad = await world.cli([
      "agent",
      "install",
      "--client",
      "claude-code",
      "--tdd-mode",
      "enforce",
    ]);
    expect([bad.code, bad.json.message]).toEqual([2, "--tdd-mode belongs to --hooks"]);
    const file = path.join(world.primary, "event.json");
    await Bun.write(file, JSON.stringify(event("claude-code", checkout, { write: "src/sum.ts" })));
    const ev = await world.cli(
      ["agent", "hooks", "evaluate", "--mode", "observe", "--tdd-mode", "enforce", "--event", file],
      checkout,
    );
    expect(ev.json).toMatchObject({ mode: "observe", tddMode: "enforce", effect: "deny" });
  });
});
