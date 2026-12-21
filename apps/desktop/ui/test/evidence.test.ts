/**
 * Issue #208 §4: a job's evidence, class by class, as a truth table. Verified at the exact head,
 * deferred or not run, agent-reported, observed by the broker (protected, same-user) or not
 * observed: each says what it is, and nothing is shown as more than it is. Green is reserved for
 * exact-head verification and protected broker records.
 */
import { describe, expect, test } from "vitest";
import { evidenceOf } from "../evidence.ts";
import { job } from "./fake.ts";

const HEAD = "c0ffee".padEnd(40, "0");
const OTHER = "beef".padEnd(40, "0");
const ci = (over: Record<string, unknown>) => ({
  state: "observed",
  verdict: "passing",
  complete: true,
  requiredKnown: true,
  head: HEAD,
  checkedAt: "2026-12-18T10:00:00.000Z",
  actionable: [],
  infrastructure: [],
  ...over,
});
const tools = (assurance: string, coverage = "observed") => ({
  schema: "comforge-tool-evidence/v1",
  assurance,
  servers: [{ server: "docs", coverage, authorized: ["search"], used: [{ tool: "search", succeeded: 2 }] }],
});
const delivered = job({ state: "completed", reason: null, pullRequest: 57, authorized: true, attempts: 1 });

const find = (items: ReturnType<typeof evidenceOf>["items"], id: string) => items.find((i) => i.id === id);

describe("verification and checks", () => {
  test("the dispatcher's verification at the delivered head is verified; checks complete and passing at that head too", () => {
    const e = evidenceOf({ ...delivered, ci: ci({}) as never }, { verifiedHead: HEAD, head: HEAD, attempts: [] });
    expect(find(e.items, "verification")).toMatchObject({ kind: "verified", label: { tone: "ok" } });
    expect(find(e.items, "checks")).toMatchObject({ kind: "verified", label: { tone: "ok" } });
    expect(e.counts.verified).toBe(2);
  });
  test("checks for another head are stale, never passing", () => {
    const e = evidenceOf({ ...delivered, ci: ci({ head: OTHER }) as never }, { verifiedHead: HEAD, head: HEAD, attempts: [] });
    expect(find(e.items, "checks")).toMatchObject({ kind: "stale", label: { tone: "warn" } });
  });
  test("passing so far, with required checks unreported, is not verified", () => {
    const e = evidenceOf({ ...delivered, ci: ci({ complete: false }) as never }, { verifiedHead: HEAD, attempts: [] });
    expect(find(e.items, "checks")).toMatchObject({ kind: "deferred" });
    expect(find(e.items, "checks")?.label.tone).not.toBe("ok");
  });
  test("failing checks name what failed", () => {
    const e = evidenceOf({ ...delivered, ci: ci({ verdict: "failing", actionable: ["test", "lint"] }) as never }, { verifiedHead: HEAD, attempts: [] });
    expect(find(e.items, "checks")).toMatchObject({ kind: "failed", label: { tone: "error" } });
    expect(find(e.items, "checks")?.detail).toMatch(/test, lint/);
  });
  test("no check observed is said as such; no verification recorded is not a pass", () => {
    const e = evidenceOf(delivered, { attempts: [] });
    expect(find(e.items, "checks")).toMatchObject({ kind: "deferred", label: { text: "Not observed" } });
    expect(find(e.items, "verification")).toMatchObject({ kind: "deferred" });
  });
  test("before delivery there is nothing to verify yet: neither row is shown as missing", () => {
    const e = evidenceOf(job({ state: "running", reason: null, authorized: true, attempts: 1 }), { attempts: [] });
    expect(find(e.items, "verification")).toMatchObject({ kind: "pending" });
    expect(find(e.items, "checks")).toBeUndefined();
  });
});

describe("tool use: protected, same-user, telemetry, unobserved", () => {
  test.each([
    ["protected", "observed", "observed", "ok"],
    ["same-user", "observed", "telemetry", "warn"],
    ["telemetry", "observed", "telemetry", "warn"],
    ["protected", "not-observed", "unobserved", "neutral"],
  ])("assurance %s, coverage %s → %s (%s)", (assurance, coverage, kind, tone) => {
    const e = evidenceOf(delivered, { attempts: [{ n: 1, agent: "claude-code", tools: tools(assurance, coverage) } as never] });
    const item = e.items.find((i) => i.id.startsWith("tools"));
    expect(item).toMatchObject({ kind, label: { tone } });
  });
  test("no recorded tool use is 'none recorded', never 'not used'", () => {
    const e = evidenceOf(delivered, { attempts: [{ n: 1, agent: "claude-code" }] });
    expect(e.items.find((i) => i.id.startsWith("tools"))).toMatchObject({ kind: "unobserved", label: { text: "None recorded" } });
  });
});

describe("what the agent says", () => {
  test("an attempt's reported outcome is agent-reported, never verified", () => {
    const e = evidenceOf(delivered, { attempts: [{ n: 1, agent: "claude-code", outcome: { status: "done" } }] });
    expect(find(e.items, "agent-1")).toMatchObject({ kind: "agent-reported", label: { tone: "neutral" } });
  });
});
