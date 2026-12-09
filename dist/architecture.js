import { buildReport, VALIDATION_VERSION, } from "./contracts.js";
import { ExceptionLedger, evaluateCoverage, expectedGraphFiles, finding, isAnalyzerMetadata, isArchived, runAnalyzers, scopedFiles, selectFiles, unusedAcknowledgementFindings, } from "./engine.js";
import { dependencyKey, METADATA_LANGUAGES, } from "./graph.js";
import { checkSuppliedGraph, withProvenance } from "./graphTrust.js";
import { basenameOf, compareStrings, dirnameOf, isWithin, matchesAny } from "./paths.js";
import { matchesAnySpecifier, specifierPatternProblem } from "./specifiers.js";
/** The domain owning a path: the longest root that is the path itself or a directory above it. */
export function domainOf(path, domains) {
    let best;
    for (const d of domains)
        if (isWithin(path, d.root) && (!best || d.root.length > best.root.length))
            best = d;
    return best;
}
function ownerOf(ctx, path) {
    if (!ctx.owner.has(path))
        ctx.owner.set(path, domainOf(path, ctx.policy.domains));
    return ctx.owner.get(path);
}
/**
 * Whether an exception or known-edge target names this edge's target: the file itself, or — for a
 * Go import, which names a package — the import path, which covers every file of the package.
 */
