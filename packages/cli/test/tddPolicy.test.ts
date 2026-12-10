import { describe, expect, test } from "bun:test";
import {
  beginCycle,
  type Cycle,
  classifyPath,
  finalFindings,
  initialState,
  judgeGreen,
  judgeRed,
  nextAction,
  normalizeRel,
  policyProblems,
  type RunResult,
  resolveMode,
  type TddPolicy,
  type TddState,
  tddRequest,
} from "../src/tdd/policy.ts";
import type { TestCase } from "../src/tdd/reports.ts";

const POLICY: TddPolicy = {
  mode: "enforce",
  protectTests: true,
  testPaths: ["test/**", "**/*_test.go"],
  supportPaths: ["test/fixtures/**"],
  exemptPaths: ["**/*.md", "docs/**"],
  runner: {
    kind: "bun",
    run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"],
    timeoutSeconds: 60,
  },
};

const state = (mode: "observe" | "enforce" = "enforce"): TddState =>
  initialState(POLICY, mode, "repository");

const cycle = (over: Partial<Cycle> = {}): Cycle => ({
  number: 1,
  criterion: "AC-1",
  expect: ["sum > adds"],
  allowMissing: false,
  phase: "test-authoring",
  startedAt: "2026-12-10T00:00:00.000Z",
  baseline: { head: "a".repeat(40), production: {}, accepted: [] },
  evidence: [],
  ...over,
});

const run = (tests: TestCase[], over: Partial<RunResult> = {}): RunResult => ({
  exitStatus: tests.some((t) => t.outcome === "failed" || t.outcome === "errored") ? 1 : 0,
  timedOut: false,
  report: { structured: true, tests, suiteFailures: [], problems: [] },
  ...over,
});
const failed = (id: string, failure: TestCase["failure"] = "assertion"): TestCase => ({
  id,
  outcome: "failed",
  failure,
});
const passed = (id: string): TestCase => ({ id, outcome: "passed" });
const ADDS = "test/sum.test.ts::sum > adds";

