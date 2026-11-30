import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

  test("--mcp merges a comforge server into .mcp.json and leaves other servers alone", async () => {
    world = createWorld();
    writeFileSync(
      path.join(world.primary, ".mcp.json"),
      JSON.stringify({ mcpServers: { other: { command: "x" } } }),
    );
    const r = await world.cli(
      [
        "agent",
        "install",
        "--client",
        "claude-code",
        "--mcp",
        "--toolset",
        "knowledge",
        "--offline",
        "--write",
        "--agent",
      ],
      world.primary,
    );
    expect(r.json.mcp.action).toBe("merge");
    const config = JSON.parse(readFileSync(path.join(world.primary, ".mcp.json"), "utf8"));
    expect(config.mcpServers.other).toEqual({ command: "x" });
    expect(config.mcpServers.comforge.args).toEqual([
      "comforge-mcp",
      "--repository",
      ".",
      "--profile",
      "read-only",
      "--compact-discovery",
      "--toolset",
      "knowledge",
      "--offline",
    ]);
    // The installer never widens the profile and refuses to replace a different entry.
    writeFileSync(
      path.join(world.primary, ".mcp.json"),
      JSON.stringify({ mcpServers: { comforge: { command: "custom" } } }),
    );
    const refused = await world.cli(
      ["agent", "install", "--client", "claude-code", "--mcp", "--write", "--agent"],
      world.primary,
    );
    expect(JSON.parse(refused.err).error).toBe("would-overwrite");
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
