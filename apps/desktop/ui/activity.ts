/**
 * What the window tells the person about, derived (pure functions, tested as tables) from the
 * engine's records and from the window's own operations. A notification is a projection: it is
 * never a second ledger, marking it read changes nothing about a job, and the words never claim
 * more than the record says ("published", "verified", "merged" only after the record shows it).
 */
import type { Route } from "./store.ts";
import type { DispatchEvent } from "./types.ts";

export type Tone = "ok" | "info" | "warn" | "error";

/** Where a notification may lead: a screen of this window, never a URL or a path. */
export type Target = Route;

export interface Activity {
  /** Stable: an engine event id, or the window's own operation id. A replay never duplicates. */
  id: string;
  at: string;
  tone: Tone;
  /** `action`: something waits for the person (its row stays in the inbox until the record changes). */
  kind: "action" | "info";
  title: string;
  detail: string | null;
  target: Target | null;
  /** Where it came from: the dispatcher's journal, or an operation in this window. */
  source: "record" | "window";
}

/** The journal states that are worth a line in the history, in words that claim only the record. */
const STATES: Record<string, { tone: Tone; kind: Activity["kind"]; title: string }> = {
  awaiting_authorization: { tone: "warn", kind: "action", title: "Approval required" },
  blocked: { tone: "error", kind: "action", title: "Blocked" },
  failed: { tone: "error", kind: "action", title: "Failed" },
  uncertain: { tone: "error", kind: "action", title: "Outcome unknown, reconcile it" },
  awaiting_input: { tone: "warn", kind: "action", title: "An agent asked a question" },
  completed: { tone: "ok", kind: "info", title: "Completed" },
  cancelled: { tone: "info", kind: "info", title: "Cancelled" },
  superseded: { tone: "info", kind: "info", title: "Superseded" },
};

const label = (e: DispatchEvent) => `${e.repository}${e.ticket ? ` · ${e.ticket}` : ""}`;

/** One journal event as history, or null when it is not one a person needs to hear about. */
export function activityOf(event: DispatchEvent): Activity | null {
  if (event.type === "transition" && event.to) {
    const s = STATES[event.to];
    if (!s) return null;
    return {
      id: event.eventId,
      at: event.at,
      tone: s.tone,
      kind: s.kind,
      title: s.title,
      detail: label(event),
      target: { name: "job", jobId: event.jobId },
      source: "record",
    };
  }
  if (event.type === "authorized")
    return {
      id: event.eventId,
      at: event.at,
      tone: "info",
      kind: "info",
      title: "Authorization applied",
      detail: label(event),
      target: { name: "job", jobId: event.jobId },
      source: "record",
    };
  return null;
}

/**
 * The events a refresh read for the first time, as history. The first read after the window
 * opens is a backfill: kept in the history, already read, and never a toast or a sound, so a
 * restart does not replay a flood of old news.
 */
export function newActivity(
  known: ReadonlySet<string>,
  page: readonly DispatchEvent[],
): Activity[] {
  const out: Activity[] = [];
  for (const e of page) {
    if (known.has(e.eventId)) continue;
    const a = activityOf(e);
    if (a) out.push(a);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/**
 * Toasts for news, coalesced: several jobs that need approval in one refresh are one toast, not
 * an alert storm. Only actions and failures are toasts; a completion is history only.
 */
export function toastsFor(
  fresh: readonly Activity[],
): { key: string; tone: Tone; title: string; detail: string | null; target: Target | null }[] {
  const groups = new Map<string, Activity[]>();
  for (const a of fresh) {
    if (a.kind !== "action") continue;
    const list = groups.get(a.title) ?? [];
    list.push(a);
    groups.set(a.title, list);
  }
  return [...groups.entries()].map(([title, list]) => {
    const first = list[0] as Activity;
    return list.length === 1
      ? {
          key: `record:${title}`,
          tone: first.tone,
          title,
          detail: first.detail,
          target: first.target,
        }
      : {
          key: `record:${title}`,
          tone: first.tone,
          title: `${title} · ${list.length} jobs`,
          detail: "Open the inbox to see them.",
          target: { name: "inbox" },
        };
  });
}

/** The bounded history: newest first, one entry per id, at most `keep`. */
export function mergeActivity(
  known: readonly Activity[],
  fresh: readonly Activity[],
  keep = 100,
): Activity[] {
  const seen = new Set<string>();
  const out: Activity[] = [];
  for (const a of [...fresh, ...known]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).slice(0, keep);
}

export type ActivityFilter = "all" | "action" | "unread";

export function filterActivity(
  list: readonly Activity[],
  filter: ActivityFilter,
  read: ReadonlySet<string>,
): Activity[] {
  if (filter === "action") return list.filter((a) => a.kind === "action");
  if (filter === "unread") return list.filter((a) => !read.has(a.id));
  return [...list];
}
