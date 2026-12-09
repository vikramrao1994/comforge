/**
 * The normalized, language-independent dependency graph (`comforge-dependency-graph/v1`).
 *
 * Analyzers produce it; policies read only it. A graph may also be supplied from outside
 * (`--graph`), so `parseGraph` treats it as untrusted: strict schema, bounded sizes, contained
 * paths, and every edge must name an analyzer the graph declares.
 *
 * Static source relationships (imports, `use`, module declarations) are the only edges here.
 * Cross-language relationships (FFI, a service call, an HTTP API) are never inferred from source:
 * a policy declares them explicitly, so a graph cannot invent or hide one.
 */
import { z } from "zod";
import type { AnalyzerCoverage } from "./contracts.ts";
export declare const GRAPH_SCHEMA = "comforge-dependency-graph/v1";
/** What an edge costs at runtime. `type` is erased by compilation; `dynamic` loads lazily. */
export declare const EDGE_KINDS: readonly ["runtime", "type", "dynamic", "build", "test", "unknown"];
export type EdgeKind = (typeof EDGE_KINDS)[number];
/** The syntax that produced an edge, so a policy can include or exclude it precisely. */
export declare const EDGE_RELATIONS: readonly ["import", "reexport", "require", "dynamic-import", "module-declaration", "use", "extern-crate", "package-dependency"];
export type EdgeRelation = (typeof EDGE_RELATIONS)[number];
/**
 * `resolved`: `to` is a file in the repository. `external`: a package or built-in outside the
 * repository. `unresolved`: it should be local but no file matched. `unsupported`: the analyzer
 * cannot determine a target (a computed specifier, a macro-generated module).
 */
