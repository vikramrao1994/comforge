/**
 * The test-driven development policy: a nested, per-acceptance-criterion cycle inside one
 * initiative. Pure and deterministic: no I/O, no clock, no model. The CLI supplies observed
 * facts (file digests, runner results it executed itself) and this module decides.
 *
 * A cycle moves test-authoring → red-verified → green-verified → cycle-complete. Implementation
 * happens in red-verified, refactoring in green-verified; neither is a separate stored state,
 * because what makes them safe is the evidence that opened them, not a declaration. Nothing in
 * this module accepts an agent's claim that a run passed or failed: every judgement reads a
 * `RunResult` the CLI produced by executing the trusted runner command.
 */
import { createHash } from "node:crypto";
import { canonical } from "../json.ts";
import type { RunReport, TestCase } from "./reports.ts";

export const TDD_MODES = ["off", "observe", "enforce"] as const;
export type TddMode = (typeof TDD_MODES)[number];

export const RUNNER_KINDS = ["bun", "vitest", "go", "pytest", "generic"] as const;
export type RunnerKind = (typeof RUNNER_KINDS)[number];

export const TDD_PHASES = [
  "test-authoring",
  "red-verified",
  "green-verified",
  "cycle-complete",
] as const;
export type TddPhase = (typeof TDD_PHASES)[number];

export const TDD_STATE_SCHEMA = "comforge-tdd-state/v1";
export const TDD_EVIDENCE_SCHEMA = "comforge-tdd-evidence/v1";

/**
 * Stable reason codes. CLI refusals carry one as `detail.reason` (under an existing error code);
 * the tool-call hook denies with the hook-side ones. A code is never renamed or reused.
 */
export const TDD_REASONS = {
  "tdd-implementation-before-red":
    "production files changed before the cycle's failing tests were verified",
  "tdd-protected-test-write": "a verified test, fixture or runner configuration was changed",
  "tdd-invalid-red-evidence": "the run does not prove the selected tests fail for the right reason",
  "tdd-invalid-green-evidence": "the run does not prove the same tests now pass",
  "tdd-policy-write": "the TDD policy or its state was written while a task is active",
  "tdd-phase-transition-denied": "the transition is not permitted from the cycle's current state",
  "tdd-verification-incomplete": "a cycle is open or its evidence is missing or stale",
  "tdd-state-unavailable": "the TDD state could not be read; fail-safe",
  "tdd-exception-unauthorized":
    "a verified-cycle reset, an exception or accepted pre-existing implementation needs an owner-signed grant for that exact request",
  "tdd-reduced-guarantees": "the runner reports no structured results; RED cannot be classified",
} as const;
export type TddReason = keyof typeof TDD_REASONS;

export const TDD_REQUEST_SCHEMA = "comforge-tdd-request/v1";
export type ExcusalAction = "reset" | "exception" | "accept-dirty";

/**
 * Where the authority for an excusal came from. Only an owner grant is authority: it is verified
 * by the @comforge/core grant protocol against keys in the trusted configuration, scoped to this
 * exact request, and spends an attempt. `unverified-cycle`: a reset that discards nothing verified
 * (no authority needed). `observe`: recorded in observe mode, where nothing is enforced; never
 * authority.
 */
export type Authority =
  | {
      mode: "owner-grant";
      grantId: string;
      keyId: string;
      envelopeDigest: string;
      expiresAt: string;
    }
  | { mode: "unverified-cycle" }
  | { mode: "observe" };

/** Work let through without test-first evidence: kept apart from verified cycles everywhere. */
export interface Excusal {
  action: ExcusalAction;
  reason: string;
  /** Production files it excuses, with their digests when it was granted. */
  paths: FileDigests;
  /** Digest of the canonical request the authority was given for. */
  request: string;
  authority: Authority;
  at: string;
}

