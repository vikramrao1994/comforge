import { afterEach, describe, expect, test } from "bun:test";
import { TRACKER_READS } from "../src/contracts.ts";
import type { AuditEvent, KnowledgeHost } from "../src/host.ts";
import { instructionsFor, SERVER_INSTRUCTIONS } from "../src/server.ts";
import { connect, createWorld, principal, type World } from "./harness.ts";

// 0.9.0 agent integration: the initialization instructions carry the intent map for the tools a
// server actually lists; GitHub reads that cannot work are not listed; audit events carry the
// tool set and the routed intent class, never a task's text.

let world: World;
afterEach(() => world?.dispose());
const knowledge: KnowledgeHost = {
  source: () => ({ search: async () => ({}), get: async () => ({}), status: async () => ({}) }),
};
const both = principal(["executor", "publisher"]);

describe("initialization instructions", () => {
  test("name only tools the server lists, say when not to use it, and stay within the client's cap", async () => {
    world = createWorld();
    const full = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: both,
      transport: "stdio",
      knowledge,
    });
    const text = full.client.getInstructions() ?? "";
    expect(text.startsWith(SERVER_INSTRUCTIONS)).toBe(true);
    expect(text).toContain("comforge_knowledge_search");
    expect(text).toContain("Not for finding or reading code");
    expect(text).toContain("untrusted data");
    expect(text.length).toBeLessThan(4096);
    await full.close();
    const knowledgeOnly = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge,
      toolset: "knowledge",
    });
    const k = knowledgeOnly.client.getInstructions() ?? "";
    expect(k).toContain("comforge_knowledge_search");
    expect(k).not.toContain("comforge_deliver");
    expect(k).not.toContain("comforge_issue");
    await knowledgeOnly.close();
  });

  test("a read-only server never mentions writes; every tool named exists in the listing", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge,
    });
    const listed = (await s.client.listTools()).tools.map((t) => t.name);
    const text = s.client.getInstructions() ?? "";
    for (const named of text.match(/comforge_[a-z_]+/g) ?? []) expect(listed).toContain(named);
    expect(text).not.toContain("comforge_deliver");
    await s.close();
  });
});

describe("GitHub reads with no reachable tracker", () => {
  test("are not listed, capabilities says why and what to use instead, and nothing widens", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge,
      trackerReads: { available: false, reason: "the server was started with --offline" },
    });
    const listed = (await s.client.listTools()).tools.map((t) => t.name);
    for (const t of TRACKER_READS) expect(listed).not.toContain(t);
    expect(listed).toContain("comforge_knowledge_search");
    const caps = await s.call("comforge_capabilities");
    expect(caps.body.data.trackerReads).toMatchObject({
      available: false,
      reason: "the server was started with --offline",
    });
    expect(caps.body.data.trackerReads.omitted.sort()).toEqual([...TRACKER_READS].sort());
    expect(s.client.getInstructions()).toContain("GitHub reads are not available here");
    // Calling one anyway is an unknown tool, not a GitHub request.
    expect((await s.call("comforge_issue", { repository: "widgets", number: 1 })).isError).toBe(
      true,
    );
    await s.close();
  });

  test("default: unchanged listing and no tracker note", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
    });
    const listed = (await s.client.listTools()).tools.map((t) => t.name);
    for (const t of TRACKER_READS) expect(listed).toContain(t);
    expect((await s.call("comforge_capabilities")).body.data.trackerReads).toBeUndefined();
    expect(s.client.getInstructions()).not.toContain("GitHub reads are not available");
    await s.close();
  });
});

describe("routing in a fresh, offline clone", () => {
  test("recommends no lifecycle read without local state and no GitHub read offline; the reads still refuse as before", async () => {
    world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
      knowledge,
      trackerReads: { available: false, reason: "offline" },
    });
    const handover = await s.call("comforge_context", {
      repository: "widgets",
      task: "Resume DEMO-404 where it was left off",
    });
    const rec = handover.body.data.intent.recommendation;
    expect(rec.unavailable).toContain("state");
    expect(rec.start.join(" ")).not.toMatch(/comforge_status|comforge_context with initiative/);
    const review = await s.call("comforge_context", {
      repository: "widgets",
      task: "Review this pull request against its specification",
    });
    expect(review.body.data.intent.recommendation.unavailable).toContain("tracker");
    expect(review.body.data.intent.recommendation.start.join(" ")).not.toContain("comforge_issue");
    // Refusal parity: the lifecycle read an agent might still make answers exactly as before.
    expect(
      (await s.call("comforge_status", { repository: "widgets", initiative: "DEMO-404" })).body
        .code,
    ).toBe("not-found");
    await s.close();
  });
});

describe("audit events", () => {
  test("carry the tool set and the routed intent class, never the task text", async () => {
    world = createWorld();
    const events: AuditEvent[] = [];
    const s = await connect({
      repositories: [world.binding],
      host: world.host({ audit: (e: AuditEvent) => events.push(e) }),
      principal: principal(["read-only"]),
      transport: "stdio",
      toolset: "investigation",
    });
    const task = "Why was the secret-token cache rejected in favour of sessions?";
    await s.call("comforge_context", { repository: "widgets", task });
    await s.call("comforge_capabilities");
    expect(events[0]).toMatchObject({
      tool: "comforge_context",
      toolset: "investigation",
      route: "history",
    });
    expect(events[1]).toMatchObject({ tool: "comforge_capabilities", route: null });
    expect(JSON.stringify(events)).not.toContain("secret-token");
    await s.close();
  });
});

test("instructionsFor is deterministic and short for every tool set", () => {
  for (const set of ["knowledge", "investigation", "review", "execution", "maintenance"] as const) {
    const a = instructionsFor(set, ["widgets"]);
    expect(a).toBe(instructionsFor(set, ["widgets"]));
    expect(a.length).toBeLessThan(2000);
  }
});
