/**
 * The normalized, language-independent dependency graph (`comforge-dependency-graph/v1`).
 *
 * Analyzers produce it; policies read only it. A graph may also be supplied from outside
 * (`--graph`), so `parseGraph` treats it as untrusted: strict schema, bounded sizes, contained
 * paths, and every edge must name an analyzer the graph declares.
 *
 * Static source relationships (imports, `use`, module declarations, Rust qualified paths) are the
 * only edges here. Symbol facts (which package member a file references or calls) are a separate,
 * optional list an analyzer produces only when a policy asks for them, and declares in its
 * analyzer record's `facts`, so a graph without them is never mistaken for one without usages.
 * Cross-language relationships (FFI, a service call, an HTTP API) are never inferred from source:
 * a policy declares them explicitly, so a graph cannot invent or hide one.
 */
import { z } from "zod";
import type { AnalyzerCoverage } from "./contracts.ts";
import { compareStrings, isSafeRelativePath } from "./paths.ts";

export const GRAPH_SCHEMA = "comforge-dependency-graph/v1";

/** What an edge costs at runtime. `type` is erased by compilation; `dynamic` loads lazily. */
export const EDGE_KINDS = ["runtime", "type", "dynamic", "build", "test", "unknown"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/** The syntax that produced an edge, so a policy can include or exclude it precisely. */
export const EDGE_RELATIONS = [
  "import",
  "reexport",
  "require",
  "dynamic-import",
  "module-declaration",
  "use",
  "extern-crate",
  "package-dependency",
  /** A Rust path written in code (`std::net::TcpStream::connect(…)`) rather than in a `use`. */
  "path",
] as const;
export type EdgeRelation = (typeof EDGE_RELATIONS)[number];

/**
 * `resolved`: `to` is a file in the repository. `external`: a package or built-in outside the
 * repository. `unresolved`: it should be local but no file matched. `unsupported`: the analyzer
 * cannot determine a target (a computed specifier, a macro-generated module).
 */
export const RESOLUTIONS = ["resolved", "external", "unresolved", "unsupported"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export const DIAGNOSTIC_KINDS = [
  "parse-error",
  "unsupported-syntax",
  "unresolved",
  "read-error",
  "limit",
] as const;

export const LIMITS = {
  files: 250_000,
  edges: 2_000_000,
  diagnostics: 100_000,
  literals: 2_000_000,
  annotations: 100_000,
  symbols: 2_000_000,
  text: 4096,
  analyzers: 32,
} as const;

const RelPath = z
  .string()
  .max(LIMITS.text)
  .refine(isSafeRelativePath, "must be a contained project-relative POSIX path");
const Text = z.string().max(LIMITS.text);
const AnalyzerId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const Line = z.number().int().min(1).max(10_000_000);

/**
 * Optional fact families an analyzer declares it produced completely for the files it lists.
 * `symbols`: package-member references and calls (`symbols`). `qualified-paths`: Rust paths
 * outside `use` declarations, as `path` edges. A rule that needs a family treats a graph whose
 * analyzer does not declare it as incomplete — absence of a declaration is never absence of usage.
 */
export const FACT_FAMILIES = ["symbols", "qualified-paths"] as const;
export type FactFamily = (typeof FACT_FAMILIES)[number];

export const GraphAnalyzerSchema = z
  .object({
    id: AnalyzerId,
    language: z.string().regex(/^[a-z][a-z0-9+#-]{0,31}$/),
    version: Text.optional(),
    status: z.enum(["complete", "partial", "unavailable"]),
    reason: Text.optional(),
    facts: z.array(z.enum(FACT_FAMILIES)).max(FACT_FAMILIES.length).optional(),
  })
  .strict();

export const GraphFileSchema = z
  .object({
    path: RelPath,
    analyzer: AnalyzerId,
    language: z.string().max(32),
    parsed: z.boolean(),
    /** sha256 of the file content the analyzer read; binds a supplied graph to the working tree. */
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();

export const GraphEdgeSchema = z
  .object({
    from: RelPath,
    to: RelPath.optional(),
    specifier: Text,
    kind: z.enum(EDGE_KINDS),
    relation: z.enum(EDGE_RELATIONS),
    resolution: z.enum(RESOLUTIONS),
    line: Line.optional(),
    /** Imported names, when the syntax names them (`import { a, b }`, `use x::{a, b}`). */
    names: z.array(z.string().max(256)).max(512).optional(),
    analyzer: AnalyzerId,
  })
  .strict()
  .refine((e) => (e.resolution === "resolved") === (e.to !== undefined), {
    message: "an edge has `to` exactly when it is resolved",
  });

export const GraphDiagnosticSchema = z
  .object({
    analyzer: AnalyzerId,
    kind: z.enum(DIAGNOSTIC_KINDS),
    path: RelPath.optional(),
    line: Line.optional(),
    message: Text,
  })
  .strict();

/** A string literal found in source; consumed by literal-ownership policies. */
export const GraphLiteralSchema = z
  .object({ path: RelPath, line: Line, value: Text, analyzer: AnalyzerId })
  .strict();

/** A language-specific fact a language rule consumes (e.g. a bundler directive on an import). */
export const GraphAnnotationSchema = z
  .object({
    path: RelPath,
    line: Line,
    kind: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    specifier: Text.optional(),
    detail: Text.optional(),
    analyzer: AnalyzerId,
  })
  .strict();

/**
 * A reference to a member of a package, as written in source: `os.StartProcess` in Go is
 * `{ package: "os", symbol: "StartProcess" }` — the canonical import path, never the local name.
 * `call`: the reference is the callee of a call (directly, parenthesized, or instantiated).
 * `reference`: any other use (a function value, an assignment, a type, a field of a value).
 * `resolved`: the analyzer bound the name to that package syntactically. `ambiguous`: the name
 * may belong to that package but syntax alone cannot tell (two dot imports, a composite literal
 * key); a rule that would match it cannot judge the file.
 */
export const GraphSymbolSchema = z
  .object({
    path: RelPath,
    line: Line,
    column: z.number().int().min(1).max(10_000_000).optional(),
    package: Text,
    symbol: z.string().min(1).max(256),
    usage: z.enum(["call", "reference"]),
    resolution: z.enum(["resolved", "ambiguous"]),
    kind: z.enum(EDGE_KINDS),
    /** How the name was bound: a selector on an import name, a dot import, a linkname directive. */
    via: z.enum(["selector", "dot-import", "linkname"]),
    analyzer: AnalyzerId,
  })
  .strict();

export const GraphSchema = z
  .object({
    schema: z.literal(GRAPH_SCHEMA),
    /** Who produced the graph and for which policy. Self-declared: trust is the policy's decision. */
    provenance: z
      .object({
        producer: z.string().min(1).max(128),
        producerVersion: z.string().max(64).optional(),
        policyDigest: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
      })
      .strict()
      .optional(),
    analyzers: z.array(GraphAnalyzerSchema).max(LIMITS.analyzers),
    files: z.array(GraphFileSchema).max(LIMITS.files),
    edges: z.array(GraphEdgeSchema).max(LIMITS.edges),
    diagnostics: z.array(GraphDiagnosticSchema).max(LIMITS.diagnostics),
    literals: z.array(GraphLiteralSchema).max(LIMITS.literals).optional(),
    annotations: z.array(GraphAnnotationSchema).max(LIMITS.annotations).optional(),
    symbols: z.array(GraphSymbolSchema).max(LIMITS.symbols).optional(),
  })
  .strict();

export type DependencyGraph = z.infer<typeof GraphSchema>;
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;
export type GraphFile = z.infer<typeof GraphFileSchema>;
export type GraphDiagnostic = z.infer<typeof GraphDiagnosticSchema>;
export type GraphLiteral = z.infer<typeof GraphLiteralSchema>;
export type GraphAnnotation = z.infer<typeof GraphAnnotationSchema>;
export type GraphAnalyzer = z.infer<typeof GraphAnalyzerSchema>;
export type GraphSymbol = z.infer<typeof GraphSymbolSchema>;

export class GraphError extends Error {
  readonly issues: readonly string[];
  constructor(message: string, issues: readonly string[]) {
    super(message);
    this.issues = issues;
    this.name = "GraphError";
  }
}

/**
 * Validates an untrusted graph. Beyond the schema: analyzer ids are unique, every file/edge/
 * diagnostic names a declared analyzer, and a file is listed once.
 */
export function parseGraph(value: unknown): DependencyGraph {
  const parsed = GraphSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 20)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new GraphError("graph does not match comforge-dependency-graph/v1", issues);
  }
  const graph = parsed.data;
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const a of graph.analyzers) {
    if (ids.has(a.id)) issues.push(`analyzer "${a.id}" is declared twice`);
    ids.add(a.id);
  }
  const files = new Set<string>();
  for (const f of graph.files) {
    if (!ids.has(f.analyzer)) issues.push(`file ${f.path} names undeclared analyzer ${f.analyzer}`);
    if (files.has(f.path)) issues.push(`file ${f.path} is listed twice`);
    files.add(f.path);
  }
  const owners = [
    ...graph.edges,
    ...graph.diagnostics,
    ...(graph.literals ?? []),
    ...(graph.annotations ?? []),
    ...(graph.symbols ?? []),
  ];
  for (const item of owners) {
    if (!ids.has(item.analyzer)) {
      issues.push(`an entry names undeclared analyzer ${item.analyzer}`);
      break;
    }
  }
  if (issues.length > 0) throw new GraphError("graph is inconsistent", issues.slice(0, 20));
  return graph;
}

/**
 * File languages that are package metadata (Cargo manifests, go.mod, go.work, modules.txt), not
 * source modules: they carry `package-dependency` edges but are never domain nodes.
 */
export const METADATA_LANGUAGES: ReadonlySet<string> = new Set([
  "toml",
  "go-mod",
  "go-work",
  "go-vendor",
]);

/**
 * One dependency as written in source. An analyzer may resolve it to several files — a Go import
 * names a package, so it becomes one edge per file of that package — and every such edge shares
 * this key. Rules and counts treat a key as one dependency, so a package is neither missed (each
 * file is a target) nor counted once per file.
 */
export function dependencyKey(e: GraphEdge): string {
  return `${e.from}\u0000${e.line ?? 0}\u0000${e.specifier}\u0000${e.relation}\u0000${e.kind}`;
}

export function emptyGraph(): DependencyGraph {
  return { schema: GRAPH_SCHEMA, analyzers: [], files: [], edges: [], diagnostics: [] };
}

/** Merges per-analyzer graphs into one, in deterministic order. */
export function mergeGraphs(graphs: readonly DependencyGraph[]): DependencyGraph {
  const merged = emptyGraph();
  const literals: GraphLiteral[] = [];
  const annotations: GraphAnnotation[] = [];
  const symbols: GraphSymbol[] = [];
  for (const g of graphs) {
    merged.analyzers.push(...g.analyzers);
    merged.files.push(...g.files);
    merged.edges.push(...g.edges);
    merged.diagnostics.push(...g.diagnostics);
    literals.push(...(g.literals ?? []));
    annotations.push(...(g.annotations ?? []));
    symbols.push(...(g.symbols ?? []));
  }
  merged.analyzers.sort((a, b) => compareStrings(a.id, b.id));
  merged.files.sort((a, b) => compareStrings(a.path, b.path));
  merged.edges.sort(
    (a, b) =>
      compareStrings(a.from, b.from) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.specifier, b.specifier) ||
      compareStrings(a.relation, b.relation),
  );
  merged.diagnostics.sort(
    (a, b) =>
      compareStrings(a.path ?? "", b.path ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.message, b.message),
  );
  if (literals.length > 0) {
    literals.sort((a, b) => compareStrings(a.path, b.path) || a.line - b.line);
    merged.literals = literals;
  }
  if (annotations.length > 0) {
    annotations.sort((a, b) => compareStrings(a.path, b.path) || a.line - b.line);
    merged.annotations = annotations;
  }
  if (symbols.length > 0) {
    symbols.sort(compareSymbols);
    merged.symbols = symbols;
  }
  return merged;
}

/** Deterministic order of symbol facts: a total order over every field but `column`'s absence. */
export function compareSymbols(a: GraphSymbol, b: GraphSymbol): number {
  return (
    compareStrings(a.path, b.path) ||
    a.line - b.line ||
    (a.column ?? 0) - (b.column ?? 0) ||
    compareStrings(a.package, b.package) ||
    compareStrings(a.symbol, b.symbol) ||
    compareStrings(a.usage, b.usage) ||
    compareStrings(a.via, b.via) ||
    compareStrings(a.resolution, b.resolution) ||
    compareStrings(a.kind, b.kind) ||
    compareStrings(a.analyzer, b.analyzer)
  );
}

/** Whether a graph's analyzer `id` declares it produced fact family `family`. */
export function declaresFacts(graph: DependencyGraph, id: string, family: FactFamily): boolean {
  return graph.analyzers.some(
    (a) => a.id === id && a.status !== "unavailable" && (a.facts ?? []).includes(family),
  );
}

/** Per-analyzer coverage summary of a graph. */
export function graphCoverage(graph: DependencyGraph): AnalyzerCoverage[] {
  return graph.analyzers.map((a) => {
    const files = graph.files.filter((f) => f.analyzer === a.id);
    const edges = graph.edges.filter((e) => e.analyzer === a.id);
    return {
      analyzer: a.id,
      language: a.language,
      status: a.status,
      ...(a.version && { version: a.version }),
      ...(a.reason && { reason: a.reason }),
      files: files.length,
      parsed: files.filter((f) => f.parsed).length,
      failed: files.filter((f) => !f.parsed).length,
      edges: edges.length,
      unresolved: edges.filter((e) => e.resolution === "unresolved").length,
      unsupported: edges.filter((e) => e.resolution === "unsupported").length,
    };
  });
}
