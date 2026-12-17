var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
const PACKAGE = "@comforge/dispatch/receiver";
const CONTROL = "@comforge/dispatch/control";
/**
 * 0.19.0: an entry point of the optional `@comforge/dispatch`, or null when it is not installed
 * (or too old to have it). The one place this package loads it.
 */
export async function loadDispatchModule(_entry) {
    try {
        return (await import(__rewriteRelativeImportExtension(CONTROL)));
    }
    catch (error) {
        const code = error.code ?? "";
        const message = String(error?.message ?? "");
        // Only the package itself (or its entry point) being absent means "no control": a broken
        // install (a missing dependency of it, a syntax error) is an error the operator must see.
        const itself = message.includes("@comforge/dispatch");
        if (itself && /MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code))
            return null;
        if (itself && !code && /Cannot find (package|module)/.test(message))
            return null;
        throw error;
    }
}
/**
 * A dispatch host reading a receiver's store, or null when `@comforge/dispatch` is not
 * installed. Each repository binding is served its own `owner/name` feed only.
 */
export async function createStoreDispatch(options) {
    let mod;
    try {
        mod = (await import(__rewriteRelativeImportExtension(PACKAGE)));
    }
    catch (error) {
        const code = error.code ?? "";
        // Only "not installed" is null; a broken install is an error the operator should see.
        if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code))
            return null;
        if (!code && /Cannot find (package|module)/.test(String(error?.message)))
            return null;
        throw error;
    }
    if (typeof mod.openStoreReader !== "function" || typeof mod.readReceiverConfig !== "function")
        return null;
    const config = mod.readReceiverConfig(options.configFile);
    const reader = mod.openStoreReader(options.directory, {
        sources: config.sources,
        staleAfterSeconds: config.staleAfterSeconds,
    });
    return {
        feed: (repository) => reader.feed(`${repository.owner}/${repository.name}`) ?? undefined,
    };
}
