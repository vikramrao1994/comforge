var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { KnowledgeError } from "./sqlite.js";
export async function runtimeSqlite() {
    const bun = typeof process.versions.bun === "string";
    const specifier = bun ? "bun:sqlite" : "node:sqlite";
    let module;
    try {
        module = (await import(__rewriteRelativeImportExtension(specifier)));
    }
    catch {
        throw new KnowledgeError("driver-unsupported", `${specifier} is not available in this runtime (Node >= 22.13 or Bun >= 1.4 is required)`);
    }
    const Database = (bun ? module.Database : module.DatabaseSync);
    if (typeof Database !== "function")
        throw new KnowledgeError("driver-unsupported", `${specifier} exports no database class`);
    return (file, options) => bun
        ? new Database(file, options.readonly ? { readonly: true } : { create: true, readwrite: true })
        : new Database(file, { readOnly: options.readonly });
}
