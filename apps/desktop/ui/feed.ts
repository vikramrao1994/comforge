/**
 * Issue #208 §3: a job's activity as rows, and the rules of following them. Pure, tested as
 * truth tables (ui/test/feed.test.ts).
 *
 * Rows are the recorded events in their recorded order, one per event id, with consecutive
 * repeats summarized (a count and both times, never dropped). The actor is what the record says:
 * the dispatcher for discovery and transitions, the owner's grant for an authorization, the job's
 * recorded agent for an attempt (and the attempt's ordinal). Nothing is inferred beyond that: no
 * thought, no progress, no confidence.
 */
import { identity } from "./agents.ts";
import type { Tone } from "./model.ts";
import { eventText } from "./model.ts";
import type { DispatchEvent } from "./types.ts";

export interface Row {
  /** The first event of the row: a stable key across refreshes. */
  key: string;
  text: string;
  actor: string;
  /** The attempt's ordinal for an attempt row; null otherwise. */
  attempt: number | null;
  tone: Tone;
  /** When the last of its events was recorded, and the first (for a summarized row). */
  at: string;
  first: string;
  count: number;
  /** Where it was read from: the dispatcher's journal. */
  source: "journal";
}

const STOPPED = new Set(["failed", "blocked", "uncertain", "cancelled"]);
const toneOf = (e: DispatchEvent): Tone =>
  e.type === "transition" && e.to && STOPPED.has(e.to)
    ? e.to === "cancelled"
      ? "neutral"
      : e.to === "uncertain"
        ? "warn"
        : "error"
    : e.type === "transition" && e.to === "completed"
      ? "ok"
      : "neutral";

export function rowsOf(
  events: readonly DispatchEvent[],
  context: { agent?: string | null },
): Row[] {
  // One row per event id (a refresh may read an event again), in the recorded order.
  const unique = new Map<string, DispatchEvent>();
  for (const e of events) if (!unique.has(e.eventId)) unique.set(e.eventId, e);
  const ordered = [...unique.values()].sort(
    (a, b) => a.sequence - b.sequence || a.at.localeCompare(b.at),
  );
  const rows: Row[] = [];
  let attempts = 0;
  for (const e of ordered) {
    const text = eventText(e);
    const attempt = e.type === "attempt" ? ++attempts : null;
    const actor =
      e.type === "attempt"
        ? context.agent
          ? identity(context.agent).name
          : "Agent"
        : e.type === "authorized"
          ? "Owner's grant"
          : "Dispatcher";
    const last = rows.at(-1);
    if (
      last &&
      attempt === null &&
      last.attempt === null &&
      last.text === text &&
      last.actor === actor
    ) {
      last.count += 1;
      last.at = e.at;
      continue;
    }
    rows.push({
      key: e.eventId,
      text,
      actor,
      attempt,
      tone: toneOf(e),
      at: e.at,
      first: e.at,
      count: 1,
      source: "journal",
    });
  }
  return rows;
}

/** The newest `size` rows; how many older ones are not shown. */
export function window(rows: readonly Row[], size: number): { rows: Row[]; hidden: number } {
  const hidden = Math.max(0, rows.length - size);
  return { rows: rows.slice(hidden), hidden };
}

export interface Guide {
  /** Whether the view stays at the newest row as rows arrive. */
  following: boolean;
  /** Rows that arrived while the person was reading elsewhere. */
  unseen: number;
}
export type GuideInput =
  | { kind: "arrived"; count: number }
  | { kind: "user-scroll"; atEnd: boolean }
  | { kind: "jump" };

/**
 * The person's intent wins: the view moves to new rows only while it was already at the end. A
 * deliberate scroll (wheel, touch, keys) away from the end stops following; reaching the end
 * again, or "Jump to latest", follows again.
 */
export function guide(state: Guide, input: GuideInput): { state: Guide; scroll: boolean } {
  switch (input.kind) {
    case "arrived":
      if (input.count <= 0) return { state, scroll: false };
      return state.following
        ? { state: { following: true, unseen: 0 }, scroll: true }
        : { state: { following: false, unseen: state.unseen + input.count }, scroll: false };
    case "user-scroll":
      return input.atEnd
        ? { state: { following: true, unseen: 0 }, scroll: false }
        : { state: { following: false, unseen: state.unseen }, scroll: false };
    case "jump":
      return { state: { following: true, unseen: 0 }, scroll: true };
  }
}

/**
 * How a new row arrives: a finite halo (once, on the tokens), instantly under reduced motion, or
 * not at all on the first read after the view opened and on the read that ended a reconnect
 * (those rows are not news; one restored-status signal says the window is current again).
 */
export function arrivalMode(input: {
  firstRead: boolean;
  reconnected: boolean;
  reduced: boolean;
}): "halo" | "instant" | "none" {
  if (input.firstRead || input.reconnected) return "none";
  return input.reduced ? "instant" : "halo";
}
