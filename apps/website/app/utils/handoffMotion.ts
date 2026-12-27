/**
 * How a recorded handoff is drawn and moves (issue #227, R4 and R5). `shapesOf(handoff, p)` is all of it: a
 * flat list of rounded boxes for a progress from 0 to 1, with no clock, no state and no renderer of its
 * own. At 1 it is the still picture that the server sends.
 *
 * The box is 470 units wide, its floor at 144. In it are the two ends, the way between them, the token that
 * passes and the boundary that stops it, so what touches does so at every width. An agent is a rig: body,
 * neck, head, eyes, two arms of two bones each, and hands. It looks, reaches, meets the token and settles.
 * A repository, checks, a pull request, Comforge's tile and a person never move, because no record says that
 * they did anything but hold, answer or receive.
 */
import type { Handoff, Role } from "./handoffProjection";

export const BOX = { y: 12, w: 470, h: 138 } as const;
/** One finite movement. */
export const DURATION_MS = 720;
/** Centre, half size, corner, turn in degrees, and the ink's number (`.i0` and on, HandoffStage.vue). */
export type Shape = readonly [x: number, y: number, w: number, h: number, r: number, turn: number, ink: number];
type Vec = readonly [number, number];
/** 0: a still at a small cost, hands closed. 1: the hero, with fingers on the hand that acts. 2: every joint, for WebGPU. */
export type Detail = 0 | 1 | 2;

export const INK = { shadow: 0, body: 1, shade: 2, light: 3, dark: 4, eye: 5, panel: 6, line: 7, ok: 8, stop: 9, clientBody: 10, clientShade: 11, clientLight: 12, page: 13, mark: 14 } as const;
export const INKS = 15;
/** The most shapes that a step may have, at any detail: the room in the shader (gpu/handoff.wgsl). */
export const MAX_SHAPES = 64;
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const ease = (v: number) => v * v * (3 - 2 * v);
/** 0 before `a`, 1 after `b`, smooth between. */
const span = (p: number, a: number, b: number) => ease(clamp((p - a) / (b - a)));
/** Up and down again between `a` and `b`; 0 at both, so it leaves no trace on the still picture. */
const pulse = (p: number, a: number, b: number) => Math.sin(Math.PI * clamp((p - a) / (b - a)));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const DEG = Math.PI / 180;
const polar = (a: number, l: number): Vec => [Math.cos(a * DEG) * l, Math.sin(a * DEG) * l];

const LEFT = 62;
const RIGHT = BOX.w - LEFT;
/** The way: its height, how far from an end's middle the token rests, and half its size. */
export const WAY = { y: 90, reach: 60, token: 12 } as const;
/** The boundary of a stop, and the gap that the token keeps from it. */
export const BARRIER = { x: 288, gap: 12 } as const;

/** Whether the source stands on the right: only what was sent back comes from there. */
export const flipped = (h: Handoff) => h.outcome === "returned";
/**
 * How far the token came on its way: 0 at its source, 1 at the end of its way. That end is the receiver, or, of
 * a stop, the near side of the boundary: it never touches it.
 */
export function packetAt(h: Handoff, p: number): number {
  if (!h.isKnown) return 0;
  return h.outcome === "blocked" ? span(p, 0.18, 0.56) : span(p, 0.18, 0.66);
}
/** The token's middle. */
export function tokenAt(h: Handoff, p: number): Vec {
  const from = LEFT + WAY.reach;
  const to = h.outcome === "blocked" ? BARRIER.x - BARRIER.gap - WAY.token : RIGHT - WAY.reach;
  const t = packetAt(h, p);
  return [flipped(h) ? mix(to, from, t) : mix(from, to, t), WAY.y];
}

