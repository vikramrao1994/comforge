/**
 * The window's work under load, over the recording fake bridge in happy-dom (issue #201): with 50
 * jobs and 0, 100 or 1000 events, how many native calls a minute of idle costs (by method), how
 * long each idle refresh takes (p50/p95), how many DOM mutations an idle minute causes (a refresh
 * that read nothing new should cause none), and how long a route change takes (p50/p95). It uses
 * only the store and the shell, so the same file measures an older build. Run on demand only:
 * `DESKTOP_MEASURE=1 bunx vitest run ui/test/load.measure.test.ts --silent=false`; one JSON line
 * per load (`LOAD {…}`).
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { expect, test, vi } from "vitest";
import App from "../App.vue";
import { POLL_MS, useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { event, fakeBridge, job } from "./fake.ts";

const OUT = process.env.DESKTOP_MEASURE;
const STATES = ["awaiting_authorization", "running", "blocked", "completed", "verifying", "failed", "uncertain", "cancelled"];
const pct = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return +(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0).toFixed(2);
};

test.skipIf(!OUT)(
  "idle calls, refresh cost, idle mutations and route changes under 0, 100 and 1000 events",
  async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    for (const load of [0, 100, 1000]) {
      const pinia = createPinia();
      setActivePinia(pinia);
      const jobs = Array.from({ length: 50 }, (_, i) =>
        job({
          jobId: `job-${String(i).padStart(32, "0")}`,
          issue: 100 + i,
          ticket: `WIDGET-${100 + i}`,
          state: STATES[i % STATES.length] as string,
          authorized: i % 2 === 0,
          attempts: i % 3,
          updatedAt: new Date(Date.UTC(2026, 11, 18, 10, i)).toISOString(),
        }),
      );
      const perJob = Math.ceil(load / jobs.length);
      const events = load === 0 ? [] : jobs.flatMap((j) => Array.from({ length: perJob }, (_, s) => event(j.jobId, s + 1))).slice(0, load);
      const bridge = fakeBridge({ jobs, events });
      useBridge(bridge);
      const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
      await flushPromises();
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await flushPromises();
      const store = useDispatcher();
      store.go({ name: "jobs" });
      await flushPromises();

      // Idle: one minute of refreshes over unchanged data, on the jobs list.
      const before = bridge.calls.length;
      let mutations = 0;
      const observer = new MutationObserver((records) => {
        mutations += records.length;
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      const refreshes: number[] = [];
      for (let tick = 0; tick < 60_000 / POLL_MS; tick += 1) {
        const t = performance.now();
        await vi.advanceTimersByTimeAsync(POLL_MS);
        await flushPromises();
        refreshes.push(performance.now() - t);
      }
      await flushPromises();
      observer.disconnect();
      const idle = bridge.calls.slice(before);
      const byMethod: Record<string, number> = {};
      for (const c of idle) {
        const name = c.name === "read" ? `read:${String(c.args[0])}` : c.name;
        byMethod[name] = (byMethod[name] ?? 0) + 1;
      }

      // Route changes, ten rounds over the screens every build has.
      const routes = ["inbox", "jobs", "repositories", "settings"] as const;
      const changes: number[] = [];
      for (let round = 0; round < 10; round += 1)
        for (const name of routes) {
          const t = performance.now();
          store.go({ name });
          await flushPromises();
          changes.push(performance.now() - t);
        }
      expect(wrapper.find("h1").exists()).toBe(true);
      console.log(
        `LOAD ${JSON.stringify({
          events: load,
          idleCallsPerMinute: idle.length,
          byMethod,
          refreshMs: { p50: pct(refreshes, 50), p95: pct(refreshes, 95) },
          idleMutations: mutations,
          routeChangeMs: { p50: pct(changes, 50), p95: pct(changes, 95) },
        })}`,
      );
      wrapper.unmount();
    }
    vi.useRealTimers();
  },
  300_000,
);
