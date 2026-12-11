/**
 * `comforge tdd`: the nested test-driven cycle of an initiative started with a TDD policy
 * (workflow.tdd, or `start --tdd MODE`). Every RED and GREEN judgement reads a run this command
 * executed itself, with the trusted runner command pinned at start; an agent's own exit status or
 * JSON is never evidence. State changes are compare-and-swap updates of the initiative record.
 *
 * observe: violations are recorded (evidence classification, `violations` in the result) and
 * the cycle still advances. enforce: a violation refuses the transition (`policy-denied`,
 * `detail.reason` a stable tdd-* code); the rejected attempt is still recorded.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { authorizeWrites, commandGrantTemplate } from "../authorization.ts";
import type { ComforgeConfig } from "../config.ts";
import { type CommandContext, loadInitiative, requireCheckout } from "../context.ts";
import { fail } from "../errors.ts";
import { canonical } from "../json.ts";
import { childEnv, git } from "../runtime.ts";
import { type InitiativeRecord, nowIso } from "../state.ts";
import {
  type Abandonment,
  type Authority,
  appendEvidence,
  beginCycle,
  type Cycle,
  changedPaths,
  countTests,
  digestFiles,
  type Excusal,
  type ExcusalAction,
  expandRunner,
  expectationHints,
  expectationProblem,
  type FileDigests,
  hasAcceptedEvidence,
  type Judgement,
  judgeGreen,
  judgeRed,
  nextAction,
  openCycle,
  pick,
  type RunEvidence,
  selectChanged,
  sha256,
  TDD_EVIDENCE_SCHEMA,
  TDD_REASONS,
  type TddReason,
  type TddState,
  tddRequest,
  tddSummary,
  usesChanged,
} from "../tdd/policy.ts";
import type { Tristate } from "../tdd/recommend.ts";
import { MAX_REPORT_BYTES, parseReport } from "../tdd/reports.ts";
import {
  changedOfClass,
  changedWithState,
  protectedFiles,
  runnerFilesChanged,
  workspaceDigest,
} from "../tdd/workspace.ts";
import { type CommandResult, credentialVariables } from "./lifecycle.ts";
import { tddRecommend } from "./tddRecommend.ts";

type Ctx = CommandContext;

async function loadTdd(
  ctx: Ctx,
  id: string,
): Promise<{ record: InitiativeRecord; trusted: ComforgeConfig; tdd: TddState; checkout: string }> {
  const { record, trusted } = await loadInitiative(ctx, id);
  if (!record.tdd)
    return fail("policy-denied", `${id} runs without a TDD policy; start it with --tdd`, {
      reason: "tdd-phase-transition-denied",
      initiative: id,
    });
  return { record, trusted, tdd: record.tdd, checkout: requireCheckout(record) };
}

const refuse = (reason: TddReason, message: string, detail: Record<string, unknown> = {}): never =>
  fail("policy-denied", message, { reason, meaning: TDD_REASONS[reason], ...detail });

/** The open cycle, which must be in `phase`. */
function requirePhase(tdd: TddState, phase: Cycle["phase"], action: string, id: string): Cycle {
  const open = openCycle(tdd);
  if (!open || open.phase !== phase)
    return refuse(
      "tdd-phase-transition-denied",
      `${action} needs a cycle in ${phase}${open ? `; cycle ${open.number} is ${open.phase}` : "; no cycle is open"}`,
      { next: nextAction(tdd, id) },
    );
  return open;
}

/** Applies `change` to the open cycle of the stored record, refusing if another process moved it. */
async function updateCycle(
  ctx: Ctx,
  id: string,
  cycle: Cycle,
  expectedPhase: Cycle["phase"],
  change: (c: Cycle, tdd: TddState) => void,
): Promise<InitiativeRecord> {
  return ctx.state.update(id, (r) => {
    const c = r.tdd?.cycles.find((x) => x.number === cycle.number);
    if (!r.tdd || !c || c.phase !== expectedPhase || c.outcome !== undefined)
      fail("conflict", `cycle ${cycle.number} changed concurrently; rerun`, { initiative: id });
    change(c as Cycle, r.tdd as TddState);
  });
}

// --- status ------------------------------------------------------------------------------

export async function tddStatus(ctx: Ctx, options: { id: string }): Promise<CommandResult> {
  const record = await ctx.state.get(options.id);
  if (!record) return fail("not-found", `${options.id} has no local state; run comforge start`);
  if (!record.tdd) return { result: { initiative: options.id, tdd: null } };
  return { result: { initiative: options.id, tdd: tddSummary(record.tdd, options.id) } };
}

// --- begin -------------------------------------------------------------------------------

