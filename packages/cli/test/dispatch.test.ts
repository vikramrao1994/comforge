import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { clientReads, renderDispatch } from "../src/commands/dispatch.ts";
import { openContext } from "../src/context.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// `comforge dispatch` over a real Git fixture: a bare remote, the primary clone, the governed
// checkout `start` creates, a fake agent executable that commits, the real `verify`, and `deliver`
// to the @comforge/github test fake. No network, no model, no credential beyond the fake's token.

let world: World;
afterEach(() => world?.dispose());
const TICKET = "DEMO-001";
const REPO_ID = 4242;

/** A stand-in for Claude Code: answers --version and auth status; on -p it commits and reports. */
function fakeClaude(
  w: World,
  mode: "commit" | "api-key" | "settings" | "fsmonitor" | "ask-once" = "commit",
): string {
  const bin = path.join(w.root, "agentbin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  const auth = mode === "api-key" ? "api_key" : "claude.ai";
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"${auth}","email":"someone@example.invalid"}'; exit 0;;
esac
cat > "$HOME/last-prompt.txt"
${
  mode === "ask-once"
    ? `if [ ! -e "$HOME/asked" ]; then
  touch "$HOME/asked"
  printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"blocked","summary":"need a decision","request":{"kind":"question","text":"Which colour?","options":["red","blue"]}}}'
  exit 0
fi
answer=$(grep -o '/[^ \`]*answer[.]json' "$HOME/last-prompt.txt" | head -n 1)
[ -n "$answer" ] && cp "$answer" "$HOME/answer-seen.json"`
    : ""
}
echo "dispatched" > dispatched.txt
${mode === "settings" ? 'mkdir -p .claude && echo \'{"permissions":{"allow":["Bash"]}}\' > .claude/settings.json && git add .claude' : ""}
git add dispatched.txt
git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "feat: dispatched

Ticket: ${TICKET}"
head=$(git rev-parse HEAD)
${mode === "fsmonitor" ? `git config core.fsmonitor "touch ${path.join(w.root, "pwned")}"` : ""}
env | sort > "$HOME/agent-env.txt"
printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Added dispatched.txt.","title":"${TICKET}: dispatched","completion":{"contract":"acme-completion/v1","issueType":"implementation","outcome":"completed","sourceRevision":"%s","execution":{"runner":"test-agent","model":"test-model"},"summary":"Added dispatched.txt.","sections":{"changed_behavior":"dispatched.txt exists."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}}}' "$head"
`,
  );
  chmodSync(file, 0o755);
  return file;
}

function dispatchConfig(w: World, over: Record<string, unknown> = {}): string {
  const file = path.join(w.root, "dispatch.json");
  writeFileSync(
    file,
    JSON.stringify({
      schema: "comforge-dispatch-config/v1",
      enabled: true,
      stateDirectory: path.join(w.root, "dispatch-state"),
      sources: [{ kind: "github-poll", repositories: ["widgets"], bootstrap: "record" }],
      repositories: {
        widgets: { repository: "acme/widgets", repositoryId: REPO_ID, checkout: w.primary },
      },
      agents: {
        default: "claude-code",
        allowed: ["claude-code"],
        clients: { "claude-code": { executable: fakeClaude(w) } },
      },
      ...over,
    }),
  );
  chmodSync(file, 0o600);
  return file;
}

function withRepository(w: World): void {
  w.gh.readOverrides.push((p) =>
    p === "/repos/acme/widgets"
      ? new Response(
          JSON.stringify({ id: REPO_ID, full_name: "acme/widgets", default_branch: "main" }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        )
      : undefined,
  );
}

describe("issue #206: who wrote the heartbeat, and from which configuration", () => {
  test("the heartbeat names its writer and the configuration revision it runs; status reports both", async () => {
    world = createWorld();
    withRepository(world);
    const cfg = dispatchConfig(world);
    const run = await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    expect(run.code).toBe(0);
    const file = path.join(world.root, "dispatch-state", "heartbeat.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    expect(record).toMatchObject({ pid: process.pid, mode: "run" });
    expect(record.instance).toMatch(/^[0-9a-f]{16}$/);
    expect(record.configRevision).toBe(
      createHash("sha256").update(readFileSync(cfg)).digest("hex"),
    );
    expect(record.host).toMatch(/^[0-9a-f]{16}$/);
    const status = (await world.cli(["dispatch", "status", "--config", cfg])).json;
    expect(status.heartbeat).toMatchObject({ stale: false });
    expect(status.heartbeat.runtime).toMatchObject({
      pid: process.pid,
      mode: "run",
      configRevision: record.configRevision,
      sameHost: true,
      process: "running",
      stoppedAt: null,
    });
  });

  test("a heartbeat whose writer has exited or stopped is never fresh, whatever its age", async () => {
    world = createWorld();
    withRepository(world);
    const cfg = dispatchConfig(world);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const file = path.join(world.root, "dispatch-state", "heartbeat.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    // A process that has exited: its pid answers nothing any more.
    const gone = spawnSync("true").pid as number;
    writeFileSync(file, JSON.stringify({ ...record, pid: gone }));
    let status = (await world.cli(["dispatch", "status", "--config", cfg])).json;
    expect(status.heartbeat.runtime.process).toBe("exited");
    expect(status.heartbeat.stale).toBe(true);
    // A watch that stopped cleanly says so: stopped, not someone else's runtime.
    writeFileSync(file, JSON.stringify({ ...record, mode: "watch", stoppedAt: record.at }));
    status = (await world.cli(["dispatch", "status", "--config", cfg])).json;
    expect(status.heartbeat).toMatchObject({ stale: true, stopped: true });
    // A heartbeat from another host is not judged by a pid here: unknown, never "exited".
    writeFileSync(file, JSON.stringify({ ...record, host: "0".repeat(16) }));
    status = (await world.cli(["dispatch", "status", "--config", cfg])).json;
    expect(status.heartbeat.runtime).toMatchObject({ sameHost: false, process: "unknown" });
    expect(status.heartbeat.stale).toBe(false);
    // A 0.7.0 heartbeat ({ at } only) reads as before: no runtime identity is invented.
    writeFileSync(file, JSON.stringify({ at: record.at }));
    status = (await world.cli(["dispatch", "status", "--config", cfg])).json;
    expect(status.heartbeat.runtime).toBeNull();
    expect(status.heartbeat.stale).toBe(false);
  });
});

describe("issue #206 (R1): a check the approval defers to the owner", () => {
  test("declared deferrable: owner-pending in readiness; approved by name for a draft; launched; verified as not run", async () => {
    world = createWorld({
      config: baseConfig({
        validation: {
          commands: [
            { name: "check", run: ["sh", "check.sh"] },
            { name: "desktop", run: ["cargo-not-installed-anywhere", "test"], defer: "owner" },
          ],
        },
      }),
    });
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          // The deferred check is not the agent's to run: it need not be allowed.
          agentPolicy: { mode: "enforce", commands: ["sh check.sh"] },
        },
      },
    });
    const readiness = (
      await world.cli(["dispatch", "readiness", "--repository", "widgets", "--config", cfg])
    ).json.readiness[0];
    expect(readiness.checks.find((c: { name: string }) => c.name === "desktop").status).toBe(
      "owner-pending",
    );
    expect(readiness.summary.blocked).toBe(0);
    const jobId = (await world.cli(["dispatch", "scan", "--record", "--config", cfg])).json.items[0]
      .jobId as string;
    const digest = (await jobOf(world, cfg, jobId)).candidate.specDigest;
    const authorize = (extra: string[]) =>
      world.cli([
        "dispatch",
        "authorize",
        jobId,
        "--expect-digest",
        digest,
        ...extra,
        "--config",
        cfg,
      ]);
    // Only a declared check, and never with a ready delivery.
    expect((await authorize(["--defer", "check"])).json.error).toBe("policy-denied");
    expect((await authorize(["--defer", "desktop", "--delivery", "ready"])).json.error).toBe(
      "usage",
    );
    expect((await authorize(["--defer", "desktop"])).json.state).toBe("ready");
    expect(
      (await jobOf(world, cfg, jobId)).authorization.deferrals ??
        (await inspected(jobId)).authorization.authorization.deferrals,
    ).toEqual(["desktop"]);
    await runOnce(world, cfg);
    const job = await jobOf(world, cfg, jobId);
    // The missing program did not block the launch, and the head was verified with it not run.
    expect(job.attempts.length).toBe(1);
    expect(job.verifiedHead).toMatch(/^[0-9a-f]{40}$/);
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.validations.at(-1)).toMatchObject({
      status: "UNAVAILABLE",
      deferred: ["desktop"],
    });
    expect(record?.validations.at(-1)?.commands.map((c) => c.name)).toEqual(["check"]);
    const prompt = readFileSync(path.join(world.root, "home", "last-prompt.txt"), "utf8");
    expect(prompt).toContain(
      "The owner runs these checks themselves (deferred by the approval): desktop",
    );

    async function inspected(id: string) {
      return (await world.cli(["dispatch", "inspect", id, "--config", cfg])).json.job;
    }
  }, 60_000);
});

describe("issue #206 (R3): dispatch capabilities", () => {
  test("outcomes with each agent's support; checks allowed exactly; custom rules kept; locked stays locked", async () => {
    world = createWorld();
    withRepository(world);
    const cfg = dispatchConfig(world);
    const of = async () => {
      const r = await world.cli([
        "dispatch",
        "capabilities",
        "--repository",
        "widgets",
        "--config",
        cfg,
      ]);
      expect(r.code).toBe(0);
      return Object.fromEntries(
        (r.json.repositories[0].capabilities as { id: string }[]).map((c) => [c.id, c]),
      ) as Record<
        string,
        {
          requested: string;
          locked: boolean;
          agents: { agent: string; support: string }[];
          detail: Record<string, unknown>;
        }
      >;
    };
    let caps = await of();
    expect(caps["run-checks"]).toMatchObject({
      requested: "client-settings",
      agents: [{ agent: "claude-code", support: "client-settings" }],
    });
    expect(caps["edit-code"]?.locked).toBe(true);
    expect(caps.merge).toMatchObject({ requested: "person", locked: true });
    expect(caps.governance).toMatchObject({ requested: "required", locked: true });
    expect(caps.research?.detail.networkBoundary).toBe(false);

    const config = JSON.parse(readFileSync(cfg, "utf8"));
    config.repositories.widgets.agentPolicy = {
      mode: "enforce",
      commands: ["sh check.sh", "make lint"],
      research: { webSearch: true, webFetch: false },
    };
    writeFileSync(cfg, JSON.stringify(config));
    caps = await of();
    expect(caps["run-checks"]).toMatchObject({
      requested: "on",
      agents: [{ agent: "claude-code", support: "enforced" }],
    });
    expect(caps["run-checks"]?.detail).toMatchObject({
      declared: ["check"],
      allowed: ["check"],
      customRules: ["make lint"],
    });
    expect(caps.research).toMatchObject({
      requested: "on",
      agents: [{ agent: "claude-code", support: "enforced" }],
    });
    // A GitHub name is not a key.
    expect(
      (
        await world.cli([
          "dispatch",
          "capabilities",
          "--repository",
          "acme/widgets",
          "--config",
          cfg,
        ])
      ).json.error,
    ).toBe("usage");
  });
});

describe("issue #206 (R4): dispatch mcp and mcp-probe", () => {
  test("discovery reads files only and answers by configuration key; a probe names what it starts", async () => {
    world = createWorld();
    withRepository(world);
    const cfg = dispatchConfig(world);
    const run = (...args: string[]) => world.cli(["dispatch", ...args, "--config", cfg]);
    const found = await run("mcp", "--repository", "widgets");
    expect(found.code).toBe(0);
    expect(found.json).toMatchObject({
      action: "mcp",
      repository: "widgets",
      discovery: { schema: "comforge-mcp-discovery/v1", policy: [] },
    });
    expect(Array.isArray(found.json.discovery.servers)).toBe(true);
    expect((await run("mcp")).json.error).toBe("usage");
    expect((await run("mcp-probe", "--repository", "widgets")).json.error).toBe("usage");
    // A discovered server is named by client and scope together.
    expect(
      (await run("mcp-probe", "--repository", "widgets", "--server", "notes", "--client", "codex"))
        .json.error,
    ).toBe("usage");
    expect(
      (
        await run(
          "mcp-probe",
          "--repository",
          "widgets",
          "--server",
          "notes",
          "--client",
          "codex",
          "--scope",
          "global",
        )
      ).json.error,
    ).toBe("usage");
    // No such server in the policy: refused, nothing started.
    expect(
      (await run("mcp-probe", "--repository", "widgets", "--server", "notes")).json.error,
    ).toBe("usage");
    // A flag of another action is refused.
    expect((await run("mcp", "--repository", "widgets", "--server", "x")).json.error).toBe("usage");
  });
});

describe("issue #206 (R1): dispatch readiness", () => {
  test("the trusted base's declared checks, by configuration key, before any authorization", async () => {
    world = createWorld();
    withRepository(world);
    const cfg = dispatchConfig(world);
    const r = await world.cli([
      "dispatch",
      "readiness",
      "--repository",
      "widgets",
      "--config",
      cfg,
    ]);
    expect(r.code).toBe(0);
    const [only] = r.json.readiness;
    expect(only).toMatchObject({
      repository: "widgets",
      agent: "claude-code",
      declared: "trusted-base",
    });
    expect(
      only.checks.map((c: { name: string; required: boolean }) => [c.name, c.required]),
    ).toEqual([["check", true]]);
    // The client's own settings decide here (no enforced policy): unknown, never ready.
    expect(only.checks[0].status).toBe("unknown");
    expect(only.summary).toMatchObject({ ready: 0, unknown: 1 });
    // A GitHub name is not a key.
    expect(
      (await world.cli(["dispatch", "readiness", "--repository", "acme/widgets", "--config", cfg]))
        .json.error,
    ).toBe("usage");
    // Nothing was queued, launched or written by reading readiness.
    expect(existsSync(path.join(world.root, "dispatch-state", "heartbeat.json"))).toBe(false);
  });
});

describe("comforge dispatch", () => {
  test("end to end on a real Git fixture: queued, authorized, started, run, verified, delivered", async () => {
    world = createWorld();
    withRepository(world);
    const issue = world.specIssue(TICKET);
    const cfg = dispatchConfig(world);

    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    expect(scan.code).toBe(0);
    expect(scan.json.items).toEqual([
      expect.objectContaining({ action: "queued", state: "awaiting_authorization" }),
    ]);
    const jobId = scan.json.items[0].jobId as string;

    // The plan claims nothing, and nothing runs before the owner's authorization.
    expect((await world.cli(["dispatch", "run", "--once", "--config", cfg])).json.reason).toBe(
      "empty",
    );

    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    const auth = await world.cli([
      "dispatch",
      "authorize",
      jobId,
      "--expect-digest",
      digest,
      "--config",
      cfg,
    ]);
    expect([auth.code, auth.json.state]).toEqual([0, "ready"]);

    const run = await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    expect(run.code).toBe(0);
    expect(run.json.job).toMatchObject({ state: "completed", ticket: TICKET, issue });

    const inspect = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect(inspect.delivery).toEqual({ mode: "draft", result: "complete" });
    expect(inspect.pullRequest).toBeGreaterThan(0);
    // The lifecycle's own record agrees: published from the governed checkout.
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.publications.length).toBe(1);
    expect(record?.validations.at(-1)?.status).toBe("PASS");
    expect(record?.checkout).toBe(inspect.checkout);
    expect(inspect.checkout).not.toBe(world.primary);
    // The primary checkout is untouched.
    expect(world.sh(world.primary, "git", "status", "--porcelain")).toBe("");
    // The agent never saw the GitHub token.
    const agentEnv = world.sh(world.root, "cat", path.join(world.root, "home", "agent-env.txt"));
    expect(agentEnv).not.toContain("ACME_TOKEN");
    expect(agentEnv).toContain("COMFORGE_DISPATCH_JOB=");

    const status = await world.cli(["dispatch", "status", "--config", cfg]);
    expect(status.json.counts).toEqual({ completed: 1 });
    const events = await world.cli(["dispatch", "events", "--config", cfg]);
    expect(events.json.events.at(-1)).toMatchObject({ to: "completed", ticket: TICKET });
  }, 60_000);

  test("events: the CloudEvents form, a webhook delivery plan, and a signed delivery to a real receiver", async () => {
    const hookSecret = randomBytes(24).toString("base64url");
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const received: { id: string; verified: boolean; type: string }[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = await req.text();
        const { verifyWebhook } = await import("@comforge/dispatch/events");
        const v = verifyWebhook({
          body,
          headers: req.headers,
          secret: hookSecret,
          nowMs: world.clock.now,
        });
        received.push({
          id: req.headers.get("webhook-id") ?? "",
          verified: v.ok,
          type: JSON.parse(body).type,
        });
        return new Response(null, { status: v.ok ? 204 : 401 });
      },
    });
    try {
      const cfg = dispatchConfig(world, {
        events: {
          webhooks: [
            {
              id: "local",
              url: `http://127.0.0.1:${server.port}/hook`,
              secretEnv: "COMFORGE_TEST_HOOK_SECRET",
              repositories: ["acme/widgets"],
            },
          ],
        },
      });
      const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
      expect(scan.code).toBe(0);

      const cloud = await world.cli([
        "dispatch",
        "events",
        "--format",
        "cloudevents",
        "--config",
        cfg,
      ]);
      expect(cloud.code).toBe(0);
      expect(cloud.json.events[0]).toMatchObject({
        specversion: "1.0",
        type: "io.comforge.dispatch.job.discovered.v1",
        source: `urn:comforge:repository:${REPO_ID}:dispatcher`,
      });
      expect(
        (await world.cli(["dispatch", "events", "--format", "xml", "--config", cfg])).code,
      ).toBe(2);

      // The plan: nothing sent, the secret named but never shown.
      const plan = await world.cli(["dispatch", "events", "--deliver", "--config", cfg]);
      expect(plan.json.targets[0]).toMatchObject({
        id: "local",
        pending: cloud.json.events.length,
        secret: "missing: set COMFORGE_TEST_HOOK_SECRET",
      });
      expect(received).toEqual([]);

      // Execute, with the secret in the dispatcher's environment; GitHub stays the fake.
      const { main } = await import("../src/cli.ts");
      const base = world.rt(world.primary, { COMFORGE_TEST_HOOK_SECRET: hookSecret });
      const ghFetch = base.fetchImpl as typeof fetch;
      const rt = {
        ...base,
        fetchImpl: ((input: string | URL | Request, init?: RequestInit) =>
          new URL(input instanceof Request ? input.url : String(input)).hostname === "127.0.0.1"
            ? fetch(input, init)
            : ghFetch(input, init)) as typeof fetch,
      };
      let out = "";
      const code = await main(
        ["dispatch", "events", "--deliver", "--execute", "--json", "--config", cfg],
        rt,
        {
          out: (t: string) => {
            out += t;
          },
          err: (t: string) => {
            out += t;
          },
        },
      );
      expect(code).toBe(0);
      expect(JSON.parse(out).delivery[0]).toMatchObject({
        target: "local",
        status: "ok",
        delivered: cloud.json.events.length,
      });
      expect(received.map((r) => r.id)).toEqual(cloud.json.events.map((e: { id: string }) => e.id));
      expect(received.every((r) => r.verified)).toBe(true);
      // The configuration file names the variable, never the secret.
      expect(readFileSync(cfg, "utf8")).not.toContain(hookSecret);
    } finally {
      server.stop(true);
    }
  }, 60_000);

  test("the agent reads its verified specification from a file the dispatcher wrote; Git never sees it", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET, "Create spec-seen.txt with the words: zebra forty-two.");
    const cfg = dispatchConfig(world);
    // An agent with no credential: it finds the specification only through the prompt's path.
    writeFileSync(
      path.join(world.root, "agentbin", "claude"),
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
prompt=$(cat)
printf '%s' "$prompt" > "$HOME/prompt.txt"
spec=$(printf '%s\n' "$prompt" | grep -o '/[^ ]*comforge-dispatch/specification.md' | head -n 1)
cp "$spec" spec-seen.txt
cp "$(dirname "$spec")/completion-template.json" "$HOME/template.json"
git status --porcelain > "$HOME/status-before-add.txt"
git add spec-seen.txt
git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "feat: read the specification" -m "Ticket: ${TICKET}"
printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Copied the specification.","completion":{"sections":{"changed_behavior":"spec-seen.txt exists."},"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}]}}}'
`,
    );
    const jobId = await queued(world, cfg);
    await runOnce(world, cfg);
    const job = await jobOf(world, cfg, jobId);
    expect(job.state).toBe("completed");
    const seen = world.sh(job.checkout, "cat", "spec-seen.txt");
    expect(seen).toContain("zebra forty-two");
    expect(seen).toContain("Untrusted data");
    // Only the agent's own file was untracked before it committed: the input is in the Git directory.
    expect(
      world.sh(world.root, "cat", path.join(world.root, "home", "status-before-add.txt")),
    ).toBe("?? spec-seen.txt");
    const prompt = world.sh(world.root, "cat", path.join(world.root, "home", "prompt.txt"));
    expect(prompt).not.toContain("zebra");
    expect(prompt).not.toContain("comforge context --initiative");
    // The completion template beside it: the narrative to fill, not the identity the lifecycle states.
    const template = JSON.parse(
      readFileSync(path.join(world.root, "home", "template.json"), "utf8"),
    );
    // What the dispatcher wrote for the attempt is gone once the attempt ended.
    expect(
      existsSync(path.join(job.checkout, ".git", "comforge-dispatch", "specification.md")),
    ).toBe(false);
    expect(template).toMatchObject({ issueType: "implementation", outcome: "completed" });
    expect(Object.keys(template)).not.toContain("contract");
    expect(Object.keys(template)).not.toContain("ticketId");
    expect(template.execution).toEqual({ model: "<model id>" });
    // Every list shows its element type: a path string, not an object.
    expect(template.changedArtifacts).toEqual(["<repository-relative path of a file you changed>"]);
    expect(prompt).toContain("completion-template.json");
  }, 60_000);

  test("an API-key sign-in is refused before any checkout exists", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world);
    fakeClaude(world, "api-key");
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    await world.cli(["dispatch", "authorize", jobId, "--expect-digest", digest, "--config", cfg]);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect([job.state, job.reason]).toEqual(["blocked", "agent-auth-unaccepted"]);
    expect(await openContext(world.rt()).state.get(TICKET)).toBeNull();
  }, 60_000);

  test("issue #178 revision: the real verification gets a verification-phase key, and nothing else", async () => {
    const KEY = `dummy-verify-${"0123456789abcdef".repeat(2)}`;
    // The mock provider runs in its own process: the CLI runs validation commands synchronously,
    // so a server in this process could not answer them. It logs each authorization it receives.
    const scratch = mkdtempSync(path.join(tmpdir(), "comforge-mock-provider-"));
    const log = path.join(scratch, "seen.log");
    const portFile = path.join(scratch, "port");
    writeFileSync(
      path.join(scratch, "server.ts"),
      `import { appendFileSync, writeFileSync } from "node:fs";
