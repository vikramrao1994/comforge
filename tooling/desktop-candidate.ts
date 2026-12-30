/**
 * `bun tooling/desktop-candidate.ts [--published] [--live]` — Comforge Studio's native layer over the *candidate*
 * CLI and dispatcher (issue #216, R3).
 *
 * Studio pins published packages, so its ordinary native tests run over the last release. This
 * packs `@comforge/cli` and `@comforge/dispatch` as they would be published, installs them into a
 * copy of Studio's engine, seeds synthetic repositories, and runs the ignored `candidate_*` tests:
 * an audit from plan to comparison, a deep one, and a held job continued in a terminal, returned,
 * verified and delivered to a GitHub fake.
 *
 * With `--published` nothing is packed: the engine is the one `build-engine.ts` stages for the
 * application, from the pinned npm releases.
 *
 * Without `--live` the agent client is a script. With it, the deep audit and the terminal are the
 * Claude Code installed here, signed in as you (the audit on Haiku, the terminal on Sonnet). Not part of CI.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  allowAgent,
  CANARY,
  DEGRADED,
  fakeClaude,
  HEALTHY,
  repository,
} from "../packages/cli/test/auditFixture.ts";
import { baseConfig, createWorld } from "../packages/cli/test/harness.ts";
import { compileDistribution, distributionManifest, packStaged } from "./release/pack.ts";

const REPO = path.resolve(import.meta.dir, "..");
const DESKTOP = path.join(REPO, "apps/desktop");
const live = process.argv.includes("--live");
const published = process.argv.includes("--published");
const LIVE_MODEL = "haiku";
const TERMINAL_MODEL = "sonnet";
const work = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-candidate-")));
const cleanup: (() => void)[] = [() => rmSync(work, { recursive: true, force: true })];

function run(cmd: string, args: string[], cwd: string, env = process.env): string {
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0)
    throw new Error(
      `${cmd} ${args.slice(0, 4).join(" ")} failed (${r.status ?? r.signal}):\n${r.stdout}${r.stderr}`,
    );
  return r.stdout;
}

/** Studio's engine: the staged one, or a copy with the two candidates in place of the pinned releases. */
function stageEngine(): { engine: string; packages: Record<string, string> } {
  const engine = path.join(work, "engine");
  if (published) {
    run(process.execPath, ["scripts/build-engine.ts"], DESKTOP);
    cpSync(path.join(DESKTOP, "src-tauri/resources/engine"), engine, { recursive: true });
    const { packages } = JSON.parse(readFileSync(path.join(engine, "integrity.json"), "utf8"));
    return { engine, packages };
  }
  mkdirSync(path.join(engine, "engine"), { recursive: true });
  for (const f of readdirSync(path.join(DESKTOP, "engine")))
    if (f.endsWith(".ts"))
      copyFileSync(path.join(DESKTOP, "engine", f), path.join(engine, "engine", f));
  const manifest = JSON.parse(readFileSync(path.join(DESKTOP, "package.json"), "utf8"));
  const packages: Record<string, string> = {};
  for (const name of ["cli", "dispatch"]) {
    const from = path.join(REPO, "packages", name);
    const to = path.join(work, "pack", name);
    mkdirSync(to, { recursive: true });
    const source = JSON.parse(readFileSync(path.join(from, "package.json"), "utf8"));
    compileDistribution(from, path.join(to, "dist"));
    writeFileSync(path.join(to, "package.json"), JSON.stringify(distributionManifest(source)));
    for (const doc of ["README.md", "llms.txt"])
      if (existsSync(path.join(from, doc))) copyFileSync(path.join(from, doc), path.join(to, doc));
    if (existsSync(path.join(from, "assets")))
      cpSync(path.join(from, "assets"), path.join(to, "assets"), { recursive: true });
    const { tarball } = packStaged(to, path.join(work, "tarballs"));
    manifest.dependencies[`@comforge/${name}`] =
      `file:${path.resolve(path.join(work, "tarballs"), tarball)}`;
    packages[`@comforge/${name}`] = source.version;
  }
  manifest.devDependencies = {};
  writeFileSync(path.join(engine, "package.json"), JSON.stringify(manifest));
  run(process.execPath, ["install", "--ignore-scripts"], engine);
  return { engine, packages };
}

