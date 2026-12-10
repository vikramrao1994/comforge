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
export declare const GRAPH_SCHEMA = "comforge-dependency-graph/v1";
/** What an edge costs at runtime. `type` is erased by compilation; `dynamic` loads lazily. */
export declare const EDGE_KINDS: readonly ["runtime", "type", "dynamic", "build", "test", "unknown"];
export type EdgeKind = (typeof EDGE_KINDS)[number];
/** The syntax that produced an edge, so a policy can include or exclude it precisely. */
export declare const EDGE_RELATIONS: readonly ["import", "reexport", "require", "dynamic-import", "module-declaration", "use", "extern-crate", "package-dependency", 
/** A Rust path written in code (`std::net::TcpStream::connect(…)`) rather than in a `use`. */
"path"];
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
    readonly symbols: 2000000;
    readonly text: 4096;
    readonly analyzers: 32;
};
/**
 * Optional fact families an analyzer declares it produced completely for the files it lists.
 * `symbols`: package-member references and calls (`symbols`). `qualified-paths`: Rust paths
 * outside `use` declarations, as `path` edges. A rule that needs a family treats a graph whose
 * analyzer does not declare it as incomplete — absence of a declaration is never absence of usage.
 */
export declare const FACT_FAMILIES: readonly ["symbols", "qualified-paths"];
export type FactFamily = (typeof FACT_FAMILIES)[number];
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
    facts: z.ZodOptional<z.ZodArray<z.ZodEnum<{
        "qualified-paths": "qualified-paths";
        symbols: "symbols";
    }>>>;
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
        path: "path";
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
/**
 * A reference to a member of a package, as written in source: `os.StartProcess` in Go is
 * `{ package: "os", symbol: "StartProcess" }` — the canonical import path, never the local name.
 * `call`: the reference is the callee of a call (directly, parenthesized, or instantiated).
 * `reference`: any other use (a function value, an assignment, a type, a field of a value).
 * `resolved`: the analyzer bound the name to that package syntactically. `ambiguous`: the name
 * may belong to that package but syntax alone cannot tell (two dot imports, a composite literal
 * key); a rule that would match it cannot judge the file.
 */
export declare const GraphSymbolSchema: z.ZodObject<{
    path: z.ZodString;
    line: z.ZodNumber;
    column: z.ZodOptional<z.ZodNumber>;
    package: z.ZodString;
    symbol: z.ZodString;
    usage: z.ZodEnum<{
        call: "call";
        reference: "reference";
    }>;
    resolution: z.ZodEnum<{
        ambiguous: "ambiguous";
        resolved: "resolved";
    }>;
    kind: z.ZodEnum<{
        build: "build";
        dynamic: "dynamic";
        runtime: "runtime";
        test: "test";
        type: "type";
        unknown: "unknown";
    }>;
    via: z.ZodEnum<{
        "dot-import": "dot-import";
        linkname: "linkname";
        selector: "selector";
    }>;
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
        facts: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            "qualified-paths": "qualified-paths";
            symbols: "symbols";
        }>>>;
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
            path: "path";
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
    symbols: z.ZodOptional<z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        line: z.ZodNumber;
        column: z.ZodOptional<z.ZodNumber>;
        package: z.ZodString;
        symbol: z.ZodString;
        usage: z.ZodEnum<{
            call: "call";
            reference: "reference";
        }>;
        resolution: z.ZodEnum<{
            ambiguous: "ambiguous";
            resolved: "resolved";
        }>;
        kind: z.ZodEnum<{
            build: "build";
            dynamic: "dynamic";
            runtime: "runtime";
            test: "test";
            type: "type";
            unknown: "unknown";
        }>;
        via: z.ZodEnum<{
            "dot-import": "dot-import";
            linkname: "linkname";
            selector: "selector";
        }>;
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
export type GraphSymbol = z.infer<typeof GraphSymbolSchema>;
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
/** Deterministic order of symbol facts: a total order over every field but `column`'s absence. */
export declare function compareSymbols(a: GraphSymbol, b: GraphSymbol): number;
/** Whether a graph's analyzer `id` declares it produced fact family `family`. */
export declare function declaresFacts(graph: DependencyGraph, id: string, family: FactFamily): boolean;
/** Per-analyzer coverage summary of a graph. */
export declare function graphCoverage(graph: DependencyGraph): AnalyzerCoverage[];
