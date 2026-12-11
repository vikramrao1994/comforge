/**
 * The security engine: evaluates a change (or the whole tree) against the trusted policy.
 *
 * `check` compares two states — the staged index against HEAD, or a committed head against a
 * trusted base — and reads the policy and baseline from the base side. Each rule reports what
 * holds in a state (`inspect`, compared by stable identity: new, existing, resolved) and what the
 * transition did (`compare`: a permission added, a check removed). `validate` inspects the
 * working tree against its own policy and baseline.
 *
 * Fails closed: a supported file the change made unparseable is an `unknown`, blocking finding;
 * missing facts (a required scanner, a truncated report, an unreadable base) make the outcome
 * `incomplete`. Nothing here writes to the repository.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { VALIDATION_VERSION } from "../contracts.js";
import { staticPrefix } from "../engine.js";
import { basenameOf, compareStrings, matchesAny } from "../paths.js";
import { PolicyError } from "../policy.js";
import { defaultBlobReader, defaultGitRunner, } from "../repository.js";
import { BaselineError, baselineDelta, isExpired, parseBaseline, } from "./baseline.js";
import { buildSecurityReport, findingId, } from "./contracts.js";
import { DEFAULT_SECURITY_POLICY_PATH, parseSecurityPolicy, SCANNER_NAMES, } from "./policy.js";
import { MAX_SECRET_MATCHES, printable, safeValue } from "./redact.js";
import { agentPermissions } from "./rules/agentPermissions.js";
import { mcpServers } from "./rules/mcpServers.js";
import { instructionSignals, jsonChange, packageManifest, secrets } from "./rules/misc.js";
import { policyChange } from "./rules/policyChange.js";
import { Unparseable } from "./rules/types.js";
import { workflows } from "./rules/workflows.js";
import { parseSarif, SarifError } from "./sarif.js";
import { ADAPTERS, defaultProcessRunner, resolveBinary, runScanner, } from "./scanners.js";
import { commitSnapshot, EMPTY_SNAPSHOT, indexSnapshot, parseRawDiff, worktreeSnapshot, } from "./snapshot.js";
/** A request the engine cannot evaluate at all (an unknown ref, no policy): not a finding. */
export class SecurityInputError extends Error {
    reason;
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}
const IMPLS = {
    "protected-path": undefined,
    "agent-permissions": agentPermissions,
    "mcp-servers": mcpServers,
    workflows: workflows,
    "package-manifest": packageManifest,
    "json-change": jsonChange,
    "policy-change": policyChange,
    "instruction-signals": instructionSignals,
    secrets: secrets,
};
/** Rule types whose files must parse: unparseable is `unknown`, not clean. */
const STRUCTURED = new Set([
    "agent-permissions",
    "mcp-servers",
    "workflows",
    "package-manifest",
    "json-change",
    "policy-change",
]);
function defaultScannerHost(root) {
    return { run: defaultProcessRunner, resolve: (name) => resolveBinary(name, root) };
}
/**
 * Rule paths match case-insensitively too: on a case-insensitive file system (macOS, Windows)
 * `.Claude/settings.json` is the file the agent reads.
 */
function ruleMatches(path, globs) {
    return (matchesAny(path, globs) ||
        matchesAny(path.toLowerCase(), globs.map((g) => g.toLowerCase())));
}
/**
 * A link or submodule at `path` can stand in for a whole directory a rule watches: the rule's
 * files then live at unwatched paths. True when `path` is a directory prefix of a glob's literal
 * part, or the glob matches at any depth (`**\/…`).
 */
