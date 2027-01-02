import { randomBytes } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { LedgerRecord } from "@comforge/ledger";
import { createFileLedger } from "@comforge/ledger/file";
import { fail } from "../errors.ts";
import { canonical } from "../json.ts";
import type { Runtime } from "../runtime.ts";
import {
  AUDIT_LIMITS,
  AUDIT_SCHEMAS,
  type AuditCheck,
  type AuditEvent,
  type AuditMode,
  type AuditPlan,
  AuditPlanSchema,
  type AuditReport,
  AuditReportSchema,
  type AuditScope,
  type RunState,
  sha256Hex,
} from "./contracts.ts";

/**
 * An audit's local state, outside the repository: `$XDG_STATE_HOME/comforge/audits/<key>-<id>/`.
 * Runs are records of the file ledger (immutable versions, compare-and-swap); a finished report is
 * one file, written whole before its run says it ended. Nothing is written in the checkout or its
 * Git directory.
 */

export interface AuditRunRecord extends LedgerRecord {
  schema: typeof AUDIT_SCHEMAS.run;
  operationId: string;
  version: number;
  planId: string;
  repositoryKey: string;
  ref: string;
  commit: string;
  tree: string;
  mode: AuditMode;
  scopes: AuditScope[];
  state: RunState;
  reasonCode: string | null;
  cancelRequested: boolean;
  owner: { pid: number; started: string | null } | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  checks: AuditCheck[];
  counts: Record<string, number>;
  reportDigest: string | null;
  seq: number;
  events: AuditEvent[];
}

interface PlanRecord extends LedgerRecord {
  schema: typeof AUDIT_SCHEMAS.plan;
  operationId: string;
  version: number;
  plan: AuditPlan;
}

export const ENDED: readonly RunState[] = ["completed", "incomplete", "failed", "cancelled"];
const RUN_FILE = /^(aud-run-[0-9a-f]{32})$/;

export function auditDirectory(rt: Runtime, commonDir: string, key: string): string {
  const home = rt.env.HOME;
  const state =
    rt.env.XDG_STATE_HOME && path.isAbsolute(rt.env.XDG_STATE_HOME)
      ? rt.env.XDG_STATE_HOME
      : home && path.isAbsolute(home)
        ? path.join(home, ".local", "state")
        : fail("usage", "an audit keeps its state under HOME or XDG_STATE_HOME; neither is set");
  const id = sha256Hex(realpathSync(commonDir)).slice(0, 16);
  return path.join(state, "comforge", "audits", `${key}-${id}`);
}

