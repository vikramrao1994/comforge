/** The model's picture and its movement (issue #239, R3): real states, one token, and no result before its record. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AFTER,
  ARRIVES,
  atRest,
  BEFORE,
  engineShapes,
  lastsOf,
  pictureAt,
  STAGES,
  seenOf,
  walked,
  walkTo,
  wayOf,
} from "../../app/utils/modelScene";
import { buildModelCase, MODEL_DIR } from "../../lib/assurance";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const { graph: g } = buildModelCase(read);
const engine = JSON.parse(read(`${MODEL_DIR}/fixed.json`)).results[0];
const ways = STAGES.flatMap((_, a) => STAGES.map((_, b) => [a, b] as const));

const brokenEngine = JSON.parse(read(`${MODEL_DIR}/broken.json`)).results[0];
describe("the graph", () => {
  it("has, before and after, the states and transitions that the engine counted, and no line to nowhere", () => {
    for (const [seen, engineSaw] of [
      [g.before, brokenEngine],
      [g.after, engine],
    ] as const) {
      const places = seen.layers.flat().map((p) => `${p.x},${p.y}`);
      expect([seen.states, seen.transitions]).toEqual([engineSaw.states, engineSaw.transitions]);
      expect(new Set(places).size).toBe(engineSaw.states);
      for (const e of seen.edges) for (const p of e) expect(places).toContain(`${p.x},${p.y}`);
      // Every state but the first is reached.
      expect(new Set(seen.edges.map(([, b]) => `${b.x},${b.y}`)).size).toBe(engineSaw.states - 1);
    }
  });
  it("goes from left to right by distance, and the recorded way along lines that are there, in both", () => {
    expect(g.trace.map((p) => p.x)).toEqual([24, 90, 156, 222, 288]);
    for (const [d, layer] of g.after.layers.entries())
      for (const p of layer) expect(p.x).toBe(24 + 66 * d);
    const at = (p?: { x: number; y: number }) => `${p?.x},${p?.y}`;
    for (const seen of [g.before, g.after])
      for (let i = 1; i < g.trace.length; i++)
        expect(
          seen.edges.some(([a, b]) => at(a) === at(g.trace[i - 1]) && at(b) === at(g.trace[i])),
          `step ${i}`,
        ).toBe(true);
  });
  // biome-ignore lint/suspicious/noExplicitAny: a recorded answer, to be spoiled in one place
  type Any = any;
  it.each<[string, string, (a: Any) => void]>([
    [
      "another number of states",
      "fixed.json",
      (a) => {
        a.states = 52;
      },
    ],
    [
      "another number of transitions",
      "fixed.json",
      (a) => {
        a.transitions = 81;
      },
    ],
    [
      "another depth",
      "fixed.json",
      (a) => {
        a.depth = 4;
      },
    ],
    [
      "fewer states before",
      "broken.json",
      (a) => {
        a.states = 5;
      },
    ],
    [
      "fewer transitions before",
      "broken.json",
      (a) => {
        a.transitions = 7;
      },
    ],
    [
      "another depth before",
      "broken.json",
      (a) => {
        a.depth = 9;
      },
    ],
    [
      "another rule that broke",
      "broken.json",
      (a) => {
        a.property = "sent-after-expiry";
      },
    ],
    [
      "no guards",
      "fixed.json",
      (a) => {
        a.guards = [];
      },
    ],
    [
      "a guard that was not as declared",
      "fixed.json",
      (a) => {
        a.guards[1].ok = false;
      },
    ],
    [
      "a guard that breaks something else",
      "fixed.json",
      (a) => {
        a.guards[0].property = "sent-twice";
      },
    ],
    [
      "a guard that breaks it in fewer steps",
      "fixed.json",
      (a) => {
        a.guards[3].steps = 3;
      },
    ],
    [
      "a guard with another number of states",
      "fixed.json",
      (a) => {
        a.guards[0].states = 999;
      },
    ],
    [
      "a redundant guard with other counts",
      "fixed.json",
      (a) => {
        a.guards[1].transitions = 85;
      },
    ],
    [
      "steps in another order",
      "broken.json",
      (a) => {
        a.witness.splice(1, 2, a.witness[2], a.witness[1]);
      },
    ],
    [
      "a state that the step does not lead to",
      "broken.json",
      (a) => {
        a.witness[2].state.sent = 0;
      },
    ],
  ])("is not drawn for %s", (_name, file, change) => {
    const other = (rel: string) => {
      if (rel !== `${MODEL_DIR}/${file}`) return read(rel);
      const run = JSON.parse(read(rel));
      change(run.results[0]);
      return JSON.stringify(run);
    };
    expect(() => buildModelCase(other)).toThrow(/not the one that the engine was asked/);
  });
});

describe("its movement", () => {
  it("begins where the last one is, at the same speed, from any stage at any moment", () => {
    for (const [a, b] of ways)
      for (const u of [0.1, 0.35, 0.6, 0.85, 1]) {
        const w = walkTo(g, atRest((a + 3) % STAGES.length), 1e6, a);
        const ms = u * w.lasts;
        const next = walkTo(g, w, ms, b);
        const [was, is] = [walked(g, w, ms), walked(g, next, 0)];
        for (const [i, v] of was.entries())
          expect(Math.abs(v - (is[i] ?? 0)), `${a} to ${b} at ${u}`).toBeLessThan(1e-6);
        // The token's speed, in units a frame.
        for (const i of [0, 1]) {
          const before = u === 1 ? 0 : ((walked(g, w, ms + 0.5)[i] ?? 0) - (was[i] ?? 0)) * 33;
          const after = ((walked(g, next, 0.5)[i] ?? 0) - (is[i] ?? 0)) * 33;
          expect(Math.abs(before - after)).toBeLessThan(0.6);
        }
      }
  });
  it("shows a failure only at the fourth step, a proof only at the end, and neither before the token is there", () => {
    for (const s of STAGES.keys())
      for (let p = 0; p <= 1; p += 0.01) {
        const [, , seen, failed = 0, proved = 0] = pictureAt(g, s, p);
        if (failed > 0) expect([s, p > ARRIVES]).toEqual([BEFORE, true]);
        if (proved > 0) expect([s, seen]).toEqual([AFTER, 1]);
      }
    expect(pictureAt(g, BEFORE, 1)[3]).toBe(1);
    expect(pictureAt(g, AFTER, 1).slice(2, 5)).toEqual([1, 0, 1]);
    // On the way from any stage the old result is gone before the new one comes.
    for (const [a, b] of ways) {
      const w = walkTo(g, atRest(a), 1e6, b);
      for (let ms = 0; ms <= w.lasts; ms += 10) {
        const [, , , failed = 0, proved = 0] = walked(g, w, ms);
        expect(Math.min(failed, proved), `${a} to ${b} at ${ms}`).toBeLessThan(0.02);
      }
    }
  });
  it("rests on the state that its step leads to: back for the repair, and on the last one again", () => {
    for (const [s, k] of [0, 1, 2, 3, 4, 3, 4].entries()) {
      const p = g.trace[k];
      expect(pictureAt(g, s, 1).slice(0, 2), STAGES[s]).toEqual([p?.x, p?.y]);
      // The way behind it ends where it is, also on its way there.
      expect(wayOf(g, pictureAt(g, s, 1)).at(-1), STAGES[s]).toEqual(p);
    }
    const half = wayOf(g, pictureAt(g, 2, 0.37));
    expect(half.at(-1)?.x).toBeCloseTo(pictureAt(g, 2, 0.37)[0] ?? 0, 6);
    expect(wayOf(g, pictureAt(g, 2, 0)).at(-1)).toEqual(g.trace[1]);
    expect(lastsOf(BEFORE)).toBeLessThanOrEqual(1400);
  });
  it("lights the states one column after another in the last stage alone, and the engine looks at the token", () => {
    const lit = (s: number, p: number) =>
      g.after.layers.map((_, d) => seenOf(pictureAt(g, s, p), d, g.after.layers.length));
    for (let s = 0; s < AFTER; s++) expect(lit(s, 1)).toEqual(g.after.layers.map(() => 0));
    expect(lit(AFTER, 0.2)).toEqual(g.after.layers.map(() => 0));
    const middle = lit(AFTER, 0.58);
    expect(middle).toEqual([...middle].sort((a, b) => b - a));
    expect([middle[0], middle.at(-1)]).toEqual([1, 0]);
    expect(lit(AFTER, 1)).toEqual(g.after.layers.map(() => 1));
    for (let s = 0; s <= BEFORE; s++) {
      const [x = 0, y = 0, , , , gx = 0, gy = 0] = pictureAt(g, s, 1);
      expect(Math.sign(gx)).toBe(Math.sign(x - 424));
      expect(Math.abs(gy)).toBeLessThanOrEqual(Math.abs(y - 100));
      expect(gy === 0 || Math.sign(gy) === Math.sign(y - 100)).toBe(true);
    }
  });
  it("keeps the engine on its foot and in the picture", () => {
    for (const s of STAGES.keys())
      for (let p = 0; p <= 1; p += 0.02) {
        const shapes = engineShapes(pictureAt(g, s, p));
        expect(shapes[1]?.slice(0, 2)).toEqual(engineShapes(pictureAt(g, 0, 1))[1]?.slice(0, 2));
        for (const [x, y, w, h] of shapes)
          expect(x - w > 365 && x + w < 470 && y - h > 0 && y + h < 200, `${s} at ${p}`).toBe(true);
      }
  });
});
