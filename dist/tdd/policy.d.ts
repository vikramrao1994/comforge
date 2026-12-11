import type { RunReport, TestCase } from "./reports.ts";
export declare const TDD_MODES: readonly ["off", "observe", "enforce"];
export type TddMode = (typeof TDD_MODES)[number];
export declare const RUNNER_KINDS: readonly ["bun", "vitest", "go", "pytest", "generic"];
export type RunnerKind = (typeof RUNNER_KINDS)[number];
export declare const TDD_PHASES: readonly ["test-authoring", "red-verified", "green-verified", "cycle-complete"];
export type TddPhase = (typeof TDD_PHASES)[number];
export declare const TDD_STATE_SCHEMA = "comforge-tdd-state/v1";
export declare const TDD_EVIDENCE_SCHEMA = "comforge-tdd-evidence/v1";
/**
 * Stable reason codes. CLI refusals carry one as `detail.reason` (under an existing error code);
 * the tool-call hook denies with the hook-side ones. A code is never renamed or reused.
 */
export declare const TDD_REASONS: {
    readonly "tdd-implementation-before-red": "production files changed before the cycle's failing tests were verified";
    readonly "tdd-protected-test-write": "a verified test, fixture or runner configuration was changed";
    readonly "tdd-invalid-red-evidence": "the run does not prove the selected tests fail for the right reason";
    readonly "tdd-invalid-green-evidence": "the run does not prove the same tests now pass";
    readonly "tdd-policy-write": "the TDD policy or its state was written while a task is active";
    readonly "tdd-phase-transition-denied": "the transition is not permitted from the cycle's current state";
    readonly "tdd-verification-incomplete": "a cycle is open or its evidence is missing or stale";
    readonly "tdd-state-unavailable": "the TDD state could not be read; fail-safe";
    readonly "tdd-exception-unauthorized": "a verified-cycle reset, an exception or accepted pre-existing implementation needs an owner-signed grant for that exact request";
    readonly "tdd-reduced-guarantees": "the runner reports no structured results; RED cannot be classified";
};
export type TddReason = keyof typeof TDD_REASONS;
export declare const TDD_REQUEST_SCHEMA = "comforge-tdd-request/v1";
export type ExcusalAction = "reset" | "exception" | "accept-dirty";
/**
 * Where the authority for an excusal came from. Only an owner grant is authority: it is verified
 * by the @comforge/core grant protocol against keys in the trusted configuration, scoped to this
 * exact request, and spends an attempt. `unverified-cycle`: a reset that discards nothing verified
 * (no authority needed). `observe`: recorded in observe mode, where nothing is enforced; never
 * authority.
 */
export type Authority = {
    mode: "owner-grant";
    grantId: string;
    keyId: string;
    envelopeDigest: string;
    expiresAt: string;
} | {
    mode: "unverified-cycle";
} | {
    mode: "observe";
};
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
export declare function tddRequest(input: {
    initiative: string;
    action: ExcusalAction;
    cycle: number | null;
    criterion: string | null;
    reason: string;
    paths: FileDigests;
}): {
    body: Record<string, unknown>;
    digest: string;
};
/** The entries of `files` whose path is listed. */
export declare const pick: (files: FileDigests, paths: readonly string[]) => FileDigests;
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
export declare const CHANGED_PLACEHOLDER = "{changed}";
export declare const DEFAULT_MAX_SELECTED = 200;
/** Bound on the expanded selection's total length, well under any supported host's argv limit. */
export declare const MAX_SELECTED_BYTES: number;
export declare const usesChanged: (runner: TddRunner | null) => boolean;
/**
 * A selected path as one argument, always `./`-prefixed: a runner never reads it as a flag (a
 * leading `-`), and `bun test` treats it as a path rather than a substring filter that would also
 * match other files containing it.
 */
export declare const selectionArg: (rel: string) => string;
/**
 * The test files `{changed}` selects: of the files that differ from the initiative's base
 * (modified, added, untracked; a rename is a deletion plus an addition), those that are test paths,
 * not support paths, eligible under `selectPaths`, and present on disk. Sorted and deduplicated. Deleted files are
 * reported, never run. `problems` is non-empty when the selection cannot be used as is: nothing
 * selected (running the command without files would run some other set) or over a bound.
 */
