/**
 * The desktop engine protocol: newline-delimited JSON between the native shell and the bundled
 * engine process. One request per line on stdin, one response per line on stdout, diagnostics on
 * stderr only. Nothing here decides anything about a job: every method is one operation of the
 * pinned `comforge dispatch` contract, named in the route table (`routes.ts`).
 */
import { z } from "zod";

export const PROTOCOL = "comforge-desktop-engine/v1";

/** A request line longer than this is refused before it is parsed. */
export const MAX_REQUEST_BYTES = 256 * 1024;
/** A response larger than this is replaced by a `response-too-large` error. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export const ENGINE_ERRORS = [
  "protocol-invalid",
  "request-too-large",
  "response-too-large",
  "method-unknown",
  "params-invalid",
  "engine-failed",
] as const;
export type EngineErrorCode = (typeof ENGINE_ERRORS)[number];

const id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const RequestSchema = z.strictObject({
  id,
  method: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()).default({}),
});
export type EngineRequest = z.infer<typeof RequestSchema>;

export interface EngineFailure {
  /** A code of this protocol (`ENGINE_ERRORS`) or the pinned CLI's own error code, unchanged. */
  code: string;
  message: string;
  detail: Record<string, unknown>;
  /** The pinned CLI's exit class when the refusal came from it: 1 refused, 2 usage, 3 failed, 4 incomplete. */
  exit?: number;
}

export type EngineResponse =
  | { id: string; ok: true; result: Record<string, unknown>; exit: number }
  | { id: string | null; ok: false; error: EngineFailure };

export interface Hello {
  type: "hello";
  protocol: typeof PROTOCOL;
  versions: { desktop: string; cli: string; dispatch: string; runtime: string };
  methods: string[];
  platform: { os: string; arch: string };
}

/** What the runtime child (`watch`) writes: lifecycle facts of the process, never job decisions. */
export type RuntimeLine =
  | { type: "runtime"; protocol: typeof PROTOCOL; event: "starting"; pid: number; at: string }
  | { type: "runtime"; protocol: typeof PROTOCOL; event: "draining" | "cancelling"; at: string }
  | {
      type: "runtime";
      protocol: typeof PROTOCOL;
      event: "exited";
      at: string;
      ok: boolean;
      cycles?: number;
      mode?: string;
      error?: EngineFailure;
    };

// ── Identifiers every route validates before anything reaches the CLI ────────────────────────

export const jobId = z.string().regex(/^job-[0-9a-f]{32}$/);
export const requestId = z.string().regex(/^req-[0-9a-f]{32}$/);
export const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const head = z.string().regex(/^[0-9a-f]{40}$/);
export const repositoryName = z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/);
/**
 * A repository as the dispatch configuration names it: the key of `repositories` (issue #206).
 * Never a GitHub `owner/name`: the engine looks the key up and refuses anything else, and a key
 * has no slash, so a name cannot be mistaken for one.
 */
export const repositoryKey = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const agentId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const cursor = z
  .string()
  .max(200)
  .regex(/^[0-9TZ:.|a-z-]+$/);
