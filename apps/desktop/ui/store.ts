/**
 * Shared client state. Everything here is a cache of what the native side last reported: the
 * engine's records stay authoritative, and a failed refresh marks the view stale instead of
 * keeping an old answer looking current.
 */
import { defineStore } from "pinia";
import { type Bridge, isNativeError, type Json, type NativeError } from "./bridge.ts";
import { attention, gaps, mergeEvents } from "./model.ts";
import type {
  Bootstrap,
  ConfigRead,
  DispatchEvent,
  EventsPage,
  RuntimeState,
  StatusResult,
  UpdateState,
} from "./types.ts";

export type RouteName =
  | "inbox"
  | "jobs"
  | "job"
  | "approval"
  | "repositories"
  | "repository"
  | "setup"
  | "settings";
export interface Route {
  name: RouteName;
  jobId?: string;
  repositoryKey?: string;
  handle?: string;
}

export const POLL_MS = 4000;

let bridge: Bridge | null = null;
/** Installed once at start (the native bridge) or by a test (a fake). */
export const useBridge = (next?: Bridge): Bridge => {
  if (next) bridge = next;
  if (!bridge) throw new Error("the native bridge is not installed");
  return bridge;
};

export const useDispatcher = defineStore("dispatcher", {
  state: () => ({
    boot: null as Bootstrap | null,
    runtime: null as RuntimeState | null,
    status: null as StatusResult | null,
    config: null as ConfigRead | null,
    /** What the native side knows about application updates; read with every refresh. */
    update: null as UpdateState | null,
    events: [] as DispatchEvent[],
    cursor: null as string | null,
    /** The last refresh failed: what is shown may be out of date, and the header says so. */
    stale: false,
    lastRefreshed: null as string | null,
    lastError: null as NativeError | null,
    notice: null as string | null,
    /** Controls whose answer never arrived: unknown until a refresh shows the job's real state. */
    uncertain: {} as Record<string, string>,
    route: { name: "inbox" } as Route,
    timer: null as ReturnType<typeof setInterval> | null,
    refreshing: false,
    announced: [] as string[],
    busy: null as string | null,
  }),
  getters: {
    jobs: (s) => s.status?.jobs ?? [],
    attention(): ReturnType<typeof attention> {
      return attention(this.jobs);
    },
    configured: (s) => Boolean(s.config?.config),
    eventGaps: (s) => gaps(s.events),
    job: (s) => (id: string) => s.status?.jobs.find((j) => j.jobId === id) ?? null,
  },
  actions: {
    go(route: Route) {
      this.route = route;
      this.lastError = null;
      this.notice = null;
    },
    fail(error: unknown) {
      if (isNativeError(error)) {
        // Declining a native confirmation is a decision, not an error.
        if (error.code !== "cancelled") this.lastError = error;
        return error;
      }
      const wrapped = { code: "unexpected", message: String(error), detail: {} };
      this.lastError = wrapped;
      return wrapped;
    },
    async init() {
      const b = useBridge();
      this.boot = await b.bootstrap();
      await this.refresh();
      if (!this.configured) this.route = { name: "setup" };
      else if (this.boot.focusJob) this.route = { name: "job", jobId: this.boot.focusJob };
    },
    /** Reads the update state. A failure keeps what was shown: updates never block the rest. */
    async refreshUpdate() {
      try {
        this.update = await useBridge().updateState();
      } catch {
        // Nothing to do: the panel keeps its last state.
      }
    },
    async loadConfig() {
      this.config = await useBridge().read<ConfigRead>("configRead");
      return this.config;
    },
    /** One refresh: runtime, queue, then only the events after the cursor. Never overlapping. */
    async refresh() {
      if (this.refreshing) return;
      this.refreshing = true;
      const b = useBridge();
      try {
        void this.refreshUpdate();
        this.runtime = await b.runtimeState();
        if (this.runtime.focusJob) this.route = { name: "job", jobId: this.runtime.focusJob };
        await this.loadConfig();
        if (this.configured) {
          this.status = await b.read<StatusResult>("status");
          await this.pullEvents();
          this.settleUncertain();
          void this.announce();
        }
        this.stale = false;
        this.lastRefreshed = new Date().toISOString();
      } catch {
        // Keep what was shown, and say it may be old. A stale snapshot never reads as "stopped".
        this.stale = true;
      } finally {
        this.refreshing = false;
      }
    },
    async pullEvents() {
      const b = useBridge();
      for (let page = 0; page < 5; page += 1) {
        const params: Json = { limit: 200, ...(this.cursor ? { since: this.cursor } : {}) };
        const result = await b.read<EventsPage>("events", params);
        this.events = mergeEvents(this.events, result.events);
        if (result.nextCursor) this.cursor = result.nextCursor;
        if (!result.more) break;
      }
    },
    /** Forgets the cursor and reads the journal again: the recovery for a detected gap. */
    async replayEvents() {
      this.cursor = null;
      this.events = [];
      await this.pullEvents();
    },
    settleUncertain() {
      for (const [jobId, at] of Object.entries(this.uncertain)) {
        const job = this.job(jobId);
        if (!job || job.updatedAt > at) delete this.uncertain[jobId];
      }
    },
    /** Asks the native side to notify; it decides (opt-in, once, redacted). */
    async announce() {
      for (const item of this.attention) {
        const key = `${item.job.jobId}:${item.category}:${item.job.updatedAt}`;
        if (this.announced.includes(key)) continue;
        this.announced.push(key);
        try {
          await useBridge().notifyAttention(item.job.jobId, item.category);
        } catch {
          // A notification that could not be shown changes nothing about the job.
        }
      }
      this.announced = this.announced.slice(-500);
    },
    /** One control, sent once. A lost answer is recorded as unknown, never repeated. */
    async control(action: string, params: Json): Promise<Json | null> {
      this.busy = action;
      this.lastError = null;
      try {
        const done = await useBridge().control(action, params);
        await this.refresh();
        return done.result;
      } catch (error) {
        const e = this.fail(error);
        if (
          (e.code === "engine-timeout" || e.code === "engine-lost") &&
          typeof params.jobId === "string"
        )
          this.uncertain[params.jobId] = new Date().toISOString();
        await this.refresh();
        return null;
      } finally {
        this.busy = null;
      }
    },
    async run<T>(label: string, work: () => Promise<T>): Promise<T | null> {
      this.busy = label;
      this.lastError = null;
      try {
        return await work();
      } catch (error) {
        this.fail(error);
        return null;
      } finally {
        this.busy = null;
        await this.refresh();
      }
    },
    startPolling() {
      this.stopPolling();
      this.timer = setInterval(() => {
        if (typeof document === "undefined" || document.visibilityState !== "hidden")
          void this.refresh();
      }, POLL_MS);
    },
    stopPolling() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    },
  },
});
