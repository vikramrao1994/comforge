/**
 * The state of Repository Health (issue #216): the repository looked at, its runs, the run and the
 * report open, and the audit running now. While one runs its record is read every 1.5 seconds; at
 * any other time nothing is polled. An answer that arrives for another repository is dropped.
 * Issue #223: the repository is a configured one or a local folder; what the person had chosen in
 * each is there again when they come back to it.
 */
import { defineStore } from "pinia";
import {
  type AuditPlan,
  type Comparison,
  type Finding,
  type FindingFilter,
  type Report,
  type Run,
  SCOPES,
  type Scope,
} from "./audits.ts";
import type { NativeError } from "./bridge.ts";
import { isNativeError } from "./bridge.ts";
import { useFeedback } from "./feedback.ts";
import { type Route, useBridge, useDispatcher } from "./store.ts";
import type { RepositoryHandle } from "./types.ts";
import { localName, useWorkspace } from "./workspaceStore.ts";

export const AUDIT_POLL_MS = 1500;

export interface AuditRequest {
  scopes: Scope[];
  mode: "quick" | "deep";
  model?: string;
  effort?: string;
}
export type AuditTab = "findings" | "checks" | "evidence" | "history";

const NO_FILTER: FindingFilter = { scope: "all", severity: "all", query: "" };
/** What the person had open in a repository they left: choices only, never an answer. */
interface Left {
  open: string | null;
  tab: AuditTab;
  filter: FindingFilter;
  selected: string[];
  finding: string | null;
  drafting: Drafting | null;
}
/** A draft being edited beside the findings: the person's words, kept until they close it. */
export interface Drafting {
  /** The run and the findings it was made from. */
  run: string;
  from: string[];
  ticket: string;
  title: string;
  body: string;
  risk: string;
  edited: boolean;
}
/** The engine drafts from at most this many findings. */
export const MOST_SELECTED = 20;
/** An audit started here that goes on while another repository is on screen. */
export interface Elsewhere {
  place: string;
  name: string;
  route: Route;
}

const wrap = (e: unknown): NativeError =>
  isNativeError(e) ? e : { code: "unexpected", message: String(e), detail: {} };

