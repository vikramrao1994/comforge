/**
 * Small random graphs for the comparison: every kind of edge, relation and resolution, exceptions,
 * files in no domain, nested domains, files that import themselves, repeated edges and missing
 * analyzers. A seed names the whole series; nothing here knows the right answer.
 */
import { createHash } from "node:crypto";
function stream(seed) {
    let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
    return (n) => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
}
/**
 * The same case with some folders in Go and Rust. A Go import names a package: it becomes an edge to
 * each file of that folder, with the import path as its specifier, as the Go analyzer writes it, and
 * an exception may name that path instead of a file.
 */
function mixed(c) {
    const pick = stream(`comforge-verification/languages/${c.id}`);
    const folder = (p) => p.slice(0, p.lastIndexOf("/"));
    const languages = new Map();
    for (const f of c.graph.files)
        if (!languages.has(folder(f.path)))
            languages.set(folder(f.path), ["typescript", "go", "rust"][pick(3)]);
    const of = (p) => languages.get(folder(p));
    const ends = { typescript: ".ts", go: ".go", rust: ".rs" };
    const name = (p) => p.replace(/\.ts$/, ends[of(p)]);
    const importPath = (p) => `example.com/m/${folder(p)}`;
    const files = c.graph.files.map((f) => ({
        ...f,
        path: name(f.path),
        analyzer: of(f.path),
        language: of(f.path),
    }));
    const edges = c.graph.edges.flatMap((e) => {
        const from = { ...e, from: name(e.from), analyzer: of(e.from) };
        if (e.to === undefined)
            return [from];
        const to = e.to;
        // Languages do not import each other by path; only a folder of the same one is reached.
        if (of(e.from) !== of(to))
            return [];
        if (of(to) !== "go")
            return [{ ...from, to: name(to) }];
        // Files of one package see each other without an import.
        if (folder(e.from) === folder(to))
            return [];
        const all = new Set(c.graph.files.map((f) => f.path).filter((p) => folder(p) === folder(to)));
        return [...all].map((p) => ({ ...from, to: name(p), specifier: importPath(to) }));
    });
    const used = ["typescript", "go", "rust"].filter((l) => files.some((f) => f.language === l));
    const status = c.graph.analyzers[0]?.status;
    return {
        id: c.id,
        graph: {
            ...c.graph,
            analyzers: used.map((id) => ({
                id,
                language: id,
                status,
                ...(id === "rust" && { facts: ["qualified-paths"] }),
            })),
            files,
            edges,
        },
        policy: {
            ...c.policy,
            analyzers: Object.fromEntries(used.map((l) => [l, {}])),
            coverage: { ...c.policy.coverage, require: used },
            rules: c.policy.rules.map((r) => ({
                ...r,
                ...(r.exceptions && {
                    exceptions: r.exceptions.map((x) => ({
                        ...x,
                        toFile: of(x.toFile) === "go" && pick(2) === 0 ? importPath(x.toFile) : name(x.toFile),
                    })),
                }),
            })),
        },
    };
}
/** Every second case is of several languages. */
export function generateCase(seed, index) {
    const c = generateOne(seed, index);
    return index % 2 === 1 ? mixed(c) : c;
}
function generateOne(seed, index) {
    const id = `${seed}/${index}`;
    const pick = stream(`comforge-verification/case/${id}`);
    const of = (all) => all[pick(all.length)];
    const chance = (percent) => pick(100) < percent;
    const roots = ["src/a", "src/b", "src/b/inner", "src/c", "lib"].slice(0, 2 + pick(4));
    const domains = roots.map((root, i) => ({
        id: `d${i}`,
        root,
        description: `Domain ${i}.`,
        mayImport: roots.flatMap((_, j) => (j !== i && chance(45) ? [`d${j}`] : [])),
    }));
    const files = Array.from({ length: 3 + pick(12) }, (_, i) => ({
        path: `${of([...roots, ...roots, "tools", "src/bb"])}/f${i}.ts`,
        analyzer: "typescript",
        language: "typescript",
        parsed: true,
        sha256: "0".repeat(64),
    }));
    const kinds = ["runtime", "runtime", "runtime", "type", "dynamic", "build", "test", "unknown"];
    const relations = ["import", "import", "import", "reexport", "require", "dynamic-import"];
    const edges = Array.from({ length: pick(3 * files.length) }, (_, i) => {
        const resolution = chance(88) ? "resolved" : of(["external", "unresolved", "unsupported"]);
        const to = of(files).path;
        return {
            from: of(files).path,
            ...(resolution === "resolved" && { to }),
            specifier: resolution === "resolved" ? `~/${to}` : `pkg-${i}`,
            kind: of(kinds),
            relation: of(relations),
            resolution,
            line: 1 + pick(40),
            analyzer: "typescript",
        };
    });
    const both = pick(10);
    const missing = chance(15);
    return {
        id,
        graph: {
            schema: "comforge-dependency-graph/v1",
            ...{ provenance: { producer: "comforge-verification" } },
            analyzers: [
                {
                    id: "typescript",
                    language: "typescript",
                    status: chance(94) ? "complete" : "unavailable",
                },
            ],
            files,
            edges,
            diagnostics: [],
        },
        policy: {
            schema: "comforge-architecture-policy/v1",
            ...{
                graphImport: {
                    trustedProducers: [
                        { producer: "comforge-verification", reason: "generated for a comparison" },
                    ],
                },
            },
            analyzers: { typescript: { extensions: [".ts"] } },
            coverage: {
                require: ["typescript", ...(missing ? ["go"] : [])],
                parseFailures: "incomplete",
                unresolved: chance(80) ? "warn" : "incomplete",
                unsupported: "warn",
                acknowledged: [],
            },
            domains,
            rules: [
                ...(both !== 0
                    ? [
                        {
                            id: "domains",
                            type: "domain-dependencies",
                            severity: "error",
                            ignoreKinds: chance(80) ? ["type"] : ["type", "test"],
                            exceptions: chance(30)
                                ? [{ fromDomain: of(domains).id, toFile: of(files).path, reason: "generated" }]
                                : [],
                        },
                    ]
                    : []),
                ...(both !== 1
                    ? [
                        {
                            id: "cycles",
                            type: "cycles",
                            severity: "error",
                            kinds: chance(70) ? ["runtime"] : ["runtime", "dynamic"],
                            relations: ["import", "reexport", "require"],
                            scope: chance(70) ? "domains" : "sources",
                        },
                    ]
                    : []),
            ],
        },
    };
}
