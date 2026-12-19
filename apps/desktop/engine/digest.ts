/** The sha256 of a text or bytes, as lower-case hex: revisions and digests of the engine. */
import { createHash } from "node:crypto";

export const revisionOf = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
