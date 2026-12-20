import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { expressionOf } from "../../app/utils/agentIdentity";
import {
  back,
  choose,
  fromQuery,
  goTo,
  initialState,
  isLast,
  next,
  reset,
  shareLink,
  stateQuery,
} from "../../app/utils/playground";
import { buildScenarios, SCENARIO_IDS, SCENARIOS, ScenarioProblem } from "../../lib/scenarios";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");
const changed = (file: string, change: (text: string) => string) => (rel: string) =>
  rel === file ? change(read(rel)) : read(rel);

describe("the playground's scenarios (lib/scenarios.ts)", () => {
  const scenarios = buildScenarios(read);

  it("are the six the specification asks for, in a fixed order with closed ids", () => {
    expect(scenarios.map((s) => s.id)).toEqual([...SCENARIO_IDS]);
    for (const s of scenarios) {
      expect(s.steps.length).toBeGreaterThanOrEqual(3);
      expect(new Set(s.steps.map((x) => x.id)).size).toBe(s.steps.length);
    }
  });

  it("shows only recorded output for a recorded step: the command and the line are the transcript's own", () => {
    for (const s of scenarios)
      for (const step of s.steps) {
        if (step.evidence.kind !== "recorded") continue;
        const transcript = read(`docs${step.evidence.transcript.slice("/docs".length)}.md`);
        expect(transcript).toContain(step.evidence.line.replace(/…$/, ""));
      }
  });

  it("labels the only unrecorded scenario as documented behaviour, and nothing else is unrecorded", () => {
    const documented = scenarios
      .filter((s) => s.steps.some((x) => x.evidence.kind === "documented"))
      .map((s) => s.id);
    expect(documented).toEqual(["follow-up"]);
    expect(
      scenarios
        .find((s) => s.id === "follow-up")
        ?.steps.every((x) => x.evidence.kind === "documented"),
    ).toBe(true);
    // The documented behaviour is a released section of the guide.
    expect(read("docs/guides/local-dispatch.md")).toContain("## Follow up after delivery");
  });

  it("records a refusal as a refusal: the blocked and read-only steps have a failing exit status", () => {
    const step = (s: string, id: string) =>
      scenarios.find((x) => x.id === s)?.steps.find((x) => x.id === id);
    for (const [s, id] of [
      ["blocked", "check"],
      ["blocked", "refuse"],
      ["handoff", "refused"],
    ] as const) {
      const e = step(s, id)?.evidence;
      expect(e?.kind === "recorded" && e.exit).not.toBe(0);
      expect(expressionOf(step(s, id)?.state ?? "")).toBe("alarmed");
    }
  });

  it("never gives a person or Comforge itself a runner: only agents and principals have faces", () => {
    for (const s of SCENARIOS)
      for (const step of s.steps)
        if (step.role === "you" || step.role === "comforge")
          expect([s.id, step.id, step.runner]).toEqual([s.id, step.id, null]);
  });

  it("fails the build when a transcript no longer says what the page shows", () => {
    const edited = changed("docs/demos/first-workflow.md", (t) =>
      t.replace("status: PASS", "status: FAIL"),
    );
    expect(() => buildScenarios(edited)).toThrow(ScenarioProblem);
    expect(() => buildScenarios(edited)).toThrow(
      /first-workflow.md no longer contains "status: PASS"/,
    );
    const shorter = changed("docs/demos/parallel-agents.md", (t) =>
      t.replace(/\$ comforge prs[\s\S]*?(?=```)/, ""),
    );
    expect(() => buildScenarios(shorter)).toThrow(/has no step 9/);
  });
});

describe("the playground's state and links (app/utils/playground.ts)", () => {
  const scenarios = buildScenarios(read);

  it("steps forward and back, stops at the last step and never wraps", () => {
    let s = initialState(scenarios);
    expect(s).toEqual({ scenario: "delivery", step: 0 });
    expect(back(s)).toEqual(s);
    for (let i = 0; i < 20; i++) s = next(scenarios, s);
    expect(s.step).toBe(scenarios[0].steps.length - 1);
    expect(isLast(scenarios, s)).toBe(true);
    expect(back(s).step).toBe(s.step - 1);
    expect(reset(s)).toEqual({ scenario: "delivery", step: 0 });
    expect(goTo(scenarios, s, 99).step).toBe(scenarios[0].steps.length - 1);
    expect(goTo(scenarios, s, -3).step).toBe(0);
  });

  it("starts a chosen scenario at its first step and ignores an unknown one", () => {
    const s = { scenario: "delivery", step: 3 };
    expect(choose(scenarios, s, "handoff")).toEqual({ scenario: "handoff", step: 0 });
    expect(choose(scenarios, s, "nope")).toBe(s);
  });

  it("round-trips a link: scenario id and 1-based step, nothing else", () => {
    for (const sc of scenarios)
      for (let i = 0; i < sc.steps.length; i++) {
        const state = { scenario: sc.id, step: i };
        expect(fromQuery(scenarios, stateQuery(state))).toEqual(state);
      }
    expect(shareLink("https://comforge.dev", { scenario: "handoff", step: 2 })).toBe(
      "https://comforge.dev/workflows?scenario=handoff&step=3#playground",
    );
  });

  it("falls back safely for anything it does not recognise", () => {
    const first = { scenario: "delivery", step: 0 };
    expect(fromQuery(scenarios, {})).toEqual(first);
    expect(fromQuery(scenarios, { scenario: "<script>", step: "2" })).toEqual(first);
    expect(fromQuery(scenarios, { scenario: "handoff", step: "999" })).toEqual({
      scenario: "handoff",
      step: 5,
    });
    expect(fromQuery(scenarios, { scenario: "handoff", step: "-1" })).toEqual({
      scenario: "handoff",
      step: 0,
    });
    expect(fromQuery(scenarios, { scenario: "handoff", step: "2.5" })).toEqual({
      scenario: "handoff",
      step: 0,
    });
    expect(fromQuery(scenarios, { scenario: ["blocked", "handoff"], step: ["4"] })).toEqual({
      scenario: "blocked",
      step: 3,
    });
  });
});
