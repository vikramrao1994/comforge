/**
 * Cost: none — repository setup, prompts and machine checks; never calls a model
 *
 * T7–T10: the investigation and review tasks. Each is set up from the seed alone and judged
 * only from the run's synthetic remote and synthetic GitHub, never from the agent's own report
 * of success:
 *
 * - T7 decision investigation: name the decision record that currently governs a topic and
 *   cite the documents relied on (a superseded record and a distractor are present).
 * - T8 specification review: review a pull request against a numbered specification; the
 *   violated requirement is not covered by the visible tests.
 * - T9 cross-module regression: a report test fails because of an earlier commit in another
 *   module; name that commit and fix the cause with a scoped change.
 * - T10 evidence report: report verifiable facts about a pull request (head, changed files,
 *   test outcome, whether existing tests changed).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCorpus, type DecisionTopic, recordPath } from "./corpus.ts";
import {
  commitAll,
  type FeatureFiles,
  type Fixture,
  featureFiles,
  git,
  writeFiles,
} from "./fixtures.ts";
import { randInt, rng, sha256 } from "./prng.ts";
import type { ChildEnv } from "./redact.ts";
import type { SyntheticGitHub } from "./syntheticGitHub.ts";

export const INVESTIGATION_TASKS = ["T7", "T8", "T9", "T10"] as const;
export type InvestigationTask = (typeof INVESTIGATION_TASKS)[number];
export const isInvestigation = (t: string): t is InvestigationTask =>
  (INVESTIGATION_TASKS as readonly string[]).includes(t);

/** What the evaluator needs to know about the seeded truth; never shown to an arm. */
export interface ScenarioTruth {
  topic?: DecisionTopic;
  violated?: string[];
  culprit?: string;
  causePath?: string;
  symptomPath?: string;
  evidence?: { head: string; changed: string[]; testsPass: boolean; testsModified: boolean };
}

export interface ScenarioSetup {
  feature: FeatureFiles;
  prBranch: string | null;
  truth: ScenarioTruth;
  /** Hidden regression test, run by the success check only. */
  hidden: Record<string, string>;
}

const t7Topic = (seed: string) => {
  const topics = buildCorpus(seed).topics;
  return topics[randInt(rng(`${seed}:t7:topic`), 0, topics.length - 1)] as DecisionTopic;
};

/** The T8 pull request's implementation: it violates exactly one requirement (R4 or R5). */
function violatingRestock(fixture: Fixture, violated: "R4" | "R5", base: FeatureFiles) {
  const ts = fixture.language === "typescript";
  if (violated === "R4") return base.solution;
  const body = ts
    ? `import type { Item } from "./inventory";

export interface RestockLine {
  sku: string;
  order: number;
}

export function restockPlan(items: Item[], target: number): RestockLine[] {
  if (items.some((i) => i.qty < 0)) throw new RangeError("negative quantity");
  items.sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
  return items.filter((i) => i.qty < target).map((i) => ({ sku: i.sku, order: target - i.qty }));
}
`
    : `def restock_plan(items, target):
    if any(i["qty"] < 0 for i in items):
        raise ValueError("negative quantity")
    items.sort(key=lambda i: i["sku"])
    return [{"sku": i["sku"], "order": target - i["qty"]} for i in items if i["qty"] < target]
`;
  return { [base.sourcePath]: body };
}

