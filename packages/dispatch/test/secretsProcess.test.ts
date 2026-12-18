import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type JobRecord, systemProcesses } from "../src/index.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Issue #178, the real child-process fixture: the dispatcher's real supervisor launches a stand-in
// `claude` executable, which runs the checkout's own unchanged commands, `bun run test:llm` and
// `bun commit`, as an agent would. Those reach a mock provider endpoint on localhost with the
// approved dummy keys, and `bun commit` makes a real Git commit through a real pre-commit hook
// (no --no-verify). Dummy values only: no network beyond localhost, no model, no real credential.

const KEY = `fixture-openrouter-${"0123456789abcdef".repeat(2)}`;
const OPENAI = `fixture-openai-${"0123456789ABCDEF".repeat(2)}`;

const seen: { path: string; authorization: string | null }[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const url = new URL(req.url);
    seen.push({ path: url.pathname, authorization: req.headers.get("authorization") });
    if (url.pathname === "/chat") return Response.json({ reply: "pong" });
    if (url.pathname === "/commit-message")
      return Response.json({ message: "feat: widgets from the mock model" });
    return new Response("not found", { status: 404 });
  },
});
afterAll(() => server.stop(true));

const bunDir = path.dirname(process.execPath);
const nodeBin = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"].find((p) =>
  existsSync(p),
);

function git(cwd: string, ...args: string[]) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** The repository as a developer has it: scripts that read keys from `process.env`, a hook. */
function fixtureCheckout(dir: string) {
  mkdirSync(dir, { recursive: true });
  const base = `http://127.0.0.1:${server.port}`;
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "fixture",
      private: true,
      scripts: {
        "test:llm": "bun llm-test.ts",
        "test:llm:node": "node llm-test.mjs",
        commit: "bun commit.ts",
      },
    }),
  );
  const llm = `const key = process.env.OPENROUTER_API_KEY;
if (!key) { console.error("OPENROUTER_API_KEY is not set"); process.exit(2); }
const r = await fetch("${base}/chat", { method: "POST", headers: { authorization: \`Bearer \${key}\` } });
const body = await r.json();
if (body.reply !== "pong") process.exit(3);
console.log("llm test passed");
`;
  writeFileSync(path.join(dir, "llm-test.ts"), llm);
  writeFileSync(path.join(dir, "llm-test.mjs"), llm);
  writeFileSync(
    path.join(dir, "commit.ts"),
    `import { spawnSync } from "node:child_process";
const key = process.env.OPENAI_API_KEY;
if (!key) { console.error("OPENAI_API_KEY is not set"); process.exit(2); }
const r = await fetch("${base}/commit-message", { method: "POST", headers: { authorization: \`Bearer \${key}\` } });
const { message } = await r.json();
spawnSync("git", ["add", "-A"], { stdio: "inherit" });
const c = spawnSync("git", ["commit", "-q", "-m", message], { stdio: "inherit" });
process.exit(c.status ?? 1);
`,
  );
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Fixture");
  git(dir, "config", "user.email", "fixture@example.invalid");
  git(dir, "config", "commit.gpgsign", "false");
  // An ordinary hook that needs the key: it runs, as it would for the developer.
  const hook = path.join(dir, ".git", "hooks", "pre-commit");
  writeFileSync(
    hook,
    `#!/bin/sh
[ -n "$OPENROUTER_API_KEY" ] || { echo "pre-commit: OPENROUTER_API_KEY missing" >&2; exit 1; }
echo ran > "$(git rev-parse --git-dir)/hook-ran"
`,
  );
  chmodSync(hook, 0o755);
  git(dir, "add", "-A");
  git(dir, "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "base");
  writeFileSync(path.join(dir, "widget.txt"), "a widget\n");
}

/** A stand-in for `claude`: answers the version and sign-in checks, then works like an agent. */
function standInClaude(bin: string, withNode: boolean) {
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  writeFileSync(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "2.1.276 (Claude Code)"; exit 0 ;;
  auth) echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0 ;;
esac
cat > /dev/null
echo "debug: key is $OPENROUTER_API_KEY" >&2
bun run test:llm 1>&2 || exit 11
${withNode ? "bun run test:llm:node 1>&2 || exit 12" : ""}
bun commit 1>&2 || exit 13
printf '%s' '{"type":"result","structured_output":{"schema":"comforge-dispatch-outcome/v1","status":"completed","summary":"ran the LLM tests and committed","title":"ACME-101: widgets","completion":{"issueType":"feature","outcome":"completed"}}}'
`,
  );
  chmodSync(file, 0o755);
}

describe("issue #178: a real agent process and its subprocesses use the approved keys", () => {
  test("bun run test:llm and bun commit run unchanged, through the hook, against a mock provider", async () => {
    const probe = rig();
    const root = probe.world.root;
    const bin = path.join(root, "realbin");
    standInClaude(bin, nodeBin !== undefined);
    const checkout = path.join(root, "agents", "acme-101");
    fixtureCheckout(checkout);
    // The lifecycle double reads the real repository's head, so the real commit is the change.
    probe.world.heads.set(checkout, {
      get sha() {
        return git(checkout, "rev-parse", "HEAD");
      },
      clean: true,
    } as never);
    const r = rig({
      world: probe.world,
      processes: systemProcesses,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        OPENROUTER_API_KEY: KEY,
        DEV_OPENAI_KEY: OPENAI,
      },
      config: config({
        repositories: {
          widgets: {
            repository: REPO,
            repositoryId: REPO_ID,
            checkout: "/nonexistent/primary/widgets",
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
        agents: {
          default: "claude-code",
          allowed: ["claude-code"],
          clients: {
            "claude-code": {
              executable: path.join(bin, "claude"),
              path: [bunDir, ...(nodeBin ? [path.dirname(nodeBin)] : [])],
            },
          },
        },
      }),
    });
    await r.dispatcher.scan({ record: true });
    const id = ((await r.store.list())[0] as JobRecord).operationId;
    await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST });
    await r.dispatcher.runOnce({ execute: true });
    const job = (await r.store.get(id)) as JobRecord;
    expect([job.state, job.reason]).toEqual(["completed", null]);
    expect(job.attempts[0]?.exit?.code).toBe(0);

    // The provider saw the approved keys, from the agent's subprocesses.
    const chats = seen.filter((s) => s.path === "/chat");
    expect(chats.length).toBe(nodeBin ? 2 : 1);
    for (const c of chats) expect(c.authorization).toBe(`Bearer ${KEY}`);
    expect(seen.find((s) => s.path === "/commit-message")?.authorization).toBe(`Bearer ${OPENAI}`);
    // A real commit, made through the ordinary hook.
    expect(git(checkout, "log", "-1", "--format=%s")).toBe("feat: widgets from the mock model");
    expect(existsSync(path.join(checkout, ".git", "hook-ran"))).toBe(true);
    // No .env was provisioned into the checkout.
    expect(existsSync(path.join(checkout, ".env"))).toBe(false);
    // What the dispatcher kept: the key the agent printed is masked by the real supervisor.
    expect(job.attempts[0]?.outputTail ?? "").toContain("debug: key is [redacted]");
    const kept = JSON.stringify({ job, status: await r.dispatcher.status() });
    expect(kept).not.toContain(KEY);
    expect(kept).not.toContain(OPENAI);
    expect(readFileSync(path.join(checkout, "package.json"), "utf8")).not.toContain(KEY);
  }, 60_000);
});
