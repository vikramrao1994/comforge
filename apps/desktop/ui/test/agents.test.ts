/**
 * Agent identity and observed state as a truth table (issue #201, R8–R10): an identity is a
 * recorded or configured runner id, never availability; a state is what the record shows; a
 * handoff only where a later attempt names another runner.
 */
import { describe, expect, test } from "vitest";
import { type Expression, expressionOf, handoffs, identity, presence } from "../agents.ts";
import type { AttemptRecord } from "../execution.ts";
import { job } from "./fake.ts";

const at = "2026-12-18T10:01:00.000Z";
const attempt = (n: number, agent: string, over: Partial<AttemptRecord> = {}): AttemptRecord => ({
  n,
  agent,
  phase: "exited",
  startedAt: at,
  endedAt: at,
  ...over,
});

describe("identity", () => {
  test("known runners have their names and accents; any other id is itself; none is none", () => {
    expect(identity("claude-code")).toEqual({ id: "claude-code", name: "Claude Code", variant: "claude-code" });
    expect(identity("codex").name).toBe("Codex");
    expect(identity("opencode").variant).toBe("opencode");
    expect(identity("my-runner")).toEqual({ id: "my-runner", name: "my-runner", variant: "custom" });
    expect(identity(null)).toEqual({ id: null, name: "No agent", variant: "none" });
    expect(identity("")).toEqual({ id: null, name: "No agent", variant: "none" });
    // An id is text the window shows: bounded, no markup or control characters.
    expect(identity(`<img src=x>${"a".repeat(80)}`).name).not.toMatch(/[<>= ]/);
    expect(identity(`<img src=x>${"a".repeat(80)}`).name.length).toBeLessThanOrEqual(40);
    expect(identity("\u0000\u0001").variant).toBe("none");
  });
});

describe("observed state", () => {
  test("each job state is its own agent state, said in words", () => {
    const of = (over: Parameters<typeof job>[0], attempts: AttemptRecord[] = []) => presence(job(over), attempts).state;
    expect(of({ state: "awaiting_authorization" })).toBe("approval");
    expect(of({ state: "ready", authorized: true })).toBe("queued");
    expect(of({ state: "preparing", authorized: true })).toBe("preparing");
    expect(of({ state: "running", authorized: true, attempts: 1, agent: "codex" })).toBe("running");
    expect(of({ state: "verifying", authorized: true, attempts: 1 })).toBe("verifying");
    expect(of({ state: "delivering", authorized: true, attempts: 1 })).toBe("delivering");
    expect(of({ state: "completed", authorized: true, attempts: 1 })).toBe("completed");
    expect(of({ state: "failed", authorized: true, attempts: 1 })).toBe("failed");
    expect(of({ state: "cancelled" })).toBe("cancelled");
    expect(of({ state: "superseded" })).toBe("cancelled");
    expect(of({ state: "uncertain", attempts: 1 })).toBe("uncertain");
    expect(of({ state: "teleporting" })).toBe("unknown");
    expect(
      of({ state: "running", attempts: 1, intervention: { requestId: "q", kind: "question", state: "pending", text: "?", expiresAt: null } as never }),
    ).toBe("question");
  });

  test("blocked before launch is never a launched agent: preflight, attempt 0, or a spawn that failed", () => {
    expect(presence(job({ state: "blocked", reason: "preflight-failed", attempts: 0 })).state).toBe("blocked-before-launch");
    expect(presence(job({ state: "blocked", reason: "x", attempts: 1 }), [attempt(1, "codex", { started: false })]).state).toBe("blocked-before-launch");
    expect(presence(job({ state: "blocked", reason: "agent-blocked", attempts: 1 }), [attempt(1, "codex", { outcome: { status: "blocked" } })]).state).toBe(
      "blocked",
    );
    expect(presence(job({ state: "blocked", reason: "preflight-failed", attempts: 0 })).active).toBe(false);
  });

  test("only observed activity is lit, and a stale read lights nothing", () => {
    expect(presence(job({ state: "running", attempts: 1 })).active).toBe(true);
    expect(presence(job({ state: "verifying", attempts: 1 })).active).toBe(true);
    for (const state of ["awaiting_authorization", "ready", "blocked", "completed", "failed"])
      expect([state, presence(job({ state })).active]).toEqual([state, false]);
    const stale = presence(job({ state: "running", attempts: 1 }), [], { stale: true });
    expect([stale.state, stale.active]).toEqual(["stale", false]);
  });

  test("a recorded runner wins; a configured one is said to be only configured; none is none", () => {
    expect(presence(job({ state: "running", attempts: 2, agent: "claude-code" }), [attempt(1, "claude-code"), attempt(2, "codex")])).toMatchObject({
      identity: { name: "Codex" },
      source: "recorded",
      attempt: 2,
    });
    expect(presence(job({ state: "awaiting_authorization" }), [], { configured: "claude-code" })).toMatchObject({
      identity: { name: "Claude Code" },
      source: "configured",
    });
    expect(presence(job({ state: "awaiting_authorization" }))).toMatchObject({ identity: { variant: "none" }, source: "none" });
  });

  test("a completed job is the job's state: it says nothing of checks or merge", () => {
    expect(presence(job({ state: "completed", attempts: 1, pullRequest: 5 })).label.text).toBe("Job completed");
  });
});

describe("handoffs", () => {
  test("only a later attempt by a different runner is a handoff; a retry on the same runner is not", () => {
    expect(handoffs([attempt(1, "claude-code"), attempt(2, "claude-code")])).toEqual([]);
    const h = handoffs([attempt(1, "claude-code"), attempt(2, "codex"), attempt(3, "codex"), attempt(4, "opencode")]);
    expect(h.map((x) => [x.from.name, x.to.name, x.attempt])).toEqual([
      ["Claude Code", "Codex", 2],
      ["Codex", "OpenCode", 4],
    ]);
    // A missing runner id is never a handoff (nothing recorded to hand off from or to).
    expect(handoffs([attempt(1, "claude-code"), { n: 2, phase: "exited", startedAt: at }])).toEqual([]);
  });
});

describe("expressionOf: the face follows the recorded state, nothing else (#201, R15)", () => {
  const table: [string, Expression][] = [
    ["approval", "attentive"],
    ["question", "attentive"],
    ["blocked-before-launch", "alarmed"],
    ["blocked", "alarmed"],
    ["failed", "alarmed"],
    ["running", "working"],
    ["verifying", "working"],
    ["queued", "idle"],
    ["preparing", "idle"],
    ["delivering", "idle"],
    ["completed", "idle"],
    ["cancelled", "idle"],
    ["uncertain", "idle"],
    ["stale", "idle"],
    ["unknown", "idle"],
    ["anything-else", "idle"],
  ];
  test.each(table)("%s → %s", (state, expected) => {
    expect(expressionOf(state)).toBe(expected);
  });
});