/** The canonical request an owner grant authorizes, and its digest. */
export function tddRequest(input: {
  initiative: string;
  action: ExcusalAction;
  cycle: number | null;
  criterion: string | null;
  reason: string;
  paths: FileDigests;
}): { body: Record<string, unknown>; digest: string } {
  const body = {
    schema: TDD_REQUEST_SCHEMA,
    ...input,
    paths: Object.fromEntries(Object.entries(input.paths).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  return { body, digest: sha256(canonical(body)) };
}

/** The entries of `files` whose path is listed. */
export const pick = (files: FileDigests, paths: readonly string[]): FileDigests =>
  Object.fromEntries(paths.map((p) => [p, files[p] ?? "deleted"]));

/** The policy an initiative runs under, resolved and pinned when it starts. */
export interface TddPolicy {
  mode: TddMode;
  protectTests: boolean;
  testPaths: string[];
  supportPaths: string[];
  exemptPaths: string[];
  runner: TddRunner | null;
}

/**
 * The trusted test command. `{report}` inside an argument is a fresh report path. An argument that
 * is exactly `{changed}` is replaced by zero or more arguments: the test files that differ from
 * the initiative's recorded base (see `selectChanged`). The optional fields are absent unless the
 * trusted configuration sets them, so a policy without them pins exactly as before.
 */
export interface TddRunner {
  kind: RunnerKind;
  run: string[];
  timeoutSeconds: number;
  /** Files `{changed}` may select; default `testPaths`. Each must also be a test path. */
  selectPaths?: string[];
  /** The most files `{changed}` may select; more is refused, never truncated. Default 200. */
  maxSelected?: number;
  /**
   * Files the run executes or reads as configuration (a wrapper script, the runner's
   * configuration): they must equal the initiative's base at every run and at verify, and the
   * tool-call hook treats them as policy. Without them, a changed wrapper could manufacture a
   * report the CLI then judges.
   */
  trustedFiles?: string[];
}

/** The argument `{changed}` expands; it must be a whole argument, never part of one. */
export const CHANGED_PLACEHOLDER = "{changed}";
export const DEFAULT_MAX_SELECTED = 200;
/** Bound on the expanded selection's total length, well under any supported host's argv limit. */
export const MAX_SELECTED_BYTES = 96 * 1024;

export const usesChanged = (runner: TddRunner | null) =>
  runner?.run.includes(CHANGED_PLACEHOLDER) === true;

/**
 * A selected path as one argument, always `./`-prefixed: a runner never reads it as a flag (a
 * leading `-`), and `bun test` treats it as a path rather than a substring filter that would also
 * match other files containing it.
 */
export const selectionArg = (rel: string) => `./${rel}`;

/**
 * The test files `{changed}` selects: of the files that differ from the initiative's base
 * (modified, added, untracked; a rename is a deletion plus an addition), those that are test paths,
 * not support paths, eligible under `selectPaths`, and present on disk. Sorted and deduplicated. Deleted files are
 * reported, never run. `problems` is non-empty when the selection cannot be used as is: nothing
 * selected (running the command without files would run some other set) or over a bound.
 */
export function selectChanged(
  policy: TddPolicy,
  changed: readonly { path: string; deleted: boolean }[],
): { files: string[]; deleted: string[]; problems: string[] } {
  const runner = policy.runner;
  const eligible = runner?.selectPaths ?? policy.testPaths;
  const files = new Set<string>();
  const deleted = new Set<string>();
  for (const c of changed) {
    const rel = normalizeRel(c.path);
    // Fixtures and snapshots under a test glob are frozen like tests but never run as tests.
    if (
      rel === null ||
      classifyPath(rel, policy) !== "test" ||
      !matchesAny(rel, eligible) ||
      matchesAny(rel, policy.supportPaths)
    )
      continue;
    (c.deleted ? deleted : files).add(rel);
  }
  const sorted = [...files].sort();
  const problems: string[] = [];
  const max = runner?.maxSelected ?? DEFAULT_MAX_SELECTED;
  if (sorted.length === 0)
    problems.push(
      "{changed} selected no test file: no eligible test file differs from the initiative's base",
    );
  if (sorted.length > max)
    problems.push(
      `{changed} selected ${sorted.length} test files, more than workflow.tdd.runner.maxSelected (${max})`,
    );
  const bytes = sorted.reduce((n, f) => n + Buffer.byteLength(selectionArg(f)) + 1, 0);
  if (bytes > MAX_SELECTED_BYTES)
    problems.push(
      `{changed} expands to ${bytes} bytes of arguments, more than ${MAX_SELECTED_BYTES}`,
    );
  return { files: sorted, deleted: [...deleted].sort(), problems };
}

/** The runner's argv with `{report}` and `{changed}` expanded. */
export function expandRunner(run: readonly string[], report: string, selected: readonly string[]) {
  return run.flatMap((a) =>
    a === CHANGED_PLACEHOLDER ? selected.map(selectionArg) : [a.replaceAll("{report}", report)],
  );
}

/** Runner and tool configuration files always protected once tests are verified. */
export const RUNNER_CONFIG_PATTERNS = [
  "**/bunfig.toml",
  "**/vitest.config.*",
  "**/vitest.workspace.*",
  "**/vite.config.*",
  "**/jest.config.*",
  "**/pytest.ini",
  "**/conftest.py",
  "**/.mocharc*",
] as const;

/** Paths of the policy itself and of Comforge's state: never writable during an active task. */
export const POLICY_PATTERNS = ["comforge.config.json"] as const;

export type PathClass = "policy" | "test" | "support" | "exempt" | "production";

/** Digest of a file: `sha256:<hex>`, `symlink:<hex of target>`, or `deleted`. */
export type FileDigests = Record<string, string>;

export interface RunEvidence {
  schema: typeof TDD_EVIDENCE_SCHEMA;
  kind: "red" | "green" | "refactor" | "final";
  initiative: string;
  cycle: number;
  criterion: string;
  base: string;
  head: string;
  /** SHA-256 over every non-ignored file of the checkout at the time of the run. */
  workspace: string;
  policy: string;
  runner: { kind: RunnerKind; command: string[]; structured: boolean };
  /** What `{changed}` selected for this run (absent for a fixed command). */
  selection?: { files: string[]; deleted: string[]; digest: string };
  exitStatus: number | null;
  timedOut: boolean;
  durationMs: number;
  /** SHA-256 of stdout, stderr and the report file: the output itself is never stored. */
  outputSha256: string;
  counts: { total: number; passed: number; failed: number; errored: number; skipped: number };
  /** The test identities this evidence is about. */
  tests: string[];
  /** Test files or packages that did not load or build, classified (bounded). */
  suiteFailures?: { where: string; failure: "assertion" | "missing" | "error" }[];
  classification: "accepted" | TddReason;
  problems: string[];
  at: string;
}

export interface Cycle {
  number: number;
  criterion: string;
  /** Test identities (exact, or a ` > `-separated suffix) the criterion is about. */
  expect: string[];
  /** A test that executed and failed because the code under test does not exist yet counts as RED. */
  allowMissing: boolean;
  phase: TddPhase;
  startedAt: string;
  /**
   * Production state when test authoring began, as the production files that differ from the
   * initiative's base. RED requires exactly this state, so implementation written before the
   * failing tests were verified cannot be relabelled as RED. `accepted`: production changes made
   * outside any cycle that the operator explicitly accepted as baseline (`--accept-dirty`).
   */
  baseline: { head: string; production: FileDigests; accepted: string[]; acceptance?: Excusal };
  /** Production files differing from the base when the cycle completed. */
  endProduction?: FileDigests;
  /** Test, support and runner configuration files, frozen when RED was verified. */
  protected?: { digest: string; files: FileDigests };
  /** The failing test identities RED verified; GREEN must pass exactly these. */
  targets?: string[];
  /** Workspace digest of the accepted GREEN (or refactor) run. */
  greenWorkspace?: string;
  evidence: RunEvidence[];
  /**
   * `abandoned`: closed before any accepted evidence (`tdd reset --abandon`). It verifies nothing,
   * covers no production change and excuses nothing; its history stays.
   */
  outcome?: "complete" | "reset" | "excepted" | "abandoned";
  closedAt?: string;
  /** Why the cycle was reset or excepted, what it excused and on whose authority. */
  exception?: Excusal;
  /** Why an unverified cycle was abandoned, and what it left uncovered. */
  abandonment?: Abandonment;
  /**
   * Set on a cycle a reset reopened with corrected expectations (`tdd reset --expect` or
   * `--allow-missing`/`--no-allow-missing`): what the reset cycle had and what changed.
   */
  corrected?: {
    from: number;
    expect?: { from: string[]; to: string[] };
    allowMissing?: { from: boolean; to: boolean };
  };
}

/** The durable record of abandoning a cycle that had no accepted evidence. */
export interface Abandonment {
  reason: string;
  at: string;
  /** Always `unverified-cycle`: nothing verified is discarded, so no authority is needed. */
  authority: { mode: "unverified-cycle" };
  /** The phase the cycle was in, and how many (rejected) runs it had recorded. */
  phase: TddPhase;
  attempts: number;
  /** Production files changed since the cycle's baseline: still uncovered after abandonment. */
  uncovered: string[];
}

export interface TddState {
  schema: typeof TDD_STATE_SCHEMA;
  mode: Exclude<TddMode, "off">;
  /** Where the mode came from: the repository default or a per-task opt-in (start --tdd). */
  source: "repository" | "task";
  policy: TddPolicy;
  policyDigest: string;
  cycles: Cycle[];
  /** Initiative-level applicability exception (documentation-only or untestable work). */
  exception?: Excusal;
}

const MAX_EVIDENCE_PER_CYCLE = 25;

export const sha256 = (text: string | Uint8Array) =>
  createHash("sha256").update(text).digest("hex");

export const policyDigest = (policy: TddPolicy) => sha256(canonical(policy));

// --- policy resolution -----------------------------------------------------------------------

const RANK: Record<TddMode, number> = { off: 0, observe: 1, enforce: 2 };

/**
 * The mode a task runs under. A per-task opt-in can only strengthen the repository's trusted
 * default, never weaken it: `--tdd observe` in an `enforce` repository is refused.
 */
export function resolveMode(
  repository: TddMode,
  requested: TddMode | undefined,
): { mode: TddMode; source: "repository" | "task" } | { refused: string } {
  if (requested === undefined) return { mode: repository, source: "repository" };
  if (RANK[requested] < RANK[repository])
    return {
      refused: `the trusted policy requires TDD mode ${repository}; a task cannot lower it to ${requested}`,
    };
  return {
    mode: requested,
    source: RANK[requested] === RANK[repository] ? "repository" : "task",
  };
}

/** Problems that make a policy unusable in the given mode (empty when it is usable). */
export function policyProblems(policy: TddPolicy, mode: TddMode): string[] {
  if (mode === "off") return [];
  const problems: string[] = [];
  if (policy.testPaths.length === 0) problems.push("workflow.tdd.testPaths is empty");
  if (!policy.runner) problems.push("workflow.tdd.runner is not configured");
  if (mode === "enforce" && !policy.protectTests)
    problems.push("workflow.tdd.protectTests must be true in enforce mode");
  if (policy.runner?.run.some((a) => a.includes(CHANGED_PLACEHOLDER) && a !== CHANGED_PLACEHOLDER))
    problems.push(
      "{changed} must be a whole argument of workflow.tdd.runner.run (it expands to a list of files)",
    );
  if (policy.runner && policy.runner.kind !== "go" && policy.runner.kind !== "generic") {
    const usesReport = policy.runner.run.some((a) => a.includes("{report}"));
    if (!usesReport)
      problems.push(
        `the ${policy.runner.kind} runner writes a report file: put {report} in workflow.tdd.runner.run`,
      );
  }
  return problems;
}

export function initialState(
  policy: TddPolicy,
  mode: Exclude<TddMode, "off">,
  source: "repository" | "task",
): TddState {
  const pinned = { ...policy, mode };
  return {
    schema: TDD_STATE_SCHEMA,
    mode,
    source,
    policy: pinned,
    policyDigest: policyDigest(pinned),
    cycles: [],
  };
}

// --- paths -------------------------------------------------------------------------------

const globCache = new Map<string, RegExp>();

/** `**` matches any number of segments, `*` and `?` stay within one segment. */
export function globToRegExp(glob: string): RegExp {
  const cached = globCache.get(glob);
  if (cached) return cached;
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const slash = glob[i + 2] === "/";
        out += slash ? "(?:[^/]+/)*" : ".*";
        i += slash ? 2 : 1;
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const re = new RegExp(`^${out}$`);
  globCache.set(glob, re);
  return re;
}

export const matchesAny = (rel: string, globs: readonly string[]) =>
  globs.some((g) => globToRegExp(g).test(rel));

/**
 * Normalizes a repository-relative path; null for a path outside the repository. Backslashes
 * are separators, `.` segments are dropped and `..` is resolved, so `src/../tests/a.test.ts`
 * and `tests/a.test.ts` are the same file.
 */
export function normalizeRel(p: string): string | null {
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length === 0 ? null : parts.join("/");
}

/** What a repository path is to the policy. Policy beats test beats support beats exempt. */
export function classifyPath(rel: string, policy: TddPolicy): PathClass {
  const p = normalizeRel(rel);
  if (p === null) return "exempt";
  if (matchesAny(p, POLICY_PATTERNS)) return "policy";
  if (policy.runner?.trustedFiles && matchesAny(p, policy.runner.trustedFiles)) return "policy";
  if (matchesAny(p, policy.testPaths)) return "test";
  if (matchesAny(p, policy.supportPaths) || matchesAny(p, RUNNER_CONFIG_PATTERNS)) return "support";
  if (matchesAny(p, policy.exemptPaths)) return "exempt";
  return "production";
}

export const isProtectedClass = (c: PathClass) => c === "test" || c === "support";

/** The digest of a set of file digests: order-independent, includes the paths. */
export const digestFiles = (files: FileDigests) =>
  sha256(canonical(Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))));