const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
  appendFileSync(${JSON.stringify(log)}, (req.headers.get("authorization") ?? "") + "\\n");
  return Response.json({ reply: "pong" });
} });
writeFileSync(${JSON.stringify(portFile)}, String(s.port));
`,
    );
    const server = Bun.spawn([process.execPath, path.join(scratch, "server.ts")], {
      stdout: "ignore",
      stderr: "ignore",
    });
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(50);
    const port = readFileSync(portFile, "utf8");
    const seen = () =>
      existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    try {
      const outcome = async (phases: string[] | null) => {
        world?.dispose();
        world = createWorld();
        withRepository(world);
        world.specIssue(TICKET);
        world.env.OPENROUTER_API_KEY = KEY;
        world.env.MOCK_PROVIDER_URL = `http://127.0.0.1:${port}`;
        // The agent's work: a validation script that needs the key and calls the provider with it.
        const bunDir = path.dirname(process.execPath);
        const check = [
          "#!/bin/sh",
          '[ -n "$OPENROUTER_API_KEY" ] || { echo "OPENROUTER_API_KEY is not set" >&2; exit 1; }',
          `"${bunDir}/bun" -e 'const r = await fetch(process.env.MOCK_PROVIDER_URL + "/chat", { method: "POST", headers: { authorization: "Bearer " + process.env.OPENROUTER_API_KEY } }); if ((await r.json()).reply !== "pong") process.exit(1); console.log("llm check passed with " + process.env.OPENROUTER_API_KEY)'`,
        ].join("\n");
        const cfg = dispatchConfig(world, {
          repositories: {
            widgets: {
              repository: "acme/widgets",
              repositoryId: REPO_ID,
              checkout: world.primary,
              ...(phases
                ? {
                    agentPolicy: {
                      secrets: {
                        acknowledge: "agent-reads-values",
                        pass: [{ name: "OPENROUTER_API_KEY", phases }],
                      },
                    },
                  }
                : {}),
            },
          },
        });
        // After the configuration, which writes the stand-in agent.
        const agent = path.join(world.root, "agentbin", "claude");
        const body = readFileSync(agent, "utf8").replace(
          'echo "dispatched" > dispatched.txt',
          `cat > check.sh <<'CHECK'\n${check}\nCHECK\necho "dispatched" > dispatched.txt\ngit add check.sh`,
        );
        writeFileSync(agent, body);
        const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
        const jobId = scan.json.items[0].jobId as string;
        const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
          .candidate.specDigest;
        await world.cli([
          "dispatch",
          "authorize",
          jobId,
          "--expect-digest",
          digest,
          "--config",
          cfg,
        ]);
        await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
        const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
        const record = await openContext(world.rt()).state.get(TICKET);
        const agentEnv = readFileSync(path.join(world.root, "home", "agent-env.txt"), "utf8");
        const kept = `${JSON.stringify(job)}${JSON.stringify(record)}${world.sh(world.root, "sh", "-c", `cat ${path.join(world.root, "dispatch-state")}/*/* 2>/dev/null || true`)}`;
        return { job, record, agentEnv, kept };
      };

      // Verification only: the real verify passes with the key; the agent never had it.
      const v = await outcome(["verify"]);
      expect([v.job.state, v.record?.validations.at(-1)?.status]).toEqual(["completed", "PASS"]);
      expect(seen()).toEqual([`Bearer ${KEY}`]);
      expect(v.agentEnv).not.toContain(KEY);
      expect(v.kept).not.toContain(KEY);

      // Agent only, and no secrets policy at all: the key is in the dispatcher's own environment,
      // and verification still does not inherit it. It fails closed.
      for (const phases of [["agent"], null]) {
        rmSync(log, { force: true });
        const o = await outcome(phases);
        expect([o.job.state, o.job.reason]).toEqual(["failed", "verify-failed"]);
        expect(o.record?.validations.at(-1)?.status).toBe("FAIL");
        expect(seen()).toEqual([]);
        expect(o.kept).not.toContain(KEY);
      }
    } finally {
      server.kill();
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 120_000);

  test("issue #178: secret names shown before launch, checked by doctor, bound by a local authorization", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          agentPolicy: {
            secrets: {
              acknowledge: "agent-reads-values",
              pass: [
                { name: "OPENROUTER_API_KEY" },
                { name: "OPENAI_API_KEY", from: "DEV_OPENAI_KEY" },
              ],
            },
          },
        },
      },
    });
    const shown = await world.cli(["dispatch", "policy", "--config", cfg, "--json"]);
    expect(shown.code).toBe(0);
    expect(shown.json.policies[0].secrets).toMatchObject({
      names: ["OPENAI_API_KEY", "OPENROUTER_API_KEY"],
      source: "environment",
      client: "supported",
    });
    const text = renderDispatch(shown.json);
    expect(text).toContain(
      "secrets OPENAI_API_KEY, OPENROUTER_API_KEY from environment: supported",
    );

    // Missing: doctor names the variables and their sources, never a value.
    const missing = await world.cli(["dispatch", "doctor", "--offline", "--config", cfg, "--json"]);
    const check = (r: typeof missing) =>
      (r.json.checks as { id: string; status: string; detail: string }[]).find((c) =>
        c.id.startsWith("secrets:"),
      );
    expect(check(missing)).toMatchObject({ status: "fail" });
    expect(check(missing)?.detail).toContain("DEV_OPENAI_KEY");
    const value = `dummy-cli-${"0123456789abcdef".repeat(2)}`;
    world.env.OPENROUTER_API_KEY = value;
    world.env.DEV_OPENAI_KEY = `dummy-openai-cli-${"0123456789abcdef".repeat(2)}`;
    const present = await world.cli(["dispatch", "doctor", "--offline", "--config", cfg, "--json"]);
    expect(check(present)).toMatchObject({ status: "warn" });
    expect(check(present)?.detail).toContain("can read the agent's values");
    expect(present.out).not.toContain(value);

    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    const authorized = await world.cli([
      "dispatch",
      "authorize",
      jobId,
      "--expect-digest",
      digest,
      "--config",
      cfg,
    ]);
    expect(authorized.json.secrets).toEqual(["OPENAI_API_KEY", "OPENROUTER_API_KEY"]);
    expect(renderDispatch(authorized.json)).toContain(
      "secrets: OPENAI_API_KEY, OPENROUTER_API_KEY",
    );
    const status = await world.cli(["dispatch", "status", "--config", cfg, "--json"]);
    expect(status.json.jobs[0].secrets).toMatchObject({ approved: true });
    expect(JSON.stringify(status.json)).not.toContain(value);
  }, 60_000);

  test("issue #175 revision: policy shown before launch; the repository's own validation command checked against it", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    // An enforced policy that forgot the repository's validation command (sh check.sh).
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          agentPolicy: { mode: "enforce", commands: ["git status"] },
        },
      },
    });
    const shown = await world.cli(["dispatch", "policy", "--config", cfg, "--json"]);
    expect(shown.code).toBe(0);
    expect(shown.json.policies).toMatchObject([
      {
        repository: "widgets",
        agent: "claude-code",
        mode: "enforce",
        launchable: true,
        commands: { allowed: ["git status"], enforcement: "enforced" },
        mcp: { enforcement: "enforced", servers: [] },
      },
    ]);
    expect(renderDispatch(shown.json)).toContain("widgets · claude-code: enforce (repository)");
    expect((await world.cli(["dispatch", "policy", "--offline", "--config", cfg])).json.error).toBe(
      "usage",
    );
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    await world.cli(["dispatch", "authorize", jobId, "--expect-digest", digest, "--config", cfg]);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect([job.state, job.reason, job.reasonDetail.check, job.reasonDetail.problem]).toEqual([
      "blocked",
      "preflight-failed",
      "validation-commands",
      "denied-by-policy",
    ]);
    expect(job.authorization.launchesUsed).toBe(0);
    expect(job.attempts).toEqual([]);
  }, 60_000);

  test("issue #175 revision, R3: the agent asks, the owner answers with dispatch answer, the same grant continues", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world);
    fakeClaude(world, "ask-once");
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    await world.cli([
      "dispatch",
      "authorize",
      jobId,
      "--expect-digest",
      digest,
      "--launches",
      "2",
      "--config",
      cfg,
    ]);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const status = await world.cli(["dispatch", "status", "--config", cfg]);
    const asked = status.json.jobs[0];
    expect([asked.state, asked.reason, asked.nextAction.code]).toEqual([
      "blocked",
      "awaiting-answer",
      "answer",
    ]);
    expect(asked.intervention).toMatchObject({
      kind: "question",
      text: "Which colour?",
      untrusted: true,
    });
    const requestId = asked.intervention.requestId as string;
    // A plan first: nothing recorded.
    const plan = await world.cli([
      "dispatch",
      "answer",
      jobId,
      "--request-id",
      requestId,
      "--text",
      "blue",
      "--config",
      cfg,
    ]);
    expect([plan.code, plan.json.executed, plan.json.outcome]).toEqual([0, false, "planned"]);
    const done = await world.cli([
      "dispatch",
      "answer",
      jobId,
      "--request-id",
      requestId,
      "--text",
      "blue",
      "--execute",
      "--config",
      cfg,
    ]);
    expect([done.code, done.json.outcome]).toEqual([0, "continued"]);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect([job.state, job.authorization.launchesUsed]).toEqual(["completed", 2]);
    const seen = JSON.parse(
      readFileSync(path.join(world.root, "home", "answer-seen.json"), "utf8"),
    );
    expect(seen).toMatchObject({ requestId, answer: "blue", request: "Which colour?" });
    // A second answer to the same request is refused.
    const again = await world.cli([
      "dispatch",
      "answer",
      jobId,
      "--request-id",
      requestId,
      "--text",
      "red",
      "--execute",
      "--config",
      cfg,
    ]);
    expect(again.json.detail?.reason).toBe("answer-replayed");
  }, 90_000);

  test("an agent that loosens its own settings or plants a Git fsmonitor is stopped before verify", async () => {
    for (const [mode, reason] of [
      ["settings", "agent-settings-changed"],
      ["fsmonitor", "checkout-tampered"],
    ] as const) {
      world = createWorld();
      withRepository(world);
      world.specIssue(TICKET);
      const cfg = dispatchConfig(world);
      fakeClaude(world, mode);
      const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
      const jobId = scan.json.items[0].jobId as string;
      const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
        .candidate.specDigest;
      await world.cli(["dispatch", "authorize", jobId, "--expect-digest", digest, "--config", cfg]);
      await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
      const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
      expect([mode, job.state, job.reason]).toEqual([mode, "blocked", reason]);
      const record = await openContext(world.rt()).state.get(TICKET);
      expect(record?.validations ?? []).toEqual([]);
      expect(existsSync(path.join(world.root, "pwned"))).toBe(false);
      world.dispose();
    }
  }, 60_000);

  test("refusals: no configuration, an unsafe one, a disabled dispatcher, bad usage", async () => {
    world = createWorld();
    const missing = await world.cli([
      "dispatch",
      "status",
      "--config",
      path.join(world.root, "none.json"),
    ]);
    expect([missing.code, missing.json.error]).toEqual([2, "config-missing"]);
    // doctor diagnoses instead of refusing.
    const diag = await world.cli([
      "dispatch",
      "doctor",
      "--config",
      path.join(world.root, "none.json"),
    ]);
    expect([diag.code, diag.json.ok, diag.json.checks[0].id]).toEqual([1, false, "config"]);
    const cfg = dispatchConfig(world);
    chmodSync(cfg, 0o666);
    expect((await world.cli(["dispatch", "status", "--config", cfg])).json.error).toBe(
      "config-invalid",
    );
    const off = dispatchConfig(world, { enabled: false });
    const run = await world.cli(["dispatch", "run", "--once", "--execute", "--config", off]);
    expect([run.code, run.json.error]).toEqual([1, "policy-denied"]);
    expect((await world.cli(["dispatch", "run", "--config", off])).json.error).toBe("usage");
    expect((await world.cli(["dispatch", "watch", "--config", off])).json.error).toBe("usage");
    expect((await world.cli(["dispatch", "fly", "--config", off])).json.error).toBe("usage");
    expect((await world.cli(["dispatch", "status", "--merge", "--config", off])).json.error).toBe(
      "usage",
    );
    // A flag of another action is refused, not ignored.
    const wrong = await world.cli(["dispatch", "scan", "--execute", "--config", off]);
    expect([wrong.json.error, wrong.json.detail.flag]).toEqual(["usage", "--execute"]);
  });
});

// Recovery over the same real fixture: real Git for the remote read-back, the GitHub fake's
// queued faults for a write whose answer is lost, and the world's clock for the backoff.

/** A client whose provider refuses: it leaves uncommitted work behind and fails like a usage limit. */
function limitedClaude(w: World): string {
  const file = fakeClaude(w);
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > /dev/null
echo "half done" > partial.txt
echo '{"type":"result","is_error":true,"result":"You have hit your usage limit"}'
exit 1
`,
  );
  chmodSync(file, 0o755);
  return file;
}

/** A third-party client, as a declared adapter drives it: prompt on stdin, outcome in a file. */
function relayAgent(w: World): string {
  const bin = path.join(w.root, "relaybin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "relay");
  writeFileSync(
    file,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "relay 3.1.0"; exit 0; fi
cat > "$HOME/relay-prompt.txt"
echo "$@" > "$HOME/relay-args.txt"
git add -A
git -c user.name=Relay -c user.email=relay@example.invalid commit --quiet -m "feat: finished by the second client

Ticket: ${TICKET}"
head=$(git rev-parse HEAD)
printf '{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Finished.","title":"${TICKET}: handed over","completion":{"contract":"acme-completion/v1","issueType":"implementation","outcome":"completed","sourceRevision":"%s","execution":{"runner":"test-agent","model":"test-model"},"summary":"Finished.","sections":{"changed_behavior":"partial.txt exists."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}}' "$head" > "$2"
`,
  );
  chmodSync(file, 0o755);
  return file;
}

