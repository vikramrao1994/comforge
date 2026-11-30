import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installProblems, installSkills, pinnedSkills } from "../../benchmarks/experiments/repository-001/arms.ts";
import { signAuthorization } from "../../benchmarks/experiments/repository-001/authorization.ts";
import { PlanSchema } from "../../benchmarks/experiments/repository-001/plan.ts";
import { authorizationTemplate, live } from "../../benchmarks/experiments/repository-001/runner.ts";
import { buildSmokeFixture } from "../../benchmarks/experiments/repository-001/smokeFixture.ts";
import { git } from "../../benchmarks/experiments/repository-001/world.ts";

// The guided arm (E): C's server plus the pinned CLI's skills as project skills of the run's
// checkout, with the same client tools in every arm. A scripted client stands in for the model.

const SKILLS = ["comforge-history", "comforge-handover", "comforge-task-routing"];
let scratch: string;
let source: string;
let commit: string;
const keys = generateKeyPairSync("ed25519");
const pub = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const priv = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const task = (id: string) => ({ id, question: `Question ${id}: what is the guard value? Cite it.` });
const basePlan = (over: Record<string, unknown> = {}) => ({
  schema: "repository-001-plan/v1",
  id: "guided-demo-001",
  repository: "demo",
  commit,
  exclude: [],
  instructionFiles: ["CLAUDE.md"],
  instructions: "Neutral domain guidance for this repository, long enough.",
  answerFormat: "Answer in Markdown and cite path:line.",
  tasks: [task("R1")],
  arms: ["A", "C", "E"],
  clientTools: ["ToolSearch", "Skill"],
  skills: SKILLS,
  smoke: { task: task("S1"), arms: ["C", "E"] },
  order: ["A", "C", "E"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
  limits: { wallMsPerSession: 60_000, inactivityMs: 30_000, softMaxTurns: 20, softMaxContextTokens: null },
  ...over,
});

/** Reports, like the real client, the tools it was given and the project skills it found. */
function fakeClient(): string {
  const dir = mkdtempSync(path.join(scratch, "fake-"));
  const file = path.join(dir, "claude");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("fs"), p = require("path");
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
let input = ""; process.stdin.on("data", (d) => (input += d)); process.stdin.on("end", () => {
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  const skillsDir = p.join(process.cwd(), ".claude", "skills");
  const skills = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).sort() : [];
  const mcp = fs.readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8").includes("comforge");
  const settings = JSON.parse(fs.readFileSync(a[a.indexOf("--settings") + 1], "utf8"));
  out({ type: "system", subtype: "init", apiKeySource: "none", claude_code_version: "2.1.276", permissionMode: "dontAsk",
    tools: a[a.indexOf("--tools") + 1].split(",").concat(mcp ? ["mcp__comforge__comforge_context"] : []),
    mcp_servers: mcp ? [{ name: "comforge", status: "connected" }] : [], skills, slash_commands: skills, model: "m" });
  out({ type: "assistant", message: { id: "m1", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 }, content: [{ type: "text", text: "answer" }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 10, total_cost_usd: 0.01, session_id: "s",
    result: "The guard is 160 (src/guard.ts:1). allow=" + settings.permissions.allow.join(","),
    usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 } });
});
`,
  );
  chmodSync(file, 0o755);
  return file;
}

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "repo001-guided-"));
  source = path.join(scratch, "source");
  mkdirSync(path.join(source, "src"), { recursive: true });
  git(source, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(source, "src", "guard.ts"), "export const guard = 160;\n");
  writeFileSync(path.join(source, "CLAUDE.md"), "Run agent:start first.\n");
  git(source, ["add", "-A"]);
  git(source, ["commit", "-q", "-m", "init"]);
  commit = git(source, ["rev-parse", "HEAD"]);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("repository-001 plan arms", () => {
  test("an existing plan without arms still means A–D, with no extra tools or skills", () => {
    const {
      arms: _a,
      clientTools: _t,
      skills: _s,
      ...legacy
    } = basePlan({
      smoke: { task: task("S1"), arms: ["A", "B"] },
      order: ["A", "B", "C", "D"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
    });
    const plan = PlanSchema.parse(legacy);
    expect(plan.arms).toEqual(["A", "B", "C", "D"]);
    expect(plan.clientTools).toEqual([]);
    expect(plan.skills).toEqual([]);
  });

  test("refuses skills without arm E, arm E without the Skill tool, and a run outside the arms", () => {
    const issues = (over: Record<string, unknown>) => (PlanSchema.safeParse(basePlan(over)).error?.issues ?? []).map((i) => i.message);
    expect(issues({})).toEqual([]);
    expect(issues({ clientTools: ["ToolSearch"] })).toContain("arm E needs the Skill client tool");
    expect(
      issues({
        arms: ["A", "C"],
        smoke: { task: task("S1"), arms: ["C"] },
        order: ["A", "C"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
      }),
    ).toContain("skills are named exactly when arm E is planned");
    expect(issues({ smoke: { task: task("S1"), arms: ["B"] } })).toContain("arm B is not among the plan's arms");
  });
});

describe.skipIf(installProblems().length > 0)("repository-001 guided arm", () => {
  test("installs exactly the named pinned skills, leaving the checkout's status clean", async () => {
    const repo = path.join(scratch, "install");
    git(scratch, ["clone", "-q", source, repo]);
    const installed = await installSkills(repo, SKILLS);
    const shipped = await pinnedSkills();
    expect(installed.map((s) => s.name)).toEqual(SKILLS);
    for (const s of installed)
      expect(readFileSync(path.join(repo, ".claude", "skills", s.name, "SKILL.md"), "utf8")).toBe(shipped.find((x) => x.name === s.name)?.text as string);
    // The pinned CLI ships more than the three: only the named ones are written.
    expect(shipped.length).toBeGreaterThan(SKILLS.length);
    expect(existsSync(path.join(repo, ".claude", "skills", "comforge-delivery"))).toBe(false);
    expect(git(repo, ["status", "--porcelain"])).toBe("");
    await expect(installSkills(repo, ["no-such-skill"])).rejects.toThrow("not shipped");
  });

  test("a smoke stage runs C and E alike except for the skills, and records what the client reported", async () => {
    const planFile = path.join(scratch, "plan.json");
    writeFileSync(planFile, JSON.stringify(basePlan()));
    const text = JSON.stringify(
      signAuthorization(authorizationTemplate({ planFile, stage: "smoke", model: "claude-sonnet-5-5", clientVersion: "2.1.276" }), priv),
    );
    const out = path.join(scratch, "private-guided");
    const r = await live({
      planFile,
      source,
      stage: "smoke",
      model: "claude-sonnet-5-5",
      authorizationText: text,
      publicKeyPem: pub,
      out,
      claudeBin: fakeClient(),
      isolate: false,
    });
    expect(r).toMatchObject({ completed: 2, halted: null });
    const c = JSON.parse(readFileSync(path.join(out, "results", "smoke-c.json"), "utf8"));
    const e = JSON.parse(readFileSync(path.join(out, "results", "smoke-e.json"), "utf8"));
    expect(c.skills).toEqual([]);
    expect(e.skills.map((s: { name: string }) => s.name)).toEqual(SKILLS);
    expect(c.startup.skills).toEqual([]);
    expect(e.startup.skills).toEqual([...SKILLS].sort());
    for (const rec of [c, e]) {
      expect(rec.startup.tools).toEqual(expect.arrayContaining(["ToolSearch", "Skill"]));
      expect(rec.startup.mcpServers).toEqual([{ name: "comforge", status: "connected" }]);
    }
    expect(c.interfaceNote).toBe(e.interfaceNote);
    // Both arms allow the same client tools.
    for (const id of ["smoke-c", "smoke-e"]) expect(readFileSync(path.join(out, "answers", `${id}.md`), "utf8")).toContain("ToolSearch,Skill");
  }, 120_000);
});

test("the smoke fixture is the same commit on every build", () => {
  const a = buildSmokeFixture(path.join(scratch, "fixture-a"));
  const b = buildSmokeFixture(path.join(scratch, "fixture-b"));
  expect(a).toEqual(b);
  expect(a.commit).toBe("d0a2d18ba0c18ffb3d4a3eb6c588d3b20e82417d");
});
