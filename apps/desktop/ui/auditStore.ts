/**
 * The state of Repository Health (issue #216): the repository looked at, its runs, the run and the
 * report open, and the audit running now. While one runs its record is read every 1.5 seconds; at
 * any other time nothing is polled. An answer that arrives for another repository is dropped.
 */
import { defineStore } from "pinia";
import type { AuditPlan, Comparison, Finding, Report, Run, Scope } from "./audits.ts";
import type { NativeError } from "./bridge.ts";
import { isNativeError } from "./bridge.ts";
import { useFeedback } from "./feedback.ts";
import { useBridge, useDispatcher } from "./store.ts";

export const AUDIT_POLL_MS = 1500;

export interface AuditRequest {
  scopes: Scope[];
  mode: "quick" | "deep";
  model?: string;
  effort?: string;
}
export type AuditTab = "findings" | "checks" | "evidence" | "history";

const wrap = (e: unknown): NativeError =>
  isNativeError(e) ? e : { code: "unexpected", message: String(e), detail: {} };

export const useAudits = defineStore("audits", {
  state: () => ({
    key: null as string | null,
    handle: null as string | null,
    branch: null as string | null,
    runs: [] as Run[],
    total: 0,
    /** The run on screen; the newest one unless the person chose another. */
    open: null as string | null,
    reports: {} as Record<string, Report>,
    tab: "findings" as AuditTab,
    selected: [] as string[],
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
    /** Shows one repository: its runs, the newest open. */
    async show(key: string) {
      if (this.key !== key) {
        this.stop();
        this.$reset();
        this.key = key;
      }
      this.loading = this.runs.length === 0;
      try {
        const opened = await useBridge().repositoryOpen(key);
        if (this.key !== key) return;
        this.handle = opened.handle;
        this.branch = opened.branch;
        await this.refresh();
        const native = await useBridge().auditState();
        if (this.key === key && native.state === "running" && native.handle === this.handle) {
          this.running = true;
          this.startedPlan = native.planId ?? null;
          this.poll();
        }
      } catch (error) {
        if (this.key === key) this.fail(error);
      } finally {
        if (this.key === key) this.loading = false;
      }
    },
    fail(error: unknown) {
      const e = wrap(error);
      if (e.code === "cancelled") return;
      this.unsupported = e.code === "usage" && /audit/.test(e.message);
      this.problem = this.unsupported ? null : e;
    },
    async refresh() {
      const { key, handle } = this;
      if (!handle) return;
      const r = await useBridge().repositoryRead<{ runs: Run[]; total: number }>(
        handle,
        "auditList",
        this.params({ limit: 20 }),
      );
      if (this.key !== key) return;
      this.runs = r.runs ?? [];
      this.total = r.total ?? this.runs.length;
      if (!this.open || !this.runs.some((x) => x.runId === this.open))
        this.open = this.runs[0]?.runId ?? null;
      this.problem = null;
      this.unsupported = false;
      await this.readReport();
    },
    async readReport() {
      const run = this.run;
      const { key, handle } = this;
      if (!run?.hasReport || !handle || this.reports[run.runId]) return;
      const r = await useBridge().repositoryRead<{ report: Report }>(
        handle,
        "auditReport",
        this.params({ runId: run.runId }),
      );
      // A report never changes once written, so it is read once.
      if (this.key === key) this.reports[run.runId] = r.report;
    },
    async choose(runId: string) {
      this.open = runId;
      this.selected = [];
      this.comparison = null;
      await this.readReport().catch(this.fail);
    },
    async plan(request: AuditRequest): Promise<AuditPlan | null> {
      if (!this.handle) return null;
      this.problem = null;
      try {
        const r = await useBridge().repositoryRead<{ plan: AuditPlan }>(
          this.handle,
          "auditPlan",
          this.params({ ...request }),
        );
        return r.plan;
      } catch (error) {
        this.fail(error);
        return null;
      }
    },
    /** Starts a plan. False when the person declined, or it could not start. */
    async start(plan: AuditPlan): Promise<boolean> {
      if (!this.handle || this.running) return false;
      this.problem = null;
      try {
        await useBridge().auditStart(this.handle, plan.id);
      } catch (error) {
        this.fail(error);
        return false;
      }
      this.running = true;
      this.startedPlan = plan.id;
      this.selected = [];
      this.comparison = null;
      this.poll(0);
      return true;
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
      const { key, handle } = this;
      if (!handle || !this.running) return;
      try {
        const native = await useBridge().auditState();
        if (this.key !== key) return;
        const known = this.runs.find((r) => r.planId === this.startedPlan);
        if (!known) await this.refresh();
        else {
          const { run } = await useBridge().repositoryRead<{ run: Run }>(
            handle,
            "auditStatus",
            this.params({ runId: known.runId }),
          );
          if (this.key !== key) return;
          this.runs = this.runs.map((r) => (r.runId === run.runId ? run : r));
        }
        const mine = this.runs.find((r) => r.planId === this.startedPlan);
        if (mine && this.open !== mine.runId) this.open = mine.runId;
        if (native.state === "running") return this.poll();
        this.running = false;
        if (native.problem && !mine) this.fail(native.problem);
        await this.refresh();
        if (mine) this.say(this.runs.find((r) => r.runId === mine.runId) ?? mine);
      } catch (error) {
        if (this.key !== key) return;
        // One lost answer is not the end of the audit: said, and asked again.
        this.fail(error);
        if (this.running) this.poll(AUDIT_POLL_MS * 4);
      }
    },
    /** The end, wherever the person is now. */
    say(run: Run) {
      const n = Object.values(run.counts).reduce((a, b) => a + b, 0);
      const at = useDispatcher().route;
      if (at.name === "health" && at.repositoryKey === this.key) return;
      useFeedback().notify({
        key: `audit:${run.runId}`,
        tone: run.state === "completed" ? "ok" : "warn",
        title: `Audit of ${this.key} ${run.state}`,
        detail: `${n} finding${n === 1 ? "" : "s"} at ${run.commit.slice(0, 12)}.`,
        action: {
          label: "Open",
          target: { name: "health", ...(this.key ? { repositoryKey: this.key } : {}) },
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
        : [...this.selected, fingerprint].slice(0, 20);
    },
    async compare(from: string, to: string) {
      const { key } = this;
      if (!this.handle) return;
      try {
        const r = await useBridge().repositoryRead<NonNullable<typeof this.comparison>>(
          this.handle,
          "auditCompare",
          this.params({ from, to }),
        );
        if (this.key === key) this.comparison = { comparison: r.comparison, findings: r.findings };
      } catch (error) {
        if (this.key === key) this.fail(error);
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
  },
});
