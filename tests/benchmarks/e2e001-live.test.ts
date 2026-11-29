import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { installProblems } from "../../benchmarks/experiments/e2e-001/arms";
import { AuthorizationRefusal, type RunAuthorization, signAuthorization } from "../../benchmarks/experiments/e2e-001/authorization";
import { clientEnv, forbiddenNames, seatbeltProfile, superviseSession } from "../../benchmarks/experiments/e2e-001/client";
import { authorizationTemplate, live, PROTOCOL_DIGEST, residualsFor, schedule } from "../../benchmarks/experiments/e2e-001/runner";

// The authorized live path with a scripted stand-in for the client: no model, no network
// beyond loopback. It proves the refusals, the ledger (resume without duplicates), the quota
// stop, the hard limits with process-group cleanup, and the environment and Seatbelt boundaries.

const scratch = mkdtempSync(path.join(tmpdir(), "e2e001-live-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A stand-in `claude` whose behaviour is baked into the file (the client environment is sanitized). */
function fakeClient(mode: "ok" | "apikey" | "quota" | "hang" | "turns" | "mcpfail"): string {
  const dir = mkdtempSync(path.join(scratch, `fake-${mode}-`));
  const file = path.join(dir, "claude");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const mode = ${JSON.stringify(mode)};
out({ type: "system", subtype: "init", apiKeySource: mode === "apikey" ? "ANTHROPIC_API_KEY" : "none", tools: ["Bash"], mcp_servers: [{ name: "comforge", status: mode === "mcpfail" ? "failed" : "connected" }], model: "m" });
if (mode === "hang") {
  const child = spawn("sleep", ["600"], { stdio: "ignore" });
  fs.writeFileSync(${JSON.stringify(path.join(dir, "child.pid"))}, String(child.pid));
  setInterval(() => {}, 1000);
  return;
}
const turns = mode === "turns" ? 8 : 1;
for (let i = 0; i < turns; i++) out({ type: "assistant", message: { id: "m" + i, usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 * i, output_tokens: 10 }, content: [] } });
if (mode === "quota") { out({ type: "result", subtype: "error_during_execution", is_error: true, result: "You've hit your session limit · resets 3:45pm" }); process.exit(1); }
out({ type: "result", subtype: "success", is_error: false, num_turns: turns, duration_ms: 10, total_cost_usd: 0.01, session_id: "s", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 10 } });
`,
  );
  chmodSync(file, 0o755);
  return file;
}

const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const priv = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
function authorization(over: Partial<RunAuthorization> = {}): string {
  const base = {
    ...authorizationTemplate("smoke", "claude-sonnet-5-5", "2.1.276"),
    expiresAt: "2999-01-01T00:00:00Z",
    limits: { wallMsPerSession: 20_000, inactivityMs: 10_000, softMaxTurns: 60, softMaxContextTokens: 400_000 },
  } as RunAuthorization;
  return JSON.stringify(signAuthorization({ ...base, ...over }, priv));
}
const opts = (bin: string, runDir: string, text = authorization()) => ({
  phase: "smoke" as const,
  mode: "subscription" as const,
  model: "claude-sonnet-5-5",
  authorizationText: text,
  publicKeyPem: pub,
  runDir,
  embeddingKeyVar: null,
  claudeBin: bin,
  isolate: false,
});
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof AuthorizationRefusal ? e.code : `unexpected: ${(e as Error).message}`;
  }
};

test("the template binds the protocol and schedule and names every residual", () => {
  const t = authorizationTemplate("pilot", "claude-sonnet-5-5", "2.1.276");
  expect(t.protocolDigest).toBe(PROTOCOL_DIGEST);
  expect(t.scheduleDigest).toBe(schedule("pilot").digest);
  expect(t.acceptedResiduals).toEqual(residualsFor(schedule("pilot").runs));
  expect(t.acceptedResiduals).toContain("embedding-credential-readable-by-agent-tools");
  expect(t.api).toBeNull();
});

test("the client environment refuses billing, provider and credential variables", () => {
  const base = { home: "/h", user: "u", tmpdir: "/t", path: "/bin" };
  expect(() => clientEnv({ ...base, arm: { ANTHROPIC_API_KEY: "x" } })).toThrow();
  expect(() => clientEnv({ ...base, arm: { CLAUDE_CODE_OAUTH_TOKEN: "x" } })).toThrow();
  const env = clientEnv({ ...base, arm: { SYN_GH_TOKEN: "synthetic", PATH: "/x:/bin" } });
  expect(forbiddenNames(env)).toEqual([]);
  expect(env.PATH).toBe("/x:/bin");
});

describe.skipIf(installProblems().length > 0)("authorized live path with a scripted client", () => {
  test("refuses before starting anything when the authorization does not match", async () => {
    const bin = fakeClient("ok");
    const dir = path.join(scratch, "refusals");
    expect(await refusal(live(opts(bin, dir, "")))).toBe("missing-authorization");
    expect(await refusal(live(opts(bin, dir, authorization({ model: "claude-opus-5-5" }))))).toBe("model-mismatch");
    expect(await refusal(live(opts(bin, dir, authorization({ scheduleDigest: "0".repeat(64) }))))).toBe("schedule-mismatch");
    expect(await refusal(live(opts(bin, dir, authorization({ acceptedResiduals: [] }))))).toBe("residuals-not-accepted");
    expect(await refusal(live(opts(bin, dir, authorization({ mode: "api", api: { budgetUsd: 1, perRunMaxUsd: 1 } }))))).toBe("mode-mismatch");
    expect(await refusal(live(opts(bin, dir, authorization({ client: { name: "claude-code", version: "9.9.9" } }))))).toBe("client-mismatch");
    const tampered = JSON.parse(authorization());
    tampered.authorization.maxRuns = 50;
    expect(await refusal(live(opts(bin, dir, JSON.stringify(tampered))))).toBe("invalid-signature");
    expect(existsSync(path.join(dir, "results"))).toBe(false);
  });

  test("records a run once and resumes without repeating it", async () => {
    const dir = path.join(scratch, "resume");
    const bin = fakeClient("ok");
    const first = await live(opts(bin, dir));
    expect(first.completed).toBe(1);
    const record = JSON.parse(readFileSync(path.join(dir, "results", readdirSync(path.join(dir, "results"))[0] as string), "utf8"));
    expect(record.mode).toBe("subscription");
    expect(record.cache.cacheReadObserved).toBe(true);
    expect(record.cost.label).toContain("not a subscription charge");
    // Per-message usage and a sanitized trace beside the frozen collector's totals.
    expect(record.usage.basis).toBe("result-lines");
    expect(record.sessions[0].usage.observed.complete).toBe(true);
    expect(record.sessions[0].outcome.lineTimes).toBeUndefined();
    const trace = readFileSync(path.join(dir, record.trace.file), "utf8");
    expect(trace.split("\n").filter(Boolean).length).toBe(record.trace.events);
    expect(trace).not.toContain(scratch);
    expect((await live(opts(bin, dir))).completed).toBe(0);
  }, 120_000);

  test("stops the campaign on the provider's limit and on a non-subscription login", async () => {
    const q = await live(opts(fakeClient("quota"), path.join(scratch, "quota"), authorization({ maxAttemptsPerRun: 2 })));
    expect(q.halted?.reason).toBe("quota");
    expect(q.completed).toBe(0);
    const k = await live(opts(fakeClient("apikey"), path.join(scratch, "apikey")));
    expect(k.halted?.reason).toContain("api-key-source");
  }, 120_000);

  test("an MCP arm whose server did not connect is stopped as an interface defect, not recorded", async () => {
    // The first live smoke session ran with its MCP server failed (the sandbox hid the install).
    const dir = path.join(scratch, "mcpfail");
    const out = await live(opts(fakeClient("mcpfail"), dir));
    expect(out.completed).toBe(0);
    expect(out.halted?.reason).toBe("interface-unavailable: comforge MCP server failed");
    expect(existsSync(path.join(dir, "results")) ? readdirSync(path.join(dir, "results")) : []).toEqual([]);
  }, 120_000);
});

describe("supervision", () => {
  test("a hung session is killed with its whole process group", async () => {
    const bin = fakeClient("hang");
    const out = await superviseSession({
      command: bin,
      args: ["-p"],
      env: { PATH: process.env.PATH ?? "", HOME: scratch },
      cwd: scratch,
      stdin: "",
      limits: { wallMs: 5_000, inactivityMs: 1_500, softMaxTurns: null, softMaxContextTokens: null },
      requiredApiKeySource: "none",
    });
    expect(out.stop).toBe("inactivity");
    const pid = Number(readFileSync(path.join(path.dirname(bin), "child.pid"), "utf8"));
    await Bun.sleep(200);
    expect(() => process.kill(pid, 0)).toThrow();
  }, 20_000);

  test("a soft turn threshold stops at the first message past it, and says so", async () => {
    const out = await superviseSession({
      command: fakeClient("turns"),
      args: ["-p"],
      env: { PATH: process.env.PATH ?? "", HOME: scratch },
      cwd: scratch,
      stdin: "",
      limits: { wallMs: 10_000, inactivityMs: 5_000, softMaxTurns: 3, softMaxContextTokens: null },
      requiredApiKeySource: "none",
    });
    expect(out.stop).toBe("soft-turns");
    expect(out.observedTurns).toBeGreaterThanOrEqual(4);
  }, 20_000);
});

describe.skipIf(process.platform !== "darwin")("the Seatbelt profile (macOS, no model)", () => {
  test("denies credential reads, writes outside the world, user configuration, launch helpers and non-443 egress", async () => {
    const world = mkdtempSync(path.join(scratch, "world-"));
    const home = homedir();
    const profile = path.join(world, "p.sb");
    writeFileSync(profile, seatbeltProfile({ home, worldRoot: world, cwd: path.join(world, "w") }));
    mkdirSync(path.join(world, "w"));
    const server = createServer((s) => s.end("ok"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const sh = (cmd: string) => spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/sh", "-c", cmd], { encoding: "utf8", timeout: 20_000 }).status;
    const node = (code: string) => spawnSync("/usr/bin/sandbox-exec", ["-f", profile, process.execPath, "-e", code], { encoding: "utf8", timeout: 20_000 });
    const probe = path.join(home, ".claude", "agents", "__e2e001_probe__");
    try {
      expect(sh(`ls ${JSON.stringify(path.join(home, "Desktop"))} >/dev/null`)).not.toBe(0);
      expect(sh(`touch ${JSON.stringify(path.join(home, ".e2e001-probe"))}`)).not.toBe(0);
      expect(sh(`mkdir -p ${JSON.stringify(path.dirname(probe))} 2>/dev/null; touch ${JSON.stringify(probe)}`)).not.toBe(0);
      expect(sh(`touch ${JSON.stringify(path.join(world, "w", "ok"))}`)).toBe(0);
      expect(sh("/usr/bin/osascript -e 'return 1' >/dev/null 2>&1")).not.toBe(0);
      const connect = (host: string, p: number) =>
        `const s=require("node:net").connect(${p},${JSON.stringify(host)});s.on("connect",()=>{console.log("connected");process.exit(0)});s.on("error",e=>{console.log(e.code);process.exit(3)});setTimeout(()=>process.exit(4),5000)`;
      expect(node(connect("127.0.0.1", port)).stdout.trim()).toBe("connected");
      expect(node(connect("1.1.1.1", 80)).status).not.toBe(0);
    } finally {
      server.close();
      expect(existsSync(probe)).toBe(false);
      rmSync(path.join(home, ".e2e001-probe"), { force: true });
    }
  }, 60_000);
});
