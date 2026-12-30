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
  durationOf,
  flipped,
  INK,
  INKS,
  MAX_SHAPES,
  MEET,
  packetAt,
  type Shape,
  shapesOf,
  springEnvelope,
  tokenAt,
  WAY,
} from "../../app/utils/handoffMotion";
import { type Handoff, handoffOf, OUTCOMES, saidOf } from "../../app/utils/handoffProjection";
import { CONTEXT, LAYERS } from "../../app/utils/homepage";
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
/** A record that leaves its outcome open: the page shows none now, and the rules for it stay. */
const RECOVERY: SceneDef = {
  id: "recovery",
  origin: "recorded-cli",
  step: { scenario: "recovery", id: "drop" },
  from: { who: "Agent A", kind: "agent", runner: "agent-a" },
  to: { who: "The record on GitHub", kind: "repository" },
  object: { label: "Completion record", icon: "i-lucide-file-text" },
  outcome: "unknown",
  verb: "hold",
  boundary: { label: "Incomplete", unknown: true },
  text: "The connection drops mid-write. Comforge does not resend on its own: you reconcile the record, or give it up.",
};
const blocks = buildScenes([...CAPABILITY_SCENES, RECOVERY], scenarios);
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
    // A picture for every layer but the one that has its model instead.
    expect([...CAPABILITY_SCENES.map((s) => s.id), "behavior"].sort()).toEqual(
      LAYERS.map((l) => l.id as string).sort(),
    );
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
      expect.stringContaining("fail, 3 blocking"),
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
  it("is six steps of one run, and says which were commands and which a call over MCP", () => {
    expect(hero.map((s) => [s.id, s.origin, s.evidence?.run])).toEqual([
      ["plan", "recorded-sdk", "assurance-loop"],
      ["build", "recorded-cli", "assurance-loop"],
      ["stop", "recorded-cli", "assurance-loop"],
      ["return", "recorded-cli", "assurance-loop"],
      ["verify", "recorded-cli", "assurance-loop"],
      ["deliver", "recorded-cli", "assurance-loop"],
    ]);
  });
  it("one schematic, labelled, with no runner and no outcome", () => {
    const drawn = blocks.filter((s) => s.origin === "schematic");
    expect(drawn.map((s) => [s.id, s.outcome, s.evidence])).toEqual([
      ["architecture", "planned", null],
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
      runId: "assurance-loop",
      stageId: "verify",
      srcRole: "coder",
      dstRole: "checks",
      artifactKind: "New commit",
      outcome: "complete",
      evidenceRef: "/docs/demos/assurance-loop",
      isKnown: true,
    });
    // The commit that failed and the one that passed are of the same run, and are not the same commit.
    expect(new Set(hero.map((s) => handoffOf(s).runId)).size).toBe(1);
    expect(id("stop").artifactKind).toBe("One commit");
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
    expect([id("stop").dstRole, id("security").dstRole]).toEqual(["checks", "repository"]);
  });
  it("says in words who, to whom, what, and where it is now", () => {
    expect(hero.map(saidOf)).toEqual([
      "Planning client to Your repository: Specification. Handed over.",
      "Your repository to Coding agent: Specification. Handed over.",
      "Coding agent to Repository checks: One commit. Stopped there: 3 blocking.",
      "Repository checks to Coding agent: 3 findings. Sent back.",
      "Coding agent to Repository checks: New commit. Passed.",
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
      line: expect.stringContaining("fail, 3 blocking"),
    });
    expect(refused({ ...of("return"), shown: "commit" })).toThrow("does not rest on");
  });
  it("an id the page does not know, a schematic and an open outcome are not known", () => {
    const known = [...all, UNKNOWN_SCENE].map((s) => handoffOf(s)).filter((h) => !h.isKnown);
    expect(known.map((h) => h.stageId)).toEqual(["architecture", "recovery", "unknown"]);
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
  it("is one finite movement, of a second to 1.4 seconds", () => {
    for (const h of all) {
      expect(durationOf(h), h.stageId).toBeGreaterThanOrEqual(1000);
      expect(durationOf(h), h.stageId).toBeLessThanOrEqual(1400);
    }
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
  /** Without the trail behind the token, which is drawn first and grows with its way. */
  const figures = (h: Handoff, p: number, detail: 0 | 1 | 2 = 1) => {
    const s = shapesOf(h, p, detail);
    return s.slice(s.findIndex((x) => x[6] !== INK.panel));
  };
  it("only a robot moves: what else stands there changes by its mark alone", () => {
    const robot = (r: string) => r === "client" || r === "coder";
    for (const h of all.filter((x) => x.isKnown)) {
      // The left half and the right half of the box are the two ends.
      const half = (p: number, left: boolean) =>
        JSON.stringify(
          figures(h, p).filter(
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
    // Two numbers of the picture, the inks, two for each shape and one for every eight.
    const room = Number(/params: array<vec4f, (\d+)>/.exec(shader)?.[1]);
    expect(room).toBe(2 + INKS + 2 * MAX_SHAPES + MAX_SHAPES / 8);
    expect(shader).toContain(`params[${2 + INKS + 2 * MAX_SHAPES}u + i / 8u]`);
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
        let before = figures(h, 0, detail);
        for (let i = 1; i <= 400; i++) {
          const now = figures(h, i / 400, detail);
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
  it("a blow starts and ends at rest, and swings back once or twice, less each time", () => {
    for (const cycles of [1.2, 1.4])
      for (const decay of [2.8, 3.2, 4]) {
        const at = (p: number) => springEnvelope(p, 0.55, 1, cycles, decay);
        for (const p of [0, 0.55, 1]) {
          expect(at(p)).toBe(0);
          // The slope too: neither the blow nor its end is a jerk.
          expect(Math.abs(at(p + 1e-4) - at(p - 1e-4)) / 2e-4).toBeLessThan(0.05);
        }
        const values = Array.from({ length: 901 }, (_, i) => at(0.55 + (0.45 * i) / 900));
        const turns = values.filter(
          (v, i) =>
            i > 0 &&
            i < 900 &&
            (v - (values[i - 1] as number)) * ((values[i + 1] as number) - v) < 0,
        );
        expect(turns[0]).toBeGreaterThan(0.9);
        expect(turns[0]).toBeLessThanOrEqual(1.05);
        expect(turns.length).toBeLessThanOrEqual(3);
        for (let i = 1; i < turns.length; i++)
          expect(Math.abs(turns[i] as number)).toBeLessThan(0.6 * Math.abs(turns[i - 1] as number));
      }
  });
  it("an agent swings on feet that stay, inside its picture, and only its body is pressed", () => {
    const feet = (h: Handoff, p: number) => {
      const agents = [h.srcRole, h.dstRole].some((r) => r === "client" || r === "coder");
      return agents
        ? shapesOf(h, p, 2).filter((s) => s[1] === 139 && s[2] === 8 && s[3] === 5)
        : [];
    };
    /** Half the height of the largest part of the body, which a press makes less. */
    const chest = (h: Handoff, p: number) =>
      Math.max(
        ...shapesOf(h, p, 2)
          .filter((s) => [1, 10].includes(s[6]) && s[2] < 26)
          .map((s) => s[3]),
      );
    for (const h of all.filter((x) => x.isKnown)) {
      const still = JSON.stringify(feet(h, 1));
      const presses: number[] = [];
      for (let i = 0; i <= 200; i++) {
        const p = i / 200;
        expect(JSON.stringify(feet(h, p))).toBe(still);
        for (const s of shapesOf(h, p, 2).filter((x) => x[6] !== INK.shadow)) {
          const e = extent(s);
          if (e.l < 0 || e.r > 470 || e.t < 12 || e.b > 150)
            throw new Error(`${h.stageId} at ${p}`);
        }
        if (feet(h, 1).length) presses.push(1 - chest(h, p) / 22);
      }
      if (!presses.length) continue;
      expect(presses.at(-1)).toBeCloseTo(0, 9);
      expect(Math.max(...presses), h.stageId).toBeGreaterThan(0.05);
      expect(Math.max(...presses), h.stageId).toBeLessThanOrEqual(0.14);
    }
    const of = (id: string) => all.find((h) => h.stageId === id) as Handoff;
    // The catch is the largest blow, it comes after the contact, and it springs up again past its rest.
    const after = Array.from(
      { length: 91 },
      (_, i) => 1 - chest(of("build"), MEET + (i * 0.45) / 90) / 22,
    );
    expect(Math.max(...after)).toBeGreaterThan(0.12);
    expect(Math.min(...after)).toBeLessThan(-0.02);
  });
  it("a hand keeps the token's edge while its agent springs back", () => {
    for (const [id, detail] of [
      ["build", 1],
      ["build", 2],
      ["return", 1],
      ["return", 2],
    ] as const) {
      const h = all.find((x) => x.stageId === id) as Handoff;
      for (let p = MEET; p <= 1; p += 0.01) {
        const [x] = tokenAt(h, p);
        const gaps = shapesOf(h, p, detail)
          .filter((s) => BODY.includes(s[6]))
          .map(extent)
          .filter((e) => e.b > WAY.y - WAY.token && e.t < WAY.y + WAY.token)
          .map((e) => Math.max(x - WAY.token - e.r, e.l - x - WAY.token));
        expect(Math.min(...gaps), `${id} at ${p}`).toBeLessThan(2.5);
      }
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
  /** Frames drawn a second, of a movement whose frames come after these gaps on a device that needs `draw` ms for one. */
  const rate = (gaps: number[], draw = 0) => {
    const due = framePace();
    let [now, done, drawn] = [1_000, 0, 0];
    for (const g of gaps) {
      now += g;
      if (!due(now, now < done)) continue;
      drawn++;
      done = now + draw;
    }
    return (1_000 * drawn) / (now - 1_000);
  };
  const like = (n: number, ...gaps: number[]) =>
    Array.from({ length: n }, (_, i) => gaps[i % gaps.length] as number);
  it("a slow device is drawn about thirty times a second, and every frame of one that brings no more", () => {
    // Clean, or a hitch now and then: as before.
    expect(rate(like(80, 16.7))).toBeGreaterThan(58);
    expect(rate([...like(40, 16.7), 200, ...like(40, 16.7)])).toBeGreaterThan(50);
    for (const [name, gaps, draw] of [
      ["every third is missed", like(160, 16.7, 16.7, 33.3), 0],
      ["every second is missed", like(160, 16.7, 33.3), 0],
      ["one good frame, then 30 a second", [16.7, ...like(160, 33.3)], 0],
      ["120 Hz that falls to 40", [...like(10, 8.3), ...like(160, 25)], 0],
      ["144 Hz that falls to 36", [...like(10, 6.9), ...like(160, 27.8)], 0],
      ["a device that draws for 25 ms", like(160, 16.7), 25],
    ] as const) {
      expect(rate([...gaps], draw), name).toBeGreaterThan(24);
      expect(rate([...gaps], draw), name).toBeLessThan(45);
    }
  });
  it("a skin that melts together ends: the shader draws it with its last shape, and never without", () => {
    const shader = readFileSync(path.resolve(__dirname, "../../app/gpu/handoff.wgsl"), "utf8");
    // A joined shape is told by its width below 0 (gpu/stagePainter.ts), so it must have one.
    expect(shader).toContain("a.z < 0.0");
    for (const h of all) {
      const joined = (d: 0 | 1 | 2, p: number) => shapesOf(h, p, d).map((s) => s[7] ?? 0);
      for (const p of [0, 0.5, 1]) {
        expect([joined(0, p).some(Boolean), joined(1, p).some(Boolean)]).toEqual([false, false]);
        expect(joined(2, p).at(-1)).toBe(0);
        expect(shapesOf(h, p, 2).filter((s) => s[7] && s[2] <= 0)).toEqual([]);
        // Two arms to an agent, each one skin: two bones, a palm, three fingers of two joints and a thumb.
        const skins = joined(2, p).join("").match(/1+0/g) ?? [];
        const agents = [h.srcRole, h.dstRole].filter((r) => r === "client" || r === "coder");
        expect(skins.map((k) => k.length)).toEqual(Array(2 * agents.length).fill(10));
      }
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