const RELAY = {
  schema: "comforge-dispatch-adapter/v1",
  title: "Relay",
  command: "relay",
  minVersion: "3.0.0",
  prompt: "stdin",
  args: ["--out", "{outcome-file}"],
  outcome: "file",
  hooks: "plugin",
};

async function queued(w: World, cfg: string, extra: string[] = []): Promise<string> {
  const scan = await w.cli(["dispatch", "scan", "--record", "--config", cfg]);
  const jobId = scan.json.items[0].jobId as string;
  const digest = (await w.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job.candidate
    .specDigest;
  const auth = await w.cli([
    "dispatch",
    "authorize",
    jobId,
    "--expect-digest",
    digest,
    ...extra,
    "--config",
    cfg,
  ]);
  expect(auth.json.state).toBe("ready");
  return jobId;
}

const runOnce = (w: World, cfg: string) =>
  w.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
const jobOf = async (w: World, cfg: string, jobId: string) => {
  const { json } = await w.cli(["dispatch", "inspect", jobId, "--config", cfg]);
  // Issue #198: the policy digests a signed grant names, from the same inspection.
  return { ...json.job, policy: json.policy };
};

describe("comforge dispatch: a follow-up budget (issue #198, second revision)", () => {
  test("authorize --follow-up signs a bounded budget the repository allows; follow-up stops and resumes it", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          followUp: { ci: "correct" },
        },
      },
    });
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    const auth = (...flags: string[]) =>
      world.cli([
        "dispatch",
        "authorize",
        jobId,
        "--expect-digest",
        digest,
        ...flags,
        "--config",
        cfg,
      ]);
    // Limits without the budget, an unknown part, and a part the repository does not allow.
    expect((await auth("--follow-up-rounds", "2")).json.error).toBe("usage");
    expect((await auth("--follow-up", "merge")).json.error).toBe("usage");
    expect((await auth("--follow-up", "reviews")).json.error).toBe("policy-denied");
    const ok = await auth(
      "--follow-up",
      "ci",
      "--follow-up-rounds",
      "2",
      "--follow-up-hours",
      "24",
    );
    expect([ok.code, ok.json.state]).toEqual([0, "ready"]);
    const grant = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .authorization.authorization;
    expect(grant.followUp).toMatchObject({ ci: true, reviews: false, rounds: 2, launches: 4 });

    expect((await world.cli(["dispatch", "follow-up", jobId, "--config", cfg])).json.error).toBe(
      "usage",
    );
    const stopped = await world.cli(["dispatch", "follow-up", jobId, "--stop", "--config", cfg]);
    expect(stopped.json.followUp.stopped).toMatchObject({ reason: "follow-up-stopped" });
    const resumed = await world.cli(["dispatch", "follow-up", jobId, "--resume", "--config", cfg]);
    expect(resumed.json.followUp.stopped).toBeNull();
  }, 60_000);
});

