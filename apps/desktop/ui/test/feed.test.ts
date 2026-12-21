/**
 * Issue #208 §3: the activity feed as truth tables. Repeated events are summarized, never lost;
 * each row says who acted as the record shows it; the view follows new rows only while the person
 * is following, and a deliberate scroll stops it until they jump back. Arrival motion is decided
 * once per row, never on the first read, a reconnect or a duplicate.
 */
import { describe, expect, test } from "vitest";
import { arrivalMode, type Guide, guide, rowsOf, window as windowOf } from "../feed.ts";
import { event } from "./fake.ts";

const J = `job-${"3".repeat(32)}`;
const t = (s: number) => `2026-12-18T10:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000Z`;

describe("rows: oldest first, repeats summarized, each with its actor", () => {
  test("consecutive identical transitions become one row with a count and both times", () => {
    const rows = rowsOf(
      [
        event(J, 1, { type: "discovered", at: t(1) }),
        event(J, 2, { from: "ready", to: "claimed", at: t(2) }),
        event(J, 3, { from: "ready", to: "claimed", at: t(3) }),
        event(J, 4, { from: "ready", to: "claimed", at: t(4) }),
        event(J, 5, { type: "attempt", at: t(5) }),
      ],
      { agent: "codex" },
    );
    expect(rows.map((r) => [r.text, r.count])).toEqual([
      ["Issue discovered", 1],
      ["ready → claimed", 3],
      ["Agent attempt", 1],
    ]);
    expect(rows[1]).toMatchObject({ first: t(2), at: t(4), key: `${J}:2` });
  });
  test("the input order does not matter: rows follow the recorded sequence", () => {
    const rows = rowsOf(
      [event(J, 3, { type: "attempt", at: t(3) }), event(J, 1, { type: "discovered", at: t(1) }), event(J, 2, { type: "authorized", at: t(2) })],
      {},
    );
    expect(rows.map((r) => r.text)).toEqual(["Issue discovered", "Authorization applied", "Agent attempt"]);
  });
  test("a duplicate event (the same id read twice) is one row", () => {
    const e = event(J, 1, { type: "discovered", at: t(1) });
    expect(rowsOf([e, { ...e }], {})).toHaveLength(1);
  });
  test("actors: the dispatcher, the owner's grant, the recorded agent with its attempt; none invented", () => {
    const rows = rowsOf(
      [
        event(J, 1, { type: "discovered", at: t(1) }),
        event(J, 2, { type: "authorized", at: t(2) }),
        event(J, 3, { type: "attempt", at: t(3) }),
        event(J, 4, { from: "running", to: "verifying", at: t(4) }),
        event(J, 5, { type: "attempt", at: t(5) }),
      ],
      { agent: "claude-code" },
    );
    expect(rows.map((r) => r.actor)).toEqual(["Dispatcher", "Owner's grant", "Claude Code", "Dispatcher", "Claude Code"]);
    expect(rows.map((r) => r.attempt)).toEqual([null, null, 1, null, 2]);
    // No recorded agent: the attempt is the dispatcher's launch of an unnamed runner.
    expect(rowsOf([event(J, 1, { type: "attempt", at: t(1) })], {})[0]?.actor).toBe("Agent");
  });
  test("a stop is an outcome: failures and blocks carry their tone", () => {
    const rows = rowsOf(
      [event(J, 1, { from: "running", to: "failed", reasonCode: "agent-failed", at: t(1) }), event(J, 2, { from: "verifying", to: "completed", at: t(2) })],
      {},
    );
    expect(rows.map((r) => r.tone)).toEqual(["error", "ok"]);
  });
});

describe("window: the newest rows, older ones on request, nothing jumps", () => {
  test("shows the last N; asking for more adds older rows above", () => {
    const rows = rowsOf(
      Array.from({ length: 130 }, (_, i) => event(J, i + 1, { from: `s${i}`, to: `s${i + 1}`, at: t(i + 1) })),
      {},
    );
    expect(windowOf(rows, 60)).toMatchObject({ hidden: 70 });
    expect(windowOf(rows, 60).rows[0]?.key).toBe(`${J}:71`);
    expect(windowOf(rows, 120)).toMatchObject({ hidden: 10 });
    expect(windowOf(rows, 500)).toMatchObject({ hidden: 0 });
  });
});

describe("guide: the person's scroll wins over new rows", () => {
  const start: Guide = { following: true, unseen: 0 };
  test("following, a new row scrolls to it and counts nothing unseen", () => {
    expect(guide(start, { kind: "arrived", count: 2 })).toEqual({ state: { following: true, unseen: 0 }, scroll: true });
  });
  test("a deliberate scroll away from the end stops following; new rows are counted, not scrolled to", () => {
    const away = guide(start, { kind: "user-scroll", atEnd: false }).state;
    expect(away).toEqual({ following: false, unseen: 0 });
    expect(guide(away, { kind: "arrived", count: 3 })).toEqual({ state: { following: false, unseen: 3 }, scroll: false });
  });
  test("scrolling back to the end, or jumping, follows again and clears the count", () => {
    const behind: Guide = { following: false, unseen: 4 };
    expect(guide(behind, { kind: "user-scroll", atEnd: true })).toEqual({ state: { following: true, unseen: 0 }, scroll: false });
    expect(guide(behind, { kind: "jump" })).toEqual({ state: { following: true, unseen: 0 }, scroll: true });
  });
  test("a refresh that reads nothing new changes nothing", () => {
    const behind: Guide = { following: false, unseen: 4 };
    expect(guide(behind, { kind: "arrived", count: 0 })).toEqual({ state: behind, scroll: false });
  });
});

describe("arrival: one signal per new row, never on a first read, a reconnect or reduced motion", () => {
  test.each([
    [{ firstRead: true, reconnected: false, reduced: false }, "none"],
    [{ firstRead: false, reconnected: true, reduced: false }, "none"],
    [{ firstRead: false, reconnected: false, reduced: true }, "instant"],
    [{ firstRead: false, reconnected: false, reduced: false }, "halo"],
  ] as const)("%o → %s", (input, mode) => {
    expect(arrivalMode(input)).toBe(mode);
  });
});
