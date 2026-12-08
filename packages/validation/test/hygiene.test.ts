import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { exitStatus, type Report } from "../src/contracts.ts";
import { runHygiene } from "../src/hygiene.ts";
import { parseHygienePolicy } from "../src/policy.ts";
import { openRepository, type StagedChange } from "../src/repository.ts";
import { fixture } from "./fixtures.ts";

const BIG = "x".repeat(2048);
const fx = fixture({
  "docs/ok.md": "Status: done. See `scripts/tools/run.ts` and `out/report.json`.\n",
  "docs/broken.md":
    "See `scripts/tools/gone.ts` and `scripts/tools/known-gone.ts`.\n<!-- gen -->`scripts/tools/generated.ts`<!-- /gen -->\n",
  "docs/old/archive/history.md": "See `scripts/tools/ancient.ts`.\n",
  "docs/new.md": "Just prose.\n",
  "docs/dup.md": "Status: done. See `scripts/tools/run.ts` and `out/report.json`.\n",
  "scripts/tools/run.ts": "export {};\n",
  "scripts/tools/new.ts": "/**\n * @meta\n * ticket: T-1\n * retention: forever\n */\nexport {};\n",
  "scripts/tools/bare.ts": "export {};\n",
  "scripts/archive/old.ts": "export {};\n",
  "src/active.ts": 'import { old } from "../scripts/archive/old";\nexport const a = old;\n',
  "src/clean.ts": "export const c = 1;\n",
  "src/evaluator.ts": 'import { primitive } from "./primitives";\nexport const e = primitive;\n',
  "src/owner.ts": 'import { primitive } from "./primitives";\nexport const o = primitive;\n',
  "src/primitives.ts": "export const primitive = 1;\n",
  "package.json": JSON.stringify({
    scripts: { ok: "bun scripts/tools/run.ts", bad: "bun scripts/archive/old.ts" },
  }),
  Dockerfile: "FROM oven/bun:1.4.1-debian AS base\n",
  ".github/workflows/ci.yml": "steps:\n  - with:\n      bun-version: 1.4.0\n",
  ".github/workflows/deploy.yaml": "steps:\n  - with:\n      bun-version: latest\n",
  "agents/pinned.md": "---\nname: a\nmodel: sonnet\n---\n",
  "agents/inherit.md": "---\nname: b\nmodel: inherit\n---\n",
  "agents/none.md": "---\nname: c\n---\n",
  "agents/excused.md": "---\nname: d\n---\n",
  "data/canonical.json": "{}\n",
  "data/big.bin": BIG,
  "data/human-judgments.json": "{}\n",
  "data/copy-a.json": '{"same":1}\n',
  "data/copy-b.json": '{"same":1}\n',
});
afterAll(() => fx.cleanup());

