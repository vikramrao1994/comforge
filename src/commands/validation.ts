import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CliError, EXIT, fail } from "../errors.ts";
import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge hygiene` and `comforge architecture`: repository policy checks.
 *
 * The engines live in `@comforge/validation`, an optional package loaded on first use through a
 * specifier no bundler follows, so no other command depends on it. Its parsers (ts-morph,
 * tree-sitter) are optional peers of that package and load only when a policy configures them.
 *
 * Read-only: reports findings and classifications; never deletes, moves, rewrites or fixes a
 * file. Offline: no network, no model, no credentials. The policy file is repository
 * configuration — reviewed like code, never widened to make a check pass.
 */

export const HYGIENE_ACTIONS = ["check", "validate", "plan"] as const;
export const ARCHITECTURE_ACTIONS = ["check", "validate", "plan", "graph"] as const;
export type ValidationEngine = "hygiene" | "architecture";

const PACKAGE = "@comforge/validation";
const MAX_GRAPH_BYTES = 256 * 1024 * 1024;

interface Report {
  schema: string;
  engine: string;
  mode: string;
  outcome: "pass" | "fail" | "incomplete" | "skipped";
  [key: string]: unknown;
}
interface LoadedPolicy {
  identity: { path: string; digest: string };
  policy: unknown;
}
interface GitResult {
  status: number | null;
  stdout: string;
}
/** The parts of the optional package used here, typed locally so nothing is imported statically. */
interface ValidationModule {
  DEFAULT_POLICY_PATHS: Record<ValidationEngine, string>;
  PolicyError: new (...args: never[]) => Error & { issues: readonly string[] };
  GraphError: new (...args: never[]) => Error & { issues: readonly string[] };
  parseHygienePolicy(text: string, path: string): LoadedPolicy;
  parseArchitecturePolicy(text: string, path: string): LoadedPolicy;
  parseGraph(value: unknown): unknown;
  openRepository(root: string, options: { git: (args: readonly string[]) => GitResult }): unknown;
  runHygiene(options: Record<string, unknown>): Promise<Report>;
  runArchitecture(options: Record<string, unknown>): Promise<Report>;
  exportArchitectureGraph(repo: unknown, loaded: LoadedPolicy): Promise<unknown>;
  exitStatus(report: Report): number;
}

/**
 * The @comforge/validation version this CLI is released with (its exact peer dependency): what a
 * repository without a package.json runs through npx. A literal, kept equal by a test.
 */
export const VALIDATION_PEER_VERSION = "0.7.0";

/**
 * The optional peers each architecture analyzer loads (ranges as @comforge/validation declares
 * them, kept equal by a test). Only prebuilt grammars are used, so install scripts are never needed.
 */
export const ANALYZER_PEERS: Readonly<Record<"go" | "typescript" | "rust", readonly string[]>> = {
  go: ["web-tree-sitter@^0.27.2", "tree-sitter-go@^0.25.0"],
  rust: ["web-tree-sitter@^0.27.2", "tree-sitter-rust@^0.24.0"],
  typescript: ["ts-morph@^28.0.0"],
};

/** The exports this CLI calls; a package without them is an incompatible version. */
const REQUIRED_EXPORTS = [
  "parseHygienePolicy",
  "parseArchitecturePolicy",
  "parseGraph",
  "openRepository",
  "runHygiene",
  "runArchitecture",
  "exportArchitectureGraph",
  "exitStatus",
  "PolicyError",
  "GraphError",
  "DEFAULT_POLICY_PATHS",
] as const;

export interface ValidationLoader {
  /** Resolves the package without running it (throws when it is not installed). */
  resolve(specifier: string): string;
  load(specifier: string): Promise<unknown>;
}

const defaultLoader: ValidationLoader = {
  resolve: (specifier) => import.meta.resolve(specifier),
  load: (specifier) => import(specifier),
};

/**
 * Loads the optional package, telling three failures apart: not installed (resolution fails:
 * install advice), installed but failing to load (a missing transitive dependency, an exception
 * while initializing: the cause, never install advice) and installed but incompatible (an export
 * this CLI needs is missing).
 */
export async function loadValidation(
  loader: ValidationLoader = defaultLoader,
): Promise<ValidationModule> {
  try {
    loader.resolve(PACKAGE);
  } catch {
    return fail(
      "usage",
      `${PACKAGE} is not installed. It is optional: npm install --save-exact ${PACKAGE} (or: bun add --exact ${PACKAGE})`,
      { reason: "validation-not-installed", package: PACKAGE },
    );
  }
  let mod: unknown;
  try {
    mod = await loader.load(PACKAGE);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return fail(
      "io",
      `${PACKAGE} is installed but failed to load: ${error instanceof Error ? error.message : String(error)}`,
      {
        reason: "validation-load-failed",
        package: PACKAGE,
        ...(typeof code === "string" && { cause: code }),
      },
    );
  }
  const record = (mod ?? {}) as Record<string, unknown>;
  const missing = REQUIRED_EXPORTS.filter((name) => record[name] === undefined);
  if (missing.length > 0)
    return fail(
      "io",
      `${PACKAGE} is installed but does not provide ${missing.join(", ")}: install the version this CLI pins as its peer`,
      { reason: "validation-incompatible", package: PACKAGE, missing },
    );
  return mod as ValidationModule;
}

function repositoryRoot(rt: Runtime): string {
  const r = rt.run("git", ["rev-parse", "--show-toplevel"], { cwd: rt.cwd, env: rt.env });
  // Outside Git the engines still run; rules that need Git make the result incomplete.
  return r.status === 0 ? r.stdout.trim() : rt.cwd;
}

export interface ValidationOptions {
  engine: ValidationEngine;
  action: string;
  policy?: string;
  graph?: string;
}

export async function validation(rt: Runtime, o: ValidationOptions): Promise<CommandResult> {
  const v = await loadValidation();
  const root = repositoryRoot(rt);
  const policyFile = path.resolve(
    rt.cwd,
    o.policy ?? path.join(root, v.DEFAULT_POLICY_PATHS[o.engine]),
  );
  const policyLabel = path.relative(root, policyFile).split(path.sep).join("/");
  let text: string;
  try {
    text = readFileSync(policyFile, "utf8");
  } catch {
    return fail(
      "config-missing",
      `no ${o.engine} policy at ${policyLabel}; write one (see the @comforge/validation README) or pass --policy PATH`,
      {
        policy: policyLabel,
      },
    );
  }
  let loaded: LoadedPolicy;
  try {
    loaded =
      o.engine === "hygiene"
        ? v.parseHygienePolicy(text, policyLabel)
        : v.parseArchitecturePolicy(text, policyLabel);
  } catch (error) {
    if (error instanceof v.PolicyError)
      return fail("config-invalid", error.message, { issues: error.issues });
    throw error;
  }
  let graph: unknown;
  if (o.graph) {
    const file = path.resolve(rt.cwd, o.graph);
    try {
      if (statSync(file).size > MAX_GRAPH_BYTES)
        return fail("usage", `--graph ${o.graph} is larger than ${MAX_GRAPH_BYTES} bytes`);
      graph = v.parseGraph(JSON.parse(readFileSync(file, "utf8")));
    } catch (error) {
      if (error instanceof v.GraphError)
        return fail("validation-failed", error.message, { issues: error.issues });
      if (error instanceof CliError) throw error;
      return fail(
        "usage",
        `--graph ${o.graph} could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const repo = v.openRepository(root, {
    git: (args) => {
      const r = rt.run("git", args, { cwd: root, env: rt.env });
      return { status: r.status, stdout: r.stdout };
    },
  });
  if (o.action === "graph") {
    return {
      result: (graph ?? (await v.exportArchitectureGraph(repo, loaded))) as Record<string, unknown>,
    };
  }
  const run = o.engine === "hygiene" ? v.runHygiene : v.runArchitecture;
  const report = await run({ repo, loaded, mode: o.action, ...(graph !== undefined && { graph }) });
  const status = v.exitStatus(report);
  return {
    result: report as unknown as Record<string, unknown>,
    ...(status !== EXIT.ok && { exit: status }),
  };
}

