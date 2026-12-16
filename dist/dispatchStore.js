var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
const PACKAGE = "@comforge/dispatch/receiver";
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