const policy = {
  schema: "comforge-hygiene-policy/v1",
  files: {
    ignoreDirectories: ["node_modules", ".git"],
    archive: {
      directoryNames: ["archive"],
      patterns: ["scripts/archive/", "**/docs/*/**/archive/**"],
    },
  },
  relevantPaths: ["docs/", "scripts/", "src/", "data/", "package.json", "Dockerfile", ".github/"],
  localOnly: { patterns: ["out/"], tracked: [] },
  pathSets: {
    canonical: [
      { path: "data/canonical.json", reason: "the canonical dataset" },
      { path: "data/missing.json", reason: "a protected file that is gone" },
    ],
    judgments: [{ regex: "judg(e)?ment", flags: "i", reason: "human-graded judgments" }],
  },
  analyzers: { typescript: { extensions: [".ts"] } },
  rules: [
    { id: "exists", type: "path-exists", severity: "error", set: "canonical" },
    { id: "protected", type: "protected-change", severity: "error", set: "canonical" },
    { id: "judgments", type: "protected-change", severity: "error", set: "judgments" },
    {
      id: "refs",
      type: "reference-integrity",
      severity: "error",
      sources: ["docs/**/*.md"],
      references: { prefixes: ["scripts", "out"], extensions: ["ts", "json"] },
      ignoreRegions: [{ start: "<!-- gen -->", end: "<!-- /gen -->" }],
      exceptions: [
        {
          path: "docs/broken.md",
          target: "scripts/tools/known-gone.ts",
          reason: "deleted with a note",
        },
        { path: "docs/broken.md", target: "scripts/tools/never-referenced.ts", reason: "stale" },
      ],
    },
    {
      id: "local",
      type: "reference-integrity",
      severity: "warning",
      sources: ["docs/**/*.md"],
      references: { prefixes: ["scripts", "out"], extensions: ["ts", "json"] },
      targets: "local-only",
    },
    { id: "commands", type: "command-target", severity: "error" },
    {
      id: "archive-imports",
      type: "import-restriction",
      severity: "error",
      from: ["src/**"],
      specifier: { regex: "/archive/" },
    },
    {
      id: "symbols",
      type: "restricted-symbol-import",
      severity: "error",
      files: ["src/evaluator.ts", "src/owner.ts"],
      exempt: ["src/owner.ts"],
      names: ["primitive"],
    },
    {
      id: "pins",
      type: "version-pin-consistency",
      severity: "error",
      subject: "Bun",
      sources: [
        { files: ["Dockerfile"], regex: "^FROM\\s+oven\\/bun:([^\\s@-]+)", flags: "im" },
        {
          files: [".github/workflows/*.{yml,yaml}"],
          regex: "^\\s*bun-version:\\s*[\"']?([^\"'\\s#]+)",
          flags: "m",
        },
      ],
    },
    {
      id: "unreferenced",
      type: "unreferenced-new-file",
      severity: "warning",
      files: ["scripts/**/*.ts"],
      haystack: ["docs/**/*.md", "package.json"],
    },
    {
      id: "large",
      type: "large-file",
      severity: "warning",
      maxBytes: 1024,
      exclude: [],
      allow: [],
    },
    {
      id: "duplicate",
      type: "duplicate-content",
      severity: "warning",
      files: ["data/**", "docs/**"],
    },
    {
      id: "status",
      type: "required-pattern",
      severity: "warning",
      files: ["docs/**/*.md"],
      regex: "^status:",
      flags: "im",
    },
    {
      id: "meta",
      type: "metadata-block",
      severity: "warning",
      files: ["scripts/**/*.ts"],
      marker: "@meta",
      fields: [
        { name: "ticket", required: true },
        { name: "status", required: true },
        { name: "retention", required: true, allowed: ["keep", "ephemeral"] },
      ],
    },
    {
      id: "models",
      type: "frontmatter-field",
      severity: "warning",
      files: ["agents/*.md"],
      field: "model",
      disallow: ["inherit"],
      exceptions: [{ path: "agents/excused.md", reason: "documented exception" }],
    },
  ],
  plan: {
    targets: ["data/**", "scripts/**"],
    references: ["docs/**/*.md", "package.json"],
    keep: [
      { set: "canonical", reason: "canonical asset" },
      { set: "judgments", reason: "human judgment" },
    ],
  },
};

const loaded = (overrides: Record<string, unknown> = {}) =>
  parseHygienePolicy(JSON.stringify({ ...policy, ...overrides }), "comforge.hygiene.json");
const run = (mode: "check" | "validate" | "plan", staged?: StagedChange[], git = true) =>
  runHygiene({ repo: fx.repo({ ...(staged && { staged }), git }), loaded: loaded(), mode });
const by = (r: Report, rule: string) =>
  r.findings
    .filter((f) => f.rule === rule)
    .map((f) => `${f.path ?? ""}${f.code ? ` [${f.code}]` : ""}`);

