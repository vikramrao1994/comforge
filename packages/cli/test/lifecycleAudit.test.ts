import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { createWorld, type World } from "./harness.ts";

// Issue #175, owner revision 2 (R9): a refused or failed lifecycle action leaves a durable,
// bounded audit record at the shared service boundary (manual CLI and SDK alike), apart from the
// initiative's own record, which a refusal never changes. Real Git fixture, fake GitHub.

let world: World;
afterEach(() => world?.dispose());

describe("lifecycle refusal audit", () => {
  test("a refused action is recorded once per kind, counted, apart from the initiative record", async () => {
    world = createWorld();
    const issue = world.specIssue("DEMO-001");
    expect((await world.cli(["start", "DEMO-001", "--issue", String(issue)])).code).toBe(0);
    const before = await openContext(world.rt()).state.get("DEMO-001");
    // Delivering before any verification is refused.
    const result = path.join(world.root, "result.json");
    writeFileSync(result, JSON.stringify({ outcome: "completed" }));
    const deliver = [
      "deliver",
      "DEMO-001",
      "--title",
      "DEMO-001: x",
      "--result",
      result,
      "--execute",
    ];
    const refused = await world.cli(deliver);
    expect(refused.code).not.toBe(0);
    const code = refused.json?.error ?? JSON.parse(refused.err).error;
    await world.cli(deliver);
    const state = openContext(world.rt()).state;
    const audit = await state.audit("DEMO-001");
    expect(audit).toMatchObject([{ command: "deliver", code, outcome: "refused", count: 2 }]);
    expect(Object.keys(audit[0] ?? {}).sort()).toEqual(
      ["at", "code", "command", "count", "lastAt", "outcome"].sort(),
    );
    // Nothing the caller supplied (the title) is kept, and the initiative record is unchanged.
    expect(JSON.stringify(audit)).not.toContain("DEMO-001: x");
    expect((await state.get("DEMO-001"))?.version).toBe(before?.version);
    // Read as events of their own type, through the dispatcher's configuration.
    const cfg = path.join(world.root, "dispatch.json");
    writeFileSync(
      cfg,
      JSON.stringify({
        schema: "comforge-dispatch-config/v1",
        enabled: true,
        stateDirectory: path.join(world.root, "dispatch-state"),
        repositories: {
          widgets: { repository: "acme/widgets", repositoryId: 4242, checkout: world.primary },
        },
      }),
    );
    chmodSync(cfg, 0o600);
    const events = await world.cli(["dispatch", "events", "--lifecycle-refusals", "--config", cfg]);
    expect(events.code).toBe(0);
    expect(events.json.events).toMatchObject([
      {
        type: "io.comforge.lifecycle.refused.v1",
        data: { initiative: "DEMO-001", command: "deliver", code, outcome: "refused", count: 2 },
      },
    ]);
    expect(JSON.stringify(events.json)).not.toContain("DEMO-001: x");
    expect(
      (
        await world.cli([
          "dispatch",
          "events",
          "--lifecycle-refusals",
          "--deliver",
          "--config",
          cfg,
        ])
      ).json.error,
    ).toBe("usage");
  }, 60_000);

  test("review: a refusal of a command that names its target another way is audited under the initiative it resolved", async () => {
    world = createWorld();
    const issue = world.specIssue("DEMO-001");
    await world.cli(["start", "DEMO-001", "--issue", String(issue)]);
    // cleanup takes a target, not an id: refused before anything was published.
    const r = await world.cli(["cleanup", "DEMO-001", "--execute"]);
    expect(r.code).not.toBe(0);
    const audit = await openContext(world.rt()).state.audit("DEMO-001");
    expect(audit.map((e) => e.command)).toEqual(["cleanup"]);
  }, 60_000);

  test("the audit store records nothing for an initiative it does not hold", async () => {
    world = createWorld();
    const state = openContext(world.rt()).state;
    await state.recordAudit("NOPE-1", {
      command: "deliver",
      code: "stale",
      outcome: "refused",
      at: new Date(0).toISOString(),
    });
    expect(await state.audit("NOPE-1")).toEqual([]);
  });

  test("an unknown initiative and a usage error leave nothing", async () => {
    world = createWorld();
    await world.cli(["verify", "NOPE-9"]);
    const state = openContext(world.rt()).state;
    expect(await state.audit("NOPE-9")).toEqual([]);
    const issue = world.specIssue("DEMO-001");
    await world.cli(["start", "DEMO-001", "--issue", String(issue)]);
    await world.cli(["deliver", "DEMO-001"]);
    expect(await state.audit("DEMO-001")).toEqual([]);
  }, 60_000);
});
