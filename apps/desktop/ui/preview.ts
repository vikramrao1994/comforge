/**
 * The interface over synthetic data, for the browser tests and for screenshots. Never part of
 * the packaged application: it has no native side, and the build that ships does not include it.
 * `?scenario=` picks the data; `window.__calls` records what the window asked the native side.
 */
import { createPinia } from "pinia";
import { createApp } from "vue";
import Gallery from "./gallery/Gallery.vue";
import { useBridge, useDispatcher } from "./store.ts";
import "./styles.css";
import { artifactSet } from "./test/artifactFixtures.ts";
import {
  ARCHITECTURE,
  CLAUDE_OPTIONS,
  COMMIT,
  ESTIMATE,
  fakeAudits,
  HANDOFF,
  NEWER,
  POLICIES,
  report,
  run,
} from "./test/auditFixtures.ts";
import { event, type Fake, fakeBridge, job, update } from "./test/fake.ts";
import { fakeOnboarding } from "./test/onboardingFixtures.ts";
import ui from "./ui.ts";
import { openWindow } from "./window.ts";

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
/**
 * Issue #206: a representative repository's discovery (synthetic names only, no value anywhere):
 * 60+ names across development files, a name set in two files, short flags, template-only and
 * empty names, reserved and client sign-in names, and names that read as privileged.
 */