/** A hand: where its wrist is, where the palm points (0 ahead, -90 up), how far the fingers spread and curl, and whether one points. */
interface Hand {
  at: Vec;
  palm: number;
  spread: number;
  curl: number;
  point: number;
}
interface Pose {
  /** Lean of the whole body, tilt and turn of the head, towards what it faces. */
  lean: number;
  tilt: number;
  yaw: number;
  /** Down on its feet, 0 to 1. */
  dip: number;
  gaze: Vec;
  /** Eye height: 1 at rest. */
  lid: number;
  near: Hand;
  far: Hand;
}
const REST_NEAR: Hand = { at: [31, -15], palm: 75, spread: 0.2, curl: 0.5, point: 0 };
const REST_FAR: Hand = { at: [-25, -24], palm: 110, spread: 0.2, curl: 0.5, point: 0 };
const REST: Pose = { lean: 0, tilt: 0, yaw: 0.4, dip: 0, gaze: [3, 0], lid: 1, near: REST_NEAR, far: REST_FAR };
const hand = (a: Hand, b: Hand, t: number): Hand => ({ at: [mix(a.at[0], b.at[0], t), mix(a.at[1], b.at[1], t)], palm: mix(a.palm, b.palm, t), spread: mix(a.spread, b.spread, t), curl: mix(a.curl, b.curl, t), point: mix(a.point, b.point, t) });

/** The hands' keys. A hand that meets the token stops at its edge (`WAY.reach - WAY.token`), never on it. */
const HOLD: Hand = { at: [29.5, -53], palm: 0, spread: 1, curl: 0.5, point: 0 };
const DRAWN: Hand = { at: [27, -47], palm: -10, spread: 0.1, curl: 0.7, point: 0 };
const OFFER: Hand = { at: [44, -52], palm: -6, spread: 1, curl: 0, point: 0 };
const RELEASED: Hand = { at: [38, -46], palm: 14, spread: 0.7, curl: 0.1, point: 0 };
const OPEN: Hand = { at: [27, -58], palm: -20, spread: 1, curl: 0, point: 0 };
const HALT: Hand = { at: [51, -42], palm: -88, spread: 0.35, curl: 0, point: 0 };
const POINT: Hand = { at: [42, -53], palm: -4, spread: 0.2, curl: 0.9, point: 1 };
const UNDER: Hand = { at: [15, -34], palm: 10, spread: 0.4, curl: 0.3, point: 0 };

/** What an agent does with it: gives, is stopped, or receives. Anticipate, act, meet, settle. */
function poseOf(h: Handoff, giver: boolean, p: number): Pose {
  if (!h.isKnown) return REST;
  if (h.outcome === "blocked") {
    // It offers, the token stops: the palm is held out against it at the height of the chest, the eyes narrow to a line,
    // the head goes down and the body back. Not a hand beside a tilted head: that is a greeting.
    const offer = span(p, 0.2, 0.42);
    const halt = span(p, 0.5, 0.78);
    return { lean: mix(4 * offer, -5, halt), tilt: mix(2 * offer, 5, halt), yaw: 1, dip: 0.6 * pulse(p, 0.5, 0.86), gaze: [mix(4, 6, offer), 1.5 * halt], lid: 1 - 0.7 * halt, near: hand(hand(HOLD, OFFER, offer), HALT, halt), far: hand(UNDER, REST_FAR, offer) };
  }
  if (giver) {
    // It draws its elbow in, looks across, offers with an open hand, and lets go.
    const draw = pulse(p, 0, 0.3);
    const offer = span(p, 0.24, 0.5);
    const done = span(p, 0.72, 1);
    return { lean: -2 * draw + 5 * pulse(p, 0.16, 0.86), tilt: 4 * done, yaw: mix(0.4, 1, span(p, 0, 0.18)), dip: 0.4 * draw + 0.35 * pulse(p, 0.76, 1), gaze: [mix(2, 6, span(p, 0, 0.2)), 1.5 * done], lid: 1 + 0.15 * pulse(p, 0.05, 0.4), near: hand(hand(hand(HOLD, DRAWN, draw), OFFER, offer), RELEASED, done), far: hand(UNDER, REST_FAR, offer) };
  }
  // It turns to what comes, opens its hand before it arrives, meets it, and looks at what it holds.
  const sent = h.outcome === "returned";
  const turn = span(p, 0, 0.2);
  const open = span(p, sent ? 0.34 : 0.12, 0.54);
  const held = span(p, 0.62, 0.8);
  const near = hand(sent ? hand(REST_NEAR, POINT, span(p, 0.04, 0.24)) : REST_NEAR, OPEN, open);
  return { lean: 4 * pulse(p, 0.16, 0.7) + 1.5 * held, tilt: 7 * held + 4 * pulse(p, 0.68, 1), yaw: mix(sent ? -0.8 : 0, 1, turn), dip: 0.9 * pulse(p, 0.6, 0.9), gaze: [mix(mix(sent ? -4 : 0, 6, turn), 5, held), 3 * held], lid: 1 + 0.2 * pulse(p, 0.2, 0.66), near: hand(near, HOLD, held), far: hand(REST_FAR, UNDER, held) };
}

