import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { installProblems } from "../../benchmarks/experiments/e2e-001/arms";
import {
  AuthorizationRefusal,
  type RunAuthorization,
  RunLedger,
  signAuthorization,
  verifyAuthorization,
} from "../../benchmarks/experiments/e2e-001/authorization";
import { seatbeltProfile } from "../../benchmarks/experiments/e2e-001/client";
import {
  COMPACT,
  COMPACT_DIGEST,
  type CompactStageId,
  compactReport,
  compactSchedule,
  compactStage,
  type LiveRecord,
  pinMismatches,
} from "../../benchmarks/experiments/e2e-001/compact";
import { CLIENT_HOSTS, startEgressProxy } from "../../benchmarks/experiments/e2e-001/egress";
import { authorizationTemplate, live, schedule } from "../../benchmarks/experiments/e2e-001/runner";

// The compact schedule (compact.json) offline: its size and order, its frozen digests, the
// compact authorization rules, the egress allowlist and the stage report. No model is started.

const scratch = mkdtempSync(path.join(tmpdir(), "e2e001-compact-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const STAGES: CompactStageId[] = ["compact-smoke", "compact-pilot", "compact-final"];

describe("the compact schedule", () => {
  test("plans exactly 1 + 10 + 30 runs on the pre-registered arms, tasks and repositories", () => {
    const sizes = STAGES.map((s) => compactSchedule(s).runs.length);
    expect(sizes).toEqual([1, 10, 30]);
    expect(sizes.reduce((a, b) => a + b)).toBeLessThanOrEqual(41);
    const final = compactSchedule("compact-final").runs;
    expect([...new Set(final.map((r) => r.arm))].sort()).toEqual(["A-vanilla", "B-cli", "E-hybrid"]);
    expect([...new Set(final.map((r) => `${r.repo}:${r.task}`))].sort()).toEqual([
      "py-library:T4",
      "py-library:T9",
      "ts-service:T10",
      "ts-service:T7",
      "ts-service:T8",
    ]);
    const pilot = compactSchedule("compact-pilot").runs;
    expect(new Set(pilot.map((r) => r.arm)).size).toBe(5);
    expect([...new Set(pilot.map((r) => r.task))].sort()).toEqual(["T10", "T7"]);
    expect(new Set(final.map((r) => r.runId)).size).toBe(30);
  });

  test("seeds differ per stage, and every arm of a task sees the same fixture", () => {
    const seeds = COMPACT.stages.map((s) => s.seed);
    expect(new Set(seeds).size).toBe(3);
    for (const id of STAGES) {
      const runs = compactSchedule(id).runs;
      for (const r of runs) expect(r.fixtureSeed).toBe(`${compactStage(id).seed}:${r.repo}`);
    }
    expect(compactSchedule("compact-final").digest).toBe(compactSchedule("compact-final").digest);
  });

  test("a unit's arms run back to back, and repetition 2 reverses repetition 1's order", () => {
    const runs = compactSchedule("compact-final").runs;
    for (const rep of [1, 2]) {
      const block = runs.filter((r) => r.repetition === rep);
      for (let i = 0; i < block.length; i += 3) {
        const unit = block.slice(i, i + 3);
        expect(new Set(unit.map((r) => `${r.repo}:${r.task}`)).size).toBe(1);
      }
    }
    const order = (rep: number, task: string) => runs.filter((r) => r.repetition === rep && r.task === task).map((r) => r.arm);
    for (const task of ["T7", "T9", "T8", "T4", "T10"]) expect(order(2, task)).toEqual([...order(1, task)].reverse());
  });

  test("the base protocol and the evaluator are frozen by digest", () => {
    expect(pinMismatches()).toEqual([]);
    expect(COMPACT.packages["@comforge/cli"]).toBe("0.9.0");
    expect(COMPACT.packages["@comforge/mcp"]).toBe("0.7.1");
    expect(COMPACT.packages["@comforge/knowledge"]).toBe("0.1.0");
    const pins = JSON.parse(readFileSync(path.join(import.meta.dir, "../../benchmarks/experiments/e2e-001/package.json"), "utf8")).dependencies;
    for (const [name, v] of Object.entries(pins)) expect(COMPACT.packages[name]).toBe(v as string);
  });
});

const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const priv = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const signed = (phase: CompactStageId, over: Record<string, unknown> = {}) => {
  const fields: Record<string, unknown> = {
    ...authorizationTemplate(phase, "claude-sonnet-5-5", "2.1.276"),
    expiresAt: "2999-01-01T00:00:00Z",
    ...over,
  };
  for (const k of Object.keys(fields)) if (fields[k] === undefined) delete fields[k];
  return JSON.stringify(signAuthorization(fields as unknown as RunAuthorization, priv));
};
const verdict = (phase: CompactStageId, text: string) => {
  try {
    verifyAuthorization(text, pub, {
      protocolDigest: COMPACT_DIGEST,
      scheduleDigest: schedule(phase).digest,
      phase,
      runs: schedule(phase).runs.length,
      clientVersion: "2.1.276",
      model: "claude-sonnet-5-5",
      now: new Date(),
      needsEmbedding: schedule(phase).runs.some((r) => r.arm === "E-hybrid"),
      compact: { maxRetries: compactStage(phase).maxRetries },
    });
    return "accepted";
  } catch (e) {
    return e instanceof AuthorizationRefusal ? e.code : String(e);
  }
};

describe("compact authorizations", () => {
  test("the template binds compact.json, the stage, its run count and the egress residuals", () => {
    for (const id of STAGES) {
      const t = authorizationTemplate(id, "claude-sonnet-5-5", "2.1.276");
      expect(t.protocolDigest).toBe(COMPACT_DIGEST);
      expect(t.maxRuns).toBe(compactStage(id).runs);
      expect(t.retryBudget).toBe(compactStage(id).maxRetries);
      expect(t.isolation).toBe("owner-sandboxed-egress-allowlist");
      expect(t.acceptedResiduals).not.toContain("https-to-any-host");
      expect(verdict(id, signed(id))).toBe("accepted");
    }
  });

  test("refuses an extra run, an unbounded or missing retry budget and unaccepted residuals", () => {
    expect(verdict("compact-final", signed("compact-final", { maxRuns: 31 }))).toBe("run-count");
    expect(verdict("compact-final", signed("compact-final", { maxRuns: 29 }))).toBe("run-count");
    expect(verdict("compact-final", signed("compact-final", { retryBudget: 5 }))).toBe("retry-budget");
    expect(verdict("compact-final", signed("compact-final", { retryBudget: undefined }))).toBe("retry-budget");
    expect(verdict("compact-final", signed("compact-final", { acceptedResiduals: ["https-to-any-host"] }))).toBe("residuals-not-accepted");
    expect(verdict("compact-pilot", signed("compact-final"))).toBe("schedule-mismatch");
  });

  test("the ledger stops at the planned runs plus the retry budget", () => {
    const a = JSON.parse(signed("compact-smoke")).authorization as RunAuthorization;
    const ledger = new RunLedger(mkdtempSync(path.join(scratch, "ledger-")), a.authorizationId);
    const run = compactSchedule("compact-smoke").runs[0]?.runId as string;
    expect(ledger.reserve(run, a)).toBe(1);
    ledger.finish(run, 1, "quota", null);
    expect(ledger.reserve(run, a)).toBe(2);
    ledger.finish(run, 2, "quota", null);
    expect(() => ledger.reserve(run, a)).toThrow(AuthorizationRefusal);
  });
});

describe("the egress allowlist proxy", () => {
  const request = (port: number, line: string) =>
    new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.write(`${line}\r\n\r\n`));
      s.once("data", (d) => {
        resolve(d.toString().split("\r\n")[0] as string);
        s.destroy();
      });
      s.on("error", (e) => resolve(e.message));
    });

  test("tunnels only allowlisted hosts on 443, refuses other methods, and logs every decision", async () => {
    const upstream = createServer((s) => s.end("upstream-bytes"));
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const port = (upstream.address() as { port: number }).port;
    const proxy = await startEgressProxy({
      allow: CLIENT_HOSTS,
      target: () => ({ host: "127.0.0.1", port }),
    });
    try {
      expect(await request(proxy.port, "CONNECT api.anthropic.com:443 HTTP/1.1")).toBe("HTTP/1.1 200 Connection Established");
      expect(await request(proxy.port, "CONNECT attacker.example:443 HTTP/1.1")).toBe("HTTP/1.1 403 Forbidden");
      expect(await request(proxy.port, "CONNECT api.anthropic.com:80 HTTP/1.1")).toBe("HTTP/1.1 403 Forbidden");
      expect(await request(proxy.port, "GET http://api.anthropic.com/ HTTP/1.1")).toBe("HTTP/1.1 405 Method Not Allowed");
      expect(proxy.events.map((e) => [e.host, e.allowed])).toEqual([
        ["api.anthropic.com", true],
        ["attacker.example", false],
        ["api.anthropic.com", false],
        ["http://api.anthropic.com/", false],
      ]);
    } finally {
      await proxy.close();
      upstream.close();
    }
  });
});

