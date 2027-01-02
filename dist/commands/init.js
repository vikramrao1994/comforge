import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONFIG_FILE, CONFIG_SCHEMA, parseConfig } from "../config.js";
import { EXIT, fail } from "../errors.js";
import { canonical, stableJson } from "../json.js";
import { detectRepository, discoverBaseBranch, proposeTddRunner, proposeValidation, } from "../onboarding.js";
import { locateRepository } from "../repository.js";
import { gitRun } from "../runtime.js";
import { PACKAGE_VERSION } from "./agent.js";
import { ANALYZER_PEERS, loadValidation, VALIDATION_PEER_VERSION as VALIDATION_VERSION, } from "./validation.js";
/**
 * `comforge init`: detects a repository's conventions and proposes the smallest configuration
 * that works. It previews by default; `--write` writes `comforge.config.json` when it does not
 * exist, and on a rerun adds only what is missing from it: a value the owner set is never changed
 * (`--force` is the owner's explicit consent to replace the file). With `--policies` it also
 * proposes editable architecture, hygiene and security policies, written only where none exists.
 * It never writes a credential, a permission, a hook or a GitHub setting, never runs a script it
 * finds, and changes nothing on a rerun with the same inputs.
 *
 * Anything it cannot detect is written so that it fails closed: an unknown test command becomes a
 * validation command that fails with an instruction, so nothing is published unvalidated until
 * someone configures it. Anything ambiguous is reported, not guessed.
 */
export const POLICY_CHOICES = ["architecture", "hygiene", "security"];
export const INIT_LANGUAGES = [
    "go",
    "typescript",
    "javascript",
    "rust",
    "python",
];
function readRemote(rt, root) {
    const remotes = gitRun(rt, root, ["remote"]).stdout.split("\n").filter(Boolean);
    const name = remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
    const url = name ? gitRun(rt, root, ["config", "--get", `remote.${name}.url`]).stdout.trim() : "";
    const m = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(url);
    return { name, url, repository: m ? { owner: m[1], name: m[2] } : null };
}
const fileExists = (root, file) => existsSync(path.join(root, file));
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** How a validation command runs the comforge CLI in this repository. */
export function comforgeCommand(root, args, analyzers = []) {
    let pkg = {};
    try {
        pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) ?? {};
    }
    catch { }
    const installed = ["dependencies", "devDependencies"].some((k) => isObject(pkg[k]) && pkg[k]["@comforge/cli"] !== undefined);
    if (installed)
        return ["node_modules/.bin/comforge", ...args];
    // No package.json pins it (a Go or Rust repository): exact versions through npx.
    // Install scripts never run: the analyzers use prebuilt grammars only.
    const peers = [...new Set(analyzers.flatMap((a) => ANALYZER_PEERS[a]))].sort();
    return [
        "npx",
        "--yes",
        "--ignore-scripts",
        `--package=@comforge/cli@${PACKAGE_VERSION}`,
        `--package=@comforge/validation@${VALIDATION_VERSION}`,
        ...peers.map((p) => `--package=${p}`),
        "comforge",
        ...args,
    ];
}
export function proposedConfig(remote, branch, commands, provision, reportDir, security) {
    return {
        schema: CONFIG_SCHEMA,
        repository: {
            owner: remote.repository?.owner ?? "OWNER",
            name: remote.repository?.name ?? "REPOSITORY",
            baseBranch: branch.branch,
            remote: remote.name ?? "origin",
        },
        checkout: { provision: provision.map((c) => [...c]) },
        validation: {
            commands: commands.length > 0
                ? commands.map((c) => ({ name: c.name, run: [...c.run] }))
                : [
                    {
                        name: "configure-validation",
                        run: [
                            "sh",
                            "-c",
                            `echo "configure validation.commands in ${CONFIG_FILE}" >&2; exit 1`,
                        ],
                    },
                ],
        },
        evidence: { reportDir },
        ...(security ? { verification: { security: { policy: "comforge.security.json" } } } : {}),
    };
}
/**
 * `--governed`: the specification, completion and (when its manifest exists) context sections a
 * governed lifecycle needs, with valid defaults derived from the repository name. Capabilities and
 * authorization are owner decisions: they are listed, never written.
 */
