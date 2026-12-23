/**
 * Issue #211: the window reads when the record changes, not on a clock. What must hold whatever is
 * said, lost, repeated or late: every event once, no command, nothing drawn again that did not change,
 * and the old short interval wherever nobody says when the record changes.
 */
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toRaw } from "vue";
import { useFeedback } from "../feedback.ts";
import { gaps, mergeEvents } from "../model.ts";
import { share, shareRuntime, shareStatus } from "../share.ts";
import { POLL_MS, RECONCILE_MS, useBridge, useDispatcher } from "../store.ts";
import type { RuntimeState, StatusResult } from "../types.ts";
import { event, type Fake, fakeBridge, job } from "./fake.ts";

const id = (n: number) => `job-${String(n).padStart(32, "0")}`;
const time = (s: number) => new Date(Date.UTC(2026, 11, 18, 10, 0, 0) + s * 1000).toISOString();
let bridge: Fake;
const reads = () => bridge.calls.filter((c) => c.name === "runtimeState").length;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function opened(over: Partial<Fake["state"]> = {}) {
  setActivePinia(createPinia());
  bridge = fakeBridge(over);
  useBridge(bridge);
  const store = useDispatcher();
  store.startPolling();
  await store.init();
  return store;
}
const visible = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  useDispatcher().stopPolling();
  visible("visible");
  vi.useRealTimers();
});

describe("when the native side says that the record changed", () => {
  test("it is read at once, and two idle minutes cost four reads at most instead of thirty", async () => {
    const store = await opened({ live: true });
    const before = reads();
    await pass(120_000);
    expect(reads() - before).toBeGreaterThanOrEqual(3);
    expect(reads() - before).toBeLessThanOrEqual(120_000 / RECONCILE_MS);
    const idle = reads();
    bridge.state.jobs = [job({ state: "running", updatedAt: time(60) })];
    bridge.say?.("record");
    await pass(1);
    expect(reads()).toBe(idle + 1);
    expect(store.jobs[0]?.state).toBe("running");
  });

  test("a heartbeat that is not late changes nothing; a lost signal reads", async () => {
    await opened({ live: true });
    const before = reads();
    for (let i = 0; i < 5; i += 1) bridge.say?.("heartbeat");
    await pass(1000);
    expect(reads()).toBe(before);
    bridge.say?.("lost");
    await pass(1);
    expect(reads()).toBe(before + 1);
  });

  test("a burst is one read at a time, never two at once, and what came last is read", async () => {
    const store = await opened({ live: true });
    let running = 0;
    let most = 0;
    const answer = bridge.runtimeState;
    bridge.runtimeState = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 100));
      running -= 1;
      return answer();
    };
    const before = reads();
    for (let i = 1; i <= 100; i += 1) {
      bridge.state.jobs = [job({ state: i === 100 ? "completed" : "running", updatedAt: time(i) })];
      bridge.say?.("record");
      await pass(10);
    }
    await pass(1000);
    expect(most).toBe(1);
    // A second of changes, each read 100 ms and a rest as long: about one read in 200 ms.
    expect(reads() - before).toBeLessThanOrEqual(8);
    expect(store.jobs[0]?.state).toBe("completed");
    expect(bridge.calls.some((c) => c.name.startsWith("control"))).toBe(false);
  });

  test("hidden, it reads no more often than it polled, and at once when it is seen again", async () => {
    await opened({ live: true });
    visible("hidden");
    const before = reads();
    for (let i = 0; i < 20; i += 1) {
      bridge.say?.("record");
      await pass(400);
    }
    expect(reads() - before).toBeLessThanOrEqual(8000 / POLL_MS + 1);
    await pass(60_000);
    const rested = reads();
    await pass(60_000);
    expect(reads()).toBe(rested);
    visible("visible");
    await pass(1);
    expect(reads()).toBe(rested + 1);
  });
});

test("a read put off while hidden does not hold back what changes once the window is seen", async () => {
  const store = await opened({ live: true });
  visible("hidden");
  bridge.say?.("record");
  await pass(100);
  visible("visible");
  await pass(1);
  bridge.state.jobs = [job({ state: "completed", updatedAt: time(9) })];
  bridge.say?.("record");
  await pass(10);
  expect(store.jobs[0]?.state).toBe("completed");
});