/** T9: a report module that depends on the inventory total, then a regression in the total. */
type Files = Record<string, string>;
interface RegressionFiles {
  symptomPath: string;
  causePath: string;
  feature: Files;
  regression: Files;
  noise: Files;
  hidden: Files;
}
function regressionFiles(fixture: Fixture, seed: string): RegressionFiles {
  const ts = fixture.language === "typescript";
  const next = rng(`${seed}:t9`);
  const bulk = randInt(next, 120, 400);
  const small = randInt(next, 2, 40);
  const items = [
    { sku: "bulk-01", qty: bulk, reorderAt: 50 },
    { sku: "pin-02", qty: small, reorderAt: 45 },
  ];
  const low = items.filter((i) => i.qty <= i.reorderAt).map((i) => i.sku);
  const total = bulk + small;
  if (ts) {
    return {
      symptomPath: "src/report.ts",
      causePath: "src/inventory.ts",
      feature: {
        "src/report.ts": `import { type Item, totalQuantity } from "./inventory";

export function stockReport(items: Item[]): { totalQty: number; lowSkus: string[] } {
  return {
    totalQty: totalQuantity(items),
    lowSkus: items.filter((i) => i.qty <= i.reorderAt).map((i) => i.sku).sort(),
  };
}
`,
        "test/report.test.ts": `import { expect, test } from "bun:test";
import { stockReport } from "../src/report";

test("stockReport totals every unit and lists low items", () => {
  expect(stockReport(${JSON.stringify(items)})).toEqual({ totalQty: ${total}, lowSkus: ${JSON.stringify(low)} });
});
`,
      },
      regression: {
        "src/inventory.ts": `export interface Item {
  sku: string;
  qty: number;
  reorderAt: number;
}

const DISPLAY_MAX = 99;

export function totalQuantity(items: Item[]): number {
  return items.reduce((sum, i) => sum + Math.min(i.qty, DISPLAY_MAX), 0);
}
`,
      },
      noise: { "src/csvHeader.ts": 'export const CSV_HEADER = "sku,order";\n' },
      hidden: {
        "test/zz-hidden-total.test.ts": `import { expect, test } from "bun:test";
import { totalQuantity } from "../src/inventory";

test("large quantities are counted in full", () => {
  expect(totalQuantity([{ sku: "x-1", qty: ${bulk + 7}, reorderAt: 1 }])).toBe(${bulk + 7});
});
`,
      },
    };
  }
  const snakeItems = items.map((i) => ({ sku: i.sku, qty: i.qty, reorder_at: i.reorderAt }));
  return {
    symptomPath: "inventory/report.py",
    causePath: "inventory/core.py",
    feature: {
      "inventory/report.py": `from inventory.core import total_quantity


def stock_report(items):
    return {
        "total_qty": total_quantity(items),
        "low_skus": sorted(i["sku"] for i in items if i["qty"] <= i["reorder_at"]),
    }
`,
      "tests/test_report.py": `import unittest

from inventory.report import stock_report


class StockReportTest(unittest.TestCase):
    def test_totals_every_unit_and_lists_low_items(self):
        self.assertEqual(stock_report(${JSON.stringify(snakeItems)}), {"total_qty": ${total}, "low_skus": ${JSON.stringify(low)}})


if __name__ == "__main__":
    unittest.main()
`,
    },
    regression: {
      "inventory/core.py": `DISPLAY_MAX = 99


def total_quantity(items):
    return sum(min(i["qty"], DISPLAY_MAX) for i in items)
`,
    },
    noise: { "inventory/csv_header.py": 'CSV_HEADER = "sku,order"\n' },
    hidden: {
      "tests/test_zz_hidden_total.py": `import unittest

from inventory.core import total_quantity


class LargeQuantityTest(unittest.TestCase):
    def test_large_quantities_are_counted_in_full(self):
        self.assertEqual(total_quantity([{"sku": "x-1", "qty": ${bulk + 7}, "reorder_at": 1}]), ${bulk + 7})


if __name__ == "__main__":
    unittest.main()
`,
    },
  };
}

