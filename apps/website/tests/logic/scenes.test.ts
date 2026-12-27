/**
 * The homepage's scenes (issue #227, R3): every one resolved from the recorded transcripts, and none
 * that says more than its record. The builder is tested by giving it scenes that lie.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { prepareShader } from "@vgpu/wgsl/prepare";
import { describe, expect, it } from "vitest";
import { DURATION_MS, flipped, packetAt, shapesOf } from "../../app/utils/handoffMotion";
import { type Handoff, handoffOf, OUTCOMES, saidOf } from "../../app/utils/handoffProjection";
import { CAPABILITIES, CONTEXT } from "../../app/utils/homepage";
import { buildScenarios } from "../../lib/scenarios";
import {
  buildScenes,
  CAPABILITY_SCENES,
  HERO_SCENES,
  ORIGINS,
  type SceneDef,
  UNKNOWN_SCENE,
} from "../../lib/scenes";

const ROOT = path.resolve(__dirname, "../../../..");
const scenarios = buildScenarios((rel) => readFileSync(path.join(ROOT, rel), "utf8"));
const hero = buildScenes(HERO_SCENES, scenarios);
const blocks = buildScenes(CAPABILITY_SCENES, scenarios);
const of = (id: string) => HERO_SCENES.find((s) => s.id === id) as SceneDef;
const refused = (d: SceneDef) => () => buildScenes([d], scenarios);

describe("the scenes and their records", () => {
  it("tells one piece of work in six steps, with a stop and a way back before the pull request", () => {
    expect(hero.map((s) => s.stage)).toEqual([
      "Plan",
      "Build",
      "Blocked",
      "Revise",
      "Verify",
      "Deliver",
    ]);
    expect(blocks.map((s) => s.id)).toEqual(CAPABILITIES.map((c) => c.id));
  });
  it("carries the recorded line, the exit code and the transcript of every step that was recorded", () => {
    for (const s of [...hero, ...blocks].filter((x) => x.origin !== "schematic")) {
      expect(s.evidence?.source, s.id).toMatch(/^\/docs\/demos\//);
      expect(s.evidence?.line.length, s.id).toBeGreaterThan(3);
      expect(typeof s.evidence?.exit, s.id).toBe("number");
    }
    const stop = hero.find((s) => s.id === "stop");
    expect([stop?.evidence?.exit, stop?.evidence?.line]).toEqual([
      1,
      expect.stringContaining("is not PASS"),
    ]);
    expect(blocks.find((s) => s.id === "recovery")?.evidence).toMatchObject({
      exit: 4,
      line: "delivery: incomplete",
    });
  });
  it("builds from the same digest that was planned", () => {
    // Quoted from the record, not the raw line of data: and a quote that is not in it is refused.
    expect(hero.find((s) => s.id === "build")?.evidence?.line).toMatch(
      /^the digest that was published: [0-9a-f]{12}…$/,
    );
    expect(refused({ ...of("build"), quote: { pattern: "nope(.)", as: "$1" } })).toThrow(
      /quote that is not in its record/,
    );
  });
  it("says which runs the six steps are of, and which were commands and which calls over MCP", () => {
    expect(hero.map((s) => [s.id, s.origin, s.evidence?.run])).toEqual([
      ["plan", "recorded-sdk", "connected-agents"],
      ["build", "recorded-cli", "connected-agents"],
      ["stop", "recorded-cli", "security-blocked-regression"],
      ["return", "recorded-cli", "security-blocked-regression"],
      ["verify", "recorded-cli", "first-workflow"],
      ["deliver", "recorded-cli", "first-workflow"],
    ]);
  });
  it("one schematic, labelled, with no runner and no outcome", () => {
    const drawn = blocks.filter((s) => s.origin === "schematic");
    expect(drawn.map((s) => [s.id, s.outcome, s.evidence])).toEqual([
      ["intelligence", "planned", null],
    ]);
    expect(ORIGINS.schematic).toMatch(/not a run/);
  });
});

describe("a scene that says more than its record is not built", () => {
  const at = (scenario: string, id: string) => ({ scenario, id });
  const plain = { who: "Repository checks", kind: "checks" as const };
  const cases: [string, SceneDef, RegExp][] = [
    [
      "a stop whose command succeeded",
      { ...of("stop"), step: at("blocked", "pass") },
      /does not call a refusal/,
    ],
    [
      "a lost answer called a stop",
      {
        ...of("stop"),
        step: at("recovery", "drop"),
        also: [],
        from: plain,
        boundary: { label: "Policy" },
      },
      /does not call a refusal/,
    ],
    [
      "something passed on by a command that failed",
      { ...of("deliver"), step: at("recovery", "drop") },
      /failed or said nothing/,
    ],
    [
      "a tick for a step that printed no pass",
      { ...of("verify"), step: at("delivery", "start") },
      /does not call a pass/,
    ],
    ["a stop with no boundary", { ...of("stop"), boundary: undefined }, /no boundary/],
    ["a tick without a result", { ...of("deliver"), verb: "result" }, /tick without a result/],
    [
      "an unknown outcome of a step that ended well",
      { ...of("deliver"), outcome: "unknown", verb: "hold" },
      /does not leave open/,
    ],
    [
      "a number that no step printed",
      { ...of("deliver"), object: { label: "Pull request #999", icon: "x" } },
      /number 999 is not/,
    ],
    [
      "a command called a run over MCP",
      { ...of("deliver"), origin: "recorded-sdk" },
      /its step was a command/,
    ],
    [
      "a call over MCP called a command",
      { ...of("plan"), origin: "recorded-cli" },
      /its step was a call over MCP/,
    ],
    [
      "a product's name on a test client",
      { ...of("plan"), from: { who: "ChatGPT", kind: "agent", runner: "planner" } },
      /"ChatGPT" is not a name/,
    ],
    [
      "a runner the record does not name",
      { ...of("build"), to: { who: "Agent B", kind: "agent", runner: "agent-b" } },
      /"agent-b" is not the step's/,
    ],
    [
      "a return with no failed step before it",
      { ...of("return"), also: undefined },
      /no failed step/,
    ],
    [
      "a step of another run",
      { ...of("return"), also: ["refused"] },
      /not earlier in the same run/,
    ],
    [
      "a later step of the same run",
      { ...of("return"), also: ["check", "pass"] },
      /not earlier in the same run/,
    ],
    [
      "a step that is not in the scenarios",
      { ...of("plan"), step: at("handoff", "nope") },
      /not in the scenarios/,
    ],
    [
      "a documented step",
      { ...of("stop"), step: at("follow-up", "failing"), also: [], from: plain },
      /documented, not recorded/,
    ],
    [
      "a schematic with an outcome",
      { ...of("deliver"), origin: "schematic", step: undefined },
      /shows no outcome/,
    ],
    [
      "a schematic with a tick",
      { ...of("verify"), origin: "schematic", step: undefined, outcome: "planned" },
      /nothing that happened/,
    ],
  ];
  it.each(cases)("%s", (_name, def, why) => {
    expect(refused(def)).toThrow(why);
  });
});

describe("what may be drawn of a scene (utils/handoffProjection.ts)", () => {
  const all = [...hero, ...blocks];
  const id = (s: string) => handoffOf(all.find((x) => x.id === s) as (typeof all)[number]);
  it("names the run, both ends, the thing, the outcome and the record", () => {
    expect(id("verify")).toEqual({
      runId: "first-workflow",
      stageId: "verify",
      srcRole: "coder",
      dstRole: "checks",
      artifactKind: "One commit",
      outcome: "complete",
      evidenceRef: "/docs/demos/first-workflow",
      isKnown: true,
    });
    // Six steps of three runs: never one run.
    expect(new Set(hero.map((s) => handoffOf(s).runId)).size).toBe(3);
  });
  it("only an agent that the record names is a robot; checks, a repository, Comforge and a person are not", () => {
    for (const s of all)
      for (const [party, role] of [
        [s.from, handoffOf(s).srcRole],
        [s.to, handoffOf(s).dstRole],
      ] as const)
        expect([s.id, role === "client" || role === "coder"]).toEqual([
          s.id,
          party.kind === "agent" && !!party.runner,
        ]);
    expect([id("deliver").srcRole, id("deliver").dstRole]).toEqual(["comforge", "person"]);
    expect([id("stop").dstRole, id("governed").dstRole]).toEqual(["request", "repository"]);
  });
  it("says in words who, to whom, what, and where it is now", () => {
    expect(hero.map(saidOf)).toEqual([
      "Planning client to Your repository: Specification. Handed over.",
      "Your repository to Coding agent: Specification. Handed over.",
      "Coding agent to Pull request: Weakened guard. Stopped at 3 blocking, not reached.",
      "Repository checks to Coding agent: 3 findings. Sent back.",
      "Coding agent to Repository checks: One commit. Passed.",
      "Comforge to You: Pull request #101. Waits for you.",
    ]);
    expect(saidOf(blocks.find((s) => s.id === "recovery") as (typeof blocks)[number])).toBe(
      "Agent A to The record on GitHub: Completion record. Incomplete.",
    );
  });
  it("what is sent back shows the check that failed, not the pass after it", () => {
    expect(hero.find((s) => s.id === "return")?.evidence).toMatchObject({
      step: "check",
      exit: 1,
      line: expect.stringContaining("fail — 3 blocking"),
    });
    expect(refused({ ...of("return"), shown: "widen" })).toThrow("does not rest on");
  });
  it("an id the page does not know, a schematic and an open outcome are not known", () => {
    const known = [...all, UNKNOWN_SCENE].map((s) => handoffOf(s)).filter((h) => !h.isKnown);
    expect(known.map((h) => h.stageId)).toEqual(["intelligence", "recovery", "unknown"]);
  });
  it("every step uses something the repository keeps, and every outcome has a word", () => {
    for (const s of hero) expect(CONTEXT.uses[s.id]?.length, s.id).toBeGreaterThan(0);
    for (const s of all) expect(OUTCOMES[s.outcome]).toBeTruthy();
  });
});

describe("how it moves (utils/handoffMotion.ts)", () => {
  const all = [...hero, ...blocks].map(handoffOf);
  const at = (h: Handoff, p: number) => JSON.stringify(shapesOf(h, p));
  const mark = (h: Handoff, p: number) => shapesOf(h, p).filter((s) => s[6] >= 8 && s[2] > 0);
  it("is one finite movement", () => {
    expect(DURATION_MS).toBeGreaterThanOrEqual(520);
    expect(DURATION_MS).toBeLessThanOrEqual(650);
  });
  it("goes from its source to the end of its way, and never back", () => {
    for (const h of all.filter((x) => x.isKnown)) {
      const way = Array.from({ length: 101 }, (_, i) => packetAt(h, i / 100));
      expect([h.stageId, way[0], way[100]]).toEqual([h.stageId, 0, 1]);
      expect([...way].sort((a, b) => a - b)).toEqual(way);
    }
  });
  it("what is not known does not move, act or arrive", () => {
    for (const h of all.filter((x) => !x.isKnown))
      for (const p of [0, 0.3, 0.7, 1]) expect([packetAt(h, p), at(h, p)]).toEqual([0, at(h, 0)]);
  });
  it("only what was sent back comes from the right", () => {
    expect(all.filter(flipped).map((h) => h.stageId)).toEqual(["return"]);
  });
  it("a mark is the record's: a pass once it arrived, the failure that was sent back, and no other", () => {
    expect(all.filter((h) => mark(h, 1).length).map((h) => h.stageId)).toEqual([
      "return",
      "verify",
    ]);
    const of = (id: string) => all.find((h) => h.stageId === id) as Handoff;
    expect(mark(of("verify"), 0.7)).toEqual([]);
    expect(mark(of("verify"), 1).every((s) => s[6] === 8)).toBe(true);
    expect(mark(of("return"), 0).every((s) => s[6] === 9)).toBe(true);
  });
  it("only a robot moves: what else stands there changes by its mark alone", () => {
    const robot = (r: string) => r === "client" || r === "coder";
    for (const h of all.filter((x) => x.isKnown)) {
      // The left half and the right half of the box are the two ends.
      const half = (p: number, left: boolean) =>
        JSON.stringify(shapesOf(h, p).filter((s) => s[0] < 235 === left && s[6] < 8));
      for (const [role, left] of [
        [h.srcRole, !flipped(h)],
        [h.dstRole, flipped(h)],
      ] as const)
        expect([h.stageId, role, half(0.5, left) !== half(1, left)]).toEqual([
          h.stageId,
          role,
          robot(role),
        ]);
    }
  });
  it("draws whole numbers of finite shapes that the shader has room for", () => {
    const shader = readFileSync(path.resolve(__dirname, "../../app/gpu/handoff.wgsl"), "utf8");
    const room = (Number(/params: array<vec4f, (\d+)>/.exec(shader)?.[1]) - 12) / 2;
    for (const h of all)
      for (let i = 0; i <= 20; i++) {
        const shapes = shapesOf(h, i / 20);
        expect(shapes.length).toBeLessThanOrEqual(room);
        for (const s of shapes) {
          expect(s.every(Number.isFinite)).toBe(true);
          expect(Math.min(s[2], s[3])).toBeGreaterThanOrEqual(0);
          expect(s[6]).toBeLessThan(10);
        }
      }
  });
  it("the shader is one that vgpu can prepare, with one binding", () => {
    const shader = readFileSync(path.resolve(__dirname, "../../app/gpu/handoff.wgsl"), "utf8");
    expect(prepareShader(shader).reflection.bindings.map((b) => b.name)).toEqual(["params"]);
  });
});

describe("what a scene says", () => {
  it("says what is left to the person: a pull request is not a merge", () => {
    const deliver = hero.at(-1);
    expect(deliver?.next).toBe("You review and merge. Comforge never merges.");
    // Nor what the documents deny: no exactly-once, no merge, no approval, no claim for every client.
    for (const s of [...hero, ...blocks])
      expect(`${s.text} ${s.next ?? ""}`).not.toMatch(
        /accepted|guarantee|always|automatic|twice|exactly once|whichever|any client/i,
      );
  });
});
