import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { classifyIntent, DEFAULT_INTENTS, intentClasses } from "../src/intent.ts";
import { createWorld, type World } from "./harness.ts";

// Intent routing: deterministic, local, a recommendation only. These are the DEVELOPMENT
// fixtures: generic, written for this test, none taken from a benchmark's tasks, and the cues
// were adjusted against them. The held-out set lives in benchmarks/agent-integration and is
// measured, never tuned against.

const CASES: [string, string | null][] = [
  ["Why did the team choose SQLite over Postgres for the session store?", "history"],
  ["What alternatives were rejected when the caching layer was designed?", "history"],
  ["How has the billing retry policy evolved since it was introduced?", "history"],
  ["What did the security audit report say about token storage?", "history"],
  ["Resume ticket PAY-31 where the last session left off", "handover"],
  ["What is pending and what are the blockers for the export initiative?", "handover"],
  ["Review this pull request against its specification and list gaps", "review"],
  ["Does the change meet the acceptance criteria in the spec?", "review"],
  ["Where is the function that normalizes phone numbers defined?", "navigation"],
  ["Which file holds the rate limiter, and what calls it?", "navigation"],
  ["Implement pagination for the invoices endpoint", "implementation"],
  ["Fix the bug where uploads over 10 MB fail", "implementation"],
  ["Deliver the ticket and open the pull request with its completion record", "delivery"],
  ["Clean up after the merged pull request", "delivery"],
  ["Summarize this repository for a newcomer", null],
  ["hello", null],
];

describe("classifyIntent on held-out generic tasks", () => {
  test.each(CASES)("%s -> %s", (task, expected) => {
    const r = classifyIntent(task);
    expect(r.class).toBe(expected);
    if (expected) {
      expect(r.recommendation?.start.length).toBeGreaterThan(0);
      expect(r.recommendation?.notFor.length).toBeGreaterThan(0);
    } else expect(r.recommendation).toBeNull();
    expect(r.fallback).toContain("own search");
  });

  test("a task that mixes two kinds equally is ambiguous and names both, never a guess", () => {
    const r = classifyIntent("Why was the retry policy changed, and where is it defined?");
    expect(r.class).toBeNull();
    expect(r.confidence).toBe("low");
    expect(r.ambiguous.sort()).toEqual(["history", "navigation"]);
  });

  test("navigation recommends the agent's own tools and no Comforge entry point", () => {
    const r = classifyIntent("Where is the parser defined?");
    expect(r.recommendation?.toolset).toBeNull();
    expect(r.recommendation?.start.join(" ")).not.toContain("comforge");
  });

  test("no class recommends a write or skips the dry run", () => {
    for (const c of Object.values(DEFAULT_INTENTS))
      for (const s of c.start)
        if (/deliver|recover|cleanup/.test(s)) expect(s).toMatch(/dry run|execute:false|first/);
    expect(DEFAULT_INTENTS.delivery?.notFor).toContain("not a grant");
  });

  test("a repository adds cues and classes, and a malformed section is refused", () => {
    const classes = intentClasses({
      history: { cues: ["post incident"] },
      oncall: {
        label: "On-call",
        cues: ["pager", "incident response"],
        start: ["runbooks/"],
        toolset: null,
        notFor: "postmortems",
        verify: "the runbook's owner",
      },
    });
    expect(classifyIntent("What did the post incident note conclude?", classes).class).toBe(
      "history",
    );
    expect(
      classifyIntent("Who handles incident response at night when the pager fires?", classes).class,
    ).toBe("oncall");
    expect(() => intentClasses({ bad: { cues: ["x"] } })).toThrow();
  });
});

describe("comforge context --task carries the intent", () => {
  let world: World;
  afterEach(() => world?.dispose());

  test("without a manifest a task still gets its intent; listing without a task still needs one", async () => {
    world = createWorld();
    const r = await world.cli([
      "context",
      "--task",
      "Why was the queue design rejected last year?",
      "--agent",
    ]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({
      manifest: null,
      match: null,
      intent: { class: "history", confidence: "high" },
    });
    expect((await world.cli(["context"])).json.error).toBe("config-invalid");
  });

  test("with a manifest: its own match and the intent, and the manifest can extend intents", async () => {
    world = createWorld();
    const manifest = {
      version: 1,
      categories: { payments: { triggers: ["invoice", "billing"], files: ["README.md"] } },
      intents: { history: { cues: ["ledger note"] } },
    };
    mkdirSync(path.join(world.primary, "context"), { recursive: true });
    writeFileSync(path.join(world.primary, "context", "routing.json"), JSON.stringify(manifest));
    const config = JSON.parse(
      readFileSync(path.join(world.primary, "comforge.config.json"), "utf8"),
    );
    writeFileSync(
      path.join(world.primary, "comforge.config.json"),
      JSON.stringify({ ...config, context: { manifest: "context/routing.json" } }),
    );
    if (!existsSync(path.join(world.primary, "README.md")))
      writeFileSync(path.join(world.primary, "README.md"), "x\n");
    const r = await world.cli(
      ["context", "--task", "what does the ledger note say about billing", "--agent"],
      world.primary,
    );
    expect(r.json.match.id).toBe("payments");
    expect(r.json.intent.class).toBe("history");
    expect((await world.cli(["context", "check", "--agent"], world.primary)).code).toBe(0);
    writeFileSync(
      path.join(world.primary, "context", "routing.json"),
      JSON.stringify({ ...manifest, intents: { bad: { cues: ["x"] } } }),
    );
    const check = await world.cli(["context", "check", "--agent"], world.primary);
    expect(check.code).toBe(1);
    expect(JSON.stringify(check.json.issues)).toContain("intents");
  });
});