/** Paths whose digest differs between two snapshots, including additions and deletions. */
export function changedPaths(before: FileDigests, after: FileDigests): string[] {
  const out = new Set<string>();
  for (const [p, d] of Object.entries(before)) if (after[p] !== d) out.add(p);
  for (const p of Object.keys(after)) if (!(p in before)) out.add(p);
  return [...out].sort();
}

// --- cycle state ---------------------------------------------------------------------------

export const openCycle = (state: TddState): Cycle | null =>
  state.cycles.find((c) => c.phase !== "cycle-complete" && c.outcome === undefined) ?? null;

/** Whether a cycle holds accepted evidence of any kind (RED, GREEN or refactor). */
export const hasAcceptedEvidence = (cycle: Cycle) =>
  cycle.evidence.some((e) => e.classification === "accepted");

/**
 * Problems with a cycle's expectations for the mode: enforce needs at least one test identity.
 * Shared by `begin` and a correcting `reset`.
 */
export function expectationProblem(
  mode: TddState["mode"],
  expect: readonly string[],
): string | null {
  if (mode === "enforce" && expect.length === 0)
    return "enforce mode needs at least one --expect test identity per criterion";
  return null;
}

export type Transition<T> =
  | { ok: true; value: T }
  | { ok: false; reason: TddReason; message: string };
