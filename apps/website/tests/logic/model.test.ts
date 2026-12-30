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
  pointsOf,
  STAGES,
  walked,
  walkTo,
} from "../../app/utils/modelScene";
import { buildModelCase, MODEL_DIR } from "../../lib/assurance";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const { graph: g } = buildModelCase(read);
const engine = JSON.parse(read(`${MODEL_DIR}/fixed.json`)).results[0];
const ways = STAGES.flatMap((_, a) => STAGES.map((_, b) => [a, b] as const));

describe("the graph", () => {
  it("has the states and transitions that the engine counted, and no line to nowhere", () => {
    expect([g.states, g.transitions]).toEqual([engine.states, engine.transitions]);
    expect(pointsOf(g)).toHaveLength(engine.states);
    expect(g.layers).toHaveLength(engine.depth + 1);
    for (const [a, b] of g.edges) expect(pointsOf(g)[a] && pointsOf(g)[b]).toBeTruthy();
    // Every state but the first is reached, and none lies on another.
    expect(new Set(g.edges.map(([, b]) => b)).size).toBe(engine.states - 1);
    expect(new Set(pointsOf(g).map((p) => `${p.x},${p.y}`)).size).toBe(engine.states);
  });
  it("goes the recorded way, each step along a line that is there", () => {
    expect(g.trace).toHaveLength(5);
    for (let i = 1; i < g.trace.length; i++)
      expect(
        g.edges.some(([a, b]) => a === g.trace[i - 1] && b === g.trace[i]),
        `step ${i}`,
      ).toBe(true);
    expect(g.refused).toBe(true);
  });
  it.each([
    [
      "another number of states",
      "fixed.json",
      (a: { states: number }) => {
        a.states = 52;
      },
    ],
    [
      "another number of transitions",
      "fixed.json",
      (a: { transitions: number }) => {
        a.transitions = 81;
      },
    ],
    [
      "a guard that breaks something else",
      "fixed.json",
      (a: { guards: { property: string }[] }) => {
        (a.guards[0] as { property: string }).property = "sent-twice";
      },
    ],
    [
      "a guard that breaks it in fewer steps",
      "fixed.json",
      (a: { guards: { steps: number }[] }) => {
        (a.guards[3] as { steps: number }).steps = 3;
      },
    ],
    [
      "steps in another order",
      "broken.json",
      (a: { witness: unknown[] }) => a.witness.splice(1, 2, a.witness[2], a.witness[1]),
    ],
    [
      "a state that the step does not lead to",
      "broken.json",
      (a: { witness: { state: { sent: number } }[] }) => {
        (a.witness[2] as { state: { sent: number } }).state.sent = 0;
      },
    ],
  ])("is not drawn for %s", (_name, file, change) => {
    const other = (rel: string) => {
      if (rel !== `${MODEL_DIR}/${file}`) return read(rel);
      const run = JSON.parse(read(rel));
      (change as (a: unknown) => void)(run.results[0]);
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
  it("rests on the state that its step leads to", () => {
    for (let s = 0; s <= BEFORE; s++) {
      const p = pointsOf(g)[g.trace[s] ?? 0];
      expect(pictureAt(g, s, 1).slice(0, 2)).toEqual([p?.x, p?.y]);
    }
    expect(lastsOf(BEFORE)).toBeLessThanOrEqual(1400);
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
