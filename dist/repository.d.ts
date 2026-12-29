/** A repository that is only a list of names, for judging a generated graph with an engine that asks one. */
export declare function listedRepository(paths: readonly string[], sha256: string): {
    root: string;
    realRoot: string;
    walk: (prefixes: readonly string[]) => string[];
    exists: (p: string) => boolean;
    isDirectory: (p: string) => boolean;
    list: () => never[];
    readText: () => undefined;
    readBytes: () => undefined;
    size: (p: string) => 1 | undefined;
    sha256: (p: string) => string | undefined;
    tracked: () => readonly string[];
    staged: () => never[];
    deleted: () => never[];
    gitAvailable: () => boolean;
    isShallow: () => boolean;
    resolveCommit: () => undefined;
    ancestorsOf: () => undefined;
    objectInfo: () => undefined;
    blobDigests: () => undefined;
};