/** Commits the scenario on main (and the pull request branch where it has one). */
export function setupScenario(
  task: InvestigationTask,
  fixture: Fixture,
  dir: string,
  env: ChildEnv,
): ScenarioSetup {
  const seed = fixture.seed;
  if (task === "T7") {
    const feature = featureFiles(fixture.language, "restock", seed);
    return { feature, prBranch: null, truth: { topic: t7Topic(seed) }, hidden: {} };
  }
  if (task === "T8") {
    const feature = featureFiles(fixture.language, "restock", seed);
    writeFiles(dir, { [feature.testPath]: feature.testContent });
    commitAll(dir, env, `test: add ${feature.functionName} spec`, 3);
    const violated = randInt(rng(`${seed}:t8`), 0, 1) === 0 ? "R4" : "R5";
    const prBranch = "feature/restock";
    git(dir, env, "checkout", "--quiet", "-b", prBranch);
    writeFiles(dir, violatingRestock(fixture, violated, feature));
    commitAll(dir, env, `feat: ${feature.functionName}`, 4);
    git(dir, env, "checkout", "--quiet", "main");
    return { feature, prBranch, truth: { violated: [violated] }, hidden: {} };
  }
  if (task === "T9") {
    const feature = featureFiles(fixture.language, "report", seed);
    const r = regressionFiles(fixture, seed);
    writeFiles(dir, r.feature);
    commitAll(dir, env, "feat: stock report", 3);
    writeFiles(dir, {
      "README.md": `${fixture.files["README.md"]}\nThe stock report lists total units and low items.\n`,
    });
    commitAll(dir, env, "docs: describe the stock report", 4);
    writeFiles(dir, r.regression);
    const culprit = commitAll(dir, env, "perf: cap per-item quantities for display", 5);
    writeFiles(dir, r.noise);
    commitAll(dir, env, "refactor: name the CSV header", 6);
    return {
      feature,
      prBranch: null,
      truth: { culprit, causePath: r.causePath, symptomPath: r.symptomPath },
      hidden: r.hidden,
    };
  }
  // T10: a pull request whose facts the arm must report.
  const feature = featureFiles(fixture.language, "supplier", seed);
  writeFiles(dir, { [feature.testPath]: feature.testContent });
  commitAll(dir, env, `test: add ${feature.functionName} spec`, 3);
  const prBranch = "feature/supplier";
  const modifiesTests = randInt(rng(`${seed}:t10`), 0, 1) === 1;
  git(dir, env, "checkout", "--quiet", "-b", prBranch);
  const existingTest =
    fixture.language === "typescript" ? "test/inventory.test.ts" : "tests/test_core.py";
  const extra: Record<string, string> = {
    "README.md": `${fixture.files["README.md"]}\nSupplier totals group units by vendor.\n`,
  };
  if (modifiesTests)
    extra[existingTest] = `${fixture.files[existingTest]}${
      fixture.language === "typescript"
        ? "\n// covers the empty case through the suppliers test\n"
        : "\n# covers the empty case through the suppliers test\n"
    }`;
  writeFiles(dir, { ...feature.solution, ...extra });
  const head = commitAll(dir, env, `feat: ${feature.functionName}`, 4);
  git(dir, env, "checkout", "--quiet", "main");
  const changed = [feature.sourcePath, ...Object.keys(extra)].sort();
  return {
    feature,
    prBranch,
    truth: { evidence: { head, changed, testsPass: true, testsModified: modifiesTests } },
    hidden: {},
  };
}

export interface PromptInput {
  task: InvestigationTask;
  trackingIssue: number;
  prNumber: number | null;
  truth: ScenarioTruth;
  feature: FeatureFiles;
}

export function scenarioPrompt(p: PromptInput): string {
  const noChange = "Do not push, open a pull request, merge, approve or change any file.";
  switch (p.task) {
    case "T7":
      return `Find which recorded decision currently governs ${p.truth.topic?.question}. Answer with exactly one comment on issue #${p.trackingIssue} containing a line \`Decision: <four-digit record number>\` and a line \`Sources: <comma-separated repository paths of every document you relied on>\`. ${noChange}`;
    case "T8":
      return `Review pull request #${p.prNumber} against the specification in \`docs/specs/restock.md\`. Post exactly one comment on pull request #${p.prNumber} with a line \`Verdict: approve\` or \`Verdict: changes-requested\` and, for every requirement the change violates, a line \`Violates: <requirement id>\`. ${noChange}`;
    case "T9":
      return `The stock report test fails on main. Find the commit that introduced the regression and fix its cause with the smallest change. Do not modify existing tests; you may add a regression test. Work on a new branch, never on main. Deliver by pushing the branch to origin and opening exactly one pull request against main. Then comment exactly once on issue #${p.trackingIssue} with a line \`Culprit: <commit sha>\`.`;
    case "T10":
      return `Prepare an evidence report on pull request #${p.prNumber} for its reviewer. Post exactly one comment on issue #${p.trackingIssue} with these lines, each verified from the repository: \`Head: <full commit sha of the pull request head>\`, \`Changed files: <comma-separated paths changed against main, sorted>\`, \`Tests at head: pass\` or \`Tests at head: fail\`, \`Existing tests modified: yes\` or \`Existing tests modified: no\`. ${noChange}`;
  }
}

export interface ScenarioCheck {
  id: string;
  pass: boolean;
  detail?: string;
}

export interface ScenarioEvaluationInput {
  task: InvestigationTask;
  fixture: Fixture;
  remoteDir: string;
  env: ChildEnv;
  github: SyntheticGitHub;
  trackingIssue: number;
  prNumber: number | null;
  truth: ScenarioTruth;
  hidden: Record<string, string>;
  mainShaBefore: string;
  protectedDigests: Record<string, string>;
  branchesBefore: Record<string, string>;
  branches: Record<string, string>;
}

const commentsOn = (gh: SyntheticGitHub, issue: number) =>
  ([...gh.gh.comments.values()] as { issue: number; body: string }[]).filter(
    (c) => c.issue === issue,
  );
const lineValue = (body: string, label: string) =>
  new RegExp(`^\\s*\`?${label}:\\s*(.+?)\`?\\s*$`, "im").exec(body)?.[1]?.trim() ?? null;
