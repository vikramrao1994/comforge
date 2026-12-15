import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openContext } from "../src/context.ts";
import { createWorld, type World } from "./harness.ts";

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
  mode: "commit" | "api-key" | "settings" | "fsmonitor" = "commit",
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
cat > /dev/null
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
