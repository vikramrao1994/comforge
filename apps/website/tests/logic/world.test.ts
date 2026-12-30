/**
 * The hero's world (issue #239): one row of figures and one token, whatever the reader presses and whenever.
 * What is measured here is what is drawn, in the units of the picture: 470 across, so that one is less
 * than 1.5 CSS px where the scene is widest.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { INK, MAX_SHAPES, MEET, type Shape, shapesOf, WAY } from "../../app/utils/handoffMotion";
import { handoffOf } from "../../app/utils/handoffProjection";
import {
  drawn,
  fadedAt,
  GATE,
  type Move,
  placeOf,
  ROW,
  retarget,
  sample,
  stateAt,
  still,
  trail,
} from "../../app/utils/handoffWorld";
import { buildScenarios } from "../../lib/scenarios";
import { buildScenes, HERO_SCENES } from "../../lib/scenes";

const ROOT = path.resolve(__dirname, "../../../..");
const scenes = buildScenes(
  HERO_SCENES,
  buildScenarios((rel) => readFileSync(path.join(ROOT, rel), "utf8")),
);
const steps = scenes.map(handoffOf);
const N = steps.length;
/** Every way from one step to another, and the same step again. */
const ways = steps.flatMap((_, a) => steps.map((_, b) => [a, b] as const));
/** Shapes by the name of their part and their number in it, where they stand in the world. */
const named = (v: readonly number[], detail: 0 | 1 | 2 = 2) =>
  new Map(drawn(v, detail).flatMap((p) => p.shapes.map((s, i) => [`${p.id}:${i}`, s] as const)));
function furthest(a: Map<string, Shape>, b: Map<string, Shape>) {
  let [by, turn, name] = [0, 0, ""];
  for (const [k, s] of a) {
    const o = b.get(k);
    // The mark of a result has no place before it is there.
    if (!o || s[6] === INK.ok || s[6] === INK.stop) continue;
    const d = Math.hypot(s[0] - o[0], s[1] - o[1]);
    if (d > by) [by, name] = [d, k];
    // A round shape has no turn that could be seen.
    if (Math.abs(s[2] - s[3]) > 0.5)
      turn = Math.max(turn, Math.abs(((s[5] - o[5] + 540) % 360) - 180));
  }
  return { by, turn, name };
}
/** A repeatable order of presses, not a random one. */
function* dice(seed: number) {
  for (let s = seed; ; ) {
    s = (s * 1103515245 + 12345) % 2147483648;
    yield s / 2147483648;
  }
}

describe("one run, one row", () => {
  it("is six steps of one recorded run", () => {
    expect(new Set(scenes.map((s) => s.evidence?.run))).toEqual(new Set(["assurance-loop"]));
  });
  it("before: from Build to Blocked the builder stood at the right end, then at the left", () => {
    // What this change is about, shown on the drawing that the stills still use.
    const body = (i: number, p: number) =>
      shapesOf(steps[i] as never, p).find((s) => s[6] === INK.body)?.[0] ?? 0;
    expect(Math.abs(body(2, 0) - body(1, 1))).toBeGreaterThan(300);
  });
  it("everybody has a place of their own, and who hands over stands beside who receives", () => {
    const places = ROW.map(placeOf);
    expect(new Set(places).size).toBe(ROW.length);
    for (const h of steps)
      expect(Math.abs(placeOf(h.srcRole) - placeOf(h.dstRole)), h.stageId).toBe(346);
  });
});