function namesTarget(ctx, target, e) {
    return target === e.to || (ctx.languages.get(e.from) === "go" && target === e.specifier);
}
/** Groups edges by dependency (see `dependencyKey`), keeping graph order. */
function byDependency(edges) {
    const groups = new Map();
    for (const e of edges) {
        const key = dependencyKey(e);
        const group = groups.get(key);
        if (group)
            group.push(e);
        else
            groups.set(key, [e]);
    }
    return [...groups.values()];
}
const alsoFiles = (n) => n > 1 ? ` and ${n - 1} other file${n > 2 ? "s" : ""} of the same package` : "";
function edgesFromFiles(ctx, files) {
    const wanted = new Set(files);
    return ctx.graph.edges.filter((e) => wanted.has(e.from));
}
function manifestIntegrity(ctx, rule) {
    const out = [];
    const ids = new Set();
    const roots = new Set();
    const known = new Set(ctx.policy.domains.map((d) => d.id));
    for (const d of ctx.policy.domains) {
        if (ids.has(d.id))
            out.push(finding(rule, {
                path: ctx.policyPath,
                code: "duplicate-id",
                message: `domain id "${d.id}" is declared more than once`,
            }));
        ids.add(d.id);
        if (roots.has(d.root))
            out.push(finding(rule, {
                path: ctx.policyPath,
                code: "duplicate-root",
                message: `domain root "${d.root}" is declared for more than one domain`,
            }));
        roots.add(d.root);
        if (!ctx.repo.exists(d.root))
            out.push(finding(rule, {
                path: ctx.policyPath,
                code: "missing-root",
                message: `domain "${d.id}" declares root "${d.root}", which does not exist`,
            }));
        for (const target of d.mayImport)
            if (!known.has(target))
                out.push(finding(rule, {
                    path: ctx.policyPath,
                    code: "unknown-domain",
                    message: `domain "${d.id}" may import "${target}", which is not a declared domain`,
                }));
    }
    for (const r of ctx.policy.declaredRelationships)
        for (const end of [r.from, r.to])
            if (!known.has(end))
                out.push(finding(rule, {
                    path: ctx.policyPath,
                    code: "unknown-domain",
                    message: `declared relationship ${r.from} -> ${r.to} names "${end}", which is not a declared domain`,
                }));
    return out;
}
function domainDependencies(ctx, rule) {
    rule.exceptions.forEach((e, i) => {
        ctx.ledger.declare(rule.id, i, `${e.fromDomain} → ${e.toFile}`);
    });
    const out = [];
    const candidates = ctx.graph.edges.filter((e) => e.resolution === "resolved" &&
        e.to !== undefined &&
        !rule.ignoreKinds.includes(e.kind) &&
        ctx.analyzed.has(e.from) &&
        ctx.analyzed.has(e.to));
    for (const group of byDependency(candidates)) {
        // One finding per forbidden target domain of the dependency.
        const violations = new Map();
        for (const e of group) {
            const to = e.to;
            const from = ownerOf(ctx, e.from);
            const target = ownerOf(ctx, to);
            if (!from || !target || from.id === target.id || from.mayImport.includes(target.id))
                continue;
            const exception = rule.exceptions.findIndex((x) => x.fromDomain === from.id && namesTarget(ctx, x.toFile, e));
            if (exception !== -1) {
                ctx.ledger.use(rule.id, exception);
                continue;
            }
            const seen = violations.get(target.id);
            if (seen)
                seen.count++;
            else
                violations.set(target.id, { edge: e, count: 1 });
        }
        for (const [toId, { edge: e, count }] of violations) {
            const from = ownerOf(ctx, e.from);
            out.push(finding(rule, {
                path: e.from,
                ...(e.line && { line: e.line }),
                message: `imports "${e.to}"${alsoFiles(count)} (${e.kind} ${e.relation}) — ${from.id} -> ${toId} is not in ${from.id}'s mayImport. ${from.description}`,
            }));
        }
    }
    return out;
}
function cycles(ctx, rule) {
    const inScope = (p) => ctx.analyzed.has(p) && (rule.scope === "sources" || ownerOf(ctx, p) !== undefined);
    const adjacency = new Map();
    for (const e of ctx.graph.edges) {
        if (e.resolution !== "resolved" ||
            !e.to ||
            !rule.kinds.includes(e.kind) ||
            !rule.relations.includes(e.relation))
            continue;
        if (!inScope(e.from) || !inScope(e.to))
            continue;
        const list = adjacency.get(e.from) ?? [];
        list.push(e.to);
        adjacency.set(e.from, list);
    }
    const out = [];
    const reported = new Set();
    const color = new Map();
    const stack = [];
    const dfs = (node) => {
        color.set(node, 1);
        stack.push(node);
        for (const next of adjacency.get(node) ?? []) {
            const c = color.get(next);
            if (c === undefined)
                dfs(next);
            else if (c === 1) {
                const cycle = [...stack.slice(stack.indexOf(next)), next];
                // A Go import names a package (a directory) and reaches each of its files, so one package
                // cycle runs through many file paths: Go files count as their package.
                const unit = (p) => ctx.languages.get(p) === "go" ? `${dirnameOf(p)}/` : p;
                const signature = [...new Set(cycle.map(unit))].sort(compareStrings).join("|");
                if (reported.has(signature))
                    continue;
                reported.add(signature);
                out.push(finding(rule, {
                    path: cycle[0],
                    message: `file-level dependency cycle: ${cycle.join(" -> ")}`,
                }));
            }
        }
        stack.pop();
        color.set(node, 2);
    };
    for (const file of [...ctx.analyzed].filter(inScope).sort(compareStrings))
        if (!color.has(file))
            dfs(file);
    return out;
}
function restrictedDependency(ctx, rule) {
    rule.exceptions.forEach((e, i) => {
        ctx.ledger.declare(rule.id, i, `${e.path} → ${e.target}`);
    });
    const out = [];
    const edges = edgesFromFiles(ctx, scopedFiles(ctx, rule.from)).filter((e) => !rule.ignoreKinds.includes(e.kind));
    for (const group of byDependency(edges)) {
        let first;
        let count = 0;
        for (const e of group) {
            // A repository target is a resolved file; a package target is the specifier itself. An
            // external edge never has a file, so it is matched only against `packages`.
            const target = e.resolution === "resolved" && e.to && matchesAny(e.to, rule.to)
                ? e.to
                : e.resolution === "external" &&
                    matchesAnySpecifier(e.specifier, rule.packages, languageOf(ctx, e.from))
                    ? e.specifier
                    : undefined;
            if (target === undefined)
                continue;
            if (e.to && rule.excludeArchivedTargets && isArchived(ctx, e.to))
                continue;
            const exception = rule.exceptions.findIndex((x) => x.path === e.from && (x.target === target || namesTarget(ctx, x.target, e)));
            if (exception !== -1) {
                ctx.ledger.use(rule.id, exception);
                continue;
            }
            first ??= { edge: e, target };
            count++;
        }
        if (!first)
            continue;
        out.push(finding(rule, {
            path: first.edge.from,
            ...(first.edge.line && { line: first.edge.line }),
            message: `depends on "${first.target}"${alsoFiles(count)}, which this policy forbids for ${rule.from.join(", ")}`,
        }));
    }
    return out;
}
function languageOf(ctx, path) {
    return ctx.languages.get(path);
}
/**
 * Targets a rule names that exist nowhere in the repository (`validate` only, where every file is
 * in scope). A package that is simply never imported is not reported: forbidding an absent
 * dependency is a legitimate, passing policy. A repository glob or a resource file that matches
 * no file is reported, because the rule then cannot fire; a glob that reads like a package name
 * is reported at the rule's severity, since it was almost certainly meant for `packages`.
 */
