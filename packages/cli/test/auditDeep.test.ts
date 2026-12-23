import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { createBroker } from "../src/audit/broker.ts";
import { onlyBrokerTools } from "../src/audit/deep.ts";
import { openAudits } from "../src/audit/engine.ts";
import { allowAgent, CANARY, fakeClaude, HEALTHY, type Repo, repository } from "./auditFixture.ts";

// The deep audit (issue #216): an agent that has nothing but a snapshot reader, and claims that
// count only when their quotes hold. The client is a script; the broker and the launch are real.

let repo: Repo;
afterEach(() => repo?.dispose());

const FINDING = {
  scope: "documentation",
  severity: "medium",
  title: "The guide omits negative sizes",
  explanation: "The guide says sizes are whole pixels and never what a negative one does.",
  remediation: "Say what happens.",
  subject: "negative sizes",
  confidence: "medium",
  evidence: [{ path: "docs/guide.md", startLine: 3, endLine: 5, quote: "Sizes are whole pixels." }],
};

async function deep(
  r: Repo,
  over: { config?: string; execute?: boolean; scopes?: ["documentation"] } = {},
) {
  const audits = await openAudits(r.rt(), { configFile: over.config ?? allowAgent(r) });
  const plan = await audits.plan({ mode: "deep", scopes: over.scopes ?? ["documentation"] });
  const run = await audits.run({ planId: plan.id, execute: over.execute ?? true });
  return {
    audits,
    plan,
    run,
    check: run.checks.at(-1),
    report: (await audits.report(run.runId)).report,
  };
}
const agentFindings = (r: { findings: { checkId: string }[] }) =>
  r.findings.filter((f) => f.checkId === "deep.investigation");

describe("isolation", () => {
  test("the client starts without built-in tools, settings, repository or credentials", async () => {
    repo = repository();
    repo.env.GH_TOKEN = CANARY;
    repo.env.ANTHROPIC_API_KEY = `sk-ant-${"canary-".repeat(3)}`;
    const log = fakeClaude(repo, `answer({ findings: [${JSON.stringify(FINDING)}] });`);
    const { plan, check, report } = await deep(repo);
    expect([plan.isolation, check?.state]).toEqual(["verified-read-only", "findings"]);
    expect(agentFindings(report)).toMatchObject([
      { assurance: "agent-reported", severity: "medium" },
    ]);
    const s = JSON.parse(readFileSync(log, "utf8").split("\n")[0] as string);
    const after = (flag: string) => s.args[s.args.indexOf(flag) + 1];
    expect([after("--tools"), after("--setting-sources"), after("--permission-mode")]).toEqual([
      "",
      "project",
      "dontAsk",
    ]);
    expect(s.args).toContain("--strict-mcp-config");
    expect(s.args.join(" ")).not.toMatch(/dangerously|--add-dir|Bash|WebFetch/);
    expect(s.cwd).toEqual([]);
    expect(Object.keys(s.mcp)).toEqual(["snapshot"]);
    expect(s.env.filter((n: string) => /TOKEN|KEY|SECRET/.test(n))).toEqual([]);
    expect(JSON.stringify(s)).not.toContain(repo.dir);
    expect(report.usage).toMatchObject({
      client: "claude-code",
      input: 10,
      output: 5,
      completeness: "complete",
    });
  });

  test("a client that has any other tool, or does not say, is not believed", async () => {
    for (const tools of [
      [
        "mcp__snapshot__list_files",
        "mcp__snapshot__read_file",
        "mcp__snapshot__search_text",
        "Bash",
      ],
      ["mcp__snapshot__read_file"],
    ]) {
      repo = repository();
      fakeClaude(repo, `answer({ findings: [${JSON.stringify(FINDING)}] });`, tools);
      const { check, report, run } = await deep(repo);
      expect([check?.state, check?.reasonCode, agentFindings(report), run.state]).toEqual([
        "failed",
        "ISOLATION_UNVERIFIED",
        [],
        "incomplete",
      ]);
      repo.dispose();
    }
    expect(onlyBrokerTools("no init message")).toBe(false);
  });

  test("the reader answers only for the snapshot: no secret file, other path, link or write", async () => {
    repo = repository({
      ...HEALTHY,
      ".env": `TOKEN=${CANARY}\n`,
      "src/token.ts": `export const t = "${CANARY}";\n`,
    });
    const log = fakeClaude(
      repo,
      `const seen = {}; for (const p of [".env", "../dispatch.json", "/etc/passwd", ".git/config", "src/token.ts"]) seen[p] = await call("read_file", { path: p });
       seen.list = await call("list_files", {}); seen.search = await call("search_text", { query: "ghp_" }); seen.write = await call("write_file", { path: "x", content: "y" });
       appendFileSync(${JSON.stringify(path.join(repo.root, "seen.json"))}, JSON.stringify(seen)); answer({ findings: [] });`,
    );
    const { check } = await deep(repo);
    expect(existsSync(log) && check?.state).toBe("pass");
    const seen = JSON.parse(readFileSync(path.join(repo.root, "seen.json"), "utf8"));
    for (const p of [".env", "../dispatch.json", "/etc/passwd", ".git/config", "write"])
      expect(seen[p]).toStartWith("ERROR");
    expect(seen["src/token.ts"]).toContain("[redacted]");
    expect(seen.list).not.toContain(".env");
    expect(JSON.stringify(seen)).not.toContain(CANARY);
  });

  test("the broker refuses a link planted in its directory and stops at its limit", () => {
    repo = repository();
    symlinkSync("/etc/hosts", path.join(repo.dir, "hosts.txt"));
    const b = createBroker(repo.dir);
    const call = (name: string, args: unknown) =>
      (
        b.handle({ id: 1, method: "tools/call", params: { name, arguments: args } }) as {
          result: { isError?: boolean; content: { text: string }[] };
        }
      ).result;
    expect(call("read_file", { path: "hosts.txt" }).isError).toBe(true);
    expect(
      call("read_file", { path: "docs/guide.md", startLine: 3, endLine: 3 }).content[0]?.text,
    ).toBe("3\t## Sizes\n… the file has 6 lines");
    let last = call("list_files", {});
    for (let i = 0; i < 400; i++) last = call("list_files", { prefix: "docs" });
    expect(last.content[0]?.text).toContain("limit");
    expect(b.handle({ method: "notifications/initialized" })).toBeNull();
  });
});

