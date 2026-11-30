import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type CliMeasurement,
  COMPARISON_SCHEMA,
  compare,
  compareCli,
  compareScale,
  type Measurement,
  type ScaleMeasurement,
} from "../../benchmarks/experiments/efficiency-001/compare.ts";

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

  test("a tool set shrinks session start and makes the discovery call optional", () => {
    expect(committed.sessionStart).toHaveLength(3);
    for (const e of committed.sessionStart) {
      expect(e.candidateWithToolset.total).toBeLessThan(e.baseline.total);
      expect(e.candidateWithToolset.calls).toBe(0);
      // Without a set nothing got cheaper: the default is the baseline plus the new inputs.
      expect(e.candidateWithoutToolset.total).toBeGreaterThan(e.baseline.total);
    }
  });
});

describe("efficiency-001 at real scale", () => {
  const scaleBaseline = read("scale-baseline.json") as ScaleMeasurement;
  const scaleCandidate = read("scale-candidate.json") as ScaleMeasurement;
  const scale = read("scale-comparison.json");

  test("scale-comparison.json is derived from the two committed measurements", () => {
    expect(compareScale(scaleBaseline, scaleCandidate)).toEqual(scale);
    expect(scale.corpus.files).toBe(1228);
    expect(scale.corpus.index.candidate).toMatchObject({ documents: 1228, sections: 26081, retrieval: "lexical" });
    expect(scale.corpus.index.baseline.documents).toBe(1228);
  });

  test("both trees return the same documents and the same text", () => {
    expect(scale.parity).toEqual({ searchResults: true, readContent: true });
    expect(scale.searches.candidate.chars).toBe(scale.searches.baseline.chars);
  });

  test("known pays only on repeats; the first read costs more and an edit is a miss", () => {
    expect(scale.reads.first.addedChars).toBeGreaterThan(0);
    expect(scale.reads.repeat.hits).toBe(scale.reads.requests);
    expect(scale.reads.afterEdit.misses).toBe(4);
    expect(scale.reads.afterEdit.hits).toBe(scale.reads.requests - 4);
    expect(scale.reads.reExpansion.chars).toBeGreaterThan(scale.reads.breakEven.addedCharsPerRead);
  });

  test("different corpora or scripts are refused", () => {
    expect(() =>
      compareScale(scaleBaseline, {
        ...scaleCandidate,
        knowledge: { ...scaleCandidate.knowledge, corpus: { ...scaleCandidate.knowledge.corpus, digest: "x" } },
      }),
    ).toThrow("different corpora");
  });
});

describe("efficiency-001 through the CLI", () => {
  const cliBaseline = read("cli-baseline.json") as CliMeasurement;
  const cliCandidate = read("cli-candidate.json") as CliMeasurement;
  const cli = read("cli-comparison.json");

  test("cli-comparison.json is derived from the two committed measurements", () => {
    expect(compareCli(cliBaseline, cliCandidate)).toEqual(cli);
    expect(cliBaseline.tree.supports).toEqual({ brief: false, agentMode: false });
    expect(cliCandidate.tree.supports).toEqual({ brief: true, agentMode: true });
  });

  test("the same end state without a write, in half the invocations and no refusal", () => {
    for (const r of cli.resume) {
      expect(r.sameEndState).toBe(true);
      expect(r.githubWrites).toEqual({ baseline: 0, candidate: 0 });
      expect(r.invocations).toEqual({ baseline: 6, candidate: 3 });
      expect(r.refusals.candidate).toBe(0);
    }
  });

  test("with the encoding held equal the list is unchanged and refusals keep their codes", () => {
    for (const r of cli.reads) {
      expect(r.twoRefusals.sameCodes).toBe(true);
      if (r.mode === "compact") expect(r.listAll.reductionPercent).toBe(0);
    }
    // The quickstart itself grew; the session-start gain is the read it no longer asks for.
    const start = cli.sessionStart[0];
    expect(start.quickstartChars.candidate).toBeGreaterThan(start.quickstartChars.baseline);
    expect(start.invocations).toEqual({ baseline: 2, candidate: 1 });
  });
});
