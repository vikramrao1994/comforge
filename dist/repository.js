/** A repository that is only a list of names, for judging a generated graph with an engine that asks one. */
export function listedRepository(paths, sha256) {
    const known = new Set(paths);
    const none = () => undefined;
    return {
        root: "/",
        realRoot: "/",
        walk: (prefixes) => paths.filter((f) => prefixes.some((p) => p === "" || f === p || f.startsWith(`${p}/`))),
        exists: (p) => known.has(p),
        isDirectory: (p) => !known.has(p),
        list: () => [],
        readText: none,
        readBytes: none,
        size: (p) => (known.has(p) ? 1 : undefined),
        sha256: (p) => (known.has(p) ? sha256 : undefined),
        tracked: () => paths,
        staged: () => [],
        deleted: () => [],
        gitAvailable: () => true,
        isShallow: () => false,
        resolveCommit: none,
        ancestorsOf: none,
        objectInfo: none,
        blobDigests: none,
    };
}
