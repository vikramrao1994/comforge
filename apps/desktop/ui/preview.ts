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
// Issue #198: a repository's discovered development files, by name only (synthetic).
const ENV_FILES = [
  {
    handle: "env-1",
    file: ".env",
    template: false,
    modified: 1766200000,
    bytes: 180,
    entries: [
      { name: "OPENROUTER_API_KEY", line: 1, status: "ok" },
      { name: "DATABASE_URL", line: 2, status: "ok" },
      { name: "PUBLIC_APP_URL", line: 3, status: "ok" },
      { name: "GITHUB_TOKEN", line: 4, status: "reserved" },
      { name: "ANTHROPIC_API_KEY", line: 5, status: "client-login" },
      { name: "FEATURE_FLAG", line: 6, status: "empty" },
    ],
  },
  {
    handle: "env-2",
    file: ".env.local",
    template: false,
    modified: 1766200100,
    bytes: 60,
    entries: [{ name: "DATABASE_URL", line: 1, status: "ok" }],
  },
  {
    handle: "env-3",
    file: ".env.example",
    template: true,
    modified: 1766100000,
    bytes: 90,
    entries: [{ name: "SENTRY_DSN", line: 1, status: "empty" }],
  },
] as Fake["state"]["envFiles"];
const scenarios: Record<string, () => Fake> = {
  // The Permissions screen with the engine this build bundles (research and test-first shown, not offered).
  permissions: () => fakeBridge({ envFiles: ENV_FILES }),
  // The same with an engine that honours them (dispatch 0.7.0, cli 0.27.0): a fixture of the next engine.
  "permissions-next": () =>
    fakeBridge({
      envFiles: ENV_FILES,
      engine: { dispatch: "0.7.0", cli: "0.27.0" },
      ownerGrants: true,
    }),
  // Issue #198, second revision: a delivered pull request whose checks failed, a follow-up budget
  // with one round queued, and a new job whose approval offers a budget (synthetic data only).
  "follow-up": () => {
    const root = id(1);
    const round = id(2);
    const head = "c".repeat(40);
    return fakeBridge({
      engine: { dispatch: "0.7.0", cli: "0.27.0" },
      followUp: {
        ci: "correct",
        reviews: "authorized",
        requiredChecks: ["test", "lint"],
        rounds: 2,
        hours: 72,
      },
      jobs: [
        job({
          jobId: root,
          issue: 42,
          ticket: "WIDGET-42",
          state: "completed",
          reason: null,
          authorized: true,
          attempts: 1,
          pullRequest: 61,
          nextAction: null,
          authorization: {
            source: "local",
            authorizationId: "1b4e28ba-2fa1-11d2-883f-0016d3cca427",
            delivery: "draft",
            expiresAt: "2026-12-21T10:00:00.000Z",
          },
          ci: {
            state: "failing",
            verdict: "failing",
            complete: true,
            requiredKnown: true,
            head,
            checkedAt: "2026-12-20T10:12:00.000Z",
            actionable: ["test"],
            infrastructure: [],
          },
          followUp: {
            ci: true,
            reviews: true,
            reviewers: ["reviewer-one"],
            rounds: { used: 1, authorized: 2 },
            launches: { reserved: 2, authorized: 4 },
            expiresAt: "2026-12-23T10:00:00.000Z",
            stopped: null,
            jobs: [{ jobId: round, round: 1, trigger: "ci", head, at: "2026-12-20T10:12:05.000Z" }],
          },
          updatedAt: "2026-12-20T10:12:05.000Z",
        }),
        job({
          jobId: round,
          issue: 42,
          ticket: "WIDGET-42",
          kind: "revision",
          state: "ready",
          reason: null,
          authorized: true,
          pullRequest: 61,
          reviewedHead: head,
          nextAction: null,
          authorization: {
            source: "follow-up",
            authorizationId: "6fa459ea-ee8a-3ca4-894e-db77e160355e",
            delivery: "draft",
            expiresAt: "2026-12-21T10:12:05.000Z",
          },
          followUpOf: { root, round: 1, trigger: "ci", evidence: ["test"] },
          updatedAt: "2026-12-20T10:12:06.000Z",
        }),
        job({
          jobId: id(3),
          issue: 44,
          ticket: "WIDGET-44",
          updatedAt: "2026-12-20T09:00:00.000Z",
        }),
      ],
    });
  },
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
if (view === "permissions")
  useDispatcher(pinia).go({ name: "repository", repositoryKey: "widgets", query: "permissions" });
if (view === "governance")
  useDispatcher(pinia).go({ name: "repository", repositoryKey: "widgets", query: "governance" });
if (view === "settings") useDispatcher(pinia).go({ name: "settings" });
// #201: the settings tabs, the workflow, the repositories and an execution, each on its own.
for (const tab of ["notifications", "updates", "advanced"])
  if (view === tab) useDispatcher(pinia).go({ name: "settings", query: tab });
if (view === "workflows") useDispatcher(pinia).go({ name: "workflows" });
if (view === "repositories") useDispatcher(pinia).go({ name: "repositories" });
if (view === "running") useDispatcher(pinia).go({ name: "job", jobId: first("running") });
if (view === "follow-up") useDispatcher(pinia).go({ name: "job", jobId: first("completed") });
if (view === "follow-up-round") useDispatcher(pinia).go({ name: "job", jobId: first("ready") });
if (view === "setup") useDispatcher(pinia).go({ name: "setup" });
if (view === "blocked")
  useDispatcher(pinia).go({
    name: "job",
    jobId: bridge.state.jobs.find((j) => j.state === "blocked")?.jobId,
  });