describe("hygiene validate", async () => {
  const r = await run("validate");

  test("repository-wide rules", () => {
    expect(by(r, "exists")).toEqual(["data/missing.json"]);
    expect(by(r, "refs")).toEqual(["docs/broken.md [missing]"]);
    expect(r.findings.find((f) => f.rule === "refs")?.message).toContain("scripts/tools/gone.ts");
    expect(by(r, "local")).toEqual([
      "docs/dup.md [local-only-absent]",
      "docs/ok.md [local-only-absent]",
    ]);
    expect(by(r, "commands")).toEqual(["package.json"]);
    expect(by(r, "archive-imports")).toEqual(["src/active.ts"]);
    expect(by(r, "symbols")).toEqual(["src/evaluator.ts"]);
    expect(by(r, "pins")).toEqual([
      ".github/workflows/ci.yml [drift]",
      ".github/workflows/deploy.yaml [inexact]",
    ]);
    expect(by(r, "models")).toEqual(["agents/inherit.md [disallowed]", "agents/none.md [missing]"]);
  });

  test("staged-only rules are silent in validate", () => {
    for (const rule of [
      "protected",
      "judgments",
      "unreferenced",
      "large",
      "duplicate",
      "status",
      "meta",
    ])
      expect(by(r, rule)).toEqual([]);
  });

  test("unused exceptions are reported; used ones are not", () => {
    expect(
      r.findings.filter((f) => f.rule === "policy/unused-exception").map((f) => f.message),
    ).toEqual([
      'exception on rule "refs" matched nothing (docs/broken.md → scripts/tools/never-referenced.ts) — remove it, so the policy cannot silently allow a future violation',
    ]);
  });

  test("fails (exit 1), deterministically", async () => {
    expect([r.outcome, exitStatus(r)]).toEqual(["fail", 1]);
    expect(await run("validate")).toEqual(r);
  });
});

describe("hygiene check", () => {
  test("skips when nothing relevant is staged", async () => {
    const r = await run("check", [{ path: "README.md", status: "M" }]);
    expect([r.outcome, exitStatus(r)]).toEqual(["skipped", 0]);
  });

  test("staged additions, deletions and renames", async () => {
    const r = await run("check", [
      { path: "data/canonical.json", status: "D" },
      { path: "data/judgments-v2.json", status: "R", renamedFrom: "data/human-judgments.json" },
      { path: "scripts/tools/new.ts", status: "A" },
      { path: "scripts/tools/bare.ts", status: "A" },
      { path: "data/big.bin", status: "A" },
      { path: "data/copy-b.json", status: "A" },
      { path: "docs/new.md", status: "A" },
      { path: "docs/dup.md", status: "A" },
    ]);
    expect(by(r, "protected")).toEqual(["data/canonical.json [deleted]"]);
    expect(by(r, "judgments")).toEqual(["data/human-judgments.json [renamed]"]);
    expect(by(r, "unreferenced")).toEqual(["scripts/tools/bare.ts", "scripts/tools/new.ts"]);
    expect(by(r, "large")).toEqual(["data/big.bin"]);
    expect(by(r, "duplicate")).toEqual(["data/copy-b.json", "docs/dup.md"]);
    expect(by(r, "status")).toEqual(["docs/new.md"]);
    expect(by(r, "meta")).toEqual([
      "scripts/tools/bare.ts [missing]",
      "scripts/tools/new.ts [malformed]",
    ]);
    expect(r.findings.find((f) => f.code === "malformed")?.message).toBe(
      '@meta metadata block present but malformed: missing required field: status; invalid retention value "forever" — must be one of: keep, ephemeral',
    );
    expect(by(r, "refs")).toEqual([]); // the staged docs reference nothing missing
    expect(r.findings.some((f) => f.rule === "policy/unused-exception")).toBe(false);
  });

  test("no analyzer is loaded when no staged file can match an import rule", async () => {
    const r = await runHygiene({
      repo: fx.repo({ staged: [{ path: "src/clean.ts", status: "M" }] }),
      loaded: loaded({ rules: [policy.rules.find((x) => x.id === "archive-imports")] }),
      mode: "check",
      loadAnalyzer: async () => {
        throw new Error("the analyzer must not be loaded");
      },
    });
    expect([r.outcome, r.findings]).toEqual(["pass", []]);
  });

  test("version pins are checked in check only when a pin source is staged", async () => {
    expect(by(await run("check", [{ path: "docs/ok.md", status: "M" }]), "pins")).toEqual([]);
    expect(by(await run("check", [{ path: "Dockerfile", status: "M" }]), "pins").length).toBe(2);
  });
});

