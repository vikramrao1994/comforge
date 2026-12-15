import { readFileSync } from "node:fs";
import type * as DispatchModule from "@comforge/dispatch";
import { GitHubAdapterError, readSpecificationIssue } from "@comforge/github";
import { openContext } from "../context.ts";
import { CliError, ERROR_CODES, type ErrorCode, EXIT, fail } from "../errors.ts";
import { specificationProtocol } from "../protocols.ts";
import { locateRepository, trustedBase } from "../repository.ts";
import { gitRun, type Runtime } from "../runtime.ts";
import { createLifecycleServices, type ServiceResult } from "../services.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge dispatch`: the optional local dispatcher (`@comforge/dispatch`). It finds work the
 * owner authorized, runs a locally signed-in coding agent in the governed checkout, and verifies
 * and delivers through this CLI's own lifecycle services; it adds no write path of its own.
 *
 * The package is optional and loaded on first use, like `knowledge`. Its configuration is a local
 * file (`~/.config/comforge/dispatch.json`, or `--config`), off until it says `enabled: true`.
 * Every command that starts work or changes a job's course is a plan without `--execute` (run,
 * watch, retry, recover). `scan --record` and `enqueue` only queue work, which runs nothing until
 * the owner authorizes it; `authorize`, `cancel`, `pause` and `resume` are the owner's direct acts.
 */

export const DISPATCH_ACTIONS = [
  "doctor",
  "scan",
  "authorize",
  "run",
  "watch",
  "status",
  "inspect",
  "events",
  "pause",
  "resume",
  "cancel",
  "recover",
  "retry",
  "enqueue",
] as const;
export type DispatchAction = (typeof DISPATCH_ACTIONS)[number];

/** The flags each action takes (besides `--config` and the global ones). */
export const DISPATCH_ACTION_FLAGS: Readonly<Record<DispatchAction, readonly string[]>> = {
  doctor: ["--offline"],
  scan: ["--record"],
  authorize: [
    "--repository",
    "--issue",
    "--pr",
    "--expect-digest",
    "--expect-head",
    "--grant",
    "--client",
    "--delivery",
    "--hours",
    "--launches",
  ],
  run: ["--once", "--execute"],
  watch: ["--execute", "--max-cycles"],
  status: [],
  inspect: [],
  events: ["--since", "--limit"],
  pause: [],
  resume: [],
  cancel: [],
  recover: ["--execute", "--terminate", "--confirm"],
  retry: ["--execute"],
  enqueue: ["--request"],
};

const PACKAGE = "@comforge/dispatch";

/** Where the agent clients read project settings (permissions, hooks, environment). */
const AGENT_SETTINGS_PATHS = [
  ".claude",
  ".codex",
  ".opencode",
  "opencode.json",
  "opencode.jsonc",
  ".mcp.json",
];