const deny = (
  reason: TddReason,
  message: string,
): { ok: false; reason: TddReason; message: string } => ({
  ok: false,
  reason,
  message,
});

/**
 * Opens a cycle. Production changes that no earlier completed cycle accounts for are refused
 * unless the caller explicitly accepts them as baseline (recorded, and never relabelled as this
 * cycle's implementation, because RED compares against exactly this state).
 */
export function beginCycle(
  state: TddState,
  input: {
    criterion: string;
    expect: string[];
    allowMissing: boolean;
    head: string;
    /** Production files that differ from the initiative's base now. */
    production: FileDigests;
    acceptDirty: boolean;
    at: string;
  },
): Transition<Cycle> {
  if (state.exception)
    return deny("tdd-phase-transition-denied", "the initiative has an applicability exception");
  const open = openCycle(state);
  if (open)
    return deny(
      "tdd-phase-transition-denied",
      `cycle ${open.number} (${open.criterion}) is still ${open.phase}; finish or reset it first`,
    );
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(input.criterion))
    return deny("tdd-phase-transition-denied", "a criterion id is 1-64 of A-Z a-z 0-9 . _ : -");
  if (state.cycles.some((c) => c.criterion === input.criterion && c.outcome === "complete"))
    return deny(
      "tdd-phase-transition-denied",
      `${input.criterion} already has a completed cycle; reset it to change its tests`,
    );
  const expectation = expectationProblem(state.mode, input.expect);
  if (expectation) return deny("tdd-phase-transition-denied", expectation);
  // Production changes no completed cycle accounts for: implementation without a test first.
  const previous = [...state.cycles].reverse().find((c) => c.endProduction)?.endProduction ?? {};
  const dirty = changedPaths(previous, input.production);
  if (dirty.length > 0 && !input.acceptDirty)
    return deny(
      "tdd-implementation-before-red",
      `production files already changed before test authoring: ${dirty.slice(0, 10).join(", ")}; commit, revert, or accept them explicitly as baseline`,
    );
  return {
    ok: true,
    value: {
      number: state.cycles.length + 1,
      criterion: input.criterion,
      expect: [...new Set(input.expect)],
      allowMissing: input.allowMissing,
      phase: "test-authoring",
      startedAt: input.at,
      baseline: { head: input.head, production: input.production, accepted: dirty },
      evidence: [],
    },
  };
}

