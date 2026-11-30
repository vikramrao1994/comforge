import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installProblems, installTreatment, pinnedSkills } from "../../benchmarks/experiments/repository-001/arms.ts";
import { signAuthorization } from "../../benchmarks/experiments/repository-001/authorization.ts";
import { PlanSchema, stageRuns } from "../../benchmarks/experiments/repository-001/plan.ts";
import { authorizationTemplate, autoloadProblems, initProblem, live, preflight } from "../../benchmarks/experiments/repository-001/runner.ts";
import { buildSmokeFixture } from "../../benchmarks/experiments/repository-001/smokeFixture.ts";
import { git } from "../../benchmarks/experiments/repository-001/world.ts";

// The guided arm (E) and the controls around it: C's server plus the pinned CLI's skills and the
// plan's guidance; fail-closed readiness gates; a contaminated source whose tracked Comforge
// assets must not load in any arm; and the init check. A scripted client stands in for the model.

const SKILLS = ["comforge-history", "comforge-handover", "comforge-task-routing"];
const GUIDANCE = "Read-only questions, by intent: history through comforge_knowledge_search.";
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
  exclude: [".claude", ".mcp.json", "docs/CLAUDE.md"],
  instructionFiles: ["CLAUDE.md", "AGENTS.md"],
  instructions: "Neutral domain guidance for this repository, long enough.",
  answerFormat: "Answer in Markdown and cite path:line.",
  tasks: [task("R1")],
  arms: ["A", "C", "E"],
  clientTools: ["ToolSearch", "Skill"],
  skills: SKILLS,
  guidance: GUIDANCE,
  smoke: { task: task("S1"), arms: ["C", "E"] },
  order: ["A", "C", "E"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
  limits: { wallMsPerSession: 60_000, inactivityMs: 30_000, softMaxTurns: 20, softMaxContextTokens: null },
  ...over,
});
const writePlan = (name: string, plan: unknown) => {
  const f = path.join(scratch, name);
  writeFileSync(f, JSON.stringify(plan));
  return f;
};