export function governedSections(repository, root) {
    const slug = (repository?.name ?? "project")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 28) || "project";
    return {
        specification: {
            required: true,
            digestScheme: `${slug}-spec/v1`,
            markerNamespace: `${slug}-spec`,
            publisherName: `${repository?.name ?? "Project"} specifications`.slice(0, 80),
            publishToolName: "comforge_spec_publish",
        },
        completion: {
            scheme: `${slug}-completion/v1`,
            markerNamespace: `${slug}-lifecycle`,
            runner: { id: "agent", label: "coding agent" },
        },
        ...(fileExists(root, "context/routing.json")
            ? { context: { manifest: "context/routing.json" } }
            : {}),
    };
}
export const OWNER_DECISIONS = [
    "security.authorization: operator (whoever runs the CLI with the credential decides each write) or owner-grant (an owner-signed grant per write); unset refuses every GitHub write",
    "security.capabilities: the default is pulls:create, pulls:update, issues:comment; add issues:create to publish new specification issues, issues:update to adopt existing issues (spec adopt) or replace a specification",
    "security.credentials: env (a named variable, GITHUB_TOKEN by default) or gh; never commit the credential",
    "specification.required stays true for a governed repository; comforge never relaxes it for you",
];
/**
 * The owner's configuration with only the missing keys added. Values the owner set win; the
 * owner's validation commands are never extended (a proposed one is a suggestion).
 */