interface RenderedFinding {
  rule: string;
  severity: string;
  path?: string;
  line?: number;
  message: string;
  remediation?: string;
}

/** Human rendering of a validation report; `--json`/`--agent` print the report itself. */
export function renderValidation(command: string, result: Record<string, unknown>): string {
  if (result.schema !== "comforge-validation-report/v1")
    return `${JSON.stringify(result, null, 2)}\n`;
  const summary = result.summary as { errors: number; warnings: number; rules: number };
  const lines = [
    `comforge ${command}: ${String(result.outcome)} — ${summary.errors} error(s), ${summary.warnings} warning(s), ${summary.rules} rule(s)`,
  ];
  for (const reason of (result.reasons as string[]) ?? [])
    lines.push(`  ${String(result.outcome)}: ${reason}`);
  for (const f of (result.findings as RenderedFinding[]) ?? []) {
    lines.push(
      `${f.severity === "error" ? "ERROR" : "WARN "} ${f.rule}${f.path ? ` ${f.path}${f.line ? `:${f.line}` : ""}` : ""}`,
    );
    lines.push(`  ${f.message}`);
    if (f.remediation) lines.push(`  fix: ${f.remediation}`);
  }
  const plan = result.plan as { counts?: Record<string, number> } | undefined;
  if (plan?.counts)
    lines.push(
      `plan: ${Object.entries(plan.counts)
        .map(([k, n]) => `${k} ${n}`)
        .join(", ")} (--json for every entry)`,
    );
  else if (plan) lines.push("plan: dependency matrix and coupling (--json for the full plan)");
  for (const c of (result.coverage as {
    analyzer: string;
    status: string;
    parsed: number;
    files: number;
    unresolved: number;
    unsupported: number;
  }[]) ?? [])
    lines.push(
      `coverage ${c.analyzer}: ${c.status}, ${c.parsed}/${c.files} parsed, ${c.unresolved} unresolved, ${c.unsupported} unsupported`,
    );
  return `${lines.join("\n")}\n`;
}