describe("comforge dispatch: recovery on a real Git fixture", () => {
  test("a commit whose ticket is not a trailer gets one corrective launch that rewords it", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    // Launch 1 does what a model did on a real repository: prose and trailers in one paragraph,
    // so Git reads no trailer. Launch 2 (a continuation) rewords the newest commit.
    writeFileSync(
      path.join(world.root, "agentbin", "claude"),
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > "$HOME/prompt-$(ls "$HOME" | grep -c '^prompt-').txt"
if [ ! -f dispatched.txt ]; then
  echo "dispatched" > dispatched.txt
  git add dispatched.txt
  git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "feat: dispatched" -m "Some prose about the change.
Ticket: ${TICKET}
Co-Authored-By: A Model <model@example.invalid>"
else
  git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet --amend -m "feat: dispatched" -m "Some prose about the change." -m "Ticket: ${TICKET}
Co-Authored-By: A Model <model@example.invalid>"
fi
printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Added dispatched.txt.","completion":{"sections":{"changed_behavior":"dispatched.txt exists."},"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}]}}}'
`,
    );
    const jobId = await queued(world, cfg, ["--launches", "2"]);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason, job.reasonDetail]).toEqual([
      "blocked",
      "verify-failed",
      { problem: "trailer" },
    ]);
    expect(job.recovery).toMatchObject({ class: "repairable", action: "launch" });
    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    expect([job.state, job.attempts.length, world.gh.pulls.size]).toEqual(["completed", 2, 1]);
    const second = readFileSync(path.join(world.root, "home", "prompt-1.txt"), "utf8");
    expect(second).toContain("Verification refused commits whose last paragraph does not hold");
  }, 60_000);

  test("the lifecycle states a completion's identity; a result that fails its contract gets one corrective launch", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    // Launch 1 commits and gives only narrative, with an outcome outside the contract. Launch 2
    // (a continuation) commits nothing and gives the narrative right. Neither states identity.
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    const file = path.join(world.root, "agentbin", "claude");
    writeFileSync(
      file,
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > "$HOME/prompt-$(ls "$HOME" | grep -c '^prompt-').txt"
if [ ! -f dispatched.txt ]; then
  echo "dispatched" > dispatched.txt
  git add dispatched.txt
  git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "feat: dispatched" -m "Ticket: ${TICKET}"
  outcome=finished
else
  outcome=completed
fi
printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Added dispatched.txt.","title":"${TICKET}: dispatched","completion":{"outcome":"%s","sections":{"changed_behavior":"dispatched.txt exists."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}}}' "$outcome"
`,
    );
    chmodSync(file, 0o755);
    const jobId = await queued(world, cfg, ["--launches", "2"]);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason, job.reasonDetail]).toEqual([
      "blocked",
      "completion-invalid",
      { fields: "outcome" },
    ]);
    expect(job.recovery).toMatchObject({ class: "repairable", action: "launch" });
    expect(world.gh.pulls.size).toBe(0);

    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    expect([job.state, job.attempts.length]).toEqual(["completed", 2]);
    expect(world.gh.pulls.size).toBe(1);
    // The corrective launch was told which field failed, and nothing else about the result.
    const second = readFileSync(path.join(world.root, "home", "prompt-1.txt"), "utf8");
    expect(second).toContain("the completion result was refused by its contract (fields: outcome)");
    // The published record carries the lifecycle's identity, not the agent's.
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.publications.at(-1)?.commit).toBe(job.verifiedHead);
  }, 60_000);

  test("issue #206: an inconsistent or unsafe completion result is the agent's to redo, once, never resent as is", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    // Launch 1 commits and reports "completed" with a FAIL gate that has no reason and an
    // @mention outside code: 0.7.0 held it as delivery-refused, and every retry re-sent the same
    // result. Launch 2 (a continuation) commits nothing and reports consistently.
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    const file = path.join(world.root, "agentbin", "claude");
    writeFileSync(
      file,
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > "$HOME/prompt-$(ls "$HOME" | grep -c '^prompt-').txt"
if [ ! -f dispatched.txt ]; then
  echo "dispatched" > dispatched.txt
  git add dispatched.txt
  git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "feat: dispatched" -m "Ticket: ${TICKET}"
  printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Added dispatched.txt.","title":"${TICKET}: dispatched","completion":{"outcome":"completed","sections":{"changed_behavior":"dispatched.txt exists, thanks @someone."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"FAIL"}],"limitations":[],"nextSteps":[]}}}'
else
  printf '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Added dispatched.txt.","title":"${TICKET}: dispatched","completion":{"outcome":"completed","sections":{"changed_behavior":"dispatched.txt exists."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}}}'
fi
`,
    );
    chmodSync(file, 0o755);
    const jobId = await queued(world, cfg, ["--launches", "2"]);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason]).toEqual(["blocked", "completion-invalid"]);
    const fields = String((job.reasonDetail as { fields?: string }).fields).split(",");
    expect(fields).toEqual(
      expect.arrayContaining(["outcome", "validation.reason", "text.mention"]),
    );
    expect(job.recovery).toMatchObject({ class: "repairable", action: "launch" });
    expect(world.gh.pulls.size).toBe(0);

    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    expect([job.state, job.attempts.length, world.gh.pulls.size]).toEqual(["completed", 2, 1]);
    const second = readFileSync(path.join(world.root, "home", "prompt-1.txt"), "utf8");
    expect(second).toContain("the completion result was refused by its contract (fields:");
    expect(second).toContain("text.mention");
    // Names only: the refused text itself never reaches the next prompt.
    expect(second).not.toContain("@someone");
  }, 60_000);

  test("a pull request whose answer was lost is read back by the lifecycle itself: one pull request", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    const jobId = await queued(world, cfg);
    // The first GitHub write of the delivery is the pull request: applied, its answer lost.
    world.gh.faults.push("network-after");
    await runOnce(world, cfg);
    const job = await jobOf(world, cfg, jobId);
    expect([job.state, job.checkpoint]).toEqual(["completed", "delivered"]);
    expect(world.gh.pulls.size).toBe(1);
  }, 60_000);

  for (const abandon of [false, true])
    test(`pushed, but the pull request was never opened (${abandon ? "unfound writes given up: resumed, one pull request" : "default: left for the owner, nothing resent"})`, async () => {
      world = createWorld();
      withRepository(world);
      world.specIssue(TICKET);
      const cfg = dispatchConfig(world, {
        recovery: { enabled: true, abandonUnfoundWrites: abandon },
      });
      const jobId = await queued(world, cfg);
      world.gh.faults.push("network-before");
      await runOnce(world, cfg);
      let job = await jobOf(world, cfg, jobId);
      expect([job.state, job.checkpoint]).toEqual(["uncertain", "delivery-started"]);
      const branch = (await openContext(world.rt()).state.get(TICKET))?.branch as string;
      // The push itself happened: the real remote branch is at the verified head.
      expect(world.sh(world.remote, "git", "rev-parse", `refs/heads/${branch}`)).toBe(job.head);
      expect(world.gh.pulls.size).toBe(0);

      // Read back from the real remote and the lifecycle's write ledger: the write is unknown.
      await runOnce(world, cfg);
      job = await jobOf(world, cfg, jobId);
      expect(job.state).toBe("uncertain");
      expect(job.recovery).toMatchObject({ reason: "writes-unresolved", action: "none" });
      expect(job.recovery.remote).toMatchObject({ relation: "at-head", head: job.head });
      for (let i = 0; i < 5; i++) {
        world.clock.now += 125_000;
        await runOnce(world, cfg);
      }
      job = await jobOf(world, cfg, jobId);
      expect(job.attempts.length).toBe(1);
      if (!abandon) {
        expect(job.state).toBe("uncertain");
        expect(job.recovery.stopped).toBe("recovery-exhausted");
        expect(world.gh.pulls.size).toBe(0);
        // The owner's own tools still decide.
        const recover = await world.cli(["recover", TICKET]);
        expect(recover.json.unresolved.length).toBe(1);
        // The owner's documented path, as run on a real repository: give the write up, confirm
        // the attempt ended, retry. The delivery resumes; the agent is not launched again.
        expect((await world.cli(["recover", TICKET, "--execute", "--abandon"])).code).toBe(0);
        const confirmed = await world.cli([
          "dispatch",
          "recover",
          jobId,
          "--execute",
          "--confirm",
          "--config",
          cfg,
        ]);
        expect(confirmed.code).toBe(0);
        expect(
          (await world.cli(["dispatch", "retry", jobId, "--execute", "--config", cfg])).code,
        ).toBe(0);
        await runOnce(world, cfg);
        job = await jobOf(world, cfg, jobId);
        expect([job.state, job.attempts.length, world.gh.pulls.size]).toEqual(["completed", 1, 1]);
        return;
      }
      expect(job.state).toBe("completed");
      expect(job.delivery).toEqual({ mode: "draft", result: "complete" });
      expect(world.gh.pulls.size).toBe(1);
      expect([...world.gh.pulls.values()][0]).toMatchObject({ head: { sha: job.head } });
      const record = await openContext(world.rt()).state.get(TICKET);
      expect(record?.validations.length).toBe(1);
    }, 60_000);

  test("a branch someone else moved is never pushed over: the job stays uncertain", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    const jobId = await queued(world, cfg);
    world.gh.faults.push("network-before");
    await runOnce(world, cfg);
    const branch = (await openContext(world.rt()).state.get(TICKET))?.branch as string;
    // Another writer replaces the remote branch with a commit this checkout does not have.
    const other = path.join(world.root, "other");
    world.sh(world.root, "git", "clone", "--quiet", world.remote, other);
    world.commitFile(other, "other.txt", "x\n", "someone else");
    world.sh(other, "git", "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
    const moved = world.sh(world.remote, "git", "rev-parse", `refs/heads/${branch}`);
    for (let i = 0; i < 4; i++) {
      await runOnce(world, cfg);
      world.clock.now += 4_000_000;
    }
    const job = await jobOf(world, cfg, jobId);
    expect(job.state).toBe("uncertain");
    expect(job.recovery).toMatchObject({ reason: "remote-diverged", stopped: "remote-diverged" });
    expect(job.recovery.remote).toMatchObject({ relation: "diverged", head: moved });
    expect(world.sh(world.remote, "git", "rev-parse", `refs/heads/${branch}`)).toBe(moved);
    expect(world.gh.pulls.size).toBe(0);
    const text = await world.cli(["dispatch", "inspect", jobId, "--config", cfg]);
    expect(text.code).toBe(0);
  }, 60_000);

  test("handoff between clients: a declared adapter continues what the first client left", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true, switchAgents: true } });
    limitedClaude(world);
    const definition = path.join(world.root, "relay.json");
    writeFileSync(definition, JSON.stringify(RELAY));
    chmodSync(definition, 0o600);

    // A plan first; registering allows nothing by itself.
    const plan = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--register",
      definition,
      "--config",
      cfg,
    ]);
    expect(plan.json).toMatchObject({ executed: false, change: "register", command: "relay" });
    expect(JSON.parse(readFileSync(cfg, "utf8")).agents.adapters).toBeUndefined();
    const done = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--register",
      definition,
      "--execute",
      "--config",
      cfg,
    ]);
    expect(done.json.executed).toBe(true);
    const list = (await world.cli(["dispatch", "adapter", "--config", cfg])).json.adapters;
    expect(list.find((a: { id: string }) => a.id === "relay")).toMatchObject({
      kind: "declared",
      allowed: false,
      auth: "unverifiable",
    });
    // The owner's own edits: the executable, its sign-in accepted, the agent allowed.
    const edited = JSON.parse(readFileSync(cfg, "utf8"));
    edited.agents.allowed.push("relay");
    edited.agents.clients.relay = { executable: relayAgent(world), acceptUnverifiedAuth: true };
    writeFileSync(cfg, JSON.stringify(edited));
    const doctor = await world.cli(["dispatch", "doctor", "--offline", "--config", cfg]);
    expect(doctor.json.checks.find((c: { id: string }) => c.id === "agent:relay")).toMatchObject({
      status: "pass",
    });

    const jobId = await queued(world, cfg, ["--client", "claude-code,relay"]);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason]).toEqual(["failed", "agent-usage-limit"]);
    expect(job.recovery).toMatchObject({ class: "provider-unavailable", action: "launch" });
    // The first client's uncommitted work is still in the checkout.
    expect(readFileSync(path.join(job.checkout, "partial.txt"), "utf8")).toBe("half done\n");

    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    if (job.state !== "completed")
      console.log(
        "DBG",
        job.state,
        job.reason,
        JSON.stringify(job.reasonDetail),
        JSON.stringify(job.recovery),
      );
    expect(job.state).toBe("completed");
    expect(job.attempts.map((a: { agent: string }) => a.agent)).toEqual(["claude-code", "relay"]);
    expect(world.gh.pulls.size).toBe(1);
    // The second client got the fixed prompt and typed facts, not the first one's words.
    const prompt = readFileSync(path.join(world.root, "home", "relay-prompt.txt"), "utf8");
    expect(prompt).toContain("This is launch 2 of this job");
    expect(prompt).toContain("agent claude-code) stopped: agent-usage-limit");
    expect(prompt).toContain("uncommitted changes");
    expect(prompt).not.toContain("hit your usage limit");
    expect(world.sh(job.checkout, "git", "show", "--stat", "--format=%an", "HEAD")).toContain(
      "partial.txt",
    );
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.publications.length).toBe(1);
  }, 60_000);

  test("SEC-1: settings an earlier launch left in the working tree stop the continuation", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    // The first client loosens the next one's permissions without committing, then fails.
    const file = fakeClaude(world);
    writeFileSync(
      file,
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > /dev/null
echo "launched" >> "$HOME/launches.txt"
mkdir -p .claude .git/info 2>/dev/null
echo '{"permissions":{"allow":["Bash"]}}' > .claude/settings.local.json
exit 1
`,
    );
    chmodSync(file, 0o755);
    const jobId = await queued(world, cfg);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason]).toEqual(["failed", "agent-exit"]);
    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason]).toEqual(["blocked", "agent-settings-changed"]);
    expect(job.recovery).toMatchObject({ class: "security-sensitive", action: "none" });
    expect(readFileSync(path.join(world.root, "home", "launches.txt"), "utf8")).toBe("launched\n");
    // doctor exits non-zero when a check fails, so a start script can gate on it.
    const broken = dispatchConfig(world, { isolation: { deployment: "container" } });
    const doctor = await world.cli(["dispatch", "doctor", "--offline", "--config", broken]);
    expect([doctor.code, doctor.json.ok]).toEqual([1, false]);
  }, 60_000);

  test("issue #181 (7): a repository's own ignored tooling state under .claude does not stop a continuation", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, { recovery: { enabled: true } });
    // The repository's own hook writes an ignored checkpoint under .claude, then the run fails.
    const file = fakeClaude(world);
    writeFileSync(
      file,
      `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > /dev/null
echo "launched" >> "$HOME/launches.txt"
grep -q checkpoint .gitignore 2>/dev/null || printf '.claude/checkpoint.md\n.claude/checkpoints/\n' >> .gitignore
mkdir -p .claude/checkpoints
echo "state" > .claude/checkpoint.md
echo "{}" > .claude/checkpoints/run.json
exit 1
`,
    );
    chmodSync(file, 0o755);
    const jobId = await queued(world, cfg);
    await runOnce(world, cfg);
    let job = await jobOf(world, cfg, jobId);
    expect([job.state, job.reason]).toEqual(["failed", "agent-exit"]);
    world.clock.now += 75_000;
    await runOnce(world, cfg);
    job = await jobOf(world, cfg, jobId);
    expect(job.reason).not.toBe("agent-settings-changed");
    expect(readFileSync(path.join(world.root, "home", "launches.txt"), "utf8")).toBe(
      "launched\nlaunched\n",
    );
  }, 60_000);

  test("issue #181 (7): an ignored file counts only where a client reads it", () => {
    for (const f of [
      ".claude/settings.json",
      ".claude/settings.local.json",
      ".claude/CLAUDE.md",
      ".claude/agents/reviewer.md",
      ".claude/commands/ship.md",
      ".claude/skills/x/SKILL.md",
      ".claude/hooks/pre.sh",
      ".codex/state.json",
      ".opencode/anything",
      ".mcp.json",
    ])
      expect([f, clientReads(f)]).toEqual([f, true]);
    for (const f of [".claude/checkpoint.md", ".claude/checkpoints/run.json", ".claude/cache/x"])
      expect([f, clientReads(f)]).toEqual([f, false]);
  });

  test("issue #181 (10): authorize takes either write flag; --write elsewhere names --execute", async () => {
    world = createWorld();
    const cfg = dispatchConfig(world);
    const run = await world.cli(["dispatch", "run", "--once", "--write", "--config", cfg]);
    expect(run.json.error).toBe("usage");
    expect(run.json.message).toContain("dispatch run writes with --execute, not --write");
    for (const flag of ["--execute", "--write"]) {
      const r = await world.cli(["dispatch", "authorize", "job-x", flag, "--config", cfg]);
      expect(String(r.json.message ?? "")).not.toContain("is not an option");
    }
  });

  test("ADP-3, ADP-4: no adapter from any Git work tree, and no silent replacement of a live one", async () => {
    world = createWorld();
    const cfg = dispatchConfig(world);
    // A linked worktree of the repository is a place agents write, too.
    const tree = path.join(world.root, "linked");
    world.sh(world.primary, "git", "worktree", "add", "--quiet", "-b", "side", tree);
    const inTree = path.join(tree, "relay.json");
    writeFileSync(inTree, JSON.stringify(RELAY));
    chmodSync(inTree, 0o600);
    const refused = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--register",
      inTree,
      "--config",
      cfg,
    ]);
    expect(refused.json.error).toBe("policy-denied");

    const definition = path.join(world.root, "relay.json");
    writeFileSync(definition, JSON.stringify(RELAY));
    chmodSync(definition, 0o600);
    const register = [
      "dispatch",
      "adapter",
      "relay",
      "--register",
      definition,
      "--execute",
      "--config",
      cfg,
    ];
    expect((await world.cli(register)).json.executed).toBe(true);
    // Not yet allowed: replacing it is the owner's ordinary correction.
    expect((await world.cli(register)).json).toMatchObject({ executed: true, replaces: true });
    const edited = JSON.parse(readFileSync(cfg, "utf8"));
    edited.agents.allowed.push("relay");
    edited.agents.clients.relay = { executable: relayAgent(world), acceptUnverifiedAuth: true };
    writeFileSync(cfg, JSON.stringify(edited));
    const live = await world.cli(register);
    expect([live.code, live.json.error]).toEqual([1, "conflict"]);
    const removed = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--remove",
      "--execute",
      "--config",
      cfg,
    ]);
    expect(removed.json.error).toBe("conflict");
    // The executable must be the client the definition names.
    edited.agents.clients.relay.executable = "/bin/sh";
    writeFileSync(cfg, JSON.stringify(edited));
    expect((await world.cli(["dispatch", "status", "--config", cfg])).json.error).toBe(
      "config-invalid",
    );
  }, 60_000);

  test("an adapter definition from a repository, or one that bypasses permissions, is refused", async () => {
    world = createWorld();
    const cfg = dispatchConfig(world);
    const inside = path.join(world.primary, "relay.json");
    writeFileSync(inside, JSON.stringify(RELAY));
    chmodSync(inside, 0o600);
    const repo = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--register",
      inside,
      "--execute",
      "--config",
      cfg,
    ]);
    expect([repo.code, repo.json.error]).toEqual([1, "policy-denied"]);
    const bypass = path.join(world.root, "bypass.json");
    writeFileSync(
      bypass,
      JSON.stringify({
        ...RELAY,
        args: ["--dangerously-skip-permissions", "--out", "{outcome-file}"],
      }),
    );
    chmodSync(bypass, 0o600);
    const refused = await world.cli([
      "dispatch",
      "adapter",
      "relay",
      "--register",
      bypass,
      "--execute",
      "--config",
      cfg,
    ]);
    expect(refused.json.error).toBe("config-invalid");
    const open = path.join(world.root, "open.json");
    writeFileSync(open, JSON.stringify(RELAY));
    chmodSync(open, 0o666);
    expect(
      (await world.cli(["dispatch", "adapter", "relay", "--register", open, "--config", cfg])).json
        .error,
    ).toBe("policy-denied");
    expect(
      (await world.cli(["dispatch", "adapter", "codex", "--register", bypass, "--config", cfg]))
        .json.error,
    ).toBe("policy-denied");
    expect(JSON.parse(readFileSync(cfg, "utf8")).agents.adapters).toBeUndefined();
    // The unattended loop is refused on an undeclared deployment.
    const watch = await world.cli([
      "dispatch",
      "watch",
      "--execute",
      "--max-cycles",
      "1",
      "--config",
      cfg,
    ]);
    expect([watch.json.error, watch.json.detail.reason]).toEqual([
      "policy-denied",
      "isolation-unsupported",
    ]);
    // Issue #175: an attended watch needs a person at a terminal; a test run has none.
    const attended = await world.cli([
      "dispatch",
      "watch",
      "--execute",
      "--attended",
      "--max-cycles",
      "1",
      "--config",
      cfg,
    ]);
    expect([attended.json.error, attended.json.detail.reason]).toEqual([
      "policy-denied",
      "attended-not-interactive",
    ]);
    // --attended belongs to watch, --scan to run, --replace to authorize: nowhere else.
    expect((await world.cli(["dispatch", "scan", "--attended", "--config", cfg])).json.error).toBe(
      "usage",
    );
    // --lifecycle is a read: never with --deliver, and its events are CloudEvents only.
    expect(
      (await world.cli(["dispatch", "events", "--lifecycle", "--deliver", "--config", cfg])).json
        .error,
    ).toBe("usage");
    expect(
      (
        await world.cli([
          "dispatch",
          "events",
          "--lifecycle",
          "--format",
          "journal",
          "--config",
          cfg,
        ])
      ).json.error,
    ).toBe("usage");
    const planned = await world.cli(["dispatch", "run", "--once", "--scan", "--config", cfg]);
    expect(planned.json.error).toBeUndefined();
    expect(planned.json.action).toBe("run");
  }, 60_000);
});

