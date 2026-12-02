import { type Analyzer, type AnalyzerOptions } from "./analyzers.ts";
import { type GraphDiagnostic } from "./graph.ts";
interface SyntaxNode {
    readonly type: string;
    readonly text: string;
    readonly startPosition: {
        readonly row: number;
    };
    readonly namedChildren: readonly SyntaxNode[];
    readonly hasError: boolean;
    childForFieldName(name: string): SyntaxNode | null;
    descendantsOfType(types: string | string[]): SyntaxNode[];
}
interface CrateRoot {
    readonly file: string;
    readonly kind: "lib" | "bin" | "test" | "bench" | "build";
}
interface Crate {
    readonly dir: string;
    readonly manifest: string;
    /** Rust identifier of the library target (`-` becomes `_`). */
    readonly ident: string;
    readonly roots: CrateRoot[];
    /** Dependency identifier → crate directory, for `path` dependencies. */
    readonly pathDeps: Map<string, {
        dir: string;
        kind: "runtime" | "test" | "build";
    }>;
    /** Every declared dependency identifier (path or registry). */
    readonly declared: Set<string>;
}
/** Runs `cargo metadata`; injectable so tests and hosts control the process. */
export type CargoRunner = (cwd: string) => {
    status: number | null;
    stdout: string;
    stderr: string;
};
export declare const defaultCargoRunner: CargoRunner;
/**
 * Crates from `cargo metadata --no-deps --offline`: Cargo, not this package, decides targets,
 * crate roots and path dependencies. Absolute paths are made project-relative; a path outside
 * the repository root is refused.
 */
export declare function cratesFromMetadata(repoRoots: readonly string[], metadata: string, diagnostics: GraphDiagnostic[]): Crate[];
interface UsePath {
    readonly segments: readonly string[];
    readonly wildcard: boolean;
}
export declare function flattenUse(node: SyntaxNode, prefix?: readonly string[]): UsePath[];
export declare function createRustAnalyzer(options: AnalyzerOptions["rust"], cargo?: CargoRunner): Promise<Analyzer>;
export {};