/** A test identity matches an expectation exactly, or by a ` > ` / `::`-aligned suffix. */
export function matchesExpectation(id: string, expect: string): boolean {
  if (id === expect) return true;
  return id.endsWith(` > ${expect}`) || id.endsWith(`::${expect}`) || id.endsWith(`/${expect}`);
}

/**
 * Hints for a refused RED: runs of adjacent expectations that, joined with a comma as a
 * comma-separated `--expect` would have split them, match an executed test. Advisory text only:
 * the expectations are never re-joined or matched approximately. Bounded: at most 3 hints, the
 * first 20 expectations, titles cut at 200 characters.
 */
/** A POSIX shell single-quoted literal. */
export const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

export function expectationHints(
  expect: readonly string[],
  tests: readonly { id: string }[],
  initiative = "<initiative>",
): string[] {
  const hints: string[] = [];
  const list = expect.slice(0, 20);
  const cut = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s);
  for (let i = 0; i < list.length && hints.length < 3; i++)
    for (let j = list.length; j >= i + 2 && hints.length < 3; j--) {
      const joined = list.slice(i, j).join(",");
      const test = tests.find((t) => matchesExpectation(t.id, joined));
      if (!test) continue;
      hints.push(
        `expectations ${list
          .slice(i, j)
          .map((e) => JSON.stringify(cut(e)))
          .join(
            " + ",
          )} look like one test title split at its commas (${JSON.stringify(cut(test.id))}); name it whole with --expect-test (repeatable, never split), for example: comforge tdd reset ${initiative} --reason TEXT --expect-test ${shellQuote(cut(joined))}`,
      );
      i = j - 1;
      break;
    }
  return hints;
}

