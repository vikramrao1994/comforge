import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ENGINE, looksLikeEvidence, readEvidence } from "../src/index.ts";
import { forged, sample } from "./forged.ts";

const file = (name: string) =>
  readFileSync(path.join(import.meta.dir, "../../../evidence/verification-001", name), "utf8");
const now = sample;
// Written before reports named the containment, by an earlier engine; the rest is as it was.
const before = (() => {
  const old = JSON.parse(
    file("sample-report-before.json").replaceAll(
      "no import breaks a domain rule and",
      "no import breaks the domain rule and",
    ),
  );
  old.results[0].tolerated = [];
  for (const r of old.results)
    Object.assign(r.report.engine, { version: ENGINE.version, containment: "none" });
  return JSON.stringify(old);
})();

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
  test("a forged one is not read, whatever was changed", () => {
    expect(readEvidence(sample).state).toBe("read");
    const believed = forged.filter((f) => readEvidence(f.text).state === "read").map((f) => f.name);
    expect(believed).toEqual([]);
    for (const text of ['{"action":"check","results":[]}', "{", "null"])
      expect(readEvidence(text).state).toBe("unreadable");
    expect(looksLikeEvidence('{"schema":"other"}')).toBe(false);
  });
});