export function mergeConfig(current, proposed, pointer = "", changes = []) {
    const merged = { ...current };
    for (const [key, value] of Object.entries(proposed)) {
        const p = `${pointer}/${key}`;
        if (!(key in current)) {
            merged[key] = value;
            changes.push({ path: p, kind: "add", proposed: value });
        }
        else if (isObject(current[key]) && isObject(value))
            merged[key] = mergeConfig(current[key], value, p, changes).merged;
        else if (p === "/validation/commands" && Array.isArray(current[key]) && Array.isArray(value)) {
            const names = new Set(current[key].map((c) => (isObject(c) ? c.name : undefined)));
            for (const c of value)
                if (!names.has(c.name))
                    changes.push({ path: `${p}/${c.name}`, kind: "suggest", proposed: c });
        }
        else if (canonical(current[key]) !== canonical(value))
            changes.push({ path: p, kind: "keep", current: current[key], proposed: value });
    }
    return { merged, changes };
}
export const NEEDS_CARGO = "reading a Rust workspace starts cargo, which takes settings from the folder; run it yourself in a repository you trust";
/** Where a remote is, by its host alone: everything else in an address can be a credential or a path. */
export const publicUrl = (url) => {
    if (url === "")
        return "none";
    const scp = /^[^\s/@:]+@([A-Za-z0-9.-]+):(?!:)/.exec(url);
    if (scp)
        return `an address on ${scp[1]}`;
    if (/^(?:https?|ssh|git):\/\//i.test(url))
        try {
            const { hostname } = new URL(url);
            if (/^[A-Za-z0-9.-]+$/.test(hostname))
                return `an address on ${hostname}`;
        }
        catch { }
    return /^(?:file:|[./~]|[A-Za-z]:[\\/])/.test(url)
        ? "a path on this computer"
        : "an address that is not shown";
};
export const ANALYZER_FAILED = "the analyzer could not read this repository's files; comforge architecture plan says more";
const ANALYZERS = ["go", "typescript", "rust"];
const analyzersOf = (detection) => ANALYZERS.filter((id) => detection.languages.some((l) => l.root && l.id === id));
export const JAVASCRIPT_BY_HAND = "a starting policy is made from TypeScript, Go or Rust files; for JavaScript, write the domains by hand (the TypeScript analyzer reads .js files)";
export const NOT_IN_GIT = "no source file is in Git yet, and only files in Git are read: git add them, then plan again";
async function planPolicies(root, detection, wanted, loader, git, onlyGit) {
    const unavailable = (note) => wanted.map((kind) => ({
        kind,
        path: `comforge.${kind}.json`,
        state: "unavailable",
        written: false,
        notes: [note],
    }));
    let v;
    try {
        v = (await loadValidation(loader));
    }
    catch (error) {
        return unavailable(error instanceof Error ? error.message : String(error));
    }
    if (typeof v.scaffoldArchitecture !== "function")
        return unavailable(`the installed @comforge/validation has no policy scaffolds; it needs ${VALIDATION_VERSION} or later`);
    const repo = v.openRepository(root, { git });
    const languages = analyzersOf(detection);
    const onlyOutsideGit = () => git(["ls-files"]).stdout.trim() === "" &&
        git(["ls-files", "--others", "--exclude-standard", "--directory"]).stdout.trim() !== "";
    const out = [];
    // Hygiene last: it protects the policies that are there or proposed, never one that has none here.
    const order = [...wanted].sort((a, b) => Number(a === "hygiene") - Number(b === "hygiene"));
    for (const kind of order) {
        const file = `comforge.${kind}.json`;
        if (fileExists(root, file)) {
            out.push({
                kind,
                path: file,
                state: "exists",
                written: false,
                notes: ["kept as it is: init never replaces a policy"],
            });
            continue;
        }
        if (kind === "architecture" && onlyGit && languages.includes("rust")) {
            out.push({ kind, path: file, state: "unsupported", written: false, notes: [NEEDS_CARGO] });
            continue;
        }
        let scaffold;
        try {
            scaffold = (kind === "architecture"
                ? await v.scaffoldArchitecture(repo, languages)
                : kind === "hygiene"
                    ? v.scaffoldHygiene(repo, languages, [
                        ...out
                            .filter((p) => p.state === "absent" || p.state === "exists")
                            .map((p) => p.path),
                        file,
                    ])
                    : v.scaffoldSecurity(repo, languages));
        }
        catch {
            scaffold = { reason: ANALYZER_FAILED };
        }
        out.push(scaffold.text === undefined
            ? {
                kind,
                path: file,
                state: "unsupported",
                written: false,
                notes: [
                    kind !== "architecture"
                        ? (scaffold.reason ?? "not supported here")
                        : languages.length === 0 && detection.languages.some((l) => l.id === "javascript")
                            ? JAVASCRIPT_BY_HAND
                            : languages.length > 0 && onlyOutsideGit()
                                ? NOT_IN_GIT
                                : (scaffold.reason ?? "not supported here"),
                ],
            }
            : {
                kind,
                path: file,
                state: "absent",
                written: false,
                notes: [...(scaffold.notes ?? [])],
                text: scaffold.text,
            });
    }
    return wanted.map((k) => out.find((p) => p.kind === k));
}
// --- test-driven development (opt-in) ---------------------------------------------------------
/**
 * What init says about `workflow.tdd`: the configured mode, and what `--tdd MODE` would write.
 * Informational only: TDD is never recommended, enabled or written without the owner's choice.
 */
function tddReport(current, proposal, chosen) {
    const workflow = isObject(current?.workflow) ? current.workflow : null;
    const existing = workflow && isObject(workflow.tdd) ? workflow.tdd : null;
    return {
        configured: existing
            ? {
                mode: typeof existing.mode === "string" ? existing.mode : "off",
                runner: existing.runner ?? null,
            }
            : null,
        chosen: chosen ?? null,
        proposal: {
            status: proposal.status,
            reason: proposal.reason,
            evidence: proposal.evidence,
            ...(proposal.section
                ? { runner: proposal.section.runner, testPaths: proposal.section.testPaths }
                : {}),
        },
        note: existing
            ? "workflow.tdd is kept as you set it: init never changes, lowers or raises its mode or runner"
            : "off unless you choose it: --tdd off configures the runner and lets each task opt in (start --tdd observe|enforce); --tdd observe or enforce sets the repository default. workflow.tdd is trusted: it applies once merged to the base branch",
    };
}
// --- init -------------------------------------------------------------------------------------
/**
 * Everything `init` would propose, and the exact text it would write, without writing. One
 * computation for `init` and `onboarding plan`, so the two cannot propose different files.
 */
export async function planInit(rt, options) {
    const repo = locateRepository(rt);
    const root = repo.root;
    const remote = readRemote(rt, root);
    const branch = discoverBaseBranch(rt, root, remote.name, {
        ...(options.baseBranch ? { override: options.baseBranch } : {}),
        ...(options.offline ? { offline: true } : {}),
    });
    const detection = detectRepository(root, options.languages ?? []);
    const validation = proposeValidation(root, detection);
    const tddProposal = proposeTddRunner(root, detection);
    const analyzerLanguages = analyzersOf(detection);
    const analyzable = analyzerLanguages.length > 0;
    const wanted = options.policies === "recommended"
        ? ["architecture", "hygiene", "security"]
        : [...(options.policies ?? [])];
    const policies = wanted.length
        ? await planPolicies(root, detection, wanted, options.validationLoader, (args) => gitRun(rt, root, args), options.onlyGit ?? false)
        : [];
    const present = (kind) => fileExists(root, `comforge.${kind}.json`) ||
        policies.some((p) => p.kind === kind && p.state === "absent");
    const commands = [...validation.commands];
    if (present("architecture"))
        commands.push({
            name: "architecture",
            run: comforgeCommand(root, ["architecture", "validate"], analyzerLanguages),
            source: "comforge.architecture.json",
        });
    if (present("hygiene"))
        commands.push({
            name: "hygiene",
            run: comforgeCommand(root, ["hygiene", "validate"]),
            source: "comforge.hygiene.json",
        });
    const notes = [...branch.notes, ...detection.notes];
    if (commands.some((c) => c.run[0] === "npx"))
        notes.push("the comforge checks run through npx with exact versions and install scripts off; npx fetches them from the registry without a lockfile's integrity check. A package.json with @comforge/cli and @comforge/validation pinned (and its lockfile) checks integrity and also enables the MCP server and the tool-call hook");
    if (!remote.repository)
        notes.push(`no GitHub remote detected (${remote.name ?? "no remote"}: ${publicUrl(remote.url)}); set repository.owner and repository.name`);
    if (validation.commands.length === 0)
        notes.push("no test command detected; validation fails closed until validation.commands is configured");
    const reportDir = fileExists(root, "docs") ? "docs/comforge" : "comforge-reports";
    const config = {
        ...proposedConfig(remote, branch, commands, validation.provision, reportDir, present("security")),
        ...(options.governed ? governedSections(remote.repository, root) : {}),
        ...(options.tdd && tddProposal.section
            ? { workflow: { tdd: { mode: options.tdd, ...tddProposal.section } } }
            : {}),
    };
    if (options.tdd && !tddProposal.section)
        notes.push(`--tdd ${options.tdd}: nothing written to workflow.tdd: ${tddProposal.reason}`);
    const text = stableJson(config);
    parseConfig(text, "the proposed configuration"); // never propose what the schema refuses
    const file = path.join(root, CONFIG_FILE);
    let currentText = null;
    if (existsSync(file))
        try {
            currentText = readFileSync(file, "utf8");
        }
        catch {
            // Something is there that is no readable file (a directory): not valid, and never replaced.
            currentText = "";
        }
    let current = null;
    try {
        if (currentText !== null) {
            parseConfig(currentText, CONFIG_FILE);
            current = JSON.parse(currentText);
        }
    }
    catch { }
    const state = currentText === null
        ? "absent"
        : current &&
            canonical(parseConfig(currentText, CONFIG_FILE)) ===
                canonical(parseConfig(text, CONFIG_FILE))
            ? "unchanged"
            : "different";
    const merge = current && state === "different"
        ? mergeConfig(current, JSON.parse(text))
        : null;
    const additions = merge?.changes.filter((c) => c.kind === "add") ?? [];
    return {
        root,
        remote,
        branch,
        detection,
        validation,
        tddProposal,
        analyzable,
        wanted,
        policies,
        notes,
        config,
        text,
        file,
        currentText,
        current,
        state,
        merge,
        additions,
        /** What `--write` leaves in comforge.config.json; null when it writes nothing there. */
        writes: state === "absent" ? text : merge && additions.length > 0 ? stableJson(merge.merged) : null,
    };
}
export async function init(rt, options) {
    const planned = await planInit(rt, options);
    const { root, remote, branch, detection, validation, tddProposal, analyzable, wanted } = planned;
    const { policies, notes, config, text, file, currentText, current, state, merge, additions } = planned;
    const recommendations = [
        ...validation.recommendations,
        ...(analyzable &&
            !wanted.includes("architecture") &&
            !fileExists(root, "comforge.architecture.json")
            ? [
                "an architecture policy: comforge init --policies architecture records today's imports as the allowed ones",
            ]
            : []),
        ...(wanted.length === 0 &&
            !fileExists(root, "comforge.security.json") &&
            !fileExists(root, "comforge.hygiene.json")
            ? ["security and hygiene policies: comforge init --policies security,hygiene"]
            : []),
    ];
    const base = {
        schema: "comforge-init/v1",
        file: CONFIG_FILE,
        state,
        repository: {
            defaultBranch: branch.branch,
            branchSource: branch.source,
            branchStatus: branch.status,
            branchEvidence: branch.evidence,
            remoteEmpty: branch.remoteEmpty,
            languages: detection.languages,
            layout: detection.layout,
            ci: detection.ci,
        },
        notes,
        recommendations,
        content: config,
        ...(merge ? { changes: merge.changes } : {}),
        ...(options.governed ? { ownerDecisions: OWNER_DECISIONS } : {}),
        tdd: tddReport(current, tddProposal, options.tdd),
    };
    const shownPolicies = (list, withContent) => list.length
        ? {
            policies: list.map(({ text: t, ...p }) => ({
                ...p,
                ...(withContent && t !== undefined ? { content: JSON.parse(t) } : {}),
            })),
        }
        : {};
    const proposedPolicies = policies.some((p) => p.state === "absent");
    if (!options.write) {
        const next = [];
        if (state === "absent" || (state === "different" && options.force))
            next.push("review the content, then rerun with --write");
        else if (state === "different")
            next.push(additions.length > 0
                ? `--write adds ${additions.length} missing setting(s) and keeps every value you set`
                : "your configuration is kept as it is; changes lists the suggestions");
        if (proposedPolicies)
            next.push("review the proposed policies, then rerun with --write");
        return { result: { ...base, ...shownPolicies(policies, true), written: false, next } };
    }
    if (state === "absent" && branch.status === "unknown")
        return {
            result: {
                ...base,
                written: false,
                next: ["name the base branch with --base-branch NAME, then rerun"],
            },
            exit: EXIT.refused,
        };
    if (state === "absent" && !remote.repository)
        return {
            result: {
                ...base,
                written: false,
                next: ["set repository.owner and repository.name, then rerun"],
            },
            exit: EXIT.refused,
        };
    if (currentText !== null && current === null && !options.force)
        fail("would-overwrite", `${CONFIG_FILE} exists but is not a valid configuration; fix it, or pass --force to replace it`, { file: CONFIG_FILE });
    const files = [];
    if (state === "absent" || (state === "different" && options.force)) {
        writeFileSync(file, text, { flag: state === "absent" ? "wx" : "w" });
        files.push(CONFIG_FILE);
    }
    else if (merge && additions.length > 0) {
        const mergedText = stableJson(merge.merged);
        parseConfig(mergedText, CONFIG_FILE);
        writeFileSync(file, mergedText);
        files.push(CONFIG_FILE);
    }
    const written = policies.map((p) => {
        if (p.state !== "absent" || p.text === undefined)
            return p;
        writeFileSync(path.join(root, p.path), p.text, { flag: "wx" });
        files.push(p.path);
        return { ...p, written: true };
    });
    return {
        result: {
            ...base,
            ...shownPolicies(written, false),
            written: files.includes(CONFIG_FILE),
            files,
            next: files.length === 0
                ? []
                : [
                    `commit ${files.join(", ")} and merge to ${branch.branch} through your normal review: start, publish and the security check trust only the committed base (comforge never pushes for you)`,
                    "comforge doctor",
                    "GitHub writes stay refused until the owner sets security.authorization (owner-grant or operator) on the base branch",
                    "set the credential the configuration names (GITHUB_TOKEN by default) only where GitHub commands run",
                ],
        },
    };
}