export interface RunResult {
  exitStatus: number | null;
  timedOut: boolean;
  report: RunReport;
}

export interface Judgement {
  classification: "accepted" | TddReason;
  problems: string[];
  tests: string[];
}

const counts = (tests: readonly TestCase[]) => ({
  total: tests.length,
  passed: tests.filter((t) => t.outcome === "passed").length,
  failed: tests.filter((t) => t.outcome === "failed").length,
  errored: tests.filter((t) => t.outcome === "errored").length,
  skipped: tests.filter((t) => t.outcome === "skipped").length,
});
export { counts as countTests };

/** Problems every run shares, whichever phase it proves. */
function runProblems(run: RunResult): string[] {
  const p: string[] = [];
  if (run.timedOut) p.push("the runner timed out");
  if (!run.report.structured) p.push("the runner produced no structured result");
  p.push(...run.report.problems);
  return p;
}

const describeSuites = (run: RunResult) =>
  run.report.suiteFailures
    .slice(0, 5)
    .map((f) => `${f.where || "?"} (${f.failure})`)
    .join(", ");

/**
 * RED: the selected tests executed and failed for the expected reason on the pre-implementation
 * baseline. A nonzero exit is not enough: the runner must report the tests, each selected test
 * must have failed by assertion (or, only with `allowMissing`, by the missing code under test),
 * nothing may be skipped, and nothing unrelated may fail.
 *
 * Missing code that keeps a test file from loading or building (an import of a module or export
 * that does not exist yet, `undefined: Mul` in Go) executes no test at all. It is RED only when
 * the criterion opted in with `allowMissing` and named its expected tests: every such failure must
 * be classified as missing code, and GREEN must then run and pass the named tests.
 */
export function judgeRed(cycle: Cycle, run: RunResult): Judgement {
  const problems = runProblems(run);
  const tests = run.report.tests;
  const suites = run.report.suiteFailures;
  const missingSuites =
    suites.length > 0 &&
    suites.every((f) => f.failure === "missing") &&
    cycle.allowMissing &&
    cycle.expect.length > 0;
  if (suites.length > 0 && !missingSuites)
    problems.push(
      `test files did not load or build: ${describeSuites(run)}${
        suites.every((f) => f.failure === "missing")
          ? " (missing code: pass --allow-missing with --expect to accept it as RED)"
          : ""
      }`,
    );
  if (run.report.structured && tests.length === 0 && suites.length === 0)
    problems.push("no tests were executed");
  const selected =
    cycle.expect.length > 0
      ? tests.filter((t) => cycle.expect.some((e) => matchesExpectation(t.id, e)))
      : tests.filter((t) => t.outcome === "failed" || t.outcome === "errored");
  const unexecuted = cycle.expect.filter((e) => !tests.some((t) => matchesExpectation(t.id, e)));
  if (!missingSuites)
    for (const e of unexecuted) problems.push(`expected test ${e} was not executed`);
  if (selected.length === 0 && !missingSuites) problems.push("no selected test failed");
  for (const t of selected) {
    if (t.outcome === "passed") problems.push(`${t.id} passed before implementation`);
    else if (t.outcome === "skipped") problems.push(`${t.id} was skipped`);
    else if (t.outcome === "errored" || t.failure !== "assertion") {
      const missing = t.failure === "missing";
      if (!(missing && cycle.allowMissing))
        problems.push(
          `${t.id} failed with ${missing ? "a missing-implementation error (pass --allow-missing to accept it)" : "an error, not an assertion"}`,
        );
    }
  }
  const skipped = tests.filter((t) => t.outcome === "skipped");
  if (skipped.length > 0) problems.push(`${skipped.length} test(s) were skipped`);
  const unrelated = tests.filter(
    (t) => (t.outcome === "failed" || t.outcome === "errored") && !selected.includes(t),
  );
  if (unrelated.length > 0)
    problems.push(
      `unrelated failures: ${unrelated
        .slice(0, 5)
        .map((t) => t.id)
        .join(", ")}`,
    );
  if (run.report.structured && run.exitStatus === 0 && (selected.length > 0 || suites.length > 0))
    problems.push("the runner exited 0 although tests failed: the result is malformed");
  // Targets: the identities that failed, plus expectations whose file could not load yet.
  const targets = [...selected.map((t) => t.id), ...(missingSuites ? unexecuted : [])].sort();
  return {
    classification:
      problems.length === 0
        ? "accepted"
        : run.report.structured
          ? "tdd-invalid-red-evidence"
          : "tdd-reduced-guarantees",
    problems,
    tests: targets,
  };
}

