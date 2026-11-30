import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SKILLS } from "../src/agentAssets.ts";
import { createWorld, type World } from "./harness.ts";

let world: World;
afterEach(() => world?.dispose());

describe("comforge agent install --client claude-code", () => {
  test("plans without writing; --write creates the skills; a second run changes nothing", async () => {
    world = createWorld();
    const plan = await world.cli(
      ["agent", "install", "--client", "claude-code", "--agent"],
      world.primary,
    );
    expect(plan.code).toBe(0);
    expect(plan.json.written).toBe(false);
    expect(plan.json.files.map((f: { action: string }) => f.action)).toEqual(
      SKILLS.map(() => "create"),
    );
    expect(existsSync(path.join(world.primary, ".claude"))).toBe(false);
    const done = await world.cli(
      ["agent", "install", "--client", "claude-code", "--write", "--agent"],
      world.primary,
    );
    expect(done.json.written).toBe(true);
    for (const s of SKILLS) {
      const text = readFileSync(
        path.join(world.primary, ".claude", "skills", s.name, "SKILL.md"),
        "utf8",
      );
      expect(text.startsWith(`---\nname: ${s.name}\ndescription: `)).toBe(true);
      expect(s.description.length).toBeLessThan(400);
      expect(text).toMatch(/Not for|Never/);
    }
    const again = await world.cli(
      ["agent", "install", "--client", "claude-code", "--write", "--agent"],
      world.primary,
    );
    expect(again.json.files.every((f: { action: string }) => f.action === "unchanged")).toBe(true);
    expect(world.gh.writes()).toHaveLength(0);
  });

  test("a locally edited skill is not overwritten without --force", async () => {
    world = createWorld();
    await world.cli(["agent", "install", "--client", "claude-code", "--write"], world.primary);
    const file = path.join(world.primary, ".claude", "skills", "comforge-history", "SKILL.md");
    writeFileSync(file, "my own edits\n");
    const r = await world.cli(
      ["agent", "install", "--client", "claude-code", "--write", "--agent"],
      world.primary,
    );
    expect(r.code).toBe(1);
    expect(JSON.parse(r.err).error).toBe("would-overwrite");
    expect(readFileSync(file, "utf8")).toBe("my own edits\n");
    expect(
      (
        await world.cli(
          ["agent", "install", "--client", "claude-code", "--write", "--force"],
          world.primary,
        )
      ).code,
    ).toBe(0);
  });

  /** A project that pins and installs @comforge/mcp at `pinned`/`installed`. */
  const project = (w: World, pinned: string | null, installed: string | null, bin = true) => {
    writeFileSync(
      path.join(w.primary, "package.json"),
      JSON.stringify({ name: "p", devDependencies: pinned ? { "@comforge/mcp": pinned } : {} }),
    );
    if (installed) {
      mkdirSync(path.join(w.primary, "node_modules", "@comforge", "mcp"), { recursive: true });
      writeFileSync(
        path.join(w.primary, "node_modules", "@comforge", "mcp", "package.json"),
        JSON.stringify({ version: installed }),
      );
    }
    if (bin) {
      mkdirSync(path.join(w.primary, "node_modules", ".bin"), { recursive: true });
      writeFileSync(path.join(w.primary, "node_modules", ".bin", "comforge-mcp"), "#!/bin/sh\n");
    }
  };
  const install = (w: World, ...extra: string[]) =>
    w.cli(["agent", "install", "--client", "claude-code", "--mcp", ...extra, "--agent"], w.primary);

  test("--mcp points at the project's own pinned install and merges without touching other servers", async () => {
    world = createWorld();
    project(world, "0.9.0", "0.9.0");
    writeFileSync(
      path.join(world.primary, ".mcp.json"),
      JSON.stringify({ mcpServers: { other: { command: "x" } } }),
    );
    const r = await install(world, "--toolset", "knowledge", "--offline", "--write");
    expect(r.code).toBe(0);
    expect(r.json.mcp).toMatchObject({
      action: "merge",
      executable: {
        command: "node_modules/.bin/comforge-mcp",
        version: "0.9.0",
        verifiedBy: "installed-version",
      },
    });
    const config = JSON.parse(readFileSync(path.join(world.primary, ".mcp.json"), "utf8"));
    expect(config.mcpServers.other).toEqual({ command: "x" });
    expect(config.mcpServers.comforge.command).toBe("node_modules/.bin/comforge-mcp");
    expect(config.mcpServers.comforge.args).toEqual([
      "--repository",
      ".",
      "--profile",
      "read-only",
      "--compact-discovery",
      "--toolset",
      "knowledge",
      "--offline",
    ]);
    expect(JSON.stringify(config)).not.toContain("npx");
    // Idempotent; a different comforge entry is not replaced without --force.
    expect(
      (await install(world, "--toolset", "knowledge", "--offline", "--write")).json.mcp.action,
    ).toBe("unchanged");
    writeFileSync(
      path.join(world.primary, ".mcp.json"),
      JSON.stringify({ mcpServers: { comforge: { command: "custom" } } }),
    );
    expect(JSON.parse((await install(world, "--write")).err).error).toBe("would-overwrite");
  });

  test("refuses before writing anything when the MCP package is not pinned and installed exactly", async () => {
    const cases: [string | null, string | null, boolean, string][] = [
      [null, null, false, "config-invalid"],
      ["^0.9.0", "0.9.1", true, "policy-denied"],
      ["0.9.0", "0.8.0", true, "policy-denied"],
      ["0.9.0", null, true, "policy-denied"],
      ["0.9.0", "0.9.0", false, "policy-denied"],
    ];
    for (const [pinned, installed, bin, code] of cases) {
      world = createWorld();
      project(world, pinned, installed, bin);
      const r = await install(world, "--write");
      expect(JSON.parse(r.err).error).toBe(code);
      // Nothing at all was written: not the skills, not .mcp.json.
      expect(existsSync(path.join(world.primary, ".claude"))).toBe(false);
      expect(existsSync(path.join(world.primary, ".mcp.json"))).toBe(false);
      world.dispose();
    }
    world = createWorld();
  });

  test("a flag the pinned version does not know is refused before writing", async () => {
    world = createWorld();
    project(world, "0.8.0", "0.8.0");
    const r = await install(world, "--offline", "--write");
    expect(JSON.parse(r.err).error).toBe("policy-denied");
    expect(JSON.parse(r.err).message).toContain("--offline needs @comforge/mcp 0.9.0");
    expect(existsSync(path.join(world.primary, ".mcp.json"))).toBe(false);
    expect((await install(world, "--toolset", "knowledge", "--write")).code).toBe(0);
  });

  test("a project with a consumer record must pass comforge consumer verify first", async () => {
    world = createWorld();
    project(world, "0.9.0", "0.9.0");
    writeFileSync(
      path.join(world.primary, "comforge.consumer.json"),
      JSON.stringify({
        schema: "comforge-consumer/v1",
        packages: { "@comforge/mcp": { direct: true } },
      }),
    );
    const r = await install(world, "--write");
    expect(r.code).not.toBe(0);
    expect(existsSync(path.join(world.primary, ".mcp.json"))).toBe(false);
  });

  test("unknown clients and tool sets are usage errors", async () => {
    world = createWorld();
    expect((await world.cli(["agent", "install", "--client", "vim"], world.primary)).code).toBe(2);
    expect(
      (
        await world.cli(
          ["agent", "install", "--client", "claude-code", "--toolset", "all"],
          world.primary,
        )
      ).code,
    ).toBe(2);
    expect(
      (await world.cli(["agent", "uninstall", "--client", "claude-code"], world.primary)).code,
    ).toBe(2);
  });
});
