/**
 * Shared client state. Everything here is a cache of what the native side last reported: the
 * engine's records stay authoritative, and a failed refresh marks the view stale instead of
 * keeping an old answer looking current.
 */
import { defineStore } from "pinia";
import { markRaw, toRaw } from "vue";
import { newActivity, toastsFor } from "./activity.ts";
import { type Bridge, type Change, isNativeError, type Json, type NativeError } from "./bridge.ts";
import { nextDeadline } from "./deadline.ts";
import { useFeedback } from "./feedback.ts";
import { gaps, mergeEvents } from "./model.ts";
import { hush, readBegins, readEnded } from "./motion.ts";
import { inbox, type JobFilter } from "./presentation.ts";
import { shareRuntime, shareStatus } from "./share.ts";
import type {
  Bootstrap,
  ConfigRead,
  DispatchEvent,
  EventsPage,
  Onboarding,
  RepositoryHandle,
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
  | "settings"
  | "new"
  | "knowledge"
  | "health"
  | "onboarding"
  | "workflows";
export interface Route {
  name: RouteName;
  jobId?: string;
  repositoryKey?: string;
  handle?: string;
  /** Knowledge: the words to search for when the screen opens (from the command palette). */
  query?: string;
}

export const POLL_MS = 4000;
/**
 * Issue #211: while the native side says when the record changes, the window reads then, and also
 * this often whatever is said: for what only time changes (a heartbeat that grew late) and as the
 * answer to a signal that was lost. Without those signals it reads every POLL_MS, as it did.
 */
export const RECONCILE_MS = 30_000;
/** An event may be recorded a moment after a later one was read: this much is read again. */
export const OVERLAP_MS = 5000;
/** How much of the journal the window holds (`mergeEvents`); the engine keeps 100 of each job. */
const HELD_EVENTS = 500;
const PAGE = 200;
const PAGES = 5;
/**
 * The configuration and the update state change rarely and never on their own between two
 * refreshes of the queue: the window reads them at start, after its own writes, when a screen asks,
 * and otherwise at most this often (issue #201: every read waits behind the engine's slower ones).
 */
export const SLOW_READ_MS = 60_000;
/** A repository's description (the engine's offline doctor, ~0.5 s each) is fresh this long. */
export const REPOSITORY_FRESH_MS = 60_000;
/**
 * Issue #214: a refresh with no answer for this long shows what is on screen as out of date; after
 * the second bound (longer than the native side's own limits for its reads) its answer is taken as
 * lost and the next refresh starts. Before, one lost answer stopped every later refresh for good.
 */
/** Issue #223: an engine that has not answered its first question for this long is said to be slow. */
export const SLOW_START_MS = 4_000;
export const LATE_MS = 15_000;
export const LOST_MS = 150_000;

/** One configured repository as last read: kept across screens, shown at once with its age. */
export interface RepositoryEntry {
  key: string;
  name: string;
  handle: RepositoryHandle | null;
  onboarding: Onboarding | null;
  problem: string | null;
  /** When the description was read (ms since the epoch); null: never. */
  readAt: number | null;
  checking: boolean;
  /** The checkout the configuration routed when this was read. */
  checkout: string;
  /** Asked for again while a read ran: read once more after it. */
  again: boolean;
}

/** Whether two reads say the same thing: an unchanged answer is not assigned, so nothing recomputes. */
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The jobs whose events are read first; at most a hundred each. */
const NEWEST_JOBS = PAGES;
/** A cursor a moment before `cursor`, which begins with an event's time. */
const overlapped = (cursor: string) => {
  const at = Date.parse(cursor.slice(0, cursor.indexOf("|")));
  return Number.isNaN(at) ? cursor : `${new Date(at - OVERLAP_MS).toISOString()}|`;
};
/** The window is looked at again: what is on screen may be from before it was hidden. */
const seenAgain = () => {
  if (document.visibilityState !== "hidden") void useDispatcher().refresh();
};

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
    /** When the configuration and the update state were last read (ms since the epoch). */
    configReadAt: 0,
    updateReadAt: 0,
    /** A write may have changed the configuration: the next refresh reads it. */
    configDirty: false,
    /** Configured repositories as last described, by configuration key. */
    repositories: {} as Record<string, RepositoryEntry>,
    timer: null as ReturnType<typeof setInterval> | null,
    /** Whether this window has had its first answer; a window drawn again asks again. */
    begun: false,
    refreshing: false,
    /** When the running refresh began (ms since the epoch): which one is running, and for how long. */
    refreshBegan: 0,
    /** Controls sent and not answered yet, by job (issue #214): after a reload, their outcome is unknown. */
    sending: {} as Record<string, string>,
    /** When the last refresh ended, and how long it took: reading never takes more than half the time. */
    refreshEnded: 0,
    refreshCost: 0,
    /** The record changed while a refresh was reading: read again after it. */
    changedSince: false,
    nudge: null as ReturnType<typeof setTimeout> | null,
    /** The one wait for the next recorded expiry (issue #223): shown then, not at the next read. */
    deadline: null as ReturnType<typeof setTimeout> | null,
    /** The first answer is late. */
    slowStart: false,
    /** The journal had more than one refresh reads: the next one goes on from the cursor itself. */
    moreEvents: false,
    /** Events taken within the last OVERLAP_MS before the cursor, with their times. */
    taken: markRaw(new Map<string, string>()),
    /** The time as of the last tick, for what is shown as expired. */
    clock: 0,
    /** A refresh was asked for while one was reading: read once more after it, never in parallel. */
    again: false,
    /** The jobs list's filter, kept when a job is opened and the person comes back. */
    jobFilter: { scope: "open", query: "" } as JobFilter,
    /** The job whose row was opened from a list: focus returns to it on the way back. */
    returnTo: null as string | null,
    /** The job looked at alone, where the overview shows one at a time (issue #223, R1). */
    focusJob: null as string | null,
    /** The list a job or an approval was opened from, for its Back. */
    back: "jobs" as RouteName,
    /** Scroll positions of the screens left, by view key, restored on the way back. */
    scroll: {} as Record<string, number>,
    /**
     * Issue #208: answers being written, by `jobId:requestId`: kept when the person moves to another
     * job and back, never sent on their own, and never offered to another request. In this
     * session only (session.ts keeps them across a reload of the interface).
     */
    drafts: {} as Record<string, string>,
    /** Issue #208: the inspector tab last open on each job, kept across visits. */
    jobTabs: {} as Record<string, string>,
    announced: [] as string[],
    busy: null as string | null,
    /** Whether the journal was read once since the window opened (the first read is a backfill). */
    journalRead: false,
    /** The runtime state last seen, to tell a transition from a repeat. */
    lastRuntime: null as string | null,
  }),
  getters: {
    jobs: (s) => s.status?.jobs ?? [],
    /** What needs the person, one row per job, most urgent first (presentation.ts). */
    inbox(): ReturnType<typeof inbox> {
      return inbox(this.jobs);
    },
    configured: (s) => Boolean(s.config?.config),
    eventGaps: (s) => gaps(s.events),
    job: (s) => (id: string) => s.status?.jobs.find((j) => j.jobId === id) ?? null,
  },
  actions: {
    go(route: Route) {
      const fromList = ["inbox", "jobs"].includes(this.route.name);
      if (fromList && route.jobId) {
        this.returnTo = route.jobId;
        this.back = this.route.name;
      } else if (
        route.name !== "job" &&
        route.name !== "approval" &&
        !["inbox", "jobs"].includes(route.name)
      )
        this.returnTo = null;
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
    /**
     * Issue #214: before the window is drawn again: what was read is dropped and read anew (it may be
     * why the drawing failed). What the person wrote and where they were stays.
     */
    forgetReads() {
      Object.assign(this, { boot: null, runtime: null, status: null, config: null, update: null });
      Object.assign(this, { events: [], cursor: null, repositories: {}, journalRead: false });
      Object.assign(this, { lastError: null, refreshing: false, refreshBegan: 0, again: false });
      Object.assign(this, { changedSince: false, moreEvents: false, refreshEnded: 0 });
      this.taken.clear();
    },
    /** The first read of all. A failure is shown, and the next refresh tries again. */
    async init() {
      this.begun = false;
      const slow = setTimeout(() => {
        this.slowStart = !this.begun;
      }, SLOW_START_MS);
      try {
        await this.refresh();
      } finally {
        clearTimeout(slow);
        this.slowStart = false;
      }
    },
    async begin() {
      // Asked for together: the engine answers in order, and neither needs the other's answer.
      const config = this.loadConfig();
      config.catch(() => {});
      const boot = await useBridge().bootstrap();
      this.boot = boot;
      // The last run stopped on a panic: said once, with the sanitized record in Settings › Advanced.
      if (this.boot.lastCrash)
        useFeedback().notify({
          key: "last-crash",
          tone: "warn",
          title: "The last run stopped unexpectedly",
          detail:
            "What it recorded (a category, never a message or your data) is in Settings › Advanced.",
          action: { label: "Open", target: { name: "settings", query: "advanced" } },
        });
      await config;
      // Without a dispatcher the overview has nothing to say; a screen the person was on, before a reload,
      // stays. The shell opens the last folder instead, if there is one (workspaceStore.ts).
      if (!this.configured) {
        if (this.route.name === "inbox") this.route = { name: "setup" };
      } else if (boot.focusJob) this.route = { name: "job", jobId: boot.focusJob };
      this.begun = true;
    },
    /** Reads the update state. A failure keeps what was shown: updates never block the rest. */
    async refreshUpdate() {
      try {
        this.updateReadAt = Date.now();
        const next = await useBridge().updateState();
        if (!same(next, this.update)) this.update = next;
      } catch {
        // Nothing to do: the panel keeps its last state.
      }
    },
    async loadConfig() {
      this.configReadAt = Date.now();
      this.configDirty = false;
      try {
        const next = await useBridge().read<ConfigRead>("configRead");
        if (!same(next, this.config)) this.config = next;
        return next;
      } catch (error) {
        // Not read: the next refresh reads it again, so a write's effect is never missed.
        this.configDirty = true;
        throw error;
      }
    },
    /**
     * Describes the configured repositories: what was read before is shown at once; an entry is
     * read again only when it is older than REPOSITORY_FRESH_MS or `force` asks, one repository at
     * a time, so the engine answers the queue's refreshes between two of them.
     */
    async describeRepositories(force = false) {
      const entries = Object.entries(this.config?.config?.repositories ?? {});
      for (const key of Object.keys(this.repositories))
        if (!entries.some(([k]) => k === key)) delete this.repositories[key];
      for (const [key, entry] of entries) {
        this.repositories[key] ??= {
          key,
          name: entry.repository,
          handle: null,
          onboarding: null,
          problem: null,
          readAt: null,
          checking: false,
          checkout: entry.checkout,
          again: false,
        };
        const row = this.repositories[key] as RepositoryEntry;
        row.name = entry.repository;
        // The key now routes another checkout: what was read is about another folder.
        if (row.checkout !== entry.checkout) {
          Object.assign(row, {
            checkout: entry.checkout,
            handle: null,
            onboarding: null,
            problem: null,
            readAt: null,
          });
        }
        // Asked again while a read runs (Refresh, a write): read once more after it, never in parallel.
        if (row.checking) {
          if (force) row.again = true;
          continue;
        }
        if (!force && row.readAt !== null && Date.now() - row.readAt < REPOSITORY_FRESH_MS)
          continue;
        do {
          row.again = false;
          await this.describeOne(row, key);
        } while (row.again);
      }
    },
    /** One repository's offline description, with its time. */
    async describeOne(row: RepositoryEntry, key: string) {
      const b = useBridge();
      row.checking = true;
      try {
        row.handle = await b.repositoryOpen(key);
        // Offline and read-only: nothing in the repository is run, installed or changed.
        const doctor = await b.repositoryRead<{ onboarding: Onboarding }>(
          row.handle.handle,
          "repositoryDoctor",
          { offline: true },
        );
        if (!same(doctor.onboarding, row.onboarding)) row.onboarding = doctor.onboarding;
        row.problem = null;
      } catch (error) {
        row.problem = (error as { message?: string }).message ?? "could not be read";
      } finally {
        row.readAt = Date.now();
        row.checking = false;
      }
    },

    /**
     * One refresh: runtime, queue, then only the events after the cursor. Never overlapping: a
     * refresh asked for during another (a control's, while the timer's reads) is not dropped, it
     * reads once more when the first ends, so a control's outcome is never shown a poll late.
     */
    async refresh() {
      const now = Date.now();
      if (this.refreshing) {
        if (now - this.refreshBegan >= LATE_MS) this.stale = true;
        if (now - this.refreshBegan < LOST_MS) {
          this.again = true;
          return;
        }
      }
      this.refreshing = true;
      this.refreshBegan = now;
      // This read answers what was said until now. A read put off while the window was hidden must
      // not hold back what is said once it is seen again.
      if (this.nudge) clearTimeout(this.nudge);
      this.nudge = null;
      this.changedSince = false;
      try {
        do {
          this.again = false;
          await this.readOnce();
        } while (this.again && this.refreshBegan === now);
      } finally {
        // A refresh taken as lost that ends after all does not end the one that replaced it.
        if (this.refreshBegan === now) {
          this.refreshing = false;
          this.refreshEnded = Date.now();
          this.refreshCost = this.refreshEnded - now;
          // After a failed read the next tick tries again, never at once: it may fail for long.
          if (!this.stale && (this.changedSince || this.moreEvents)) this.readSoon();
        }
      }
    },
    /**
     * The native side said that the record changed. A heartbeat alone changes nothing that is shown
     * while the last one read is not late.
     */
    changed(change: Change) {
      if (!this.timer) return;
      if (change === "heartbeat" && this.runtime?.heartbeat?.stale === false) return;
      if (this.refreshing) this.changedSince = true;
      else this.readSoon();
    },
    /**
     * One refresh for all that changed until it starts: at once when the window rested, and after
     * a pause as long as the last refresh when changes keep coming, so a burst never keeps the
     * engine from the person's own requests. A window nobody sees reads for its notifications only,
     * no more often than it polled.
     */
    readSoon() {
      // Nobody reads on a clock any more (the shell went away): nor on a signal.
      if (this.nudge || !this.timer) return;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      const pause = hidden ? POLL_MS : Math.min(POLL_MS, this.refreshCost);
      this.nudge = setTimeout(
        () => {
          this.nudge = null;
          this.changedSince = false;
          void this.refresh();
        },
        Math.max(0, this.refreshEnded + pause - Date.now()),
      );
    },
    async readOnce() {
      const b = useBridge();
      const began = this.refreshBegan;
      try {
        if (!this.begun) await this.begin();
        // What this read brings is news again, unless the window is still quiet (motion.ts).
        readBegins();
        const now = Date.now();
        // The update state is read with every refresh while Settings shows it or an operation runs.
        const updateLive =
          this.route.name === "settings" ||
          ["checking", "downloading", "installing"].includes(this.update?.status ?? "");
        if (updateLive || now - this.updateReadAt >= SLOW_READ_MS) void this.refreshUpdate();
        const { record, ...state } = await b.runtimeState();
        const runtime = shareRuntime(toRaw(this.runtime), state);
        if (runtime !== toRaw(this.runtime)) this.runtime = runtime;
        this.observeRuntime(String(runtime.state));
        if (runtime.focusJob) this.route = { name: "job", jobId: runtime.focusJob };
        if (!this.config || this.configDirty || now - this.configReadAt >= SLOW_READ_MS)
          await this.loadConfig();
        if (this.configured) {
          // The queue comes with the runtime's state; where it could not be read, its refusal does not.
          const read = record ?? (await b.read<StatusResult>("status"));
          if (this.refreshBegan !== began) return;
          // The first read that works after one that failed brings back what was already true:
          // nothing of it is a change, and nothing moves for it.
          if (this.stale) hush();
          const status = shareStatus(toRaw(this.status), read);
          if (status !== toRaw(this.status)) this.status = status;
          await this.pullEvents();
          this.settleUncertain();
          void this.announce();
        }
        this.stale = false;
        this.lastRefreshed = new Date().toISOString();
        readEnded();
        this.awaitDeadline();
      } catch (error) {
        // Keep what was shown, and say it may be old. A stale snapshot never reads as "stopped".
        this.stale = true;
        // Nothing was ever shown: the reason is said, not only that it is old (issue #214).
        if (!this.begun) this.fail(error);
      }
    },
    /**
     * An approval or a question ends at a recorded time, and nothing is written then: the window looks
     * at the clock at that moment and reads once. One timer, set anew by each read; what has ended is
     * the engine's to refuse, whatever this shows.
     */
    awaitDeadline() {
      if (this.deadline) clearTimeout(this.deadline);
      this.deadline = null;
      const wait = nextDeadline(this.jobs, Date.now());
      if (wait === null || !this.timer) return;
      this.deadline = setTimeout(() => {
        this.deadline = null;
        this.clock = Date.now();
        void this.refresh();
      }, wait);
    },
    async pullEvents() {
      if (this.cursor === null) await this.newestEvents();
      else await this.laterEvents();
    },
    async eventPage(since: string | null, limit: number): Promise<EventsPage> {
      const params: Json = { limit, ...(since ? { since } : {}) };
      return await useBridge().read<EventsPage>("events", params);
    },
    /**
     * Takes what was read and, only with it, moves the cursor to where the reading came: a page that
     * failed is read again and no event before the cursor was ever left out. What was taken a
     * moment ago and is read again (`overlapped`) is neither merged nor news a second time.
     */
    take(read: readonly DispatchEvent[], reached: string | null) {
      const known = new Set(this.events.map((e) => e.eventId));
      const taken = toRaw(this.taken);
      const fresh = read.filter((e) => !taken.has(e.eventId));
      const held = mergeEvents(toRaw(this.events), fresh, HELD_EVENTS);
      if (held !== toRaw(this.events)) this.events = held;
      if (reached && (this.cursor === null || reached > this.cursor)) this.cursor = reached;
      const from = this.cursor === null ? "" : overlapped(this.cursor);
      for (const e of fresh) taken.set(e.eventId, e.at);
      for (const [id, at] of taken) if (`${at}|` < from) taken.delete(id);
      this.observe(known, fresh);
    },
    /**
     * What was recorded since the last read, with a moment before the cursor: a job's event can be
     * recorded after a later one of another job. At most PAGES pages; the next refresh goes on.
     */
    async laterEvents() {
      const from = this.cursor as string;
      let since: string | null = this.moreEvents ? from : overlapped(from);
      let more = true;
      const read: DispatchEvent[] = [];
      try {
        for (let n = 0; n < PAGES && more; n += 1) {
          const page = await this.eventPage(since, PAGE);
          read.push(...page.events);
          since = page.nextCursor;
          more = page.more;
        }
      } finally {
        // Also when a page failed: the pages before it are whole, and the next refresh goes on.
        this.take(read, since);
        this.moreEvents = more && since !== null && since >= from;
      }
    },
    /**
     * The newest of the journal, as much as the window holds, however long it is: from the last
     * changed jobs, then from twice as many while that is too little. A look further back counts
     * only when it reached what was read before it, so no hole is ever left between the two. When a
     * page fails nothing is taken, and the next refresh begins again.
     */
    async newestEvents() {
      const read = new Map<string, DispatchEvent>();
      let floor: string | null = null;
      let reached: string | null = null;
      for (let jobs = NEWEST_JOBS; ; jobs *= 2) {
        const start = this.sinceNewest(jobs);
        const pass: DispatchEvent[] = [];
        let since = start;
        let whole = false;
        for (let n = 0; n < PAGES * 2 && !whole; n += 1) {
          const page: EventsPage = await this.eventPage(
            since,
            floor === null ? PAGE : PAGE * PAGES,
          );
          pass.push(...page.events);
          since = page.nextCursor;
          if (since && (reached === null || since > reached)) reached = since;
          whole = !page.more || (floor !== null && since !== null && since >= floor);
        }
        if (whole || floor === null) for (const e of pass) read.set(e.eventId, e);
        if (!whole || start === null || read.size >= HELD_EVENTS) {
          this.moreEvents = !whole && floor === null;
          this.take([...read.values()], reached);
          return;
        }
        floor = start;
      }
    },
    /**
     * Where to begin so that the newest events are read and no older ones first: no event of a job is
     * later than its last change, so everything after the n-th newest change belongs to those n jobs.
     */
    sinceNewest(n: number): string | null {
      const times = this.jobs.map((j) => j.updatedAt).sort((a, b) => (a < b ? 1 : -1));
      return times.length > n ? `${times[n]}|` : null;
    },
    /**
     * News from the journal: history for every event worth a line, a toast for what needs the
     * person. Only newly observed events count (by event id), so a replay, a restart or an
     * out-of-order page never repeats one; the first read after opening is history only.
     */
    observe(known: ReadonlySet<string>, read: readonly DispatchEvent[]) {
      const feedback = useFeedback();
      // Known: what this window had read, and what its history already holds (a replay of the
      // journal after a gap re-reads old events; they are not news).
      const seen = new Set([...known, ...feedback.activity.map((a) => a.id)]);
      const fresh = newActivity(seen, read);
      const backfill = !this.journalRead;
      this.journalRead = true;
      feedback.record(fresh, { backfill });
      if (backfill) return;
      for (const t of toastsFor(fresh))
        feedback.notify({
          key: t.key,
          tone: t.tone,
          title: t.title,
          detail: t.detail,
          action: t.target ? { label: "Open", target: t.target } : null,
        });
    },
    /** The runtime's own transitions that a person must hear about, once each. */
    observeRuntime(state: string) {
      const before = this.lastRuntime;
      this.lastRuntime = state;
      if (before === null || before === state || state !== "crashed") return;
      const feedback = useFeedback();
      const at = new Date().toISOString();
      feedback.record([
        {
          id: `runtime:crashed:${at}`,
          at,
          tone: "error",
          kind: "action",
          title: "The local dispatcher stopped unexpectedly",
          detail: "It is not restarted by itself.",
          target: { name: "settings" },
          source: "window",
        },
      ]);
      feedback.notify({
        key: "runtime:crashed",
        tone: "error",
        title: "The local dispatcher stopped unexpectedly",
        detail:
          "It is not restarted by itself; jobs that were running are held until you reconcile them.",
        action: { label: "Open Settings", target: { name: "settings" } },
      });
    },
    /** Forgets the cursor and reads the journal again: the recovery for a detected gap. */
    async replayEvents() {
      this.cursor = null;
      this.moreEvents = false;
      this.taken.clear();
      this.events = [];
      await this.pullEvents();
    },
    settleUncertain() {
      for (const [jobId, at] of Object.entries(this.uncertain)) {
        const job = this.job(jobId);
        if (!job || job.updatedAt > at) delete this.uncertain[jobId];
      }
    },
    /**
     * Asks the native side to notify; it decides (opt-in, once, redacted). Once per job, category
     * and request, not per refresh: a record that changes for another reason does not notify again.
     */
    async announce() {
      for (const item of this.inbox) {
        // A pull request waiting for review is the native side's opt-in "delivered" category.
        const category = item.category === "review" ? "delivered" : item.category;
        const key = `${item.job.jobId}:${category}:${item.job.intervention?.requestId ?? item.job.state}`;
        if (this.announced.includes(key)) continue;
        this.announced.push(key);
        try {
          await useBridge().notifyAttention(item.job.jobId, category);
        } catch {
          // A notification that could not be shown changes nothing about the job.
        }
      }
      this.announced = this.announced.slice(-500);
    },
    /**
     * One control, sent once. A lost answer is recorded as unknown, never repeated. While one write
     * is in flight a second is refused here, before any native call: no double submit.
     */
    async control(action: string, params: Json): Promise<Json | null> {
      if (this.busy !== null) return null;
      this.busy = action;
      this.lastError = null;
      const jobId = typeof params.jobId === "string" ? params.jobId : null;
      if (jobId) this.sending[jobId] = new Date().toISOString();
      try {
        const done = await useBridge().control(action, params);
        if (jobId) delete this.sending[jobId];
        await this.refresh();
        return done.result;
      } catch (error) {
        const e = this.fail(error);
        if (jobId) delete this.sending[jobId];
        if (
          (e.code === "engine-timeout" || e.code === "engine-lost") &&
          typeof params.jobId === "string"
        ) {
          this.uncertain[params.jobId] = new Date().toISOString();
          // Durable on the job's own screen too; this says it wherever the person is now.
          useFeedback().notify({
            op: `control:${action}:${params.jobId}`,
            tone: "error",
            title: "Outcome unknown",
            detail:
              "The answer did not arrive. It is not sent again; the job's record will show what happened.",
            action: { label: "Open the job", target: { name: "job", jobId: params.jobId } },
          });
        }
        await this.refresh();
        return null;
      } finally {
        this.busy = null;
      }
    },
    async run<T>(label: string, work: () => Promise<T>): Promise<T | null> {
      if (this.busy !== null) return null;
      this.busy = label;
      this.lastError = null;
      try {
        return await work();
      } catch (error) {
        this.fail(error);
        return null;
      } finally {
        this.busy = null;
        // A write may have changed the configuration, the update state or a repository's setup:
        // read them again now (a repository on its next description).
        this.configDirty = true;
        this.updateReadAt = 0;
        for (const row of Object.values(this.repositories)) row.readAt = null;
        await this.refresh();
      }
    },
    startPolling() {
      this.stopPolling();
      this.timer = setInterval(() => this.tick(), POLL_MS);
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", seenAgain);
      // Where it cannot be asked for (an older native side), the interval above is all there is.
      void useBridge()
        .changesListen((change) => this.changed(change))
        .catch(() => {});
    },
    /** Every POLL_MS: reads when nothing says that the record changed, or when it is time anyway. */
    tick() {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      this.clock = now;
      // A process that starts or ends is watched closely, whatever is said.
      const moving = ["starting", "draining", "stopping"].includes(String(this.runtime?.state));
      const told = this.runtime?.live === true && !this.stale && !moving && this.begun;
      if (this.refreshing || !told || now - this.refreshBegan >= RECONCILE_MS) {
        void this.refresh();
        return;
      }
      const updating = ["checking", "downloading", "installing"].includes(
        this.update?.status ?? "",
      );
      if (updating || this.route.name === "settings") void this.refreshUpdate();
    },
    stopPolling() {
      if (this.timer) clearInterval(this.timer);
      if (this.nudge) clearTimeout(this.nudge);
      if (this.deadline) clearTimeout(this.deadline);
      this.deadline = null;
      this.timer = null;
      this.nudge = null;
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", seenAgain);
    },
  },
});
