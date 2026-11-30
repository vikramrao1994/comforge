import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { COMPARISON_SCHEMA, compare, type Measurement } from "../../benchmarks/experiments/efficiency-001/compare.ts";

// The committed efficiency-001 evidence: the comparison is exactly what compare.ts derives from
// the two committed measurements, and it says what the report says, including the losses.

const DIR = path.resolve(import.meta.dir, "../../evidence/benchmarks/efficiency-001");
const read = (f: string) => JSON.parse(readFileSync(path.join(DIR, f), "utf8"));
const baseline = read("baseline.json") as Measurement;
const candidate = read("candidate.json") as Measurement;
const committed = read("comparison.json");

describe("efficiency-001 evidence", () => {
  test("comparison.json is derived from the two committed measurements", () => {
    expect(compare(baseline, candidate)).toEqual(committed);
    expect(committed.schema).toBe(COMPARISON_SCHEMA);
    expect(baseline.tree.supports).toMatchObject({ brief: false, knownDigest: false, toolsets: [] });
    expect(candidate.tree.supports).toMatchObject({ brief: true, knownDigest: true });
    expect(baseline.tree.source).not.toEqual(candidate.tree.source);
  });

  test("both trees reach the same end state without a write; the candidate in fewer calls", () => {
    for (const r of committed.resume) {
      expect(r.sameEndState).toBe(true);
      expect(r.endState.candidate).toBe("delivery planned");
      expect(r.githubWrites).toEqual({ baseline: 0, candidate: 0 });
      expect(r.calls.candidate).toBeLessThan(r.calls.baseline);
      expect(r.refusals.candidate).toBe(0);
    }
  });

  test("the losses are in the evidence, not only the gains", () => {
    const unset = committed.discovery.filter((d: { toolset: string | null }) => d.toolset === null);
    expect(unset.length).toBeGreaterThan(0);
    // Without a tool set, discovery is larger than the baseline's.
    for (const d of unset) expect(d.reductionPercent).toBeLessThan(0);
    // The first brief is larger than a status read, and an unused digest costs characters.
    for (const r of committed.reread) expect(r.firstReadReductionPercent).toBeLessThan(0);
    for (const k of committed.knowledge) expect(k.addedCharsWithoutKnown).toBeGreaterThan(0);
  });

  test("a tool set never lists more than the baseline listing for the same profiles", () => {
    for (const d of committed.discovery.filter((x: { toolset: string | null }) => x.toolset)) expect(d.tools.candidate).toBeLessThanOrEqual(d.tools.baseline);
  });

  test("a comparison of files measured by different scripts is refused", () => {
    expect(() => compare(baseline, { ...candidate, method: { script: "0".repeat(64) } })).toThrow("different versions");
  });
});
