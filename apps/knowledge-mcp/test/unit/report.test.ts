/**
 * The evaluation report is generated from the raw results, never written by hand: the committed
 * REPORT.md must equal what the committed results generate, and every result must agree with
 * itself (counts derived from its own rows, ordered percentiles).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CURRENT_SCHEMA,
  consistencyProblems,
  type EvalResult,
  generate,
  loadResults,
  REPORT,
  renderReport,
} from "../../evaluation/report.ts";

describe("the evaluation report", () => {
  test("REPORT.md is exactly what the committed results generate", () => {
    expect(readFileSync(REPORT, "utf8")).toBe(generate());
  });

  test("every committed result is self-consistent", () => {
    for (const { file, result } of loadResults())
      expect({ file, problems: consistencyProblems(result) }).toEqual({ file, problems: [] });
  });

  test("the canonical run is the newest current-schema result, and it has input digests", () => {
    const current = loadResults()
      .filter((x) => x.result.schema === CURRENT_SCHEMA)
      .sort((a, b) => b.result.measuredAt.localeCompare(a.result.measuredAt));
    expect(current.length).toBeGreaterThan(0);
    const newest = current[0] as { file: string; result: EvalResult };
    expect(generate()).toContain(`Canonical run: \`results/${newest.file}\``);
    expect(newest.result.inputs?.hostInputs).toMatch(/^[0-9a-f]{64}$/);
    expect(newest.result.inputs?.corpusInputs).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a result whose counts disagree with its rows is refused", () => {
    const [first] = loadResults().filter((x) => x.result.schema === CURRENT_SCHEMA);
    const broken = structuredClone(first?.result) as EvalResult;
    broken.parity.workerContentPasses += 1;
    expect(consistencyProblems(broken)).toContain("workerContentPasses differs from rows");
    expect(() => renderReport([{ file: "x.json", result: broken }], { cases: [] })).toThrow(
      "not self-consistent",
    );
  });
});