const PEM = ["-----BEGIN RSA PRIVATE", "KEY-----"].join(" ");
const BODY = "MIIEowIBAAKCAQEAuGk3bodyOfAKey0123456789";
const KEYED = `// size\nexport const key = \`${PEM}\n${BODY}\n${PEM.replace("BEGIN", "END")}\`;\nexport const url = "${["postgres://app", "hunter2hunter2@db/x"].join(":")}";\nexport const plain = "kept";\n`;

describe("credentials inside a text file (review 1)", () => {
  test("a key's body and a URL's password never reach the agent, and the lines keep their numbers", () => {
    repo = repository({ "src/key.ts": KEYED });
    const read = (args: object) =>
      (
        createBroker(repo.dir).handle({
          id: 1,
          method: "tools/call",
          params: { name: "read_file", arguments: { path: "src/key.ts", ...args } },
        }) as { result: { content: { text: string }[] } }
      ).result.content[0]?.text ?? "";
    // The body alone, without the marker that gives it away.
    for (const text of [read({}), read({ startLine: 3, endLine: 3 })])
      expect(text).not.toContain(BODY);
    expect(read({})).not.toContain("hunter2");
    expect(read({})).toContain('6\texport const plain = "kept";');
  });

  test("a claim that cites them is dropped, and no line of such a file is quoted in a report", async () => {
    repo = repository({ ...HEALTHY, "src/key.ts": KEYED });
    const cite = (startLine: number, quote: string, subject: string) => ({
      ...FINDING,
      subject,
      evidence: [{ path: "src/key.ts", startLine, endLine: startLine, quote }],
    });
    const claims = [cite(3, BODY, "body"), cite(6, 'export const plain = "kept";', "plain")];
    fakeClaude(repo, `answer({ findings: ${JSON.stringify(claims)} });`);
    const { report } = await deep(repo);
    expect(JSON.stringify(report)).not.toContain(BODY);
    expect(report.rejected).toEqual({ CONTAINS_SECRET: 1 });
    expect(report.evidence.find((e) => e.path === "src/key.ts")).toMatchObject({ redacted: true });
    expect(report.evidence.find((e) => e.path === "src/key.ts")?.excerpt).toBeUndefined();
  });
});