/** Bones: the upper arm and the forearm. */
export const BONES = { upper: 19, fore: 18 } as const;
/**
 * The elbow for a shoulder and a wrist: two bones of constant length that always bend the same way, down where
 * the hand is ahead and back where it hangs. So an elbow never jumps, whatever way the hand goes. A wrist out of
 * reach is brought to where the arm ends.
 */
export function armOf(shoulder: Vec, wrist: Vec): { elbow: Vec; wrist: Vec } {
  const { upper, fore } = BONES;
  const [dx, dy] = [wrist[0] - shoulder[0], wrist[1] - shoulder[1]];
  const far = Math.hypot(dx, dy) || 1;
  const d = clamp(far, Math.abs(upper - fore) + 2, upper + fore - 0.5);
  const end: Vec = [shoulder[0] + (dx / far) * d, shoulder[1] + (dy / far) * d];
  const inner = Math.acos(clamp((upper * upper + d * d - fore * fore) / (2 * upper * d), -1, 1));
  const a = Math.atan2(dy, dx) + inner;
  return { elbow: [shoulder[0] + Math.cos(a) * upper, shoulder[1] + Math.sin(a) * upper], wrist: end };
}

/** A robot, standing at `x`, facing `d` (1 right, -1 left). Two silhouettes and two colours: a client's round head with an aerial, a coding agent's square one with ears. */
function robot(x: number, d: 1 | -1, role: Role, o: Pose, detail: Detail): Shape[] {
  const client = role === "client";
  const [body, shade, light] = client ? [INK.clientBody, INK.clientShade, INK.clientLight] : [INK.body, INK.shade, INK.light];
  const sy = 1 - 0.08 * o.dip;
  const sx = 1 + 0.06 * o.dip;
  const [c, s] = [Math.cos(o.lean * DEG), Math.sin(o.lean * DEG)];
  /** Its own coordinates (from the ground under it, ahead positive) to the box's. */
  const at = (px: number, py: number, w: number, h: number, r: number, turn: number, ink: number): Shape => {
    const [lx, ly] = [px * sx, py * sy];
    return [x + d * (lx * c - ly * s), 144 + lx * s + ly * c, w * sx, h * sy, r, d * (turn + o.lean), ink];
  };
  const bone = (from: Vec, to: Vec, thick: number, ink: number): Shape => {
    const [vx, vy] = [to[0] - from[0], to[1] - from[1]];
    return at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, Math.hypot(vx, vy) / 2 + thick, thick, thick, Math.atan2(vy, vx) / DEG, ink);
  };
  /** An arm that ends in a hand: a palm, three fingers and a thumb. Closed, at the smallest detail, it is one mitten. */
  const arm = (shoulder: Vec, k: Hand, ink: number, skin: number, fingers: boolean): Shape[] => {
    const { elbow, wrist } = armOf(shoulder, k.at);
    const out = [bone(shoulder, elbow, 4, ink), bone(elbow, wrist, 3.6, ink)];
    const [px, py] = polar(k.palm, 4);
    const palm: Vec = [wrist[0] + px, wrist[1] + py];
    if (!fingers) return [...out, at(palm[0], palm[1], 6, 6, 6, 0, skin)];
    out.push(at(palm[0], palm[1], 4.6, 5.2, 3.4, k.palm, skin));
    for (const i of [-1, 0, 1]) {
      // One finger points while the others fold; a fold shortens what is seen of a finger.
      const long = i === 0 ? Math.max(1 - 0.55 * k.curl, k.point) : 1 - 0.55 * k.curl;
      const [bx, by] = polar(k.palm, 3.4);
      const [sideX, sideY] = polar(k.palm + 90, 3.4 * i);
      const root: Vec = [palm[0] + bx + sideX, palm[1] + by + sideY];
      const a = k.palm + i * (6 + 20 * k.spread);
      const [mx, my] = polar(a, 3.4 * long);
      const mid: Vec = [root[0] + mx, root[1] + my];
      const [tx, ty] = polar(a - i * 34 * k.curl, 2.8 * long);
      const tip: Vec = [mid[0] + tx, mid[1] + ty];
      if (detail === 2) out.push(bone(root, mid, 1.75, skin), bone(mid, tip, 1.6, skin));
      else out.push(bone(root, tip, 1.7, skin));
    }
    const [hx, hy] = polar(k.palm + 100 - 30 * k.curl, 7);
    out.push(bone(palm, [palm[0] + hx, palm[1] + hy], 1.7, skin));
    return out;
  };
  // The head turns on its neck, 58 above the ground.
  const [hc, hs] = [Math.cos(o.tilt * DEG), Math.sin(o.tilt * DEG)];
  const head = (px: number, py: number, w: number, h: number, r: number, ink: number, turn = 0): Shape => at(px * hc - py * hs, -58 + px * hs + py * hc, w, h, r, turn + o.tilt, ink);
  const [gx, gy] = [clamp(o.gaze[0], -6, 6), clamp(o.gaze[1], -4, 4)];
  /** Where the face is on the head: turned towards what it faces. */
  const face = 3 * o.yaw;
  return [
    [x, 145, 32 * sx, 3.5, 3.5, 0, INK.shadow],
    ...arm([-14, -45], o.far, shade, shade, detail === 2),
    at(-10, -5, 8, 5, 4, 0, shade),
    at(11, -5, 8, 5, 4, 0, shade),
    at(0, -55, 8, 6, 3, 0, shade),
    at(0, -31, 21, 22, 11, 0, body),
    at(0, -15, 21, 6, 6, 0, shade),
    ...(client
      ? [head(0, -54, 1.7, 8, 1.7, shade), head(0, -62, 4.5, 4.5, 4.5, light), head(0, -24, 33, 24, 22, body)]
      : [head(-33 - face / 2, -21, 5, 11, 4, shade), head(33 - face / 2, -21, 5, 11, 4, shade), head(0, -23, 32, 23, 13, body)]),
    head(face / 2, -39, 21, 2.6, 2.6, light),
    head(face, -20, 25, 13.5, client ? 13 : 9, INK.dark),
    ...(detail === 2 ? [head(face - 4, -30, 14, 0.9, 0.9, shade)] : []),
    // An eye that closes gets wider: narrowed, not small and round.
    ...[-9, 9].map((e) => head(face + e + gx, -20 + gy, 3.6 + 2.6 * Math.max(0, 1 - o.lid), 6.2 * o.lid, 3.6, INK.eye)),
    // On its chest: lines of a record, or two brackets, the same from both sides. The prompt is Comforge's own mark.
    ...(detail === 0 ? [] : client ? [at(0, -36, 7, 1.6, 1.6, 0, light), at(-2, -30, 5, 1.6, 1.6, 0, light)] : [-1, 1].flatMap((e) => [at(7 * e, -35.8, 4, 1.5, 1.5, 42 * e, light), at(7 * e, -30.8, 4, 1.5, 1.5, -42 * e, light)])),
    // In the darker ink, so that it shows against the body it hangs beside.
    ...arm([18, -45], o.near, shade, light, detail > 0),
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
      ? [[x, 100, 14, 3.4, 3.4, 45, INK.stop], [x, 100, 14, 3.4, 3.4, -45, INK.stop]]
      : [[x - 7 * mark, 101 + 3 * mark, 8 * mark, 3.4 * mark, 3.4, 45, INK.ok], [x + 5 * mark, 101 - 2 * mark, 14 * mark, 3.4 * mark, 3.4, -48, INK.ok]];
    // A gate: two posts, a beam, and a window that shows a mark or nothing.
    return [ground, [x - 34, 104, 5, 40, 3, 0, INK.line], [x + 34, 104, 5, 40, 3, 0, INK.line], [x, 66, 39, 6, 4, 0, INK.line], [x, 101, 26, 22, 8, 0, INK.panel], ...(mark > 0 ? tick : [])];
  }
  // A folder with a history of its own: not a server.
  return [ground, [x - 19, 74, 20, 11, 6, 0, INK.line], [x, 106, 42, 36, 8, 0, INK.line], [x, 112, 42, 30, 8, 0, INK.panel], [x - 11, 112, 2.4, 14, 2.4, 0, INK.line], [x, 108, 12, 2.4, 2.4, -32, INK.line], [x - 11, 98, 5, 5, 5, 0, INK.line], [x - 11, 126, 5, 5, 5, 0, INK.line], [x + 11, 101, 5, 5, 5, 0, INK.line]];
}