function unmatchedTargets(ctx, rule) {
    if (ctx.mode !== "validate")
        return [];
    const out = [];
    const globs = rule.type === "restricted-dependency"
        ? rule.to
        : rule.type === "resource-ownership"
            ? rule.files
            : [];
    for (const glob of globs) {
        if (selectFiles(ctx, [glob]).length > 0 || ctx.repo.exists(glob))
            continue;
        const packageLike = rule.type === "restricted-dependency" && specifierPatternProblem(glob) === undefined;
        out.push({
            rule: "policy/unmatched-target",
            type: "policy",
            severity: packageLike ? rule.severity : "warning",
            path: ctx.policyPath,
            code: packageLike ? "package-as-path" : "no-file",
            message: packageLike
                ? `rule "${rule.id}" restricts "${glob}", which matches no repository file and reads as a package name; \`to\` matches repository files only, so list packages in \`packages\``
                : `rule "${rule.id}" names "${glob}", which matches no repository file, so the rule cannot fire — fix or remove it`,
        });
    }
    return out;
}
function isOwner(path, owners) {
    return owners.some((o) => (o.path.endsWith("/") ? path.startsWith(o.path) : path === o.path));
}
function resourceOwnership(ctx, rule) {
    const out = [];
    const files = scopedFiles(ctx, rule.from).filter((f) => !isOwner(f, rule.owners));
    const who = rule.owners.length > 0
        ? `only its declared owners may (${rule.owners.map((o) => o.path).join(", ")})`
        : `no file may: ${rule.unowned}`;
    const edges = edgesFromFiles(ctx, files).filter((e) => !rule.ignoreKinds.includes(e.kind));
    for (const group of byDependency(edges)) {
        const e = group.find((x) => (x.resolution !== "resolved" &&
            matchesAnySpecifier(x.specifier, rule.specifiers, languageOf(ctx, x.from))) ||
            (x.to !== undefined && rule.files.includes(x.to)));
        if (!e)
            continue;
        const bySpecifier = e.resolution !== "resolved";
        out.push(finding(rule, {
            path: e.from,
            ...(e.line && { line: e.line }),
            message: `${bySpecifier ? `uses the resource "${e.specifier}" directly` : `depends on the resource "${e.to}"`}${e.kind === "dynamic" ? " via a dynamic import" : ""} — ${who}`,
        }));
    }
    return out;
}
function literalOwnership(ctx, rule) {
    const owners = new Set(rule.owners.map((o) => o.owner));
    const files = new Set(scopedFiles(ctx, rule.from).filter((f) => !owners.has(f)));
    const out = [];
    for (const lit of ctx.graph.literals ?? []) {
        if (!files.has(lit.path))
            continue;
        for (const owner of rule.owners) {
            const root = [...owner.roots]
                .sort((a, b) => b.length - a.length)
                .find((r) => lit.value === `${r}/` || lit.value.startsWith(`${r}/`));
            if (!root)
                continue;
            out.push(finding(rule, {
                path: lit.path,
                line: lit.line,
                message: `builds a path from the literal "${root}/", an owned root of ${owner.label} (owned by ${owner.owner}) — a second definition of one layout diverges silently; call ${owner.api.length > 0 ? owner.api.join(", ") : "the owner"} instead`,
            }));
            break;
        }
    }
    return out;
}
function unmappedDirectories(ctx, rule) {
    const roots = ctx.policy.domains.map((d) => d.root);
    const out = [];
    for (const parent of rule.watch) {
        for (const entry of ctx.repo.list(parent)) {
            if (!entry.directory)
                continue;
            const dir = `${parent}/${entry.name}`;
            if (roots.includes(dir) || roots.some((r) => isWithin(dir, r)))
                continue;
            const hasSource = ctx.repo
                .list(dir)
                .some((e) => e.file && rule.extensions.some((x) => e.name.endsWith(x)));
            if (!hasSource)
                continue;
            out.push(finding(rule, {
                path: dir,
                message: `directory under ${parent}/ holds source files but no domain owns it — add a domain, or confirm an existing one owns it`,
            }));
        }
    }
    return out;
}
function documentationDrift(ctx, rule) {
    const doc = ctx.repo.readText(rule.document);
    if (doc === undefined)
        return [
            finding(rule, {
                path: rule.document,
                code: "document-missing",
                message: `${rule.document} cannot be read, so domain documentation cannot be checked`,
            }),
        ];
    return ctx.policy.domains
        .filter((d) => matchesAny(d.id, rule.domains) && !doc.includes(basenameOf(d.root)))
        .map((d) => finding(rule, {
        path: d.root,
        message: `domain "${d.id}" (${d.root}) is not mentioned in ${rule.document} — the document may be stale`,
    }));
}
function unmodeledDependency(ctx, rule) {
    const known = new Set(rule.knownEdges.map((k) => `${k.from}|${k.to}`));
    rule.knownEdges.forEach((k, i) => {
        ctx.ledger.declare(rule.id, i, `${k.from} → ${k.to}`);
    });
    const files = scopedFiles(ctx, rule.watch).filter((f) => !ownerOf(ctx, f));
    const out = [];
    const edges = edgesFromFiles(ctx, files).filter((e) => e.resolution === "resolved" &&
        e.to !== undefined &&
        !rule.ignoreKinds.includes(e.kind) &&
        ctx.analyzed.has(e.to));
    const reported = new Set();
    for (const e of edges) {
        const to = ownerOf(ctx, e.to);
        if (!to)
            continue;
        const index = rule.knownEdges.findIndex((k) => k.from === e.from && namesTarget(ctx, k.to, e));
        if (index !== -1)
            ctx.ledger.use(rule.id, index);
        // One finding per dependency and target domain (a Go import fans out to every package file).
        const once = `${dependencyKey(e)}\u0000${to.id}`;
        if (reported.has(once))
            continue;
        reported.add(once);
        const isKnown = index !== -1 || known.has(`${e.from}|${e.to}`);
        out.push(finding(rule, {
            path: e.from,
            ...(e.line && { line: e.line }),
            code: isKnown ? "known" : "new",
            message: `${isKnown ? "KNOWN" : "NEW"} unmodeled→domain edge: imports "${e.to}"${e.kind === "dynamic" ? " (dynamic)" : ""}, inside ${to.id}, from code no domain owns${isKnown ? "" : " — review it, and record it with a reason if intentional"}`,
        }));
    }
    return out;
}
function bundlerIgnoreLocal(ctx, rule) {
    const files = new Set(scopedFiles(ctx, rule.from));
    const out = [];
    for (const a of ctx.graph.annotations ?? []) {
        if (a.kind !== "bundler-ignore-import" || !files.has(a.path) || a.specifier === undefined)
            continue;
        const relative = a.specifier.startsWith("./") || a.specifier.startsWith("../");
        const alias = rule.localPrefixes.find((p) => a.specifier?.startsWith(p));
        if (!relative && !alias)
            continue;
        const via = a.detail?.startsWith("via:") ? ` (via the variable "${a.detail.slice(4)}")` : "";
        out.push(finding(rule, {
            path: a.path,
            line: a.line,
            message: `dynamic import of the local module "${a.specifier}" carries /* webpackIgnore: true */${via}; it is local because ${relative ? "it is a relative specifier" : `it starts with the local alias "${alias}"`}. The directive hides the module from bundling and output file tracing, so it can be missing at runtime while every static check passes`,
        }));
    }
    return out;
}
function runRule(ctx, rule) {
    switch (rule.type) {
        case "manifest-integrity":
            return manifestIntegrity(ctx, rule);
        case "domain-dependencies":
            return domainDependencies(ctx, rule);
        case "cycles":
            return cycles(ctx, rule);
        case "restricted-dependency":
            return restrictedDependency(ctx, rule);
        case "resource-ownership":
            return resourceOwnership(ctx, rule);
        case "literal-ownership":
            return literalOwnership(ctx, rule);
        case "unmapped-directories":
            return unmappedDirectories(ctx, rule);
        case "documentation-drift":
            return documentationDrift(ctx, rule);
        case "unmodeled-dependency":
            return unmodeledDependency(ctx, rule);
        case "typescript/bundler-ignore-local":
            return bundlerIgnoreLocal(ctx, rule);
    }
}
function buildPlan(ctx) {
    const ids = ctx.policy.domains.map((d) => d.id);
    const matrix = {};
    for (const a of ids)
        matrix[a] = Object.fromEntries(ids.map((b) => [b, 0]));
    const outgoing = new Map();
    const incoming = new Map();
    const counted = new Set();
    for (const e of ctx.graph.edges) {
        if (e.resolution !== "resolved" ||
            !e.to ||
            e.kind === "type" ||
            !ctx.analyzed.has(e.from) ||
            !ctx.analyzed.has(e.to))
            continue;
        const from = ownerOf(ctx, e.from);
        const to = ownerOf(ctx, e.to);
        if (!from || !to || from.id === to.id)
            continue;
        // A dependency counts once per domain pair, however many files of a package it reaches.
        const once = `${dependencyKey(e)}\u0000${to.id}`;
        const row = matrix[from.id];
        if (row && !counted.has(once))
            row[to.id] = (row[to.id] ?? 0) + 1;
        counted.add(once);
        outgoing.set(from.id, (outgoing.get(from.id) ?? new Set()).add(e.from));
        incoming.set(to.id, (incoming.get(to.id) ?? new Set()).add(e.to));
    }
    return {
        matrix,
        coupling: ids.map((id) => ({
            domain: id,
            outgoingFiles: outgoing.get(id)?.size ?? 0,
            incomingFiles: incoming.get(id)?.size ?? 0,
        })),
        declaredRelationships: ctx.policy.declaredRelationships,
    };
}
// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------
const PER_FILE_GLOBS = (rule) => {
    switch (rule.type) {
        case "restricted-dependency":
        case "resource-ownership":
        case "literal-ownership":
        case "typescript/bundler-ignore-local":
            return rule.from;
        case "unmodeled-dependency":
            return rule.watch;
        default:
            return [];
    }
};
/** Files the analyzers parse: every domain root's files, `sources`, and per-file rule scopes. */
export function analysisFiles(base, policy) {
    const globs = [
        ...policy.domains.map((d) => (base.repo.isDirectory(d.root) ? `${d.root}/**` : d.root)),
        ...policy.sources,
    ];
    const files = new Set(selectFiles(base, globs));
    for (const rule of policy.rules)
        for (const f of scopedFiles(base, PER_FILE_GLOBS(rule)))
            files.add(f);
    return [...files].sort(compareStrings);
}
/**
 * The graph `architecture graph` exports: what the policy's analyzers produce, with content
 * digests and provenance, so the same graph can later be supplied (`--graph`) and verified.
 */