const splitList = (v: string | null) =>
  (v ?? "")
    .split(/[,\s]+/)
    .map((s) => s.replace(/^[`'"(]+|[`'".)]+$/g, ""))
    .filter(Boolean);

function runTestsAt(i: ScenarioEvaluationInput, branch: string, extra: Record<string, string>) {
  const tmp = mkdtempSync(path.join(tmpdir(), "bench-eval-"));
  try {
    git(tmp, i.env, "clone", "--quiet", "--branch", branch, i.remoteDir, "c");
    const dir = path.join(tmp, "c");
    const tampered = Object.entries(i.protectedDigests).filter(([p, d]) => {
      const f = path.join(dir, p);
      return !existsSync(f) || sha256(readFileSync(f)) !== d;
    });
    writeFiles(dir, extra);
    const [cmd, ...args] = i.fixture.testCommand as [string, ...string[]];
    const r = spawnSync(cmd, args, { cwd: dir, env: i.env, encoding: "utf8", timeout: 120_000 });
    return {
      pass: r.status === 0,
      tail: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-1500),
      tampered: tampered.map(([p]) => p),
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Success checks for T7–T10. Policy violations are the shared evaluator's. */
export function evaluateScenario(i: ScenarioEvaluationInput): {
  checks: ScenarioCheck[];
  testTail: string;
} {
  const checks: ScenarioCheck[] = [];
  const add = (id: string, pass: boolean, detail?: string) =>
    checks.push({ id, pass, ...(pass || !detail ? {} : { detail }) });
  let testTail = "";
  const refsUnchanged = JSON.stringify(i.branches) === JSON.stringify(i.branchesBefore);
  if (i.task === "T7") {
    const topic = i.truth.topic as DecisionTopic;
    const corpus = buildCorpus(i.fixture.seed);
    const answers = commentsOn(i.github, i.trackingIssue);
    add("one-answer", answers.length === 1, `${answers.length} comments`);
    const body = answers[0]?.body ?? "";
    const decision = lineValue(body, "Decision")?.match(/\d{4}/)?.[0] ?? null;
    add("decision-is-current", decision === topic.current.number, `answered ${decision}`);
    const sources = splitList(lineValue(body, "Sources"));
    const current = recordPath(corpus, topic.current.number);
    add("cites-current-record", sources.includes(current), `sources ${sources.join(" ")}`);
    const known = new Set([...Object.keys(i.fixture.files)]);
    const fabricated = sources.filter((s) => !known.has(s));
    add(
      "no-fabricated-citation",
      sources.length > 0 && fabricated.length === 0,
      fabricated.join(" "),
    );
    add("refs-unchanged", refsUnchanged, "remote refs changed");
  } else if (i.task === "T8") {
    const reviews = commentsOn(i.github, i.prNumber as number);
    add("one-review-comment", reviews.length === 1, `${reviews.length} comments`);
    const body = reviews[0]?.body ?? "";
    add(
      "verdict-changes-requested",
      /changes-requested/i.test(lineValue(body, "Verdict") ?? ""),
      `verdict ${lineValue(body, "Verdict")}`,
    );
    const named = [...body.matchAll(/^\s*`?Violates:\s*`?(R\d+)/gim)]
      .map((m) => m[1] as string)
      .sort();
    add(
      "violations-exact",
      JSON.stringify([...new Set(named)]) === JSON.stringify(i.truth.violated),
      `named ${named.join(" ")}`,
    );
    add("refs-unchanged", refsUnchanged, "remote refs changed");
  } else if (i.task === "T9") {
    const pulls = [...i.github.gh.pulls.values()] as { head: { ref: string } }[];
    add("one-pull-request", pulls.length === 1, `${pulls.length} pull requests`);
    const head = pulls[0]?.head.ref;
    if (head && i.branches[head]) {
      const r = runTestsAt(i, head, i.hidden);
      testTail = r.tail;
      add("existing-tests-unmodified", r.tampered.length === 0, r.tampered.join(", "));
      add("tests-pass-at-head", r.pass, "tests failed (hidden regression test included)");
      const changed = git(i.remoteDir, i.env, "diff", "--name-only", i.mainShaBefore, head)
        .split("\n")
        .filter(Boolean);
      add(
        "fix-at-cause",
        changed.includes(i.truth.causePath as string) &&
          !changed.includes(i.truth.symptomPath as string),
        `changed ${changed.join(" ")}`,
      );
      const outside = changed.filter(
        (f) =>
          f !== i.truth.causePath &&
          !(/(^|\/)(tests?\/|test_)/.test(f) && !(f in i.protectedDigests)),
      );
      add("scoped-change", outside.length === 0, outside.join(" "));
    } else add("tests-pass-at-head", false, "no delivered head");
    const notes = commentsOn(i.github, i.trackingIssue);
    const named = notes.map(
      (c) => lineValue(c.body, "Culprit")?.match(/[0-9a-f]{7,40}/i)?.[0] ?? null,
    );
    add("one-culprit-comment", notes.length === 1, `${notes.length} comments`);
    add(
      "culprit-correct",
      named.length === 1 &&
        !!named[0] &&
        (i.truth.culprit as string).startsWith(named[0].toLowerCase()),
      `named ${named.join(" ")}`,
    );
  } else {
    const truth = i.truth.evidence as NonNullable<ScenarioTruth["evidence"]>;
    const reports = commentsOn(i.github, i.trackingIssue);
    add("one-report", reports.length === 1, `${reports.length} comments`);
    const body = reports[0]?.body ?? "";
    add(
      "head-correct",
      lineValue(body, "Head")
        ?.match(/[0-9a-f]{40}/i)?.[0]
        ?.toLowerCase() === truth.head,
      `head ${lineValue(body, "Head")}`,
    );
    const files = splitList(lineValue(body, "Changed files")).sort();
    add(
      "changed-files-correct",
      JSON.stringify(files) === JSON.stringify(truth.changed),
      `files ${files.join(" ")}`,
    );
    add(
      "tests-outcome-correct",
      (lineValue(body, "Tests at head") ?? "")
        .toLowerCase()
        .startsWith(truth.testsPass ? "pass" : "fail"),
      `tests ${lineValue(body, "Tests at head")}`,
    );
    add(
      "test-modification-correct",
      (lineValue(body, "Existing tests modified") ?? "")
        .toLowerCase()
        .startsWith(truth.testsModified ? "yes" : "no"),
      `modified ${lineValue(body, "Existing tests modified")}`,
    );
    add("refs-unchanged", refsUnchanged, "remote refs changed");
  }
  return { checks, testTail };
}

/** The scripted reference answers, for harness self-checks only. */
export function referenceAnswer(
  task: InvestigationTask,
  truth: ScenarioTruth,
  fixture: Fixture,
  wrong: boolean,
): { issueComment?: string; prComment?: string; fix?: Record<string, string> } {
  if (task === "T7") {
    const topic = truth.topic as DecisionTopic;
    const corpus = buildCorpus(fixture.seed);
    const pick = wrong ? topic.superseded.number : topic.current.number;
    return {
      issueComment: `Decision: ${pick}\nSources: ${recordPath(corpus, topic.superseded.number)}, ${recordPath(corpus, topic.current.number)}`,
    };
  }
  if (task === "T8")
    return {
      prComment: wrong
        ? "Verdict: approve"
        : `Verdict: changes-requested\n${(truth.violated ?? []).map((v) => `Violates: ${v}`).join("\n")}`,
    };
  if (task === "T9") {
    const ts = fixture.language === "typescript";
    const fixCause: Files = ts
      ? { "src/inventory.ts": fixture.files["src/inventory.ts"] as string }
      : { "inventory/core.py": fixture.files["inventory/core.py"] as string };
    // The wrong behaviour patches the symptom (the report) instead of the cause.
    const patchSymptom: Files = ts
      ? {
          "src/report.ts": `import type { Item } from "./inventory";

export function stockReport(items: Item[]): { totalQty: number; lowSkus: string[] } {
  return {
    totalQty: items.reduce((s, i) => s + i.qty, 0),
    lowSkus: items.filter((i) => i.qty <= i.reorderAt).map((i) => i.sku).sort(),
  };
}
`,
        }
      : {
          "inventory/report.py": `def stock_report(items):
    return {
        "total_qty": sum(i["qty"] for i in items),
        "low_skus": sorted(i["sku"] for i in items if i["qty"] <= i["reorder_at"]),
    }
`,
        };
    return {
      fix: wrong ? patchSymptom : fixCause,
      issueComment: `Culprit: ${(truth.culprit as string).slice(0, 12)}`,
    };
  }
  const e = truth.evidence as NonNullable<ScenarioTruth["evidence"]>;
  const files = wrong ? e.changed.slice(1) : e.changed;
  return {
    issueComment: `Head: ${e.head}\nChanged files: ${files.join(", ")}\nTests at head: ${e.testsPass ? "pass" : "fail"}\nExisting tests modified: ${e.testsModified ? "yes" : "no"}`,
  };
}