export async function tddBegin(
  ctx: Ctx,
  options: {
    id: string;
    criterion: string;
    expect: string[];
    allowMissing?: boolean;
    acceptDirty?: boolean;
    reason?: string;
    grantFile?: string;
  },
): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const { head } = workspaceDigest(ctx.rt, checkout);
  const production = changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"]);
  const input = {
    criterion: options.criterion,
    expect: options.expect,
    allowMissing: options.allowMissing === true,
    head,
    production,
    at: nowIso(ctx.rt.now()),
  };
  const t = beginCycle(tdd, { ...input, acceptDirty: false });
  let acceptance: Excusal | undefined;
  const violations: string[] = [];
  if (!t.ok) {
    if (t.reason !== "tdd-implementation-before-red")
      return refuse(t.reason, t.message, { next: nextAction(tdd, options.id) });
    // Production changes no completed cycle covers. Enforce: they are refused, or let through
    // only by an owner grant for exactly these files. Observe: recorded, never authorized.
    const previous = [...tdd.cycles].reverse().find((c) => c.endProduction)?.endProduction ?? {};
    const paths = pick(production, changedPaths(previous, production));
    if (tdd.mode === "observe") {
      violations.push(`${t.reason}: ${t.message}`);
      acceptance = excusal(
        "accept-dirty",
        "recorded in observe mode",
        paths,
        "",
        { mode: "observe" },
        input.at,
      );
    } else {
      if (!options.acceptDirty)
        return refuse(t.reason, t.message, {
          paths: Object.keys(paths),
          next: "revert them, or ask the owner for a tdd-exception grant and rerun with --accept-dirty --reason TEXT --grant FILE",
        });
      const reason = requireReason(options.reason ?? "");
      const request = tddRequest({
        initiative: record.operationId,
        action: "accept-dirty",
        cycle: tdd.cycles.length + 1,
        criterion: options.criterion,
        reason,
        paths,
      });
      const authority = await authorizeTdd(
        ctx,
        trusted,
        record,
        checkout,
        "accept-dirty",
        request,
        options.grantFile,
      );
      acceptance = excusal("accept-dirty", reason, paths, request.digest, authority, input.at);
    }
  }
  const updated = await ctx.state.update(options.id, (r) => {
    const live = r.tdd as TddState;
    const again = beginCycle(live, { ...input, acceptDirty: acceptance !== undefined });
    if (!again.ok) fail("conflict", `${again.message} (changed concurrently)`);
    const cycle = (again as { value: Cycle }).value;
    if (acceptance) cycle.baseline.acceptance = acceptance;
    live.cycles.push(cycle);
  });
  const cycle = (updated.tdd as TddState).cycles.at(-1) as Cycle;
  return {
    result: {
      initiative: options.id,
      cycle: cycle.number,
      criterion: cycle.criterion,
      phase: cycle.phase,
      baseline: {
        head,
        production: Object.keys(production).length,
        accepted: cycle.baseline.accepted,
        ...(acceptance ? { authority: acceptance.authority } : {}),
      },
      ...(violations.length > 0 ? { violations } : {}),
      next: nextAction(updated.tdd as TddState, options.id),
    },
  };
}

// --- run ---------------------------------------------------------------------------------

type Selection = NonNullable<RunEvidence["selection"]>;

/**
 * What must hold before the runner may produce evidence, checked before every run: the trusted
 * runner files are the base's (a changed wrapper could manufacture a report), and a `{changed}`
 * command has a usable selection, computed against the initiative's recorded base, never a moving
 * branch. Refused, not recorded: no run happened, so there is no evidence to judge.
 */
function preflight(
  ctx: Ctx,
  record: InitiativeRecord,
  tdd: TddState,
  checkout: string,
  kind: RunEvidence["kind"],
): Selection | null {
  const runnerChanged = runnerFilesChanged(ctx.rt, checkout, record.base.sha, tdd.policy);
  if (runnerChanged.length > 0)
    return refuse(
      "tdd-policy-write",
      `trusted runner files differ from the initiative's base: ${runnerChanged.slice(0, 10).join(", ")}; restore them before running`,
      { paths: runnerChanged.slice(0, 50) },
    );
  if (!usesChanged(tdd.policy.runner)) return null;
  const s = selectChanged(tdd.policy, changedWithState(ctx.rt, checkout, record.base.sha));
  if (s.problems.length > 0)
    return refuse(
      kind === "red" ? "tdd-invalid-red-evidence" : "tdd-invalid-green-evidence",
      `${s.problems[0]}; the runner was not run`,
      { problems: s.problems, deleted: s.deleted.slice(0, 50) },
    );
  return {
    files: s.files,
    deleted: s.deleted,
    digest: sha256(canonical({ files: s.files, deleted: s.deleted })),
  };
}

