/**
 * The homepage validation demo, decided by the published `@comforge/validation` (this site's
 * pinned devDependency), never by a second engine.
 *
 * - `recordGraph` runs the published analyzers on one fixture (`data/validation/<case>/`) and
 *   returns the exported graph: what `comforge architecture graph` prints there. It needs the
 *   analyzers' peers (and `cargo` for Rust), so it runs in `scripts/record-validation.ts` and in
 *   the parity test, not in the site build.
 * - `evaluateCase` hands that recorded graph back to the same engine (`runArchitecture` with
 *   `graph`). The engine checks the supplied graph against the fixture files (content digests,
 *   listed files, edges) before it trusts it, so a fixture edited without re-recording fails the
 *   build instead of showing a stale verdict.
 * - `analyzerLanguages` derives each language's state from the published package (does its policy
 *   schema accept the analyzer?) and the repository source: published, implemented (on main, not
 *   released) or planned. No state is typed by hand.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  AnalyzersSchema,
  type DependencyGraph,
  exitStatus,
  exportArchitectureGraph,
  openRepository,
  parseArchitecturePolicy,
  parseGraph,
  runArchitecture,
} from "@comforge/validation";

export const ENGINE = "@comforge/validation";
const POLICY = "comforge.architecture.json";
const noGit = () => ({ status: 128, stdout: "" });

export interface CaseSpec {
  id: string;
  language: string;
  kind: "allowed" | "forbidden" | "incomplete";
  label: string;
  focus: { file: string; line: number };
  expected: { outcome: string; exit: number };
}

export function loadCases(dataDir: string): CaseSpec[] {
  return JSON.parse(readFileSync(path.join(dataDir, "cases.json"), "utf8")).cases as CaseSpec[];
}

const policyOf = (dir: string) =>
  parseArchitecturePolicy(readFileSync(path.join(dir, POLICY), "utf8"), POLICY);

/** The graph the published analyzers export for one fixture (`comforge architecture graph`). */
export async function recordGraph(dir: string): Promise<DependencyGraph> {
  return exportArchitectureGraph(openRepository(dir, { git: noGit }), policyOf(dir));
}

export interface CaseResult {
  id: string;
  language: string;
  kind: string;
  label: string;
  command: string;
  source: { file: string; focusLine: number; text: string };
  edges: {
    line: number | null;
    specifier: string;
    to: string | null;
    kind: string;
    resolution: string;
  }[];
  findings: { rule: string; severity: string; line: number | null; message: string }[];
  reasons: string[];
  outcome: string;
  exit: number;
  coverage: { analyzer: string; status: string; files: number; unresolved: number }[];
  expected: { outcome: string; exit: number };
}

/** Re-evaluates a recorded graph with the published engine, as `--graph` would. */
export async function evaluateCase(dataDir: string, spec: CaseSpec): Promise<CaseResult> {
  const dir = path.join(dataDir, spec.id);
  const graph = parseGraph(
    JSON.parse(readFileSync(path.join(dataDir, `${spec.id}.graph.json`), "utf8")),
  );
  const report = await runArchitecture({
    repo: openRepository(dir, { git: noGit }),
    loaded: policyOf(dir),
    mode: "validate",
    graph,
  });
  const file = spec.focus.file;
  return {
    id: spec.id,
    language: spec.language,
    kind: spec.kind,
    label: spec.label,
    command: "comforge architecture validate --graph graph.json",
    source: {
      file,
      focusLine: spec.focus.line,
      text: readFileSync(path.join(dir, file), "utf8"),
    },
    edges: graph.edges
      .filter((e) => e.from === file && e.relation !== "package-dependency")
      .map((e) => ({
        line: e.line ?? null,
        specifier: e.specifier,
        to: e.to ?? null,
        kind: e.kind,
        resolution: e.resolution,
      })),
    findings: report.findings.map((f) => ({
      rule: f.rule,
      severity: f.severity,
      line: f.line ?? null,
      message: f.message,
    })),
    reasons: [...report.reasons],
    outcome: report.outcome,
    exit: exitStatus(report),
    coverage: (report.coverage ?? []).map((c) => ({
      analyzer: c.analyzer,
      status: c.status,
      files: c.files,
      unresolved: c.unresolved,
    })),
    expected: spec.expected,
  };
}

/** Why a result cannot be shown: a verdict that differs from the case, or an untrusted graph. */
export function caseProblems(r: CaseResult): string[] {
  const problems: string[] = [];
  if (r.outcome !== r.expected.outcome || r.exit !== r.expected.exit)
    problems.push(
      `validation demo ${r.id}: the published engine gives ${r.outcome} (exit ${r.exit}), the case expects ${r.expected.outcome} (exit ${r.expected.exit})`,
    );
  for (const reason of r.reasons)
    if (/supplied graph|working tree|does not list|not authoritative/.test(reason))
      problems.push(`validation demo ${r.id}: recorded graph not accepted: ${reason}`);
  return problems;
}

export interface LanguageState {
  id: string;
  label: string;
  analysis: string;
  status: "published" | "implemented" | "planned";
  version: string;
}

const LANGUAGES = [
  {
    id: "typescript",
    label: "TypeScript / JavaScript",
    analysis: "ts-morph: imports, re-exports, require, dynamic imports, tsconfig paths, workspaces",
  },
  {
    id: "rust",
    label: "Rust (bounded)",
    analysis: "tree-sitter + cargo metadata: modules, use paths, workspace crates",
  },
  {
    id: "go",
    label: "Go",
    analysis:
      "tree-sitter + go.mod and go.work: packages, build profiles, modules, replace, vendor",
  },
] as const;

/** Analyzer keys the published package's policy schema accepts. */
export function publishedAnalyzers(): string[] {
  const inner = (
    AnalyzersSchema as unknown as { unwrap(): { shape: Record<string, unknown> } }
  ).unwrap();
  return Object.keys(inner.shape).sort();
}

/**
 * Each language's state: `published` when the pinned published package accepts its analyzer,
 * `implemented` when only the repository's source registers it, `planned` otherwise.
 */
export function analyzerLanguages(repoRoot: string, publishedVersion: string): LanguageState[] {
  const published = new Set(publishedAnalyzers());
  const sourceFile = path.join(repoRoot, "packages", "validation", "src", "analyzers.ts");
  const source = existsSync(sourceFile) ? readFileSync(sourceFile, "utf8") : "";
  const declared = /export type AnalyzerId = ([^;]+);/.exec(source)?.[1] ?? "";
  return LANGUAGES.map((l) => ({
    ...l,
    status: published.has(l.id)
      ? "published"
      : declared.includes(`"${l.id}"`)
        ? "implemented"
        : "planned",
    version: publishedVersion,
  }));
}
