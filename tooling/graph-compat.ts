/**
 * Graph compatibility between the published @comforge/validation (through its CLI) and the
 * candidate, in both directions, on the sanitized adoption fixture. Issue #122, revision L1.
 *
 *   bun tooling/graph-compat.ts [--out evidence/validation-polyglot-hardening-001/graph-compat.json]
 *
 * Each case exports a graph with one CLI (`architecture graph --json`) and supplies it to the other
 * (`architecture validate --graph FILE --json`), recording exit status, outcome and the reasons or
 * error. Policies: `rust-dependencies` (Go + Rust, package-level rules, which both versions accept)
 * and `ts-go-only` (no Rust analyzer and no symbol rule). Maintainer tooling.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ROOT = path.resolve(import.meta.dir, "..");
const CLI = {
  published: path.join(ROOT, "harness/node_modules/@comforge/cli/dist/cli.js"),
  candidate: path.join(ROOT, "packages/cli/src/cli.ts"),
} as const;
const dir = mkdtempSync(path.join(tmpdir(), "comforge-graph-compat-"));
cpSync(path.join(ROOT, "tests/validation/fixtures/adoption-regression"), dir, { recursive: true });
spawnSync("git", ["init", "-q"], { cwd: dir });
const trusted = {
  graphImport: {
    trustedProducers: [{ producer: "@comforge/validation", reason: "this experiment" }],
  },
};
const policies = {
  "rust-dependencies": {
    schema: "comforge-architecture-policy/v1",
    analyzers: { go: {}, rust: { workspace: "crates/engine" } },
    ...trusted,
    domains: [
      { id: "kernel", root: "internal/kernel", description: "kernel" },
      { id: "engine", root: "crates/engine", description: "engine" },
    ],
    rules: [
      {
        id: "engine-no-io",
        type: "restricted-dependency",
        severity: "error",
        from: ["crates/engine/**"],
        packages: ["std::net"],
      },
    ],
  },
  "ts-go-only": {
    schema: "comforge-architecture-policy/v1",
    analyzers: { go: {} },
    ...trusted,
    domains: [{ id: "kernel", root: "internal/kernel", description: "kernel" }],
    rules: [
      {
        id: "kernel-no-database",
        type: "restricted-dependency",
        severity: "error",
        from: ["internal/kernel/**"],
        packages: ["database/sql"],
      },
    ],
  },
};
for (const [name, policy] of Object.entries(policies))
  writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(policy));
const run = (cli: string, args: string[]) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(r.stdout || r.stderr);
  } catch {}
  return { status: r.status, body, raw: r.stdout };
};
const cases = [];
for (const policy of Object.keys(policies))
  for (const [writer, reader] of [
    ["candidate", "published"],
    ["published", "candidate"],
    ["candidate", "candidate"],
  ] as const) {
    const exported = run(CLI[writer], [
      "architecture",
      "graph",
      "--json",
      "--policy",
      `${policy}.json`,
    ]);
    const file = path.join(dir, `${policy}-${writer}.graph.json`);
    writeFileSync(file, exported.raw);
    const read = run(CLI[reader], [
      "architecture",
      "validate",
      "--json",
      "--policy",
      `${policy}.json`,
      "--graph",
      file,
    ]);
    const graph = exported.body as { analyzers?: { id: string; facts?: string[] }[] };
    cases.push({
      policy,
      writer,
      reader,
      exported: {
        exit: exported.status,
        analyzers: graph.analyzers?.map(
          (a) => `${a.id}${a.facts ? ` facts=${a.facts.join(",")}` : ""}`,
        ),
      },
      read: {
        exit: read.status,
        outcome: read.body.outcome,
        reasons: read.body.reasons,
        error: read.body.error,
        issues: (read.body.detail as { issues?: string[] } | undefined)?.issues?.slice(0, 3),
      },
    });
  }
rmSync(dir, { recursive: true, force: true });
const text = `${JSON.stringify({ tool: "tooling/graph-compat.ts", cases }, null, 2)}\n`;
const out = arg("--out");
if (out) writeFileSync(out, text);
console.log(
  cases
    .map(
      (c) =>
        `${c.policy}: ${c.writer} -> ${c.reader}: exit ${c.read.exit} ${c.read.outcome ?? c.read.error ?? ""}`,
    )
    .join("\n"),
);