/** Executes the pinned runner in the checkout and normalizes what it reported. */
function execute(
  ctx: Ctx,
  trusted: ComforgeConfig,
  tdd: TddState,
  checkout: string,
  selection: Selection | null,
): {
  exitStatus: number | null;
  timedOut: boolean;
  durationMs: number;
  report: ReturnType<typeof parseReport>;
  outputSha256: string;
  command: string[];
  selection: Selection | null;
} {
  const runner = tdd.policy.runner;
  if (!runner)
    return fail("config-invalid", "the pinned TDD policy has no runner", {
      reason: "tdd-state-unavailable",
    });
  const scratch = mkdtempSync(path.join(tmpdir(), "comforge-tdd-"));
  const reportFile = path.join(scratch, runner.kind === "vitest" ? "report.json" : "report.xml");
  const argv = expandRunner(runner.run, reportFile, selection?.files ?? []);
  try {
    ctx.checkpoint();
    const started = ctx.rt.now();
    const r = ctx.rt.run(argv[0] as string, argv.slice(1), {
      cwd: checkout,
      env: {
        ...childEnv(ctx.rt.env, { dropCredentials: credentialVariables(trusted) }),
        COMFORGE_TDD: "1",
      },
      timeoutMs: runner.timeoutSeconds * 1000,
    });
    const durationMs = ctx.rt.now() - started;
    let reportText: string | null = null;
    if (existsSync(reportFile) && statSync(reportFile).size <= MAX_REPORT_BYTES)
      reportText = readFileSync(reportFile, "utf8");
    const report = parseReport(runner.kind, {
      stdout: r.stdout,
      stderr: r.stderr,
      report: reportText,
      root: checkout,
    });
    return {
      exitStatus: r.status,
      timedOut: r.timedOut,
      durationMs,
      report,
      outputSha256: sha256(`${r.stdout}\0${r.stderr}\0${reportText ?? ""}`),
      command: runner.run,
      selection,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function evidenceOf(
  ctx: Ctx,
  record: InitiativeRecord,
  tdd: TddState,
  cycle: Cycle,
  kind: RunEvidence["kind"],
  run: ReturnType<typeof execute>,
  judgement: Judgement,
  workspace: { head: string; digest: string },
): RunEvidence {
  return {
    schema: TDD_EVIDENCE_SCHEMA,
    kind,
    initiative: record.operationId,
    cycle: cycle.number,
    criterion: cycle.criterion,
    base: record.base.sha,
    head: workspace.head,
    workspace: workspace.digest,
    policy: tdd.policyDigest,
    runner: {
      kind: tdd.policy.runner?.kind ?? "generic",
      command: run.command,
      structured: run.report.structured,
    },
    ...(run.selection
      ? {
          selection: {
            files: run.selection.files.slice(0, 200),
            deleted: run.selection.deleted.slice(0, 50),
            digest: run.selection.digest,
          },
        }
      : {}),
    exitStatus: run.exitStatus,
    timedOut: run.timedOut,
    durationMs: run.durationMs,
    outputSha256: run.outputSha256,
    counts: countTests(run.report.tests),
    tests: judgement.tests,
    ...(run.report.suiteFailures.length > 0
      ? { suiteFailures: run.report.suiteFailures.slice(0, 20) }
      : {}),
    classification: judgement.classification,
    problems: judgement.problems.slice(0, 20),
    at: nowIso(ctx.rt.now()),
  };
}

/** Targets of every completed cycle: a later GREEN must keep them passing. */
const priorTargets = (tdd: TddState, except: number) =>
  tdd.cycles
    .filter((c) => c.number !== except && c.outcome === "complete")
    .flatMap((c) => c.targets ?? []);

function protectedChanges(tdd: TddState, cycle: Cycle, now: FileDigests): string[] {
  if (!tdd.policy.protectTests || !cycle.protected) return [];
  return changedPaths(cycle.protected.files, now);
}

function outcome(
  tdd: TddState,
  record: InitiativeRecord,
  cycle: Cycle,
  evidence: RunEvidence,
  extra: Record<string, unknown> = {},
): CommandResult {
  const ok = evidence.classification === "accepted";
  const result = {
    initiative: record.operationId,
    cycle: cycle.number,
    criterion: cycle.criterion,
    kind: evidence.kind,
    classification: evidence.classification,
    counts: evidence.counts,
    tests: evidence.tests,
    problems: evidence.problems,
    ...extra,
  };
  if (ok || tdd.mode === "observe")
    return { result: ok ? result : { ...result, violations: evidence.problems } };
  return refuse(
    evidence.classification as TddReason,
    `${evidence.kind.toUpperCase()} was not verified: ${evidence.problems.slice(0, 3).join("; ")}`,
    result,
  );
}

export async function tddRed(ctx: Ctx, options: { id: string }): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const cycle = requirePhase(tdd, "test-authoring", "tdd red", options.id);
  const production = changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"]);
  const early = changedPaths(cycle.baseline.production, production);
  const workspace = workspaceDigest(ctx.rt, checkout);
  // The tests as written are what RED freezes: a run that rewrites them (a snapshot update, a
  // generated fixture) proves nothing about the files it leaves behind.
  const before = protectedFiles(ctx.rt, checkout, tdd.policy);
  const selection = preflight(ctx, record, tdd, checkout, "red");
  const run = execute(ctx, trusted, tdd, checkout, selection);
  let judgement = judgeRed(cycle, run);
  const rewritten = changedPaths(before, protectedFiles(ctx.rt, checkout, tdd.policy));
  if (rewritten.length > 0)
    judgement = {
      ...judgement,
      classification: "tdd-invalid-red-evidence",
      problems: [
        `the run changed protected files: ${rewritten.slice(0, 10).join(", ")}`,
        ...judgement.problems,
      ],
    };
  if (early.length > 0)
    judgement = {
      ...judgement,
      classification: "tdd-implementation-before-red",
      problems: [
        `production files changed during test authoring: ${early.slice(0, 10).join(", ")}`,
        ...judgement.problems,
      ],
    };
  const evidence = evidenceOf(ctx, record, tdd, cycle, "red", run, judgement, workspace);
  const advance = evidence.classification === "accepted" || tdd.mode === "observe";
  const frozen = advance ? before : null;
  await updateCycle(ctx, options.id, cycle, "test-authoring", (c) => {
    appendEvidence(c, evidence);
    if (!advance) return;
    c.phase = "red-verified";
    c.targets = evidence.tests;
    c.protected = { digest: digestFiles(frozen as FileDigests), files: frozen as FileDigests };
  });
  // Advice only: never stored as evidence, never a match. It names a likely split identity.
  const hints =
    evidence.classification === "accepted"
      ? []
      : expectationHints(cycle.expect, run.report.tests, options.id);
  return outcome(tdd, record, cycle, evidence, {
    ...(advance ? { phase: "red-verified", protectedFiles: Object.keys(frozen ?? {}).length } : {}),
    ...(hints.length > 0 ? { hints } : {}),
  });
}

export async function tddGreen(ctx: Ctx, options: { id: string }): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const cycle = requirePhase(tdd, "red-verified", "tdd green", options.id);
  return verifyGreen(ctx, record, trusted, tdd, checkout, cycle, "green");
}

export async function tddRefactor(
  ctx: Ctx,
  options: { id: string; noOp?: boolean },
): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const cycle = requirePhase(tdd, "green-verified", "tdd refactor", options.id);
  if (options.noOp) {
    const now = workspaceDigest(ctx.rt, checkout);
    if (now.digest !== cycle.greenWorkspace)
      return refuse(
        "tdd-verification-incomplete",
        "the checkout changed since GREEN; a refactor needs revalidation (run without --no-op)",
      );
    const endProduction = changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, [
      "production",
    ]);
    await updateCycle(ctx, options.id, cycle, "green-verified", (c) => {
      c.phase = "cycle-complete";
      c.outcome = "complete";
      c.closedAt = nowIso(ctx.rt.now());
      c.endProduction = endProduction;
    });
    return {
      result: {
        initiative: options.id,
        cycle: cycle.number,
        criterion: cycle.criterion,
        kind: "refactor",
        classification: "accepted",
        noOp: true,
        phase: "cycle-complete",
      },
    };
  }
  return verifyGreen(ctx, record, trusted, tdd, checkout, cycle, "refactor");
}