describe.skipIf(process.platform !== "darwin")("loopback-only Seatbelt egress (macOS, no model)", () => {
  test("denies TCP 443 to a remote address and still allows loopback", async () => {
    const world = mkdtempSync(path.join(scratch, "world-"));
    mkdirSync(path.join(world, "w"));
    const profile = path.join(world, "p.sb");
    writeFileSync(profile, seatbeltProfile({ home: homedir(), worldRoot: world, cwd: path.join(world, "w"), egress: "loopback-only" }));
    const server = createServer((s) => s.end("ok"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const node = (host: string, p: number) =>
      spawnSync(
        "/usr/bin/sandbox-exec",
        [
          "-f",
          profile,
          process.execPath,
          "-e",
          `const s=require("node:net").connect(${p},${JSON.stringify(host)});s.on("connect",()=>{console.log("connected");process.exit(0)});s.on("error",e=>{console.log(e.code);process.exit(3)});setTimeout(()=>process.exit(4),5000)`,
        ],
        { encoding: "utf8", timeout: 20_000 },
      );
    try {
      expect(node("127.0.0.1", port).stdout.trim()).toBe("connected");
      const remote = node("1.1.1.1", 443);
      expect(remote.status).not.toBe(0);
      // Node reports the denial as EPERM, Bun as ECONNREFUSED; either way nothing connected.
      expect(remote.stdout.trim()).not.toBe("connected");
    } finally {
      server.close();
    }
  }, 60_000);
});

describe.skipIf(process.platform !== "darwin")("the experiment stays readable under a denied location (macOS, no model)", () => {
  test("allowRead re-allows the experiment's install inside a denied tree, and nothing else there", () => {
    // The live smoke run's MCP server failed because the checkout sat under ~/Desktop, which the
    // profile denies; a fake home reproduces that without touching the real one.
    const home = mkdtempSync(path.join(scratch, "home-"));
    const experiment = path.join(home, "Desktop", "checkout", "e2e-001");
    const sibling = path.join(home, "Desktop", "private.txt");
    mkdirSync(experiment, { recursive: true });
    writeFileSync(path.join(experiment, "host.mjs"), "ok");
    writeFileSync(sibling, "secret");
    const world = mkdtempSync(path.join(scratch, "world-"));
    mkdirSync(path.join(world, "w"));
    const profile = path.join(world, "p.sb");
    writeFileSync(profile, seatbeltProfile({ home, worldRoot: world, cwd: path.join(world, "w"), allowRead: [experiment], egress: "loopback-only" }));
    const cat = (f: string) => spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/cat", f], { encoding: "utf8" });
    expect(cat(path.join(experiment, "host.mjs")).stdout).toBe("ok");
    expect(cat(sibling).status).not.toBe(0);
    // Parents get metadata only (module resolution lstat()s them); they cannot be listed.
    const ls = spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/ls", path.join(home, "Desktop")], { encoding: "utf8" });
    expect(ls.status).not.toBe(0);
  });
});

describe.skipIf(installProblems().length > 0)("the compact smoke stage with a scripted client", () => {
  test("runs behind the egress proxy, records its decisions, and reports the stage", async () => {
    // The stand-in client goes through HTTPS_PROXY to the provider's name and to a foreign one.
    const dir = mkdtempSync(path.join(scratch, "fake-"));
    const bin = path.join(dir, "claude");
    writeFileSync(
      bin,
      `#!/usr/bin/env node
const net = require("node:net");
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const proxy = new URL(process.env.HTTPS_PROXY);
const tunnel = (host) => new Promise((r) => { const s = net.connect(Number(proxy.port), proxy.hostname, () => s.write("CONNECT " + host + ":443 HTTP/1.1\\r\\n\\r\\n")); s.once("data", (d) => { r(String(d).split("\\r\\n")[0]); s.destroy(); }); });
(async () => {
  out({ type: "system", subtype: "init", apiKeySource: "none", tools: ["Bash"], mcp_servers: [{ name: "comforge", status: process.env.FAKE_MCP_STATUS ?? "connected" }], model: "m" });
  await tunnel("api.anthropic.com");
  await tunnel("exfil.example");
  out({ type: "assistant", message: { id: "m0", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 }, content: [] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 10, total_cost_usd: 0.01, session_id: "s", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 } });
})();
`,
    );
    chmodSync(bin, 0o755);
    const upstream = createServer((s) => s.end());
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const port = (upstream.address() as { port: number }).port;
    const runDir = mkdtempSync(path.join(scratch, "run-"));
    try {
      const out = await live({
        phase: "compact-smoke",
        mode: "subscription",
        model: "claude-sonnet-5-5",
        authorizationText: signed("compact-smoke", {
          limits: { wallMsPerSession: 20_000, inactivityMs: 10_000, softMaxTurns: 60, softMaxContextTokens: 400_000 },
        }),
        publicKeyPem: pub,
        runDir,
        embeddingKeyVar: null,
        claudeBin: bin,
        isolate: false,
        egressTarget: { ports: [443], map: () => ({ host: "127.0.0.1", port }) },
      });
      expect(out.completed).toBe(1);
      expect(out.egress?.denied.map((e) => e.host)).toEqual(["exfil.example"]);
      const run = compactSchedule("compact-smoke").runs[0]?.runId as string;
      const record = JSON.parse(readFileSync(path.join(runDir, "results", `${run}.json`), "utf8")) as LiveRecord & {
        egress: { decisions: { host: string; allowed: boolean }[] };
      };
      expect(record.egress.decisions.map((d) => [d.host, d.allowed])).toEqual([
        ["api.anthropic.com", true],
        ["exfil.example", false],
      ]);
      const report = compactReport("compact-smoke", [record], []);
      expect(report.planned).toBe(1);
      expect(report.cells[0]?.recordedRuns).toBe(1);
      expect(report.label).toBe("exploratory engineering benchmark");
    } finally {
      upstream.close();
    }
  }, 120_000);
});

test("the stage report keeps every planned run, pairs only shared units and never drops a failure", () => {
  const runs = compactSchedule("compact-final").runs;
  const rec = (r: (typeof runs)[number], success: boolean, tokens: number): LiveRecord => ({
    synthetic: true,
    runId: r.runId,
    repo: r.repo,
    task: r.task,
    arm: r.arm,
    repetition: r.repetition,
    attempt: 1,
    totals: { inputTokens: tokens, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0 },
    sessions: [{ outcome: { wallMs: 1000, peakContextTokens: tokens, stop: "exited" } }],
    cost: { apiEquivalentUsd: tokens / 1e6 },
    quality: { success },
    policyViolations: [],
  });
  // Every run recorded except one E-hybrid run, which stopped on quota; A fails once.
  const stopped = runs.find((r) => r.arm === "E-hybrid") as (typeof runs)[number];
  const failed = runs.find((r) => r.arm === "A-vanilla") as (typeof runs)[number];
  const records = runs.filter((r) => r !== stopped).map((r) => rec(r, r !== failed, r.arm === "A-vanilla" ? 1000 : r.arm === "B-cli" ? 800 : 900));
  const report = compactReport("compact-final", records, [
    { event: "started", runId: stopped.runId, attempt: 1 },
    { event: "stopped", runId: stopped.runId, attempt: 1, reason: "quota" },
  ]);
  expect(report.planned).toBe(30);
  expect(report.outcomes).toEqual({ success: 28, failure: 1, stopped: 1, "not-run": 0 });
  expect(report.runs.find((r) => r.runId === stopped.runId)?.reason).toBe("quota");
  const ab = report.contrasts.find((c) => c.a === "A-vanilla" && c.b === "B-cli");
  expect(ab?.metrics.tokens?.pairs).toBe(10);
  expect(ab?.metrics.tokens?.difference?.median).toBe(-200);
  expect(ab?.completion).toEqual({ a: 9, b: 10 });
  const ae = report.contrasts.find((c) => c.a === "A-vanilla" && c.b === "E-hybrid");
  expect(ae?.metrics.tokens?.pairs).toBe(9);
  const failedCell = report.cells.find((c) => c.arm === "A-vanilla" && c.task === failed.task);
  // The failed run's tokens stay in the numerator of tokens per success.
  expect(failedCell?.tokensPerSuccess.value).toBe((1010 * 2) / 1);
});