function hidesWatchedDirectory(path, globs, linksToDirectory) {
    const p = path.toLowerCase();
    return globs.some((g) => {
        const prefix = staticPrefix(g).toLowerCase();
        // A glob at any depth: only a link to a directory of the repository can hide its files (a
        // link to a file, or out of the repository, is not resolvable here and is not reported).
        if (prefix === "")
            return linksToDirectory();
        return prefix === p || prefix.startsWith(`${p}/`);
    });
}
/** Whether a link's stored target resolves to a directory of `snapshot`. */
function isDirectoryTarget(linkPath, target, snapshot) {
    if (target === undefined || target.startsWith("/"))
        return false;
    const parts = linkPath.split("/").slice(0, -1);
    for (const segment of target.replace(/\/+$/, "").split("/")) {
        if (segment === "" || segment === ".")
            continue;
        if (segment === "..") {
            if (parts.length === 0)
                return false;
            parts.pop();
        }
        else
            parts.push(segment);
    }
    const dir = `${parts.join("/")}/`;
    return dir !== "/" && snapshot.list().some((f) => f.startsWith(dir));
}
function inIgnored(p, ignore) {
    return p.split("/").some((s) => ignore.includes(s));
}
export async function runSecurity(options) {
    const { repo, mode } = options;
    const git = options.git ?? defaultGitRunner(repo.root);
    const blobs = options.blobs ?? (options.git ? undefined : defaultBlobReader(repo.root));
    const policyPath = options.policyPath ?? DEFAULT_SECURITY_POLICY_PATH;
    const reasons = [];
    const findings = [];
    const coverage = [];
    const tools = [
        { name: "@comforge/validation", version: VALIDATION_VERSION },
    ];
    const today = options.today ?? new Date().toISOString().slice(0, 10);
    // --- states ------------------------------------------------------------------------------
    const MAX_BYTES_BOOT = 16 * 1024 * 1024;
    let base = EMPTY_SNAPSHOT;
    /** Where the policy and baseline are read: the base tip (the newest trusted revision). */
    let trusted = EMPTY_SNAPSHOT;
    let trustedRevision = null;
    let head;
    let changes = [];
    let unsafe = 0;
    let baseSha = null;
    if (mode === "check") {
        if (!repo.gitAvailable())
            throw new SecurityInputError("git-unavailable", "check needs a Git repository");
        if (options.base !== undefined) {
            const b = repo.resolveCommit(options.base);
            const h = repo.resolveCommit(options.head ?? "HEAD");
            if (!b)
                throw new SecurityInputError("unknown-ref", `--base ${options.base} names no commit`);
            if (!h)
                throw new SecurityInputError("unknown-ref", `${options.head ?? "HEAD"} names no commit`);
            // Compare from the merge base, so commits the base gained since the branch point are not
            // read as this change reverting them; the policy still comes from the base tip.
            const mb = git(["merge-base", b, h]);
            const from = mb.status === 0 && /^[0-9a-f]{40}$/.test(mb.stdout.trim()) ? mb.stdout.trim() : b;
            const ts = commitSnapshot(git, b, MAX_BYTES_BOOT, blobs);
            const bs = from === b ? ts : commitSnapshot(git, from, MAX_BYTES_BOOT, blobs);
            const hs = commitSnapshot(git, h, MAX_BYTES_BOOT, blobs);
            if (!ts || !bs || !hs)
                throw new SecurityInputError("git-failed", "could not list the base or head tree");
            trusted = ts;
            trustedRevision = b;
            base = bs;
            head = hs;
            baseSha = from;
            const diff = git(["diff", "--raw", "-z", "-M", "--no-abbrev", "--no-ext-diff", from, h]);
            if (diff.status !== 0)
                throw new SecurityInputError("git-failed", "git diff failed");
            ({ changes, unsafe } = parseRawDiff(diff.stdout));
        }
        else {
            const h = repo.resolveCommit("HEAD");
            if (h) {
                const bs = commitSnapshot(git, h, MAX_BYTES_BOOT, blobs);
                if (!bs)
                    throw new SecurityInputError("git-failed", "could not list HEAD");
                base = bs;
                trusted = bs;
                trustedRevision = h;
                baseSha = h;
            }
            const idx = indexSnapshot(git, MAX_BYTES_BOOT, blobs);
            if (!idx)
                throw new SecurityInputError("git-failed", "could not read the index");
            head = idx;
            const diff = git(["diff", "--cached", "--raw", "-z", "-M", "--no-abbrev", "--no-ext-diff"]);
            if (diff.status !== 0)
                throw new SecurityInputError("git-failed", "git diff --cached failed");
            ({ changes, unsafe } = parseRawDiff(diff.stdout));
        }
    }
    else {
        head = worktreeSnapshot(repo, ["node_modules", ".git"], MAX_BYTES_BOOT);
    }
    // --- policy ------------------------------------------------------------------------------
    const policy = loadPolicy();
    const p = policy.loaded.policy;
    if (mode === "validate" && p.ignoreDirectories.join() !== "node_modules,.git")
        head = worktreeSnapshot(repo, p.ignoreDirectories, MAX_BYTES_BOOT);
    const env = { trustedEndpoints: p.trustedEndpoints };
    const maxBytes = p.limits.maxFileBytes;
    const fits = (v) => v?.text !== undefined && !v.binary && v.text.length <= maxBytes ? v.text : undefined;
    /**
     * What the secrets rule reads: any readable content up to the 16 MiB read bound, binary
     * included (NUL bytes dropped, so UTF-16 text reads as ASCII): a credential is a credential
     * in a `.env` saved as UTF-16 or appended to an image.
     */
    const scannable = (v) => v?.text === undefined ? undefined : v.binary ? v.text.replace(/\0/g, "") : v.text;
    function loadPolicy() {
        const parse = (text) => {
            try {
                return parseSecurityPolicy(text, policyPath);
            }
            catch (error) {
                if (error instanceof PolicyError)
                    throw error;
                throw error;
            }
        };
        if (mode === "validate") {
            const text = options.policyText ?? repo.readText(policyPath);
            if (text === undefined)
                throw new SecurityInputError("policy-missing", `no security policy at ${policyPath}`);
            return { loaded: parse(text), source: "worktree" };
        }
        const atBase = trusted.read(policyPath);
        if (atBase?.text !== undefined)
            return { loaded: parse(atBase.text), source: "base" };
        if (atBase !== undefined)
            throw new SecurityInputError("policy-unreadable", `the trusted policy ${policyPath} is not a readable text file at the base`);
        const proposed = head.read(policyPath)?.text;
        if (proposed === undefined)
            throw new SecurityInputError("policy-missing", `no security policy at ${policyPath} in the base or the change`);
        if (options.requireTrustedPolicy)
            reasons.push(`no policy at the trusted base: ${policyPath} is introduced by this change`);
        return { loaded: parse(proposed), source: "worktree" };
    }
    // --- baseline ----------------------------------------------------------------------------
    const baselinePath = p.baseline?.path;
    let baseline;
    let baselineDigest = null;
    const readBaseline = (snap) => {
        if (!baselinePath)
            return undefined;
        const v = mode === "validate" ? repo.readText(baselinePath) : snap.read(baselinePath)?.text;
        if (v === undefined)
            return undefined;
        try {
            return parseBaseline(v, baselinePath);
        }
        catch (error) {
            if (error instanceof BaselineError) {
                reasons.push(`${error.message}: ${error.issues.slice(0, 3).join("; ")}`);
                return "invalid";
            }
            throw error;
        }
    };
    const trustedSnap = mode === "check" && policy.source === "base" ? trusted : head;
    const b0 = readBaseline(trustedSnap);
    if (b0 && b0 !== "invalid") {
        baseline = b0;
        baselineDigest = b0.digest;
    }
    // --- helpers -----------------------------------------------------------------------------
    const pending = (rule, raw, status, source = "builtin") => {
        const action = rule.codes?.[raw.code] ?? rule.action;
        if (action === "allow")
            return;
        const remediation = raw.remediation ?? rule.remediation;
        findings.push({
            id: findingId({
                rule: rule.id,
                code: raw.code,
                path: raw.path,
                ...(raw.subject !== undefined && { subject: raw.subject }),
            }),
            rule: rule.id,
            type: rule.type,
            code: raw.code,
            severity: action === "deny" ? "error" : "warning",
            status,
            confidence: raw.confidence,
            ...(raw.path && { path: raw.path }),
            ...(raw.line !== undefined && { line: raw.line }),
            ...(raw.subject !== undefined && { subject: raw.subject }),
            message: raw.message,
            ...(remediation && { remediation }),
            ...(raw.evidence && { evidence: raw.evidence }),
            source,
        });
    };
    const idOf = (ruleId, r) => findingId({
        rule: ruleId,
        code: r.code,
        path: r.path,
        ...(r.subject !== undefined && { subject: r.subject }),
    });
    const ignore = p.ignoreDirectories;
    // ignoreDirectories narrows the walk of `validate`; a change is evaluated wherever it is, since
    // an agent reads `.claude/commands/node_modules/x.md` as readily as any other file.
    let relevantChanges = [...changes];
    if (unsafe > 0)
        reasons.push(`${unsafe} changed path(s) have names this engine does not evaluate (a backslash, a drive letter or an empty segment)`);
    if (relevantChanges.length > p.limits.maxChangedFiles) {
        reasons.push(`${relevantChanges.length} changed files exceed limits.maxChangedFiles (${p.limits.maxChangedFiles}); only the first ${p.limits.maxChangedFiles} were evaluated`);
        relevantChanges = relevantChanges.slice(0, p.limits.maxChangedFiles);
    }
    if (mode === "check") {
        base.prefetch?.(relevantChanges.filter((c) => c.status !== "A").map((c) => c.from ?? c.path));
        head.prefetch?.(relevantChanges.filter((c) => c.status !== "D").map((c) => c.path));
    }
    // --- rules -------------------------------------------------------------------------------
    for (const rule of p.rules) {
        const impl = IMPLS[rule.type];
        if (mode === "check") {
            const touched = relevantChanges.filter((c) => (ruleMatches(c.path, rule.paths) ||
                (c.from !== undefined && ruleMatches(c.from, rule.paths))) &&
                !(rule.type === "secrets" && matchesAny(c.path, rule.exclude)));
            let partial = 0;
            if (rule.type !== "secrets" && rule.type !== "protected-path")
                for (const c of relevantChanges) {
                    const link = c.newMode === "120000" || c.newMode === "160000";
                    if (!link || c.status === "D" || touched.includes(c))
                        continue;
                    const target = () => isDirectoryTarget(c.path, head.read(c.path)?.target, head);
                    if (!hidesWatchedDirectory(c.path, rule.paths, target))
                        continue;
                    pending(rule, {
                        code: c.newMode === "160000" ? "submodule" : "symlink",
                        path: c.path,
                        message: `${printable(c.path)} is now a ${c.newMode === "160000" ? "submodule" : "symbolic link"} where this rule's files may live; its content is not analysed`,
                        confidence: "semantic",
                        remediation: "Commit the files themselves, not a link or a submodule.",
                    }, "new");
                }
            for (const c of touched) {
                if (rule.type === "protected-path") {
                    protectedPath(rule, c);
                    continue;
                }
                if (!impl)
                    continue;
                // A file renamed in from outside the rule's paths has no governed past: everything in it
                // is new, so a broad permission cannot be laundered in from an example file.
                const fromGoverned = c.from === undefined || ruleMatches(c.from, rule.paths);
                const before = c.status === "A" || !fromGoverned ? undefined : base.read(c.from ?? c.path);
                const after = c.status === "D" ? undefined : head.read(c.path);
                if (after?.symlink || (c.newMode === "120000" && c.status !== "D")) {
                    // A link has no content to scan for secrets; for every other rule it hides the file.
                    if (rule.type === "secrets")
                        continue;
                    pending(rule, {
                        code: "symlink",
                        path: c.path,
                        message: `${c.path} is now a symbolic link; links are not followed, so its target is not analysed`,
                        confidence: "semantic",
                        remediation: "Commit the file itself, not a link to it.",
                    }, "new");
                    continue;
                }
                const structured = STRUCTURED.has(rule.type);
                const afterText = rule.type === "secrets" ? scannable(after) : fits(after);
                const beforeText = rule.type === "secrets" ? scannable(before) : fits(before);
                if (rule.type === "secrets" && after?.tooLarge)
                    reasons.push(`${printable(c.path)} is over 16 MiB and was not scanned for secrets`);
                if (after !== undefined && afterText === undefined) {
                    if (!structured) {
                        if (!after.binary)
                            partial++;
                        continue;
                    }
                    pending(rule, {
                        code: "unreadable",
                        path: c.path,
                        message: `${c.path} could not be read as text within limits.maxFileBytes (${maxBytes}); it cannot be analysed`,
                        confidence: "semantic",
                    }, "unknown");
                    continue;
                }
                let beforeState = [];
                let afterState = [];
                let beforeOk = beforeText !== undefined;
                try {
                    if (beforeText !== undefined && impl.inspect)
                        beforeState = impl
                            .inspect(c.from ?? c.path, beforeText, rule, env)
                            .map((f) => ({ ...f, path: c.path }));
                }
                catch (error) {
                    if (!(error instanceof Unparseable))
                        throw error;
                    beforeOk = false;
                }
                try {
                    if (afterText !== undefined && impl.inspect)
                        afterState = impl.inspect(c.path, afterText, rule, env);
                    // A policy renamed to a name the rule does not watch is, for that rule, a deletion of
                    // the watched policy: report it under the old name, not as an unknown new file.
                    const leaving = rule.type === "policy-change" &&
                        c.from !== undefined &&
                        fromGoverned &&
                        !ruleMatches(c.path, rule.paths);
                    const transitions = impl.compare
                        ? impl.compare(leaving ? c.from : c.path, beforeOk ? beforeText : undefined, leaving ? undefined : afterText, rule, env)
                        : [];
                    const beforeIds = new Map(beforeState.map((f) => [idOf(rule.id, f), f]));
                    const afterIds = new Set();
                    if (rule.type === "secrets" && afterState.length >= MAX_SECRET_MATCHES)
                        reasons.push(`${printable(c.path)} has more secret matches than are read (${MAX_SECRET_MATCHES})`);
                    for (const f of afterState) {
                        const id = idOf(rule.id, f);
                        afterIds.add(id);
                        pending(rule, f, beforeIds.has(id) ? "existing" : "new");
                    }
                    for (const [id, f] of beforeIds)
                        if (!afterIds.has(id))
                            pending(rule, f, "resolved");
                    for (const f of transitions)
                        pending(rule, f, "new");
                }
                catch (error) {
                    if (!(error instanceof Unparseable))
                        throw error;
                    pending(rule, {
                        code: "unparseable",
                        path: c.path,
                        message: `${error.message}: the change made a ${rule.type} file unanalysable`,
                        confidence: "semantic",
                        remediation: "Make the file valid again; an unparseable configuration cannot be checked.",
                    }, "unknown");
                }
            }
            coverage.push({
                component: rule.id,
                status: touched.length === 0 ? "not-applicable" : partial > 0 ? "partial" : "complete",
                files: touched.length,
                ...(partial > 0 && {
                    reason: `${partial} file(s) over limits.maxFileBytes or unreadable were not scanned`,
                }),
            });
        }
        else {
            if (!impl?.inspect) {
                coverage.push({
                    component: rule.id,
                    status: "not-applicable",
                    files: 0,
                    reason: `${rule.type} compares changes; use check`,
                });
                continue;
            }
            const files = head
                .list()
                .filter((f) => ruleMatches(f, rule.paths) &&
                !inIgnored(f, ignore) &&
                !(rule.type === "secrets" && matchesAny(f, rule.exclude)));
            let partial = 0;
            for (const f of files) {
                const v = head.read(f);
                const text = rule.type === "secrets" ? scannable(v) : fits(v);
                if (text === undefined) {
                    if (v?.binary)
                        continue;
                    if (STRUCTURED.has(rule.type)) {
                        pending(rule, {
                            code: "unreadable",
                            path: f,
                            message: `${f} could not be read as text within limits.maxFileBytes`,
                            confidence: "semantic",
                        }, "unknown");
                        reasons.push(`${f} could not be analysed by ${rule.id}`);
                    }
                    else
                        partial++;
                    continue;
                }
                try {
                    for (const r of impl.inspect(f, text, rule, env))
                        pending(rule, r, "new");
                }
                catch (error) {
                    if (!(error instanceof Unparseable))
                        throw error;
                    pending(rule, { code: "unparseable", path: f, message: error.message, confidence: "semantic" }, "unknown");
                    reasons.push(`${f} could not be parsed by ${rule.id}`);
                }
            }
            coverage.push({
                component: rule.id,
                status: files.length === 0 ? "not-applicable" : partial > 0 ? "partial" : "complete",
                files: files.length,
                ...(partial > 0 && {
                    reason: `${partial} file(s) over limits.maxFileBytes or unreadable were not scanned`,
                }),
            });
        }
    }
    function protectedPath(rule, c) {
        const event = c.status === "A"
            ? "added"
            : c.status === "D"
                ? "deleted"
                : c.status === "R"
                    ? "renamed"
                    : c.status === "T" || (c.oldMode !== c.newMode && c.oldMode !== "000000")
                        ? "mode"
                        : "modified";
        if (!rule.events.includes(event))
            return;
        pending(rule, {
            code: c.newMode === "120000" && c.status !== "D" ? "symlink" : event,
            path: c.path,
            subject: c.from ?? c.path,
            message: `protected path ${event}${c.from ? ` from ${c.from}` : ""}${c.newMode === "120000" ? " (now a symbolic link)" : ""}`,
            confidence: "changed",
            ...(c.oldMode !== c.newMode &&
                c.oldMode !== "000000" &&
                c.newMode !== "000000" && {
                evidence: { before: `mode ${c.oldMode}`, after: `mode ${c.newMode}` },
            }),
        }, "new");
    }
    // --- self-protection: the policy and the baseline ------------------------------------------
    if (mode === "check") {
        const self = { id: "self-protection", type: "policy", action: p.selfProtection };
        const policyChange = relevantChanges.find((c) => c.path === policyPath || c.from === policyPath);
        if (policyChange)
            pending(policy.source === "worktree" ? { ...self, action: "warn" } : self, {
                code: policy.source === "worktree"
                    ? "policy-introduced"
                    : `policy-${policyChange.status === "D" ? "deleted" : "modified"}`,
                path: policyPath,
                message: policy.source === "worktree"
                    ? "the security policy is introduced by this change, so it is not yet trusted; once it is in the base, later changes are judged by it"
                    : "the change modifies the security policy it is judged by; the policy in the trusted base was applied",
                confidence: "changed",
                remediation: "Change the security policy in its own reviewed change, through the repository's owner path.",
            }, "new");
        if (baselinePath &&
            relevantChanges.some((c) => c.path === baselinePath || c.from === baselinePath)) {
            const after = readBaseline(head);
            // What this change added: compared with the baseline at the point it started from.
            const before = readBaseline(base);
            const delta = baselineDelta(before === "invalid" ? undefined : before, after === "invalid" ? undefined : after);
            for (const e of delta.added)
                pending({ id: "baseline", type: "baseline", action: "deny" }, {
                    code: "addition",
                    path: baselinePath,
                    subject: e.id,
                    message: `the change adds a baseline entry for ${e.rule}/${e.code}${e.path ? ` at ${e.path}` : ""}; a change cannot accept its own findings`,
                    confidence: "semantic",
                    remediation: "Fix the finding, or propose the baseline entry in a separate change reviewed by the policy's owner.",
                }, "new");
            for (const e of delta.changed)
                pending({ ...self, id: "baseline" }, {
                    code: "extended",
                    path: baselinePath,
                    subject: e.id,
                    message: `the change extends the expiry of baseline entry ${e.id}`,
                    confidence: "semantic",
                }, "new");
        }
    }
    // --- scanners ----------------------------------------------------------------------------
    const host = options.scanners === false ? undefined : (options.scanners ?? defaultScannerHost(repo.root));
    for (const name of SCANNER_NAMES) {
        const config = p.scanners[name];
        if (!config)
            continue;
        const adapter = ADAPTERS[name];
        const rule = { id: `scanner.${name}`, type: "scanner", action: config.action };
        if (!host) {
            coverage.push({
                component: `scanner:${name}`,
                status: "unavailable",
                files: 0,
                reason: "scanners were not run",
            });
            if (config.required)
                reasons.push(`required scanner ${name} was not run`);
            continue;
        }
        const collect = (snap, paths) => {
            const files = new Map();
            for (const f of paths) {
                if ((mode === "validate" && inIgnored(f, ignore)) || !adapter.relevant(f))
                    continue;
                const v = snap.read(f);
                // gitleaks reads any text up to the 16 MiB read bound; the others read what rules read.
                const text = name === "gitleaks" ? (v?.binary ? undefined : v?.text) : fits(v);
                if (text !== undefined)
                    files.set(f, text);
            }
            return files;
        };
        const runs = [];
        if (mode === "check") {
            const afterPaths = relevantChanges.filter((c) => c.status !== "D").map((c) => c.path);
            const beforePaths = relevantChanges
                .filter((c) => c.status !== "A")
                .map((c) => c.from ?? c.path);
            const afterFiles = collect(head, afterPaths);
            runs.push({ side: "after", run: runScanner(adapter, config, afterFiles, host) });
            const beforeFiles = collect(base, beforePaths);
            // Renamed files are compared under their new path.
            const renamed = new Map(relevantChanges.filter((c) => c.from).map((c) => [c.from, c.path]));
            const beforeMapped = new Map([...beforeFiles].map(([k, v]) => [renamed.get(k) ?? k, v]));
            if (beforeMapped.size > 0)
                runs.push({ side: "before", run: runScanner(adapter, config, beforeMapped, host) });
        }
        else {
            runs.push({
                side: "after",
                run: runScanner(adapter, config, collect(head, head.list()), host),
            });
        }
        const worst = runs.find((r) => r.run.status === "failed") ??
            runs.find((r) => r.run.status === "unavailable") ??
            runs.find((r) => r.run.status === "complete") ??
            runs[0];
        const status = worst?.run.status ?? "not-applicable";
        const version = runs.find((r) => r.run.version)?.run.version;
        if (version)
            tools.push({ name, version });
        coverage.push({
            component: `scanner:${name}`,
            status,
            files: runs.find((r) => r.side === "after")?.run.files ?? 0,
            ...(version && { version }),
            ...(worst?.run.reason && { reason: worst.run.reason }),
        });
        // A scanner that is absent is the configured "optional" case; one that ran and failed (an
        // unexpected exit, a timeout, a malformed report, a refused binary) is never a clean result.
        if (status === "failed" || (config.required && status === "unavailable"))
            reasons.push(`${config.required ? "required " : ""}scanner ${name}: ${worst?.run.reason ?? status}`);
        const after = runs.find((r) => r.side === "after")?.run.report;
        const before = runs.find((r) => r.side === "before")?.run.report;
        for (const r of runs)
            if (r.run.report)
                checkTruncation(name, r.run.report, config.required);
        const afterRun = runs.find((r) => r.side === "after")?.run;
        if (afterRun?.status !== "complete")
            continue;
        const renamedBack = new Map(relevantChanges.filter((c) => c.from).map((c) => [c.path, c.from]));
        /** A digest of the reported line in the evaluated state: stable when the line moves. */
        const locator = (side, res) => {
            if (!res.path || res.line === undefined)
                return String(res.line ?? 0);
            const v = side === "after" ? head.read(res.path) : base.read(renamedBack.get(res.path) ?? res.path);
            const text = v?.text?.split("\n")[res.line - 1];
            return text === undefined
                ? `line-${res.line}`
                : createHash("sha256").update(text.trim()).digest("hex").slice(0, 16);
        };
        const toRaw = (res, side) => ({
            code: res.ruleId
                .toLowerCase()
                .replace(/[^a-z0-9-]+/g, "-")
                .replace(/^-+|-+$/g, "")
                .slice(0, 64) || "finding",
            path: res.path ?? "",
            ...(res.line !== undefined && { line: res.line }),
            subject: adapter.subject(res.ruleId, res.message, locator(side, res)),
            message: `${name}: ${res.message}`,
            confidence: "reported",
            error: adapter.isError(res.level),
        });
        const beforeIds = new Set((before?.results ?? []).map((r) => idOf(rule.id, toRaw(r, mode === "check" ? "before" : "after"))));
        const afterIds = new Set();
        for (const res of after?.results ?? []) {
            const raw = toRaw(res, "after");
            const id = idOf(rule.id, raw);
            afterIds.add(id);
            pending({ ...rule, action: raw.error ? config.action : "warn" }, raw, beforeIds.has(id) ? "existing" : "new", name);
        }
        for (const res of before?.results ?? []) {
            const raw = toRaw(res, "before");
            if (!afterIds.has(idOf(rule.id, raw)))
                pending({ ...rule, action: raw.error ? config.action : "warn" }, raw, "resolved", name);
        }
    }
    function checkTruncation(name, report, required) {
        if (report.truncated > 0)
            reasons.push(`${name} reported more results than the engine reads (${report.truncated} not read)`);
        if (report.outsideRoot > 0 && required)
            reasons.push(`${name} reported ${report.outsideRoot} location(s) outside the scanned tree`);
    }
    // --- imported SARIF ----------------------------------------------------------------------
    for (const imported of options.sarif ?? []) {
        let parsed;
        try {
            parsed = parseSarif(imported.text, [repo.root, repo.realRoot]);
        }
        catch (error) {
            if (!(error instanceof SarifError))
                throw error;
            reasons.push(`imported report ${imported.label} is malformed: ${error.message}`);
            coverage.push({
                component: `import:${imported.label}`,
                status: "failed",
                files: 0,
                reason: error.message,
            });
            continue;
        }
        checkTruncation(`imported report ${imported.label}`, parsed, true);
        for (const t of parsed.tools)
            tools.push({ name: t.name, version: t.version ?? "unknown" });
        coverage.push({
            component: `import:${imported.label}`,
            status: "complete",
            files: parsed.results.length,
        });
        for (const res of parsed.results) {
            const tool = res.tool
                .toLowerCase()
                .replace(/[^a-z0-9-]+/g, "-")
                .slice(0, 48) || "tool";
            pending({ id: `import.${tool}`, type: "scanner", action: res.level === "error" ? "deny" : "warn" }, {
                code: res.ruleId
                    .toLowerCase()
                    .replace(/[^a-z0-9-]+/g, "-")
                    .replace(/^-+|-+$/g, "")
                    .slice(0, 64) || "finding",
                path: res.path ?? "",
                ...(res.line !== undefined && { line: res.line }),
                subject: `${safeValue(res.ruleId, 200)} ${res.message}`,
                message: `${safeValue(res.tool, 100)}: ${res.message}`,
                confidence: "reported",
            }, "new", `import:${res.tool}`);
        }
    }
    // --- baseline, blocking --------------------------------------------------------------------
    const entries = new Map((baseline?.entries ?? []).map((e) => [e.id, e]));
    const used = new Set();
    const final = [];
    for (const f of findings) {
        let status = f.status;
        const entry = entries.get(f.id);
        if (entry &&
            (status === "new" || status === "existing") &&
            f.rule !== "baseline" &&
            f.rule !== "self-protection") {
            used.add(f.id);
            if (!isExpired(entry, today))
                status = "baselined";
        }
        const blocking = f.severity === "error" &&
            (status === "new" ||
                status === "unknown" ||
                (status === "existing" && (p.baseline?.blockExisting ?? false)));
        final.push({ ...f, status, blocking });
    }
    for (const e of baseline?.entries ?? []) {
        if (used.has(e.id) && isExpired(e, today))
            final.push({
                id: findingId({
                    rule: "baseline",
                    code: "expired",
                    path: baselinePath ?? "",
                    subject: e.id,
                }),
                rule: "baseline",
                type: "baseline",
                code: "expired",
                severity: "warning",
                status: "new",
                confidence: "semantic",
                blocking: false,
                ...(baselinePath && { path: baselinePath }),
                subject: e.id,
                message: `baseline entry ${e.id} (${e.rule}/${e.code}) expired on ${e.expires}; its finding counts again`,
                source: "builtin",
            });
        if (mode === "validate" && !used.has(e.id))
            final.push({
                id: findingId({
                    rule: "baseline",
                    code: "unused",
                    path: baselinePath ?? "",
                    subject: e.id,
                }),
                rule: "baseline",
                type: "baseline",
                code: "unused",
                severity: "warning",
                status: "new",
                confidence: "semantic",
                blocking: false,
                ...(baselinePath && { path: baselinePath }),
                subject: e.id,
                message: `baseline entry ${e.id} (${e.rule}/${e.code}) matches no finding; remove it so it cannot hide a future one`,
                source: "builtin",
            });
    }
    const binding = {
        repository: options.repository ?? basenameOf(path.resolve(repo.root).split(path.sep).join("/")),
        base: baseSha,
        head: head.identity,
        policy: {
            ...policy.loaded.identity,
            source: policy.source,
            ...(policy.source === "base" && trustedRevision && { revision: trustedRevision }),
        },
        baseline: baselinePath
            ? {
                path: baselinePath,
                digest: baselineDigest,
                source: mode === "check" && policy.source === "base" ? "base" : "worktree",
            }
            : null,
        tools: tools.sort((a, b) => compareStrings(a.name, b.name)),
    };
    return buildSecurityReport({
        mode,
        binding,
        findings: final,
        reasons,
        coverage,
        rules: p.rules.length,
        changedFiles: relevantChanges.length,
        maxFindings: p.limits.maxFindings,
        skipped: mode === "check" && changes.length === 0 && unsafe === 0,
    });
}