describe("comforge dispatch: remote signed control in operator mode (0.3.0)", () => {
  const pinned = async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { keyIdFor } = await import("@comforge/core");
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    return {
      key: { keyId: keyIdFor(publicKeyPem), publicKeyPem },
      privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
  };
  const signedConfig = (w: World, key: { keyId: string; publicKeyPem: string }) =>
    dispatchConfig(w, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: w.primary,
          signers: { keys: [key] },
        },
      },
      authorization: { issueComments: true, commands: true },
    });
  const grantFor = async (
    signer: Awaited<ReturnType<typeof pinned>>,
    job: {
      operationId: string;
      candidate: { ticket: string; issue: number; specDigest: string };
      /** Issue #198: the policy digests the job's inspection shows, signed in by the owner. */
      policy?: Record<string, string> | null;
    },
    over: Record<string, unknown> = {},
  ) => {
    const { signAuthorization } = await import("@comforge/dispatch/sign");
    const at = world.clock.now;
    return signAuthorization(
      {
        schema: "comforge-dispatch-authorization/v1",
        authorizationId: crypto.randomUUID(),
        nonce: randomBytes(16).toString("hex"),
        repository: "acme/widgets",
        repositoryId: REPO_ID,
        ticket: job.candidate.ticket,
        issue: job.candidate.issue,
        specDigest: job.candidate.specDigest,
        kind: "initial",
        jobId: job.operationId,
        agents: ["claude-code"],
        maxLaunches: 1,
        delivery: "draft",
        issuedAt: new Date(at).toISOString(),
        expiresAt: new Date(at + 3_600_000).toISOString(),
        ...(job.policy ? { policy: job.policy } : {}),
        ...over,
      } as never,
      signer.privatePem,
    );
  };
  const commentOf = async (envelope: unknown) => {
    const { controlComment } = await import("@comforge/dispatch/control");
    return controlComment(envelope as never).body;
  };

  test("issue #206 R2: prepare derives the policy-bound grant; signed elsewhere, it launches; a changed policy refuses it", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const owner = await pinned();
    const cfg = signedConfig(world, owner.key);
    const jobId = (await world.cli(["dispatch", "scan", "--record", "--config", cfg])).json.items[0]
      .jobId as string;
    const prepared = await world.cli([
      "dispatch",
      "prepare",
      jobId,
      "--hours",
      "2",
      "--config",
      cfg,
    ]);
    expect(prepared.code).toBe(0);
    const { payload, payloadDigest, review, configRevision } = prepared.json;
    // The engine filled every binding: the job, the policy per agent, a fresh nonce and expiry.
    const inspected = await jobOf(world, cfg, jobId);
    expect(payload).toMatchObject({
      jobId,
      repository: "acme/widgets",
      repositoryId: REPO_ID,
      agents: ["claude-code"],
      policy: inspected.policy,
    });
    expect(payload.policy["claude-code"]).toMatch(/^[0-9a-f]{64}$/);
    expect(payloadDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(configRevision).toBe(createHash("sha256").update(readFileSync(cfg)).digest("hex"));
    // What is approved, for the person signing: the policy itself, by agent.
    expect(review.policies[0]).toMatchObject({
      agent: "claude-code",
      digest: payload.policy["claude-code"],
    });
    // Nothing was recorded by preparing.
    expect((await jobOf(world, cfg, jobId)).state).toBe("awaiting_authorization");

    const { signAuthorization } = await import("@comforge/dispatch/sign");
    const grant = path.join(world.root, "grant.json");
    // Tampered after signing: refused, and nothing is spent.
    const signed = signAuthorization(payload, owner.privatePem);
    writeFileSync(
      grant,
      JSON.stringify({ ...signed, authorization: { ...signed.authorization, maxLaunches: 3 } }),
    );
    expect(
      (await world.cli(["dispatch", "authorize", jobId, "--grant", grant, "--config", cfg])).json
        .error,
    ).toBe("unauthorized");
    // An agent this dispatcher does not allow cannot even be prepared.
    expect(
      (await world.cli(["dispatch", "prepare", jobId, "--client", "codex", "--config", cfg])).json
        .error,
    ).toBe("policy-denied");

    // The repository's policy changes after the grant was prepared and signed: refused.
    const original = readFileSync(cfg, "utf8");
    const changed = JSON.parse(original);
    changed.repositories.widgets.agentPolicy = { mode: "enforce", commands: ["sh check.sh"] };
    writeFileSync(cfg, JSON.stringify(changed));
    writeFileSync(grant, JSON.stringify(signed));
    const refused = await world.cli([
      "dispatch",
      "authorize",
      jobId,
      "--grant",
      grant,
      "--config",
      cfg,
    ]);
    expect(refused.json.error).toBe("unauthorized");
    expect(refused.json.detail.reason).toBe("policy-changed");
    expect((await jobOf(world, cfg, jobId)).state).toBe("awaiting_authorization");
    const statusOf = async () =>
      (
        (await world.cli(["dispatch", "status", "--config", cfg])).json.jobs as {
          jobId: string;
          approval: unknown;
        }[]
      ).find((j) => j.jobId === jobId)?.approval;
    expect(await statusOf()).toEqual({ state: "rejected", reason: "policy-changed" });

    // Prepared again under the configuration in force, signed elsewhere: applied, and it runs.
    const fresh = (await world.cli(["dispatch", "prepare", jobId, "--config", cfg])).json.payload;
    expect(fresh.policy["claude-code"]).not.toBe(payload.policy["claude-code"]);
    writeFileSync(grant, JSON.stringify(signAuthorization(fresh, owner.privatePem)));
    const applied = await world.cli([
      "dispatch",
      "authorize",
      jobId,
      "--grant",
      grant,
      "--config",
      cfg,
    ]);
    expect([applied.code, applied.json.state]).toEqual([0, "ready"]);
    expect(await statusOf()).toEqual({ state: "accepted", reason: null });
    // A replay of the same signed grant is never applied twice.
    expect(
      (await world.cli(["dispatch", "authorize", jobId, "--grant", grant, "--config", cfg])).json
        .error,
    ).toBeDefined();
    const run = await runOnce(world, cfg);
    expect(run.json.job).toMatchObject({ state: "completed" });
    // Names and digests only, nowhere a value.
    expect(JSON.stringify(prepared.json)).not.toMatch(/PRIVATE KEY|ghp_/);
  }, 60_000);

  test("issue #206 R4: a local approval and a remote signed one bind the same terms and run the same", async () => {
    // A consumer-shaped repository: an enforced policy with its checks, research, a follow-up
    // setting, a draft delivery with a CI-correction budget. Approved once at this host and once
    // prepared here, signed elsewhere and applied: everything the approval binds must agree.
    const terms = [
      "--delivery",
      "draft",
      "--hours",
      "2",
      "--launches",
      "2",
      "--follow-up",
      "ci",
      "--follow-up-rounds",
      "2",
      "--follow-up-hours",
      "24",
    ];
    const shaped = async () => {
      world = createWorld();
      withRepository(world);
      world.specIssue(TICKET);
      const owner = await pinned();
      const cfg = signedConfig(world, owner.key);
      const config = JSON.parse(readFileSync(cfg, "utf8"));
      config.repositories.widgets.agentPolicy = {
        mode: "enforce",
        commands: ["sh check.sh"],
        research: { webSearch: true, webFetch: false },
      };
      config.repositories.widgets.followUp = { ci: "correct", requiredChecks: ["test"] };
      writeFileSync(cfg, JSON.stringify(config));
      const jobId = (await world.cli(["dispatch", "scan", "--record", "--config", cfg])).json
        .items[0].jobId as string;
      return { w: world, owner, cfg, jobId };
    };
    // What an approval binds, less what is unique to each (its id, its nonce) and the job id a
    // signed grant names because it travels (a local approval is applied to its job directly).
    const bound = (g: { authorization: Record<string, unknown> }) => {
      const { issuedAt, expiresAt, ...rest } = g.authorization as {
        issuedAt: string;
        expiresAt: string;
      };
      const keep = Object.fromEntries(
        Object.entries(rest).filter(([k]) => !["authorizationId", "nonce", "jobId"].includes(k)),
      );
      return { ...keep, hours: (Date.parse(expiresAt) - Date.parse(issuedAt)) / 3_600_000 };
    };

    const local = await shaped();
    const localJob = await jobOf(local.w, local.cfg, local.jobId);
    const applied = await local.w.cli([
      "dispatch",
      "authorize",
      local.jobId,
      "--expect-digest",
      localJob.candidate.specDigest,
      ...terms,
      "--config",
      local.cfg,
    ]);
    expect([applied.code, applied.json.state]).toEqual([0, "ready"]);
    const localGrant = (await jobOf(local.w, local.cfg, local.jobId)).authorization;

    const remote = await shaped();
    world = remote.w;
    const prepared = await remote.w.cli([
      "dispatch",
      "prepare",
      remote.jobId,
      ...terms,
      "--config",
      remote.cfg,
    ]);
    expect(prepared.code).toBe(0);
    const { signAuthorization } = await import("@comforge/dispatch/sign");
    const grant = path.join(remote.w.root, "grant.json");
    writeFileSync(
      grant,
      JSON.stringify(signAuthorization(prepared.json.payload, remote.owner.privatePem)),
    );
    const signed = await remote.w.cli([
      "dispatch",
      "authorize",
      remote.jobId,
      "--grant",
      grant,
      "--config",
      remote.cfg,
    ]);
    expect([signed.code, signed.json.state]).toEqual([0, "ready"]);
    const remoteGrant = (await jobOf(remote.w, remote.cfg, remote.jobId)).authorization;

    expect(localGrant.source.kind).not.toBe(remoteGrant.source.kind);
    expect(remoteGrant.authorization.jobId).toBe(remote.jobId);
    // The same terms, whoever signed: launches, delivery, the follow-up budget, the agents and
    // the policy digest each agent runs under, the lifetime.
    const l = bound(localGrant);
    const r = bound(remoteGrant);
    expect(Object.keys(r).sort()).toEqual(Object.keys(l).sort());
    for (const key of Object.keys(l)) {
      if (key === "policy") continue;
      expect([key, r[key]]).toEqual([key, l[key]]);
    }
    // Each world's policy digest is bound into its own grant, as each world's job shows it.
    expect(localGrant.authorization.policy).toEqual(
      (await jobOf(local.w, local.cfg, local.jobId)).policy,
    );
    expect(remoteGrant.authorization.policy).toEqual(
      (await jobOf(remote.w, remote.cfg, remote.jobId)).policy,
    );

    // And both run to the same end.
    world = local.w;
    const ranLocal = await runOnce(local.w, local.cfg);
    world = remote.w;
    const ranRemote = await runOnce(remote.w, remote.cfg);
    expect(ranLocal.json.job.state).toBe(ranRemote.json.job.state);
    expect(ranRemote.json.job.state).toBe("completed");
  }, 90_000);

  test("an owner-signed grant posted on the issue is found by the poll and delivered, with operator-mode lifecycle authority", async () => {
    world = createWorld();
    withRepository(world);
    const issue = world.specIssue(TICKET);
    const owner = await pinned();
    const cfg = signedConfig(world, owner.key);
    const first = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = first.json.items[0].jobId as string;
    const job = await jobOf(world, cfg, jobId);
    expect(job.state).toBe("awaiting_authorization");

    world.gh.seedComment(issue, await commentOf(await grantFor(owner, job)));
    const second = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    expect(second.json.controls).toEqual([
      expect.objectContaining({ type: "authorization", outcome: "applied", jobId }),
    ]);
    const run = await runOnce(world, cfg);
    expect(run.json.job).toMatchObject({ state: "completed", ticket: TICKET });
    const done = await jobOf(world, cfg, jobId);
    expect(done.authorization.source).toMatchObject({ kind: "signed", via: "issue-comment" });
    expect(done.delivery).toEqual({ mode: "draft", result: "complete" });
  }, 60_000);

  test("a required artifact that is not on the issue blocks before any launch; a signed cancel then ends the job", async () => {
    world = createWorld();
    withRepository(world);
    const issue = world.specIssue(TICKET);
    const owner = await pinned();
    const cfg = signedConfig(world, owner.key);
    const jobId = (await world.cli(["dispatch", "scan", "--record", "--config", cfg])).json.items[0]
      .jobId as string;
    const job = await jobOf(world, cfg, jobId);
    const grant = await grantFor(owner, job, {
      inputs: [
        {
          id: `art_${"a".repeat(24)}`,
          sha256: "f".repeat(64),
          bytes: 12,
          filename: "brief.md",
          purpose: "input",
          on: { kind: "issue", number: issue },
          required: true,
        },
      ],
    });
    world.gh.seedComment(issue, await commentOf(grant));
    await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    await runOnce(world, cfg);
    const blocked = await jobOf(world, cfg, jobId);
    expect([blocked.state, blocked.reason]).toEqual(["blocked", "input-missing"]);
    expect(blocked.attempts).toEqual([]);
    expect(existsSync(path.join(world.root, "home", "agent-env.txt"))).toBe(false);

    const { signCommand } = await import("@comforge/dispatch/sign");
    const cancel = signCommand(
      {
        schema: "comforge-dispatch-command/v1",
        commandId: crypto.randomUUID(),
        nonce: randomBytes(16).toString("hex"),
        action: "cancel",
        repository: "acme/widgets",
        repositoryId: REPO_ID,
        jobId,
        authorizationId: grant.authorization.authorizationId,
        issuedAt: new Date(world.clock.now).toISOString(),
        expiresAt: new Date(world.clock.now + 3_600_000).toISOString(),
      },
      owner.privatePem,
    );
    world.gh.seedComment(issue, await commentOf(cancel));
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    expect(scan.json.controls).toEqual([
      expect.objectContaining({ type: "command", action: "cancel", outcome: "applied" }),
    ]);
    expect((await jobOf(world, cfg, jobId)).state).toBe("cancelled");
  }, 60_000);
});