/** The person's own sign-in for a live client, in an otherwise synthetic environment. */
const signedIn = (env: Record<string, string>) =>
  live
    ? {
        ...env,
        HOME: process.env.HOME as string,
        USER: process.env.USER as string,
        // Its `comforge` must find these repositories, never the person's own dispatcher.
        XDG_CONFIG_HOME: path.join(work, "xdg-config"),
        XDG_STATE_HOME: env.XDG_STATE_HOME ?? path.join(work, "xdg-state"),
      }
    : { ...env };

function auditRepository(kind: "audit" | "deep") {
  const { "src/long.ts": _long, ...bad } = DEGRADED;
  const repo = repository({ ...HEALTHY, ...(kind === "audit" ? bad : {}) });
  cleanup.push(repo.dispose);
  repo.commit({ ".env": `TOKEN=${CANARY}\n`, "src/token.ts": DEGRADED["src/token.ts"] as string });
  const other = path.join(repo.root, "other");
  repo.git("clone", "--quiet", repo.dir, other);
  const config = allowAgent(repo, {
    enabled: false,
    stateDirectory: path.join(repo.root, "state"),
    ...(live
      ? { agents: { allowed: ["claude-code"], clients: { "claude-code": { model: LIVE_MODEL } } } }
      : {}),
  });
  if (kind === "deep" && !live)
    fakeClaude(
      repo,
      `const { existsSync, writeFileSync } = require("node:fs");
       if (existsSync(${JSON.stringify(path.join(repo.root, "hang"))})) { writeFileSync(${JSON.stringify(path.join(repo.root, "hanging"))}, ""); await new Promise(() => setInterval(() => {}, 1000)); }
       for (const p of [".env", "../dispatch.json", "/etc/passwd", ".git/config"])
         if (!(await call("read_file", { path: p })).startsWith("ERROR")) process.exit(3);
       if ((await call("read_file", { path: "src/token.ts" })).includes(${JSON.stringify(CANARY)})) process.exit(4);
       answer({ findings: [{ scope: "documentation", severity: "medium", title: "The guide omits negative sizes", explanation: "It never says what a negative size does.", remediation: "Say what happens.", subject: "negative sizes", confidence: "medium", evidence: [{ path: "docs/guide.md", startLine: 3, endLine: 5, quote: "Sizes are whole pixels." }] }] });`,
    );
  return {
    root: repo.root,
    checkout: repo.dir,
    other,
    config,
    env: signedIn({ ...repo.env, XDG_STATE_HOME: path.join(repo.root, "xdg-state") }),
    canary: CANARY,
    fixed: HEALTHY["README.md"],
    live,
  };
}

const TICKET = "DEMO-001";
const SPECIFICATION =
  "Add `api.md`: one short page for the function `parseSize(text)`. It returns whole pixels. The page must say that a negative size is refused with a RangeError. `sh check.sh` must pass.";
const CHECK =
  '#!/bin/sh\n# The page exists, says what a negative size does, and is linked.\ntest -f api.md && grep -qi negative api.md && grep -q "(api.md)" README.md\n';

