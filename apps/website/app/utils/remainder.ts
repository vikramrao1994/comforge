/**
 * How one movement joins the one before it (issue #239): what was left over when it began, a difference in place and
 * a speed for each number of a picture, dies out in the same way everywhere. A pure function of the time.
 */
/** How long a remainder takes to die out, in ms. */
export const FADE = 520;
/** 1 and flat at the start, 0 and flat at the end, in value, speed and acceleration. */
const fade = (u: number) => 1 - u * u * u * (10 - 15 * u + 6 * u * u);
/** 0 at both ends; at the start its slope is 1, and at the end 0. */
const carry = (u: number) => u * (1 - u) ** 3 * (1 + 3 * u);

export function withRemainder(
  target: number[],
  rest: readonly number[],
  speed: readonly number[],
  ms: number,
): number[] {
  const u = Math.max(0, ms / FADE);
  if (u >= 1) return target;
  const [f, c] = [fade(u), carry(u) * FADE];
  return target.map((v, i) => v + (rest[i] ?? 0) * f + (speed[i] ?? 0) * c);
}
