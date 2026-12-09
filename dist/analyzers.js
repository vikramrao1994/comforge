/**
 * Language analyzers turn source files into the normalized graph. They are optional: each one
 * loads its parser (an optional peer dependency) only when a policy configures it. A missing
 * parser yields an `unavailable` analyzer in the graph — never an empty, clean-looking graph.
 */
var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { GRAPH_SCHEMA } from "./graph.js";
/** Thrown by an analyzer factory when its optional parser is not installed. */
export class AnalyzerUnavailable extends Error {
    analyzer;
    constructor(analyzer, message) {
        super(message);
        this.analyzer = analyzer;
        this.name = "AnalyzerUnavailable";
    }
}
/** The graph an unavailable analyzer contributes: declared, `unavailable`, with the reason. */
export function unavailableGraph(id, language, reason) {
    return {
        schema: GRAPH_SCHEMA,
        analyzers: [{ id, language, status: "unavailable", reason }],
        files: [],
        edges: [],
        diagnostics: [],
    };
}
export async function loadAnalyzer(id, options) {
    if (id === "typescript") {
        const { createTypeScriptAnalyzer } = await import("./typescript.js");
        return createTypeScriptAnalyzer(options);
    }
    if (id === "go") {
        const { createGoAnalyzer } = await import("./go.js");
        return createGoAnalyzer(options);
    }
    const { createRustAnalyzer } = await import("./rust.js");
    return createRustAnalyzer(options);
}
/**
 * Loads a module by a name held in a variable, so the dependency stays optional: bundlers and
 * the repository's import scanner do not treat it as a static dependency of this package.
 */
export async function importOptional(name) {
    return import(__rewriteRelativeImportExtension(name));
}
