import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installProblems } from "../../benchmarks/experiments/repository-001/arms.ts";
import { AuthorizationRefusal, type RepositoryAuthorization, signAuthorization } from "../../benchmarks/experiments/repository-001/authorization.ts";
import { authorizationTemplate, live } from "../../benchmarks/experiments/repository-001/runner.ts";
import { git } from "../../benchmarks/experiments/repository-001/world.ts";

// The live path with a scripted stand-in for the client: no model, no network. It proves the
// refusals, where outputs go, what a record holds, and that a stage never runs past its plan.

let scratch: string;
let source: string;
let planFile: string;
const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const priv = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function fakeClient(mode: "ok" | "apikey" | "mcpfail" = "ok"): string {
  const dir = mkdtempSync(path.join(scratch, `fake-${mode}-`));
  const file = path.join(dir, "claude");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
const mode = ${JSON.stringify(mode)};
let input = ""; process.stdin.on("data", (d) => (input += d)); process.stdin.on("end", () => {
  if (!input) { console.error("Error: Input must be provided either through stdin or as a prompt argument when using --print"); process.exit(1); }
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  const mcp = a.includes("--mcp-config") && require("fs").readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8").includes("comforge");
  out({ type: "system", subtype: "init", apiKeySource: mode === "apikey" ? "ANTHROPIC_API_KEY" : "none", claude_code_version: "2.1.276", permissionMode: "dontAsk", tools: a[a.indexOf("--tools") + 1].split(",").concat(mcp ? ["mcp__comforge__comforge_knowledge_search"] : []), mcp_servers: mcp ? [{ name: "comforge", status: mode === "mcpfail" ? "failed" : "connected" }] : [], skills: [], model: a[a.indexOf("--model") + 1] });
  out({ type: "assistant", message: { id: "m1", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 }, content: [{ type: "text", text: "answer" }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 10, total_cost_usd: 0.01, session_id: "s", result: "The guard is 160 (src/guard.ts:1). PROMPT-LEN " + input.length, usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 } });
});
`,
  );
  chmodSync(file, 0o755);
  return file;
}

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "repo001-live-"));
  source = path.join(scratch, "source");
  mkdirSync(path.join(source, "src"), { recursive: true });
  git(source, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(source, "src", "guard.ts"), "export const guard = 160;\n");
  writeFileSync(path.join(source, "CLAUDE.md"), "Run agent:start first.\n");
  mkdirSync(path.join(source, "docs"), { recursive: true });
  writeFileSync(path.join(source, "docs", "guard.md"), "# Guard\n\nWhat is the guard value? The guard is 160, set in src/guard.ts.\n");
  git(source, ["add", "-A"]);
  git(source, ["commit", "-q", "-m", "init"]);
  const commit = git(source, ["rev-parse", "HEAD"]);
  const task = (id: string) => ({ id, question: `Question ${id}: what is the guard value? Cite it.` });
  planFile = path.join(scratch, "plan.json");
  writeFileSync(
    planFile,
    JSON.stringify({
      schema: "repository-001-plan/v1",
      id: "demo-001",
      repository: "demo",
      commit,
      exclude: [],
      instructionFiles: ["CLAUDE.md"],
      instructions: "Neutral domain guidance for this repository, long enough.",
      answerFormat: "Answer in Markdown and cite path:line.",
      tasks: [task("R1")],
      smoke: { task: task("S1"), arms: ["A", "B"] },
      order: ["A", "B", "C", "D"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
      limits: { wallMsPerSession: 60_000, inactivityMs: 30_000, softMaxTurns: 20, softMaxContextTokens: null },
    }),
  );
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const authorization = (over: Partial<RepositoryAuthorization> = {}, stage: "smoke" | "comparative" = "smoke") =>
  JSON.stringify(signAuthorization({ ...authorizationTemplate({ planFile, stage, model: "claude-sonnet-5-5", clientVersion: "2.1.276" }), ...over }, priv));
const opts = (out: string, text: string, bin = fakeClient(), stage: "smoke" | "comparative" = "smoke") => ({
  planFile,
  source,
  stage,
  model: "claude-sonnet-5-5",
  authorizationText: text,
  publicKeyPem: pub,
  out,
  claudeBin: bin,
  isolate: false,
});

describe.skipIf(installProblems().length > 0)("repository-001 live, scripted client", () => {
  test("a smoke stage records each run privately and never runs a completed run again", async () => {
    const out = path.join(scratch, "private-smoke");
    const r = await live(opts(out, authorization()));
    expect(r).toMatchObject({ completed: 2, halted: null });
    expect((statSync(out).mode & 0o777).toString(8)).toBe("700");
    const record = JSON.parse(readFileSync(path.join(out, "results", "smoke-b.json"), "utf8"));
    expect(record).toMatchObject({ schema: "repository-001-run/v1", task: "S1", arm: "B", completed: true, boundary: { ok: true } });
    expect(record.interfaceNote).toContain("`comforge` command");
    expect(record.usage.basis).toBe("result-lines");
    expect(readFileSync(path.join(out, "answers", "smoke-a.md"), "utf8")).toContain("src/guard.ts:1");
    // The trace is sanitized: no source path, no output path.
    const trace = readFileSync(path.join(out, record.trace.file), "utf8");
    expect(trace).not.toContain(source);
    expect((await live(opts(out, authorization()))).completed).toBe(0);
  }, 120_000);

  test("refuses a changed plan, another model, a foreign signature and outputs inside the repository", async () => {
    const out = path.join(scratch, "private-refusals");
    const other = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const cases: [string, ReturnType<typeof opts>][] = [
      ["plan-mismatch", opts(out, authorization({ planDigest: "0".repeat(64) }))],
      ["model-mismatch", { ...opts(out, authorization()), model: "claude-opus-5-5" }],
      ["invalid-signature", opts(out, JSON.stringify(signAuthorization(JSON.parse(authorization()).authorization, other)))],
      ["output-location", opts(path.join(source, "out"), authorization())],
      ["residuals-not-accepted", opts(out, authorization({ acceptedResiduals: [] }))],
      ["run-count", opts(out, authorization({ maxRuns: 9 }))],
    ];
    for (const [code, o] of cases) {
      const err = await live(o).catch((e) => e);
      expect(err).toBeInstanceOf(AuthorizationRefusal);
      expect((err as AuthorizationRefusal).code).toBe(code);
    }
    expect(existsSync(path.join(source, "out"))).toBe(false);
  }, 60_000);

  test("the comparative stage needs the embedding authorization and key for arm D", async () => {
    const out = path.join(scratch, "private-d");
    const noEmbedding = await live(opts(out, authorization({ embedding: null }, "comparative"), fakeClient(), "comparative")).catch((e) => e);
    expect((noEmbedding as AuthorizationRefusal).code).toBe("embedding");
    const noKey = await live(opts(out, authorization({}, "comparative"), fakeClient(), "comparative")).catch((e) => e);
    expect((noKey as AuthorizationRefusal).code).toBe("embedding-credential");
  }, 60_000);

  test("a non-subscription login stops the stage before anything is recorded", async () => {
    const out = path.join(scratch, "private-apikey");
    const r = await live(opts(out, authorization(), fakeClient("apikey")));
    expect(r.halted?.reason).toContain("api-key-source");
    expect(readdirSync(path.join(out, "results"))).toEqual([]);
  }, 60_000);
});
