/**
 * How a recorded handoff is drawn and moves (issue #227, R4). `shapesOf(handoff, p)` is all of it: a
 * flat list of rounded boxes for a progress from 0 to 1, with no clock, no state and no renderer of its
 * own. At 1 it is the still picture that the server sends. The thing itself, its name and the boundary
 * are HTML; `packetAt` says where it is.
 *
 * The box is 470 units wide, its floor at 144. A robot looks at what passes, reaches for it and settles;
 * a repository, checks, a pull request, Comforge's tile and a person never move, because no record says
 * that they did anything but hold, answer or receive.
 */
import type { Handoff, Role } from "./handoffProjection";

export const BOX = { y: 12, w: 470, h: 138 } as const;
/** One finite movement. */
export const DURATION_MS = 640;
/** Centre, half size, corner, turn in degrees, and the ink's number (`--ink-n`, HandoffStage.vue). */
export type Shape = readonly [x: number, y: number, w: number, h: number, r: number, turn: number, ink: number];

const INK = { shadow: 0, body: 1, shade: 2, light: 3, dark: 4, eye: 5, panel: 6, line: 7, ok: 8, stop: 9 } as const;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => v * v * (3 - 2 * v);
/** 0 before `a`, 1 after `b`, smooth between. */
const span = (p: number, a: number, b: number) => ease(clamp((p - a) / (b - a)));
/** Up and down again between `a` and `b`; 0 at both, so it leaves no trace on the still picture. */
const pulse = (p: number, a: number, b: number) => Math.sin(Math.PI * clamp((p - a) / (b - a)));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Whether the source stands on the right: only what was sent back comes from there. */
export const flipped = (h: Handoff) => h.outcome === "returned";
/**
 * How far the thing came on its way: 0 in the hands of its source, 1 at the end of its way. That end is the
 * receiver, or, of a stop, the near side of the boundary (`data-stop`, HandoffStage.vue): it never touches it.
 */
export function packetAt(h: Handoff, p: number): number {
  if (!h.isKnown) return 0;
  return h.outcome === "blocked" ? span(p, 0.1, 0.5) : span(p, 0.14, 0.72);
}

interface Pose {
  /** Lean of the whole body and tilt of the head, towards what it faces. */
  lean: number;
  tilt: number;
  /** Down on its feet, 0 to 1. */
  dip: number;
  gaze: readonly [number, number];
  /** Eye height: 1 at rest. */
  lid: number;
  /** Its two hands, from the ground under it, ahead being positive. */
  near: readonly [number, number];
  far: readonly [number, number];
}
const REST: Pose = { lean: 0, tilt: 0, dip: 0, gaze: [3, 0], lid: 1, near: [27, -27], far: [-26, -26] };
const between = (a: readonly [number, number], b: readonly [number, number], t: number) => [mix(a[0], b[0], t), mix(a[1], b[1], t)] as const;

/** What an agent does with it: gives, is stopped, or receives. */
function poseOf(h: Handoff, giver: boolean, p: number): Pose {
  if (!h.isKnown) return REST;
  if (h.outcome === "blocked") {
    // It let go, the thing stopped: it draws back, a palm held out against it, its eyes on what lies there.
    const back = span(p, 0.5, 0.86);
    return { lean: mix(4 * span(p, 0, 0.3), -3, back), tilt: -5 * back, dip: 0.5 * pulse(p, 0.46, 0.8), gaze: [mix(4, 7, back), 2 * back], lid: 1 - 0.35 * back, near: between([42, -44], [45, -52], back), far: between([20, -34], REST.far, back) };
  }
  if (giver) {
    const go = span(p, 0.1, 0.45);
    const done = span(p, 0.62, 1);
    return { lean: 5 * pulse(p, 0, 0.8), tilt: 3 * done, dip: 0.4 * pulse(p, 0, 0.3), gaze: [mix(3, 7, go), 0], lid: 1, near: between(between([34, -40], [46, -46], go), [36, -40], done), far: between([24, -36], REST.far, go) };
  }
  // It turns to what comes, opens its hands, catches it, and looks at what it holds.
  const open = span(p, 0.12, 0.55);
  const held = span(p, 0.68, 0.95);
  return { lean: 4 * pulse(p, 0.2, 0.75), tilt: 5 * held + 5 * pulse(p, 0.72, 1), dip: pulse(p, 0.66, 0.92), gaze: [mix(mix(h.outcome === "returned" ? -6 : 2, 7, open), 6, held), 4 * held], lid: 1 + 0.25 * pulse(p, 0.3, 0.75), near: between(between(REST.near, [44, -52], open), [40, -38], held), far: between(between(REST.far, [26, -56], open), [28, -33], held) };
}