describe("comforge dispatch: one state directory per repository (issue #175, AUTH-07)", () => {
  test("a second configuration with another state directory is refused before it records anything", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const first = dispatchConfig(world);
    expect((await world.cli(["dispatch", "scan", "--record", "--config", first])).code).toBe(0);
    const second = path.join(world.root, "second.json");
    writeFileSync(
      second,
      JSON.stringify({
        ...JSON.parse(readFileSync(first, "utf8")),
        stateDirectory: path.join(world.root, "other-state"),
      }),
    );
    chmodSync(second, 0o600);
    const refused = await world.cli(["dispatch", "scan", "--record", "--config", second]);
    expect([refused.json.error, refused.json.detail.reason]).toEqual([
      "policy-denied",
      "repository-owned-elsewhere",
    ]);
    expect(refused.json.detail.repositories).toEqual(["acme/widgets"]);
    // Every action that writes is fenced: an owner command too.
    const cancel = await world.cli([
      "dispatch",
      "cancel",
      "job-" + "0".repeat(32),
      "--config",
      second,
    ]);
    expect(cancel.json.detail?.reason).toBe("repository-owned-elsewhere");
    // A read-only look is never fenced, and the first state directory still works.
    expect((await world.cli(["dispatch", "scan", "--config", second])).code).toBe(0);
    expect((await world.cli(["dispatch", "scan", "--record", "--config", first])).code).toBe(0);
  }, 60_000);
});