export declare function selectChanged(policy: TddPolicy, changed: readonly {
    path: string;
    deleted: boolean;
}[]): {
    files: string[];
    deleted: string[];
    problems: string[];
};
/** The runner's argv with `{report}` and `{changed}` expanded. */
export declare function expandRunner(run: readonly string[], report: string, selected: readonly string[]): string[];
/** Runner and tool configuration files always protected once tests are verified. */
export declare const RUNNER_CONFIG_PATTERNS: readonly ["**/bunfig.toml", "**/vitest.config.*", "**/vitest.workspace.*", "**/vite.config.*", "**/jest.config.*", "**/pytest.ini", "**/conftest.py", "**/.mocharc*"];
/** Paths of the policy itself and of Comforge's state: never writable during an active task. */
export declare const POLICY_PATTERNS: readonly ["comforge.config.json"];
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
    runner: {
        kind: RunnerKind;
        command: string[];
        structured: boolean;
    };
    /** What `{changed}` selected for this run (absent for a fixed command). */
    selection?: {
        files: string[];
        deleted: string[];
        digest: string;
    };
    exitStatus: number | null;
    timedOut: boolean;
    durationMs: number;
    /** SHA-256 of stdout, stderr and the report file: the output itself is never stored. */
    outputSha256: string;
    counts: {
        total: number;
        passed: number;
        failed: number;
        errored: number;
        skipped: number;
    };
    /** The test identities this evidence is about. */
    tests: string[];
    /** Test files or packages that did not load or build, classified (bounded). */
    suiteFailures?: {
        where: string;
        failure: "assertion" | "missing" | "error";
    }[];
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
    baseline: {
        head: string;
        production: FileDigests;
        accepted: string[];
        acceptance?: Excusal;
    };
    /** Production files differing from the base when the cycle completed. */
    endProduction?: FileDigests;
    /** Test, support and runner configuration files, frozen when RED was verified. */
    protected?: {
        digest: string;
        files: FileDigests;
    };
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
        expect?: {
            from: string[];
            to: string[];
        };
        allowMissing?: {
            from: boolean;
            to: boolean;
        };
    };
}
/** The durable record of abandoning a cycle that had no accepted evidence. */
export interface Abandonment {
    reason: string;
    at: string;
    /** Always `unverified-cycle`: nothing verified is discarded, so no authority is needed. */
    authority: {
        mode: "unverified-cycle";
    };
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
export declare const sha256: (text: string | Uint8Array) => string;
export declare const policyDigest: (policy: TddPolicy) => string;
/**
 * The mode a task runs under. A per-task opt-in can only strengthen the repository's trusted
 * default, never weaken it: `--tdd observe` in an `enforce` repository is refused.
 */
export declare function resolveMode(repository: TddMode, requested: TddMode | undefined): {
    mode: TddMode;
    source: "repository" | "task";
} | {
    refused: string;
};
/** Problems that make a policy unusable in the given mode (empty when it is usable). */
export declare function policyProblems(policy: TddPolicy, mode: TddMode): string[];
export declare function initialState(policy: TddPolicy, mode: Exclude<TddMode, "off">, source: "repository" | "task"): TddState;
/** `**` matches any number of segments, `*` and `?` stay within one segment. */
export declare function globToRegExp(glob: string): RegExp;
export declare const matchesAny: (rel: string, globs: readonly string[]) => boolean;
/**
 * Normalizes a repository-relative path; null for a path outside the repository. Backslashes
 * are separators, `.` segments are dropped and `..` is resolved, so `src/../tests/a.test.ts`
 * and `tests/a.test.ts` are the same file.
 */
export declare function normalizeRel(p: string): string | null;
/** What a repository path is to the policy. Policy beats test beats support beats exempt. */
export declare function classifyPath(rel: string, policy: TddPolicy): PathClass;
export declare const isProtectedClass: (c: PathClass) => c is "support" | "test";
/** The digest of a set of file digests: order-independent, includes the paths. */
export declare const digestFiles: (files: FileDigests) => string;
/** Paths whose digest differs between two snapshots, including additions and deletions. */
export declare function changedPaths(before: FileDigests, after: FileDigests): string[];
export declare const openCycle: (state: TddState) => Cycle | null;
/** Whether a cycle holds accepted evidence of any kind (RED, GREEN or refactor). */
export declare const hasAcceptedEvidence: (cycle: Cycle) => boolean;
/**
 * Problems with a cycle's expectations for the mode: enforce needs at least one test identity.
 * Shared by `begin` and a correcting `reset`.
 */
export declare function expectationProblem(mode: TddState["mode"], expect: readonly string[]): string | null;
export type Transition<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    reason: TddReason;
    message: string;
};
/**
 * Opens a cycle. Production changes that no earlier completed cycle accounts for are refused
 * unless the caller explicitly accepts them as baseline (recorded, and never relabelled as this
 * cycle's implementation, because RED compares against exactly this state).
 */
