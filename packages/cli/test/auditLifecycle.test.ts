import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { baseConfig, createWorld, type World } from "./harness.ts";

// Issue #216, end to end over a real Git fixture and the @comforge/github fake: find a problem,
// draft and publish a specification, authorize it, dispatch it, verify and deliver, audit the
// delivered commit and compare; and a job interrupted, continued by hand, returned and delivered.

let world: World;
afterEach(() => world?.dispose());
const REPO_ID = 4242;

const completion = (ticket: string) => `head=$(git rev-parse HEAD)
outcome='{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Fixed the link.","title":"${ticket}: fix the link","completion":{"contract":"acme-completion/v1","issueType":"implementation","outcome":"completed","sourceRevision":"'$head'","execution":{"runner":"test-agent","model":"test-model"},"summary":"Fixed the link.","sections":{"changed_behavior":"The link resolves."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}}'`;
const fix = (ticket: string) => `echo "The API." > api.md
git add api.md
git -c user.name=Agent -c user.email=agent@example.invalid commit --quiet -m "docs: add the API page

Ticket: ${ticket}"
${completion(ticket)}`;

function agent(w: World, body: string): string {
  const bin = path.join(w.root, "agentbin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;
esac
cat > /dev/null
echo launched >> "$HOME/launches"
${body}
`,
  );
  chmodSync(file, 0o755);
  const cfg = path.join(w.root, "dispatch.json");
  writeFileSync(
    cfg,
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
        clients: { "claude-code": { executable: file } },
      },
    }),
    { mode: 0o600 },
  );
  return cfg;
}
function documented(): World {
  const w = createWorld({
    config: baseConfig({
      security: {
        credentials: { source: "env", variable: "ACME_TOKEN" },
        authorization: { mode: "operator" },
        capabilities: ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
      },
    }),
  });
  w.gh.readOverrides.push((p) =>
    p === "/repos/acme/widgets"
      ? new Response(
          JSON.stringify({ id: REPO_ID, full_name: "acme/widgets", default_branch: "main" }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      : undefined,
  );
  w.commitFile(
    w.primary,
    "README.md",
    "# Widgets\n\nEverything about widgets is in [the API](api.md).\n",
    "docs: a README",
  );
  w.sh(w.primary, "git", "push", "--quiet", "origin", "main");
  return w;
}
const launches = (w: World) => {
  const f = path.join(w.root, "home", "launches");
  return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").length : 0;
};
/** Runs a command and expects it to succeed. */
async function ok(w: World, ...args: string[]) {
  const r = await w.cli(args);
  if (r.code !== 0) throw new Error(`${args.join(" ")}: ${r.code} ${r.err}${r.out.slice(0, 600)}`);
  return r.json;
}
async function auditOf(w: World, cfg: string, ref: string) {
  const plan = await ok(
    w,
    "audit",
    "plan",
    "--scopes",
    "documentation",
    "--ref",
    ref,
    "--config",
    cfg,
  );
  const run = await ok(w, "audit", "run", "--plan-id", plan.plan.id, "--config", cfg);
  return ok(w, "audit", "report", "--run-id", run.run.runId, "--config", cfg);
}

test("discover, audit, recommend, authorize, implement, verify, audit again", async () => {
  world = documented();
  const body = fix("$COMFORGE_TICKET").replaceAll("$COMFORGE_TICKET", "TICKET_HERE");
  let cfg = agent(world, "exit 9");
  const before = await auditOf(world, cfg, "HEAD");
  expect(before.report.repositoryKey).toBe("widgets");
  const [finding] = before.report.findings;
  expect(finding.ruleId).toBe("documentation/broken-link");

  const { draft } = await ok(
    world,
    "audit",
    "draft",
    "--run-id",
    before.report.runId,
    "--findings",
    finding.fingerprint,
    "--config",
    cfg,
  );
  const file = path.join(world.root, "spec.md");
  writeFileSync(file, draft.body);
  const publish = (...extra: string[]) =>
    ok(
      world,
      "spec",
      "publish",
      draft.suggestedTicket,
      "--title",
      draft.title,
      "--body-file",
      file,
      ...extra,
    );
  // A draft and a dry run publish nothing.
  await publish();
  expect(world.gh.issues.size).toBe(0);
  await publish("--execute");
  await publish("--execute");
  expect(world.gh.issues.size).toBe(1);

  // Publishing authorizes nothing: the job waits, and no agent starts.
  cfg = agent(
    world,
    `${body.replaceAll("TICKET_HERE", draft.suggestedTicket)}\nprintf '{"type":"result","structured_output":%s,"usage":{"input_tokens":3,"output_tokens":4}}' "$outcome"`,
  );
  const scan = await ok(world, "dispatch", "scan", "--record", "--config", cfg);
  const jobId = scan.items[0].jobId;
  await ok(world, "dispatch", "run", "--once", "--execute", "--config", cfg);
  expect(launches(world)).toBe(0);

  const { job } = await ok(world, "dispatch", "inspect", jobId, "--config", cfg);
  expect((await ok(world, "dispatch", "options", "--config", cfg)).clients[0].client).toBe(
    "claude-code",
  );
  const estimate = await ok(
    world,
    "dispatch",
    "estimate",
    jobId,
    "--model",
    "sonnet",
    "--config",
    cfg,
  );
  expect(estimate.estimate).toMatchObject({ modelId: "sonnet", expectedTotal: null });
  expect(estimate.estimate.initialContext.low).toBeGreaterThan(100);
  await ok(
    world,
    "dispatch",
    "authorize",
    jobId,
    "--expect-digest",
    job.candidate.specDigest,
    "--model",
    "sonnet",
    "--effort",
    "low",
    "--config",
    cfg,
  );
  await ok(world, "dispatch", "run", "--once", "--execute", "--config", cfg);
  const done = (await ok(world, "dispatch", "inspect", jobId, "--config", cfg)).job;
  expect([done.state, done.attempts[0].model, done.attempts[0].usage.output]).toEqual([
    "completed",
    "sonnet",
    4,
  ]);

  // The delivered commit, as GitHub has it, is audited: the finding is gone by evidence.
  world.sh(world.primary, "git", "fetch", "--quiet", "origin");
  const after = await auditOf(world, cfg, done.verifiedHead);
  const { comparison } = await ok(
    world,
    "audit",
    "compare",
    "--from",
    before.report.runId,
    "--to",
    after.report.runId,
    "--config",
    cfg,
  );
  expect(comparison).toMatchObject({
    comparable: true,
    resolved: [finding.fingerprint],
    introduced: [],
    persistent: [],
    unknown: [],
  });
}, 60_000);

test("an interrupted job is continued by hand in its checkout, returned, verified and delivered once", async () => {
  world = documented();
  const ticket = "DEMO-001";
  world.specIssue(ticket);
  // The agent leaves work behind and dies.
  const cfg = agent(world, 'echo "half" > api.md\nexit 7');
  const jobId = (await ok(world, "dispatch", "scan", "--record", "--config", cfg)).items[0].jobId;
  const { job } = await ok(world, "dispatch", "inspect", jobId, "--config", cfg);
  await ok(
    world,
    "dispatch",
    "authorize",
    jobId,
    "--expect-digest",
    job.candidate.specDigest,
    "--config",
    cfg,
  );
  await world.cli(["dispatch", "run", "--once", "--execute", "--config", cfg]);

  const preview = await ok(
    world,
    "dispatch",
    "handoff",
    jobId,
    "--client",
    "claude-code",
    "--config",
    cfg,
  );
  expect(preview).toMatchObject({
    ready: false,
    takeover: { possible: true },
    handoff: { dirtySummary: { untracked: 1, paths: ["api.md"] } },
  });
  const head = preview.handoff.candidateSha;
  const taken = await ok(
    world,
    "dispatch",
    "takeover",
    jobId,
    "--expect-head",
    head,
    "--execute",
    "--config",
    cfg,
  );
  expect(taken).toMatchObject({ executed: true, head });
  const ready = await ok(world, "dispatch", "handoff", jobId, "--config", cfg);
  expect(ready.prompt).toContain(`Worktree: ${ready.handoff.checkout}`);
  // The uncommitted work is where the agent left it, and the dispatcher keeps away.
  const checkout = ready.handoff.checkout as string;
  expect(readFileSync(path.join(checkout, "api.md"), "utf8")).toBe("half\n");
  expect((await world.cli(["dispatch", "retry", jobId, "--execute", "--config", cfg])).code).toBe(
    1,
  );
  await ok(world, "dispatch", "run", "--once", "--execute", "--config", cfg);
  expect(launches(world)).toBe(1);
  // Not returned while uncommitted.
  expect(
    (await world.cli(["dispatch", "return", jobId, "--config", cfg])).json ?? null,
  ).not.toMatchObject({ executed: true });

  // The person's terminal: any client, here a shell. It commits and leaves its outcome.
  world.sh(
    checkout,
    "sh",
    "-c",
    `${fix(ticket)}\nprintf '%s' "$outcome" > "$(git rev-parse --git-path comforge-manual-outcome.json)"`,
  );
  const plan = await ok(world, "dispatch", "return", jobId, "--config", cfg);
  expect(plan).toMatchObject({ executed: false, changed: true, outcome: "with-completion" });
  await ok(
    world,
    "dispatch",
    "return",
    jobId,
    "--expect-head",
    plan.head,
    "--execute",
    "--config",
    cfg,
  );
  await ok(world, "dispatch", "retry", jobId, "--execute", "--config", cfg);
  await ok(world, "dispatch", "run", "--once", "--execute", "--config", cfg);
  const done = (await ok(world, "dispatch", "inspect", jobId, "--config", cfg)).job;
  expect([done.state, done.verifiedHead, launches(world), world.gh.pulls.size]).toEqual([
    "completed",
    plan.head,
    1,
    1,
  ]);
}, 60_000);
