/** A supported-format file that could not be parsed: never silently treated as clean. */
export class Unparseable extends Error {
}
export function parseJsonObject(text, what) {
    let value;
    try {
        value = JSON.parse(text);
    }
    catch (error) {
        throw new Unparseable(`${what} is not valid JSON (${error instanceof Error ? error.message : String(error)}); comments and trailing commas are not supported`);
    }
    if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new Unparseable(`${what} is not a JSON object`);
    return value;
}
export const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const strings = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
/** Items of `after` not in `before`, and of `before` not in `after` (by value). */
export function listDelta(before, after) {
    const b = new Set(before);
    const a = new Set(after);
    return {
        added: [...a].filter((x) => !b.has(x)).sort(),
        removed: [...b].filter((x) => !a.has(x)).sort(),
    };
}
/** 1-based line of the first occurrence of `needle` in `text`, if any. */
export function lineOf(text, needle) {
    if (!text || !needle)
        return undefined;
    const at = text.indexOf(needle);
    if (at === -1)
        return undefined;
    return text.slice(0, at).split("\n").length;
}
