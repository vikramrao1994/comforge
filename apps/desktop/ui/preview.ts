/**
 * The interface over synthetic data, for the browser tests and for screenshots. Never part of
 * the packaged application: it has no native side, and the build that ships does not include it.
 * `?scenario=` picks the data; `window.__calls` records what the window asked the native side.
 */
import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import Gallery from "./gallery/Gallery.vue";
import { useBridge, useDispatcher } from "./store.ts";
import "./styles.css";
import { event, type Fake, fakeBridge, job, update } from "./test/fake.ts";
import ui from "./ui.ts";

const id = (n: number) => `job-${String(n).repeat(32)}`;
const scenarios: Record<string, () => Fake> = {
  empty: () => fakeBridge({ configured: false, jobs: [] }),
  signin: () => fakeBridge({ configured: false, jobs: [], github: false }),
  // An update is offered while nothing runs: the Updates panel in Settings.
  update: () =>
    fakeBridge({
      jobs: [],
      runtime: "stopped",
      offers: true,
      update: update({
        status: "available",
        available: {
          version: "0.1.2",
          notes:
            "Synthetic release notes for this preview.\n\n- The job timeline keeps its place after a refresh.\n- Clearer wording when a check before launch fails.",
          published: "2026-12-20T10:00:00.000Z",
        },
      }),
    }),
  inbox: () =>
    fakeBridge({
      jobs: [
        job({ jobId: id(1), issue: 42, ticket: "WIDGET-42" }),
        job({
          jobId: id(2),
          issue: 18,
          ticket: "WIDGET-18",
          state: "blocked",
          reason: "preflight-failed",
          preflight: [
            {
              check: "validation-commands",
              reason: "the validation command is not permitted by policy",
              remediation: "permit it in the repository's settings, or change the command",
            },
          ],
          updatedAt: "2026-12-18T09:50:00.000Z",
        }),
        job({
          jobId: id(3),
          issue: 41,
          ticket: "WIDGET-41",
          reason: null,
          state: "running",
          authorized: true,
          attempts: 1,
          updatedAt: "2026-12-18T10:04:00.000Z",
        }),
        job({
          jobId: id(4),
          issue: 39,
          ticket: "WIDGET-39",
          reason: null,
          state: "completed",
          authorized: true,
          attempts: 1,
          pullRequest: 57,
          cleanup: { state: "awaiting-merge" },
          updatedAt: "2026-12-18T09:20:00.000Z",
        }),
      ],
      events: [
        event(id(3), 1, { type: "discovered" }),
        event(id(3), 2),
        event(id(3), 3, { type: "authorized" }),
        event(id(3), 4, { from: "ready", to: "claimed" }),
        event(id(3), 5, { type: "attempt" }),
      ],
    }),
  question: () =>
    fakeBridge({
      jobs: [
        job({
          jobId: id(5),
          issue: 18,
          ticket: "WIDGET-18",
          reason: "awaiting-answer",
          state: "running",
          authorized: true,
          attempts: 1,
          intervention: {
            requestId: `req-${"5".repeat(32)}`,
            kind: "question",
            state: "pending",
            text: "The runbook references two API versions. Which should the documentation describe?",
            expiresAt: "2026-12-21T10:00:00.000Z",
          },
        }),
      ],
      events: [
        event(id(5), 1, { type: "discovered" }),
        event(id(5), 2),
        event(id(5), 3, { type: "authorized" }),
        event(id(5), 4, { type: "attempt" }),
      ],
    }),
  // The three situations of the owner's smoke jobs 002–004 (#192, revision 1), as synthetic
  // records: a launch budget used up, a verified head blocked by a delivery refusal, a delivery
  // that stopped part-way with a pull request on record. And a pull request awaiting review.
  smoke: () => {
    const head = "c0ffee".padEnd(40, "0");
    return fakeBridge({
      jobs: [
        job({
          jobId: id(6),
          issue: 102,
          ticket: "WIDGET-102",
          state: "blocked",
          reason: "authorization-exhausted",
          authorized: true,
          attempts: 3,
          launches: { used: 3, authorized: 3, remaining: 0 },
          updatedAt: "2026-12-18T10:06:00.000Z",
        }),
        job({
          jobId: id(7),
          issue: 103,
          ticket: "WIDGET-103",
          state: "blocked",
          reason: "delivery-refused",
          authorized: true,
          attempts: 1,
          launches: { used: 1, authorized: 1, remaining: 0 },
          updatedAt: "2026-12-18T10:05:00.000Z",
        }),
        job({
          jobId: id(8),
          issue: 104,
          ticket: "WIDGET-104",
          state: "uncertain",
          reason: "delivery-incomplete",
          authorized: true,
          attempts: 1,
          pullRequest: 61,
          updatedAt: "2026-12-18T10:04:00.000Z",
        }),
        job({
          jobId: id(9),
          issue: 39,
          ticket: "WIDGET-39",
          reason: null,
          state: "completed",
          authorized: true,
          attempts: 1,
          pullRequest: 57,
          cleanup: { state: "awaiting-merge" },
          updatedAt: "2026-12-18T09:20:00.000Z",
        }),
      ],
      records: {
        [id(7)]: { verifiedHead: head, head },
        [id(8)]: { head, pullRequest: 61, delivery: { mode: "draft", result: "incomplete" } },
      },
    });
  },
};

const params = new URLSearchParams(location.search);
const bridge = (scenarios[params.get("scenario") ?? "inbox"] ?? scenarios.inbox)?.() as Fake;
// The browser tests read what the window asked (`__calls`); the recordings change the synthetic
// state through the fake (`__fake`), as the engine's records would change.
Object.assign(window, { __calls: bridge.calls, __fake: bridge });
useBridge(bridge);
const pinia = createPinia();
const view = params.get("view");
createApp(view === "gallery" ? Gallery : App)
  .use(pinia)
  .use(ui)
  .mount("#app");
// A screen to open first, for the browser tests and screenshots (synthetic data only).
const first = (state: string) => bridge.state.jobs.find((j) => j.state === state)?.jobId;
if (view === "jobs") useDispatcher(pinia).go({ name: "jobs" });
if (view === "approval")
  useDispatcher(pinia).go({ name: "approval", jobId: first("awaiting_authorization") });
if (view === "uncertain") useDispatcher(pinia).go({ name: "job", jobId: first("uncertain") });
if (view === "repository")
  useDispatcher(pinia).go({ name: "repository", repositoryKey: "widgets" });
if (view === "settings") useDispatcher(pinia).go({ name: "settings" });
if (view === "setup") useDispatcher(pinia).go({ name: "setup" });
if (view === "blocked")
  useDispatcher(pinia).go({
    name: "job",
    jobId: bridge.state.jobs.find((j) => j.state === "blocked")?.jobId,
  });
