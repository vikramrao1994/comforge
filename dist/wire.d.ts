/** What any engine's answer is made of. Both protocols read it with these, and refuse the rest. */
import { z } from "zod";
export declare const Count: z.ZodNumber;
/** Characters that a terminal obeys are refused before anything is shown. */
export declare const Text: z.ZodString;
/** A name of a model, an invariant, a guard, an engine or a namespace. */
export declare const Name: z.ZodString;
export declare const Line: z.ZodString;
/** Whether every name and text in a JSON value is plain. */
export declare const allPlain: (v: unknown) => boolean;
/** Where and why something does not have its form, in one line. It may quote names of an untrusted text. */
export declare function firstIssue(error: unknown): string;
