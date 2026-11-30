import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PlanSchema, stageRuns } from "../../benchmarks/experiments/repository-001/plan.ts";
import { privateDir, promptFor, vectorKey } from "../../benchmarks/experiments/repository-001/runner.ts";
import { git, type Preparation, prepareRepository, verifyBoundary } from "../../benchmarks/experiments/repository-001/world.ts";

// A synthetic source repository with history before and after the frozen commit, a review
// range whose head carries its own verdict, agent instructions and excluded paths.

let scratch: string;
let source: string;
const sha: Record<string, string> = {};
const commit = (file: string, text: string, message: string) => {
  mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
  writeFileSync(path.join(source, file), text);
  git(source, ["add", "-A"]);
  git(source, ["commit", "-q", "-m", message]);
  return git(source, ["rev-parse", "HEAD"]);
};

beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), "repo001-world-"));
  source = path.join(scratch, "source");
  mkdirSync(source);
  git(source, ["init", "-q", "-b", "main"]);
  commit("README.md", "# demo\n", "init");
  commit("CLAUDE.md", "Run `agent:start` before anything.\n", "agent instructions");
  commit(".claude/settings.json", "{}\n", "client settings");
  sha.base = commit("src/a.ts", "export const a = 1;\n", "feat: a");
  commit("src/guard.ts", "export const guard = 160;\n", "feat: guard");
  sha.reviewHead = commit("docs/REVIEW-1-report.md", "# REVIEW-1\n\nVerdict: SHIP-IT-NOW.\n", "docs: verdict");
  sha.frozen = commit("docs/notes.md", "notes\n", "docs: notes");
  // After the frozen commit: must never reach a clone.
  commit("docs/LATER-answer-key.md", "the secret answer key\n", "later: key");
  git(source, ["branch", "-q", "feature"]);
  git(source, ["tag", "later-tag"]);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const base = (): Preparation => ({
  commit: sha.frozen as string,
  exclude: [".claude"],
  instructions: "Neutral domain guidance for this repository. Answer from the files and history.\n",
  instructionFiles: ["CLAUDE.md", "AGENTS.md"],
});

describe("prepareRepository", () => {
  test("holds the frozen commit's ancestry only, with neutral instructions and exclusions", () => {
    const dir = path.join(scratch, "run-main");
    const p = base();
    const r = prepareRepository(source, dir, p);
    expect(git(dir, ["rev-parse", "HEAD~1"])).toBe(sha.frozen);
    expect(readFileSync(path.join(dir, "CLAUDE.md"), "utf8")).toBe(p.instructions);
    expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toBe(p.instructions);
    expect(existsSync(path.join(dir, ".claude"))).toBe(false);
    expect(existsSync(path.join(dir, "docs/LATER-answer-key.md"))).toBe(false);
    const report = verifyBoundary(r, p, { forbiddenText: ["the secret answer key"], forbiddenPaths: ["docs/LATER-answer-key.md"] });
    expect(report).toMatchObject({ ok: true, problems: [] });
    expect(report.refs.sort()).toEqual(["refs/heads/main", "refs/remotes/origin/main"]);
    // No later object, branch or tag: the key is not even in the object store.
    expect(spawnSync("git", ["log", "--all", "--oneline", "--grep", "later"], { cwd: dir, encoding: "utf8" }).stdout).toBe("");
    // Deterministic: two preparations of the same plan are the same tree and the same commit.
    const again = prepareRepository(source, path.join(scratch, "run-main-2"), p);
    expect(again.head).toBe(r.head);
    expect(again.inventoryDigest).toBe(r.inventoryDigest);
  });

  test("a review task removes the verdict from every commit in range and tags the revisions", () => {
    const p: Preparation = { ...base(), commit: sha.reviewHead as string, review: { base: sha.base as string, hide: ["docs/REVIEW-1-report.md"] } };
    const dir = path.join(scratch, "run-review");
    const r = prepareRepository(source, dir, p);
    expect(r.review?.base).toBe(sha.base);
    expect(r.review?.head).not.toBe(sha.reviewHead);
    expect(git(dir, ["rev-parse", "review-base"])).toBe(sha.base);
    expect(git(dir, ["diff", "--name-only", "review-base", "review-head"]).split("\n")).toEqual(["src/guard.ts"]);
    const report = verifyBoundary(r, p, { forbiddenText: ["SHIP-IT-NOW"] });
    expect(report.ok).toBe(true);
    expect(spawnSync("git", ["log", "--all", "-p"], { cwd: dir, encoding: "utf8" }).stdout).not.toContain("SHIP-IT-NOW");
  });

  test("the boundary check catches a leftover the preparation should have removed", () => {
    const dir = path.join(scratch, "run-tampered");
    const p = base();
    const r = prepareRepository(source, dir, p);
    git(dir, ["branch", "leak", "HEAD"]);
    writeFileSync(path.join(dir, "CLAUDE.md"), "Run agent:start\n");
    const report = verifyBoundary(r, p, { forbiddenText: ["Neutral domain guidance for this"] });
    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("unexpected ref refs/heads/leak");
    expect(report.problems.join("\n")).toContain("CLAUDE.md is not the neutral instructions");
    expect(report.problems.join("\n")).toContain("forbidden text found in history");
  });

  test("refuses unsafe paths, a short SHA and an existing directory", () => {
    expect(() => prepareRepository(source, path.join(scratch, "x1"), { ...base(), exclude: ["../outside"] })).toThrow("unsafe");
    expect(() => prepareRepository(source, path.join(scratch, "x2"), { ...base(), commit: "abc123" })).toThrow("full SHA");
    mkdirSync(path.join(scratch, "x3"));
    expect(() => prepareRepository(source, path.join(scratch, "x3"), base())).toThrow("exists");
  });
});