async function verifyGreen(
  ctx: Ctx,
  record: InitiativeRecord,
  trusted: ComforgeConfig,
  tdd: TddState,
  checkout: string,
  cycle: Cycle,
  kind: "green" | "refactor",
): Promise<CommandResult> {
  const from = kind === "green" ? "red-verified" : "green-verified";
  const workspace = workspaceDigest(ctx.rt, checkout);
  const selection = preflight(ctx, record, tdd, checkout, kind);
  const run = execute(ctx, trusted, tdd, checkout, selection);
  // Checked after the run too: neither the agent nor the run may change a verified test.
  const changedTests = protectedChanges(tdd, cycle, protectedFiles(ctx.rt, checkout, tdd.policy));
  const targets = [...new Set([...(cycle.targets ?? []), ...priorTargets(tdd, cycle.number)])];
  let judgement = judgeGreen(targets, run);
  if (changedTests.length > 0)
    judgement = {
      ...judgement,
      classification: "tdd-protected-test-write",
      problems: [
        `protected files changed after RED: ${changedTests.slice(0, 10).join(", ")}`,
        ...judgement.problems,
      ],
    };
  const evidence = evidenceOf(ctx, record, tdd, cycle, kind, run, judgement, workspace);
  const advance = evidence.classification === "accepted" || tdd.mode === "observe";
  const endProduction =
    advance && kind === "refactor"
      ? changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"])
      : undefined;
  await updateCycle(ctx, record.operationId, cycle, from, (c) => {
    appendEvidence(c, evidence);
    if (!advance) return;
    c.greenWorkspace = workspace.digest;
    // GREEN proved concrete identities: later runs and cycles require exactly these.
    if (evidence.classification === "accepted")
      c.targets = [...new Set([...evidence.tests.filter((t) => t.includes("::"))])].sort();
    if (kind === "green") c.phase = "green-verified";
    else {
      c.phase = "cycle-complete";
      c.outcome = "complete";
      c.closedAt = nowIso(ctx.rt.now());
      c.endProduction = endProduction;
    }
  });
  // Nonblocking scope diagnostic: what this cycle changed in production. Whether that is the
  // minimal implementation is a review judgement; no line or file count is enforced.
  const scope = changedPaths(
    cycle.baseline.production,
    changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"]),
  );
  return outcome(tdd, record, cycle, evidence, {
    ...(advance ? { phase: kind === "green" ? "green-verified" : "cycle-complete" } : {}),
    diagnostics: { productionFilesChanged: scope.length, paths: scope.slice(0, 20) },
  });
}

