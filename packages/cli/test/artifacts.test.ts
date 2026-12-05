import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

let world: World;
afterEach(() => world?.dispose());

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const withCaps = (capabilities: string[]) =>
  baseConfig({
    security: {
      credentials: { source: "env", variable: "ACME_TOKEN" },
      authorization: { mode: "operator" },
      capabilities,
    },
  });

describe("comforge artifacts", () => {
  test("value flags never swallow a file name, and files stay positional", () => {
    const p = parseArgs([
      "artifacts",
      "attach",
      "--issue",
      "3",
      "a.png",
      "--purpose",
      "input",
      "--note",
      "n",
      "--expires",
      "2030-01-01T00:00:00Z",
      "--supersedes",
      "art_0123456789abcdef01234567",
      "--output",
      "o",
      "b.pdf",
    ]);
    expect(p.positional).toEqual(["attach", "a.png", "b.pdf"]);
    expect(p.flags.get("--purpose")).toBe("input");
    expect(p.flags.get("--supersedes")).toBe("art_0123456789abcdef01234567");
  });

  test("inspect classifies a local file without a repository or credential", async () => {
    world = createWorld();
    writeFileSync(path.join(world.primary, "shot.png"), png);
    const r = await world.cli(["artifacts", "inspect", "shot.png"]);
    expect(r.code).toBe(0);
    expect(r.json.classification).toMatchObject({ mime: "image/png", cls: "image" });
    expect(r.json.archive).toBeNull();
  });

  test("attach plans native-first storage as a dry run, writing nothing", async () => {
    world = createWorld({ config: withCaps(["issues:comment", "artifacts:write"]) });
    for (const [f, b] of [
      ["mockup.png", png],
      ["plan.md", Buffer.from("# Plan\n")],
      ["spec.pdf", Buffer.from("%PDF-1.4\n")],
    ] as const)
      writeFileSync(path.join(world.primary, f), b);
    const r = await world.cli([
      "artifacts",
      "attach",
      "--issue",
      "7",
      "mockup.png",
      "plan.md",
      "spec.pdf",
      "--purpose",
      "input",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.action).toBe("plan");
    expect(r.json.executed).toBe(false);
    expect(
      r.json.files.map((f: { filename: string; provider: string }) => [f.filename, f.provider]),
    ).toEqual([
      ["mockup.png", "github-attachment"],
      ["plan.md", "github-issue-artifact"],
      ["spec.pdf", "github-release-asset"],
    ]);
  });

  test("an executed write without artifacts:write is refused before anything is stored", async () => {
    world = createWorld({ config: withCaps(["issues:comment"]) });
    writeFileSync(path.join(world.primary, "r.json"), "{}");
    const r = await world.cli(["artifacts", "attach", "--issue", "7", "r.json", "--execute"]);
    expect(r.code).toBe(1);
    expect(r.json.error).toBe("policy-denied");
    expect(r.json.message).toContain("artifacts:write");
  });

  test("pull takes artifact ids, and names --dir when given a path instead", async () => {
    world = createWorld({ config: withCaps([]) });
    const r = await world.cli(["artifacts", "pull", "--issue", "1", "./mockups"]);
    expect(r.code).toBe(2);
    expect(r.json.error).toBe("usage");
    expect(r.json.message).toContain("--dir DIR");
    expect(r.json.detail).toMatchObject({ reason: "not-artifact-id", arguments: ["./mockups"] });
  });

  test("pull creates a --dir that does not exist yet", async () => {
    world = createWorld({ config: withCaps([]) });
    const issue = world.gh.seedIssue({ title: "No artifacts yet", body: "" }).number;
    const r = await world.cli([
      "artifacts",
      "pull",
      "--issue",
      String(issue),
      "--dir",
      "pulled/nested",
    ]);
    expect(r.code).toBe(0);
    expect(r.json.pulled).toEqual([]);
    expect(r.json.withheld).toEqual([]);
    expect(existsSync(path.join(world.primary, "pulled", "nested"))).toBe(true);
  });

  test("exactly one target, and a known purpose", async () => {
    world = createWorld({ config: withCaps(["artifacts:write"]) });
    writeFileSync(path.join(world.primary, "r.json"), "{}");
    expect((await world.cli(["artifacts", "list"])).json.error).toBe("usage");
    expect((await world.cli(["artifacts", "list", "--issue", "1", "--pr", "2"])).json.error).toBe(
      "usage",
    );
    expect(
      (await world.cli(["artifacts", "attach", "--issue", "1", "r.json", "--purpose", "approval"]))
        .json.error,
    ).toBe("usage");
  });
});