async function load(): Promise<typeof DispatchModule> {
  const specifier = PACKAGE;
  try {
    return (await import(specifier)) as typeof DispatchModule;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code) || !code)
      return fail(
        "usage",
        `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
        { reason: "dispatch-not-installed", package: PACKAGE },
      );
    throw error;
  }
}

export interface DispatchOptions {
  action: DispatchAction;
  job?: string;
  config?: string;
  record?: boolean;
  repository?: string;
  issue?: number;
  pr?: number;
  expectDigest?: string;
  expectHead?: string;
  grant?: string;
  client?: string;
  delivery?: string;
  hours?: number;
  launches?: number;
  once?: boolean;
  execute?: boolean;
  maxCycles?: number;
  since?: string;
  limit?: number;
  terminate?: boolean;
  /** recover: the owner confirms that no agent process of the job remains. */
  confirm?: boolean;
  offline?: boolean;
  request?: string;
  /** For `enqueue` without `--request`: the request read from standard input. */
  stdin?: () => string;
}

const CODE_MAP: Record<string, ErrorCode> = {
  usage: "usage",
  "config-invalid": "config-invalid",
  "config-missing": "config-missing",
  "config-unsafe": "config-invalid",
  "not-found": "not-found",
  conflict: "conflict",
  stale: "stale",
  "policy-denied": "policy-denied",
  unauthorized: "unauthorized",
  "authorization-required": "authorization-required",
  io: "io",
};

/** A lifecycle service result as the dispatcher's typed port error. */
function unwrap<T>(d: typeof DispatchModule, r: ServiceResult<T>): T {
  if (r.ok) return r.value;
  const kind =
    r.error.exit === EXIT.incomplete
      ? "incomplete"
      : r.error.exit === EXIT.failed
        ? "failed"
        : "refused";
  throw new d.LifecycleError(kind, r.error.code, r.error.message, r.error.detail);
}

function ports(
  d: typeof DispatchModule,
  rt: Runtime,
  entry: DispatchModule.RepositoryEntry,
): DispatchModule.RepositoryPorts {
  const repoRt: Runtime = { ...rt, cwd: entry.checkout };
  const repository = locateRepository(repoRt);
  const ctx = openContext(repoRt, { repository });
  const services = createLifecycleServices({ runtime: repoRt, repository });
  let trustedCache: ReturnType<typeof trustedBase>["config"] | null = null;
  const trusted = () => {
    trustedCache ??= trustedBase(repoRt, repository.root, ctx.working()).config;
    return trustedCache;
  };
  const gh = () => ctx.github(trusted());
  const gate = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      if (error instanceof GitHubAdapterError)
        throw new d.LifecycleError("failed", "github-failed", error.message);
      throw error;
    }
  };
  const initiativeFor = async (branch: string) => {
    const records = await ctx.state.list();
    const r = records.find((x) => x.branch === branch && !x.cleanedAt && x.specification);
    return r?.specification
      ? { ticket: r.ticket, issue: r.specification.issueNumber, digest: r.specification.digest }
      : null;
  };

  let identityCache: {
    at: number;
    value: { repository: string; repositoryId: number; defaultBranch: string };
  } | null = null;
  const safeGit = (cwd: string, args: readonly string[]) =>
    gitRun(rt, cwd, ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args]);
  const tracker: DispatchModule.TrackerPort = {
    async identity() {
      // Read once per five minutes, not once per candidate.
      if (identityCache && rt.now() - identityCache.at < 300_000) return identityCache.value;
      const t = trusted();
      const body = (await gate(() =>
        gh().transport.get(`/repos/${t.repository.owner}/${t.repository.name}`),
      )) as {
        id?: unknown;
        full_name?: unknown;
        default_branch?: unknown;
      };
      if (typeof body.id !== "number" || typeof body.full_name !== "string")
        throw new d.LifecycleError("failed", "github-failed", "the repository could not be read");
      const value = {
        repository: body.full_name,
        repositoryId: body.id,
        defaultBranch:
          typeof body.default_branch === "string" ? body.default_branch : t.repository.baseBranch,
      };
      identityCache = { at: rt.now(), value };
      return value;
    },
    async discover(since) {
      const evidence = gh().evidence;
      // The published marker in this repository's own namespace; the tracker verifies it again.
      const marker = `<!-- ${trusted().specification?.markerNamespace ?? "comforge-spec"}:engineering-spec v1 ticket=`;
      const refs: DispatchModule.CandidateRef[] = [];
      const id = await tracker.identity();
      const after = (at: string | null) => since === null || (at !== null && at >= since);
      for (const issue of await gate(() => evidence.listIssues({ state: "open" })))
        if (!issue.isPullRequest && issue.body.text.includes(marker) && after(issue.updatedAt))
          refs.push({ repositoryId: id.repositoryId, kind: "initial", issue: issue.number });
      for (const pr of await gate(() => evidence.listPullRequests({ state: "open" })))
        if (after(pr.updatedAt) && (await initiativeFor(pr.headRef)))
          refs.push({
            repositoryId: id.repositoryId,
            kind: "revision",
            pullRequest: pr.number,
            reviewedHead: pr.headSha,
          });
      return refs;
    },
    async specification(issue) {
      const spec = specificationProtocol(trusted());
      if (!spec)
        throw new d.LifecycleError("refused", "config-invalid", "no specification section");
      try {
        const r = await readSpecificationIssue(gh().evidence, spec, issue);
        return {
          issue,
          open: r.issue.state === "open",
          digestMatches: r.verified,
          ticket: r.verification?.ticketId ?? null,
          digest: r.verification?.digest ?? null,
          isPullRequest: false,
        };
      } catch (error) {
        if (error instanceof GitHubAdapterError && error.code === "wrong-target")
          return {
            issue,
            open: false,
            digestMatches: false,
            ticket: null,
            digest: null,
            isPullRequest: true,
          };
        if (error instanceof GitHubAdapterError)
          throw new d.LifecycleError("failed", "github-failed", error.message);
        throw error;
      }
    },
    async pullRequest(number) {
      const t = trusted();
      const pr = await gate(() => gh().evidence.getPullRequest(number));
      const full = `${t.repository.owner}/${t.repository.name}`.toLowerCase();
      return {
        number,
        open: pr.state === "open",
        merged: pr.merged,
        headSha: pr.head.sha,
        baseBranch: pr.base.ref,
        sameRepository: (pr.head.repository ?? "").toLowerCase() === full,
        initiative: await initiativeFor(pr.head.ref),
      };
    },
    async latestReview(number) {
      const r = await services.advisoryReviews({ pr: number, select: "latest" });
      if (!r.ok) {
        if (r.error.code === "not-found") return null;
        throw new d.LifecycleError("failed", r.error.code, r.error.message);
      }
      const review = (r.value as { review?: Record<string, unknown> }).review;
      if (
        !review ||
        typeof review.reviewedHeadSha !== "string" ||
        typeof review.reviewDigest !== "string"
      )
        return null;
      return {
        commentId: review.commentId as number,
        reviewedHead: review.reviewedHeadSha,
        digest: review.reviewDigest,
        verdict: review.verdict as DispatchModule.ReviewState["verdict"],
        trusted: review.integrity === "verified" && review.provenance === "trusted_author",
        stale: review.stale === true,
      };
    },
    async comments(issue) {
      const list = await gate(() => gh().evidence.listIssueComments(issue));
      return list.map((c) => ({ commentId: c.id, body: c.body.text }));
    },
    async trustedKeys() {
      const a = trusted().security.authorization;
      return a?.mode === "owner-grant"
        ? a.trustedKeys.map((k) => ({ keyId: k.keyId, publicKeyPem: k.publicKeyPem }))
        : [];
    },
  };

  const lifecycle: DispatchModule.LifecyclePort = {
    async prepare(input) {
      if (input.kind === "revision") {
        const v = unwrap(
          d,
          await services.revise({
            pr: input.pullRequest as number,
            ...(input.reviewedHead ? { reviewedHead: input.reviewedHead } : {}),
          }),
        );
        return { initiative: v.initiative, checkout: v.checkout };
      }
      const started = await services.start({
        id: input.ticket,
        issue: input.issue,
        expectDigest: input.specDigest,
      });
      if (started.ok)
        return { initiative: started.value.initiative, checkout: started.value.checkout };
      // An explicit retry finds its own initiative started: reuse it only if it is the same work.
      const existing = await ctx.state.get(input.ticket);
      if (
        started.error.code === "conflict" &&
        existing &&
        !existing.cleanedAt &&
        existing.specification?.issueNumber === input.issue &&
        existing.specification.digest === input.specDigest &&
        existing.publications.length === 0
      )
        return { initiative: existing.operationId, checkout: existing.checkout };
      return unwrap(d, started);
    },
    async status(initiative) {
      const v = unwrap(d, await services.status({ id: initiative })) as {
        stage?: unknown;
        checkout?: unknown;
        lastPublication?: { prNumber?: unknown } | null;
      };
      return {
        stage: typeof v.stage === "string" ? v.stage : "unknown",
        checkout: typeof v.checkout === "string" ? v.checkout : null,
        pullRequest:
          typeof v.lastPublication?.prNumber === "number" ? v.lastPublication.prNumber : null,
      };
    },
    async head(checkout) {
      // Git in a checkout an agent wrote: no credential in the environment, and nothing the
      // checkout's own config could make Git run (fsmonitor, hooks).
      const sha = safeGit(checkout, ["rev-parse", "HEAD"]);
      const porcelain = safeGit(checkout, ["status", "--porcelain", "--untracked-files=normal"]);
      const dirs = safeGit(checkout, [
        "rev-parse",
        "--path-format=absolute",
        "--git-dir",
        "--git-common-dir",
      ]);
      if (sha.status !== 0 || porcelain.status !== 0 || dirs.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "the checkout's head could not be read");
      const [gitDir, commonDir] = dirs.stdout.trim().split("\n") as [string, string];
      return {
        sha: sha.stdout.trim(),
        clean: porcelain.stdout.trim() === "",
        // A commit writes its worktree's own Git directory and the shared objects, refs and logs.
        gitWritable: [gitDir, ...["objects", "refs", "logs"].map((d) => `${commonDir}/${d}`)],
        gitDirs: gitDir === commonDir ? [gitDir] : [gitDir, commonDir],
      };
    },
    async agentSettingsChanged(initiative) {
      const record = await ctx.state.get(initiative);
      if (!record) throw new d.LifecycleError("refused", "not-found", "no such initiative");
      // The agent clients' own settings must be the base's: a pull request head (or an earlier
      // run) cannot loosen the permissions or remove the hooks the next agent runs under.
      const r = safeGit(record.checkout, [
        "diff",
        "--name-only",
        record.base.sha,
        "HEAD",
        "--",
        ...AGENT_SETTINGS_PATHS,
      ]);
      if (r.status !== 0)
        throw new d.LifecycleError("failed", "git-failed", "agent settings could not be compared");
      return r.stdout.split("\n").filter(Boolean);
    },
    async verify(initiative) {
      const r = await services.verify({ id: initiative });
      // A failing validation is a result, not an error.
      if (!r.ok && r.error.code === "validation-failed")
        return { status: "FAIL", commit: String(r.error.detail.commit ?? "") };
      const v = unwrap(d, r);
      return { status: v.status, commit: v.commit };
    },
    async deliver(input) {
      const v = unwrap(
        d,
        await services.deliver({
          id: input.initiative,
          title: input.title,
          raw: input.result,
          draft: input.draft,
          execute: input.execute,
        }),
      );
      return { delivery: v.delivery, pullRequest: v.pullRequest ?? null };
    },
  };
  return { tracker, lifecycle };
}

function uid(): number | undefined {
  return typeof process.getuid === "function" ? process.getuid() : undefined;
}

export async function dispatch(rt: Runtime, options: DispatchOptions): Promise<CommandResult> {
  const d = await load();
  const file = options.config ?? d.defaultPaths(rt.env).config;
  let config: DispatchModule.DispatchConfig;
  try {
    config = d.loadDispatchConfig(file, { uid: uid() });
  } catch (error) {
    // `doctor` diagnoses: a missing or unsafe configuration is its first failed check.
    if (error instanceof d.ConfigError && options.action === "doctor")
      return {
        result: {
          action: "doctor",
          schema: d.SCHEMAS.result,
          ok: false,
          checks: [{ id: "config", status: "fail", detail: `${error.message} (${error.code})` }],
          next: `write ${file} (mode 600): see docs/guides/local-dispatch.md`,
        },
        exit: EXIT.refused,
      };
    if (error instanceof d.ConfigError)
      return fail(CODE_MAP[error.code] ?? "config-invalid", error.message, error.detail);
    throw error;
  }
  const store = d.createDispatchStore({
    directory: d.stateDirectoryOf(config, rt.env),
    clock: () => rt.now(),
  });
  const sinks: DispatchModule.EventSink[] = [];
  if (config.events.mode === "local-jsonl" && config.events.path) {
    const target = config.events.path;
    const { appendFileSync } = await import("node:fs");
    sinks.push({
      async publish(event) {
        appendFileSync(target, `${JSON.stringify(event)}\n`, { mode: 0o600 });
      },
    });
  }
  const dispatcher = d.createDispatcher({
    config,
    store,
    agents: new d.AgentRegistry(d.BUILT_IN_AGENTS),
    repositories: (_key, entry) => ports(d, rt, entry),
    processes: d.systemProcesses,
    clock: () => rt.now(),
    env: rt.env,
    sinks,
  });
  const needJob = () => options.job ?? fail("usage", `dispatch ${options.action} needs a job id`);
  const run = async (): Promise<Record<string, unknown>> => {
    switch (options.action) {
      case "doctor":
        return dispatcher.doctor({ offline: options.offline === true });
      case "scan":
        return dispatcher.scan({ record: options.record === true });
      case "status":
        return dispatcher.status();
      case "inspect":
        return dispatcher.inspect(needJob());
      case "events":
        return dispatcher.events({
          ...(options.since ? { since: options.since } : {}),
          ...(options.limit ? { limit: options.limit } : {}),
        });
      case "pause":
        return dispatcher.pause();
      case "resume":
        return dispatcher.resume();
      case "cancel":
        return dispatcher.cancel(needJob());
      case "retry":
        return dispatcher.retry(needJob(), { execute: options.execute === true });
      case "recover":
        return dispatcher.recover(needJob(), {
          execute: options.execute === true,
          terminate: options.terminate === true,
          confirm: options.confirm === true,
        });
      case "enqueue": {
        let raw: string;
        try {
          raw = options.request ? readFileSync(options.request, "utf8") : (options.stdin?.() ?? "");
        } catch {
          return fail("usage", "the enqueue request could not be read");
        }
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          return fail("usage", "the enqueue request is not JSON");
        }
        return dispatcher.enqueue(value);
      }
      case "authorize": {
        let envelope: unknown;
        if (options.grant) {
          try {
            envelope = JSON.parse(readFileSync(options.grant, "utf8"));
          } catch {
            return fail("usage", `${options.grant} is not a readable JSON authorization`);
          }
        }
        if (options.delivery && !(d.DELIVERY_MODES as readonly string[]).includes(options.delivery))
          fail("usage", `--delivery is one of ${d.DELIVERY_MODES.join(", ")}`);
        return dispatcher.authorize({
          ...(options.job ? { jobId: options.job } : {}),
          ...(options.repository ? { repository: options.repository } : {}),
          ...(options.issue !== undefined ? { issue: options.issue } : {}),
          ...(options.pr !== undefined ? { pullRequest: options.pr } : {}),
          ...(options.expectDigest ? { expectDigest: options.expectDigest } : {}),
          ...(options.expectHead ? { expectHead: options.expectHead } : {}),
          ...(envelope !== undefined ? { envelope } : {}),
          ...(options.client ? { agents: options.client.split(",").filter(Boolean) } : {}),
          ...(options.delivery
            ? { delivery: options.delivery as DispatchModule.DeliveryMode }
            : {}),
          ...(options.hours !== undefined ? { hours: options.hours } : {}),
          ...(options.launches !== undefined ? { maxLaunches: options.launches } : {}),
        });
      }
      case "run": {
        if (!options.once) fail("usage", "dispatch run takes --once (the loop is dispatch watch)");
        return dispatcher.runOnce({ execute: options.execute === true });
      }
      case "watch": {
        if (!options.execute)
          fail("usage", "dispatch watch runs jobs: pass --execute (dispatch run --once plans one)");
        const drain = new AbortController();
        const abort = new AbortController();
        // First signal: drain (no new job; running ones finish). Second: cancel running ones too.
        const onSignal = () => (drain.signal.aborted ? abort.abort() : drain.abort());
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
        try {
          await dispatcher.retain();
          return await dispatcher.watch({
            drain: drain.signal,
            abort: abort.signal,
            ...(options.maxCycles !== undefined ? { maxCycles: options.maxCycles } : {}),
          });
        } finally {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
        }
      }
    }
  };
  try {
    const result = await run();
    return { result: { action: options.action, ...result } };
  } catch (error) {
    if (error instanceof d.DispatchError)
      throw new CliError(CODE_MAP[error.code] ?? "policy-denied", error.message, error.detail);
    if (error instanceof d.LifecycleError) {
      // The lifecycle's own code and exit class pass through; anything else is classed by kind.
      const code: ErrorCode = Object.hasOwn(ERROR_CODES, error.code)
        ? (error.code as ErrorCode)
        : error.kind === "refused"
          ? "policy-denied"
          : error.kind === "incomplete"
            ? "incomplete"
            : "io";
      throw new CliError(code, error.message, error.detail);
    }
    if (error instanceof d.StoreConflict)
      throw new CliError("conflict", error.message, { reason: error.reason });
    throw error;
  }
}

/** The queue, a job, and each action's answer as people read them (`--json` keeps everything). */
export function renderDispatch(result: Record<string, unknown>): string {
  const action = result.action;
  const lines: string[] = [];
  const rows = (items: unknown) =>
    Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
  if (action === "status") {
    const limits = result.limits as { globalConcurrent?: number } | undefined;
    const counts = Object.entries((result.counts as Record<string, number>) ?? {})
      .map(([k, v]) => `${v} ${k}`)
      .join(", ");
    lines.push(
      "comforge dispatch",
      `  dispatcher: ${result.enabled ? "enabled" : "disabled"} · paused: ${result.paused ? "yes" : "no"} · active ${result.active} / ${limits?.globalConcurrent ?? "?"}${counts ? ` · ${counts}` : ""}`,
    );
    for (const src of rows(result.sources)) {
      const last = Object.entries((src.lastScan as Record<string, string | null>) ?? {})
        .map(([k, v]) => `${k} ${v ?? "never"}`)
        .join(", ");
      lines.push(`  source: ${src.kind} every ${src.pollIntervalSeconds} s · last scan: ${last}`);
    }
    const jobs = rows(result.jobs);
    if (jobs.length === 0) lines.push("  no jobs");
    for (const j of jobs) {
      const where =
        j.kind === "revision"
          ? `PR ${j.pullRequest} · reviewed head ${String(j.reviewedHead ?? "").slice(0, 7)}`
          : `issue ${j.issue}`;
      const auth = j.authorization as { source: string; expiresAt: string } | null;
      const detail =
        j.state === "awaiting_authorization"
          ? "authorization missing"
          : j.state === "ready" && auth
            ? `${auth.source} authorization until ${auth.expiresAt}`
            : `${j.agent ?? "no agent yet"} · attempt ${j.attempts}`;
      lines.push(
        `  ${String(j.ticket).padEnd(22)} ${String(j.state).toUpperCase().padEnd(24)} ${j.repository} / ${where} · ${detail}${j.reason ? ` · ${j.reason}` : ""}`,
        `    ${j.jobId}`,
      );
    }
    lines.push(
      "  actions: inspect JOB · authorize JOB · pause · cancel JOB · recover JOB · retry JOB",
    );
    return `${lines.join("\n")}\n`;
  }
  if (action === "inspect") {
    const j = result.job as Record<string, unknown> & {
      candidate: Record<string, unknown> & { revision?: Record<string, unknown> };
      authorization: {
        authorization: Record<string, unknown>;
        source: Record<string, unknown>;
        launchesUsed: number;
      } | null;
      attempts: Record<string, unknown>[];
      lease: { expiresAt: string } | null;
      delivery: { result: string } | null;
    };
    const c = j.candidate;
    const a = j.authorization;
    const last = j.attempts.at(-1);
    const where = c.kind === "revision" ? `PR ${c.revision?.pullRequest}` : `issue ${c.issue}`;
    const at = Date.parse(String(result.at ?? ""));
    const elapsed =
      last && !last.endedAt && Number.isFinite(at)
        ? ` · running ${Math.round((at - Date.parse(String(last.startedAt))) / 60000)} min`
        : "";
    lines.push(
      `comforge dispatch · ${c.ticket} · ${String(j.state).toUpperCase()}${j.reason ? ` (${j.reason})` : ""}`,
      `  job: ${j.operationId}`,
      `  work: ${c.repository} / ${where} · ${c.kind}`,
      c.kind === "revision"
        ? `  reviewed head: ${c.revision?.reviewedHead} · review digest ${c.revision?.reviewDigest}`
        : `  specification digest: ${c.specDigest}`,
      `  authorization: ${a ? `${a.source.kind} · ${a.authorization.delivery} delivery · launches ${a.launchesUsed}/${a.authorization.maxLaunches} · expires ${a.authorization.expiresAt}` : "none"}`,
      `  agent: ${j.agent ?? "-"}${last ? ` · attempt ${last.n} (${last.phase})${elapsed} · exit ${JSON.stringify(last.exit)}` : ""}${j.lease ? ` · lease until ${j.lease.expiresAt}` : ""}`,
      `  lifecycle: ${j.initiative ?? "-"} · head ${j.head ? String(j.head).slice(0, 12) : "-"} · PR ${j.pullRequest ?? "-"}`,
      `  next: ${nextStep(j)}`,
    );
    return `${lines.join("\n")}\n`;
  }
  if (action === "doctor") {
    lines.push(`comforge dispatch doctor: ${result.ok ? "ok" : "problems found"}`);
    for (const c of rows(result.checks))
      lines.push(`  ${String(c.status).padEnd(5)} ${String(c.id).padEnd(24)} ${c.detail}`);
    if (result.next) lines.push(`  next: ${result.next}`);
    return `${lines.join("\n")}\n`;
  }
  if (action === "scan") {
    const items = rows(result.items);
    lines.push(`comforge dispatch scan: ${items.length} item(s)`);
    for (const i of items) {
      const c = (i.candidate as Record<string, unknown> | undefined) ?? {};
      const what = c.ticket
        ? `${c.ticket} ${c.kind === "revision" ? `PR ${c.pullRequest}` : `issue ${c.issue}`}`
        : JSON.stringify(i.ref ?? {});
      lines.push(
        `  ${String(i.action).padEnd(18)} ${i.repository} · ${what}${i.state ? ` · ${i.state}` : ""}${i.reason ? ` · ${i.reason}` : ""}${i.jobId ? ` · ${i.jobId}` : ""}`,
      );
      if (c.reviewedHead) lines.push(`    reviewed head ${c.reviewedHead}`);
      else if (c.specDigest) lines.push(`    digest ${c.specDigest}`);
    }
    return `${lines.join("\n")}\n`;
  }
  if (action === "run") {
    const j = result.job as Record<string, unknown> | null;
    lines.push(
      `comforge dispatch run: ${result.ran ? "ran" : `nothing run (${result.reason})`}`,
      ...(j ? [`  ${j.ticket} · ${j.state}${j.reason ? ` (${j.reason})` : ""} · ${j.jobId}`] : []),
      ...(result.reason === "planned" ? ["  next: dispatch run --once --execute"] : []),
    );
    return `${lines.join("\n")}\n`;
  }
  lines.push(`comforge dispatch ${String(action)}`);
  for (const [key, value] of Object.entries(result))
    if (key !== "action" && value !== undefined)
      lines.push(
        `  ${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`,
      );
  return `${lines.join("\n")}\n`;
}

function nextStep(
  j: Record<string, unknown> & {
    candidate: Record<string, unknown> & { revision?: Record<string, unknown> };
    delivery: { result: string } | null;
  },
): string {
  const id = String(j.operationId);
  switch (j.state) {
    case "awaiting_authorization":
      return j.candidate.kind === "revision"
        ? `read the review, then: comforge dispatch authorize ${id} --expect-head ${j.candidate.revision?.reviewedHead}`
        : `read issue #${j.candidate.issue}, then: comforge dispatch authorize ${id} --expect-digest ${j.candidate.specDigest}`;
    case "ready":
      return "comforge dispatch run --once --execute, or a running dispatch watch";
    case "blocked":
    case "failed":
      return `read the reason; comforge dispatch retry ${id} --execute once the cause is fixed`;
    case "uncertain":
      return `comforge dispatch recover ${id} (plan), then --execute; for a delivery, comforge recover ${j.initiative ?? "TICKET"} first`;
    case "completed":
      return j.delivery?.result === "complete"
        ? "people review the pull request; the dispatcher never merges"
        : `verified, not delivered: comforge deliver ${j.initiative ?? "TICKET"} --title … --result … (plan first)`;
    default:
      return "none";
  }
}