// --- reset and exceptions ---------------------------------------------------------------

const excusal = (
  action: ExcusalAction,
  reason: string,
  paths: FileDigests,
  request: string,
  authority: Authority,
  at: string,
): Excusal => ({ action, reason, paths, request, authority, at });

/**
 * Authority for an excusal, established independently of whoever runs this command: an owner
 * grant (`--grant FILE`) verified by the @comforge/core grant protocol against the trusted keys,
 * scoped to `tdd-exception` and to this exact request, spending one of its attempts. Without
 * one, or in a repository without owner-grant authorization, the request is refused: a
 * configuration value or the operator running the CLI is not proof of authority. Observe mode
 * records the request as unauthorized instead, because it enforces nothing.
 */
async function authorizeTdd(
  ctx: Ctx,
  trusted: ComforgeConfig,
  record: InitiativeRecord,
  checkout: string,
  action: ExcusalAction,
  request: { body: Record<string, unknown>; digest: string },
  grantFile: string | undefined,
): Promise<Authority> {
  const tdd = record.tdd as TddState;
  if (tdd.mode === "observe") return { mode: "observe" };
  const what = { request: request.body, requestDigest: request.digest };
  const a = trusted.security.authorization;
  if (a?.mode !== "owner-grant")
    return fail(
      "authorization-required",
      `tdd ${action} needs an owner-signed grant; with security.authorization ${a ? `"${a.mode}"` : "unset"} nothing establishes authority independent of the agent running this command`,
      { reason: "tdd-exception-unauthorized", ...what },
    );
  if (!grantFile) {
    const grantTemplate = record.specification
      ? commandGrantTemplate(trusted, {
          ticket: record.ticket,
          issue: record.specification.issueNumber,
          specDigest: record.specification.digest,
          scope: { command: "tdd-exception", action, request: request.digest },
          now: ctx.rt.now(),
        })
      : null;
    return fail(
      "authorization-required",
      `tdd ${action} needs --grant FILE: an owner-signed tdd-exception grant for exactly this request`,
      {
        reason: "tdd-exception-unauthorized",
        ...what,
        ...(grantTemplate ? { grantTemplate } : {}),
      },
    );
  }
  const head = git(ctx.rt, checkout, ["rev-parse", "HEAD"]);
  const granted = await authorizeWrites(ctx, trusted, record, {
    head,
    grantFile,
    command: "tdd-exception",
    tddException: { action, request: request.digest },
  });
  if (granted.mode !== "owner-grant")
    return fail("authorization-required", `tdd ${action} needs an owner grant`, {
      reason: "tdd-exception-unauthorized",
    });
  return {
    mode: "owner-grant",
    grantId: granted.grantId,
    keyId: granted.keyId,
    envelopeDigest: granted.envelopeDigest,
    expiresAt: granted.expiresAt,
  };
}

/**
 * Closes the open cycle as `reset` and reopens its criterion. The new cycle keeps the old cycle's
 * production baseline: production written meanwhile is still implementation before RED, so a
 * reset can never relabel it. Discarding a cycle with no accepted evidence needs no authority;
 * discarding verified evidence needs an owner grant.
 *
 * A reset of a cycle with no accepted evidence may also correct what the reopened cycle expects
 * (`expect`, `allowMissing`; omitted keeps the old value, an explicit empty list or `false` is a
 * change). A verified cycle's expectations are what its evidence proved: correcting them in the
 * same reset is refused, never ignored.
 */