/** The way with its direction, the boundary of a stop, and the token: a small sheet, the same for everything that passes. */
function between(h: Handoff, p: number): Shape[] {
  const { y, reach, token } = WAY;
  const [a, b] = [LEFT + reach - token - 4, RIGHT - reach + token + 4];
  const d = flipped(h) ? -1 : 1;
  const tip = d > 0 ? b : a;
  const stopped = h.outcome === "blocked" || (!h.isKnown && h.outcome === "unknown");
  const [x] = tokenAt(h, p);
  const stretch = (l: number, r: number): Shape => [(l + r) / 2, y, (r - l) / 2, 1, 1, 0, INK.line];
  return [
    // Beyond a boundary the way was not taken: it is broken there.
    ...(stopped ? [stretch(a, BARRIER.x), ...[0.2, 0.5, 0.8].map((t) => stretch(mix(BARRIER.x, b, t) - 6, mix(BARRIER.x, b, t) + 6))] : [stretch(a, b)]),
    [tip - 3 * d, y - 3, 5, 1, 1, 45 * d, INK.line],
    [tip - 3 * d, y + 3, 5, 1, 1, -45 * d, INK.line],
    ...(stopped ? [[BARRIER.x, 86, 1.6, 56, 1.6, 0, h.outcome === "blocked" ? INK.stop : INK.line] as Shape] : []),
    [x, y, token, token, 5, 0, INK.mark],
    [x, y, token - 1.8, token - 1.8, 3.6, 0, INK.page],
    [x, y - 3.4, 5.4, 1.2, 1.2, 0, INK.mark],
    [x - 1.4, y + 2.4, 4, 1.2, 1.2, 0, INK.mark],
  ];
}

export function shapesOf(h: Handoff, p: number, detail: Detail = 1): Shape[] {
  const back = flipped(h);
  const end = (role: Role, giver: boolean): Shape[] => {
    const left = giver !== back;
    const x = left ? LEFT : RIGHT;
    if (role === "client" || role === "coder") return robot(x, left ? 1 : -1, role, poseOf(h, giver, p), detail);
    // The mark is the record's: a pass once the token has arrived, a failure that was there before it went back.
    const passed = h.outcome === "complete" && !giver;
    return thing(x, role, passed ? span(p, 0.78, 0.96) : back && giver ? 1 : 0, back);
  };
  const all = [...between(h, p), ...end(h.srcRole, true), ...end(h.dstRole, false)];
  return detail === 0 ? all.filter((s) => s[6] !== INK.shadow) : all;
}
