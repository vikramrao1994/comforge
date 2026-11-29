var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { trustedConfig, } from "./host.js";
import { MCP_CODES, ToolRefusal } from "./results.js";
const PACKAGE = "@comforge/knowledge";
export const KNOWLEDGE_CONFIG_FILE = "comforge.knowledge.json";
export const KNOWLEDGE_CONFIG_SCHEMA = "comforge-knowledge-config/v1";
async function load(subpath) {
    const specifier = `${PACKAGE}${subpath}`;
    try {
        return (await import(__rewriteRelativeImportExtension(specifier)));
    }
    catch (error) {
        const code = error.code ?? "";
        if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code) || !code)
            return null;
        throw error;
    }
}
/**
 * A knowledge host over the given checkouts, or null when `@comforge/knowledge` is not
 * installed. Every principal allowed a repository may search it; a host that needs a narrower
 * rule wraps `source`.
 */
export async function createCheckoutKnowledge(options) {
    const main = await load("");
    const runtime = main ? await load("/runtime") : null;
    if (!main || !runtime || typeof main.serviceSource !== "function")
        return null;
    const sqlite = await runtime.runtimeSqlite();
    const unavailable = (binding, reason) => new ToolRefusal("index-unavailable", MCP_CODES["index-unavailable"], 3, {
        repository: binding.id,
        reason,
    });
    /** The trusted policy as text ("" for the default), so a changed policy reopens the index. */
    const policyText = (binding) => {
        const rt = options.runtime(binding);
        const config = trustedConfig(rt, binding);
        const base = `refs/remotes/${config.repository.remote}/${config.repository.baseBranch}`;
        const git = (...args) => rt.run("git", args, { cwd: binding.root, timeoutMs: 15_000 });
        const shown = git("show", `${base}:${KNOWLEDGE_CONFIG_FILE}`);
        if (shown.status === 0)
            return shown.stdout;
        if (git("rev-parse", "--verify", "--quiet", `${base}^{commit}`).status !== 0)
            throw unavailable(binding, "base-unavailable");
        return "";
    };
    const parse = (binding, text) => {
        if (text === "")
            return main.DEFAULT_POLICY;
        try {
            const record = JSON.parse(text);
            if (!record || typeof record !== "object" || record.schema !== KNOWLEDGE_CONFIG_SCHEMA)
                throw new Error("schema");
            if (Object.keys(record).some((k) => !["$schema", "schema", "policy"].includes(k)))
                throw new Error("keys");
            return record.policy === undefined ? main.DEFAULT_POLICY : main.parsePolicy(record.policy);
        }
        catch {
            throw unavailable(binding, "policy-invalid");
        }
    };
    const open = new Map();
    const current = (binding) => {
        const text = policyText(binding);
        const held = open.get(binding.id);
        if (held && held.text === text)
            return held.source;
        held?.source.close();
        open.delete(binding.id);
        const source = main.serviceSource(main.createKnowledgeService({
            startDir: binding.root,
            sqlite,
            policy: parse(binding, text),
            embedder: null,
        }));
        open.set(binding.id, { text, source });
        return source;
    };
    const sources = new Map();
    for (const binding of options.repositories)
        sources.set(binding.id, {
            search: async (input) => current(binding).search(input),
            get: async (input) => current(binding).get(input),
            status: async () => current(binding).status(),
        });
    return {
        source: (repository) => sources.get(repository.id),
        close() {
            for (const held of open.values())
                held.source.close();
            open.clear();
        },
    };
}
