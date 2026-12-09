/**
 * What both engines share: file selection, the archive predicate, staged scoping, analyzer runs,
 * coverage handling, and the exception ledger.
 */
import { AnalyzerUnavailable, loadAnalyzer, unavailableGraph, } from "./analyzers.js";
import { graphCoverage, mergeGraphs } from "./graph.js";
import { compareStrings, isWithin, matchesAny } from "./paths.js";
/** The leading literal segments of a glob — the directory a walk must start from. */
export function staticPrefix(glob) {
    const segments = glob.split("/");
    const out = [];
    for (const [i, s] of segments.entries()) {
        if (/[*?{]/.test(s))
            break;
        if (i === segments.length - 1 && s === "")
            break;
        out.push(s);
    }
    return out.join("/");
}
/** Walk roots for a set of globs, with roots nested inside another root removed. */
export function walkRoots(globs) {
    const roots = [...new Set(globs.map(staticPrefix))].sort(compareStrings);
    if (roots.includes(""))
        return [""];
    return roots.filter((r) => !roots.some((other) => other !== r && isWithin(r, other)));
}
/** File extensions the configured analyzers parse; `undefined` when none is configured. */
export function configuredExtensions(analyzers) {
    const out = [];
    if (analyzers.typescript)
        out.push(...analyzers.typescript.extensions);
    if (analyzers.rust)
        out.push(".rs");
    if (analyzers.go)
        out.push(".go");
    return out.length > 0 ? out : undefined;
}
const GO_METADATA = new Set(["go.mod", "go.sum", "go.work", "go.work.sum"]);
/**
 * Whether a path is metadata a configured analyzer resolves through (go.mod, go.sum, go.work,
 * go.work.sum, vendor/modules.txt for Go), so a staged change to it is relevant even outside every
 * domain root: it can change what every import resolves to.
 */
export function isAnalyzerMetadata(path, analyzers) {
    if (!analyzers.go)
        return false;
    const name = path.slice(path.lastIndexOf("/") + 1);
    return (GO_METADATA.has(name) || path === "vendor/modules.txt" || path.endsWith("/vendor/modules.txt"));
}
/** The files a complete graph must list: `files` narrowed to the configured analyzers' extensions. */
export function expectedGraphFiles(files, analyzers) {
    const extensions = configuredExtensions(analyzers);
    return extensions === undefined
        ? undefined
        : files.filter((f) => extensions.some((e) => f.endsWith(e)));
}
export function isArchived(ctx, path) {
    return matchesAny(path, ctx.files.archive.patterns);
}
/** Files matching `globs` in the working tree (archive directories skipped), sorted. */
export function selectFiles(ctx, globs) {
    if (globs.length === 0)
        return [];
    return ctx.repo
        .walk(walkRoots(globs), {
        ignoreDirectories: ctx.files.ignoreDirectories,
        archiveDirectories: ctx.files.archive.directoryNames,
    })
        .filter((p) => matchesAny(p, globs));
}
/** Staged, not-deleted paths matching `globs` and not archived. */
export function stagedFiles(ctx, globs) {
    return ctx.staged
        .filter((c) => c.status !== "D" && matchesAny(c.path, globs) && !isArchived(ctx, c.path))
        .map((c) => c.path)
        .sort(compareStrings);
}
/** `check`: staged files matching; otherwise every matching file in the tree. Archived files excluded. */
export function scopedFiles(ctx, globs) {
    return ctx.mode === "check"
        ? stagedFiles(ctx, globs)
        : selectFiles(ctx, globs).filter((p) => !isArchived(ctx, p));
}
/** Records which reasoned exceptions matched, so unused ones can be reported. */
export class ExceptionLedger {
    declared = new Map();
    used = new Set();
    declare(rule, index, describe) {
        this.declared.set(`${rule}#${index}`, { rule, describe });
    }
    use(rule, index) {
        this.used.add(`${rule}#${index}`);
    }
    /** Only meaningful when every file was in scope (`validate`). */
    unusedFindings() {
        const out = [];
        for (const [id, { rule, describe }] of this.declared) {
            if (this.used.has(id))
                continue;
            out.push({
                rule: "policy/unused-exception",
                type: "policy",
                severity: "warning",
                message: `exception on rule "${rule}" matched nothing (${describe}) — remove it, so the policy cannot silently allow a future violation`,
            });
        }
        return out;
    }
}
/** Runs the configured analyzers over `files`; an unavailable analyzer is recorded, not fatal. */
export async function runAnalyzers(repo, analyzers, files, request, load = loadAnalyzer) {
    const graphs = [];
    const ids = Object.keys(analyzers)
        .filter((id) => analyzers[id] !== undefined)
        .sort();
    for (const id of ids) {
        const options = analyzers[id];
        let analyzer;
        try {
            analyzer = await load(id, options);
        }
        catch (error) {
            if (error instanceof AnalyzerUnavailable) {
                graphs.push(unavailableGraph(id, id, error.message));
                continue;
            }
            throw error;
        }
        const mine = files.filter((f) => analyzer.extensions.some((e) => f.endsWith(e)));
        try {
            graphs.push(await analyzer.analyze({ repo, files: mine, ...request }));
        }
        catch (error) {
            if (error instanceof AnalyzerUnavailable)
                graphs.push(unavailableGraph(id, analyzer.language, error.message));
            else
                throw error;
        }
    }
    return mergeGraphs(graphs);
}
/**
 * Applies the policy's coverage requirements: a required analyzer that is unavailable, or a
 * coverage gap configured as `incomplete`, makes the run incomplete; `warn`/`error` turn each gap
 * into a finding. A clean result therefore always means complete facts.
 */
export function evaluateCoverage(graph, policy, configured, inScope = () => true) {
    const findings = [];
    const reasons = [];
    const required = policy.require ?? configured;
    const acknowledgedUsed = new Set();
    const acknowledged = (path) => {
        if (path === undefined)
            return false;
        const index = policy.acknowledged.findIndex((a) => matchesAny(path, [a.glob]));
        if (index === -1)
            return false;
        acknowledgedUsed.add(index);
        return true;
    };
    const scoped = (path) => (path === undefined || inScope(path)) && !acknowledged(path);
    for (const a of graph.analyzers) {
        if (a.status === "unavailable" && required.includes(a.id))
            reasons.push(`analyzer ${a.id} is unavailable: ${a.reason ?? "unknown reason"}`);
    }
    // A limit truncated the facts themselves: never a coverage choice, always incomplete.
    for (const d of graph.diagnostics)
        if (d.kind === "limit")
            reasons.push(`${d.analyzer}: ${d.message}`);
    const apply = (action, what, items) => {
        if (items.length === 0 || action === "ignore")
            return;
        if (action === "incomplete") {
            reasons.push(`${items.length} ${what}`);
            return;
        }
        const severity = action === "error" ? "error" : "warning";
        for (const item of items)
            findings.push({
                rule: `coverage/${what.replace(/ /g, "-")}`,
                type: "coverage",
                severity,
                ...(item.path && { path: item.path }),
                ...(item.line && { line: item.line }),
                message: item.message,
            });
    };
    apply(policy.parseFailures, "parse failures", graph.diagnostics
        .filter((d) => (d.kind === "parse-error" || d.kind === "read-error") && scoped(d.path))
        .map((d) => ({ ...(d.path && { path: d.path }), message: `${d.analyzer}: ${d.message}` })));
    apply(policy.unresolved, "unresolved imports", graph.edges
        .filter((e) => e.resolution === "unresolved" && scoped(e.from))
        .map((e) => ({
        path: e.from,
        ...(e.line && { line: e.line }),
        message: `${e.analyzer}: "${e.specifier}" (${e.relation}) does not resolve to a file`,
    })));
    apply(policy.unsupported, "unsupported syntax", [
        ...graph.edges
            .filter((e) => e.resolution === "unsupported" && scoped(e.from))
            .map((e) => ({
            path: e.from,
            ...(e.line && { line: e.line }),
            message: `${e.analyzer}: ${e.relation} with a target the analyzer cannot determine (${e.specifier})`,
        })),
        ...graph.diagnostics
            .filter((d) => (d.kind === "unsupported-syntax" || d.kind === "unresolved") && scoped(d.path))
            .map((d) => ({ ...(d.path && { path: d.path }), message: `${d.analyzer}: ${d.message}` })),
    ]);
    const unusedAcknowledgements = policy.acknowledged
        .filter((_, i) => !acknowledgedUsed.has(i))
        .map((a) => a.glob);
    return { findings, reasons, coverage: graphCoverage(graph), unusedAcknowledgements };
}
export function unusedAcknowledgementFindings(globs) {
    return globs.map((glob) => ({
        rule: "policy/unused-acknowledgement",
        type: "policy",
        severity: "warning",
        message: `coverage acknowledgement "${glob}" matched no coverage gap — remove it, so it cannot hide a future one`,
    }));
}
export function finding(rule, fields) {
    return {
        rule: rule.id,
        type: rule.type,
        severity: rule.severity,
        ...(fields.path !== undefined && { path: fields.path }),
        ...(fields.line !== undefined && { line: fields.line }),
        ...(fields.code !== undefined && { code: fields.code }),
        message: fields.message,
        ...(rule.remediation && { remediation: rule.remediation }),
    };
}