/** The executed tests a target names: its exact identity, or the tests an expectation matches. */
const testsFor = (target: string, tests: readonly TestCase[]) => {
  const exact = tests.filter((t) => t.id === target);
  return exact.length > 0 ? exact : tests.filter((t) => matchesExpectation(t.id, target));
};

/**
 * GREEN: the same tests RED verified executed and passed, nothing skipped, nothing failing, every
 * test file loaded. A target recorded as an expectation (its file did not load at RED) resolves to
 * the concrete identities that now run; those are what the evidence records.
 */
export function judgeGreen(targets: readonly string[], run: RunResult): Judgement {
  const problems = runProblems(run);
  const tests = run.report.tests;
  if (run.report.suiteFailures.length > 0)
    problems.push(`test files did not load or build: ${describeSuites(run)}`);
  if (run.report.structured && tests.length === 0) problems.push("no tests were executed");
  const resolved: string[] = [];
  for (const target of targets) {
    const found = testsFor(target, tests);
    if (found.length === 0) problems.push(`${target} was not executed`);
    for (const t of found) {
      resolved.push(t.id);
      if (t.outcome !== "passed") problems.push(`${t.id} ${t.outcome}`);
    }
  }
  const failing = tests.filter((t) => t.outcome === "failed" || t.outcome === "errored");
  if (failing.length > 0)
    problems.push(
      `${failing.length} test(s) fail: ${failing
        .slice(0, 5)
        .map((t) => t.id)
        .join(", ")}`,
    );
  const skipped = tests.filter((t) => t.outcome === "skipped");
  if (skipped.length > 0) problems.push(`${skipped.length} test(s) were skipped`);
  if (run.exitStatus !== 0 && !run.timedOut) problems.push(`the runner exited ${run.exitStatus}`);
  return {
    classification: problems.length === 0 ? "accepted" : "tdd-invalid-green-evidence",
    problems,
    tests: [...new Set(resolved)].sort(),
  };
}

export function appendEvidence(cycle: Cycle, evidence: RunEvidence): void {
  cycle.evidence.push(evidence);
  if (cycle.evidence.length > MAX_EVIDENCE_PER_CYCLE) {
    // Keep every accepted record; drop the oldest rejected attempt.
    const i = cycle.evidence.findIndex((e) => e.classification !== "accepted");
    cycle.evidence.splice(i >= 0 ? i : 0, 1);
  }
}

/**
 * The action a cycle permits next, for status and hook guidance. `null` cycle: none open.
 */
export function nextAction(state: TddState, initiative = "<initiative>"): string {
  return nextStep(state).replaceAll("<initiative>", initiative);
}

function nextStep(state: TddState): string {
  if (state.exception) return "none: the initiative has an applicability exception";
  const open = openCycle(state);
  if (!open)
    return state.cycles.length === 0
      ? "comforge tdd begin <initiative> --criterion <id> --expect <test>"
      : "begin the next criterion, or comforge verify";
  switch (open.phase) {
    case "test-authoring":
      return `write failing tests, then comforge tdd red <initiative>`;
    case "red-verified":
      return `implement, then comforge tdd green <initiative>`;
    case "green-verified":
      return `refactor and comforge tdd refactor <initiative>, or comforge tdd refactor <initiative> --no-op`;
    default:
      return "begin the next criterion, or comforge verify";
  }
}

/** Accepted evidence of a kind, latest last. */
export const accepted = (cycle: Cycle, kind: RunEvidence["kind"]) =>
  cycle.evidence.filter((e) => e.kind === kind && e.classification === "accepted");

/**
 * Final verification: every cycle complete (or authorized), protected files unchanged since the
 * last cycle's tests were verified, and nothing produced after the last accepted run. Returns the
 * findings; empty means the TDD evidence supports this commit.
 */
