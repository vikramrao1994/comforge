/**
 * The hero's world (issue #239): everybody who takes part stands in one row and stays there, and a camera
 * goes along it. A step says what each of them does (utils/handoffMotion.ts); this says how one step
 * becomes the next, whenever the reader asks for it.
 *
 * The whole picture is one list of numbers, `State`: the camera, the token, and the pose of everybody. A
 * step is a function from its progress to a State. A movement is that function plus what was left over when
 * it began: the difference between what was on the screen and where the step begins, and the speed it had. That
 * remainder dies out before the token is met. So the first frame of a movement is the last one of whatever
 * was there before, at the same speed, also in the middle of another movement. Nothing here has a clock.
 */
import type { Handoff, Role } from "./handoffProjection";
import {
  BOX,
  type Detail,
  durationOf,
  INK,
  isAgent,
  MEET,
  mix,
  type Pose,
  packetAt,
  poseOf,
  REST,
  robot,
  type Shape,
  sheet,
  thing,
  wake,
  WAY,
} from "./handoffMotion";

/** From one place to the next: the two ends of a step are always this far apart. */
const PITCH = BOX.w - 124;
/** The row, from left to right. Who passes something on stands beside who receives it. */
export const ROW: readonly Role[] = [
  "client",
  "repository",
  "coder",
  "checks",
  "comforge",
  "person",
];
export const placeOf = (role: Role): number => 62 + PITCH * Math.max(0, ROW.indexOf(role));
/** The gate behind the checks: what they did not pass goes no further. */
export const GATE = 49;

/** How high the token is carried at the middle of its way. */
const ARC = 20;

/** The camera's left edge, the token's middle, how far the gate is shut, the mark of a pass and of a failure, then a pose for each agent. */
export type State = readonly number[];
const HEAD = 6;
const AGENTS = ["client", "coder"] as const;
/** A pose as numbers, its facing first: 1 to the right, -1 to the left, and what is between on the way round. */
const numbers = (d: number, o: Pose): number[] => [
  d,
  o.lean,
  o.tilt,
  o.yaw,
  ...o.gaze,
  o.lid,
  ...[o.near, o.far].flatMap((k) => [...k.at, k.palm, k.spread, k.curl, k.point]),
  o.press,
  o.sway,
  o.nod,
  o.lag,
];
const SIZE = numbers(1, REST).length;
function posed(v: State, at: number): [number, Pose] {
  const n = (i: number) => v[at + i] ?? 0;
  const hand = (i: number) => ({
    at: [n(i), n(i + 1)] as const,
    palm: n(i + 2),
    spread: n(i + 3),
    curl: n(i + 4),
    point: n(i + 5),
  });
  return [
    n(0),
    {
      lean: n(1),
      tilt: n(2),
      yaw: n(3),
      gaze: [n(4), n(5)],
      lid: n(6),
      near: hand(7),
      far: hand(13),
      press: n(19),
      sway: n(20),
      nod: n(21),
      lag: n(22),
    },
  ];
}

/** A commit that a check refused: it reached the checks, and no further. Anything else that was stopped never arrived. */
export const refused = (h: Handoff) => h.outcome === "blocked" && h.dstRole === "checks";

/** Step `i` at progress `p`, by itself. */
export function stateAt(steps: readonly Handoff[], i: number, p: number): number[] {
  const h = steps[i] as Handoff;
  const [a, b] = [placeOf(h.srcRole), placeOf(h.dstRole)];
  const way = Math.sign(b - a) || 1;
  const t = packetAt(h, p);
  const token = mix(a + way * WAY.reach, b - way * WAY.reach, t);
  // Handed over in an arc, and at both hands at their height.
  const high = WAY.y - ARC * Math.sin(Math.PI * t) ** 2;
  const late = Math.max(0, Math.min(1, (p - 0.72) / 0.2));
  const seen = late * late * (3 - 2 * late);
  // A failure is there until the work comes again; the gate opens for a pass alone, and stays open.
  const failed = refused(h) ? seen : h.outcome === "returned" ? 1 : 0;
  const passed = h.outcome === "complete" ? seen : i > 0 && h.srcRole === "comforge" ? 1 : 0;
  return [
    Math.min(a, b) - 62,
    token,
    high,
    1 - passed,
    passed,
    failed,
    ...AGENTS.flatMap((role) => {
      if (role === h.srcRole) return numbers(way, poseOf(h, true, p));
      if (role === h.dstRole) return numbers(-way, poseOf(h, false, p));
      // Who has no part in it stands at ease, turned to where the work is.
      return numbers(Math.sign((a + b) / 2 - placeOf(role)) || 1, REST);
    }),
  ];
}

