import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderHuman } from "../src/cli.ts";
import { computePlan } from "../src/commands/onboarding.ts";
import {
  boundedDiff,
  PlanSchema,
  planDigest,
  recommendProfile,
  stagesOf,
} from "../src/onboardingPlan.ts";
import { dispose, GO, kinds, RUST, repo, TS, tree } from "./onboardingFixture.ts";

// What a plan proposes per kind of repository (issue #241), and that it keeps what is there.

afterEach(dispose);

describe("inspect and plan", () => {
  test("write nothing, run only git, and ask no network", async () => {
    const r = repo({ ...TS, "CLAUDE.md": "# notes\n" });
    const before = tree(r.dir);
    const seen = await r.cli("onboarding", "inspect");
    expect(seen.code).toBe(0);
    expect(seen.json).toMatchObject({
      schema: "comforge-onboarding-inspection/v1",
      state: "uninitialized",
      recommendation: { profile: "connected", reasonCode: "AGENT_FILES_PRESENT" },
      detectedAgents: ["claude-code"],
    });
    await r.makePlan("--profile", "factory", "--agents", "claude-code,codex,opencode");
    expect(tree(r.dir)).toEqual(before);
    for (const c of r.ran) {
      expect(c[0]).toBe("git");
      expect(["fetch", "ls-remote", "push", "clone", "pull"]).not.toContain(c[1] as string);
    }
  });

  test("a filter or monitor that the folder's own settings name is never started", async () => {
    const r = repo({ ...TS, ".gitattributes": "* filter=own\n" });
    const mark = `touch ${path.join(path.dirname(r.dir), "RAN")}; cat`;
    r.git("config", "filter.own.clean", mark);
    r.git("config", "filter.own.smudge", mark);
    r.git("config", "core.fsmonitor", mark);
    r.write("src/a/index.ts", "export const a = 2;\n");
    await r.cli("onboarding", "inspect");
    expect(existsSync(path.join(path.dirname(r.dir), "RAN"))).toBe(false);
  });

  test("the outputs hold no absolute path of this computer", async () => {
    const r = repo({ ...TS, "CLAUDE.md": "x\n" });
    const inspection = JSON.stringify((await r.cli("onboarding", "inspect")).json);
    const plan = JSON.stringify(await r.makePlan("--profile", "connected"));
    for (const text of [inspection, plan]) {
      expect(text).not.toContain(r.dir);
      expect(text).not.toContain(tmpdir());
    }
  });

  for (const [name, files, languages] of [
    ["TypeScript", TS, ["typescript"]],
    ["Go", GO, ["go"]],
    ["Rust", RUST, ["rust"]],
    ["mixed", { ...TS, ...GO, ...RUST }, ["go", "rust", "typescript"]],
  ] as const)
    test(`${name}: assurance adds a configuration and three policies, and no agent file`, async () => {
      const r = repo(files);
      expect((await r.cli("onboarding", "inspect")).json.repository.languages).toEqual([
        ...languages,
      ]);
      const plan = await r.makePlan("--profile", "assurance");
      expect(kinds(plan)).toEqual({
        "comforge.config.json": "add:CONFIG_MISSING",
        // A Rust workspace is read through cargo, which a plan never starts.
        "comforge.architecture.json":
          "Cargo.toml" in files ? "suggest:NEEDS_CARGO" : "add:POLICY_MISSING",
        "comforge.hygiene.json": "add:POLICY_MISSING",
        "comforge.security.json": "add:POLICY_MISSING",
      });
      expect(PlanSchema.parse(plan).planDigest).toBe(planDigest(plan));
      expect(plan.optIns.map((o: { id: string }) => o.id)).toEqual([
        "tdd",
        "model-checking",
        "agent-hooks",
        "dispatcher",
      ]);
    });

  test("Python has checks and no architecture analyzer; an empty repository has neither guessed", async () => {
    const py = await repo({ "pyproject.toml": "[project]\nname='x'\n" }).makePlan(
      "--profile",
      "assurance",
    );
    expect(kinds(py)["comforge.architecture.json"]).toBe("suggest:NO_ANALYZER_LANGUAGE");
    const empty = await repo({}).makePlan("--profile", "assurance");
    expect(empty.repository.head).toBeNull();
    expect(
      empty.operations.find((o: { path: string }) => o.path === "comforge.config.json").rationale,
    ).toContain("no check of the repository's own was found");
  });

  test("the hygiene policy protects only what is there or proposed: an empty repository passes its own check", async () => {
    const r = repo({});
    const plan = await r.makePlan("--profile", "assurance", "--language", "typescript");
    expect(kinds(plan)["comforge.architecture.json"]).toBe("suggest:NO_SOURCE_DOMAINS");
    await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(r.read("comforge.hygiene.json")).not.toContain("comforge.architecture.json");
    r.git("add", "-A");
    expect((await r.cli("hygiene", "validate")).json.outcome).toBe("pass");
  });

  test("every command a plan prints can be run as it is printed", async () => {
    const skill = { ".claude/skills/comforge-history/SKILL.md": "mine\n" };
    for (const files of [
      { ...GO, ...skill },
      { ...TS, ...skill },
    ]) {
      const plan = await repo(files).makePlan("--profile", "connected");
      const commands = plan.operations.flatMap((o: { command: string | null }) => o.command ?? []);
      expect(commands.length).toBeGreaterThan(0);
      for (const c of commands) expect(c).toMatch(/^(npm|comforge) [^|<>]+$/);
    }
  });

  test("people read lines, not JSON; with everything there the next step is doctor's", async () => {
    const r = repo({ ...GO, "CLAUDE.md": "x\n" });
    const plan = await r.makePlan("--profile", "connected");
    const text = renderHuman("onboarding", plan);
    expect(text).toContain("will be written:\n  comforge.config.json");
    expect(text).not.toMatch(/[{}]|\\n/);
    const done = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(done.json.next.join("\n")).toContain("git add comforge.config.json");
    expect(done.json.next.join("\n")).toContain(".claude/skills");
    const seen = (await r.cli("onboarding", "inspect")).json;
    expect(seen.next.join(" ")).toContain("open a pull request");
    expect(renderHuman("onboarding", seen)).not.toMatch(/[{}]/);
  });

  test("a plan for agents without one says so again when it was applied", async () => {
    const r = repo(GO);
    await r.makePlan("--profile", "connected");
    const done = await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(done.json.unresolved.map((u: { id: string }) => u.id)).toContain("agents");
  });

  test("no GitHub remote: the policies are still proposed, the configuration is a named step", async () => {
    const r = repo(GO, { remote: null });
    const plan = await r.makePlan("--profile", "assurance");
    expect(kinds(plan)).toMatchObject({
      "comforge.config.json": "suggest:NO_GITHUB_REMOTE",
      "comforge.security.json": "add:POLICY_MISSING",
    });
  });

  test("an unnamed base branch is a question, never a guess", async () => {
    const r = repo(GO);
    r.git("checkout", "--quiet", "--detach");
    const plan = await r.makePlan("--profile", "assurance");
    expect(kinds(plan)["comforge.config.json"]).toBe("suggest:BASE_BRANCH_UNKNOWN");
    expect(plan.unresolved.map((u: { id: string }) => u.id)).toContain("base-branch");
    const named = await r.makePlan("--profile", "assurance", "--base-branch", "trunk");
    expect(kinds(named)["comforge.config.json"]).toBe("add:CONFIG_MISSING");
    expect(named.unresolved).toEqual([]);
  });

  test("not a Git repository, a missing profile and foreign flags are usage errors", async () => {
    const r = repo(GO);
    // Moved in one step: what Git still does in there after a commit can make a removal fail.
    renameSync(path.join(r.dir, ".git"), path.join(path.dirname(r.dir), "git-gone"));
    expect((await r.cli("onboarding", "inspect")).code).toBe(2);
    const g = repo(GO);
    for (const args of [
      ["plan"],
      ["plan", "--profile", "everything"],
      ["plan", "--profile", "custom"],
      ["plan", "--profile", "assurance", "--capabilities", "security"],
      ["plan", "--profile", "assurance", "--execute"],
      ["plan", "--profile", "connected", "--agents", "cursor"],
      ["inspect", "--profile", "assurance"],
      ["apply"],
    ])
      expect((await g.cli("onboarding", ...args)).code, args.join(" ")).toBe(2);
  });

  test("custom proposes what was named; factory never grants and leaves authorization to the owner", async () => {
    const r = repo({ ...GO, "CLAUDE.md": "x\n" });
    expect(
      Object.keys(kinds(await r.makePlan("--profile", "custom", "--capabilities", "security"))),
    ).toEqual(["comforge.security.json"]);
    await r.makePlan("--profile", "factory");
    const { writes, plan } = await computePlan(r.rt, {
      choices: {
        profile: "factory",
        capabilities: [],
        agents: ["claude-code"],
        languages: [],
        baseBranch: null,
        baseBranchSource: null,
      },
    });
    const config = JSON.parse(writes.find((w) => w.path === "comforge.config.json")?.after ?? "{}");
    expect(config.specification.required).toBe(true);
    expect(config.security).toBeUndefined();
    expect(plan.unresolved.map((u) => u.id)).toContain("authorization");
    expect(JSON.stringify(plan)).not.toMatch(/"dispatcher".*"kind":"add"/);
  });
});

