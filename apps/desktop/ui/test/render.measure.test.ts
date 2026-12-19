/**
 * Rendering cost in happy-dom (the method of docs/reports/desktop-001.md#measurements): the shell's
 * first render, the jobs list with 50 jobs (the engine's page size), a job view, a refresh that
 * changes one job, and a refresh that changes nothing. Run on demand only:
 * `DESKTOP_MEASURE=1 bunx vitest run ui/test/render.measure.test.ts --silent=false`, which prints one JSON line
 * per run (`MEASURE {…}`): the window may import nothing from Node, so it writes no file.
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

test.skipIf(!OUT)(
  "render timings",
  async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    for (let run = 0; run < 5; run += 1) {
      const pinia = createPinia();
      setActivePinia(pinia);
      const jobs = Array.from({ length: 50 }, (_, i) =>
        job({
          jobId: `job-${String(i).padStart(32, "0")}`,
          issue: 100 + i,
          ticket: `WIDGET-${100 + i}`,
          state: STATES[i % STATES.length] as string,
          reason: i % STATES.length === 2 ? "preflight-failed" : null,
          authorized: i % 2 === 0,
          attempts: i % 3,
          updatedAt: new Date(Date.UTC(2026, 11, 18, 10, i)).toISOString(),
        }),
      );
      const events = jobs.flatMap((j) => Array.from({ length: 10 }, (_, s) => event(j.jobId, s + 1)));
      const bridge = fakeBridge({ jobs, events });
      useBridge(bridge);
      let t = performance.now();
      const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
      await flushPromises();
      const first = performance.now() - t;
      const store = useDispatcher();

      t = performance.now();
      store.go({ name: "jobs" });
      await flushPromises();
      const list = performance.now() - t;

      t = performance.now();
      store.go({ name: "job", jobId: jobs[1]?.jobId });
      await flushPromises();
      const view = performance.now() - t;

      store.go({ name: "jobs" });
      await flushPromises();
      t = performance.now();
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await flushPromises();
      const unchanged = performance.now() - t;

      bridge.state.jobs = jobs.map((j, i) => (i === 0 ? { ...j, state: "running", updatedAt: "2026-12-19T00:00:00.000Z" } : j));
      t = performance.now();
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await flushPromises();
      const changed = performance.now() - t;
      expect(wrapper.find("h1").exists()).toBe(true);
      const row = {
        run,
        firstRenderMs: +first.toFixed(1),
        jobsListMs: +list.toFixed(1),
        jobViewMs: +view.toFixed(1),
        refreshUnchangedMs: +unchanged.toFixed(1),
        refreshOneChangedMs: +changed.toFixed(1),
        nodes: document.querySelectorAll("*").length,
      };
      console.log(`MEASURE ${JSON.stringify(row)}`);
      wrapper.unmount();
    }
    vi.useRealTimers();
  },
  120_000,
);