/** A robot, standing at `x`, facing `d` (1 right, -1 left). Two silhouettes: a client's round head with an aerial, a coding agent's square one with ears. */
function robot(x: number, d: 1 | -1, role: Role, o: Pose): Shape[] {
  const client = role === "client";
  const sy = 1 - 0.09 * o.dip;
  const sx = 1 + 0.07 * o.dip;
  /** Its own coordinates (from the ground under it, ahead positive) to the box's. */
  const at = (px: number, py: number, w: number, h: number, r: number, turn: number, ink: number): Shape => {
    const t = (o.lean * Math.PI) / 180;
    const [lx, ly] = [px * sx, py * sy];
    return [x + d * (lx * Math.cos(t) - ly * Math.sin(t)), 144 + lx * Math.sin(t) + ly * Math.cos(t), w * sx, h * sy, r, d * (turn + o.lean), ink];
  };
  const limb = (from: readonly [number, number], to: readonly [number, number], thick: number, ink: number): Shape => {
    const [vx, vy] = [to[0] - from[0], to[1] - from[1]];
    return at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, Math.hypot(vx, vy) / 2 + thick, thick, thick, (Math.atan2(vy, vx) * 180) / Math.PI, ink);
  };
  // The head turns on its neck, 58 above the ground.
  const head = (px: number, py: number, w: number, h: number, r: number, ink: number, turn = 0): Shape => {
    const t = (o.tilt * Math.PI) / 180;
    return at(px * Math.cos(t) - py * Math.sin(t), -58 + px * Math.sin(t) + py * Math.cos(t), w, h, r, turn + o.tilt, ink);
  };
  const [gx, gy] = o.gaze;
  return [
    [x, 145, 34 * sx, 3.5, 3.5, 0, INK.shadow],
    limb([-15, -45], o.far, 4, INK.shade),
    at(o.far[0], o.far[1], 6, 6, 6, 0, INK.shade),
    at(-10, -5, 8, 5, 4, 0, INK.shade),
    at(11, -5, 8, 5, 4, 0, INK.shade),
    at(0, -55, 8, 6, 3, 0, INK.shade),
    at(0, -31, 21, 22, 11, 0, INK.body),
    at(0, -15, 21, 6, 6, 0, INK.shade),
    ...(client
      ? [head(0, -54, 1.7, 8, 1.7, INK.shade), head(0, -62, 4.5, 4.5, 4.5, INK.light), head(0, -24, 33, 24, 22, INK.body)]
      : [head(-33, -21, 5, 11, 4, INK.shade), head(33, -21, 5, 11, 4, INK.shade), head(0, -23, 32, 23, 13, INK.body)]),
    head(1, -39, 21, 2.6, 2.6, INK.light),
    head(3, -20, 25, 13.5, client ? 13 : 9, INK.dark),
    head(-6 + gx, -20 + gy, 3.6, 6.2 * o.lid, 3.6, INK.eye),
    head(12 + gx, -20 + gy, 3.6, 6.2 * o.lid, 3.6, INK.eye),
    // On its chest: lines of a record, or two brackets, the same from both sides. The prompt is Comforge's own mark.
    ...(client ? [at(2, -36, 8, 1.6, 1.6, 0, INK.light), at(-1, -30, 5, 1.6, 1.6, 0, INK.light)] : [-1, 1].flatMap((e) => [at(7 * e, -35.8, 4, 1.5, 1.5, 42 * e, INK.light), at(7 * e, -30.8, 4, 1.5, 1.5, -42 * e, INK.light)])),
    limb([15, -45], o.near, 4, INK.body),
    at(o.near[0], o.near[1], 6.5, 6.5, 6.5, 0, INK.light),
  ];
}