describe("what is there is kept", () => {
  const OWN = `{
    "schema": "comforge-config/v1",
    "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin" },
    "validation": { "commands": [{ "name": "mine", "run": ["make", "check"] }] }
}
`;
  test("an existing configuration keeps its values, its order and its commands", async () => {
    const r = repo({ ...TS, "comforge.config.json": OWN });
    const plan = await r.makePlan("--profile", "assurance");
    expect(kinds(plan)["comforge.config.json"]).toBe("add:SETTINGS_MISSING");
    expect((await r.cli("onboarding", "apply", "--plan", r.plan, "--execute")).code).toBe(0);
    const now = JSON.parse(r.read("comforge.config.json"));
    expect(Object.keys(now).slice(0, 3)).toEqual(["schema", "repository", "validation"]);
    expect(now.validation.commands).toEqual([{ name: "mine", run: ["make", "check"] }]);
    expect(r.read("comforge.config.json")).toContain('\n    "schema"');
  });

  test("an existing policy is never replaced or relaxed, an invalid configuration never touched", async () => {
    const policy = '{ "mine": true }\n';
    const r = repo({
      ...GO,
      "comforge.security.json": policy,
      "comforge.config.json": '{ "schema": "x", "unknown": 1 }',
    });
    const plan = await r.makePlan("--profile", "assurance");
    expect(kinds(plan)).toMatchObject({
      "comforge.config.json": "conflict:CONFIG_INVALID",
      "comforge.security.json": "keep:POLICY_PRESENT",
    });
    await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    expect(r.read("comforge.security.json")).toBe(policy);
    expect(r.read("comforge.config.json")).toBe('{ "schema": "x", "unknown": 1 }');
  });

  test("customized, stale and foreign skills are kept in every client's directory", async () => {
    const mine = "---\nname: comforge-history\n---\nmine\n";
    const r = repo({
      ...GO,
      ".claude/skills/comforge-history/SKILL.md": mine,
      ".claude/skills/team/SKILL.md": "ours\n",
      ".agents/skills/comforge-handover/SKILL.md": mine,
    });
    const before = tree(r.dir);
    const plan = await r.makePlan(
      "--profile",
      "connected",
      "--agents",
      "claude-code,codex,opencode",
    );
    const k = kinds(plan);
    expect(k[".claude/skills/comforge-history/SKILL.md"]).toBe("conflict:SKILL_CUSTOMIZED");
    expect(k[".agents/skills/comforge-handover/SKILL.md"]).toBe("conflict:SKILL_CUSTOMIZED");
    expect(k[".claude/skills/comforge-delivery/SKILL.md"]).toBe("add:SKILL_MISSING");
    expect((await r.cli("onboarding", "apply", "--plan", r.plan, "--execute")).code).toBe(0);
    const after = tree(r.dir);
    for (const [f, text] of Object.entries(before)) expect(after[f], f).toBe(text);
    const manifest = JSON.parse(r.read(".claude/skills/comforge-skills.json"));
    expect(manifest.skills.map((s: { name: string }) => s.name)).not.toContain("comforge-history");
  });

  test("the MCP entry needs the project's own pinned server, and never shows what else the file holds", async () => {
    const other = { mcpServers: { other: { command: "x", env: { TOKEN: "s3cret-value" } } } };
    const r = repo({
      "package.json": JSON.stringify({ name: "p", devDependencies: { "@comforge/mcp": "0.25.0" } }),
      ".mcp.json": `${JSON.stringify(other, null, 2)}\n`,
    });
    expect(kinds(await r.makePlan("--profile", "connected"))[".mcp.json"]).toBe(
      "suggest:MCP_PACKAGE_MISSING",
    );
    r.write("node_modules/@comforge/mcp/package.json", '{"version":"0.25.0"}');
    r.write("node_modules/.bin/comforge-mcp", "#!/bin/sh\n");
    const plan = await r.makePlan("--profile", "connected");
    expect(kinds(plan)[".mcp.json"]).toBe("add:MCP_ENTRY_MISSING");
    expect(JSON.stringify(plan)).not.toContain("s3cret-value");
    await r.cli("onboarding", "apply", "--plan", r.plan, "--execute");
    const now = JSON.parse(r.read(".mcp.json"));
    expect(now.mcpServers.other).toEqual(other.mcpServers.other);
    expect(now.mcpServers.comforge.args).toContain("read-only");
    // A file laid out by hand is not laid out anew for one entry.
    r.write(".mcp.json", JSON.stringify(other));
    expect(kinds(await r.makePlan("--profile", "connected"))[".mcp.json"]).toBe(
      "suggest:CUSTOM_LAYOUT",
    );
    r.write(".mcp.json", "{ not json");
    expect(kinds(await r.makePlan("--profile", "connected"))[".mcp.json"]).toBe(
      "conflict:MCP_FILE_INVALID",
    );
  });
});

