/**
 * The homepage's scenes (issue #227, R3): every one resolved from the recorded transcripts, and none
 * that says more than its record. The builder is tested by giving it scenes that lie.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { prepareShader } from "@vgpu/wgsl/prepare";
import { describe, expect, it } from "vitest";
import { framePace } from "../../app/utils/framePace";
import {
  armOf,
  BARRIER,
  BONES,
  DURATION_MS,
  flipped,
  INK,
  INKS,
  MAX_SHAPES,
  packetAt,
  type Shape,
  shapesOf,
  tokenAt,
  WAY,
} from "../../app/utils/handoffMotion";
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
  const mark = (h: Handoff, p: number) =>
    shapesOf(h, p).filter(
      // The boundary of a stop has the ink of a stop too, and is no mark.
      (s) => (s[6] === INK.ok || s[6] === INK.stop) && s[2] > 0 && s[0] !== BARRIER.x,
    );
  it("is one finite movement", () => {
    expect(DURATION_MS).toBeGreaterThanOrEqual(520);
    expect(DURATION_MS).toBeLessThanOrEqual(800);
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
        JSON.stringify(
          shapesOf(h, p).filter(
            (s) =>
              s[0] < 235 === left && ![INK.ok, INK.stop, INK.page, INK.mark].includes(s[6] as 8),
          ),
        );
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
  it("draws finite shapes that the shader has room for, at every detail and moment", () => {
    const shader = readFileSync(path.resolve(__dirname, "../../app/gpu/handoff.wgsl"), "utf8");
    const room = (Number(/params: array<vec4f, (\d+)>/.exec(shader)?.[1]) - 2 - INKS) / 2;
    expect(room).toBe(MAX_SHAPES);
    for (const h of all)
      for (const detail of [0, 1, 2] as const)
        for (let i = 0; i <= 40; i++) {
          const shapes = shapesOf(h, i / 40, detail);
          expect(shapes.length).toBeLessThanOrEqual(MAX_SHAPES);
          const wrong = shapes.filter(
            (s) => !s.every(Number.isFinite) || Math.min(s[2], s[3]) < 0 || s[6] >= INKS,
          );
          expect(wrong).toEqual([]);
        }
  });
  /** What a shape covers, its round corners and its turn taken into account. */
  const extent = ([x, y, w, h, r, turn]: Shape) => {
    const a = (turn * Math.PI) / 180;
    const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
    const k = Math.min(r, w, h);
    const [ex, ey] = [c * (w - k) + s * (h - k) + k, s * (w - k) + c * (h - k) + k];
    return { l: x - ex, r: x + ex, t: y - ey, b: y + ey };
  };
  const BODY = [1, 2, 3, 10, 11, 12];
  it("no part of an agent lies on the token or comes near a boundary, from the first frame to the last", () => {
    for (const h of all)
      for (const detail of [0, 1, 2] as const) {
        let [closest, reach] = [Number.POSITIVE_INFINITY, 0];
        for (let i = 0; i <= 200; i++) {
          const [x] = tokenAt(h, i / 200);
          for (const s of shapesOf(h, i / 200, detail)) {
            if (!BODY.includes(s[6])) continue;
            const e = extent(s);
            reach = Math.max(reach, e.r);
            if (e.b > WAY.y - WAY.token && e.t < WAY.y + WAY.token)
              closest = Math.min(closest, Math.max(x - WAY.token - e.r, e.l - x - WAY.token));
          }
        }
        expect(closest, `${h.stageId}, detail ${detail}`).toBeGreaterThanOrEqual(0);
        if (h.outcome === "blocked") expect(reach, h.stageId).toBeLessThan(BARRIER.x - 100);
      }
  });
  it("a hand meets what it receives, and what was stopped keeps its distance from the boundary", () => {
    for (const id of ["build", "return"]) {
      const h = all.find((x) => x.stageId === id) as Handoff;
      const [x] = tokenAt(h, 1);
      const gaps = shapesOf(h, 1, 1)
        .filter((s) => BODY.includes(s[6]))
        .map(extent)
        .filter((e) => e.b > WAY.y && e.t < WAY.y)
        .map((e) => Math.max(x - WAY.token - e.r, e.l - x - WAY.token));
      expect(Math.min(...gaps), id).toBeLessThan(4);
    }
    for (const h of all.filter((x) => x.outcome === "blocked"))
      for (let i = 0; i <= 100; i++)
        expect(BARRIER.x - (tokenAt(h, i / 100)[0] + WAY.token)).toBeGreaterThanOrEqual(
          BARRIER.gap,
        );
  });
  it("an arm has two bones of constant length, wherever its hand is asked to be", () => {
    for (let x = -60; x <= 60; x += 7)
      for (let y = -90; y <= 0; y += 7) {
        const { elbow, wrist } = armOf([14, -45], [x, y]);
        expect(Math.hypot(elbow[0] - 14, elbow[1] + 45)).toBeCloseTo(BONES.upper, 6);
        const d = Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]);
        expect(d).toBeCloseTo(BONES.fore, 6);
      }
  });
  it("nothing jumps: between neighbouring moments no shape goes further than the movement itself", () => {
    for (const h of all)
      for (const detail of [0, 1, 2] as const) {
        // The furthest of every shape and moment, asserted once: hundreds of thousands are compared.
        let furthest = { by: 0, at: 0 };
        const added: number[] = [];
        let before = shapesOf(h, 0, detail);
        for (let i = 1; i <= 400; i++) {
          const now = shapesOf(h, i / 400, detail);
          if (now.length !== before.length) added.push(now.length - before.length);
          else
            for (let k = 0; k < now.length; k++) {
              const [a, b] = [now[k] as Shape, before[k] as Shape];
              const by = Math.hypot(a[0] - b[0], a[1] - b[1]);
              if (by > furthest.by) furthest = { by, at: i / 400 };
            }
          before = now;
        }
        expect(furthest.by, `${h.stageId}, detail ${detail}, at ${furthest.at}`).toBeLessThan(2.5);
        // The mark of a pass is added when it begins; nothing else comes or goes.
        expect([h.stageId, added]).toEqual([h.stageId, h.stageId === "verify" ? [2] : []]);
      }
  });
  it("a stop narrows the eyes to a line, and holds the hand at the height of the chest", () => {
    const h = all.find((x) => x.stageId === "stop") as Handoff;
    const eyes = shapesOf(h, 1).filter((s) => s[6] === INK.eye);
    expect(eyes).toHaveLength(2);
    for (const e of eyes) expect(e[2]).toBeGreaterThan(2.5 * e[3]);
    const palm = shapesOf(h, 1).filter((s) => s[6] === INK.light && s[0] > 62 + 40);
    for (const s of palm) expect(s[1]).toBeGreaterThan(80);
  });
  it("draws about sixty frames a second of any screen, evenly, and never fewer than fifty", () => {
    for (const hz of [60, 72, 75, 90, 100, 120, 144, 165, 240]) {
      const due = framePace();
      const drawn: number[] = [];
      for (let i = 0; i < 2 * hz; i++) {
        const now = 1_000 + (i * 1_000) / hz;
        if (due(now)) drawn.push(now);
      }
      const gaps = drawn.slice(4).map((t, i) => t - (drawn[i + 3] as number));
      expect([
        hz,
        Math.max(...gaps) <= 20.01,
        Math.max(...gaps) - Math.min(...gaps) < 0.01,
      ]).toEqual([hz, true, true]);
      expect(drawn.length / 2, `${hz} Hz`).toBeLessThanOrEqual(101);
    }
  });
  it("a planning client and a coding agent differ in shape and in colour", () => {
    const inks = (id: string) =>
      new Set(shapesOf(all.find((h) => h.stageId === id) as Handoff, 1).map((s) => s[6]));
    expect(inks("plan").has(INK.clientBody) && !inks("plan").has(INK.body)).toBe(true);
    expect(inks("build").has(INK.body) && !inks("build").has(INK.clientBody)).toBe(true);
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
