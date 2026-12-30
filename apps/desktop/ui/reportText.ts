/** Reads somebody's report strictly: whatever has not the expected form is refused, and nothing of it is shown. */
export class Refused extends Error {}
export const no = (why: string): never => {
  throw new Refused(why);
};
export const object = (v: unknown, what: string): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : no(`${what} is not an object`);
// Control characters would let a report draw over what stands beside it in a terminal it is copied to.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const UNPLAIN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
export const text = (v: unknown, what: string, max = 2000): string =>
  typeof v === "string" && v.length <= max && !UNPLAIN.test(v)
    ? v
    : no(`${what} is not plain text`);
export const count = (v: unknown, what: string): number =>
  Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : no(`${what} is not a count`);
export const list = (v: unknown, what: string, max = 5000): unknown[] =>
  Array.isArray(v) && v.length <= max ? v : no(`${what} is not a list, or too long`);
export const texts = (v: unknown, what: string) => list(v ?? [], what).map((x) => text(x, what));