export function finalFindings(
  state: TddState,
  facts: { protectedNow: FileDigests; production: FileDigests; runnerChanged?: string[] },
): { reason: TddReason; message: string }[] {
  const findings: { reason: TddReason; message: string }[] = [];
  // The trusted runner files are part of the policy: the evidence holds only if they are the base's.
  if (facts.runnerChanged && facts.runnerChanged.length > 0)
    findings.push({
      reason: "tdd-policy-write",
      message: `trusted runner files differ from the initiative's base: ${facts.runnerChanged.slice(0, 10).join(", ")}`,
    });
  // Production covered: by completed or excepted cycles, and by an initiative-level exception.
  const covered = (() => {
    const last = [...state.cycles].reverse().find((c) => c.endProduction)?.endProduction ?? {};
    return { ...last, ...(state.exception?.paths ?? {}) };
  })();
  if (state.exception) {
    // An excused file is covered only as it was when the exception was granted.
    const changed = changedPaths(covered, facts.production);
    return changed.length === 0
      ? findings
      : [
          ...findings,
          {
            reason: "tdd-verification-incomplete",
            message: `production files changed beyond the initiative's exception: ${changed.slice(0, 10).join(", ")}`,
          },
        ];
  }
  // A reset or abandoned cycle verifies nothing: it neither counts as a completed cycle nor
  // covers production.
  const live = state.cycles.filter((c) => c.outcome !== "reset" && c.outcome !== "abandoned");
  const open = openCycle(state);
  if (open)
    findings.push({
      reason: "tdd-verification-incomplete",
      message: `cycle ${open.number} (${open.criterion}) is ${open.phase}`,
    });
  if (live.length === 0)
    findings.push({
      reason: "tdd-verification-incomplete",
      message: "no TDD cycle was completed for this initiative",
    });
  for (const c of live) {
    if (c.outcome === "excepted") continue;
    if (c.phase !== "cycle-complete") continue;
    if (accepted(c, "red").length === 0 || accepted(c, "green").length === 0)
      findings.push({
        reason: "tdd-verification-incomplete",
        message: `cycle ${c.number} (${c.criterion}) lacks accepted RED or GREEN evidence`,
      });
  }
  const last = [...live]
    .reverse()
    .find((c) => c.phase === "cycle-complete" && c.outcome === "complete");
  if (last?.protected && state.policy.protectTests) {
    // A later cycle's verified tests supersede an earlier snapshot (tests accumulate).
    const changed = changedPaths(last.protected.files, facts.protectedNow);
    if (changed.length > 0)
      findings.push({
        reason: "tdd-protected-test-write",
        message: `protected files changed after cycle ${last.number}: ${changed.slice(0, 10).join(", ")}`,
      });
  }
  if (live.some((c) => c.endProduction)) {
    const changed = changedPaths(covered, facts.production);
    if (changed.length > 0)
      findings.push({
        reason: "tdd-verification-incomplete",
        message: `production files changed after the last cycle: ${changed.slice(0, 10).join(", ")}; begin a cycle for them`,
      });
  }
  return findings;
}

/** The policy, its cycles and the next permitted action, for status output (no evidence detail). */
export function tddSummary(tdd: TddState, id: string) {
  const open = openCycle(tdd);
  return {
    mode: tdd.mode,
    source: tdd.source,
    policyDigest: tdd.policyDigest,
    runner: tdd.policy.runner ? { kind: tdd.policy.runner.kind } : null,
    currentCycle: open
      ? { number: open.number, criterion: open.criterion, phase: open.phase }
      : null,
    cycles: tdd.cycles.map((c) => ({
      number: c.number,
      criterion: c.criterion,
      phase: c.phase,
      ...(c.outcome ? { outcome: c.outcome } : {}),
      targets: c.targets ?? [],
      evidence: c.evidence.map((e) => ({
        kind: e.kind,
        classification: e.classification,
        counts: e.counts,
        at: e.at,
      })),
      ...(c.exception ? { exception: c.exception } : {}),
      ...(c.abandonment ? { abandonment: c.abandonment } : {}),
      ...(c.corrected ? { corrected: c.corrected } : {}),
    })),
    ...(tdd.exception ? { exception: tdd.exception } : {}),
    verifiedCycles: tdd.cycles.filter((c) => c.outcome === "complete").map((c) => c.number),
    abandonedCycles: tdd.cycles.filter((c) => c.outcome === "abandoned").map((c) => c.number),
    excused: excusals(tdd),
    next: nextAction(tdd, id),
  };
}

/** Every excusal, with where it applies: work that is not verified test-first. */
export function excusals(tdd: TddState) {
  const out: (Excusal & { scope: string })[] = [];
  for (const c of tdd.cycles) {
    if (c.baseline.acceptance)
      out.push({ scope: `cycle ${c.number} baseline`, ...c.baseline.acceptance });
    if (c.exception) out.push({ scope: `cycle ${c.number}`, ...c.exception });
  }
  if (tdd.exception) out.push({ scope: "initiative", ...tdd.exception });
  return out.map(({ scope, action, reason, paths, authority, at }) => ({
    scope,
    action,
    reason,
    paths: Object.keys(paths).sort(),
    authority,
    at,
  }));
}