test("where nobody says when it changes, and after a failed read, it reads every four seconds", async () => {
  const store = await opened();
  let before = reads();
  await pass(POLL_MS * 5);
  expect(reads() - before).toBe(5);
  bridge.state.live = true;
  await pass(POLL_MS);
  bridge.state.fail.runtimeState = { code: "engine-lost", message: "gone", detail: {} };
  bridge.say?.("record");
  await pass(1);
  expect(store.stale).toBe(true);
  before = reads();
  await pass(POLL_MS * 3);
  expect(reads() - before).toBe(3);
});

describe("the journal", () => {
  test("an event recorded late, with an earlier time than one already read, is not lost", async () => {
    const jobs = [job({ jobId: id(1), updatedAt: time(100) }), job({ jobId: id(2), updatedAt: time(100) })];
    const store = await opened({ live: true, jobs, events: [event(id(1), 1, { at: time(100) })] });
    bridge.state.events.push(event(id(2), 1, { at: time(98) }));
    bridge.say?.("record");
    await pass(1);
    expect(store.events.map((e) => e.jobId)).toEqual([id(1), id(2)]);
    const history = useFeedback().activity.length;
    for (let i = 0; i < 5; i += 1) {
      bridge.say?.("record");
      await pass(10);
    }
    expect(store.events).toHaveLength(2);
    expect(useFeedback().activity).toHaveLength(history);
  });

  test("a long one opens with its newest events, whole, in a few pages", async () => {
    const jobs = Array.from({ length: 200 }, (_, j) => job({ jobId: id(j), updatedAt: time(j * 1000 + 99) }));
    const events = jobs.flatMap((j, n) => Array.from({ length: 100 }, (_, s) => event(j.jobId, s + 1, { at: time(n * 1000 + s) })));
    const store = await opened({ live: true, jobs, events });
    expect(store.events).toHaveLength(500);
    expect(store.events[0]?.at).toBe(time(199 * 1000 + 99));
    expect(new Set(store.events.map((e) => e.jobId)).size).toBe(5);
    expect(gaps(store.events)).toEqual([]);
    expect(bridge.calls.filter((c) => c.name === "read" && c.args[0] === "events").length).toBeLessThanOrEqual(4);
  });

  test("one with few events for each job is read back as far as the window holds", async () => {
    const jobs = Array.from({ length: 300 }, (_, j) => job({ jobId: id(j), updatedAt: time(j * 10 + 2) }));
    const events = jobs.flatMap((j, n) => [1, 2, 3].map((s) => event(j.jobId, s, { at: time(n * 10 + s - 1) })));
    const store = await opened({ live: true, jobs, events });
    expect(store.events).toHaveLength(500);
    const newest = mergeEvents([], events, 500).map((e) => e.eventId);
    expect(store.events.map((e) => e.eventId)).toEqual(newest);
  });

  test("a burst larger than one refresh reads is read to its end without waiting", async () => {
    const store = await opened({ live: true, jobs: [job({ jobId: id(1), updatedAt: time(0) })], events: [event(id(1), 1, { at: time(0) })] });
    for (let s = 2; s <= 3000; s += 1) bridge.state.events.push(event(id(1), s, { at: time(1) }));
    bridge.say?.("record");
    await pass(3000);
    expect(store.events[0]?.sequence).toBe(3000);
    expect(store.moreEvents).toBe(false);
  });
});

describe("a journal page that fails", () => {
  /** The second page asked for from now on is refused, once. */
  const failSecond = () => {
    const read = bridge.read;
    let pages = 0;
    bridge.read = ((method: string, params: never) => {
      if (method === "events") pages += 1;
      if (method === "events" && pages === 2) return Promise.reject({ code: "engine-timeout", message: "late", detail: {} });
      return read(method as never, params);
    }) as never;
  };
  test("loses nothing of a backlog: what was read is kept, the rest is read next, each is news once", async () => {
    const store = await opened({ live: true, jobs: [job({ jobId: id(1), updatedAt: time(0) })], events: [event(id(1), 1, { at: time(0) })] });
    for (let s = 2; s <= 401; s += 1) bridge.state.events.push(event(id(1), s, { at: time(s) }));
    failSecond();
    bridge.say?.("record");
    await pass(1);
    expect(store.stale).toBe(true);
    await pass(POLL_MS * 2);
    expect(store.stale).toBe(false);
    expect(store.events).toHaveLength(401);
    expect(gaps(store.events)).toEqual([]);
  });
  test("of the first read begins that read again", async () => {
    setActivePinia(createPinia());
    bridge = fakeBridge({
      live: true,
      jobs: [job({ jobId: id(1), updatedAt: time(300) })],
      events: Array.from({ length: 300 }, (_, s) => event(id(1), s + 1, { at: time(s) })),
    });
    useBridge(bridge);
    failSecond();
    const store = useDispatcher();
    store.startPolling();
    await store.init();
    expect(store.stale).toBe(true);
    await pass(POLL_MS);
    expect(store.stale).toBe(false);
    expect(store.events).toHaveLength(300);
  });
});

