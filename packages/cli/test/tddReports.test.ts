import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  classifyFailure,
  parseGoTestJson,
  parseJUnit,
  parseReport,
  parseVitestJson,
} from "../src/tdd/reports.ts";

// Adapter contract: every fixture is real output, captured once from the runner named in its
// file (Bun 1.4.1, Vitest 3, Pytest 8.4.2, Go 1.27.5) with machine paths and timings neutralized.
// The same four-test suite each time: one assertion failure, one pass, one skip, one call of code
// that does not exist yet.
const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dir, "fixtures", "tdd", name), "utf8");
const byId = (r: { tests: { id: string }[] }) => Object.fromEntries(r.tests.map((t) => [t.id, t]));

describe("runner adapters normalize real output", () => {
  test("Bun JUnit: file and describe blocks form the identity", () => {
    const r = parseJUnit(fixture("bun-junit.xml"), "/work/demo");
    expect(r.structured).toBe(true);
    expect(r.problems).toEqual([]);
    expect(byId(r)).toEqual({
      "test/sum.test.ts::sum > adds": {
        id: "test/sum.test.ts::sum > adds",
        outcome: "failed",
        failure: "assertion",
      },
      "test/sum.test.ts::sum > zero": { id: "test/sum.test.ts::sum > zero", outcome: "passed" },
      "test/sum.test.ts::sum > later": { id: "test/sum.test.ts::sum > later", outcome: "skipped" },
      "test/sum.test.ts::missing": {
        id: "test/sum.test.ts::missing",
        outcome: "failed",
        failure: "missing",
      },
    });
  });

  test("Vitest JSON: absolute file names become repository-relative", () => {
    const r = parseVitestJson(fixture("vitest.json"), "/work/demo");
    expect(r.problems).toEqual([]);
    expect(r.tests.map((t) => [t.id, t.outcome, t.failure ?? null])).toEqual([
      ["test/sum.test.ts::sum > adds", "failed", "assertion"],
      ["test/sum.test.ts::sum > zero", "passed", null],
      ["test/sum.test.ts::sum > later", "skipped", null],
      ["test/sum.test.ts::missing", "failed", "missing"],
    ]);
  });

  test("Pytest JUnit: module path and test name", () => {
    const r = parseJUnit(fixture("pytest-junit.xml"), "/work/demo");
    expect(r.problems).toEqual([]);
    expect(r.tests.map((t) => [t.id, t.outcome, t.failure ?? null])).toEqual([
      ["tests.test_calc::test_add", "failed", "assertion"],
      ["tests.test_calc::test_zero", "passed", null],
      ["tests.test_calc::test_later", "skipped", null],
      ["tests.test_calc::test_missing", "failed", "missing"],
    ]);
  });

  test("go test -json: subtests are the leaves; a parent failing because of them is not counted", () => {
    const r = parseGoTestJson(fixture("go-test.json"), "/work/demo");
    expect(r.problems).toEqual([]);
    expect(r.tests.map((t) => [t.id, t.outcome, t.failure ?? null])).toEqual([
      ["example.com/demo/calc::TestSum/adds", "failed", "assertion"],
      ["example.com/demo/calc::TestSum/zero", "passed", null],
      ["example.com/demo/calc::TestSkip", "skipped", null],
    ]);
  });

  test("go test -json: a build failure executes no test; `undefined: Mul` is missing code", () => {
    const r = parseGoTestJson(fixture("go-build-fail.json"), "/work/demo");
    expect(r.structured).toBe(true);
    expect(r.tests).toEqual([]);
    expect(r.suiteFailures).toEqual([{ where: "example.com/demo/calc", failure: "missing" }]);
    expect(r.problems).toEqual([]);
  });

  test("Bun: files that fail to load are absent from its JUnit report and read from its console", () => {
    // Bun 1.4.1 writes no report at all when no file loaded.
    const r = parseReport("bun", {
      stdout: "",
      stderr: fixture("bun-load-errors.txt"),
      report: null,
      root: "/work/demo",
    });
    expect(r).toEqual({
      structured: true,
      tests: [],
      suiteFailures: [
        { where: "t2/div.test.ts", failure: "missing" },
        { where: "t2/mul.test.ts", failure: "missing" },
      ],
      problems: [],
    });
    // With a report, the console's load failures are added to it.
    const both = parseReport("bun", {
      stdout: "",
      stderr: fixture("bun-load-errors.txt").replace(" 0 pass", " 1 pass"),
      report: fixture("bun-junit.xml"),
      root: "/work/demo",
    });
    expect(both.tests).toHaveLength(4);
    expect(both.suiteFailures).toHaveLength(2);
    // An unattributed error count is a problem, never silently dropped.
    expect(
      parseReport("bun", {
        stdout: "",
        stderr: " 1 pass\n 1 error\nRan 1 test across 1 file.",
        report: fixture("bun-junit.xml"),
        root: "/work/demo",
      }).problems,
    ).toEqual(["1 unhandled error(s) could not be attributed to a test file"]);
  });
});

describe("malformed and missing output is never a result", () => {
  test.each([
    ["bun", { stdout: "", report: null }, /no report file/],
    ["vitest", { stdout: "", report: "{not json" }, /not JSON/],
    ["vitest", { stdout: "", report: '{"ok":true}' }, /no testResults/],
    ["pytest", { stdout: "", report: "<html></html>" }, /not JUnit/],
    ["go", { stdout: "PASS\nok demo 0.1s\n", report: null }, /no go test -json events/],
    ["generic", { stdout: "3 passed", report: null }, /reduced guarantees/],
  ] as const)("%s %#", (kind, input, problem) => {
    const r = parseReport(kind, { ...input, root: "/work/demo" });
    expect(r.structured).toBe(false);
    expect(r.tests).toEqual([]);
    expect(r.problems.join(" ")).toMatch(problem);
  });

  test("a suite that fails to load outside any test is reported, not dropped", () => {
    const xml =
      '<testsuites><testsuite name="test/a.test.ts" file="test/a.test.ts"><error message="SyntaxError: Unexpected token"/></testsuite></testsuites>';
    const r = parseJUnit(xml, "/work/demo");
    expect(r.tests).toEqual([]);
    expect(r.suiteFailures).toEqual([{ where: "test/a.test.ts", failure: "error" }]);
  });

  test("failure text is classified, never kept", () => {
    expect(classifyFailure("failure", "AssertionError: expected 1 to be 2")).toBe("assertion");
    expect(classifyFailure("failure", "TypeError: x.y is not a function")).toBe("missing");
    expect(classifyFailure("error", "ModuleNotFoundError: No module named 'calc'")).toBe("missing");
    expect(classifyFailure("failure", "RangeError: Maximum call stack size exceeded")).toBe(
      "error",
    );
    const r = parseJUnit(fixture("bun-junit.xml"), "/work/demo");
    expect(JSON.stringify(r)).not.toContain("Expected: 3");
  });
});