/** What is not an agent has no face, no limbs and no movement. `mark`: from 0 to 1, only for a result its record prints. */
function thing(x: number, role: Role, mark: number, failed: boolean): Shape[] {
  const ground: Shape = [x, 145, 34, 3.5, 3.5, 0, INK.shadow];
  if (role === "person") return [ground, [x, 101, 41, 41, 41, 0, INK.dark], [x, 88, 13, 13, 13, 0, INK.eye], [x, 119, 23, 12, 12, 0, INK.eye]];
  if (role === "comforge") return [ground, [x, 104, 36, 36, 11, 0, INK.dark], [x - 9, 97, 10, 3, 3, 40, INK.eye], [x - 9, 109, 10, 3, 3, -40, INK.eye], [x + 13, 115, 9, 3, 3, 0, INK.eye]];
  if (role === "request") return [ground, [x, 100, 31, 42, 7, 0, INK.panel], [x - 11, 100, 2.4, 20, 2.4, 0, INK.line], [x - 11, 80, 6, 6, 6, 0, INK.line], [x - 11, 121, 6, 6, 6, 0, INK.line], [x + 11, 104, 2.4, 16, 2.4, 0, INK.line], [x + 5, 86, 7, 2.4, 2.4, 0, INK.line], [x + 11, 121, 6, 6, 6, 0, INK.line]];
  if (role === "checks") {
    const tick: Shape[] = failed
      ? [[x, 96, 15 * mark, 3.4, 3.4, 45, INK.stop], [x, 96, 15 * mark, 3.4, 3.4, -45, INK.stop]]
      : [[x - 7, 100, 8 * mark, 3.4, 3.4, 45, INK.ok], [x + 5, 95, 14 * mark, 3.4, 3.4, -48, INK.ok]];
    // A gate: two posts, a beam, and a window that shows a mark or nothing.
    return [ground, [x - 34, 104, 5, 40, 3, 0, INK.line], [x + 34, 104, 5, 40, 3, 0, INK.line], [x, 66, 39, 6, 4, 0, INK.line], [x, 97, 26, 22, 8, 0, INK.panel], ...(mark > 0 ? tick : [])];
  }
  // A folder with a history of its own: not a server.
  return [ground, [x - 19, 74, 20, 11, 6, 0, INK.line], [x, 106, 42, 36, 8, 0, INK.line], [x, 112, 42, 30, 8, 0, INK.panel], [x - 11, 112, 2.4, 14, 2.4, 0, INK.line], [x, 108, 12, 2.4, 2.4, -32, INK.line], [x - 11, 98, 5, 5, 5, 0, INK.line], [x - 11, 126, 5, 5, 5, 0, INK.line], [x + 11, 101, 5, 5, 5, 0, INK.line]];
}

const LEFT = 62;
const RIGHT = BOX.w - LEFT;
export function shapesOf(h: Handoff, p: number): Shape[] {
  const back = flipped(h);
  const end = (role: Role, giver: boolean): Shape[] => {
    const left = giver !== back;
    const x = left ? LEFT : RIGHT;
    if (role === "client" || role === "coder") return robot(x, left ? 1 : -1, role, poseOf(h, giver, p));
    // The mark is the record's: a pass when the thing has arrived, a failure that was there before it went back.
    const passed = h.outcome === "complete" && !giver;
    return thing(x, role, passed ? span(p, 0.74, 0.96) : back && giver ? 1 : 0, back);
  };
  return [...end(h.srcRole, true), ...end(h.dstRole, false)];
}