/** Reports, like the real client, the tools it was given and the project skills it found. */
function fakeClient(mode: "ok" | "leak" | "nostart" = "ok"): string {
  const dir = mkdtempSync(path.join(scratch, "fake-"));
  const file = path.join(dir, "claude");
  writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("fs"), p = require("path");
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("2.1.276 (Claude Code)"); process.exit(0); }
if (a[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
if (${JSON.stringify(mode)} === "nostart") { console.error("EPERM: operation not permitted, open '/tmp/claude-501'"); process.exit(1); }
let input = ""; process.stdin.on("data", (d) => (input += d)); process.stdin.on("end", () => {
  if (!input) { console.error("Error: Input must be provided either through stdin or as a prompt argument when using --print"); process.exit(1); }
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  const skillsDir = p.join(process.cwd(), ".claude", "skills");
  const skills = (fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : []).concat(${JSON.stringify(mode)} === "leak" ? ["comforge-history"] : []);
  const mcp = fs.readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8").includes("comforge");
  const settings = JSON.parse(fs.readFileSync(a[a.indexOf("--settings") + 1], "utf8"));
  out({ type: "system", subtype: "init", apiKeySource: "none", claude_code_version: "2.1.276", permissionMode: "dontAsk",
    tools: a[a.indexOf("--tools") + 1].split(",").concat(mcp ? ["mcp__comforge__comforge_context"] : []),
    mcp_servers: mcp ? [{ name: "comforge", status: "connected" }] : [], skills: [...new Set(skills)].sort(), model: a[a.indexOf("--model") + 1] });
  out({ type: "assistant", message: { id: "m1", usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 }, content: [{ type: "text", text: "answer" }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 10, total_cost_usd: 0.01, session_id: "s",
    result: "The guard is 160 (src/guard.ts:1). guidance=" + fs.existsSync(p.join(process.cwd(), ".claude", "CLAUDE.md")) + " allow=" + settings.permissions.allow.join(","),
    usage: { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 40 } });
});
`,
  );
  chmodSync(file, 0o755);
  return file;
}

const signed = (planFile: string, stage: "smoke" | "comparative" = "smoke") =>
  JSON.stringify(signAuthorization(authorizationTemplate({ planFile, stage, model: "claude-sonnet-5-5", clientVersion: "2.1.276" }), priv));
const runLive = (planFile: string, out: string, bin = fakeClient(), stage: "smoke" | "comparative" = "smoke") =>
  live({
    planFile,
    source,
    stage,
    model: "claude-sonnet-5-5",
    authorizationText: signed(planFile, stage),
    publicKeyPem: pub,
    out,
    claudeBin: bin,
    isolate: false,
  });

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "repo001-guided-"));
  // A source like a real consumer's: tracked Comforge skills, settings, an MCP server entry and
  // instructions that mention Comforge, at the root and nested.
  source = path.join(scratch, "source");
  const w = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    writeFileSync(path.join(source, rel), text);
  };
  mkdirSync(source);
  git(source, ["init", "-q", "-b", "main"]);
  w("src/guard.ts", "export const guard = 160;\n");
  w("docs/guard.md", "# Guard\n\nWhat is the guard value? The guard is 160, set in src/guard.ts.\n");
  w("CLAUDE.md", "Use comforge context before every task.\n");
  w("AGENTS.md", "Agents: run comforge status.\n");
  w("docs/CLAUDE.md", "Docs agents: comforge knowledge search first.\n");
  w(".claude/skills/comforge-history/SKILL.md", "---\nname: comforge-history\ndescription: tracked copy\n---\n");
  w(".claude/settings.json", '{"hooks":{}}\n');
  w(".mcp.json", '{"mcpServers":{"comforge":{"command":"x"}}}\n');
  git(source, ["add", "-A"]);
  git(source, ["commit", "-q", "-m", "init"]);
  commit = git(source, ["rev-parse", "HEAD"]);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("repository-001 plan arms", () => {
  test("a historical plan without the new fields keeps its meaning: A–D, no tools, skills or expectations", () => {
    const {
      arms: _a,
      clientTools: _t,
      skills: _s,
      guidance: _g,
      ...legacy
    } = basePlan({
      smoke: { task: task("S1"), arms: ["A", "B"] },
      order: ["A", "B", "C", "D"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
    });
    const plan = PlanSchema.parse(legacy);
    expect(plan.arms).toEqual(["A", "B", "C", "D"]);
    expect(plan.clientTools).toEqual([]);
    expect(plan.skills).toEqual([]);
    expect(plan.denyRead).toEqual([]);
    expect(plan.expect).toBeUndefined();
    expect(stageRuns(plan, "comparative").map((r) => `${r.runId}:${r.arm}`)).toEqual(["r1-a:A", "r1-b:B", "r1-c:C", "r1-d:D"]);
  });

  test("refuses inconsistent arms, skills, guidance and expectations", () => {
    const issues = (over: Record<string, unknown>) => (PlanSchema.safeParse(basePlan(over)).error?.issues ?? []).map((i) => i.message);
    expect(issues({})).toEqual([]);
    expect(issues({ clientTools: ["ToolSearch"] })).toContain("arm E needs the Skill client tool");
    expect(
      issues({
        arms: ["A", "C"],
        guidance: undefined,
        smoke: { task: task("S1"), arms: ["C"] },
        order: ["A", "C"].map((arm) => ({ runId: `r1-${arm.toLowerCase()}`, task: "R1", arm })),
      }),
    ).toContain("skills are named exactly when arm E is planned");
    expect(issues({ smoke: { task: task("S1"), arms: ["B"] } })).toContain("arm B is not among the plan's arms");
    expect(
      issues({
        expect: { harnessTree: "0".repeat(40), clientVersion: "2.1.276", skills: [], prepared: {} },
      }),
    ).toEqual(
      expect.arrayContaining([
        "expect.mcp is set exactly when an MCP arm is planned",
        "expect.skills must name the plan's skills in order",
        "expect.prepared has no entry for R1",
      ]),
    );
  });
});

describe("startup check", () => {
  const e = {
    model: "claude-sonnet-5-5",
    clientVersion: "2.1.276",
    mcp: true,
    tools: ["Bash", "Read", "Glob", "Grep", "ToolSearch", "Skill"],
    mcpTools: ["comforge_context"],
    forbiddenTools: ["comforge_issue"],
    comforgeSkills: [] as string[],
    clientSkills: ["debug"],
  };
  const init = {
    model: "claude-sonnet-5-5",
    claude_code_version: "2.1.276",
    permissionMode: "dontAsk",
    mcp_servers: [{ name: "comforge", status: "connected" }],
    tools: ["Bash", "Read", "Glob", "Grep", "ToolSearch", "Skill", "mcp__comforge__comforge_context"],
    skills: ["debug"],
  };
  test("accepts exactly the preregistered startup", () => {
    expect(initProblem(init, e)).toBeNull();
    expect(initProblem({ ...init, skills: ["debug", ...SKILLS] }, { ...e, comforgeSkills: SKILLS })).toBeNull();
  });
  test("rejects every kind of mismatch", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ model: "claude-opus-5-5" }, "model"],
      [{ claude_code_version: "2.1.300" }, "client"],
      [{ permissionMode: "default" }, "permission mode"],
      [{ mcp_servers: [{ name: "comforge", status: "failed" }] }, "MCP servers"],
      [{ tools: [...init.tools, "WebFetch"] }, "tools"],
      [{ tools: [...init.tools, "mcp__comforge__comforge_issue"] }, "forbidden"],
      [{ skills: ["debug", "comforge-history"] }, "Comforge skills"],
      [{ skills: ["debug", "extra"] }, "other skills"],
    ];
    for (const [over, word] of cases) expect(initProblem({ ...init, ...over }, e)).toContain(word);
  });
});

describe.skipIf(installProblems().length > 0)("repository-001 guided arm", () => {
  test("installs exactly the named pinned skills and the guidance, adding nothing visible to git", async () => {
    const repo = path.join(scratch, "install");
    git(scratch, ["clone", "-q", source, repo]);
    rmSync(path.join(repo, ".claude"), { recursive: true });
    const t = await installTreatment(repo, SKILLS, GUIDANCE);
    const shipped = await pinnedSkills();
    expect(t.skills.map((s) => s.name)).toEqual(SKILLS);
    for (const s of t.skills)
      expect(readFileSync(path.join(repo, ".claude", "skills", s.name, "SKILL.md"), "utf8")).toBe(shipped.find((x) => x.name === s.name)?.text as string);
    expect(readFileSync(path.join(repo, ".claude", "CLAUDE.md"), "utf8")).toBe(GUIDANCE);
    expect(t.guidanceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readdirSync(path.join(repo, ".claude", "skills")).sort()).toEqual([...SKILLS].sort());
    // Only the clone's own tracked deletion of .claude shows; the treatment itself is invisible.
    expect(git(repo, ["status", "--porcelain", "--untracked-files=all"]).includes("??")).toBe(false);
  });

  test("refuses an existing .claude, a symlinked exclude file, and unknown or unsafe names", async () => {
    const tracked = path.join(scratch, "tracked");
    git(scratch, ["clone", "-q", source, tracked]);
    await expect(installTreatment(tracked, SKILLS)).rejects.toThrow("already has .claude");
    const linked = path.join(scratch, "linked");
    git(scratch, ["clone", "-q", source, linked]);
    rmSync(path.join(linked, ".claude"), { recursive: true });
    rmSync(path.join(linked, ".git", "info", "exclude"), { force: true });
    symlinkSync("/dev/null", path.join(linked, ".git", "info", "exclude"));
    await expect(installTreatment(linked, SKILLS)).rejects.toThrow("symlink");
    const clean = path.join(scratch, "names");
    git(scratch, ["clone", "-q", source, clean]);
    rmSync(path.join(clean, ".claude"), { recursive: true });
    await expect(installTreatment(clean, ["no-such-skill"])).rejects.toThrow("not shipped");
    await expect(installTreatment(clean, ["../escape"])).rejects.toThrow("unsafe");
    expect(existsSync(path.join(clean, ".claude"))).toBe(false);
  });

  test("tracked Comforge assets fail preflight unless excluded; history keeps them readable for every arm", async () => {
    const leaky = await preflight({
      planFile: writePlan("leaky.json", basePlan({ exclude: [], instructionFiles: ["CLAUDE.md"] })),
      source,
    });
    expect(leaky.ok).toBe(false);
    const autoload = leaky.failed
      .filter((g) => g.gate === "no-client-loaded-assets")
      .map((g) => g.detail)
      .join(" ");
    for (const f of [".claude/settings.json", ".claude/skills/comforge-history/SKILL.md", ".mcp.json", "AGENTS.md", "docs/CLAUDE.md"])
      expect(autoload).toContain(f);
    const clean = await preflight({ planFile: writePlan("clean.json", basePlan()), source });
    expect(clean.failed).toEqual([]);
    expect(clean.ok).toBe(true);
    const row = clean.tasks[0] as { skills: { installed: { name: string }[]; checkoutClean: boolean } };
    expect(row.skills.installed.map((s) => s.name)).toEqual(SKILLS);
    expect(row.skills.checkoutClean).toBe(true);
    // The prepared tip has no client-loaded asset, but the tracked history stays readable.
    const repo = path.join(scratch, "history");
    git(scratch, ["clone", "-q", source, repo]);
    expect(autoloadProblems(repo, ["CLAUDE.md", "AGENTS.md"]).length).toBeGreaterThan(0);
    expect(git(repo, ["log", "--format=%H", "--", ".claude/skills/comforge-history/SKILL.md"])).not.toBe("");
  }, 120_000);

  test("a frozen expectation that does not match fails its gate and refuses the live stage before any start", async () => {
    const ok = await preflight({ planFile: writePlan("observe.json", basePlan()), source });
    const mcp = (ok.tasks[0] as { mcp: { toolNames: string[]; instructionsSha256: string } }).mcp;
    const prepared = ok.tasks as { task: string; prepared: { preparedTree: string; inventoryDigest: string } }[];
    const frozen = basePlan({
      expect: {
        harnessTree: "0".repeat(40),
        clientVersion: "2.1.276",
        mcp: {
          version: "0.9.0",
          tools: mcp.toolNames,
          instructionsSha256: mcp.instructionsSha256,
          listingSha256: "f".repeat(64),
        },
        skills: SKILLS.map((name) => ({ name, sha256: "0".repeat(64) })),
        guidanceSha256: "0".repeat(64),
        clientSkills: [],
        prepared: Object.fromEntries(
          prepared.map((t) => [
            t.task,
            {
              preparedTree: t.prepared.preparedTree,
              inventoryDigest: t.prepared.inventoryDigest,
              index: { documents: 999, sections: 1 },
            },
          ]),
        ),
      },
    });
    const r = await preflight({ planFile: writePlan("frozen.json", frozen), source });
    const failed = new Set(r.failed.map((g) => g.gate));
    for (const gate of ["harness-tree", "mcp-digests", "treatment", "index"]) expect(failed.has(gate)).toBe(true);
    expect(failed.has("boundary")).toBe(false);
    expect(failed.has("prepared-tree")).toBe(false);
    const out = path.join(scratch, "private-frozen");
    const err = await runLive(writePlan("frozen-live.json", frozen), out).catch((e) => e);
    expect((err as { code?: string }).code).toBe("preflight");
    expect(existsSync(path.join(out, "answers"))).toBe(false);
  }, 180_000);

  test("a client that cannot start in the sandbox is refused before any start is recorded", async () => {
    const out = path.join(scratch, "private-nostart");
    const err = await runLive(writePlan("nostart.json", basePlan()), out, fakeClient("nostart")).catch((e) => e);
    expect((err as { code?: string }).code).toBe("client-start");
    const ledger = readdirSync(out).filter((f) => f.startsWith("attempts."));
    expect(ledger.length === 0 || readFileSync(path.join(out, ledger[0] as string), "utf8").trim() === "").toBe(true);
  }, 180_000);

  test("a comparative stage refuses an unfrozen plan", async () => {
    const err = await runLive(writePlan("unfrozen.json", basePlan()), path.join(scratch, "private-unfrozen"), fakeClient(), "comparative").catch((e) => e);
    expect((err as { code?: string }).code).toBe("unfrozen");
  }, 60_000);

  test("a smoke stage runs C and E alike except for the treatment, and records what the client reported", async () => {
    const out = path.join(scratch, "private-guided");
    const r = await runLive(writePlan("plan.json", basePlan()), out);
    expect(r).toMatchObject({ completed: 2, halted: null });
    const c = JSON.parse(readFileSync(path.join(out, "results", "smoke-c.json"), "utf8"));
    const e = JSON.parse(readFileSync(path.join(out, "results", "smoke-e.json"), "utf8"));
    expect(c.skills).toEqual([]);
    expect(c.guidanceSha256).toBeNull();
    expect(e.skills.map((s: { name: string }) => s.name)).toEqual(SKILLS);
    expect(e.guidanceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(c.startup.skills).toEqual([]);
    expect(e.startup.skills).toEqual([...SKILLS].sort());
    for (const rec of [c, e]) {
      expect(rec.startup.tools).toEqual(expect.arrayContaining(["ToolSearch", "Skill"]));
      expect(rec.startup.mcpServers).toEqual([{ name: "comforge", status: "connected" }]);
    }
    expect(c.interfaceNote).toBe(e.interfaceNote);
    expect(readFileSync(path.join(out, "answers", "smoke-c.md"), "utf8")).toContain("guidance=false");
    expect(readFileSync(path.join(out, "answers", "smoke-e.md"), "utf8")).toContain("guidance=true");
    for (const id of ["smoke-c", "smoke-e"]) expect(readFileSync(path.join(out, "answers", `${id}.md`), "utf8")).toContain("ToolSearch,Skill");
  }, 180_000);

  test("a session whose startup does not match is stopped, kept as invalid, and halts the stage", async () => {
    const out = path.join(scratch, "private-leak");
    const r = await runLive(writePlan("leak.json", basePlan()), out, fakeClient("leak"));
    expect(r.completed).toBe(0);
    expect(r.halted?.reason).toContain("invalid: init-mismatch: Comforge skills comforge-history");
    expect(readdirSync(path.join(out, "results"))).toEqual([]);
    const invalid = JSON.parse(readFileSync(path.join(out, "invalid", "smoke-c.attempt-1.json"), "utf8"));
    expect(invalid).toMatchObject({ completed: false, arm: "C" });
    expect(invalid.startup.skills).toEqual(["comforge-history"]);
    expect(existsSync(path.join(out, "traces", "smoke-c.attempt-1.jsonl"))).toBe(true);
  }, 180_000);
});

test("the smoke fixture is the same commit on every build", () => {
  const a = buildSmokeFixture(path.join(scratch, "fixture-a"));
  const b = buildSmokeFixture(path.join(scratch, "fixture-b"));
  expect(a).toEqual(b);
  expect(a.commit).toBe("ea3249e7a0eed563579a399aeeab9bf901dd851c");
}, 60_000);
