/**
 * How the model on the page is walked (issue #239, R3): one token, one engine that watches it, and one graph that
 * stays. A stage is a function of its progress to a list of numbers, joined to whatever is on the screen as the hero's
 * movements are (utils/remainder.ts). No clock, and nothing that the record does not say: a result is a number here that
 * only its own stage raises, after the token has arrived.
 */
import type { GraphPoint, ModelGraph } from "../../lib/modelGraph";
import { INK, mix, type Shape, sheet, springEnvelope } from "./handoffMotion";
import { withRemainder } from "./remainder";

/** The first state, the four recorded steps, the repair, and the model as it is. */
export const STAGES = ["start", "1", "2", "3", "4", "repair", "checked"] as const;
export const BEFORE = 4;
export const AFTER = STAGES.length - 1;
/** The token's place, how far the graph is seen, how much of a failure and of a proof is there, the engine's look, eyes, lean and press, and how many of the steps lie behind the token. */
export type Picture = readonly number[];
const LASTS = [500, 900, 900, 900, 1300, 900, 2000];
export const lastsOf = (stage: number): number => LASTS[stage] ?? 900;
/** When the token is where its step ends. */
export const ARRIVES = 0.6;
/** Where the engine stands. */
export const ENGINE = { x: 424, y: 100 } as const;

const span = (p: number, a: number, b: number) => {
  const t = Math.max(0, Math.min(1, (p - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export function pictureAt(g: ModelGraph, stage: number, p: number): number[] {
  const on = (k: number) => g.trace[k] ?? { x: 0, y: 0 };
  // The step it takes: forward for the recorded ones, back before the last one for the repair, and once more after it.
  const [from, to] = stage === 0 ? [0, 0] : stage <= BEFORE ? [stage - 1, stage] : stage === 5 ? [4, 3] : [3, 4];
  const last = stage === AFTER;
  const t = last ? span(p, 0.05, 0.3) : span(p, 0.14, ARRIVES);
  const [a, b] = [on(from), on(to)];
  const x = mix(a.x, b.x, t);
  const y = mix(a.y, b.y, t) - 12 * Math.sin(Math.PI * t) ** 2;
  const failed = stage === BEFORE ? span(p, 0.64, 0.8) : 0;
  const seen = last ? span(p, 0.32, 0.84) : 0;
  const proved = last ? span(p, 0.86, 0.98) : 0;
  const hit = stage === BEFORE ? springEnvelope(p, 0.62, 1) : last ? 0.5 * springEnvelope(p, 0.84, 1) : 0;
  const ready = p < 0.3 ? Math.sin((Math.PI * p) / 0.3) ** 2 : 0;
  // It looks at the token, and at the end of the last stage along the graph as it is seen.
  const look = { x: mix(x, mix(24, 354, seen), last ? span(p, 0.3, 0.4) * (1 - proved) : 0), y };
  const far = Math.hypot(look.x - ENGINE.x, look.y - ENGINE.y) || 1;
  return [x, y, seen, failed, proved, (6 * (look.x - ENGINE.x)) / far, (4 * (look.y - ENGINE.y)) / far, 1 + 0.15 * ready - 0.65 * failed, -8 * hit, 0.05 * ready + 0.1 * hit, mix(from, to, t)];
}

export interface Walk {
  to: number;
  lasts: number;
  rest: Picture;
  speed: Picture;
}
/** What was left over is gone before anything arrives: a stage begins a little later the further there is to go. */
const LEAD = 320;
export function walked(g: ModelGraph, w: Walk, ms: number): number[] {
  const lead = w.lasts - lastsOf(w.to);
  const p = Math.max(0, Math.min(1, (ms - lead) / lastsOf(w.to)));
  return withRemainder(pictureAt(g, w.to, p), w.rest, w.speed, ms);
}
export const atRest = (stage: number): Walk => ({ to: stage, lasts: lastsOf(stage), rest: [], speed: [] });
export function walkTo(g: ModelGraph, w: Walk, ms: number, to: number): Walk {
  const now = walked(g, w, ms);
  const speed = ms >= w.lasts ? now.map(() => 0) : walked(g, w, ms + 0.5).map((v, i) => (v - (now[i] ?? 0)) / 0.5);
  const begin = pictureAt(g, to, 0);
  const rest = now.map((v, i) => v - (begin[i] ?? 0));
  const far = Math.hypot(rest[0] ?? 0, rest[1] ?? 0) + 40 * Math.max(...[2, 3, 4].map((i) => Math.abs(rest[i] ?? 0)));
  return { to, lasts: lastsOf(to) + Math.round(LEAD * Math.min(1, far / 40)), rest, speed };
}

/** The engine: a lens on a foot, with two eyes. It is a program that was built, not an agent, and has no arms to give anything. */
export function engineShapes(v: Picture): Shape[] {
  const [, , , , , gx = 0, gy = 0, lid = 1, lean = 0, press = 0] = v;
  const { x, y } = ENGINE;
  const [wide, high] = [1 + 0.7 * press, 1 - press];
  const foot = y + 46;
  const mid = foot - 12 - 28 * high;
  const a = (lean * Math.PI) / 180;
  /** Everything over the foot leans about it. */
  const at = (px: number, py: number, w: number, h: number, r: number, ink: number): Shape => {
    const [dx, dy] = [px - x, py - foot];
    return [x + dx * Math.cos(a) - dy * Math.sin(a), foot + dx * Math.sin(a) + dy * Math.cos(a), w, h, r, lean, ink];
  };
  return [
    [x, foot + 1, 24, 3, 3, 0, INK.shadow],
    [x, foot - 3, 15, 4, 4, 0, INK.line],
    at(x, foot - 11, 4, 9, 3, INK.line),
    at(x, mid, 28 * wide, 28 * high, 28, INK.line),
    at(x, mid, 23 * wide, 23 * high, 23, INK.dark),
    ...[-8, 8].map((e) => at(x + e + gx, mid + gy, 3.4 + 2 * Math.max(0, 1 - lid), 6 * Math.max(0.1, lid), 3.4, INK.eye)),
  ];
}
/** The token, whole in the picture: a quick change of mind may carry it a little past the first state. */
export const tokenShapes = (v: Picture): Shape[] => sheet(Math.max(13, v[0] ?? 0), Math.max(13, v[1] ?? 0));
/** The way behind the token: through the states that it left, and as far as it is on the next one. */
export function wayOf(g: ModelGraph, v: Picture): GraphPoint[] {
  const gone = Math.max(0, Math.min(g.trace.length - 1, v[10] ?? 0));
  const whole = Math.floor(gone);
  const [a, b] = [g.trace[whole], g.trace[whole + 1]];
  const part = a && b ? [{ x: mix(a.x, b.x, gone - whole), y: mix(a.y, b.y, gone - whole) }] : [];
  return [...g.trace.slice(0, whole + 1), ...part];
}
/** How far a column of the graph is seen, from 0 to 1: one after another, as far away as they are. */
export const seenOf = (v: Picture, column: number, columns: number): number =>
  Math.max(0, Math.min(1, (v[2] ?? 0) * columns - column));
