/**
 * Language analyzers turn source files into the normalized graph. They are optional: each one
 * loads its parser (an optional peer dependency) only when a policy configures it. A missing
 * parser yields an `unavailable` analyzer in the graph — never an empty, clean-looking graph.
 */

import type { z } from "zod";
import type { DependencyGraph } from "./graph.ts";
import { GRAPH_SCHEMA } from "./graph.ts";
import type { GoAnalyzerSchema, RustAnalyzerSchema, TypeScriptAnalyzerSchema } from "./policy.ts";
import type { Repository } from "./repository.ts";

export type AnalyzerId = "typescript" | "rust" | "go";

export interface AnalyzerRequest {
  readonly repo: Repository;
  /** Project-relative files to analyze (already filtered to the analyzer's extensions). */
  readonly files: readonly string[];
  /** Collect string literals that start with one of these (literal-ownership rules). */
  readonly literalPrefixes?: readonly string[];
  /** Collect language-specific annotations (e.g. bundler directives on imports). */
  readonly annotations?: boolean;
  /**
   * Collect symbol facts (package-member references and calls) for the requested files, and
   * declare the `symbols` fact family. Only analyzers with symbol support honour it (Go).
   */
  readonly symbols?: boolean;
}

export interface Analyzer {
  readonly id: AnalyzerId;
  readonly language: string;
  readonly extensions: readonly string[];
  analyze(request: AnalyzerRequest): Promise<DependencyGraph>;
}

export type AnalyzerOptions = {
  typescript: z.infer<typeof TypeScriptAnalyzerSchema>;
  rust: z.infer<typeof RustAnalyzerSchema>;
  go: z.infer<typeof GoAnalyzerSchema>;
};

/** Thrown by an analyzer factory when its optional parser is not installed. */
export class AnalyzerUnavailable extends Error {
  readonly analyzer: AnalyzerId;
  constructor(analyzer: AnalyzerId, message: string) {
    super(message);
    this.analyzer = analyzer;
    this.name = "AnalyzerUnavailable";
  }
}

/** The graph an unavailable analyzer contributes: declared, `unavailable`, with the reason. */
export function unavailableGraph(
  id: AnalyzerId,
  language: string,
  reason: string,
): DependencyGraph {
  return {
    schema: GRAPH_SCHEMA,
    analyzers: [{ id, language, status: "unavailable", reason }],
    files: [],
    edges: [],
    diagnostics: [],
  };
}

export async function loadAnalyzer<K extends AnalyzerId>(
  id: K,
  options: AnalyzerOptions[K],
): Promise<Analyzer> {
  if (id === "typescript") {
    const { createTypeScriptAnalyzer } = await import("./typescript.ts");
    return createTypeScriptAnalyzer(options as AnalyzerOptions["typescript"]);
  }
  if (id === "go") {
    const { createGoAnalyzer } = await import("./go.ts");
    return createGoAnalyzer(options as AnalyzerOptions["go"]);
  }
  const { createRustAnalyzer } = await import("./rust.ts");
  return createRustAnalyzer(options as AnalyzerOptions["rust"]);
}

/**
 * Loads a module by a name held in a variable, so the dependency stays optional: bundlers and
 * the repository's import scanner do not treat it as a static dependency of this package.
 */
export async function importOptional(name: string): Promise<unknown> {
  return import(name);
}
