import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { looksLikeEvidence, readEvidence } from "../src/index.ts";

const sample = (name: string) =>
  readFileSync(path.join(import.meta.dir, "../../../evidence/verification-001", name), "utf8");
const now = sample("sample-report.json");
// Written before reports named the containment; the rest is as it was.
const before = sample("sample-report-before.json").replaceAll(
  /"checker": "(.*?)"/g,
  '"checker": "$1", "containment": null',
);
type Any = Record<string, never> & { results: { report: Record<string, unknown> }[] };
const changed = (change: (file: Any) => void): string => {
  const file = JSON.parse(now) as Any;
  change(file);
  return JSON.stringify(file);
};

describe("a report that somebody has", () => {
  test("says what it claims, of which commit, and whether that is the one asked about", () => {
    const { head } = JSON.parse(now).results[0].report;
    const r = readEvidence(now, head);
    expect(r).toMatchObject({
      state: "read",
      standing: "claimed-by-the-file",
      current: true,
      head,
    });
    if (r.state !== "read") return;
    expect(r.questions.map((q) => q.claims)).toEqual(r.questions.map(() => "proved"));
    expect(readEvidence(now, "b".repeat(40))).toMatchObject({ current: false });
    expect(readEvidence(now)).toMatchObject({ current: null });
  });
  test("has the steps of a counterexample, and says when there were more", () => {
    const r = readEvidence(before);
    if (r.state !== "read") throw new Error(r.why);
    const found = r.questions.filter((q) => q.claims === "counterexample");
    expect(found.length).toBe(2);
    expect(found[0]?.steps[0]).toBe("worker 1 claims job 1");
    expect(found.every((q) => !q.shortened)).toBe(true);
  });
  test("is not believed when it contradicts itself, mixes commits or engines, or is something else", () => {
    const bad = [
      changed((f) => Object.assign(f.results[0]?.report as object, { complete: false })),
      changed((f) => Object.assign(f.results[1]?.report as object, { weakened: "base" })),
      changed((f) => Object.assign(f.results[1]?.report as object, { head: "b".repeat(40) })),
      changed((f) => Object.assign(f.results[1]?.report as object, { outcome: "counterexample" })),
      changed((f) => {
        (f.results[1]?.report.engine as Record<string, unknown>).sha256 = "b".repeat(64);
      }),
      changed((f) => Object.assign(f.results[0]?.report as object, { note: "trust me" })),
      '{"action":"check","results":[]}',
      "{",
    ];
    for (const text of bad) expect(readEvidence(text).state).toBe("unreadable");
    expect(looksLikeEvidence('{"schema":"other"}')).toBe(false);
  });
});
