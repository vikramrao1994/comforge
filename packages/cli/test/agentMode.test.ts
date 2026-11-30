import { afterEach, describe, expect, test } from "bun:test";
import { createWorld, type World } from "./harness.ts";

// --agent selects a representation: the default JSON's content on one line, on stdout and on
// stderr. Exit statuses, error codes and every field are the default's.

let world: World;
afterEach(() => world?.dispose());

describe("--agent", () => {
  test("is exactly --json --compact for a result", async () => {
    world = createWorld();
    const full = await world.cli(["capabilities"]);
    const agent = await world.cli(["capabilities", "--agent"]);
    const compact = await world.cli(["capabilities", "--compact"]);
    expect(agent.out).toBe(compact.out);
    expect(agent.out.trim().split("\n")).toHaveLength(1);
    expect(agent.json).toEqual(full.json);
    expect(agent.code).toBe(full.code);
    expect(agent.err).toBe("");
  });

  test("puts the same error on one line of stderr, with the same exit status", async () => {
    world = createWorld();
    const full = await world.cli(["status", "NOPE-1"]);
    const agent = await world.cli(["status", "NOPE-1", "--agent"]);
    expect(agent.code).toBe(full.code);
    expect(agent.out).toBe("");
    expect(agent.err.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(agent.err)).toEqual(JSON.parse(full.err));
    expect(agent.err.length).toBeLessThan(full.err.length);
    // Without the flag the error keeps its indented form: existing consumers see no change.
    expect(full.err.trim().split("\n").length).toBeGreaterThan(1);
  });

  test("works with the resume brief and --known, and is refused nowhere", async () => {
    world = createWorld();
    const issue = world.specIssue("DEMO-001");
    expect((await world.cli(["start", "DEMO-001", "--issue", String(issue), "--agent"])).code).toBe(
      0,
    );
    const brief = await world.cli(["context", "--initiative", "DEMO-001", "--agent"]);
    expect(brief.out.trim().split("\n")).toHaveLength(1);
    const again = await world.cli([
      "context",
      "--initiative",
      "DEMO-001",
      "--known",
      brief.json.digest,
      "--agent",
    ]);
    expect(again.json).toEqual({
      schema: "comforge-brief/v1",
      initiative: "DEMO-001",
      unchanged: true,
      digest: brief.json.digest,
    });
    expect(again.out.length).toBeLessThan(brief.out.length / 4);
  });
});

describe("knowledge get --known", () => {
  const DOC =
    "# DEMO-7: a decision\n\nVerdict: A.\n\n## Context\n\nalpha beta.\n\n## Decision\n\ngamma.\n";
  const get = (w: World, ...extra: string[]) =>
    w.cli(["knowledge", "get", "--path", "docs/DEMO-7-report.md", ...extra, "--agent"], w.primary);

  test("an identical answer returns a marker with the current freshness; an edit returns the document", async () => {
    world = createWorld();
    world.commitFile(world.primary, "docs/DEMO-7-report.md", DOC, "docs: decision");
    const first = await get(world);
    expect(first.code).toBe(0);
    expect(first.json.digest).toMatch(/^[0-9a-f]{64}$/);
    const same = await get(world, "--known", first.json.digest);
    expect(same.json).toMatchObject({
      kind: "get",
      status: "ok",
      unchanged: true,
      digest: first.json.digest,
    });
    expect(same.json.freshness.status).toBeDefined();
    expect(same.json.outline).toBeUndefined();

    // Another commit that does not touch the document: still unchanged, at the new head.
    const head = world.commitFile(world.primary, "docs/other.md", "# other\n", "docs: other");
    const moved = await get(world, "--known", first.json.digest);
    expect(moved.json.unchanged).toBe(true);
    expect(moved.json.freshness.indexedHead).toBe(head);

    world.commitFile(
      world.primary,
      "docs/DEMO-7-report.md",
      `${DOC}\n## Addendum\n\ndelta.\n`,
      "docs: edit",
    );
    const edited = await get(world, "--known", first.json.digest);
    expect(edited.json.unchanged).toBeUndefined();
    expect(edited.json.outline.length).toBeGreaterThan(first.json.outline.length);
    expect(edited.json.digest).not.toBe(first.json.digest);
  });

  test("other options, a wrong or malformed digest and a missing document never return a marker", async () => {
    world = createWorld();
    world.commitFile(world.primary, "docs/DEMO-7-report.md", DOC, "docs: decision");
    const outline = await get(world);
    const full = await get(world, "--full", "--known", outline.json.digest);
    expect(full.json.unchanged).toBeUndefined();
    expect((await get(world, "--known", "0".repeat(64))).json.unchanged).toBeUndefined();
    const bad = await get(world, "--known", "abc");
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.err).error).toBe("usage");
    const none = await world.cli(
      ["knowledge", "get", "--path", "docs/none.md", "--known", outline.json.digest, "--agent"],
      world.primary,
    );
    expect(none.code).toBe(1);
    expect(none.json.status).toBe("not_found");
    expect(none.json.unchanged).toBeUndefined();
  });
});