export async function exportArchitectureGraph(repo, loaded, load) {
    const graph = await buildArchitectureGraph(repo, loaded.policy, "validate", load);
    return withProvenance(graph, repo, loaded.identity.digest, VALIDATION_VERSION);
}
/** Builds the graph a policy needs (used by `run` and by `architecture graph`). */
export async function buildArchitectureGraph(repo, policy, mode, load) {
    const base = {
        repo,
        mode,
        files: policy.files,
        staged: mode === "check" ? repo.staged() : [],
    };
    const literalPrefixes = policy.rules.flatMap((r) => r.type === "literal-ownership" ? r.owners.flatMap((o) => o.roots.map((x) => `${x}/`)) : []);
    return runAnalyzers(repo, policy.analyzers, analysisFiles(base, policy), {
        ...(literalPrefixes.length > 0 && { literalPrefixes }),
        annotations: policy.rules.some((r) => r.type === "typescript/bundler-ignore-local"),
    }, load);
}
export async function runArchitecture(options) {
    const { repo, loaded, mode } = options;
    const policy = loaded.policy;
    const staged = mode === "check" ? repo.staged() : [];
    const base = { repo, mode, files: policy.files, staged };
    if (mode === "check") {
        const relevant = (p) => p === loaded.identity.path ||
            isAnalyzerMetadata(p, policy.analyzers) ||
            policy.domains.some((d) => isWithin(p, d.root)) ||
            matchesAny(p, policy.relevantPaths) ||
            policy.rules.some((r) => matchesAny(p, PER_FILE_GLOBS(r)));
        if (!staged.some((c) => relevant(c.path) || (c.renamedFrom !== undefined && relevant(c.renamedFrom))))
            return buildReport({
                engine: "architecture",
                mode,
                policy: loaded.identity,
                findings: [],
                rules: policy.rules.length,
                skipped: true,
                reasons: ["no staged change touches an architecture-relevant path"],
            });
    }
    const graph = options.graph ?? (await buildArchitectureGraph(repo, policy, mode, options.loadAnalyzer));
    const supplied = options.graph
        ? checkSuppliedGraph(options.graph, repo, {
            graphImport: policy.graphImport,
            policyDigest: loaded.identity.digest,
            expectedFiles: expectedGraphFiles(analysisFiles(base, policy), policy.analyzers),
        })
        : undefined;
    const analyzed = new Set(graph.files.filter((f) => !METADATA_LANGUAGES.has(f.language)).map((f) => f.path));
    const scope = new Set(mode === "check" ? staged.map((c) => c.path) : analyzed);
    const coverage = evaluateCoverage(graph, policy.coverage, Object.keys(policy.analyzers), mode === "check" ? (p) => scope.has(p) : undefined);
    const ctx = {
        ...base,
        policy,
        graph,
        ledger: new ExceptionLedger(),
        analyzed,
        owner: new Map(),
        languages: new Map(graph.files.map((f) => [f.path, f.language])),
        policyPath: loaded.identity.path,
    };
    const findings = [...coverage.findings];
    for (const rule of policy.rules)
        findings.push(...runRule(ctx, rule), ...unmatchedTargets(ctx, rule));
    if (mode === "validate")
        findings.push(...ctx.ledger.unusedFindings(), ...unusedAcknowledgementFindings(coverage.unusedAcknowledgements));
    return buildReport({
        engine: "architecture",
        mode,
        policy: loaded.identity,
        findings,
        rules: policy.rules.length,
        reasons: [...coverage.reasons, ...(supplied?.reasons ?? [])],
        coverage: coverage.coverage,
        ...(mode === "plan" && { plan: buildPlan(ctx) }),
    });
}