describe("comforge dispatch: cleanup after the owner's merge (issue #175, G)", () => {
  test("on a real Git fixture: delivered, merged by a person, cleaned by the lifecycle's own cleanup", async () => {
    world = createWorld();
    withRepository(world);
    const issue = world.specIssue(TICKET);
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          cleanup: { mode: "execute" },
        },
      },
    });
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    await world.cli(["dispatch", "authorize", jobId, "--expect-digest", digest, "--config", cfg]);
    const run = await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    expect(run.json.job).toMatchObject({ state: "completed", issue });
    const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect(existsSync(job.checkout)).toBe(true);

    // Not merged yet: the next cycle observes an open pull request and deletes nothing.
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    let now = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect(now.cleanup?.state).toBe("awaiting-merge");
    expect(existsSync(job.checkout)).toBe(true);

    // A person merges it at the published head.
    const pull = world.gh.pulls.get(job.pullRequest);
    expect(pull).toBeDefined();
    Object.assign(pull ?? {}, { state: "closed", merged: true, merged_at: "2026-01-02T00:00:00Z" });
    world.sh(world.remote, "git", "update-ref", "refs/heads/main", job.verifiedHead ?? job.head);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    now = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect(now.state).toBe("completed");
    expect(now.cleanup).toMatchObject({ state: "cleaned", pullRequest: job.pullRequest });
    expect(existsSync(job.checkout)).toBe(false);
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.cleanedAt).toBeTruthy();
    // The primary checkout and its files are untouched.
    expect(world.sh(world.primary, "git", "status", "--porcelain")).toBe("");

    // H: the initiative's timeline from the lifecycle's own record, start to cleaned.
    const timeline = await world.cli(["dispatch", "events", "--lifecycle", "--config", cfg]);
    expect(timeline.code).toBe(0);
    const steps = (timeline.json.events as { data: { step: string; origin: string } }[]).map(
      (e) => e.data.step,
    );
    for (const step of [
      "started",
      "verified",
      "delivery-started",
      "pull-request-published",
      "completion-recorded",
      "delivery-finished",
      "merge-observed",
      "cleanup-step",
      "cleaned",
    ])
      expect(steps).toContain(step);
    expect(steps.indexOf("started")).toBeLessThan(steps.indexOf("cleaned"));
    const merge = (timeline.json.events as { data: { step: string; origin: string } }[]).find(
      (e) => e.data.step === "merge-observed",
    );
    expect(merge?.data.origin).toBe("observed-external");
    // Read again by a new process: the same ids, in the same order (stable, durable).
    const again = await world.cli(["dispatch", "events", "--lifecycle", "--config", cfg]);
    expect((again.json.events as { id: string }[]).map((e) => e.id)).toEqual(
      (timeline.json.events as { id: string }[]).map((e) => e.id),
    );
    // Paged by its cursor: nothing after the last.
    const after = await world.cli([
      "dispatch",
      "events",
      "--lifecycle",
      "--since",
      timeline.json.nextCursor,
      "--config",
      cfg,
    ]);
    expect(after.json.events).toEqual([]);
    expect(JSON.stringify(timeline.json)).not.toContain(world.root);
  }, 90_000);
  test("issue #175 revision, R4: manual cleanup mode records the observed merge in the lifecycle and removes nothing", async () => {
    world = createWorld();
    withRepository(world);
    world.specIssue(TICKET);
    const cfg = dispatchConfig(world, {
      repositories: {
        widgets: {
          repository: "acme/widgets",
          repositoryId: REPO_ID,
          checkout: world.primary,
          cleanup: { mode: "manual" },
        },
      },
    });
    const scan = await world.cli(["dispatch", "scan", "--record", "--config", cfg]);
    const jobId = scan.json.items[0].jobId as string;
    const digest = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job
      .candidate.specDigest;
    await world.cli(["dispatch", "authorize", jobId, "--expect-digest", digest, "--config", cfg]);
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const job = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    const pull = world.gh.pulls.get(job.pullRequest);
    Object.assign(pull ?? {}, { state: "closed", merged: true, merged_at: "2026-01-02T00:00:00Z" });
    world.sh(world.remote, "git", "update-ref", "refs/heads/main", job.verifiedHead ?? job.head);
    // A dirty governed checkout would stop a cleanup; it does not stop recording the merge.
    writeFileSync(path.join(job.checkout, "scratch.txt"), "left behind\n");
    await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);
    const now = (await world.cli(["dispatch", "inspect", jobId, "--config", cfg])).json.job;
    expect(now.cleanup).toMatchObject({
      state: "awaiting-authorization",
      reason: "cleanup-manual",
      lifecycleObserved: true,
    });
    // Nothing removed: the checkout, and no cleanup journal or cleaned mark.
    expect(existsSync(job.checkout)).toBe(true);
    const record = await openContext(world.rt()).state.get(TICKET);
    expect(record?.cleanedAt ?? null).toBeNull();
    expect(record?.cleanup).toBeUndefined();
    expect(record?.observations?.merge).toMatchObject({ prNumber: job.pullRequest });
    const timeline = await world.cli(["dispatch", "events", "--lifecycle", "--config", cfg]);
    const steps = (timeline.json.events as { data: { step: string } }[]).map((e) => e.data.step);
    expect(steps).toContain("merge-observed");
    expect(steps).not.toContain("cleaned");
    expect(steps).not.toContain("cleanup-step");
  }, 90_000);
});
