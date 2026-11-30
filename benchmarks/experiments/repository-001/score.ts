/**
 * Cost: none — reads private answers and local Git; no model
 *
 *   bun score.ts packets --plan PLAN --source REPO --out PRIVATE --seed TEXT
 *
 * Prepares a stage's answers for independent assessment, in the private output directory:
 *
 * - Blinding: per task, each arm's answer gets a random label from a seeded shuffle. Words that
 *   reveal the arm (the tool names, "MCP", "comforge", "knowledge search") are masked as
 *   `[tool]`; the mapping from label to arm is written to a separate file the assessors are not
 *   given.
 * - Citations: every `path:line` or `path:line-line` and every commit SHA an answer cites is
 *   checked against the task's prepared repository, rebuilt deterministically exactly as the
 *   agent saw it (a review task's rewritten history included): the file exists at its head and
 *   the lines are within it, and the SHA is a commit in its history. A check is
 *   mechanical: it says a citation points at something real, not that it supports the claim.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ARMS } from "./arms.ts";
import { readPlan, type Task } from "./plan.ts";
import { preparationFor } from "./runner.ts";
import { prepareRepository } from "./world.ts";

const MASK: RegExp[] = [
  /mcp__comforge__[a-z_]+/gi,
  /comforge_[a-z_]+/gi,
  /`?comforge`?(\s+(knowledge|context|status|capabilities)\b)?/gi,
  /\bMCP\b( server| tool(s)?)?/g,
  /\bknowledge (search|get|index|tool)s?\b/gi,
  /\b(lexical|hybrid) (retrieval|search|index)\b/gi,
];
export function blind(text: string): string {
  return MASK.reduce((t, re) => t.replace(re, "[tool]"), text);
}

const CITE = /(?<![\w/.-])((?:[\w@.-]+\/)*[\w@.-]+\.[A-Za-z0-9]{1,6}):(\d+)(?:\s*[-–]\s*(\d+))?/g;
const SHA = /\b[0-9a-f]{7,40}\b/g;

export interface CitationReport {
  paths: {
    cited: number;
    valid: number;
    missingFile: number;
    outOfRange: number;
    examples: string[];
  };
  commits: { cited: number; valid: number; examples: string[] };
}

export function checkCitations(answer: string, source: string, revision: string): CitationReport {
  const git = (args: string[]) =>
    spawnSync("git", args, { cwd: source, encoding: "utf8", maxBuffer: 1 << 26 });
  const lines = new Map<string, number | null>();
  const lengthOf = (file: string) => {
    if (!lines.has(file)) {
      const r = git(["show", `${revision}:${file}`]);
      lines.set(file, r.status === 0 ? r.stdout.split("\n").length : null);
    }
    return lines.get(file) ?? null;
  };
  const p = { cited: 0, valid: 0, missingFile: 0, outOfRange: 0, examples: [] as string[] };
  const seen = new Set<string>();
  for (const m of answer.matchAll(CITE)) {
    const [whole, file, a, b] = m as unknown as [string, string, string, string | undefined];
    if (seen.has(whole)) continue;
    seen.add(whole);
    p.cited++;
    const n = lengthOf(file);
    const end = Number(b ?? a);
    if (n === null) {
      p.missingFile++;
      if (p.examples.length < 5) p.examples.push(`missing: ${whole}`);
    } else if (Number(a) < 1 || end > n || end < Number(a)) {
      p.outOfRange++;
      if (p.examples.length < 5) p.examples.push(`out of range (${n} lines): ${whole}`);
    } else p.valid++;
  }
  const c = { cited: 0, valid: 0, examples: [] as string[] };
  for (const sha of new Set(answer.match(SHA) ?? [])) {
    if (!/[a-f]/.test(sha) || !/[0-9]/.test(sha)) continue;
    const r = git(["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
    if (r.status !== 0) continue; // not a commit id: hex that happens to look like one
    c.cited++;
    if (git(["merge-base", "--is-ancestor", r.stdout.trim(), revision]).status === 0) c.valid++;
    else if (c.examples.length < 5) c.examples.push(`not in the revision's history: ${sha}`);
  }
  return { paths: p, commits: c };
}

/** A deterministic permutation from a seed: the order is reproducible and not the arm order. */
function shuffled<T>(items: readonly T[], seed: string): T[] {
  return [...items]
    .map((x, i) => ({ x, k: createHash("sha256").update(`${seed}|${i}`).digest("hex") }))
    .sort((a, b) => (a.k < b.k ? -1 : 1))
    .map((e) => e.x);
}

export function packets(o: { planFile: string; source: string; out: string; seed: string }) {
  const { plan } = readPlan(o.planFile);
  const answers = path.join(o.out, "answers");
  const runOf = (task: Task, arm: string) =>
    plan.order.find((r) => r.task === task.id && r.arm === arm)?.runId;
  const dir = path.join(o.out, "scoring");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mapping: Record<string, Record<string, string>> = {};
  const citations: Record<string, unknown> = {};
  for (const task of plan.tasks) {
    const labels = shuffled(ARMS, `${o.seed}|${task.id}`);
    mapping[task.id] = {};
    const scratch = mkdtempSync(path.join(tmpdir(), "repo001-score-"));
    const prepared = prepareRepository(
      o.source,
      path.join(scratch, "repo"),
      preparationFor(plan, task),
    );
    const parts = [`# Task ${task.id}`, "", "## Question", "", task.question, ""];
    labels.forEach((arm, i) => {
      const label = `answer-${String.fromCharCode(65 + i)}`;
      const runId = runOf(task, arm);
      const file = runId ? path.join(answers, `${runId}.md`) : null;
      const text = file && existsSync(file) ? readFileSync(file, "utf8") : "";
      (mapping[task.id] as Record<string, string>)[label] = arm;
      citations[`${task.id}/${label}`] = text
        ? checkCitations(text, prepared.dir, prepared.head)
        : null;
      parts.push(
        `## ${label}`,
        "",
        text ? blind(text) : "_(no answer: the run did not complete)_",
        "",
      );
    });
    writeFileSync(path.join(dir, `${task.id}.md`), parts.join("\n"));
    rmSync(scratch, { recursive: true, force: true });
  }
  writeFileSync(path.join(dir, "citations.json"), `${JSON.stringify(citations, null, 2)}\n`);
  writeFileSync(
    path.join(o.out, "blinding-key.json"),
    `${JSON.stringify({ seed: o.seed, mapping }, null, 2)}\n`,
  );
  return { dir, tasks: plan.tasks.length };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const flag = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (
    argv[0] !== "packets" ||
    !flag("--plan") ||
    !flag("--source") ||
    !flag("--out") ||
    !flag("--seed")
  ) {
    console.error("usage: score.ts packets --plan PLAN --source REPO --out PRIVATE --seed TEXT");
    process.exit(2);
  }
  console.log(
    JSON.stringify(
      packets({
        planFile: flag("--plan") as string,
        source: flag("--source") as string,
        out: flag("--out") as string,
        seed: flag("--seed") as string,
      }),
    ),
  );
}
