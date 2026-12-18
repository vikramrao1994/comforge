/** A recording stand-in for the native side: synthetic data, no privileged API. */
import type { Bridge, Json } from "../bridge.ts";
import type { DispatchEvent, JobSummary, RuntimeState, StatusResult } from "../types.ts";

export const DIGEST = "a".repeat(64);

export function job(over: Partial<JobSummary> = {}): JobSummary {
  return {
    jobId: `job-${"1".repeat(32)}`,
    repository: "example/widgets",
    kind: "initial",
    ticket: "WIDGET-42",
    issue: 42,
    pullRequest: null,
    state: "awaiting_authorization",
    reason: "authorization-missing",
    agent: null,
    attempts: 0,
    authorized: false,
    authorization: null,
    reviewedHead: null,
    launches: null,
    intervention: null,
    nextAction: { code: "authorize", detail: null },
    preflight: null,
    needsOwner: false,
    grants: [],
    cleanup: null,
    updatedAt: "2026-12-18T10:00:00.000Z",
    ...over,
  };
}

export const event = (jobId: string, sequence: number, over: Partial<DispatchEvent> = {}): DispatchEvent => ({
  eventId: `${jobId}:${sequence}`,
  jobId,
  sequence,
  at: `2026-12-18T10:00:${String(sequence).padStart(2, "0")}.000Z`,
  type: "transition",
  repository: "example/widgets",
  ticket: "WIDGET-42",
  from: "discovered",
  to: "awaiting_authorization",
  ...over,
});

export interface Fake extends Bridge {
  calls: { name: string; args: unknown[] }[];
  state: {
    jobs: JobSummary[];
    events: DispatchEvent[];
    runtime: RuntimeState["state"];
    configured: boolean;
    fail: Record<string, { code: string; message: string; detail: Json } | undefined>;
  };
  count(name: string): number;
}