export const useAudits = defineStore("audits", {
  state: () => ({
    /** Which repository this is about: `key:<key>`, or `local:<handle>` for a folder that is not routed. */
    place: null as string | null,
    /** Its configuration key; null for a local folder, whose audits name none. */
    key: null as string | null,
    name: "",
    handle: null as string | null,
    branch: null as string | null,
    head: null as string | null,
    /** Its folder, only to take it out of text that is copied. */
    folder: null as string | null,
    left: {} as Record<string, Left>,
    runs: [] as Run[],
    total: 0,
    /** The run on screen; the newest one unless the person chose another. */
    open: null as string | null,
    reports: {} as Record<string, Report>,
    tab: "findings" as AuditTab,
    filter: { ...NO_FILTER } as FindingFilter,
    selected: [] as string[],
    /** The finding the inspector shows. */
    finding: null as string | null,
    drafting: null as Drafting | null,
    /** The runs were read: only then can "never audited" be said. */
    listed: false,
    /** The plan whose folder had uncommitted changes when it was made. */
    dirtyPlan: null as string | null,
    elsewhere: null as Elsewhere | null,
    /** Runs that ended while this window watched: their arrival is shown once. */
    arrived: null as string | null,
    planning: false,
    loading: false,
    /** The engine refuses the command itself: it predates audits. */
    unsupported: false,
    problem: null as NativeError | null,
    /** An audit started here, until its record says it ended. */
    running: false,
    startedPlan: null as string | null,
    timer: null as ReturnType<typeof setTimeout> | null,
    comparison: null as {
      comparison: Comparison;
      findings: Record<string, Pick<Finding, "title" | "severity" | "scope" | "assurance">>;
    } | null,
  }),
  getters: {
    run: (s): Run | null => s.runs.find((r) => r.runId === s.open) ?? null,
    report(): Report | null {
      return this.open ? (this.reports[this.open] ?? null) : null;
    },
  },
  actions: {
    params(extra: Record<string, unknown> = {}) {
      return { ...(this.key ? { repositoryKey: this.key } : {}), ...extra };
    },
    /** Its route, for a link back from anywhere. */
    route(): Route {
      return {
        name: "health",
        ...(this.key ? { repositoryKey: this.key } : this.handle ? { handle: this.handle } : {}),
      };
    },
    asElsewhere(): Elsewhere {
      return { place: this.place ?? "", name: this.name, route: this.route() };
    },
    /** The audit of a repository that is not on screen: only whether it ended is asked. */
    followElsewhere(what: Elsewhere) {
      this.elsewhere = what;
      this.stop();
      this.timer = setTimeout(() => void this.lookElsewhere(), AUDIT_POLL_MS);
    },
    async lookElsewhere() {
      const what = this.elsewhere;
      this.timer = null;
      if (!what) return;
      const native = await useBridge()
        .auditState()
        .catch(() => null);
      if (this.elsewhere !== what) return;
      if (!native || native.state === "running") return this.followElsewhere(what);
      this.elsewhere = null;
      const state = native.run?.state ?? "failed";
      useFeedback().notify({
        key: `audit:${native.run?.runId ?? what.place}`,
        tone: state === "completed" ? "ok" : "warn",
        title: `Audit of ${what.name} ${state}`,
        detail: native.problem?.message ?? "Open it for what it found.",
        action: { label: "Open", target: what.route },
      });
    },
    /** Another repository: what was open is kept for the way back, everything read is dropped. */
    leave(place: string) {
      this.stop();
      const left = { ...this.left };
      if (this.place)
        left[this.place] = {
          open: this.open,
          tab: this.tab,
          filter: this.filter,
          selected: this.selected,
          finding: this.finding,
          drafting: this.drafting,
        };
      const elsewhere = this.running && this.place ? this.asElsewhere() : this.elsewhere;
      this.$reset();
      this.place = place;
      this.left = left;
      // Going back to it: the screen itself follows it again.
      if (elsewhere && elsewhere.place !== place) this.followElsewhere(elsewhere);
      const back = left[place];
      if (back) Object.assign(this, { ...back, filter: { ...back.filter } });
    },
    /** Shows one repository: its runs, the newest open. A local folder is given as the picker gave it. */
    async show(key: string | null, folder: RepositoryHandle | null = null) {
      const place = key ? `key:${key}` : `local:${folder?.handle ?? ""}`;
      if (!key && !folder) return;
      if (this.place !== place) this.leave(place);
      this.key = key;
      this.name = key ?? (folder ? localName(folder) : "");
      this.loading = this.runs.length === 0;
      try {
        const opened = key ? await useBridge().repositoryOpen(key) : (folder as RepositoryHandle);
        if (this.place !== place) return;
        this.handle = opened.handle;
        this.branch = opened.branch;
        this.head = opened.head;
        this.folder = opened.path;
        await this.refresh();
        const native = await useBridge().auditState();
        if (this.place === place && native.state === "running" && native.handle === this.handle) {
          this.running = true;
          this.startedPlan = native.planId ?? null;
          this.poll();
        }
      } catch (error) {
        if (this.place === place) this.fail(error);
      } finally {
        if (this.place === place) this.loading = false;
      }
    },
    fail(error: unknown) {
      const e = wrap(error);
      if (e.code === "cancelled") return;
      this.unsupported = e.code === "usage" && /audit/.test(e.message);
      this.problem = this.unsupported ? null : e;
    },
    async refresh() {
      const { place, handle } = this;
      if (!handle) return;
      const r = await useBridge().repositoryRead<{ runs: Run[]; total: number }>(
        handle,
        "auditList",
        this.params({ limit: 20 }),
      );
      if (this.place !== place) return;
      this.runs = r.runs ?? [];
      this.listed = true;
      if (this.runs[0]) this.keepNewest(this.runs[0]);
      this.total = r.total ?? this.runs.length;
      if (!this.open || !this.runs.some((x) => x.runId === this.open))
        this.open = this.runs[0]?.runId ?? null;
      this.problem = null;
      this.unsupported = false;
      await this.readReport();
    },
    /** The repository's front page says the same newest audit without asking again. */
    keepNewest(run: Run) {
      const place = { key: this.key, handle: this.key ? null : this.handle };
      useWorkspace().of(place).audit = run;
    },
    async readReport() {
      const run = this.run;
      const { place, handle } = this;
      if (!run?.hasReport || !handle || this.reports[run.runId]) return;
      const r = await useBridge().repositoryRead<{ report: Report }>(
        handle,
        "auditReport",
        this.params({ runId: run.runId }),
      );
      // A report never changes once written, so it is read once.
      if (this.place === place) this.reports[run.runId] = r.report;
    },
    async choose(runId: string) {
      this.open = runId;
      this.selected = [];
      this.finding = null;
      this.comparison = null;
      await this.readReport().catch(this.fail);
    },
    async plan(request: AuditRequest): Promise<AuditPlan | null> {
      if (!this.handle) return null;
      this.problem = null;
      const { place } = this;
      try {
        const r = await useBridge().repositoryRead<{ plan: AuditPlan }>(
          this.handle,
          "auditPlan",
          this.params({ ...request }),
        );
        return r.plan;
      } catch (error) {
        if (this.place === place) this.fail(error);
        return null;
      }
    },
    /** Starts a plan. False when the person declined, or it could not start. */
    async start(plan: AuditPlan): Promise<boolean> {
      if (!this.handle || this.running || this.elsewhere) return false;
      this.problem = null;
      const from = this.asElsewhere();
      try {
        await useBridge().auditStart(this.handle, plan.id);
      } catch (error) {
        if (this.place === from.place) this.fail(error);
        return false;
      }
      // The person went to another repository meanwhile: it runs, and not here.
      if (this.place !== from.place) {
        this.followElsewhere(from);
        return true;
      }
      this.dirtyPlan = plan.dirty ? plan.id : null;
      this.filter = { ...NO_FILTER };
      this.running = true;
      this.startedPlan = plan.id;
      this.selected = [];
      this.finding = null;
      this.comparison = null;
      this.poll(0);
      return true;
    },
    /**
     * Every fixed check at the commit the folder is at now: planned, then started at once. It runs
     * nothing of the repository and starts no agent, so there is nothing to consent to; a deep audit
     * always goes through its plan and the native confirmation.
     */
    async quick(): Promise<boolean> {
      if (!this.handle || this.running || this.planning || this.elsewhere) return false;
      const { place } = this;
      this.planning = true;
      try {
        const plan = await this.plan({ scopes: SCOPES.map((x) => x.value), mode: "quick" });
        if (!plan || this.place !== place) return false;
        return await this.start(plan);
      } finally {
        if (this.place === place) this.planning = false;
      }
    },
    poll(wait = AUDIT_POLL_MS) {
      this.stop();
      this.timer = setTimeout(() => void this.follow(), wait);
    },
    stop() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    },
    /** One look at the running audit; the next one is asked for only while it runs. */
    async follow() {
      this.timer = null;
      const { place, handle } = this;
      if (!handle || !this.running) return;
      try {
        const native = await useBridge().auditState();
        if (this.place !== place) return;
        const known = this.runs.find((r) => r.planId === this.startedPlan);
        if (!known) await this.refresh();
        else {
          const { run } = await useBridge().repositoryRead<{ run: Run }>(
            handle,
            "auditStatus",
            this.params({ runId: known.runId }),
          );
          if (this.place !== place) return;
          this.runs = this.runs.map((r) => (r.runId === run.runId ? run : r));
        }
        const mine = this.runs.find((r) => r.planId === this.startedPlan);
        if (mine && this.open !== mine.runId) this.open = mine.runId;
        if (native.state === "running") return this.poll();
        this.running = false;
        // Before its report is read: the list is drawn with it, and that is the arrival.
        if (mine) this.arrived = mine.runId;
        await this.refresh();
        if (this.place !== place) return;
        // After the read, which clears what was wrong before it.
        if (native.problem && !mine) this.fail(native.problem);
        if (mine) this.say(this.runs.find((r) => r.runId === mine.runId) ?? mine);
      } catch (error) {
        if (this.place !== place) return;
        // One lost answer is not the end of the audit: said, and asked again.
        this.fail(error);
        if (this.running) this.poll(AUDIT_POLL_MS * 4);
      }
    },
    /** The end, wherever the person is now. */
    say(run: Run) {
      const n = Object.values(run.counts).reduce((a, b) => a + b, 0);
      const at = useDispatcher().route;
      const here = this.route();
      if (
        at.name === "health" &&
        at.repositoryKey === here.repositoryKey &&
        at.handle === here.handle
      )
        return;
      useFeedback().notify({
        key: `audit:${run.runId}`,
        tone: run.state === "completed" ? "ok" : "warn",
        title: `Audit of ${this.name} ${run.state}`,
        detail: `${n} finding${n === 1 ? "" : "s"} at ${run.commit.slice(0, 12)}.`,
        action: {
          label: "Open",
          target: here,
        },
      });
    },
    async cancel() {
      const run = this.runs.find((r) => r.planId === this.startedPlan);
      if (!run || !this.handle) return;
      try {
        await useBridge().auditCancel(this.handle, run.runId);
        this.poll(0);
      } catch (error) {
        this.fail(error);
      }
    },
    toggle(fingerprint: string) {
      this.selected = this.selected.includes(fingerprint)
        ? this.selected.filter((f) => f !== fingerprint)
        : [...this.selected, fingerprint].slice(0, MOST_SELECTED);
    },
    async compare(from: string, to: string) {
      const { place } = this;
      if (!this.handle) return;
      try {
        const r = await useBridge().repositoryRead<NonNullable<typeof this.comparison>>(
          this.handle,
          "auditCompare",
          this.params({ from, to }),
        );
        if (this.place === place)
          this.comparison = { comparison: r.comparison, findings: r.findings };
      } catch (error) {
        if (this.place === place) this.fail(error);
      }
    },
    async draft(): Promise<{
      title: string;
      body: string;
      suggestedTicket: string;
      risk: string;
    } | null> {
      const run = this.run;
      if (!run || !this.handle || this.selected.length === 0) return null;
      try {
        const r = await useBridge().repositoryRead<{
          draft: { title: string; body: string; suggestedTicket: string; risk: string };
        }>(
          this.handle,
          "auditDraft",
          this.params({ runId: run.runId, findings: [...this.selected] }),
        );
        return r.draft;
      } catch (error) {
        this.fail(error);
        return null;
      }
    },
    /** The engine's own read-only prompt over this audit, for the person's own agent. Starts nothing. */
    async handoff(client: string): Promise<string | null> {
      const run = this.run;
      if (!run || !this.handle) return null;
      try {
        const r = await useBridge().repositoryRead<{ prompt: string | null }>(
          this.handle,
          "auditHandoff",
          this.params({ runId: run.runId, client }),
        );
        return r.prompt;
      } catch (error) {
        this.fail(error);
        return null;
      }
    },
  },
});