/** When a process started, so that a reused process id is not taken for the one recorded. */
export function processStarted(rt: Runtime, pid: number): string | null {
  const r = rt.run("ps", ["-o", "lstart=", "-p", String(pid)], {
    cwd: "/",
    env: { PATH: rt.env.PATH, LC_ALL: "C" },
    timeoutMs: 5000,
  });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

export function openAuditStore(rt: Runtime, directory: string) {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (!["EPERM", "EACCES", "EROFS"].includes(code)) throw error;
    fail("io", "the place where audits are kept cannot be written from here", {
      reason: "NOT_WRITABLE",
      status: "assisted-required",
      action:
        "a coding agent's sandbox can protect it: set XDG_STATE_HOME to a directory of this session's own temporary folder for all three audit commands (the report is then not in Studio), or the developer runs them in a terminal of their own",
    });
  }
  const at = lstatSync(directory);
  if (!at.isDirectory() || (process.getuid && at.uid !== process.getuid()))
    fail("io", "the audit state directory is not a private directory of this user");
  chmodSync(directory, 0o700);
  const sub = (name: string) => {
    const d = path.join(directory, name);
    mkdirSync(d, { recursive: true, mode: 0o700 });
    return d;
  };
  const runs = createFileLedger<AuditRunRecord>({
    directory,
    namespace: "runs",
    validate: (r) => {
      if (r.schema !== AUDIT_SCHEMAS.run) throw new Error("not an audit run of this version");
    },
  });
  const plans = createFileLedger<PlanRecord>({
    directory,
    namespace: "plans",
    validate: (r) => {
      if (r.schema !== AUDIT_SCHEMAS.plan) throw new Error("not an audit plan of this version");
    },
  });
  const now = () => new Date(rt.now()).toISOString();
  const index = () => sub("index");
  const reportFile = (runId: string) => path.join(sub("reports"), `${runId}.json`);

  /** Whole or absent: written beside, then renamed over the name. */
  const writeWhole = (file: string, text: string) => {
    const temp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  };

  async function update(
    runId: string,
    mutate: (r: AuditRunRecord) => AuditRunRecord | null,
  ): Promise<AuditRunRecord> {
    for (let i = 0; i < 32; i++) {
      const current = await runs.get(runId);
      if (!current) return fail("not-found", `no audit run ${runId}`, { runId });
      const next = mutate(current);
      if (!next) return current;
      const record = { ...next, version: current.version + 1, updatedAt: now() };
      if (await runs.replace(runId, current.version, record)) return record;
    }
    return fail("conflict", "the audit run is being changed by another process", { runId });
  }

  const alive = (owner: AuditRunRecord["owner"]): boolean => {
    if (!owner) return false;
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") return false;
    }
    return owner.started === null || processStarted(rt, owner.pid) === owner.started;
  };

  return {
    directory,
    now,
    alive,
    async savePlan(plan: AuditPlan): Promise<void> {
      await plans.create({
        schema: AUDIT_SCHEMAS.plan,
        operationId: plan.id,
        version: 1,
        plan: AuditPlanSchema.parse(plan),
      });
    },
    async plan(id: string): Promise<AuditPlan> {
      const r = await plans.get(id);
      if (!r) return fail("not-found", `no audit plan ${id}`, { planId: id });
      return AuditPlanSchema.parse(r.plan);
    },
    async createRun(record: AuditRunRecord): Promise<void> {
      if (!(await runs.create(record)))
        fail("conflict", "that audit run already exists", { runId: record.operationId });
      writeFileSync(path.join(index(), record.operationId), record.startedAt, { mode: 0o600 });
    },
    update,
    /**
     * A run as it is now. One whose process is gone did not finish: it is recorded as failed
     * (`INTERRUPTED`) with its unfinished checks not checked, never shown as still running.
     */
    async run(runId: string): Promise<AuditRunRecord> {
      const r = await runs.get(runId);
      if (!r) return fail("not-found", `no audit run ${runId}`, { runId });
      if (ENDED.includes(r.state) || alive(r.owner)) return r;
      return await update(runId, (cur) =>
        ENDED.includes(cur.state)
          ? null
          : withAuditEvent(
              {
                ...cur,
                state: cur.cancelRequested ? "cancelled" : "failed",
                reasonCode: cur.cancelRequested ? "CANCELLED" : "INTERRUPTED",
                endedAt: now(),
                owner: null,
                checks: cur.checks.map((c) =>
                  c.state === "running" || c.state === "pending"
                    ? { ...c, state: "not-checked", reasonCode: "INTERRUPTED" }
                    : c,
                ),
              },
              now(),
              cur.cancelRequested ? "audit.cancelled" : "audit.failed",
              { reason: cur.cancelRequested ? "CANCELLED" : "INTERRUPTED" },
            ),
      );
    },
    /** Run ids, newest first. */
    runIds(): string[] {
      return readdirSync(index())
        .filter((n) => RUN_FILE.test(n))
        .map((n) => ({ n, at: readFileSync(path.join(index(), n), "utf8") }))
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.n < b.n ? 1 : -1))
        .map((x) => x.n);
    },
    saveReport(report: AuditReport): string {
      const text = `${canonical(AuditReportSchema.parse(report))}\n`;
      writeWhole(reportFile(report.runId), text);
      return sha256Hex(text);
    },
    report(run: AuditRunRecord): AuditReport {
      if (!run.reportDigest)
        return fail("not-found", "this audit run has no report", {
          runId: run.operationId,
          state: run.state,
        });
      let text: string;
      try {
        text = readFileSync(reportFile(run.operationId), "utf8");
      } catch {
        return fail("not-found", "this audit's report is past the retention limit", {
          runId: run.operationId,
          reason: "report-expired",
        });
      }
      // The digest is the run's own: a changed file is refused, not repaired.
      if (sha256Hex(text) !== run.reportDigest)
        return fail("io", "the audit report on disk is not the one that was written", {
          runId: run.operationId,
          reason: "report-changed",
        });
      const parsed = AuditReportSchema.safeParse(JSON.parse(text));
      if (!parsed.success)
        return fail("io", "the audit report was written by another version of Comforge", {
          runId: run.operationId,
          reason: "report-version",
        });
      return parsed.data;
    },
    /** Deterministic results by commit, check, adapter version and configuration. */
    cached(key: string): unknown {
      try {
        const file = path.join(sub("cache"), `${key}.json`);
        if (statSync(file).size > 8 * 1024 * 1024) return null;
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return null;
      }
    },
    cache(key: string, value: unknown): void {
      writeWhole(path.join(sub("cache"), `${key}.json`), canonical(value));
    },
    /** One audit of a repository at a time: a lock whose holder is gone is taken over. */
    lock(owner: { pid: number; started: string | null }): () => void {
      const file = path.join(directory, "active.lock");
      const body = JSON.stringify(owner);
      const temp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}`;
      writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
      try {
        for (let i = 0; i < 3; i++) {
          try {
            linkSync(temp, file);
            return () => {
              try {
                if (readFileSync(file, "utf8") === body) rmSync(file, { force: true });
              } catch {
                // Already gone.
              }
            };
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          }
          let holder: { pid: number; started: string | null } | null = null;
          try {
            holder = JSON.parse(readFileSync(file, "utf8"));
          } catch {
            // Released, or unreadable: tried again.
          }
          if (holder && alive(holder))
            fail("conflict", "an audit of this repository is already running", {
              reason: "audit-running",
            });
          // Moved aside, then looked at again: only the lock that was read is taken over. Another
          // process may have done so meanwhile, and its lock is put back.
          const aside = `${temp}.stale`;
          try {
            renameSync(file, aside);
          } catch {
            continue;
          }
          try {
            const moved = JSON.parse(readFileSync(aside, "utf8"));
            if (alive(moved)) linkSync(aside, file);
          } catch {
            // Unreadable, or a newer lock is there already.
          }
          rmSync(aside, { force: true });
        }
      } finally {
        rmSync(temp, { force: true });
      }
      return fail("conflict", "an audit of this repository is already running", {
        reason: "audit-running",
      });
    },
    /** Bounded history: old report bodies and cached results go, run records stay. */
    retain(): void {
      const keep = new Set(this.runIds().slice(0, AUDIT_LIMITS.reports));
      for (const f of readdirSync(sub("reports")))
        if (!keep.has(f.replace(/\.json$/, "")))
          rmSync(path.join(sub("reports"), f), { force: true });
      const cache = sub("cache");
      readdirSync(cache)
        .map((f) => ({ f, at: statSync(path.join(cache, f)).mtimeMs }))
        .sort((a, b) => b.at - a.at)
        .slice(200)
        .forEach(({ f }) => {
          rmSync(path.join(cache, f), { force: true });
        });
    },
  };
}
export type AuditStore = ReturnType<typeof openAuditStore>;

/** Appends one journal event: the next sequence, a stable id, the newest kept. */
export function withAuditEvent(
  r: AuditRunRecord,
  at: string,
  type: AuditEvent["type"],
  detail: AuditEvent["detail"] = {},
): AuditRunRecord {
  const sequence = r.seq + 1;
  return {
    ...r,
    seq: sequence,
    events: [
      ...r.events,
      {
        schema: AUDIT_SCHEMAS.event,
        eventId: `${r.operationId}:${sequence}`,
        runId: r.operationId,
        repositoryKey: r.repositoryKey,
        commit: r.commit,
        sequence,
        at,
        type,
        detail,
      },
    ].slice(-AUDIT_LIMITS.events),
  };
}