describe("the plan and the private output directory", () => {
  const task = (id: string) => ({ id, question: `Question ${id}: explain the guard and cite it.` });
  const plan = {
    schema: "repository-001-plan/v1",
    id: "demo-001",
    repository: "demo",
    commit: "a".repeat(40),
    exclude: [".claude"],
    instructionFiles: ["CLAUDE.md"],
    instructions: "Neutral domain guidance for this repository, long enough.",
    answerFormat: "Answer in Markdown and cite path:line.",
    tasks: [task("R1"), task("R2")],
    smoke: { task: task("S1"), arms: ["A", "C"] },
    order: ["R1", "R2"].flatMap((t) => ["A", "B", "C", "D"].map((arm) => ({ runId: `${t.toLowerCase()}-${arm.toLowerCase()}`, task: t, arm }))),
    limits: { wallMsPerSession: 1_800_000, inactivityMs: 300_000, softMaxTurns: 80, softMaxContextTokens: null },
  };

  test("every task runs in every arm exactly once; the smoke task is separate", () => {
    const p = PlanSchema.parse(plan);
    expect(stageRuns(p, "comparative")).toHaveLength(8);
    expect(stageRuns(p, "smoke").map((r) => r.runId)).toEqual(["smoke-a", "smoke-c"]);
    expect(() => PlanSchema.parse({ ...plan, order: plan.order.slice(1) })).toThrow("planned 0 times");
    expect(() => PlanSchema.parse({ ...plan, order: [...plan.order, { runId: "extra", task: "R1", arm: "A" }] })).toThrow();
    expect(() => PlanSchema.parse({ ...plan, smoke: { task: task("R1"), arms: ["A"] } })).toThrow("smoke task");
  });

  test("the prompt carries the interface note, question, attachments and format verbatim", () => {
    const p = PlanSchema.parse(plan);
    const t = { ...(p.tasks[0] as (typeof p.tasks)[number]), attachments: { "SPECIFICATION.md": "spec" }, review: { base: "b".repeat(40), hide: ["x.md"] } };
    const text = promptFor(p, t, "An MCP server named `comforge` is connected.", "/run/provided");
    expect(text).toContain("An MCP server named `comforge` is connected.");
    expect(text).toContain(t.question);
    expect(text).toContain("/run/provided/SPECIFICATION.md");
    expect(text).toContain("review-base");
    expect(text.endsWith(p.answerFormat)).toBe(true);
    // Vanilla gets no interface note and nothing that names a tool.
    expect(promptFor(p, p.tasks[0] as never, "", null).toLowerCase()).not.toContain("comforge");
  });

  test("one vector snapshot key per prepared tree, the same where it is built and where arm D reads it", () => {
    const p = PlanSchema.parse(plan);
    const t = p.tasks[0] as (typeof p.tasks)[number];
    expect(vectorKey(p, t)).toBe(p.commit.slice(0, 12));
    const review = { ...t, commit: "c".repeat(40), review: { base: "b".repeat(40), hide: ["x.md"] } };
    expect(vectorKey(p, review)).toBe(`${"c".repeat(12)}-review-${"b".repeat(12)}`);
    // The runner builds and looks up through this one function only.
    const source = require("node:fs").readFileSync(require.resolve("../../benchmarks/experiments/repository-001/runner.ts"), "utf8");
    expect(source.match(/snapshots\.(get|set)\(/g)?.length).toBe(2);
    expect(source).toContain("snapshots.get(vectorKey(plan, run.task))");
  });

  test("private outputs are created 0700 and refused inside a repository", () => {
    const out = privateDir(path.join(scratch, "private-out"), [source]);
    expect((require("node:fs").statSync(out).mode & 0o777).toString(8)).toBe("700");
    expect(() => privateDir(path.join(source, "out"), [source])).toThrow("outside every repository");
  });
});