describe("configuration and precedence", () => {
  test("a task may raise the trusted mode, never lower it", () => {
    expect(resolveMode("off", undefined)).toEqual({ mode: "off", source: "repository" });
    expect(resolveMode("off", "enforce")).toEqual({ mode: "enforce", source: "task" });
    expect(resolveMode("observe", "enforce")).toEqual({ mode: "enforce", source: "task" });
    expect(resolveMode("enforce", "enforce")).toEqual({ mode: "enforce", source: "repository" });
    expect(resolveMode("enforce", "observe")).toHaveProperty("refused");
    expect(resolveMode("observe", "off")).toHaveProperty("refused");
  });

  test("enforce needs protected tests, test paths and a runner that writes its report", () => {
    expect(policyProblems(POLICY, "enforce")).toEqual([]);
    expect(policyProblems({ ...POLICY, protectTests: false }, "enforce")).toEqual([
      "workflow.tdd.protectTests must be true in enforce mode",
    ]);
    expect(policyProblems({ ...POLICY, testPaths: [], runner: null }, "observe")).toHaveLength(2);
    expect(
      policyProblems(
        { ...POLICY, runner: { kind: "vitest", run: ["vitest"], timeoutSeconds: 1 } },
        "observe",
      )[0],
    ).toMatch(/\{report\}/);
    expect(policyProblems({ ...POLICY, testPaths: [] }, "off")).toEqual([]);
  });

  test("the pinned policy digest changes with the policy", () => {
    expect(state().policyDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(
      initialState({ ...POLICY, testPaths: ["spec/**"] }, "enforce", "task").policyDigest,
    ).not.toBe(state().policyDigest);
  });
});

describe("paths", () => {
  test.each([
    ["comforge.config.json", "policy"],
    ["test/sum.test.ts", "test"],
    ["calc/calc_test.go", "test"],
    ["test/fixtures/a.json", "test"],
    ["bunfig.toml", "support"],
    ["web/vitest.config.ts", "support"],
    ["pkg/conftest.py", "support"],
    ["README.md", "exempt"],
    ["docs/guide.txt", "exempt"],
    ["src/sum.ts", "production"],
    ["src/../test/sum.test.ts", "test"],
    ["./src/sum.ts", "production"],
  ] as const)("%s is %s", (p, cls) => expect(classifyPath(p, POLICY)).toBe(cls));

  test("normalization resolves dot segments and refuses escaping the repository", () => {
    expect(normalizeRel("a/./b/../c")).toBe("a/c");
    expect(normalizeRel("a\\b")).toBe("a/b");
    expect(normalizeRel("../x")).toBeNull();
  });
});

describe("cycle guards", () => {
  const input = {
    criterion: "AC-1",
    expect: ["sum > adds"],
    allowMissing: false,
    head: "a".repeat(40),
    production: {},
    acceptDirty: false,
    at: "2026-12-10T00:00:00.000Z",
  };

  test("begin opens test authoring with a baseline", () => {
    const t = beginCycle(state(), input);
    expect(t.ok && t.value.phase).toBe("test-authoring");
    expect(nextAction(state())).toMatch(/tdd begin/);
  });

  test("implementation already present without a cycle is refused unless explicitly accepted", () => {
    const dirty = { ...input, production: { "src/sum.ts": "sha256:x" } };
    const t = beginCycle(state(), dirty);
    expect(t.ok ? null : t.reason).toBe("tdd-implementation-before-red");
    const ok = beginCycle(state(), { ...dirty, acceptDirty: true });
    expect(ok.ok && ok.value.baseline.accepted).toEqual(["src/sum.ts"]);
  });

  test("production completed by an earlier cycle is not new implementation", () => {
    const s = state();
    s.cycles.push(
      cycle({
        phase: "cycle-complete",
        outcome: "complete",
        endProduction: { "src/sum.ts": "sha256:x" },
      }),
    );
    expect(
      beginCycle(s, { ...input, criterion: "AC-2", production: { "src/sum.ts": "sha256:x" } }).ok,
    ).toBe(true);
    expect(
      beginCycle(s, { ...input, criterion: "AC-2", production: { "src/sum.ts": "sha256:y" } }).ok,
    ).toBe(false);
  });

  test("one open cycle at a time; enforce needs an expected test; a completed criterion needs a reset", () => {
    const s = state();
    s.cycles.push(cycle());
    expect(beginCycle(s, { ...input, criterion: "AC-2" }).ok).toBe(false);
    expect(beginCycle(state(), { ...input, expect: [] }).ok).toBe(false);
    expect(beginCycle(state("observe"), { ...input, expect: [] }).ok).toBe(true);
    const done = state();
    done.cycles.push(cycle({ phase: "cycle-complete", outcome: "complete" }));
    expect(beginCycle(done, input).ok).toBe(false);
  });
});

describe("RED is proven, never declared", () => {
  test("the selected test failing by assertion is RED", () => {
    const j = judgeRed(cycle(), run([failed(ADDS), passed("test/sum.test.ts::sum > zero")]));
    expect(j).toEqual({ classification: "accepted", problems: [], tests: [ADDS] });
  });

  test.each<[string, RunResult, RegExp]>([
    ["no tests executed", run([]), /no tests were executed/],
    [
      "the expected test was not executed",
      run([failed("test/other.test.ts::x")]),
      /was not executed/,
    ],
    ["the expected test passed", run([passed(ADDS)]), /passed before implementation/],
    ["the expected test was skipped", run([{ id: ADDS, outcome: "skipped" }]), /was skipped/],
    [
      "another test is skipped",
      run([failed(ADDS), { id: "t::later", outcome: "skipped" }]),
      /skipped/,
    ],
    [
      "an unrelated failure",
      run([failed(ADDS), failed("test/b.test.ts::x")]),
      /unrelated failures/,
    ],
    ["an error, not an assertion", run([failed(ADDS, "error")]), /an error, not an assertion/],
    ["missing code without --allow-missing", run([failed(ADDS, "missing")]), /--allow-missing/],
    ["an errored test", run([{ id: ADDS, outcome: "errored", failure: "error" }]), /error/],
    ["a timeout", run([failed(ADDS)], { timedOut: true }), /timed out/],
    ["exit 0 with failures (malformed)", run([failed(ADDS)], { exitStatus: 0 }), /malformed/],
    [
      "a test file that did not load for another reason",
      run([failed(ADDS)], {
        report: {
          structured: true,
          tests: [failed(ADDS)],
          suiteFailures: [{ where: "test/b.test.ts", failure: "error" }],
          problems: [],
        },
      }),
      /did not load/,
    ],
    [
      "missing code that did not load, without --allow-missing",
      run([], {
        exitStatus: 1,
        report: {
          structured: true,
          tests: [],
          suiteFailures: [{ where: "test/sum.test.ts", failure: "missing" }],
          problems: [],
        },
      }),
      /--allow-missing/,
    ],
  ])("rejected: %s", (_name, r, why) => {
    const j = judgeRed(cycle(), r);
    expect(j.classification).toBe("tdd-invalid-red-evidence");
    expect(j.problems.join(" ")).toMatch(why);
  });

  test("an unstructured runner cannot satisfy RED (reduced guarantees)", () => {
    const j = judgeRed(
      cycle(),
      run([], {
        exitStatus: 1,
        report: { structured: false, tests: [], suiteFailures: [], problems: ["generic runner"] },
      }),
    );
    expect(j.classification).toBe("tdd-reduced-guarantees");
  });

  test("a test file importing code that does not exist yet is RED only with --allow-missing and --expect", () => {
    const notLoaded = run([], {
      exitStatus: 1,
      report: {
        structured: true,
        tests: [],
        suiteFailures: [{ where: "test/sum.test.ts", failure: "missing" }],
        problems: [],
      },
    });
    const j = judgeRed(cycle({ allowMissing: true }), notLoaded);
    expect(j).toEqual({ classification: "accepted", problems: [], tests: ["sum > adds"] });
    expect(judgeRed(cycle({ allowMissing: true, expect: [] }), notLoaded).classification).toBe(
      "tdd-invalid-red-evidence",
    );
    // GREEN resolves the expectation to the concrete test that now runs.
    const g = judgeGreen(["sum > adds"], run([passed(ADDS)]));
    expect(g).toEqual({ classification: "accepted", problems: [], tests: [ADDS] });
  });

  test("missing code counts only when the criterion allows it", () => {
    expect(
      judgeRed(cycle({ allowMissing: true }), run([failed(ADDS, "missing")])).classification,
    ).toBe("accepted");
  });
});

describe("GREEN passes exactly the verified tests", () => {
  test("all targets pass, nothing skipped, nothing failing", () => {
    expect(judgeGreen([ADDS], run([passed(ADDS), passed("t::other")])).classification).toBe(
      "accepted",
    );
  });
  test.each<[string, RunResult, RegExp]>([
    ["a target not executed", run([passed("t::other")]), /not executed/],
    ["a target still failing", run([failed(ADDS)]), /failed/],
    ["a skip anywhere", run([passed(ADDS), { id: "t::x", outcome: "skipped" }]), /skipped/],
    ["a regression elsewhere", run([passed(ADDS), failed("t::old")]), /fail/],
    ["a nonzero exit", run([passed(ADDS)], { exitStatus: 2 }), /exited 2/],
  ])("rejected: %s", (_n, r, why) => {
    const j = judgeGreen([ADDS], r);
    expect(j.classification).toBe("tdd-invalid-green-evidence");
    expect(j.problems.join(" ")).toMatch(why);
  });
});

describe("final verification", () => {
  const accepted = (kind: "red" | "green") => ({
    schema: "comforge-tdd-evidence/v1" as const,
    kind,
    initiative: "T",
    cycle: 1,
    criterion: "AC-1",
    base: "b",
    head: "h",
    workspace: "w",
    policy: "p",
    runner: { kind: "bun" as const, command: [], structured: true },
    exitStatus: 0,
    timedOut: false,
    durationMs: 1,
    outputSha256: "o",
    counts: { total: 1, passed: 1, failed: 0, errored: 0, skipped: 0 },
    tests: [ADDS],
    classification: "accepted" as const,
    problems: [],
    at: "t",
  });
  const complete = () => {
    const s = state();
    s.cycles.push(
      cycle({
        phase: "cycle-complete",
        outcome: "complete",
        targets: [ADDS],
        protected: { digest: "d", files: { "test/sum.test.ts": "sha256:t" } },
        endProduction: { "src/sum.ts": "sha256:i" },
        evidence: [accepted("red"), accepted("green")],
      }),
    );
    return s;
  };
  const facts = {
    protectedNow: { "test/sum.test.ts": "sha256:t" },
    production: { "src/sum.ts": "sha256:i" },
  };

  test("complete evidence covering the commit has no findings", () => {
    expect(finalFindings(complete(), facts)).toEqual([]);
  });
  test("no cycle, an open cycle, a changed test or later production change is a finding", () => {
    expect(finalFindings(state(), facts)[0]?.reason).toBe("tdd-verification-incomplete");
    const open = complete();
    open.cycles.push(cycle({ number: 2, criterion: "AC-2" }));
    expect(finalFindings(open, facts).map((f) => f.reason)).toContain(
      "tdd-verification-incomplete",
    );
    expect(
      finalFindings(complete(), {
        ...facts,
        protectedNow: { "test/sum.test.ts": "sha256:weakened" },
      })[0]?.reason,
    ).toBe("tdd-protected-test-write");
    expect(finalFindings(complete(), { ...facts, protectedNow: {} })[0]?.reason).toBe(
      "tdd-protected-test-write",
    );
    expect(
      finalFindings(complete(), {
        ...facts,
        production: { "src/sum.ts": "sha256:i", "src/new.ts": "sha256:n" },
      })[0]?.message,
    ).toMatch(/src\/new\.ts/);
  });
  test("an initiative exception covers exactly the files it excused, as they were", () => {
    const s = state();
    s.exception = {
      action: "exception",
      reason: "untestable integration",
      paths: { "src/sum.ts": "sha256:i" },
      request: "r",
      authority: {
        mode: "owner-grant",
        grantId: "g",
        keyId: "k",
        envelopeDigest: "e",
        expiresAt: "t",
      },
      at: "t",
    };
    expect(finalFindings(s, facts)).toEqual([]);
    expect(
      finalFindings(s, { ...facts, production: { "src/sum.ts": "sha256:changed" } })[0]?.reason,
    ).toBe("tdd-verification-incomplete");
    expect(
      finalFindings(s, { ...facts, production: { ...facts.production, "src/b.ts": "sha256:b" } }),
    ).toHaveLength(1);
  });

  test("the request an owner grant authorizes is canonical: order-independent, any change changes it", () => {
    const base = {
      initiative: "T",
      action: "accept-dirty" as const,
      cycle: 1,
      criterion: "AC-1",
      reason: "why it is so",
    };
    const a = tddRequest({ ...base, paths: { "b.ts": "sha256:2", "a.ts": "sha256:1" } });
    const b = tddRequest({ ...base, paths: { "a.ts": "sha256:1", "b.ts": "sha256:2" } });
    expect(a.digest).toBe(b.digest);
    expect(tddRequest({ ...base, paths: { "a.ts": "sha256:1" } }).digest).not.toBe(a.digest);
    expect(
      tddRequest({
        ...base,
        reason: "another reason",
        paths: { "a.ts": "sha256:1", "b.ts": "sha256:2" },
      }).digest,
    ).not.toBe(a.digest);
  });
});
