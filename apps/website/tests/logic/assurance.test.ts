/** The homepage's bounded model (issue #239): what the engine answered, and nothing that it did not. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildModelCase, buildRunOutcome, MODEL_DIR } from "../../lib/assurance";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
/** The same files with one of them changed. */
const changed = (name: string, change: (s: string) => string) => (rel: string) =>
  rel === `${MODEL_DIR}/${name}` ? change(read(rel)) : read(rel);

describe("the model on the homepage", () => {
  it("is the recorded counterexample and the recorded proof of one rule", () => {
    const m = buildModelCase(read);
    expect(m.broken.property).toBe("sent-twice");
    expect(m.broken.steps.map((s) => s.sent)).toEqual([0, 1, 1, 2]);
    expect(m.fixed).toEqual({ states: 51, needed: 3, redundant: 1 });
    expect(m.packages).toBe("verification 0.2.0, cli 0.31.0");
    // What was repaired is what the public example has.
    expect(read("examples/verification-consumer/models/src/download.blood")).toContain(
      m.repair.join(""),
    );
    expect(m.repair[1]).toContain("s.taken && m.keeps(3u32)");
  });
  it.each([
    [
      "a proof that did not see every state",
      "fixed.json",
      '"complete":true',
      '"complete":false',
      /not proved in every state/,
    ],
    [
      "a limit called a proof",
      "fixed.json",
      '"outcome":"proved"',
      '"outcome":"inconclusive"',
      /not proved/,
    ],
    [
      "an engine that nothing contained",
      "fixed.json",
      '"containment":"bubblewrap"',
      '"containment":null',
      /not contained/,
    ],
    [
      "a broken model without its steps",
      "broken.json",
      '"outcome":"counterexample"',
      '"outcome":"error"',
      /no counterexample/,
    ],
    [
      "other bounds in the two",
      "broken.json",
      '"requests":2',
      '"requests":3',
      /same model and bounds/,
    ],
  ])("refuses %s", (_name, file, from, to, why) => {
    const compact = (s: string) => JSON.stringify(JSON.parse(s));
    expect(compact(read(`${MODEL_DIR}/${file}`))).toContain(from);
    expect(() => buildModelCase(changed(file, (s) => compact(s).replaceAll(from, to)))).toThrow(
      why,
    );
  });
});

describe("the recorded run in the evidence", () => {
  const RUN = "docs/demos/data/assurance-loop.json";
  it("is one change: refused as one commit, passed as another, and that one is the pull request", () => {
    const r = buildRunOutcome(read);
    expect(r).toEqual({
      failed: { commit: "1976164", findings: 3 },
      passed: { commit: "10b22a4" },
      checks: 2,
      pullRequest: 101,
      source: "/docs/demos/assurance-loop",
    });
    for (const x of [r.failed.commit, r.passed.commit])
      expect(read("docs/demos/assurance-loop.md")).toContain(x);
  });
  type Run = {
    records: {
      blocked: { json: { status: string; commit: string; security: string } };
      passed: { json: { status: string; commit: string; tests: string[] } };
      status: { json: { publications: { commit: string }[] } };
    };
  };
  it.each([
    [
      "a first commit that passed",
      (r: Run) => {
        r.records.blocked.json.status = "PASS";
      },
    ],
    [
      "a repair that failed",
      (r: Run) => {
        r.records.passed.json.status = "FAIL";
      },
    ],
    [
      "one commit that both failed and passed",
      (r: Run) => {
        r.records.passed.json.commit = r.records.blocked.json.commit;
      },
    ],
    [
      "a finding that does not block",
      (r: Run) => {
        r.records.blocked.json.security = "fail, 2 blocking";
      },
    ],
    ["fewer checks for the repair", (r: Run) => r.records.passed.json.tests.pop()],
    [
      "another commit in the pull request",
      (r: Run) => {
        (r.records.status.json.publications[0] as { commit: string }).commit =
          r.records.blocked.json.commit;
      },
    ],
  ])("refuses %s", (_name, change) => {
    const run = JSON.parse(read(RUN)) as Run;
    (change as (r: Run) => unknown)(run);
    expect(() => buildRunOutcome(() => JSON.stringify(run))).toThrow(RUN);
  });
});