/** One movement: into step `to`, from what was on the screen. */
export interface Move {
  to: number;
  /** Before the step's own movement begins, for what was left over to be seen on its way. */
  lead: number;
  /** All of it, in ms. */
  lasts: number;
  /** What was left over, and its speed in units a millisecond. */
  rest: State;
  speed: State;
  /** The movement that this one interrupted, and how far it was: its wake is still there. */
  before?: { move: Move; ms: number };
}
/** The moments behind the one on the screen whose places the wake goes through, in ms. */
const TRAIL = [165, 150, 135, 120, 105, 90, 75, 60, 45, 30, 15, 0];
/** Where the token was a little while ago, from the oldest: its x in the world, and its height. Also in the movement before this one. */
export function trail(
  steps: readonly Handoff[],
  m: Move,
  ms: number,
): (readonly [number, number])[] {
  if (ms >= m.lasts) return [];
  return TRAIL.map((ago) => {
    const then = ms - ago;
    const v =
      then < 0 && m.before
        ? sample(steps, m.before.move, Math.max(0, m.before.ms + then))
        : sample(steps, m, Math.max(0, then));
    return [v[1] ?? 0, v[2] ?? 0];
  });
}
/** How long a remainder takes to die out: always before the token is met. */
const FADE = 520;
/** 1 and flat at the start, 0 and flat at the end, in value, speed and acceleration. */
const fade = (u: number) => 1 - u * u * u * (10 - 15 * u + 6 * u * u);
/** 0 at both ends; at the start its slope is 1, and at the end 0. */
const carry = (u: number) => u * (1 - u) ** 3 * (1 + 3 * u);

export function sample(steps: readonly Handoff[], m: Move, ms: number): number[] {
  const own = durationOf(steps[m.to] as Handoff);
  const p = Math.max(0, Math.min(1, (ms - m.lead) / own));
  const target = stateAt(steps, m.to, p);
  const u = ms / FADE;
  if (u >= 1) return target;
  const [f, c] = [fade(Math.max(0, u)), carry(Math.max(0, u)) * FADE];
  return target.map((v, i) => v + (m.rest[i] ?? 0) * f + (m.speed[i] ?? 0) * c);
}
/** Step `i` at rest: a movement that is over. */
export const still = (steps: readonly Handoff[], i: number): Move => {
  const lasts = durationOf(steps[i] as Handoff);
  return { to: i, lead: 0, lasts, rest: [], speed: [] };
};
const DT = 0.5;
/** Goes to step `to` from where `m` is after `ms`: same place, same speed. */
export function retarget(steps: readonly Handoff[], m: Move, ms: number, to: number): Move {
  const now = sample(steps, m, ms);
  const speed =
    ms >= m.lasts ? now.map(() => 0) : sample(steps, m, ms + DT).map((v, i) => (v - (now[i] ?? 0)) / DT);
  const begin = stateAt(steps, to, 0);
  const rest = now.map((v, i) => v - (begin[i] ?? 0));
  // Longer where there is further to go, and nothing where the step begins as it is.
  const far = Math.max(Math.abs(rest[0] ?? 0), Math.abs(rest[1] ?? 0));
  const lead = Math.round(300 * Math.min(1, far / WAY.reach));
  const { before: _, ...move } = m;
  const interrupted = ms < m.lasts ? { before: { move, ms } } : {};
  return { to, lead, lasts: lead + durationOf(steps[to] as Handoff), rest, speed, ...interrupted };
}
/** The furthest progress at which a remainder can still be there, for the tests: before `MEET`. */
export const fadedAt = (h: Handoff, lead: number) => (FADE - lead) / durationOf(h);
export { MEET };

export interface Part {
  id: string;
  shapes: Shape[];
}
/** Where a shape stands on the page, seen by the camera. */
const seen = (x: number, half: number) => x + half > 0 && x - half < BOX.w;

/**
 * What the camera sees of it, each thing under its own name, from back to front. The token is behind who holds it:
 * from one hand to the other it goes behind the back.
 */
export function drawn(v: State, detail: Detail = 1, was: readonly (readonly [number, number])[] = []): Part[] {
  const [camera = 0, token = 0, high = 0, shut = 0, passed = 0, failed = 0] = v;
  const parts: Part[] = [];
  const flow = wake(was.map(([x, y]) => [x - camera, y] as const)).filter((s) => seen(s[0], s[2]));
  if (flow.length) parts.push({ id: "wake", shapes: flow });
  parts.push({ id: "token", shapes: sheet(token - camera, high) });
  for (const role of ROW) {
    const at = placeOf(role) - camera;
    if (!seen(at, 62)) continue;
    if (isAgent(role)) {
      const [d, pose] = posed(v, HEAD + SIZE * AGENTS.indexOf(role));
      parts.push({ id: role, shapes: robot(at, d, role, pose, detail) });
    } else if (role === "checks") {
      // One result at a time, and each grows and goes: a failure that is taken back first leaves, then a pass comes.
      const mark = Math.abs(failed - passed);
      const bad = failed > passed;
      // The gate stands in the ground while it is shut, and sinks into it before anything gets there: also when the
      // reader goes from a failure straight to a later step.
      const room = Math.max(0, Math.min(1, (placeOf(role) + GATE - token - 24) / 80));
      const up = shut * room;
      const gate: Shape[] =
        up > 0.01
          ? [[at + GATE, 144 - 56 * up, 1.6, 56 * up, 1.6, 0, bad ? INK.stop : INK.line]]
          : [];
      parts.push({ id: role, shapes: [...thing(at, role, mark, bad), ...gate] });
    } else parts.push({ id: role, shapes: thing(at, role, 0, false) });
  }
  return parts;
}