const LARGE_ENV = (() => {
  const ok = (name: string, line: number) => ({ name, line, status: "ok" as const });
  const services = [
    "MAPS",
    "SEARCH",
    "LLM",
    "STORAGE",
    "MAIL",
    "SMS",
    "ANALYTICS",
    "CDN",
    "QUEUE",
    "CACHE",
    "VECTOR",
    "AUTH",
    "PAY_SANDBOX",
    "TRANSLATE",
    "OCR",
    "SPEECH",
  ];
  const dev = services.flatMap((s, i) => [
    ok(`DEV_${s}_API_KEY`, i * 2 + 1),
    ok(`DEV_${s}_URL`, i * 2 + 2),
  ]);
  const flags = [
    "FEATURE_BETA",
    "ENABLE_TRACING",
    "DEBUG_SQL",
    "USE_MOCKS",
    "STRICT_MODE",
    "LOG_JSON",
    "CI",
    "SEED",
  ].map((name, i) => ({ name, line: 40 + i, status: "too-short" as const }));
  const empty = ["SENTRY_DSN", "POSTHOG_KEY", "WEBHOOK_URL"].map((name, i) => ({
    name,
    line: 50 + i,
    status: "empty" as const,
  }));
  const refused = [
    { name: "GITHUB_TOKEN", line: 60, status: "reserved" as const },
    { name: "NPM_TOKEN", line: 61, status: "reserved" as const },
    { name: "ANTHROPIC_API_KEY", line: 62, status: "client-login" as const },
    { name: "OPENAI_API_KEY", line: 63, status: "client-login" as const },
    { name: "lower_case_name", line: 64, status: "invalid-name" as const },
  ];
  const privileged = [
    "PROD_DATABASE_URL",
    "ADMIN_API_TOKEN",
    "STRIPE_LIVE_SECRET",
    "SUPABASE_SERVICE_ROLE",
  ].map((name, i) => ok(name, 70 + i));
  return [
    {
      handle: "env-1",
      file: ".env",
      template: false,
      modified: 1766200000,
      bytes: 4200,
      entries: [...dev, ...flags, ...empty, ...refused, ...privileged],
    },
    {
      handle: "env-2",
      file: ".env.local",
      template: false,
      modified: 1766200100,
      bytes: 300,
      entries: [ok("DEV_LLM_API_KEY", 1), ok("DEV_SEARCH_API_KEY", 2), ok("LOCAL_ONLY_TOKEN", 3)],
    },
    {
      handle: "env-3",
      file: ".env.test",
      template: false,
      modified: 1766200200,
      bytes: 200,
      entries: [ok("TEST_FIXTURE_TOKEN", 1), ok("TEST_BROWSER_KEY", 2)],
    },
    {
      handle: "env-4",
      file: ".env.example",
      template: true,
      modified: 1766100000,
      bytes: 400,
      entries: [
        "EXAMPLE_API_KEY",
        "PLACEHOLDER_SECRET",
        "OPEN_ROUTER_API_KEY",
        "SAMPLE_WEBHOOK",
        "TEMPLATE_ONLY_URL",
      ].map((name, i) => ({ name, line: i + 1, status: "empty" as const })),
    },
  ] as Fake["state"]["envFiles"];
})();
const LARGE_BINDINGS: Fake["state"]["bindings"] = [
  { name: "DEV_LLM_API_KEY", from: "CFDS_WIDGETS__DEV_LLM_API_KEY", phases: ["agent", "verify"] },
  { name: "DEV_SEARCH_API_KEY", from: "CFDS_WIDGETS__DEV_SEARCH_API_KEY", phases: ["verify"] },
  { name: "DEV_MAPS_API_KEY", from: "CFDS_WIDGETS__DEV_MAPS_API_KEY", phases: ["verify"] },
  { name: "TEST_FIXTURE_TOKEN", from: "CFDS_WIDGETS__TEST_FIXTURE_TOKEN", phases: ["verify"] },
  { name: "DEV_STORAGE_API_KEY", from: "CFDS_WIDGETS__DEV_STORAGE_API_KEY", phases: ["agent"] },
];
/** The four prerequisite gaps of a dispatched run, as the readiness planner would report them. */
const READINESS: Fake["state"]["readiness"] = [
  {
    repository: "widgets",
    agent: "claude-code",
    declared: "trusted-base",
    problem: null,
    launchable: true,
    // Issue #206 R5: the policy's MCP servers, one probed (synthetic).
    mcp: [
      { server: "docs", status: "ready", reasons: [], env: [] },
      {
        server: "tracker",
        status: "ready",
        reasons: [],
        env: [],
        probe: { stage: "ok", reason: null, tools: 3, at: new Date().toISOString() },
      },
      { server: "issue-notes", status: "missing", reasons: ["auth-missing"], env: ["NOTES_TOKEN"] },
    ],
    checks: [
      { name: "lint", required: true, status: "ready", findings: [] },
      { name: "test", required: true, status: "ready", findings: [] },
      { name: "typecheck", required: true, status: "ready", findings: [] },
      {
        name: "desktop",
        required: true,
        status: "missing",
        findings: [
          {
            status: "missing",
            reason: "program-missing",
            phase: "agent",
            subject: "cargo",
            remedy:
              "Add cargo's folder to the agent's PATH (agentPolicy.path, or agents.clients.<agent>.path).",
          },
        ],
      },
      {
        name: "e2e",
        required: true,
        status: "forbidden",
        findings: [
          {
            status: "forbidden",
            reason: "command-denied",
            phase: "agent",
            subject: "bun run test:e2e",
            remedy:
              'Allow exactly "bun run test:e2e" in this repository\'s commands (a shorter prefix allows more).',
          },
          {
            status: "unknown",
            reason: "browser-not-probed",
            phase: "verification",
            subject: "browser",
            remedy:
              "It declares a browser runtime, which is not probed: install it where verification runs.",
          },
        ],
      },
      {
        name: "consumer",
        required: false,
        status: "unknown",
        findings: [
          {
            status: "unknown",
            reason: "network-not-probed",
            phase: "verification",
            subject: "network",
            remedy:
              "It declares a network need, which is not probed: run it where the network is known to be reachable.",
          },
        ],
      },
    ],
    summary: { ready: 3, blocked: 2, unknown: 1, optional: 1 },
  },
];
// Issue #206 R1: a check the repository lets an approval defer to the owner, unable to run here.
READINESS?.[0]?.checks.push({
  name: "native",
  required: true,
  status: "owner-pending",
  findings: [
    {
      status: "missing",
      reason: "program-missing",
      phase: "verification",
      subject: "xcodebuild",
      remedy:
        "Install xcodebuild where the dispatcher runs, or put its folder on the dispatcher's PATH.",
    },
  ],
});
if (READINESS?.[0]?.summary) Object.assign(READINESS[0].summary, { ownerPending: 1 });
/**
 * Issue #206 R4: what must still be live in a scenario (a pending question, an unexpired grant or
 * budget) expires relative to when the preview loads. A fixed date made the keyboard answer
 * journey fail once the wall clock passed it (the question showed as expired), on main too.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const scenarios: Record<string, () => Fake> = {
  // Issue #214: a launch the dispatcher refused, in a status that is new on every read (as in life).
  refused: () => {
    const refused = job({
      state: "blocked",
      reason: "preflight-failed",
      preflight: {
        check: "validation-commands",
        reason: "preflight-failed",
        remediation: "the validation command needs cargo: add its directory",
      },
    });
    const fake = fakeBridge({ jobs: [refused] });
    const read = fake.read.bind(fake);
    let n = 0;
    fake.read = ((method: string, params?: Record<string, unknown>) => {
      n += 1;
      fake.state.jobs = [
        { ...refused, updatedAt: new Date(Date.UTC(2026, 11, 18) + n).toISOString() },
      ];
      return read(method, params);
    }) as Fake["read"];
    return fake;
  },
  // Issue #214: a first answer the shell cannot draw, then a good one.
  broken: () => {
    const fake = fakeBridge();
    const good = fake.bootstrap.bind(fake);
    let n = 0;
    fake.bootstrap = async () => {
      n += 1;
      return n === 1 ? ({ ...(await good()), platform: null } as never) : good();
    };
    return fake;
  },
  // Issue #206: a representative repository on the next engine (readiness, follow-up), with
  // bound values that are missing or unreadable in the credential store.
  "settings-large": () =>
    fakeBridge({
      envFiles: LARGE_ENV,
      bindings: LARGE_BINDINGS,
      secrets: {
        CFDS_WIDGETS__TEST_FIXTURE_TOKEN: "absent",
        CFDS_WIDGETS__DEV_STORAGE_API_KEY: "unreadable",
      },
      readiness: READINESS,
      engine: { dispatch: "0.8.0", cli: "0.28.0" },
      followUp: {
        ci: "correct",
        reviews: "manual",
        requiredChecks: ["test", "lint"],
        rounds: 2,
        hours: 72,
      },
    }),
  // Issue #206 R4: MCP connections (synthetic servers, synthetic paths) and a job's tools used.
  "settings-mcp": () => {
    const pin = (c: string) => c.repeat(64);
    const done = job({ state: "completed", authorized: true, attempts: 1 });
    return fakeBridge({
      readiness: READINESS,
      engine: { dispatch: "0.8.0", cli: "0.28.0" },
      jobs: [done],
      policyMcp: {
        docs: {
          command: "/opt/example/bin/docs-mcp",
          args: ["--read-only"],
          tools: ["search", "get_page"],
          readOnly: true,
          pins: { search: pin("a"), get_page: pin("b") },
        },
        archive: { command: "/opt/example/bin/archive-mcp", tools: ["lookup"], readOnly: true },
      },
      mcp: {
        servers: [
          {
            client: "claude-code",
            scope: "user",
            source: "~/.claude.json",
            alias: "docs",
            transport: "stdio",
            command: "/opt/example/bin/docs-mcp",
            resolvedCommand: null,
            args: ["--read-only"],
            envNames: [],
            host: null,
            enabled: true,
            compatibility: { ok: true },
            inPolicy: "docs",
          },
          {
            client: "claude-code",
            scope: "project",
            source: "/work/widgets/.mcp.json",
            alias: "issue-notes",
            transport: "stdio",
            command: "notes-mcp",
            resolvedCommand: "/opt/example/bin/notes-mcp",
            args: ["serve"],
            envNames: ["NOTES_HOME"],
            host: null,
            enabled: true,
            compatibility: { ok: true },
            inPolicy: null,
          },
          {
            client: "claude-code",
            scope: "user",
            source: "~/.claude.json",
            alias: "tracker",
            transport: "http",
            command: null,
            resolvedCommand: null,
            args: [],
            envNames: [],
            host: "mcp.tracker.example",
            url: "https://mcp.tracker.example/mcp",
            enabled: true,
            compatibility: { ok: true },
            inPolicy: null,
          },
          {
            client: "claude-code",
            scope: "user",
            source: "~/.claude.json",
            alias: "legacy-feed",
            transport: "sse",
            command: null,
            resolvedCommand: null,
            args: [],
            envNames: [],
            host: "feed.example",
            url: null,
            enabled: true,
            compatibility: { ok: false, reason: "legacy-sse" },
            inPolicy: null,
          },
          {
            client: "claude-code",
            scope: "local",
            source: "~/.claude.json",
            alias: "search-index",
            transport: "stdio",
            command: "search-mcp",
            resolvedCommand: "/opt/example/bin/search-mcp",
            args: ["--key", null],
            envNames: [],
            host: null,
            enabled: true,
            compatibility: { ok: false, reason: "hidden-arguments" },
            inPolicy: null,
          },
          {
            client: "codex",
            scope: "user",
            source: "~/.codex/config.toml",
            alias: "docs",
            transport: "stdio",
            command: "/opt/example/bin/docs-mcp",
            resolvedCommand: null,
            args: [],
            envNames: [],
            host: null,
            enabled: true,
            compatibility: { ok: false, reason: "client-not-enforceable" },
            inPolicy: null,
          },
        ],
        unreadable: [],
        policy: [
          { alias: "docs", state: "present", differsFrom: ["codex:user"] },
          { alias: "archive", state: "command-missing", differsFrom: [] },
        ],
      },
      probes: {
        "issue-notes": {
          ok: true,
          server: { name: "issue-notes", version: "0.4.1" },
          tools: [
            { name: "search_notes", readOnlyHint: true, destructiveHint: null, pin: pin("c") },
            { name: "get_note", readOnlyHint: true, destructiveHint: null, pin: pin("d") },
            { name: "delete_note", readOnlyHint: null, destructiveHint: true, pin: pin("e") },
          ],
          failure: null,
          truncated: false,
        },
        tracker: {
          ok: true,
          server: { name: "tracker", version: "3.1.0" },
          tools: [
            { name: "search_issues", readOnlyHint: true, destructiveHint: null, pin: pin("1") },
            { name: "get_issue", readOnlyHint: true, destructiveHint: null, pin: pin("2") },
            { name: "close_issue", readOnlyHint: null, destructiveHint: true, pin: pin("3") },
          ],
          failure: null,
          truncated: false,
        },
        docs: {
          ok: true,
          server: { name: "docs", version: "2.0.0" },
          tools: [
            { name: "search", readOnlyHint: true, destructiveHint: null, pin: pin("a") },
            { name: "get_page", readOnlyHint: true, destructiveHint: null, pin: pin("f") },
          ],
          failure: null,
          truncated: false,
        },
      },
      records: {
        [done.jobId]: {
          attempts: [
            {
              n: 1,
              agent: "claude-code",
              phase: "exited",
              startedAt: "2026-12-20T09:00:00.000Z",
              endedAt: "2026-12-20T09:20:00.000Z",
              tools: {
                schema: "comforge-tool-evidence/v1",
                method: "broker",
                assurance: "same-user",
                attempt: 1,
                refusedSessions: 0,
                servers: [
                  {
                    server: "docs",
                    coverage: "observed",
                    authorized: ["search", "get_page"],
                    used: [
                      { tool: "search", succeeded: 4, failed: 0, refused: 0 },
                      { tool: "write_page", succeeded: 0, failed: 0, refused: 1 },
                    ],
                  },
                  { server: "archive", coverage: "unobserved", authorized: ["lookup"], used: [] },
                ],
                discarded: 0,
                truncated: false,
              },
            },
          ],
        },
      },
    });
  },
  // A held job whose verified work was delivered by hand: the engine shows its evidence first.
  "settings-reconcile": () => {
    const head = "d".repeat(40);
    const held = job({
      state: "blocked",
      reason: "delivery-refused",
      authorized: true,
      attempts: 1,
    });
    return fakeBridge({
      jobs: [held],
      records: { [held.jobId]: { verifiedHead: head, head } },
      readiness: READINESS,
      engine: { dispatch: "0.8.0", cli: "0.28.0" },
    });
  },
  // The same repository with the engine this build bundles: readiness is not available yet.
  "settings-current": () =>
    fakeBridge({
      envFiles: LARGE_ENV,
      bindings: LARGE_BINDINGS,
      secrets: { CFDS_WIDGETS__TEST_FIXTURE_TOKEN: "absent" },
    }),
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
            expiresAt: inHours(22),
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
            expiresAt: inHours(46),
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
            expiresAt: inHours(22),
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
  // Issue #208: the large fixture, the same on the baseline and the candidate: 120 jobs in three
  // repositories, in every state the queue records, and 1 200 events (ten per job). Synthetic.
  large: () => {
    const REPOS = ["example/widgets", "example/billing", "example/docs"] as const;
    const STATES = [
      ["running", null],
      ["completed", null],
      ["awaiting_authorization", "authorization-missing"],
      ["blocked", "preflight-failed"],
      ["ready", null],
      ["verifying", null],
      ["failed", "agent-failed"],
      ["completed", null],
      ["delivering", null],
      ["cancelled", "cancelled"],
    ] as const;
    const jobs = Array.from({ length: 120 }, (_, i) => {
      const [state, reason] = STATES[i % STATES.length] as (typeof STATES)[number];
      const n = 1000 + i;
      return job({
        jobId: `job-${String(n).padStart(32, "0")}`,
        repository: REPOS[i % REPOS.length] as string,
        issue: n,
        ticket: `LOAD-${n}`,
        state,
        reason,
        authorized: state !== "awaiting_authorization",
        attempts:
          state === "awaiting_authorization" || state === "ready" ? 0 : 1 + (i % 3 === 0 ? 1 : 0),
        agent: state === "awaiting_authorization" ? null : "claude-code",
        pullRequest: state === "completed" ? 2000 + i : null,
        cleanup: state === "completed" ? { state: "awaiting-merge" } : null,
        preflight:
          state === "blocked"
            ? {
                check: "validation-commands",
                reason: "the validation command is not permitted by policy",
                remediation: "permit it in the repository's settings",
              }
            : null,
        updatedAt: new Date(Date.UTC(2026, 11, 18, 10, 0, 0) - i * 60_000).toISOString(),
      });
    });
    const events = jobs.flatMap((j, i) =>
      Array.from({ length: 10 }, (_, k) =>
        event(j.jobId, k + 1, {
          repository: j.repository,
          ticket: j.ticket,
          at: new Date(Date.UTC(2026, 11, 18, 8, 0, 0) + i * 30_000 + k * 1_000).toISOString(),
          ...(k === 0
            ? { type: "discovered" }
            : k === 2
              ? { type: "authorized" }
              : k === 4
                ? { type: "attempt" }
                : { from: "ready", to: "claimed" }),
        }),
      ),
    );
    return fakeBridge({
      jobs,
      events,
      extraRepositories: {
        billing: { repository: "example/billing", repositoryId: 4343, checkout: "/work/billing" },
        docs: { repository: "example/docs", repositoryId: 4444, checkout: "/work/docs" },
      },
    });
  },
  // Issue #208 R1: a delivered job whose issue and pull request carry files: inputs (Markdown,
  // a hostile HTML mockup, an image), test evidence, a report, a recording, a PDF, and every
  // refusal the viewer must name (superseded, revoked, expired, untrusted, corrupted, a declared
  // type the bytes contradict, too large, unmanaged). Synthetic bytes only.
  artifacts: () =>
    fakeBridge({
      jobs: [
        job({
          jobId: id(4),
          issue: 42,
          ticket: "WIDGET-42",
          reason: null,
          state: "completed",
          authorized: true,
          attempts: 1,
          agent: "claude-code",
          pullRequest: 57,
          cleanup: { state: "awaiting-merge" },
        }),
      ],
      artifacts: artifactSet(),
      events: [
        event(id(4), 1, { type: "discovered" }),
        event(id(4), 2, { type: "authorized" }),
        event(id(4), 3, { type: "attempt" }),
        event(id(4), 4, { from: "delivering", to: "completed" }),
      ],
    }),
  // #227, R2: the running job of the capture that showed a specification with an agent whose start no
  // record proved: the state and one counted attempt, and nothing else. The same job, as it was.
  unproven: () =>
    fakeBridge({
      jobs: [
        job({
          jobId: id(3),
          issue: 41,
          ticket: "WIDGET-41",
          reason: null,
          state: "running",
          authorized: true,
          attempts: 1,
          checkpoint: null,
          updatedAt: "2026-12-18T10:04:00.000Z",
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
          preflight: {
            check: "validation-commands",
            reason: "the validation command is not permitted by policy",
            remediation: "permit it in the repository's settings, or change the command",
          },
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
            expiresAt: inHours(1),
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

// Issue #216: Repository Health, a held job continued by hand, and an approval's model.
const AUDITS = { cli: "0.29.0", dispatch: "0.9.0" };
const audited = (over: Parameters<typeof run>[1] = {}, noReport = false) => {
  const r = run(1, over);
  const older = run(2, {
    commit: NEWER,
    current: false,
    mode: "quick",
    startedAt: "2026-12-21T16:05:00.000Z",
    counts: { high: 1, medium: 2 },
  });
  return () =>
    fakeBridge({
      engine: AUDITS,
      launchOptions: [CLAUDE_OPTIONS],
      audit: fakeAudits({
        runs: [r, older],
        reports: noReport ? {} : { [r.runId]: report(r) },
        frozen: true,
      }),
    });
};
const heldByHand = (taken: boolean) => () => {
  const jobId = id(3);
  return fakeBridge({
    engine: AUDITS,
    jobs: [
      job({
        jobId,
        state: "blocked",
        reason: taken ? "manual-takeover" : "agent-usage-limit",
        authorized: true,
        attempts: 2,
        agent: "claude-code",
        ...(taken
          ? {
              manual: {
                state: "active" as const,
                takenAt: "2026-12-23T09:50:00.000Z",
                head: NEWER,
                returnedAt: null,
              },
            }
          : {}),
      }),
    ],
    handoffs: {
      [jobId]: {
        handoff: HANDOFF(taken),
        returnPlan: {
          head: NEWER,
          changed: true,
          outcome: "with-completion",
          next: { step: "verify", spendsLaunch: false },
        },
      },
    },
  });
};
Object.assign(scenarios, {
  health: audited(),
  "health-empty": () =>
    fakeBridge({ engine: AUDITS, launchOptions: [CLAUDE_OPTIONS], audit: fakeAudits() }),
  "health-running": audited({
    state: "running",
    endedAt: null,
    hasReport: false,
    counts: {},
    checks: run(1).checks.map((c, i, all) =>
      i === all.length - 1 ? { id: c.id, scope: c.scope, state: "running" } : c,
    ),
  }),
  "health-failed": audited(
    { state: "failed", reasonCode: "INTERRUPTED", hasReport: false, counts: {} },
    true,
  ),
  "health-cancelled": audited({
    state: "cancelled",
    reasonCode: "CANCELLED",
    current: false,
    refCommit: NEWER,
    checks: run(1).checks.map((c, i) => (i > 4 ? { ...c, state: "cancelled" as const } : c)),
  }),
  "health-old-engine": () => fakeBridge({ engine: { cli: "0.28.0", dispatch: "0.8.0" } }),
  "handoff-offered": heldByHand(false),
  "handoff-taken": heldByHand(true),
  "approval-model": () =>
    fakeBridge({ engine: AUDITS, launchOptions: [CLAUDE_OPTIONS], estimate: ESTIMATE }),
});

// Issue #223: a repository's workspace, routed and only local, over the same synthetic audit.
const workspaceState = (over: Parameters<typeof fakeBridge>[0] = {}) => {
  const r = run(1);
  return fakeBridge({
    engine: AUDITS,
    launchOptions: [CLAUDE_OPTIONS],
    policies: Object.fromEntries(POLICIES.map((p) => [p.kind, p as never])),
    architecture: ARCHITECTURE as never,
    audit: fakeAudits({ runs: [r], reports: { [r.runId]: report(r) } }),
    ...over,
  });
};
const folders = [
  { path: "/work/ledger", repository: null, remote: "none" as const, branch: "main" },
  { path: "/work/site", repository: "example/site", remote: "github" as const, branch: "redesign" },
].map((f, i) => ({ ...f, handle: `repo-${i + 7}`, head: COMMIT }));
const local = { configured: false, jobs: [], runtime: "stopped" as const };
Object.assign(scenarios, {
  workspace: () => workspaceState(),
  "workspace-local": () => workspaceState({ ...local, local: folders }),
  "workspace-new": () =>
    fakeBridge({ ...local, engine: AUDITS, local: folders.slice(0, 1), audit: fakeAudits() }),
  "workspace-first": () => fakeBridge({ ...local, engine: AUDITS, audit: fakeAudits() }),
  "workspace-signin": () =>
    fakeBridge({ ...local, github: false, engine: AUDITS, audit: fakeAudits() }),
});

// Issue #241: a folder being set up, from nothing to the draft the owner has to merge.
const SETUP = { cli: "0.32.0", dispatch: "0.10.0" };
const setUp = (over: Parameters<typeof fakeOnboarding>[0] = {}) =>
  fakeBridge({
    ...local,
    engine: SETUP,
    local: folders.slice(0, 1),
    audit: fakeAudits(),
    onboarding: fakeOnboarding(over),
  });
Object.assign(scenarios, {
  setup: () => setUp({ customized: true }),
  "setup-draft": () =>
    setUp({ files: ["comforge.config.json", ".claude/skills/comforge-history/SKILL.md"] }),
});

const params = new URLSearchParams(location.search);
const bridge = (scenarios[params.get("scenario") ?? "inbox"] ?? scenarios.inbox)?.() as Fake;
// The browser tests read what the window asked (`__calls`); the recordings change the synthetic
// state through the fake (`__fake`), as the engine's records would change.
Object.assign(window, { __calls: bridge.calls, __fake: bridge });
useBridge(bridge);
const view = params.get("view");
const root = document.getElementById("app") as HTMLElement;
// The window opens as main.ts opens it; the gallery is components alone.
const pinia = view === "gallery" ? createPinia() : openWindow(root, { version: "0.0.0" }).pinia;
if (view === "gallery") createApp(Gallery).use(pinia).use(ui).mount(root);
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
// Issue #206: each repository tab on its own.
for (const tab of ["readiness", "environment", "capabilities", "automation"])
  if (view === `repo-${tab}`)
    useDispatcher(pinia).go({ name: "repository", repositoryKey: "widgets", query: tab });
if (view === "dispatcher") useDispatcher(pinia).go({ name: "settings", query: "dispatcher" });
if (view === "settings") useDispatcher(pinia).go({ name: "settings" });
// #201: the settings tabs, the workflow, the repositories and an execution, each on its own.
for (const tab of ["notifications", "updates", "advanced"])
  if (view === tab) useDispatcher(pinia).go({ name: "settings", query: tab });
if (view === "workflows") useDispatcher(pinia).go({ name: "workflows" });
if (view === "repositories") useDispatcher(pinia).go({ name: "repositories" });
if (view === "running") useDispatcher(pinia).go({ name: "job", jobId: first("running") });
if (view === "follow-up") useDispatcher(pinia).go({ name: "job", jobId: first("completed") });
// Issue #208: a job's files, opened from the specification or the execution.
if (view === "files")
  useDispatcher(pinia).go({ name: "job", jobId: first("completed"), query: "files" });
if (view === "follow-up-round") useDispatcher(pinia).go({ name: "job", jobId: first("ready") });
if (view === "health") useDispatcher(pinia).go({ name: "health", repositoryKey: "widgets" });
if (view === "architecture" || view === "rules")
  useDispatcher(pinia).go({
    name: "repository",
    repositoryKey: "widgets",
    query: view === "rules" ? "governance" : "architecture",
  });
if (view === "onboarding")
  useDispatcher(pinia).go({ name: "onboarding", handle: folders[0]?.handle });
if (view === "knowledge") useDispatcher(pinia).go({ name: "knowledge" });
if (view === "new") useDispatcher(pinia).go({ name: "new" });
if (view === "setup") useDispatcher(pinia).go({ name: "setup" });
if (view === "blocked")
  useDispatcher(pinia).go({
    name: "job",
    jobId: bridge.state.jobs.find((j) => j.state === "blocked")?.jobId,
  });