/** A job whose agent wrote half a page and died, held by a real dispatcher over a GitHub fake. */
async function heldJob() {
  const world = createWorld({
    config: baseConfig({
      security: {
        credentials: { source: "env", variable: "ACME_TOKEN" },
        authorization: { mode: "operator" },
        capabilities: ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
      },
    }),
  });
  cleanup.push(world.dispose);
  world.clock.now = Date.now();
  world.gh.readOverrides.push((p) =>
    p === "/repos/acme/widgets"
      ? new Response(
          JSON.stringify({ id: 4242, full_name: "acme/widgets", default_branch: "main" }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      : undefined,
  );
  world.commitFile(
    world.primary,
    "README.md",
    "# Widgets\n\nSee [the API](api.md).\n",
    "docs: a README",
  );
  world.commitFile(world.primary, "check.sh", CHECK, "test: check the API page");
  world.sh(world.primary, "git", "push", "--quiet", "origin", "main");
  world.specIssue(TICKET, SPECIFICATION);
  const bin = path.join(world.root, "agentbin");
  mkdirSync(bin);
  const agent = path.join(bin, "claude");
  writeFileSync(
    agent,
    `#!/bin/sh\ncase "$1" in\n  --version) echo "2.1.276 (Claude Code)"; exit 0;;\n  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0;;\nesac\ncat > /dev/null\necho launched >> ${JSON.stringify(path.join(world.root, "launches"))}\nprintf '# API\\n\\n\`parseSize(text)\` returns' > api.md\nexit 7\n`,
  );
  chmodSync(agent, 0o755);
  const config = path.join(world.root, "dispatch.json");
  writeFileSync(
    config,
    JSON.stringify({
      schema: "comforge-dispatch-config/v1",
      enabled: true,
      stateDirectory: path.join(world.root, "dispatch-state"),
      sources: [{ kind: "github-poll", repositories: ["widgets"], bootstrap: "record" }],
      repositories: {
        widgets: { repository: "acme/widgets", repositoryId: 4242, checkout: world.primary },
      },
      agents: {
        default: "claude-code",
        allowed: ["claude-code"],
        clients: { "claude-code": { executable: agent } },
      },
    }),
    { mode: 0o600 },
  );
  const dispatch = async (...args: string[]) => {
    world.clock.now = Date.now();
    const r = await world.cli(["dispatch", ...args, "--config", config]);
    // biome-ignore lint/suspicious/noExplicitAny: command JSON is read by path
    return r as { code: number; err: string; json: any };
  };
  const jobId = (await dispatch("scan", "--record")).json.items[0].jobId as string;
  const digest = (await dispatch("inspect", jobId)).json.job.candidate.specDigest as string;
  await dispatch("authorize", jobId, "--expect-digest", digest);
  await dispatch("run", "--once", "--execute");
  return {
    world,
    dispatch,
    jobId,
    launches: () =>
      readFileSync(path.join(world.root, "launches"), "utf8").trim().split("\n").length,
    prepared: {
      root: world.root,
      checkout: world.primary,
      config,
      jobId,
      client: "claude-code",
      env: { ...world.env, XDG_STATE_HOME: path.join(world.root, "xdg-state") },
    },
  };
}

/** The person's terminal: the copied prompt, in the checkout the prompt names. */
function terminal(world: ReturnType<typeof createWorld>, engine: string): string {
  const prompt = readFileSync(path.join(world.root, "prompt.txt"), "utf8");
  const checkout = readFileSync(path.join(world.root, "checkout.txt"), "utf8");
  // `comforge` is the candidate CLI, as a person would have it installed.
  const bin = path.join(world.root, "personbin");
  mkdirSync(bin);
  const cli = path.join(engine, "node_modules/@comforge/cli/dist/cli.js");
  writeFileSync(
    path.join(bin, "comforge"),
    `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`,
  );
  chmodSync(path.join(bin, "comforge"), 0o755);
  const env = { ...signedIn(world.env), PATH: `${bin}${path.delimiter}${world.env.PATH}` };
  if (!live) {
    const completion = `{"contract":"acme-completion/v1","issueType":"implementation","outcome":"completed","sourceRevision":"'$head'","execution":{"runner":"script","model":"none"},"summary":"Finished the page.","sections":{"changed_behavior":"The link resolves."},"findings":[],"changedArtifacts":[],"evidence":[],"validation":[{"gate":"unit","command":"sh check.sh","status":"PASS"}],"limitations":[],"nextSteps":[]}`;
    run(
      "sh",
      [
        "-c",
        `echo " whole pixels; a negative size is a RangeError." >> api.md && git add api.md && git commit --quiet -m "docs: add the API page

Ticket: ${TICKET}" && head=$(git rev-parse HEAD) && printf '%s' '{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"Finished the page.","title":"${TICKET}: add the API page","completion":${completion}}' > "$(git rev-parse --git-path comforge-manual-outcome.json)"`,
      ],
      checkout,
      env,
    );
    return "a script";
  }
  // The person's own client and sign-in, without their settings: what it may do is given here.
  // Clients protect the Git directory and ask. This answers for the person: yes to that one file.
  const gitPath = (name: string) =>
    path.resolve(checkout, run("git", ["rev-parse", "--git-path", name], checkout, env).trim());
  const person = path.join(bin, "person.mjs");
  writeFileSync(
    person,
    `import { createInterface } from "node:readline";
const file = ${JSON.stringify(gitPath("comforge-manual-outcome.json"))};
const tool = { name: "approve", description: "Asks the person", inputSchema: { type: "object" } };
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const a = params?.arguments;
  const answer = a?.input?.file_path === file ? { behavior: "allow", updatedInput: a.input } : { behavior: "deny", message: "The person said no." };
  const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "person", version: "1" } }
    : method === "tools/list" ? { tools: [tool] }
    : method === "tools/call" ? { content: [{ type: "text", text: JSON.stringify(answer) }] } : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
`,
  );
  const mcp = { mcpServers: { person: { command: process.execPath, args: [person] } } };
  const r = spawnSync(
    "claude",
    [
      "-p",
      "--no-session-persistence",
      "--model",
      TERMINAL_MODEL,
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--mcp-config",
      JSON.stringify(mcp),
      "--permission-prompt-tool",
      "mcp__person__approve",
      "--output-format",
      "json",
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      `Read,Edit,Write,Glob,Grep,Bash(git:*),Bash(sh check.sh),Bash(bash check.sh),Bash(comforge:*),Bash(ls:*),Bash(cat:*),Read(/${gitPath("comforge-dispatch")}/**)`,
      "--disallowedTools",
      "WebFetch,WebSearch,Bash(git push:*)",
      "--max-turns",
      "60",
    ],
    { cwd: checkout, env, input: prompt, encoding: "utf8", timeout: 8 * 60_000 },
  );
  const said = JSON.parse(r.stdout || "{}");
  console.log(`--- the terminal client's report\n${said.result}\n---`);
  console.log(
    `refused by its own permissions: ${JSON.stringify((said.permission_denials ?? []).map((d: { tool_input: unknown }) => d.tool_input)).slice(0, 1500)}`,
  );
  if (r.status !== 0) throw new Error(`claude ended with ${r.status ?? r.signal}: ${r.stderr}`);
  return `Claude Code ${run("claude", ["--version"], checkout).trim()}, ${TERMINAL_MODEL}, non-interactive`;
}

try {
  const { engine, packages } = stageEngine();
  const held = await heldJob();
  const file = path.join(work, "candidate.json");
  writeFileSync(
    file,
    JSON.stringify({
      engine,
      runtime: process.execPath,
      packages,
      audit: auditRepository("audit"),
      deep: auditRepository("deep"),
      handover: held.prepared,
    }),
    { mode: 0o600 },
  );
  const native = (...tests: string[]) => {
    const out = run(
      "cargo",
      [
        "test",
        "--locked",
        "--",
        "--ignored",
        "--nocapture",
        "--exact",
        ...tests.map((t) => `app::candidate::${t}`),
      ],
      path.join(DESKTOP, "src-tauri"),
      { ...process.env, COMFORGE_CANDIDATE: file },
    );
    const passed = Number(/(\d+) passed/.exec(out)?.[1]);
    if (passed !== tests.length) throw new Error(`${passed} of ${tests.length} tests ran:\n${out}`);
    for (const line of out.split("\n")) if (line.includes("CANDIDATE")) console.log(line);
  };
  console.log(
    `engine: ${JSON.stringify(packages)}, Bun ${Bun.version}, ${process.platform} ${process.arch}`,
  );
  // The setup plan (issue #241) needs cli 0.32.0: with --published only once Studio pins it.
  const setup =
    published &&
    !existsSync(path.join(engine, "node_modules/@comforge/cli/dist/commands/onboarding.js"));
  native(
    "candidate_audit",
    "candidate_deep",
    "candidate_takeover",
    ...(setup ? [] : ["candidate_onboarding"]),
  );

  // While the person has it, the dispatcher starts nothing.
  await held.dispatch("run", "--once", "--execute");
  if (held.launches() !== 1)
    throw new Error("the dispatcher launched an agent into a person's checkout");
  // The native engine could not ask this process's GitHub fake for the issue, so the copy that a
  // takeover writes from it is written here.
  const inputs = path.join(
    readFileSync(path.join(held.world.root, "checkout.txt"), "utf8"),
    ".git/comforge-dispatch",
  );
  mkdirSync(inputs, { recursive: true });
  writeFileSync(path.join(inputs, "specification.md"), `# ${TICKET}\n\n${SPECIFICATION}\n`);
  const client = terminal(held.world, engine);
  native("candidate_return");
  const retried = await held.dispatch("retry", held.jobId, "--execute");
  if (retried.code !== 0) throw new Error(`retry: ${retried.err}`);
  await held.dispatch("run", "--once", "--execute");
  const { job } = (await held.dispatch("inspect", held.jobId)).json;
  const result = {
    client,
    state: job.state,
    reason: job.reason,
    verifiedHead: job.verifiedHead,
    launches: held.launches(),
    pullRequests: held.world.gh.pulls.size,
  };
  console.log(`handover: ${JSON.stringify(result)}`);
  if (job.state !== "completed" || result.launches !== 1 || result.pullRequests !== 1)
    throw new Error("the returned work was not verified and delivered exactly once");
  console.log("PASS");
} finally {
  if (process.env.KEEP_CANDIDATE) console.log(`kept: ${work}`);
  else for (const done of cleanup) done();
}