test("a burst larger than the window holds is news once, however often it is read again", async () => {
  const store = await opened({ live: true, jobs: [job({ updatedAt: time(0) })], events: [event(id(0), 1, { at: time(0) })] });
  const notify = vi.spyOn(useFeedback(), "notify");
  const waiting = { type: "transition", from: "discovered", to: "awaiting_authorization" };
  for (let n = 1; n <= 700; n += 1) bridge.state.events.push(event(id(n), 1, { ...waiting, at: time(10) }));
  bridge.say?.("record");
  await pass(1000);
  const [news, held] = [notify.mock.calls.length, toRaw(store.events)];
  expect(news).toBeGreaterThan(0);
  for (let i = 0; i < 5; i += 1) {
    bridge.say?.("record");
    await pass(100);
  }
  expect(notify.mock.calls.length).toBe(news);
  expect(toRaw(store.events)).toBe(held);
});

test("after the shell went away a signal reads nothing", async () => {
  const store = await opened({ live: true });
  store.stopPolling();
  const before = reads();
  bridge.say?.("record");
  await pass(60_000);
  expect(reads()).toBe(before);
});

describe("an unchanged answer", () => {
  const status = (at: string, age: number, jobs = [job({ jobId: id(1) }), job({ jobId: id(2) })]) =>
    ({
      enabled: true,
      paused: false,
      heartbeat: { at, ageSeconds: age, stale: false },
      polls: {},
      active: 0,
      counts: {},
      jobs,
      webhooks: [],
      at,
    }) as unknown as StatusResult;
  test("keeps the queue and every job in it, although the engine stamps each answer", () => {
    const before = status(time(1), 1);
    expect(shareStatus(before, status(time(5), 5))).toBe(before);
    const moved = shareStatus(before, status(time(5), 5, [job({ jobId: id(2), state: "running" }), job({ jobId: id(1) })]));
    expect(moved).not.toBe(before);
    expect(moved.jobs[1]).toBe(before.jobs[0]);
    expect(moved.jobs[0]?.state).toBe("running");
    expect(shareStatus(before, { ...status(time(5), 5), paused: true }).paused).toBe(true);
    const stale = status(time(5), 1000);
    stale.heartbeat.stale = true;
    expect(shareStatus(before, stale).heartbeat).toEqual(stale.heartbeat);
  });
  test("keeps the runtime state while its heartbeat is not late, and shows its age once it is", () => {
    const at = (age: number, stale: boolean) => ({ state: "listening", heartbeat: { at: time(0), ageSeconds: age, stale } }) as RuntimeState;
    const before = at(1, false);
    expect(shareRuntime(before, at(9, false))).toBe(before);
    const late = shareRuntime(before, at(1000, true));
    expect(late.heartbeat?.stale).toBe(true);
    expect(shareRuntime(late, at(1100, true)).heartbeat?.ageSeconds).toBe(1100);
  });
  test("share tells apart what differs only in shape", () => {
    expect(share({ a: undefined }, {})).toEqual({});
    expect(share([1], { 0: 1 } as never)).toEqual({ 0: 1 });
    expect(share({ a: null }, { a: {} })).toEqual({ a: {} });
    const list = [1, 2];
    expect(share(list, [1, 2])).toBe(list);
    expect(share(list, [1])).toEqual([1]);
  });
  test("is not assigned: nothing that is drawn from it is computed again", async () => {
    const store = await opened({ live: true, events: [event(id(1), 1)] });
    const [queue, events] = [toRaw(store.status), toRaw(store.events)];
    bridge.say?.("record");
    await pass(1);
    expect(toRaw(store.status)).toBe(queue);
    expect(toRaw(store.events)).toBe(events);
  });
});
