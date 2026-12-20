/**
 * The window's one feedback service: transient toasts and the activity history. Every screen
 * reports through it, so placement, words, durations, live regions and deduplication have one
 * owner. Presentation only: what a toast says comes from a typed result or an engine record, and
 * a toast is never the only sign of a failure or of a decision the person must take (that is the
 * screen's banner, the inbox row or the field's error).
 *
 * This file owns the toasts' dismissal timers and clears each one it sets (ui/test/design.test.ts).
 */
import { defineStore } from "pinia";
import {
  type Activity,
  type ActivityFilter,
  filterActivity,
  mergeActivity,
  type Target,
  type Tone,
} from "./activity.ts";

export interface Toast {
  id: string;
  /** Same key, same toast: a repeat updates it and counts, instead of stacking. */
  key: string;
  /** An operation's toast is replaced in place by its outcome (pending → published). */
  op: string | null;
  tone: Tone;
  title: string;
  detail: string | null;
  action: { label: string; target: Target } | null;
  /** Repeats coalesced into this toast. */
  count: number;
  /** Stays until dismissed: errors, and anything the person must act on. */
  sticky: boolean;
  /** Indeterminate work in flight: says so, never a made-up percentage. */
  pending: boolean;
}

export interface ToastInput {
  key?: string;
  op?: string;
  tone: Tone;
  title: string;
  detail?: string | null;
  action?: { label: string; target: Target } | null;
  sticky?: boolean;
  pending?: boolean;
}

/** At most this many toasts at once; the oldest transient one gives way. */
export const MAX_TOASTS = 3;
/** Noncritical notices only; an error never times out. */
export const DURATION: Record<Tone, number | null> = {
  ok: 5000,
  info: 5000,
  warn: 8000,
  error: null,
};
const READ_KEY = "comforge.desktop.activity-read.v1";
const MAX_READ = 300;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let counter = 0;

function loadRead(): string[] {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(READ_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(-MAX_READ)
      : [];
  } catch {
    return [];
  }
}

export const useFeedback = defineStore("feedback", {
  state: () => ({
    toasts: [] as Toast[],
    activity: [] as Activity[],
    /** Ids the person has read: a local UI preference, ids only, bounded. */
    read: loadRead(),
    panelOpen: false,
    filter: "all" as ActivityFilter,
  }),
  getters: {
    readSet: (s) => new Set(s.read),
    unread(): number {
      return this.activity.filter((a) => !this.readSet.has(a.id)).length;
    },
    visible(): Activity[] {
      return filterActivity(this.activity, this.filter, this.readSet);
    },
  },
  actions: {
    /** Shows a toast, or updates the one with the same operation or key. Returns its id. */
    notify(input: ToastInput): string {
      const sticky = input.sticky ?? (DURATION[input.tone] === null || input.pending === true);
      const base = {
        key: input.key ?? input.op ?? `${input.tone}:${input.title}`,
        op: input.op ?? null,
        tone: input.tone,
        title: input.title,
        detail: input.detail ?? null,
        action: input.action ?? null,
        sticky,
        pending: input.pending ?? false,
      };
      const same = this.toasts.find(
        (t) => (base.op !== null && t.op === base.op) || t.key === base.key,
      );
      if (same) {
        const repeat = same.op === null || same.op !== base.op ? same.count + 1 : same.count;
        Object.assign(same, base, { count: repeat });
        this.schedule(same);
        return same.id;
      }
      counter += 1;
      const toast: Toast = { id: `toast-${counter}`, count: 1, ...base };
      this.toasts.push(toast);
      while (this.toasts.length > MAX_TOASTS) {
        const drop = this.toasts.find((t) => !t.sticky) ?? (this.toasts[0] as Toast);
        this.dismiss(drop.id);
      }
      this.schedule(toast);
      return toast.id;
    },
    schedule(toast: Toast) {
      this.clearTimer(toast.id);
      const ms = DURATION[toast.tone];
      if (toast.sticky || ms === null) return;
      timers.set(
        toast.id,
        setTimeout(() => this.dismiss(toast.id), ms),
      );
    },
    clearTimer(id: string) {
      const t = timers.get(id);
      if (t !== undefined) clearTimeout(t);
      timers.delete(id);
    },
    /** Hover or focus on a toast holds it: nobody loses a message they are reading. */
    hold(id: string) {
      this.clearTimer(id);
    },
    release(id: string) {
      const toast = this.toasts.find((t) => t.id === id);
      if (toast) this.schedule(toast);
    },
    dismiss(id: string) {
      this.clearTimer(id);
      this.toasts = this.toasts.filter((t) => t.id !== id);
    },
    clearToasts() {
      for (const id of timers.keys()) this.clearTimer(id);
      this.toasts = [];
    },
    /** Adds history. `backfill`: already read (what the window found when it opened). */
    record(fresh: Activity[], options: { backfill?: boolean } = {}) {
      if (fresh.length === 0) return;
      this.activity = mergeActivity(this.activity, fresh);
      if (options.backfill) this.markRead(fresh.map((a) => a.id));
    },
    markRead(ids: string[]) {
      const next = [...new Set([...this.read, ...ids])].slice(-MAX_READ);
      this.read = next;
      try {
        localStorage.setItem(READ_KEY, JSON.stringify(next));
      } catch {
        // A read mark that cannot be kept is lost at the next start; nothing else depends on it.
      }
    },
    markAllRead() {
      this.markRead(this.activity.map((a) => a.id));
    },
  },
});
