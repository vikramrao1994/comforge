/**
 * Saved, active, or waiting for a restart (issue #206 R1 §3). A save writes the file; the running
 * dispatcher keeps the configuration it loaded until it restarts. Which one it runs is the
 * engine's to say (cli 0.28.0+: the revision its heartbeat names); with an older engine only the
 * save's own answer is known, and nothing is assumed beyond it. "Saved" never stands for "active".
 */
import type { RuntimeState, StatusResult } from "./types.ts";

export type Activation =
  /** No dispatcher of this application is running: the next start reads the saved file. */
  | { state: "not-running" }
  /** The running dispatcher loaded exactly the saved revision. */
  | { state: "active"; revision: string }
  /** It runs an older revision: restart (drain first) to use the saved one. */
  | { state: "restart-needed"; saved: string | null; active: string | null; paths?: string[] }
  /** Saved since it started; it takes it on between jobs if every change allows (CLI 0.28.0+). */
  | { state: "pending"; saved: string; active: string }
  /** Running, and the engine does not say which revision: unknown, never "active". */
  | { state: "unknown" };

const RUNNING = new Set(["listening", "starting", "paused", "draining", "external", "unverified"]);

export function activation(input: {
  saved: string | null;
  runtime: Pick<RuntimeState, "state"> | null;
  status: Pick<StatusResult, "heartbeat"> | null;
  /** The last save's answer in this window, if any. */
  lastSave: { restartRequired: boolean; revision: string | null } | null;
}): Activation {
  if (!input.runtime || !RUNNING.has(input.runtime.state)) return { state: "not-running" };
  const runtime = input.status?.heartbeat?.runtime ?? null;
  const active = runtime?.configRevision ?? null;
  if (runtime?.restartRequired?.length)
    return { state: "restart-needed", saved: input.saved, active, paths: runtime.restartRequired };
  if (active && input.saved)
    return active === input.saved
      ? { state: "active", revision: active }
      : { state: "pending", saved: input.saved, active };
  if (input.lastSave?.restartRequired && input.lastSave.revision === input.saved)
    return { state: "restart-needed", saved: input.saved, active: null };
  return { state: "unknown" };
}

export const ACTIVATION_TEXT: Record<
  Activation["state"],
  { text: string; tone: "ok" | "warn" | "neutral"; detail: string }
> = {
  "not-running": {
    text: "Not running",
    tone: "neutral",
    detail: "The next start uses the saved configuration.",
  },
  active: {
    text: "In use",
    tone: "ok",
    detail: "The running dispatcher uses the saved configuration.",
  },
  "restart-needed": {
    text: "Restart needed",
    tone: "warn",
    detail:
      "The running dispatcher uses an earlier configuration: what changed cannot be taken on while it runs. Drain it, then start it again; approved jobs keep what they were approved for.",
  },
  pending: {
    text: "Applying between jobs",
    tone: "neutral",
    detail:
      "Saved after the dispatcher started: it takes it on at its next moment with no job running, if every change allows; otherwise it says a restart is needed.",
  },
  unknown: {
    text: "Not reported",
    tone: "neutral",
    detail:
      "This engine does not say which configuration the running dispatcher loaded. Restart it to be sure it uses the saved one.",
  },
};