describe("claims", () => {
  test("a false path, line, quote or scope, an injection's report and a repeat are dropped and counted", async () => {
    repo = repository();
    const e = FINDING.evidence[0];
    const with_ = (evidence: unknown, over = {}) => ({ ...FINDING, ...over, evidence: [evidence] });
    const claims = [
      FINDING,
      FINDING,
      with_({ ...e, path: "docs/none.md" }),
      with_({ ...e, path: "../../etc/passwd" }),
      with_({ ...e, startLine: 900, endLine: 901 }),
      with_({ ...e, quote: "Sizes may be negative numbers." }),
      with_({ ...e, quote: "Size" }),
      with_(e, { scope: "security" }),
      with_(e, { subject: "s2", title: `leaks ${CANARY}` }),
      { ...FINDING, evidence: [] },
      { ...FINDING, approve: true },
    ];
    fakeClaude(repo, `answer({ findings: ${JSON.stringify(claims)} });`);
    const { report } = await deep(repo);
    // The client's output is masked before it is read, so a claim cannot carry a credential in.
    expect(JSON.stringify(report)).not.toContain(CANARY);
    expect(agentFindings(report).map((f) => (f as unknown as { title: string }).title)).toEqual([
      FINDING.title,
      "leaks [redacted]",
    ]);
    expect(report.rejected).toEqual({
      DUPLICATE: 1,
      PATH_UNKNOWN: 2,
      RANGE_INVALID: 1,
      QUOTE_MISMATCH: 1,
      QUOTE_TOO_SHORT: 1,
      SCOPE_NOT_REQUESTED: 1,
      EVIDENCE_MISSING: 1,
      SCHEMA_INVALID: 1,
    });
  });

  test("a high-risk claim is confirmed only by the second session; refuted ones go, the rest stay unverified", async () => {
    repo = repository();
    const high = (subject: string) => ({ ...FINDING, severity: "high", subject, title: subject });
    fakeClaude(
      repo,
      `if (review) answer({ verdicts: [{ index: 0, verdict: "confirmed" }, { index: 1, verdict: "refuted" }, { index: 2, verdict: "unsure" }] }); else answer({ findings: ${JSON.stringify(["one", "two", "three", "four"].map(high))} });`,
    );
    const { audits, run, report } = await deep(repo);
    const by = Object.fromEntries(
      agentFindings(report).map((f) => [
        (f as unknown as { title: string }).title,
        (f as unknown as { assurance: string }).assurance,
      ]),
    );
    expect(by).toEqual({ one: "confirmed", three: "unverified", four: "unverified" });
    expect(report.rejected).toEqual({ REFUTED_BY_REVIEW: 1 });
    // An unverified claim is not turned into work.
    const { draftRemediation } = await import("../src/audit/remediation.ts");
    const f = report.findings.find((x) => x.assurance === "unverified")?.fingerprint as string;
    expect(() => draftRemediation(report, [f])).toThrow("unverified");
    // Another run that no longer mentions a claim has not resolved it.
    const { compareReports } = await import("../src/audit/contracts.ts");
    const later = { ...report, findings: [], evidence: [] };
    expect(compareReports(report, later).unknown.length).toBe(3);
    expect((await audits.status(run.runId)).state).toBe("completed");
  });

  test("an answer of the wrong shape, a crash and no answer end the check, not the audit", async () => {
    for (const [body, reason] of [
      ["answer({ all: 'good' });", "AGENT_OUTPUT_INVALID"],
      ["process.exit(3);", "AGENT_FAILED"],
      ["server.kill(); process.exit(0);", "AGENT_OUTPUT_INVALID"],
    ] as const) {
      repo = repository();
      fakeClaude(repo, body);
      const { check, run } = await deep(repo);
      expect([check?.state, check?.reasonCode, run.state]).toEqual([
        "failed",
        reason,
        "incomplete",
      ]);
      expect(run.checks[0]?.state).toBe("pass");
      repo.dispose();
    }
  });
});

describe("when an agent may start", () => {
  test("only on purpose: a plan starts nothing and a run without --execute is refused", async () => {
    repo = repository();
    const log = fakeClaude(repo, "answer({ findings: [] });");
    await expect(deep(repo, { execute: false })).rejects.toMatchObject({
      code: "authorization-required",
    });
    expect(existsSync(log)).toBe(false);
  });

  test("without a configured, isolatable client the deterministic checks stand alone", async () => {
    repo = repository();
    fakeClaude(repo, "answer({ findings: [] });");
    const none = path.join(repo.root, "none.json");
    const cases: [string, string][] = [
      [none, "AGENT_NOT_CONFIGURED"],
      [allowAgent(repo, { repositories: {} }), "AGENT_NOT_CONFIGURED"],
    ];
    for (const [config, reason] of cases) {
      const { plan, check, run } = await deep(repo, { config, execute: false });
      expect([
        plan.isolation,
        check?.state,
        check?.reasonCode,
        run.state,
        run.checks[0]?.state,
      ]).toEqual(["unavailable", "not-checked", reason, "incomplete", "pass"]);
    }
    const codex = await deep(repo, {
      config: allowAgent(repo, { agents: { allowed: ["codex"], default: "codex" } }),
      execute: false,
    });
    expect(codex.check?.reasonCode).toBe("ISOLATION_UNAVAILABLE");
  });

  test("a model outside the owner's list is refused before a plan is recorded", async () => {
    repo = repository();
    fakeClaude(repo, "answer({ findings: [] });");
    const audits = await openAudits(repo.rt(), { configFile: allowAgent(repo) });
    await expect(audits.plan({ mode: "deep", model: "model-z" })).rejects.toMatchObject({
      code: "policy-denied",
    });
    expect((await audits.plan({ mode: "deep", model: "model-b", effort: "low" })).agent).toEqual({
      client: "claude-code",
      model: "model-b",
      effort: "low",
    });
  });

  test("cancelling ends the agent's process", async () => {
    repo = repository();
    const log = fakeClaude(repo, "await new Promise(() => setInterval(() => {}, 1000));");
    const audits = await openAudits(repo.rt(), { configFile: allowAgent(repo) });
    const plan = await audits.plan({ mode: "deep", scopes: ["documentation"] });
    const running = audits.run({ planId: plan.id, execute: true });
    while (!existsSync(log)) await new Promise((r) => setTimeout(r, 20));
    await audits.cancel(audits.store.runIds()[0] as string);
    const run = await running;
    expect([run.state, run.checks.at(-1)?.state]).toEqual(["cancelled", "cancelled"]);
  });
});