export async function tddReset(
  ctx: Ctx,
  options: {
    id: string;
    reason: string;
    grantFile?: string;
    expect?: string[];
    allowMissing?: boolean;
  },
): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const reason = requireReason(options.reason);
  const open = openCycle(tdd);
  if (!open) return refuse("tdd-phase-transition-denied", "no cycle is open to reset");
  const verified = hasAcceptedEvidence(open);
  const correcting = options.expect !== undefined || options.allowMissing !== undefined;
  if (correcting && verified)
    return refuse(
      "tdd-phase-transition-denied",
      `cycle ${open.number} has accepted evidence: its expectations are what that evidence proved and cannot be corrected by a reset`,
      {
        next: `reset it without --expect/--allow-missing (owner grant), then begin ${open.criterion} again in a later cycle if the criterion changed`,
      },
    );
  const expect = options.expect !== undefined ? [...new Set(options.expect)] : open.expect;
  const allowMissing = options.allowMissing ?? open.allowMissing;
  const expectation = expectationProblem(tdd.mode, expect);
  if (expectation) return refuse("tdd-phase-transition-denied", expectation);
  const corrected: Cycle["corrected"] = correcting
    ? {
        from: open.number,
        ...(options.expect !== undefined ? { expect: { from: open.expect, to: expect } } : {}),
        ...(options.allowMissing !== undefined
          ? { allowMissing: { from: open.allowMissing, to: allowMissing } }
          : {}),
      }
    : undefined;
  const request = tddRequest({
    initiative: record.operationId,
    action: "reset",
    cycle: open.number,
    criterion: open.criterion,
    reason,
    paths: {},
  });
  const authority: Authority = verified
    ? await authorizeTdd(ctx, trusted, record, checkout, "reset", request, options.grantFile)
    : { mode: "unverified-cycle" };
  const at = nowIso(ctx.rt.now());
  const updated = await updateCycle(ctx, options.id, open, open.phase, (c, live) => {
    // Evidence accepted since this command read the cycle changes what the reset may do.
    if (hasAcceptedEvidence(c) !== verified)
      fail("conflict", `cycle ${open.number} changed concurrently; rerun`, {
        initiative: options.id,
      });
    c.outcome = "reset";
    c.closedAt = at;
    c.exception = excusal("reset", reason, {}, request.digest, authority, at);
    live.cycles.push({
      number: live.cycles.length + 1,
      criterion: c.criterion,
      expect,
      allowMissing,
      phase: "test-authoring",
      startedAt: at,
      baseline: { ...c.baseline, head: c.baseline.head },
      evidence: [],
      ...(corrected ? { corrected } : {}),
    });
  });
  return {
    result: {
      initiative: options.id,
      reset: open.number,
      cycle: (updated.tdd as TddState).cycles.length,
      phase: "test-authoring",
      authority,
      ...(corrected ? { corrected } : {}),
      next: nextAction(updated.tdd as TddState, options.id),
    },
  };
}

/**
 * Abandons the open cycle when it holds no accepted evidence: a cycle begun by mistake (for
 * behaviour that already exists, a wrong criterion). Needs no authority, because it discards
 * nothing verified, and grants nothing: the cycle is closed as `abandoned` with its history, it
 * verifies no criterion, covers no production change and leaves the production baseline and every
 * earlier cycle's protected tests as they were. Production changed since its baseline stays
 * uncovered, so a later `begin` or `verify` still asks for a cycle (or an owner's exception).
 * A cycle with accepted evidence is refused: discarding verified evidence is a reset with an
 * owner grant.
 */
export async function tddAbandon(
  ctx: Ctx,
  options: { id: string; reason: string },
): Promise<CommandResult> {
  const { record, tdd, checkout } = await loadTdd(ctx, options.id);
  const reason = requireReason(options.reason);
  const open = openCycle(tdd);
  if (!open) return refuse("tdd-phase-transition-denied", "no cycle is open to abandon");
  if (hasAcceptedEvidence(open))
    return refuse(
      "tdd-phase-transition-denied",
      `cycle ${open.number} (${open.criterion}) has accepted ${open.phase === "test-authoring" ? "" : `${open.phase} `}evidence and cannot be abandoned`,
      {
        next: `finish it, or ask the owner for a tdd-exception grant: comforge tdd reset ${options.id} --reason TEXT --grant FILE, or comforge tdd exception ${options.id} --reason TEXT --grant FILE`,
      },
    );
  const production = changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"]);
  const uncovered = changedPaths(open.baseline.production, production);
  const at = nowIso(ctx.rt.now());
  const abandonment: Abandonment = {
    reason,
    at,
    authority: { mode: "unverified-cycle" },
    phase: open.phase,
    attempts: open.evidence.length,
    uncovered: uncovered.slice(0, 200),
  };
  const updated = await updateCycle(ctx, options.id, open, open.phase, (c) => {
    if (hasAcceptedEvidence(c))
      fail("conflict", `cycle ${open.number} gained accepted evidence concurrently; rerun`, {
        initiative: options.id,
      });
    c.outcome = "abandoned";
    c.closedAt = at;
    c.abandonment = abandonment;
  });
  const live = updated.tdd as TddState;
  const verifiedCriterion = live.cycles.some(
    (c) => c.criterion === open.criterion && c.outcome === "complete",
  );
  return {
    result: {
      initiative: options.id,
      abandoned: open.number,
      criterion: open.criterion,
      phase: open.phase,
      authority: abandonment.authority,
      reason,
      verified: false,
      obligations: [
        ...(verifiedCriterion
          ? []
          : [
              `${open.criterion} has no verified cycle: begin a new cycle for it, or leave it out of the delivered criteria`,
            ]),
        ...(uncovered.length > 0
          ? [
              `production files changed during the abandoned cycle stay uncovered: ${uncovered.slice(0, 10).join(", ")}; revert them, or cover them in a new cycle`,
            ]
          : []),
      ],
      next: nextAction(live, options.id),
    },
  };
}