export declare function beginCycle(state: TddState, input: {
    criterion: string;
    expect: string[];
    allowMissing: boolean;
    head: string;
    /** Production files that differ from the initiative's base now. */
    production: FileDigests;
    acceptDirty: boolean;
    at: string;
}): Transition<Cycle>;
/** A test identity matches an expectation exactly, or by a ` > ` / `::`-aligned suffix. */
export declare function matchesExpectation(id: string, expect: string): boolean;
/**
 * Hints for a refused RED: runs of adjacent expectations that, joined with a comma as a
 * comma-separated `--expect` would have split them, match an executed test. Advisory text only:
 * the expectations are never re-joined or matched approximately. Bounded: at most 3 hints, the
 * first 20 expectations, titles cut at 200 characters.
 */
/** A POSIX shell single-quoted literal. */
export declare const shellQuote: (s: string) => string;
export declare function expectationHints(expect: readonly string[], tests: readonly {
    id: string;
}[], initiative?: string): string[];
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
declare const counts: (tests: readonly TestCase[]) => {
    total: number;
    passed: number;
    failed: number;
    errored: number;
    skipped: number;
};
export { counts as countTests };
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
export declare function judgeRed(cycle: Cycle, run: RunResult): Judgement;
/**
 * GREEN: the same tests RED verified executed and passed, nothing skipped, nothing failing, every
 * test file loaded. A target recorded as an expectation (its file did not load at RED) resolves to
 * the concrete identities that now run; those are what the evidence records.
 */
export declare function judgeGreen(targets: readonly string[], run: RunResult): Judgement;
export declare function appendEvidence(cycle: Cycle, evidence: RunEvidence): void;
/**
 * The action a cycle permits next, for status and hook guidance. `null` cycle: none open.
 */
export declare function nextAction(state: TddState, initiative?: string): string;
/** Accepted evidence of a kind, latest last. */
export declare const accepted: (cycle: Cycle, kind: RunEvidence["kind"]) => RunEvidence[];
/**
 * Final verification: every cycle complete (or authorized), protected files unchanged since the
 * last cycle's tests were verified, and nothing produced after the last accepted run. Returns the
 * findings; empty means the TDD evidence supports this commit.
 */
export declare function finalFindings(state: TddState, facts: {
    protectedNow: FileDigests;
    production: FileDigests;
    runnerChanged?: string[];
}): {
    reason: TddReason;
    message: string;
}[];
/** The policy, its cycles and the next permitted action, for status output (no evidence detail). */
export declare function tddSummary(tdd: TddState, id: string): {
    mode: "enforce" | "observe";
    source: "repository" | "task";
    policyDigest: string;
    runner: {
        kind: "bun" | "generic" | "go" | "pytest" | "vitest";
    } | null;
    currentCycle: {
        number: number;
        criterion: string;
        phase: "cycle-complete" | "green-verified" | "red-verified" | "test-authoring";
    } | null;
    cycles: {
        number: number;
        criterion: string;
        phase: "cycle-complete" | "green-verified" | "red-verified" | "test-authoring";
        outcome?: "abandoned" | "complete" | "excepted" | "reset" | undefined;
        targets: string[];
        evidence: {
            kind: "final" | "green" | "red" | "refactor";
            classification: "accepted" | "tdd-exception-unauthorized" | "tdd-implementation-before-red" | "tdd-invalid-green-evidence" | "tdd-invalid-red-evidence" | "tdd-phase-transition-denied" | "tdd-policy-write" | "tdd-protected-test-write" | "tdd-reduced-guarantees" | "tdd-state-unavailable" | "tdd-verification-incomplete";
            counts: {
                total: number;
                passed: number;
                failed: number;
                errored: number;
                skipped: number;
            };
            at: string;
        }[];
        exception?: Excusal | undefined;
        abandonment?: Abandonment | undefined;
        corrected?: {
            from: number;
            expect?: {
                from: string[];
                to: string[];
            };
            allowMissing?: {
                from: boolean;
                to: boolean;
            };
        } | undefined;
    }[];
    exception?: Excusal | undefined;
    verifiedCycles: number[];
    abandonedCycles: number[];
    excused: {
        scope: string;
        action: ExcusalAction;
        reason: string;
        paths: string[];
        authority: Authority;
        at: string;
    }[];
    next: string;
};
/** Every excusal, with where it applies: work that is not verified test-first. */
export declare function excusals(tdd: TddState): {
    scope: string;
    action: ExcusalAction;
    reason: string;
    paths: string[];
    authority: Authority;
    at: string;
}[];
