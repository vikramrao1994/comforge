/**
 * The TypeScript/JavaScript analyzer, built on ts-morph (an optional peer dependency).
 *
 * An AST, not a regex, is required: type-only imports must be told apart from runtime ones
 * (treating them as runtime invents cycles), and dynamic `import()` calls span lines. ts-morph is
 * used rather than the `typescript` package because TypeScript 7 ships no JavaScript compiler API;
 * ts-morph bundles a compatible compiler.
 *
 * Files are read through the contained `Repository` and parsed from memory, so the parser never
 * reads the disk itself. Every specifier gets a resolution: `resolved` (a repository file),
 * `external` (a package or built-in), `unresolved` (local-looking, no file), or `unsupported` (a
 * computed specifier). Nothing is silently dropped.
 */
import { type Analyzer, type AnalyzerOptions } from "./analyzers.ts";
import { type GraphDiagnostic, type GraphEdge } from "./graph.ts";
import type { Repository } from "./repository.ts";
export interface Resolver {
    resolve(fromFile: string, specifier: string): {
        resolution: GraphEdge["resolution"];
        to?: string;
    };
}
/** JSON with comments and trailing commas (tsconfig), parsed without evaluating anything. */
export declare function parseJsonc(text: string): unknown;
export declare function createResolver(repo: Repository, options: AnalyzerOptions["typescript"], diagnostics: GraphDiagnostic[]): Resolver;
export declare function createTypeScriptAnalyzer(options: AnalyzerOptions["typescript"]): Promise<Analyzer>;