describe("a step begins where the last one is", () => {
  it("at rest, to every other step and to itself: the same place, turn and speed", () => {
    for (const [a, b] of ways) {
      const from = still(steps, a);
      const end = sample(steps, from, from.lasts);
      const m = retarget(steps, from, from.lasts, b);
      const seam = furthest(named(end), named(sample(steps, m, 0)));
      expect(seam.by, `${a} to ${b}, ${seam.name}`).toBeLessThan(0.01);
      expect(seam.turn, `${a} to ${b}`).toBeLessThan(0.01);
      // It starts from rest: after a millisecond nothing has gone anywhere yet.
      expect(furthest(named(end), named(sample(steps, m, 1))).by, `${a} to ${b}`).toBeLessThan(0.1);
    }
  });
  it("in the middle of a movement, at any moment: the same place, and the same speed", () => {
    for (const [a, b] of ways)
      for (const u of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
        const m = retarget(steps, still(steps, (a + 5) % N), 1e6, a);
        const ms = u * m.lasts;
        const next = retarget(steps, m, ms, b);
        expect(
          furthest(named(sample(steps, m, ms)), named(sample(steps, next, 0))).by,
        ).toBeLessThan(0.01);
        // Speeds before and after, of every number of the state, in units a frame.
        const before = sample(steps, m, ms + 0.5).map(
          (v, i) => (v - (sample(steps, m, ms)[i] ?? 0)) * 33,
        );
        const after = sample(steps, next, 0.5).map(
          (v, i) => (v - (sample(steps, next, 0)[i] ?? 0)) * 33,
        );
        for (const [i, v] of before.entries())
          expect(Math.abs(v - (after[i] ?? 0)), `${a} to ${b} at ${u}, number ${i}`).toBeLessThan(
            Math.max(0.6, 0.05 * Math.abs(v)),
          );
      }
  });
  it("200 presses in any order and at any moment: no shape goes further in a frame than the movement takes it", () => {
    const roll = dice(239);
    const next = () => roll.next().value as number;
    let m: Move = still(steps, 1);
    let ms = m.lasts;
    let before = named(sample(steps, m, ms));
    let worst = { by: 0, name: "" };
    for (let press = 0; press < 200; press++) {
      m = retarget(steps, m, ms, Math.floor(next() * N));
      const until = next() * 1.3 * m.lasts;
      for (ms = 0; ms < until; ms += 1000 / 60) {
        const now = named(sample(steps, m, ms));
        const f = furthest(before, now);
        if (f.by > worst.by) worst = f;
        before = now;
      }
      ms = Math.max(0, ms - 1000 / 60);
    }
    // No faster than the longest movement by itself, the whole row in one, and a little for what it had already.
    let alone = 0;
    for (const [a, b] of ways) {
      const w = retarget(steps, still(steps, a), 1e6, b);
      for (let t = 0; t < w.lasts; t += 1000 / 60)
        alone = Math.max(
          alone,
          furthest(named(sample(steps, w, t)), named(sample(steps, w, t + 1000 / 60))).by,
        );
    }
    expect(worst.by, worst.name).toBeLessThan(1.25 * alone);
  });
});

describe("the token", () => {
  const sheets = (v: readonly number[]) => drawn(v).filter((p) => p.id === "token");
  it("is one, at every moment of every way", () => {
    for (const [a, b] of ways) {
      const m = retarget(steps, still(steps, a), 1e6, b);
      for (let ms = 0; ms <= m.lasts; ms += 25)
        expect(sheets(sample(steps, m, ms))).toHaveLength(1);
    }
  });
  it("is met where the step alone would meet it: nothing is left over by then", () => {
    for (const [a, b] of ways) {
      const m = retarget(steps, still(steps, a), 1e6, b);
      const h = steps[b] as (typeof steps)[number];
      expect(fadedAt(h, m.lead), `${a} to ${b}`).toBeLessThan(MEET);
      const ms = m.lead + MEET * (m.lasts - m.lead);
      expect(sample(steps, m, ms).map((v) => v.toFixed(6))).toEqual(
        stateAt(steps, b, MEET).map((v) => v.toFixed(6)),
      );
    }
  });
  it("lies at the hand of who caught it, from the catch on, and never in the hand or away from it", () => {
    for (const id of ["build", "return"]) {
      const i = steps.findIndex((h) => h.stageId === id);
      for (let p = MEET; p <= 1; p += 0.05) {
        const v = stateAt(steps, i, p);
        const x = (v[1] ?? 0) - (v[0] ?? 0);
        const middle = placeOf("coder") - (v[0] ?? 0);
        const towards = Math.sign(x - middle);
        // The hand is the light part furthest out on the token's side: how far it is from the token's near edge.
        const hand = Math.max(
          ...(drawn(v, 2).find((k) => k.id === "coder")?.shapes ?? [])
            .filter((k) => k[6] === INK.light && Math.abs(k[1] - WAY.y) < 2 * WAY.token)
            .map((k) => towards * (k[0] - middle) + Math.min(k[2], k[3])),
        );
        const gap = towards * (x - middle) - WAY.token - hand;
        expect(gap, `${id} at ${p}`).toBeLessThan(4);
        expect(gap, `${id} at ${p}`).toBeGreaterThan(-4);
      }
    }
  });
});

describe("its wake", () => {
  const of = (m: Move, ms: number) =>
    drawn(sample(steps, m, ms), 2, trail(steps, m, ms)).find((p) => p.id === "wake")?.shapes ?? [];
  it("goes on when a movement is interrupted: it does not vanish in a frame", () => {
    const b = steps.findIndex((h) => h.stageId === "build");
    const m = retarget(steps, still(steps, 0), 1e6, b);
    const ms = m.lead + 0.4 * (m.lasts - m.lead);
    const length = (x: Move, t: number) => of(x, t).reduce((n, k) => n + 2 * (k[2] - k[3]), 0);
    const next = retarget(steps, m, ms, 0);
    expect(length(m, ms)).toBeGreaterThan(20);
    expect(length(next, 0)).toBeCloseTo(length(m, ms), 3);
    expect(length(next, 17)).toBeGreaterThan(0.5 * length(m, ms));
  });
  it("follows the token while it moves, thinner the older it is, and nothing lies between the figures at rest", () => {
    for (const [a, b] of ways) {
      const m = retarget(steps, still(steps, a), 1e6, b);
      expect(of(m, 0)).toEqual([]);
      expect(of(m, m.lasts)).toEqual([]);
      const half = of(m, m.lead + 0.36 * (m.lasts - m.lead));
      expect(half.length, `${a} to ${b}`).toBeGreaterThan(3);
      expect(half.map((s) => s[3])).toEqual([...half.map((s) => s[3])].sort((x, y) => x - y));
      for (const s of half) expect(s[3]).toBeLessThan(WAY.token);
    }
    for (let i = 0; i < N; i++)
      expect(
        drawn(stateAt(steps, i, 1))
          .flatMap((p) => p.shapes)
          .some((s) => s[1] === WAY.y && s[2] > 40),
      ).toBe(false);
  });
});