describe("the pure parts", () => {
  test("a diff is exact and bounded", () => {
    expect(boundedDiff("a\nb\nc\nd\n", "a\nb\nX\nd\n").text).toBe(" a\n b\n-c\n+X\n d");
    expect(boundedDiff("same\n", "same\n").text).toBe(" same");
    expect(boundedDiff(null, "x".repeat(50), 20)).toEqual({
      text: `+${"x".repeat(19)}`,
      truncated: true,
    });
  });
  test("factory is recommended only where the lifecycle is already configured", () => {
    const o = (
      kind: "agent" | "policy",
      id: string,
      status: "detected" | "configured" | "available" | "unknown",
    ) => ({ kind, id, status, reasonCode: "X", evidence: [], prerequisites: [], action: null });
    expect(recommendProfile([]).profile).toBe("assurance");
    expect(
      recommendProfile([o("agent", "codex", "available"), o("policy", "lifecycle", "available")])
        .profile,
    ).toBe("assurance");
    expect(recommendProfile([o("agent", "codex", "detected")]).profile).toBe("connected");
    expect(recommendProfile([o("policy", "lifecycle", "configured")]).profile).toBe("factory");
  });
  test("a stage is done only when its facts say so, and a local draft never verifies", () => {
    const at = (
      onboarding: Parameters<typeof stagesOf>[0]["onboarding"],
      profile: "assurance" | "connected",
    ) =>
      stagesOf({
        onboarding,
        profile,
        capabilities: [],
        selected: profile === "connected" ? ["agent-skills"] : [],
        agents: ["codex"],
        skills: { codex: "missing" },
      }).map((s) => s.state);
    expect(at("uninitialized", "connected")).toEqual(["done", "open", "open", "open"]);
    expect(at("local-plan", "assurance")).toEqual(["done", "done", "skipped", "open"]);
    expect(at("awaiting-trusted-baseline", "connected")[3]).toBe("open");
    expect(at("ready-governed", "connected")[3]).toBe("done");
  });
});
