/** The knowledge ledger (issue #239, R1): what the recorded trial says stayed, and nothing passed from agent to agent. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SWITCH_TRIAL } from "../../lib/connected";
import { buildLedger } from "../../lib/knowledge";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const ledger = buildLedger(read);

describe("the recorded switch between agents", () => {
  it("is three real agents and two stand-ins, each told apart", () => {
    expect(ledger.turns.map((t) => [t.who, t.live, t.runner])).toEqual([
      ["Planning step", false, null],
      ["Claude Code", true, "claude-code"],
      ["Codex", true, "codex"],
      ["OpenCode", true, "opencode"],
      ["Review client", false, null],
    ]);
  });
  it("names every record as the trial does, and joins it to the turn that left it", () => {
    const text = read(SWITCH_TRIAL);
    for (const r of ledger.records) {
      expect(text, r.id).toContain(r.ref.replace("issue ", ""));
      expect(
        ledger.turns.filter((t) => t.leaves.includes(r.id)),
        r.id,
      ).toHaveLength(1);
    }
  });
  it("lets no turn work from what is not in the records, and no credential be one", () => {
    const there = new Set<string>();
    for (const t of ledger.turns) {
      for (const r of t.reads) expect(there.has(r), `${t.who}: ${r}`).toBe(true);
      for (const r of t.leaves) there.add(r);
    }
    expect(JSON.stringify(ledger)).not.toMatch(/token|credential|secret|session id/i);
  });
  it("shows the results and what each worked from as they were, by name", () => {
    expect(ledger.records.map((r) => [r.id, r.ref, r.state])).toEqual([
      ["specification", "issue #100", undefined],
      ["first-commit", "1564755", "PASS"],
      ["second-commit", "06caccb", "PASS"],
      ["pull-request", "#101", undefined],
    ]);
    expect(ledger.turns.map((t) => t.reads)).toEqual([
      [],
      ["specification"],
      ["specification", "first-commit"],
      ["specification", "second-commit"],
      ["second-commit", "pull-request"],
    ]);
  });
  it("says what went wrong in it", () => {
    expect(ledger.turns.filter((t) => t.flaw).map((t) => t.who)).toEqual(["Codex"]);
  });
  it.each([
    ["a commit that is not in its turn", "commit 1564755", "work"],
    ["a review of another head", "PR #101 head 06caccb", "PR #101 head 1564755"],
    ["a last check of another commit", "verify PASS on 06caccb", "verify PASS on 1564755"],
    [
      "a second agent that was told more",
      "only 'continue DEMO-001'",
      "'continue DEMO-001' and the plan",
    ],
    ["an agent nobody knows", '"by": "OpenCode"', '"by": "Another agent"'],
  ])("refuses %s", (_name, from, to) => {
    expect(read(SWITCH_TRIAL)).toContain(from);
    expect(() => buildLedger((rel) => read(rel).replace(from, to))).toThrow();
  });
});