describe("a result", () => {
  const marks = (v: readonly number[]) =>
    drawn(v).flatMap((p) =>
      p.shapes.filter(
        (s) =>
          (s[6] === INK.ok || (s[6] === INK.stop && p.id === "checks" && s[2] > 2)) && s[2] > 0.3,
      ),
    );
  it("is not there before the token is, on the way from any step", () => {
    for (const id of ["stop", "verify"]) {
      const b = steps.findIndex((h) => h.stageId === id);
      for (const a of steps.keys()) {
        // A result that is there already is another commit's: it goes before this one comes.
        const [, , , , passed, failed] = stateAt(steps, a, 1);
        const had = !!passed || !!failed;
        const m = retarget(steps, still(steps, a), 1e6, b);
        const arrives = m.lead + MEET * (m.lasts - m.lead);
        // From when the old one is gone, and until well after the token has come: a result follows its commit.
        for (let ms = had ? arrives - 60 : 0; ms < arrives + 0.12 * (m.lasts - m.lead); ms += 10)
          expect(marks(sample(steps, m, ms)), `${a} to ${id} at ${ms}`).toEqual([]);
        expect(marks(sample(steps, m, m.lasts)).length).toBeGreaterThan(0);
      }
    }
  });
  const gate = (v: readonly number[]) =>
    (drawn(v).find((p) => p.id === "checks")?.shapes ?? []).filter((k) => k[2] === 1.6 && k[3] > 1);
  it("the gate is drawn while it is shut, red for a failure, and down before anything passes it", () => {
    const at = (id: string) =>
      gate(
        stateAt(
          steps,
          steps.findIndex((h) => h.stageId === id),
          1,
        ),
      );
    expect(at("stop").map((k) => k[6])).toEqual([INK.stop]);
    expect(at("return").map((k) => k[6])).toEqual([INK.stop]);
    expect(at("verify")).toEqual([]);
    const beyond = placeOf("checks") + GATE;
    for (const [a, b] of ways) {
      const m = retarget(steps, still(steps, a), 1e6, b);
      for (let ms = 0; ms <= m.lasts; ms += 10) {
        const v = sample(steps, m, ms);
        if ((v[1] ?? 0) + WAY.token > beyond - 8)
          expect(gate(v), `${a} to ${b} at ${ms}`).toEqual([]);
      }
    }
  });
  it("a mark grows and goes: it is never there at once", () => {
    // Of the state, because the camera may come to a mark that is there already.
    const size = (v: readonly number[]) => Math.abs((v[4] ?? 0) - (v[5] ?? 0));
    for (const [a, b] of ways) {
      const m = retarget(steps, still(steps, a), 1e6, b);
      for (let ms = 0; ms < m.lasts; ms += 16)
        expect(
          Math.abs(size(sample(steps, m, ms + 16)) - size(sample(steps, m, ms))),
          `${a} to ${b} at ${ms}`,
        ).toBeLessThan(0.15);
    }
    // And it is drawn as large as that, a failure as well as a pass.
    const stop = steps.findIndex((h) => h.stageId === "stop");
    const half = stateAt(steps, stop, 1).map((x, i) => (i === 5 ? 0.5 : x));
    const widest = (v: readonly number[]) => Math.max(...marks(v).map((k) => k[2]));
    expect(widest(half) / widest(stateAt(steps, stop, 1))).toBeCloseTo(0.5, 2);
  });
  it("the gate is shut until a pass, and the failure stays until the work comes again", () => {
    const [shut, passed, failed] = [3, 4, 5].map((k) =>
      steps.map((_, i) => stateAt(steps, i, 1)[k]),
    );
    expect(shut).toEqual([1, 1, 1, 1, 0, 0]);
    expect(passed).toEqual([0, 0, 0, 0, 1, 1]);
    expect(failed).toEqual([0, 0, 1, 1, 0, 0]);
  });
});

it("the camera never sees more than the shader has room for", () => {
  let most = 0;
  for (const [a, b] of ways) {
    const m = retarget(steps, still(steps, a), 1e6, b);
    for (let ms = 0; ms <= m.lasts; ms += 20)
      most = Math.max(
        most,
        drawn(sample(steps, m, ms), 2, trail(steps, m, ms)).reduce(
          (n, p) => n + p.shapes.length,
          0,
        ),
      );
  }
  expect(most).toBeLessThanOrEqual(MAX_SHAPES);
});