export declare const RESOLUTIONS: readonly ["resolved", "external", "unresolved", "unsupported"];
export type Resolution = (typeof RESOLUTIONS)[number];
export declare const DIAGNOSTIC_KINDS: readonly ["parse-error", "unsupported-syntax", "unresolved", "read-error", "limit"];
export declare const LIMITS: {
    readonly files: 250000;
    readonly edges: 2000000;
    readonly diagnostics: 100000;
    readonly literals: 2000000;
    readonly annotations: 100000;
    readonly text: 4096;
    readonly analyzers: 32;
};
export declare const GraphAnalyzerSchema: z.ZodObject<{
    id: z.ZodString;
    language: z.ZodString;
    version: z.ZodOptional<z.ZodString>;
    status: z.ZodEnum<{
        complete: "complete";
        partial: "partial";
        unavailable: "unavailable";
    }>;
    reason: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const GraphFileSchema: z.ZodObject<{
    path: z.ZodString;
    analyzer: z.ZodString;
    language: z.ZodString;
    parsed: z.ZodBoolean;
    sha256: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const GraphEdgeSchema: z.ZodObject<{
    from: z.ZodString;
    to: z.ZodOptional<z.ZodString>;
    specifier: z.ZodString;
    kind: z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>;
    relation: z.ZodEnum<{
        "dynamic-import": "dynamic-import";
        "extern-crate": "extern-crate";
        import: "import";
        "module-declaration": "module-declaration";
        "package-dependency": "package-dependency";
        reexport: "reexport";
        require: "require";
        use: "use";
    }>;
    resolution: z.ZodEnum<{
        external: "external";
        resolved: "resolved";
        unresolved: "unresolved";
        unsupported: "unsupported";
    }>;
    line: z.ZodOptional<z.ZodNumber>;
    names: z.ZodOptional<z.ZodArray<z.ZodString>>;
    analyzer: z.ZodString;
}, z.core.$strict>;
export declare const GraphDiagnosticSchema: z.ZodObject<{
    analyzer: z.ZodString;
    kind: z.ZodEnum<{
        limit: "limit";
        "parse-error": "parse-error";
        "read-error": "read-error";
        unresolved: "unresolved";
        "unsupported-syntax": "unsupported-syntax";
    }>;
    path: z.ZodOptional<z.ZodString>;
    line: z.ZodOptional<z.ZodNumber>;
    message: z.ZodString;
}, z.core.$strict>;
/** A string literal found in source; consumed by literal-ownership policies. */
export declare const GraphLiteralSchema: z.ZodObject<{
    path: z.ZodString;
    line: z.ZodNumber;
    value: z.ZodString;
    analyzer: z.ZodString;
}, z.core.$strict>;
/** A language-specific fact a language rule consumes (e.g. a bundler directive on an import). */
export declare const GraphAnnotationSchema: z.ZodObject<{
    path: z.ZodString;
    line: z.ZodNumber;
    kind: z.ZodString;
    specifier: z.ZodOptional<z.ZodString>;
    detail: z.ZodOptional<z.ZodString>;
    analyzer: z.ZodString;
}, z.core.$strict>;
export declare const GraphSchema: z.ZodObject<{
    schema: z.ZodLiteral<"comforge-dependency-graph/v1">;
    provenance: z.ZodOptional<z.ZodObject<{
        producer: z.ZodString;
        producerVersion: z.ZodOptional<z.ZodString>;
        policyDigest: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    analyzers: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        language: z.ZodString;
        version: z.ZodOptional<z.ZodString>;
        status: z.ZodEnum<{
            complete: "complete";
            partial: "partial";
            unavailable: "unavailable";
        }>;
        reason: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    files: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        analyzer: z.ZodString;
        language: z.ZodString;
        parsed: z.ZodBoolean;
        sha256: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    edges: z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodOptional<z.ZodString>;
        specifier: z.ZodString;
        kind: z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>;
        relation: z.ZodEnum<{
            "dynamic-import": "dynamic-import";
            "extern-crate": "extern-crate";
            import: "import";
            "module-declaration": "module-declaration";
            "package-dependency": "package-dependency";
            reexport: "reexport";
            require: "require";
            use: "use";
        }>;
        resolution: z.ZodEnum<{
            external: "external";
            resolved: "resolved";
            unresolved: "unresolved";
            unsupported: "unsupported";
        }>;
        line: z.ZodOptional<z.ZodNumber>;
        names: z.ZodOptional<z.ZodArray<z.ZodString>>;
        analyzer: z.ZodString;
    }, z.core.$strict>>;
    diagnostics: z.ZodArray<z.ZodObject<{
        analyzer: z.ZodString;
        kind: z.ZodEnum<{
            limit: "limit";
            "parse-error": "parse-error";
            "read-error": "read-error";
            unresolved: "unresolved";
            "unsupported-syntax": "unsupported-syntax";
        }>;
        path: z.ZodOptional<z.ZodString>;
        line: z.ZodOptional<z.ZodNumber>;
        message: z.ZodString;
    }, z.core.$strict>>;
    literals: z.ZodOptional<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        line: z.ZodNumber;
        value: z.ZodString;
        analyzer: z.ZodString;
    }, z.core.$strict>>>;
    annotations: z.ZodOptional<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        line: z.ZodNumber;
        kind: z.ZodString;
        specifier: z.ZodOptional<z.ZodString>;
        detail: z.ZodOptional<z.ZodString>;
        analyzer: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type DependencyGraph = z.infer<typeof GraphSchema>;
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;
export type GraphFile = z.infer<typeof GraphFileSchema>;
export type GraphDiagnostic = z.infer<typeof GraphDiagnosticSchema>;
export type GraphLiteral = z.infer<typeof GraphLiteralSchema>;
export type GraphAnnotation = z.infer<typeof GraphAnnotationSchema>;
export type GraphAnalyzer = z.infer<typeof GraphAnalyzerSchema>;
export declare class GraphError extends Error {
    readonly issues: readonly string[];
    constructor(message: string, issues: readonly string[]);
}
/**
 * Validates an untrusted graph. Beyond the schema: analyzer ids are unique, every file/edge/
 * diagnostic names a declared analyzer, and a file is listed once.
 */
export declare function parseGraph(value: unknown): DependencyGraph;
/**
 * File languages that are package metadata (Cargo manifests, go.mod, go.work, modules.txt), not
 * source modules: they carry `package-dependency` edges but are never domain nodes.
 */
export declare const METADATA_LANGUAGES: ReadonlySet<string>;
/**
 * One dependency as written in source. An analyzer may resolve it to several files — a Go import
 * names a package, so it becomes one edge per file of that package — and every such edge shares
 * this key. Rules and counts treat a key as one dependency, so a package is neither missed (each
 * file is a target) nor counted once per file.
 */
export declare function dependencyKey(e: GraphEdge): string;
export declare function emptyGraph(): DependencyGraph;
/** Merges per-analyzer graphs into one, in deterministic order. */
export declare function mergeGraphs(graphs: readonly DependencyGraph[]): DependencyGraph;
/** Per-analyzer coverage summary of a graph. */
export declare function graphCoverage(graph: DependencyGraph): AnalyzerCoverage[];