/**
 * An audited applicability exception: for the open cycle (behaviour that already exists, a
 * criterion that cannot be tested), or for the initiative when no cycle is open. It records the
 * production files it excuses, as they are now; a later change to them is not excused.
 */
export async function tddException(
  ctx: Ctx,
  options: { id: string; reason: string; grantFile?: string },
): Promise<CommandResult> {
  const { record, trusted, tdd, checkout } = await loadTdd(ctx, options.id);
  const reason = requireReason(options.reason);
  if (tdd.exception)
    return refuse("tdd-phase-transition-denied", "the initiative already has an exception");
  const open = openCycle(tdd);
  const production = changedOfClass(ctx.rt, checkout, record.base.sha, tdd.policy, ["production"]);
  const covered = open
    ? open.baseline.production
    : ([...tdd.cycles].reverse().find((c) => c.endProduction)?.endProduction ?? {});
  const paths = pick(production, changedPaths(covered, production));
  const request = tddRequest({
    initiative: record.operationId,
    action: "exception",
    cycle: open?.number ?? null,
    criterion: open?.criterion ?? null,
    reason,
    paths,
  });
  const authority = await authorizeTdd(
    ctx,
    trusted,
    record,
    checkout,
    "exception",
    request,
    options.grantFile,
  );
  const at = nowIso(ctx.rt.now());
  const granted = excusal("exception", reason, paths, request.digest, authority, at);
  await ctx.state.update(options.id, (r) => {
    const live = r.tdd as TddState;
    if (open) {
      const c = live.cycles.find((x) => x.number === open.number) as Cycle;
      if (c.outcome !== undefined || c.phase !== open.phase)
        fail("conflict", `cycle ${open.number} changed concurrently; rerun`);
      c.outcome = "excepted";
      c.closedAt = at;
      c.exception = granted;
      c.endProduction = production;
    } else {
      if (live.exception) fail("conflict", "the initiative already has an exception");
      live.exception = granted;
    }
  });
  return {
    result: {
      initiative: options.id,
      excepted: open ? { cycle: open.number, criterion: open.criterion } : "initiative",
      paths: Object.keys(paths).sort(),
      authority,
      reason,
    },
  };
}

function requireReason(reason: string): string {
  const r = reason.trim();
  if (r.length < 10 || r.length > 500)
    fail("usage", "--reason is required: 10-500 characters saying why");
  return r;
}

// --- final verification -----------------------------------------------------------------

export const TDD_ACTIONS = [
  "status",
  "begin",
  "red",
  "green",
  "refactor",
  "reset",
  "exception",
  "recommend",
] as const;
export type TddAction = (typeof TDD_ACTIONS)[number];

export interface TddOptions {
  action: TddAction;
  id: string;
  criterion?: string;
  /** begin; reset of an unverified cycle (omitted keeps the old expectations, [] is a change). */
  expect?: string[];
  /** begin; reset of an unverified cycle (omitted keeps the old value, false is a change). */
  allowMissing?: boolean;
  acceptDirty?: boolean;
  noOp?: boolean;
  /** reset: close an unverified cycle as abandoned instead of reopening its criterion. */
  abandon?: boolean;
  reason?: string;
  /** An owner-signed tdd-exception grant: --accept-dirty, a verified-cycle reset, an exception. */
  grantFile?: string;
  /** recommend: the published specification to bind the advice to, and its expected digest. */
  issue?: number;
  expectDigest?: string;
  /** recommend: the declared (untrusted) classification of the task. */
  taskType?: string;
  deterministic?: Tristate;
  meaningfulRed?: Tristate;
  mixedScope?: Tristate;
}