describe("plan", () => {
  test("classifies without changing anything", async () => {
    const r = await run("plan");
    const plan = r.plan as {
      counts: Record<string, number>;
      entries: { path: string; classification: string; reason: string }[];
    };
    expect(plan.entries.map((e) => `${e.path} ${e.classification}`)).toEqual([
      "data/big.bin REVIEW_REQUIRED",
      "data/canonical.json KEEP",
      "data/copy-a.json REVIEW_REQUIRED",
      "data/copy-b.json REVIEW_REQUIRED",
      "data/human-judgments.json KEEP",
      "scripts/tools/bare.ts SAFE_DELETE_CANDIDATE", // byte-identical to the referenced run.ts
      "scripts/tools/new.ts REVIEW_REQUIRED",
      "scripts/tools/run.ts KEEP",
    ]);
    expect(r.findings).toEqual([]);
    expect(exitStatus(r)).toBe(0);
  });
});

describe("history-based rules", () => {
  test("without Git, a history rule makes the run incomplete instead of passing", async () => {
    const r = await runHygiene({
      repo: fx.repo({ git: false }),
      loaded: loaded({
        rules: [
          { id: "deleted", type: "deleted-reference", severity: "warning", sources: ["src/**"] },
        ],
      }),
      mode: "validate",
    });
    expect([r.outcome, r.reasons]).toEqual([
      "incomplete",
      ["git is unavailable, so history-based rules cannot run"],
    ]);
  });

  test("comments referencing files Git deleted (real repository)", async () => {
    const f = fixture({
      "src/keep.ts": "export const k = 1;\n",
      "src/gone.ts": "export const g = 1;\n",
    });
    const git = (...args: string[]) =>
      spawnSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.invalid",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd: f.root },
      );
    try {
      git("init", "-q");
      git("add", ".");
      git("commit", "-qm", "init");
      git("rm", "-q", "src/gone.ts");
      f.write(
        "src/keep.ts",
        "// moved from @/gone.ts, see ./keep.ts\nexport const k = 1; // not ./never-existed.ts\n",
      );
      git("add", ".");
      git("commit", "-qm", "delete");
      const r = await runHygiene({
        repo: openRepository(f.root),
        loaded: loaded({
          rules: [
            {
              id: "deleted",
              type: "deleted-reference",
              severity: "warning",
              sources: ["src/**/*.ts"],
              aliases: [{ prefix: "@/", target: "src/" }],
            },
          ],
        }),
        mode: "validate",
      });
      expect(r.findings.map((x) => `${x.path}:${x.line} ${x.message.split(" — ")[0]}`)).toEqual([
        'src/keep.ts:1 comment references "@/gone.ts", which git deleted (was src/gone.ts)',
      ]);
    } finally {
      f.cleanup();
    }
  });
});

describe("import-restriction specifier patterns", () => {
  test("an anchored specifier pattern fires (the text prefilter is skipped for it)", async () => {
    const policy = {
      schema: "comforge-hygiene-policy/v1",
      analyzers: { typescript: { extensions: [".ts"] } },
      rules: [
        {
          id: "no-lodash",
          type: "import-restriction",
          severity: "error",
          from: ["src/**"],
          specifier: { regex: "^lodash$" },
        },
      ],
    };
    const anchored = fixture({
      "src/a.ts": 'import _ from "lodash";\nexport const a = _;\n',
      "src/b.ts": 'import fp from "lodash/fp";\nexport const b = fp;\n',
    });
    try {
      const r = await runHygiene({
        repo: anchored.repo({ git: false }),
        loaded: parseHygienePolicy(JSON.stringify(policy), "comforge.hygiene.json"),
        mode: "validate",
      });
      expect(r.findings.map((f) => `${f.rule} ${f.path}:${f.line}`)).toEqual([
        "no-lodash src/a.ts:1",
      ]);
    } finally {
      anchored.cleanup();
    }
  });
});
