/** What any engine's answer is made of. Both protocols read it with these, and refuse the rest. */
import { z } from "zod";
export const Count = z.number().int().min(0);
/** Characters that a terminal obeys are refused before anything is shown. */
export const Text = z
    .string()
    .max(4096)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
    .regex(/^[^\u0000-\u0008\u000b-\u001f\u007f]*$/);
/** A name of a model, an invariant, a guard, an engine or a namespace. */
export const Name = z
    .string()
    .max(60)
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
/** One line that shows as what it is: nothing in it can draw another line, or turn its order around. */
const UNPLAIN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
export const Line = z
    .string()
    .max(2000)
    .refine((s) => !UNPLAIN.test(s), "one line of plain text");
/** Whether every name and text in a JSON value is plain. */
export const allPlain = (v) => typeof v === "string"
    ? !UNPLAIN.test(v)
    : v === null ||
        typeof v !== "object" ||
        Object.entries(v).every(([k, x]) => allPlain(k) && allPlain(x));
/** Where and why something does not have its form, in one line. It may quote names of an untrusted text. */
export function firstIssue(error) {
    const [first] = error instanceof z.ZodError ? error.issues : [];
    const words = first
        ? `${first.path.join(".") || "the whole"}: ${first.message}`
        : error instanceof Error
            ? error.message
            : String(error);
    return words.replace(new RegExp(UNPLAIN, "gu"), " ").slice(0, 300);
}