/** The options each action reads; any other option given is refused, never ignored. */
const ACCEPTS: Record<TddAction, readonly (keyof TddOptions)[]> = {
  status: [],
  begin: ["criterion", "expect", "allowMissing", "acceptDirty", "reason", "grantFile"],
  red: [],
  green: [],
  refactor: ["noOp"],
  reset: ["expect", "allowMissing", "abandon", "reason", "grantFile"],
  exception: ["reason", "grantFile"],
  recommend: ["issue", "expectDigest", "taskType", "deterministic", "meaningfulRed", "mixedScope"],
};

const FLAG: Record<string, string> = {
  criterion: "--criterion",
  expect: "--expect",
  allowMissing: "--allow-missing/--no-allow-missing",
  acceptDirty: "--accept-dirty",
  noOp: "--no-op",
  abandon: "--abandon",
  reason: "--reason",
  grantFile: "--grant",
  issue: "--issue",
  expectDigest: "--expect-digest",
  taskType: "--task-type",
  deterministic: "--deterministic",
  meaningfulRed: "--meaningful-red",
  mixedScope: "--mixed-scope",
};

/** Refuses an option the action does not read, and combinations it cannot honour. */
function checkOptions(options: TddOptions): void {
  const given = (Object.keys(FLAG) as (keyof TddOptions)[]).filter(
    (k) => options[k] !== undefined && options[k] !== false,
  );
  // An explicit false is a value only where it is one (allowMissing); elsewhere it is "not set".
  if (options.allowMissing === false && !given.includes("allowMissing")) given.push("allowMissing");
  const ignored = given.filter((k) => !ACCEPTS[options.action].includes(k));
  if (ignored.length > 0)
    fail(
      "usage",
      `tdd ${options.action} does not take ${ignored.map((k) => FLAG[k]).join(", ")}; nothing was changed`,
      { action: options.action, options: ignored },
    );
  if (options.action === "reset" && options.abandon) {
    const extra = (["expect", "allowMissing", "grantFile"] as const).filter(
      (k) => options[k] !== undefined,
    );
    if (extra.length > 0)
      fail(
        "usage",
        `tdd reset --abandon does not take ${extra.map((k) => FLAG[k]).join(", ")}: abandoning closes the cycle without reopening it and needs no grant`,
        { action: "reset", options: extra },
      );
  }
  if (options.action === "begin" && options.reason !== undefined && !options.acceptDirty)
    fail("usage", "tdd begin takes --reason only with --accept-dirty; nothing was changed");
  if (options.action === "begin" && options.grantFile !== undefined && !options.acceptDirty)
    fail("usage", "tdd begin takes --grant only with --accept-dirty; nothing was changed");
}

/** `comforge tdd <action> <initiative>`: one entry point for the CLI, the services and MCP. */
export async function tdd(ctx: Ctx, options: TddOptions): Promise<CommandResult> {
  const { id } = options;
  if ((TDD_ACTIONS as readonly string[]).includes(options.action)) checkOptions(options);
  switch (options.action) {
    case "status":
      return tddStatus(ctx, { id });
    case "begin":
      if (!options.criterion) return fail("usage", "tdd begin needs --criterion ID");
      return tddBegin(ctx, {
        id,
        criterion: options.criterion,
        expect: options.expect ?? [],
        allowMissing: options.allowMissing,
        acceptDirty: options.acceptDirty,
        reason: options.reason,
        grantFile: options.grantFile,
      });
    case "red":
      return tddRed(ctx, { id });
    case "green":
      return tddGreen(ctx, { id });
    case "refactor":
      return tddRefactor(ctx, { id, noOp: options.noOp });
    case "reset":
      if (options.abandon) return tddAbandon(ctx, { id, reason: options.reason ?? "" });
      return tddReset(ctx, {
        id,
        reason: options.reason ?? "",
        grantFile: options.grantFile,
        ...(options.expect !== undefined ? { expect: options.expect } : {}),
        ...(options.allowMissing !== undefined ? { allowMissing: options.allowMissing } : {}),
      });
    case "exception":
      return tddException(ctx, { id, reason: options.reason ?? "", grantFile: options.grantFile });
    case "recommend":
      return tddRecommend(ctx, {
        id,
        ...(options.issue !== undefined ? { issue: options.issue } : {}),
        ...(options.expectDigest !== undefined ? { expectDigest: options.expectDigest } : {}),
        classification: {
          ...(options.taskType !== undefined ? { taskType: options.taskType } : {}),
          ...(options.deterministic !== undefined ? { deterministic: options.deterministic } : {}),
          ...(options.meaningfulRed !== undefined ? { meaningfulRed: options.meaningfulRed } : {}),
          ...(options.mixedScope !== undefined ? { mixedScope: options.mixedScope } : {}),
        },
      });
    default:
      return fail("usage", `tdd actions: ${TDD_ACTIONS.join(", ")}`);
  }
}
