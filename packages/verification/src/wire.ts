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