export function fakeBridge(initial: Partial<Fake["state"]> = {}): Fake {
  const state: Fake["state"] = { jobs: [job()], events: [], runtime: "listening", configured: true, fail: {}, ...initial };
  const calls: Fake["calls"] = [];
  const record = <T>(name: string, args: unknown[], value: () => T): Promise<T> => {
    calls.push({ name, args });
    const failure = state.fail[name] ?? state.fail[`${name}:${String(args[0])}`];
    return failure ? Promise.reject(failure) : Promise.resolve(value());
  };
  const config = () => ({
    file: "/config/dispatch.json",
    exists: state.configured,
    revision: state.configured ? "r1" : null,
    config: state.configured
      ? {
          schema: "comforge-dispatch-config/v1",
          enabled: true,
          repositories: { widgets: { repository: "example/widgets", repositoryId: 4242, checkout: "/work/widgets" } },
          agents: { default: "claude-code", allowed: ["claude-code"] },
        }
      : null,
    stateDirectory: "/state",
  });
  const status = (): StatusResult => ({
    enabled: true,
    paused: state.runtime === "paused",
    heartbeat: { at: "2026-12-18T10:00:00.000Z", ageSeconds: 3, stale: state.runtime !== "listening" },
    polls: { widgets: { lastOkAt: "2026-12-18T10:00:00.000Z", lastErrorAt: null, failures: 0 } },
    active: 0,
    counts: {},
    jobs: state.jobs,
    webhooks: [],
  });
  const fake: Fake = {
    calls,
    state,
    count: (name) => calls.filter((c) => c.name === name).length,
    bootstrap: () =>
      record("bootstrap", [], () => ({
        desktop: "0.1.0",
        engine: { protocol: "comforge-desktop-engine/v1", versions: { desktop: "0.1.0", cli: "0.25.0", dispatch: "0.5.0", runtime: "bun 1.4.1" } },
        engineProblem: null,
        verification: "verified",
        signing: "unsigned",
        platform: { os: "macos", arch: "aarch64", supported: true },
        prefs: { notifyApproval: false, notifyQuestion: false, notifyBlocked: false, notifyFinished: false, closeBehavior: "ask" as const, extraPath: [] },
        focusJob: null,
      })),
    read: (method, params = {}) =>
      record(`read:${method}`, [params], () => {
        if (method === "configRead") return config() as never;
        if (method === "status") return status() as never;
        if (method === "events") {
          const since = (params.since as string | undefined) ?? "";
          const after = state.events.filter((e) => `${e.at}|${e.jobId}|${String(e.sequence).padStart(10, "0")}` > since);
          const last = after.at(-1);
          return {
            events: after,
            nextCursor: last ? `${last.at}|${last.jobId}|${String(last.sequence).padStart(10, "0")}` : since || null,
            more: false,
          } as never;
        }
        if (method === "inspect")
          return {
            job: {
              candidate: { repository: "example/widgets", repositoryId: 4242, kind: "initial", specDigest: DIGEST, issue: 42 },
              attempts: [],
              cancelRequested: false,
            },
          } as never;
        if (method === "policy") return { policies: [{ agent: "claude-code", commands: ["bun run test"], digest: "d1" }] } as never;
        if (method === "doctor")
          return {
            ok: true,
            checks: [
              { id: "agent:claude-code", status: "pass", detail: "signed in" },
              { id: "isolation", status: "warn", detail: "attended" },
            ],
          } as never;
        return {} as never;
      }),
    runtimeState: () =>
      record("runtimeState", [], () => ({
        state: state.configured ? state.runtime : "not-configured",
        process: { phase: "running", attended: true, pid: 100 },
        paused: state.runtime === "paused",
        enabled: true,
        heartbeat: { at: "2026-12-18T10:00:00.000Z", ageSeconds: 3, stale: false },
        stale: false,
      })),
    runtimeStart: () => record("runtimeStart", [], () => ({})),
    runtimePause: (paused) =>
      record("runtimePause", [paused], () => {
        state.runtime = paused ? "paused" : "listening";
        return { paused };
      }),
    runtimeStop: (strategy) => record("runtimeStop", [strategy], () => ({})),
    control: (action, params) => record(`control:${action}`, [params], () => ({ result: { outcome: "applied" }, exit: 0 })),
    configSave: (draft, revision) => record("configSave", [draft, revision], () => ({ saved: true, revision: "r2" })),
    repositoryPick: () =>
      record("repositoryPick", [], () => ({
        handle: "repo-1",
        path: "/work/api",
        repository: "example/api",
        remote: "github" as const,
        head: "abc",
        branch: "main",
      })),
    repositoryOpen: (key) =>
      record("repositoryOpen", [key], () => ({
        handle: "repo-1",
        path: "/work/widgets",
        repository: "example/widgets",
        remote: "github" as const,
        head: "abc",
        branch: "main",
      })),
    repositoryIdentity: (handle) => record("repositoryIdentity", [handle], () => ({ repository: "example/api", repositoryId: 99 })),
    repositoryRead: (handle, method, params = {}) =>
      record(`repositoryRead:${method}`, [handle, params], () => {
        if (method === "repositoryDoctor")
          return {
            onboarding: {
              state: "uninitialized",
              next: ["comforge init, review the preview, then rerun with --write"],
              repository: { languages: ["go"], defaultBranch: "main", branchStatus: "confirmed", ambiguity: [] },
              capabilities: [
                { id: "governed-delivery", status: "blocked", reason: "no configuration", remediation: "set it up" },
                { id: "tdd-focused-runs", status: "unsupported", reason: "not for go" },
              ],
            },
          } as never;
        return {} as never;
      }),
    repositoryPreview: (handle, kind, params) =>
      record("repositoryPreview", [handle, kind, params], () => ({
        preview: {
          file: "comforge.config.json",
          state: "absent",
          content: { schema: "comforge-config/v1" },
          policies: [
            { kind: "hygiene", path: "comforge.hygiene.json", content: {} },
            { kind: "architecture", path: "comforge.architecture.json", state: "unsupported", notes: ["no source directories yet"] },
          ],
          notes: [],
        },
        plan: { planId: "plan-1", digest: "pd1" },
        files: ["comforge.config.json", "comforge.hygiene.json"],
      })),
    repositoryApply: (planId, digest) => record("repositoryApply", [planId, digest], () => ({ applied: { written: true } })),
    repositoryRebuildKnowledge: (handle) => record("repositoryRebuildKnowledge", [handle], () => ({})),
    secretSet: (key, name) => record("secretSet", [key, name], () => ({ account: `CFDS_${key.toUpperCase()}__${name}` })),
    secretStatus: (accounts) => record("secretStatus", [accounts], () => Object.fromEntries(accounts.map((a) => [a, true]))),
    secretDelete: (account) => record("secretDelete", [account], () => ({})),
    openLink: (kind, repository, number) => record("openLink", [kind, repository, number], () => ({})),
    notifyAttention: (jobId, category) => record("notifyAttention", [jobId, category], () => ({ notified: false })),
    prefsSave: (prefs) => record("prefsSave", [prefs], () => prefs),
    githubIdentity: () => record("githubIdentity", [], () => ({ connected: true, login: "octocat" })),
    exportDiagnostics: () => record("exportDiagnostics", [], () => ({})),
  };
  return fake;
}
