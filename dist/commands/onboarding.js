import { randomBytes } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync, } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { AGENT_CLIENTS, MCP_TOOLSETS, planMcpEntry, planSkillsManifest, SKILL_DIRS, skillDirOf, } from "../agentAssets.js";
import { CONFIG_FILE, parseConfig } from "../config.js";
import { CliError, EXIT, fail } from "../errors.js";
import { stableJson } from "../json.js";
import { linkIn, onPath, present, readLocalState, readText, } from "../localState.js";
import { discoverBaseBranch } from "../onboarding.js";
import { action, ContinuationSchema, choiceArgs, continuationOf, planNext, planStatus, protectedBy, sessionOf, statusOfState, } from "../onboardingNext.js";
import { APPLY_SCHEMA, boundedDiff, ChoicesSchema, capabilitiesOf, INSPECTION_SCHEMA, OPT_INS, PLAN_SCHEMA, PlanSchema, PROFILE_CAPABILITIES, planDigest, recommendProfile, stagesOf, } from "../onboardingPlan.js";
import { readOrdinary } from "../ordinary.js";
import { CONFIRMED_BASE_KEY, sha256 } from "../repository.js";
import { gitRun, guardedRuntime, programsNamedIn } from "../runtime.js";
import { parseSkillsManifest, SKILLS, SKILLS_MANIFEST, skillFile, skillState } from "../skills.js";
import { PACKAGE_VERSION, resolvesNextToCli } from "./agent.js";
import { ANALYZER_FAILED, NEEDS_CARGO, NOT_IN_GIT, planInit } from "./init.js";
import { VALIDATION_PEER_VERSION } from "./validation.js";
/**
 * `comforge onboarding inspect|plan|apply`: one reviewed plan over what `init`, `agent install` and
 * `doctor` already compute. inspect and plan write nothing and run nothing of the repository.
 *
 * apply never takes content from the plan file: it computes the plan again from the repository, and
 * writes only when the two are the same to the byte. A moved HEAD, another checkout, an edited
 * input, another CLI version or an edited plan file therefore all refuse as `stale`.
 */
export const ONBOARDING_ACTIONS = ["inspect", "plan", "apply"];
/** Files whose content decides a proposal. Their digests bind the plan. */
const INPUT_FILES = [
    "package.json",
    "tsconfig.json",
    "deno.json",
    "bun.lock",
    "bun.lockb",
    "pnpm-lock.yaml",
    "yarn.lock",
    "package-lock.json",
    "pnpm-workspace.yaml",
    "go.mod",
    "go.work",
    "Cargo.toml",
    "pyproject.toml",
    "setup.py",
    "pytest.ini",
    "Makefile",
    CONFIG_FILE,
    "comforge.consumer.json",
    "context/routing.json",
];
const AGENT_EVIDENCE = {
    "claude-code": ["CLAUDE.md", ".claude", ".mcp.json"],
    codex: [".codex"],
    opencode: ["opencode.json", "opencode.jsonc", ".opencode"],
};
const AGENT_BINARY = {
    "claude-code": "claude",
    codex: "codex",
    opencode: "opencode",
};
/** The languages an architecture policy can be read from. */
const ANALYZED = ["go", "typescript", "rust"];
const DOCS = ["README.md", "docs", "docs/decisions", "docs/adr", "adr", "AGENTS.md"];
const WORKSPACES = ["pnpm-workspace.yaml", "go.work", "turbo.json", "nx.json", "lerna.json"];
const isText = (root, rel) => {
    const bytes = readFileSync(path.join(root, rel));
    return Buffer.from(bytes.toString("utf8")).equals(bytes);
};
const there = (root, rel) => existsSync(path.join(root, rel));
/** Agents whose own files are in the repository. Skills written by Comforge do not count as evidence. */
export function detectAgents(root) {
    return AGENT_CLIENTS.filter((a) => AGENT_EVIDENCE[a].some((f) => there(root, f)));
}
/** The directory each chosen agent's skills go to; OpenCode reads the other two clients' as well. */
export function skillDirs(agents) {
    const out = new Map();
    for (const a of AGENT_CLIENTS.filter((c) => agents.includes(c))) {
        const dir = a === "opencode" && agents.includes("claude-code") && !agents.includes("codex")
            ? SKILL_DIRS["claude-code"]
            : SKILL_DIRS[a];
        out.set(dir, [...(out.get(dir) ?? []), a]);
    }
    return [...out].map(([dir, list]) => ({ dir, agents: list }));
}
const manifestOf = (root, dir) => parseSkillsManifest(readText(root, `${dir}/${SKILLS_MANIFEST}`));
const readSkills = (root, dir) => {
    const manifest = manifestOf(root, dir);
    return SKILLS.map((skill) => {
        const rel = `${dir}/${skill.name}/SKILL.md`;
        const link = linkIn(root, rel);
        const read = skillState(skill, readText(root, rel), manifest);
        // There and not readable is the person's, not missing.
        const own = read.state === "missing" && present(root, rel);
        const state = link ? "linked" : own ? "customized" : read.state;
        return { skill, rel, link, ...read, state };
    });
};
/** One word per agent: all current, some missing or older, or none. */
export function skillSummary(root, agents) {
    const out = {};
    for (const { dir, agents: list } of agents.map((a) => ({
        dir: skillDirOf(root, a),
        agents: [a],
    }))) {
        const states = readSkills(root, dir).map((s) => s.state);
        const word = states.every((s) => s === "missing")
            ? "missing"
            : states.some((s) => s === "missing" || s === "stale")
                ? "incomplete"
                : states.some((s) => s === "customized")
                    ? "edited"
                    : "current";
        for (const a of list)
            out[a] = word;
    }
    return out;
}
// --- what this session can do -------------------------------------------------------------------
/**
 * How a person starts the program that made this plan. `comforge` where their PATH has one outside this
 * folder; otherwise the running program by its own place. Never npx: it looks into the folder first, and a
 * folder can bring packages, a `bin` or an `.npmrc` that make it start something else.
 */
const program = (rt, root) => {
    const real = (file) => {
        try {
            return realpathSync(file);
        }
        catch {
            return null;
        }
    };
    const [folder, running] = [real(root) ?? root, real(process.argv[1] ?? "")];
    const inFolder = (file) => file?.startsWith(folder + path.sep) ?? false;
    // The project's own copy, where that is what runs now.
    if (running && real(path.join(root, "node_modules/.bin/comforge")) === running)
        return ["node_modules/.bin/comforge"];
    // npx and package scripts put directories on PATH that the next terminal does not have.
    const passing = /[\\/](?:_npx|bunx-[^\\/]*)[\\/]|[\\/]node_modules[\\/]\.bin[\\/]?$/;
    const found = (rt.env.PATH ?? "")
        .split(path.delimiter)
        .filter((dir) => path.isAbsolute(dir) && !passing.test(dir))
        .map((dir) => path.join(dir, "comforge"))
        .find((file) => existsSync(file));
    if (found && !inFolder(real(found)))
        return ["comforge"];
    return running ? [process.execPath, running] : ["comforge"];
};
/** Asks the system, and writes nothing: a sandbox answers here too. What cannot be asked is unknown. */
function placeOf(rt, root, rel) {
    if (protectedBy(sessionOf(rt.env), rel))
        return { path: rel, status: "protected", reasonCode: "HOST_PROTECTS" };
    let at = path.join(root, rel);
    while (at !== root && !existsSync(at))
        at = path.dirname(at);
    try {
        accessSync(at, constants.W_OK);
        // A file is written anew beside itself, so its directory has to take one too.
        if (!statSync(at).isDirectory())
            accessSync(path.dirname(at), constants.W_OK);
        return { path: rel, status: "writable", reasonCode: "ACCESS_GRANTED" };
    }
    catch (error) {
        const denied = ["EACCES", "EPERM", "EROFS"].includes(error.code ?? "");
        return denied
            ? { path: rel, status: "protected", reasonCode: "ACCESS_DENIED" }
            : { path: rel, status: "unknown", reasonCode: "NOT_KNOWN" };
    }
}
const topOf = (rel) => (rel.includes("/") ? rel.split("/")[0] : rel);
/** One entry for each place a setup writes to: its first directory, or the file at the root. */
const placesOf = (rt, root, files) => {
    const out = new Map();
    for (const rel of files) {
        const place = { ...placeOf(rt, root, rel), path: topOf(rel) };
        const known = out.get(place.path);
        if (!known || known.status === "writable")
            out.set(place.path, place);
    }
    return [...out.values()];
};
/** Beside a plan: its status from here, the next action, and the receipt for another session. */
function guideOf(rt, s, plan) {
    const files = plan.operations.filter((o) => o.kind === "add").map((o) => o.path);
    const places = placesOf(rt, s.root, files);
    const status = planStatus(plan, places, s.report.state);
    const run = program(rt, s.root);
    const blocked = places.filter((p) => p.status === "protected").map((p) => p.path);
    const onlyAgents = blocked.length > 0 && blocked.every((p) => p.startsWith("."));
    return {
        status,
        next: planNext(status, plan, places, run),
        // A choice of its own with a review of its own; never a part of this plan, quietly applied.
        ...(onlyAgents && plan.choices.profile !== "assurance"
            ? {
                alternative: action({
                    id: "plan-assurance",
                    by: "developer",
                    after: "the developer chose the checks alone",
                    what: "A new plan for the checks, without files for an agent. It is reviewed like this one.",
                    argv: [
                        ...run,
                        "onboarding",
                        "plan",
                        ...choiceArgs({
                            ...plan.choices,
                            profile: "assurance",
                            capabilities: [],
                            agents: [],
                            noAgents: false,
                        }),
                    ],
                    followedBy: null,
                }),
            }
            : {}),
        execution: { session: sessionOf(rt.env), places, network: "not used" },
        continuation: continuationOf(plan, status),
    };
}
/** For an error's detail: what the setup is now, and one step that helps. */
const refusal = (status, next) => ({ status, next });
const replan = (rt, root, choices) => action({
    id: "plan-again",
    by: "agent",
    after: null,
    what: "Make the plan again and show the developer what is different. An earlier yes was for the earlier plan.",
    argv: [...program(rt, root), "onboarding", "plan", ...choiceArgs(choices)],
    followedBy: null,
});
// --- inspect ------------------------------------------------------------------------------------
function observe(rt, s) {
    const { root, report } = s;
    const out = [];
    const add = (o) => out.push({ prerequisites: [], action: null, ...o });
    const capability = (id) => report.capabilities.find((c) => c.id === id);
    for (const id of report.repository.languages)
        add({
            kind: "language",
            id,
            status: ANALYZED.includes(id) ? "detected" : "unsupported",
            reasonCode: ANALYZED.includes(id) ? "MANIFEST_AT_ROOT" : "NO_ARCHITECTURE_ANALYZER",
            evidence: INPUT_FILES.filter((f) => there(root, f) && /^(package|tsconfig|go|Cargo|pyproject|setup)/.test(f)),
        });
    const workspaces = WORKSPACES.filter((f) => there(root, f));
    if (workspaces.length > 0 || report.repository.layout === "nested")
        add({
            kind: "workspace",
            id: "monorepo",
            status: "detected",
            reasonCode: workspaces.length > 0 ? "WORKSPACE_FILE" : "NESTED_MANIFESTS",
            evidence: workspaces,
            action: "commands of the inner packages are not guessed: add them to validation.commands",
        });
    for (const ci of report.repository.ci)
        add({ kind: "ci", id: ci, status: "detected", reasonCode: "CI_FILES", evidence: [] });
    const docs = DOCS.filter((f) => there(root, f));
    add({
        kind: "docs",
        id: "documents",
        status: docs.length > 0 ? "detected" : "unknown",
        reasonCode: docs.length > 0 ? "DOCUMENT_FILES" : "NO_DOCUMENTS",
        evidence: docs,
    });
    const validation = capability("validation");
    add({
        kind: "validation",
        id: "commands",
        status: !s.working ? "available" : validation?.status === "active" ? "configured" : "unknown",
        reasonCode: s.configProblem ? "CONFIG_INVALID" : (validation?.reasonCode ?? "CONFIG_MISSING"),
        evidence: there(root, CONFIG_FILE) ? [CONFIG_FILE] : [],
        prerequisites: validation?.prerequisites ?? [],
        action: s.configProblem ? `fix ${CONFIG_FILE}: it is not a valid configuration` : null,
    });
    for (const id of ["architecture", "hygiene", "security"]) {
        const c = capability(id);
        const file = `comforge.${id}.json`;
        add({
            kind: "policy",
            id,
            status: there(root, file)
                ? id === "security" && c?.reasonCode === "POLICY_ON_BASE"
                    ? "trusted"
                    : c?.status === "active"
                        ? "active"
                        : "configured"
                : c?.status === "unsupported"
                    ? "unsupported"
                    : "available",
            reasonCode: c?.reasonCode ?? "UNKNOWN",
            evidence: there(root, file) ? [file] : [],
            prerequisites: c?.prerequisites ?? [],
            action: c?.remediation ?? null,
        });
    }
    add({
        kind: "policy",
        id: "lifecycle",
        status: s.trusted?.specification
            ? "trusted"
            : s.working?.specification
                ? "configured"
                : "available",
        reasonCode: s.working?.specification ? "SPECIFICATION_SECTION" : "NO_SPECIFICATION_SECTION",
        evidence: s.working?.specification ? [CONFIG_FILE] : [],
    });
    const detected = detectAgents(root);
    const skills = skillSummary(root, AGENT_CLIENTS);
    for (const a of AGENT_CLIENTS) {
        const files = AGENT_EVIDENCE[a].filter((f) => there(root, f));
        add({
            kind: "agent",
            id: a,
            status: detected.includes(a)
                ? "detected"
                : onPath(rt, AGENT_BINARY[a])
                    ? "available"
                    : "unknown",
            reasonCode: detected.includes(a)
                ? "AGENT_FILES"
                : onPath(rt, AGENT_BINARY[a])
                    ? "INSTALLED_ON_THIS_COMPUTER"
                    : "NOT_SEEN",
            evidence: files,
        });
        if (detected.includes(a) || skills[a] !== "missing")
            add({
                kind: "skills",
                id: a,
                status: skills[a] === "missing"
                    ? "available"
                    : ["current", "edited"].includes(skills[a] ?? "")
                        ? "active"
                        : "configured",
                reasonCode: skills[a] === "missing"
                    ? "SKILLS_MISSING"
                    : skills[a] === "edited"
                        ? "SKILLS_EDITED"
                        : skills[a] === "current"
                            ? "SKILLS_CURRENT"
                            : "SKILLS_INCOMPLETE",
                evidence: skills[a] === "missing" ? [] : [skillDirOf(root, a)],
                action: skills[a] === "current" ? null : `comforge agent skills status --client ${a}`,
            });
    }
    const shared = there(root, "AGENTS.md") && detected.length === 0;
    if (shared)
        add({
            kind: "agent",
            id: "shared-instructions",
            status: "unknown",
            reasonCode: "SHARED_INSTRUCTIONS",
            evidence: ["AGENTS.md"],
            action: "several agents read AGENTS.md: name yours with --agents",
        });
    for (const [kind, id] of [
        ["mcp", "mcp"],
        ["hook", "agent-hooks"],
    ]) {
        const c = capability(id);
        add({
            kind,
            id,
            status: (c?.evidence.length ?? 0) > 0 ? "configured" : "available",
            reasonCode: c?.reasonCode ?? "UNKNOWN",
            evidence: c?.evidence ?? [],
            prerequisites: c?.prerequisites ?? [],
            // Whether a client trusts the project or approved the server is the client's own record.
            action: (c?.evidence.length ?? 0) > 0
                ? "whether the client trusts it is not visible here: check in the client"
                : (c?.remediation ?? null),
        });
    }
    return out;
}
const identity = (s) => {
    const r = s.working?.repository;
    const known = r && r.owner !== "OWNER" ? `github.com/${r.owner}/${r.name}` : null;
    const checkoutIdentity = sha256(realpathSync(s.root));
    return { stableId: known ?? `local:${checkoutIdentity.slice(0, 16)}`, checkoutIdentity };
};
const COMMIT_NEXT = "the developer reviews the new files and commits them on a branch; the owner merges them to the base branch";
/**
 * Doctor's state, and what it does not look at: files written since the base was merged, policies without a
 * configuration, a configuration that is there and not valid.
 */
function setupOf(s) {
    if (s.otherBase)
        return { status: "awaiting-owner-decision" };
    if (s.configProblem || (!s.working && present(s.root, CONFIG_FILE)))
        return {
            status: "conflict",
            detail: `${CONFIG_FILE} is there and is not valid: fix it first.`,
        };
    if (!s.working &&
        ["architecture", "hygiene", "security"].some((p) => there(s.root, `comforge.${p}.json`)))
        return {
            status: "applied-local-draft",
            detail: `Policies are here. ${CONFIG_FILE} is not: it names a GitHub repository, and needs one as a remote.`,
        };
    if (s.trusted && s.draft.length > 0)
        return { status: "applied-local-draft" };
    return { status: statusOfState(s.report.state) };
}
export function inspectOnboarding(rt, options = {}) {
    const s = readLocalState(rt, options.resolvable ?? resolvesNextToCli);
    const observations = observe(rt, s);
    const recommendation = recommendProfile(observations);
    const agents = detectAgents(s.root);
    const interrupted = readJournal(s);
    const { status, detail } = setupOf(s);
    const stages = stagesOf({
        draft: s.draft,
        ...(detail ? { configureDetail: detail } : {}),
        onboarding: s.report.state,
        capabilities: s.report.capabilities,
        profile: null,
        selected: PROFILE_CAPABILITIES[recommendation.profile],
        agents,
        skills: skillSummary(s.root, agents),
    });
    return {
        result: {
            schema: INSPECTION_SCHEMA,
            repository: {
                ...identity(s),
                head: s.head,
                branch: s.branch,
                base: {
                    ref: s.baseRef,
                    commit: s.baseCommit,
                    configDigest: s.baseDigest,
                    asOf: "last fetch",
                    /** default-branch, confirmed by the owner in this clone, differs, or unknown. */
                    source: s.baseSource,
                    defaultBranchNames: s.otherBase ?? (s.baseSource === "default-branch" ? s.baseRef : null),
                },
                languages: s.report.repository.languages,
                layout: s.report.repository.layout,
                ambiguity: [
                    ...s.report.repository.ambiguity,
                    ...(s.baseUnknown
                        ? [
                            `the configuration on ${s.baseRef} is not in this partial clone: git fetch, then look again`,
                        ]
                        : []),
                    ...(s.otherBase
                        ? [
                            `the remote's default branch names ${s.otherBase} as the trusted base, this checkout ${s.baseRef}`,
                        ]
                        : []),
                ],
            },
            /** Doctor's own state, read without the network. */
            state: s.report.state,
            credential: s.credential,
            observations,
            recommendation,
            detectedAgents: agents,
            /** How the CLI is started in this checkout, for a text that names a command. */
            program: program(rt, s.root).join(" "),
            stages,
            limits: { manifestDepth: 3, ran: "nothing of the repository", network: "none" },
            status,
            execution: {
                session: sessionOf(rt.env),
                // Every place a setup for the agents seen here could write to.
                places: placesOf(rt, s.root, [
                    CONFIG_FILE,
                    ...skillDirs(agents.length ? agents : AGENT_CLIENTS).map((d) => `${d.dir}/x`),
                    ...(agents.includes("codex") ? [".codex/config.toml"] : []),
                ]),
                network: "not used",
            },
            ...(interrupted
                ? {
                    interrupted: interrupted === "unusable"
                        ? { planDigest: null, files: [], record: "not usable: apply names it" }
                        : {
                            planDigest: interrupted.planDigest,
                            files: interrupted.files.map((f) => f.path),
                        },
                }
                : {}),
            next: status === "applied-local-draft" && s.trusted
                ? [COMMIT_NEXT]
                : status === "conflict"
                    ? [`fix ${CONFIG_FILE} first: it is never replaced`]
                    : stages.some((x) => x.state === "open" && x.id !== "verify")
                        ? [`comforge onboarding plan --profile ${recommendation.profile}`]
                        : [...s.report.next],
        },
    };
}
/** Exactly as Comforge would write the same JSON; comments or trailing commas are the person's layout. */
const isLaidOut = (text) => {
    try {
        return text === `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
    }
    catch {
        return false;
    }
};
/** The owner's own key order and indentation are kept where the file was not written by Comforge. */
function mergedConfigText(current, merged) {
    if (current === stableJson(JSON.parse(current)))
        return stableJson(merged);
    const indent = /^[ \t]+(?=")/m.exec(current)?.[0] ?? "  ";
    return `${JSON.stringify(merged, null, indent)}\n`;
}
/** Pins a package with the package manager whose lockfile is here. */
const pinWith = (root, name) => there(root, "bun.lock") || there(root, "bun.lockb")
    ? `bun add --dev --exact ${name}`
    : there(root, "pnpm-lock.yaml")
        ? `pnpm add --save-dev --save-exact ${name}`
        : there(root, "yarn.lock")
            ? `yarn add --dev --exact ${name}`
            : `npm install --save-dev --save-exact ${name}`;
/** Everything the proposed configuration makes run, and when: not only the scripts that were found. */
function configSays(text, branch) {
    const c = parseConfig(text, CONFIG_FILE);
    const names = c.validation.commands.map((x) => x.name).join(", ");
    const own = c.validation.commands.some((x) => !["architecture", "hygiene"].includes(x.name));
    const installs = c.checkout.provision.map((x) => x.join(" ")).join("; ");
    return [
        names
            ? `validation runs: ${names}`
            : "no validation command was found, so validation fails closed until you name one",
        ...(names && !own ? ["no check of the repository's own was found: add yours"] : []),
        ...(c.validation.commands.some((x) => x.run[0] === "npx")
            ? ["the policy checks fetch their own packages with npx"]
            : []),
        ...(installs ? [`a governed checkout first runs: ${installs}`] : []),
        "none of it runs now",
        `the trusted base branch is ${branch}`,
    ].join("; ");
}
/**
 * current: an entry `agent install --mcp` writes, with any of its tool sets; each is read-only. An error: the
 * owner's own, in the way. null: no entry.
 */
function entryThere(root, client) {
    let first = null;
    for (const toolset of [undefined, ...MCP_TOOLSETS])
        for (const offline of [false, true])
            try {
                const { mcp } = planMcpEntry(root, {
                    client,
                    force: false,
                    judge: true,
                    ...(toolset ? { toolset } : {}),
                    ...(offline ? { offline } : {}),
                });
                return mcp.action === "unchanged" ? "current" : null;
            }
            catch (error) {
                if (!(error instanceof CliError))
                    throw error;
                first ??= error;
            }
    return first;
}
export async function computePlan(rt, options) {
    const { choices } = options;
    const s = readLocalState(rt, options.resolvable ?? resolvesNextToCli);
    const { root } = s;
    const wanted = capabilitiesOf(choices);
    const has = (c) => wanted.includes(c);
    const operations = [];
    const writes = [];
    const unresolved = [];
    const notes = [];
    const op = (o) => operations.push({
        beforeDigest: null,
        afterDigest: null,
        bytes: null,
        diff: null,
        command: null,
        ...o,
        rationale: o.rationale.slice(0, 1000),
    });
    /** A file apply would write; behind a symlink it becomes a conflict instead. */
    const write = (o) => {
        const { after, shown, ...rest } = o;
        const link = linkIn(root, o.path);
        const before = readText(root, o.path);
        if (link)
            return op({
                ...rest,
                kind: "conflict",
                reasonCode: "SYMLINK",
                rationale: `${link} is a symbolic link; a plan never writes through one`,
            });
        const unreadable = before === null && present(root, o.path);
        if (unreadable || (before !== null && !isText(root, o.path)))
            return op({
                ...rest,
                kind: "conflict",
                reasonCode: unreadable ? "NOT_READABLE" : "NOT_UTF8",
                rationale: `${o.path} is there and ${unreadable ? "cannot be read" : "is not UTF-8 text, so writing it anew would change it"}`,
            });
        op({
            ...rest,
            kind: "add",
            beforeDigest: before === null ? null : sha256(before),
            afterDigest: sha256(after),
            bytes: Buffer.byteLength(after),
            diff: shown !== undefined ? boundedDiff(null, shown) : boundedDiff(before, after),
        });
        writes.push({ path: o.path, before, after });
    };
    // The configuration and the policies: init's own computation, never a second one.
    const policies = ["architecture", "hygiene", "security"].filter(has);
    const planned = await planInit(guardedRuntime(rt), {
        write: false,
        onlyGit: true,
        force: false,
        offline: true,
        governed: has("governed-delivery"),
        policies,
        ...(choices.baseBranch ? { baseBranch: choices.baseBranch } : {}),
        ...(choices.languages.length ? { languages: choices.languages } : {}),
        ...(options.validationLoader ? { validationLoader: options.validationLoader } : {}),
    });
    const { branch } = planned;
    notes.push(...planned.notes.filter((n) => !/offline use passes|not asked \(offline\)/.test(n)));
    const undecided = branch.status === "unknown" || branch.status === "ambiguous";
    if (s.working && choices.baseBranch && choices.baseBranch !== s.working.repository.baseBranch)
        fail("conflict", `${CONFIG_FILE} already names ${s.working.repository.baseBranch} as the base branch, and a plan changes no value you set`, {
            reason: "BASE_CONFIGURED",
            action: `edit repository.baseBranch in ${CONFIG_FILE} yourself, or plan without --base-branch`,
        });
    if (!s.working && undecided)
        unresolved.push({
            id: "base-branch",
            question: "Which branch is the base? Nothing here says so.",
            action: "--base-branch NAME, or --ask-remote to ask the remote",
        });
    else if (!s.working && branch.status !== "confirmed")
        notes.push(`${branch.branch} is taken as the base branch, because this checkout says so (${branch.source}); for another one, plan again with --base-branch NAME`);
    if (has("validation") || has("governed-delivery")) {
        const base = { path: CONFIG_FILE, capability: "validation" };
        if (planned.currentText !== null && planned.current === null)
            op({
                ...base,
                kind: "conflict",
                reasonCode: "CONFIG_INVALID",
                rationale: `${CONFIG_FILE} is there and is not a valid configuration: fix it first, it is never replaced`,
                beforeDigest: sha256(planned.currentText),
            });
        else if (planned.currentText === null && undecided)
            op({
                ...base,
                kind: "suggest",
                reasonCode: "BASE_BRANCH_UNKNOWN",
                rationale: "the configuration names the trusted base branch, and nothing here says which it is",
                command: "comforge onboarding plan --base-branch NAME",
            });
        else if (planned.currentText === null && !planned.remote.repository)
            op({
                ...base,
                kind: "suggest",
                reasonCode: "NO_GITHUB_REMOTE",
                rationale: `the configuration names a GitHub repository, and ${planned.remote.name ? `the remote ${planned.remote.name} is not on GitHub` : "there is no remote"}; the policies below work without it`,
                command: planned.remote.name ? null : "git remote add origin <url>, then plan again",
            });
        else if (planned.writes === null)
            op({
                ...base,
                kind: "keep",
                reasonCode: "CONFIG_PRESENT",
                rationale: "every value you set is kept, and nothing is missing",
                beforeDigest: planned.currentText === null ? null : sha256(planned.currentText),
            });
        else
            write({
                ...base,
                reasonCode: planned.currentText === null ? "CONFIG_MISSING" : "SETTINGS_MISSING",
                rationale: planned.currentText === null
                    ? configSays(planned.writes, branch.branch)
                    : `adds ${planned.additions.map((a) => a.path).join(", ")}; every value you set is kept`,
                after: planned.currentText === null || !planned.merge
                    ? planned.writes
                    : mergedConfigText(planned.currentText, planned.merge.merged),
                // Only what is added: a command of the person's own may hold a credential.
                ...(planned.currentText !== null
                    ? {
                        shown: stableJson(Object.fromEntries(planned.additions.map((x) => [x.path, x.proposed]))),
                    }
                    : {}),
            });
        for (const change of planned.merge?.changes ?? [])
            if (change.kind === "suggest")
                notes.push(`a validation command to consider: ${change.path.split("/").at(-1)}`);
    }
    for (const p of planned.policies) {
        const base = { path: p.path, capability: p.kind };
        const text = p.notes.join(" ");
        if (p.state === "absent" && p.text !== undefined)
            write({
                ...base,
                reasonCode: "POLICY_MISSING",
                rationale: text || "a starting policy",
                after: p.text,
            });
        else if (p.state === "exists") {
            const current = readText(root, p.path);
            op({
                ...base,
                kind: "keep",
                reasonCode: "POLICY_PRESENT",
                rationale: "your policy is kept as it is, and never relaxed",
                beforeDigest: current === null ? null : sha256(current),
            });
        }
        else
            op({
                ...base,
                kind: "suggest",
                reasonCode: p.state === "unavailable"
                    ? "VALIDATION_PACKAGE_MISSING"
                    : text === ANALYZER_FAILED
                        ? "ANALYZER_FAILED"
                        : text === NEEDS_CARGO
                            ? "NEEDS_CARGO"
                            : text === NOT_IN_GIT
                                ? "NOT_IN_GIT"
                                : planned.analyzable
                                    ? "NO_SOURCE_DOMAINS"
                                    : "NO_ANALYZER_LANGUAGE",
                rationale: text,
                command: p.state === "unavailable"
                    ? `npm install --save-dev --save-exact @comforge/validation@${VALIDATION_PEER_VERSION}`
                    : text === NEEDS_CARGO
                        ? "comforge init --policies architecture"
                        : null,
            });
    }
    // Skills, per directory: only a file that is not there is written.
    const agents = choices.agents;
    const wantsAgents = has("agent-skills") || has("mcp");
    if (wantsAgents && agents.length === 0 && choices.noAgents)
        notes.push("no coding agent, as you said: no skills and no MCP entry are part of this plan");
    else if (wantsAgents && agents.length === 0)
        unresolved.push({
            id: "agents",
            question: "Which coding agents work in this repository? None of their files are here.",
            action: `--agents with one or more of ${AGENT_CLIENTS.join(", ")}, or none`,
        });
    if (has("agent-skills"))
        for (const { dir, agents: list } of skillDirs(agents)) {
            const capability = "agent-skills";
            const owned = [];
            for (const f of readSkills(root, dir)) {
                const base = { path: f.rel, capability, beforeDigest: f.digest };
                const client = list[0];
                if (f.link)
                    op({
                        ...base,
                        kind: "conflict",
                        reasonCode: "SYMLINK",
                        rationale: `${f.link} is a symbolic link; a plan never writes through one`,
                    });
                else if (f.state === "missing") {
                    owned.push(f.skill.name);
                    write({
                        path: f.rel,
                        capability,
                        reasonCode: "SKILL_MISSING",
                        rationale: `${f.skill.description} (for ${list.join(", ")})`,
                        after: skillFile(f.skill),
                    });
                }
                else if (f.digest === null)
                    op({
                        ...base,
                        kind: "conflict",
                        reasonCode: "NOT_READABLE",
                        rationale: `something else is at ${f.rel}, or it cannot be read; it stays`,
                    });
                else if (f.state === "stale")
                    op({
                        ...base,
                        kind: "suggest",
                        reasonCode: "SKILL_STALE",
                        rationale: `the text of ${f.version}, unedited; this version has a newer one`,
                        command: `comforge agent skills update --client ${client}`,
                    });
                else if (f.state === "customized" &&
                    manifestOf(root, dir)?.kept?.some((k) => k.name === f.skill.name && k.digest === f.digest))
                    op({
                        ...base,
                        kind: "keep",
                        reasonCode: "SKILL_KEPT",
                        rationale: "your own text, which you decided to keep",
                    });
                else if (f.state === "customized")
                    op({
                        ...base,
                        kind: "conflict",
                        reasonCode: "SKILL_CUSTOMIZED",
                        rationale: `you edited this skill, and it stays. With the command below: --keep ${f.skill.name} remembers that, --merge writes the new text beside it, --replace takes the new one`,
                        command: `comforge agent skills update --client ${client}`,
                    });
                else {
                    if (f.state === "current")
                        owned.push(f.skill.name);
                    op({
                        ...base,
                        kind: "keep",
                        reasonCode: f.state === "newer" ? "SKILL_NEWER" : "SKILL_CURRENT",
                        rationale: `version ${f.version}`,
                    });
                }
            }
            if (owned.length > 0 && !linkIn(root, `${dir}/${SKILLS_MANIFEST}`)) {
                const manifest = planSkillsManifest(root, dir, owned);
                const base = { path: manifest.path, capability };
                if (manifest.text === null)
                    op({
                        ...base,
                        kind: "keep",
                        reasonCode: "MANIFEST_CURRENT",
                        rationale: "the skills' versions and digests",
                    });
                else
                    write({
                        ...base,
                        reasonCode: "MANIFEST",
                        rationale: "the skills' versions and digests, so that an update can tell your edits from ours",
                        after: manifest.text,
                    });
            }
        }
    // The read-only MCP entry, where the project already pins and installs the server.
    if (has("mcp"))
        for (const client of agents) {
            const capability = "mcp";
            const fallback = {
                "claude-code": ".mcp.json",
                codex: ".codex/config.toml",
                opencode: [".opencode/opencode.jsonc", ".opencode/opencode.json", "opencode.jsonc"].find((f) => there(root, f)) ?? "opencode.json",
            }[client];
            try {
                const { mcp, text } = planMcpEntry(root, { client, force: false });
                const current = readText(root, mcp.path);
                // A file laid out by hand would be written anew as a whole: the entry is offered instead.
                const reformats = current !== null && client !== "codex" && !isLaidOut(current);
                if (text === null)
                    op({
                        path: mcp.path,
                        capability,
                        kind: "keep",
                        reasonCode: "MCP_PRESENT",
                        rationale: `read-only server for ${client}`,
                    });
                else if (reformats)
                    op({
                        path: mcp.path,
                        capability,
                        kind: "suggest",
                        reasonCode: "CUSTOM_LAYOUT",
                        rationale: "adding the entry would lay your whole file out anew; add it by hand, or let agent install do it",
                        command: `comforge agent install --client ${client} --mcp`,
                    });
                else
                    write({
                        path: mcp.path,
                        capability,
                        reasonCode: current === null ? "MCP_MISSING" : "MCP_ENTRY_MISSING",
                        rationale: `a read-only server for ${client}, the project's own @comforge/mcp ${mcp.executable.version}; the client still asks you to trust it, and the server starts once the configuration is on the base branch`,
                        after: text,
                        shown: stableJson({ comforge: mcp.server }),
                    });
            }
            catch (error) {
                if (!(error instanceof CliError))
                    throw error;
                // The server is not installed, for example. An entry that is there is still judged by what it says.
                const own = entryThere(root, client);
                if (own === "current") {
                    op({
                        path: fallback,
                        capability,
                        kind: "keep",
                        reasonCode: "MCP_PRESENT",
                        rationale: `read-only server for ${client}; ${error.code === "would-overwrite" ? "with a tool set you chose" : `it starts once the project's packages are installed (${error.message})`}`,
                    });
                    continue;
                }
                // Comments would be lost: the entry is offered to add by hand, which is no conflict.
                const byHand = own instanceof CliError && own.detail.entry !== undefined;
                const overwrite = own instanceof CliError && !byHand;
                op({
                    path: fallback,
                    capability,
                    kind: overwrite ? "conflict" : "suggest",
                    reasonCode: byHand
                        ? "CUSTOM_LAYOUT"
                        : !overwrite
                            ? "MCP_PACKAGE_MISSING"
                            : own.code === "would-overwrite"
                                ? "MCP_ENTRY_DIFFERS"
                                : "MCP_FILE_INVALID",
                    rationale: byHand
                        ? `${own.message}: ${JSON.stringify(own.detail.entry)}`
                        : own instanceof CliError
                            ? own.message.replace("rerun with --force to replace that entry", "it stays. comforge agent install --mcp --force replaces it")
                            : there(root, "package.json")
                                ? error.message
                                : "the MCP server runs from the project's own package.json, and there is none; every command works without it",
                    // Only what can be run as it is printed.
                    command: own instanceof CliError
                        ? null
                        : !there(root, "package.json")
                            ? "npm init -y"
                            : typeof error.detail.run === "string" && error.detail.run.startsWith("npm install")
                                ? pinWith(root, "@comforge/mcp")
                                : null,
                });
            }
        }
    if (s.otherBase)
        unresolved.push({
            id: "base-differs",
            question: `This checkout's configuration trusts ${s.baseRef}, and the one on the remote's default branch trusts ${s.otherBase}. Which one holds?`,
            action: `the owner confirms this one in the clone (git config --local --add ${CONFIRMED_BASE_KEY} ${s.baseRef}), or makes the two agree on the default branch`,
        });
    if (has("governed-delivery") && !s.trusted?.security.authorization)
        unresolved.push({
            id: "authorization",
            question: "Who authorizes writes to GitHub? Until the owner says so, every one is refused.",
            action: "the owner sets security.authorization on the base branch: owner-grant (narrowest) or operator",
        });
    if (readJournal(s))
        unresolved.push({
            id: "interrupted-apply",
            question: "An earlier apply stopped part-way. The next apply first undoes what it wrote.",
            action: "comforge onboarding apply --plan FILE --execute, then plan again",
        });
    const digestOf = (rel) => {
        try {
            return sha256(readFileSync(path.join(root, rel)).toString("latin1"));
        }
        catch {
            return null;
        }
    };
    const inputs = [...new Set([...INPUT_FILES, ...operations.map((o) => o.path)])]
        .sort()
        .map((rel) => ({ path: rel, digest: digestOf(rel), link: linkIn(root, rel) !== null }))
        .filter((i) => i.digest !== null || i.link);
    const adds = operations.filter((o) => o.kind === "add").length;
    const remote = planned.remote.repository;
    const own = identity(s);
    const body = {
        schema: PLAN_SCHEMA,
        repository: {
            stableId: remote ? `github.com/${remote.owner}/${remote.name}` : own.stableId,
            checkoutIdentity: own.checkoutIdentity,
            head: s.head,
            base: {
                branch: s.working?.repository.baseBranch ?? branch.branch,
                status: s.working ? "confirmed" : branch.status,
                commit: s.baseCommit,
                configDigest: s.baseDigest,
            },
        },
        generator: { cli: PACKAGE_VERSION, validation: VALIDATION_PEER_VERSION },
        choices,
        capabilities: [...wanted],
        inputs,
        operations,
        unresolved,
        optIns: OPT_INS.map((o) => ({ ...o })),
        notes: [...new Set(notes)].slice(0, 60).map((n) => n.slice(0, 1200)),
        next: adds > 0
            ? [
                "show every operation to the person who decides, and keep this output in a file outside the repository",
                "after a yes to this plan: the command under guide.next, or comforge onboarding apply --plan FILE --execute",
            ]
            : [
                s.report.state === "uninitialized"
                    ? "nothing can be written yet: see the suggestions"
                    : "nothing to write: see comforge doctor for what is left",
            ],
    };
    return { plan: { ...body, planDigest: planDigest(body) }, writes, state: s };
}
const injected = (o) => ({
    ...(o.validationLoader ? { validationLoader: o.validationLoader } : {}),
    ...(o.resolvable ? { resolvable: o.resolvable } : {}),
});
/** The choices a person made with flags; the same flags give the same choices anywhere in the checkout. */
function choicesOf(rt, o) {
    const s = readLocalState(rt, o.resolvable ?? resolvesNextToCli);
    let base = {
        baseBranch: o.baseBranch ?? null,
        baseBranchSource: o.baseBranch ? "owner" : null,
    };
    if (o.askRemote && !o.baseBranch) {
        const programs = programsNamedIn(rt, s.root);
        if (programs.length > 0)
            fail("policy-denied", `this clone's own Git settings would start a program to ask the remote: ${programs.join(", ")}`, {
                reason: "PROGRAMS_IN_SETTINGS",
                settings: programs,
                action: "name the base branch with --base-branch, or look at these settings first (git config --local --list)",
            });
        const asked = discoverBaseBranch(rt, s.root, "origin", { outside: true });
        if (asked.source !== "remote")
            fail("git-failed", asked.remoteError ?? "the remote names no default branch", {
                action: "name it with --base-branch, or plan without --ask-remote",
            });
        base = { baseBranch: asked.branch, baseBranchSource: "remote" };
    }
    return ChoicesSchema.parse({
        profile: o.profile,
        capabilities: [...(o.capabilities ?? [])],
        agents: o.agents ? AGENT_CLIENTS.filter((a) => o.agents?.includes(a)) : detectAgents(s.root),
        noAgents: o.agents?.length === 0 &&
            (o.profile === "custom" ? (o.capabilities ?? []) : PROFILE_CAPABILITIES[o.profile]).some((c) => c === "agent-skills" || c === "mcp"),
        languages: [...(o.languages ?? [])],
        ...base,
    });
}
/** `from`: a receipt another session made. Only its choices are used; the rest is compared. */
export async function planOnboarding(rt, o) {
    const receipt = "from" in o ? readReceipt(o.from) : null;
    const choices = receipt ? receipt.choices : choicesOf(rt, o);
    const { plan, state } = await computePlan(rt, { choices, ...injected(o) });
    const { schema, ...rest } = plan;
    return {
        result: {
            schema,
            guide: {
                ...guideOf(rt, state, plan),
                ...(receipt ? { receipt: compareReceipt(receipt, plan) } : {}),
                // What decides trust is the owner's to say here, whatever the receipt says of it.
                ...(receipt && !state.working && plan.choices.baseBranch
                    ? {
                        status: "awaiting-owner-decision",
                        next: action({
                            id: "confirm-base",
                            by: "owner",
                            after: null,
                            what: `The receipt names ${plan.choices.baseBranch} as the trusted base branch. If the developer says so too, make the plan with that answer; a receipt is not one.`,
                            argv: [
                                ...program(rt, state.root),
                                "onboarding",
                                "plan",
                                ...choiceArgs(plan.choices),
                            ],
                            followedBy: "show that plan and ask",
                        }),
                    }
                    : {}),
            },
            ...rest,
        },
    };
}
/** What a receipt claims, held against this checkout. The same digest means the same plan, to the byte. */
function compareReceipt(r, plan) {
    const differs = [
        ...(r.repository.checkoutIdentity !== plan.repository.checkoutIdentity
            ? ["OTHER_CHECKOUT"]
            : []),
        ...(r.repository.head !== plan.repository.head ? ["HEAD_MOVED"] : []),
        ...(r.generator.cli !== plan.generator.cli ||
            r.generator.validation !== plan.generator.validation
            ? ["OTHER_VERSION"]
            : []),
    ];
    const same = r.planDigest === plan.planDigest;
    return {
        samePlan: same,
        differs: same ? [] : differs.length ? differs : ["REPOSITORY_CHANGED"],
        meaning: same
            ? "the plan the receipt was made for still holds; it was not approved by the receipt"
            : "this is another plan: review it as a new one",
    };
}
// --- apply --------------------------------------------------------------------------------------
const MAX_PLAN_BYTES = 4 * 1024 * 1024;
const JOURNAL_SCHEMA = "comforge-onboarding-journal/v1";
/** The only places a plan writes to, so the only ones a journal may name: it is a file like any other. */
const PLAN_PATH = /^(?:comforge\.(?:config|architecture|hygiene|security)\.json|\.(?:claude|agents)\/skills\/(?:comforge-[a-z-]{1,40}\/SKILL\.md|comforge-skills\.json)|\.mcp\.json|\.codex\/config\.toml|(?:\.opencode\/)?opencode\.jsonc?)$/;
const JournalSchema = z
    .object({
    schema: z.literal(JOURNAL_SCHEMA),
    planDigest: z.string().regex(/^[0-9a-f]{64}$/),
    checkoutIdentity: z.string().regex(/^[0-9a-f]{64}$/),
    pid: z.number().int().positive(),
    files: z
        .array(z
        .object({
        path: z.string().regex(PLAN_PATH),
        before: z.string().nullable(),
        afterDigest: z.string().regex(/^[0-9a-f]{64}$/),
    })
        .strict())
        .max(200),
})
    .strict();
/** In this checkout's own Git directory: another worktree's apply is none of this one's business. */
const journalFiles = (s) => [
    path.join(s.gitDir, "comforge", "onboarding-apply.json"),
    // A coding agent's sandbox can protect the Git directory: then the record is in the checkout, ignored.
    ...(s.committedRecord ? [] : [path.join(s.root, CHECKOUT_RECORD, "onboarding-apply.json")]),
];
const CHECKOUT_RECORD = ".comforge/onboarding";
const present1 = (file) => lstatSync(file, { throwIfNoEntry: false }) !== undefined;
/** The record that is there, or where the first one would be. */
const journalFile = (s) => journalFiles(s).find(present1) ?? journalFiles(s)[0];
function dropJournal(s) {
    for (const file of journalFiles(s))
        rmSync(file, { force: true });
    const dir = path.join(s.root, CHECKOUT_RECORD);
    if (!present1(dir) || linkIn(s.root, CHECKOUT_RECORD))
        return;
    rmSync(path.join(dir, ".gitignore"), { force: true });
    dropEmpty(s.root, `${CHECKOUT_RECORD}/x`);
}
/** Whether a file can be made there: tried, because a sandbox's answer is not in the permissions. */
function writable(dir) {
    let at = dir;
    while (!existsSync(at))
        at = path.dirname(at);
    const probe = path.join(at, `.comforge-probe-${process.pid}-${randomBytes(4).toString("hex")}`);
    try {
        // A directory that is to be made is tried by its own name: some are protected before they exist.
        if (at !== dir) {
            const next = path.join(at, path.relative(at, dir).split(path.sep)[0]);
            try {
                mkdirSync(next);
                rmdirSync(next);
            }
            catch (error) {
                // Made by another apply in this moment, which shows that it can be.
                if (!["EEXIST", "ENOTEMPTY"].includes(error.code ?? ""))
                    throw error;
            }
        }
        writeFileSync(probe, "", { flag: "wx" });
        rmSync(probe);
        return true;
    }
    catch (error) {
        rmSync(probe, { force: true });
        // Anything else (another apply undoing its directory just now) is no protection: the write itself says it.
        return !["EPERM", "EACCES", "EROFS"].includes(error.code ?? "");
    }
}
/** An apply takes seconds. After this long its process id says nothing: it may be another program's. */
const JOURNAL_MAX_MS = 10 * 60_000;
function readJournal(s) {
    const file = journalFile(s);
    if (!lstatSync(file, { throwIfNoEntry: false }))
        return null;
    try {
        if (!lstatSync(file).isFile())
            return "unusable";
        const j = JournalSchema.parse(JSON.parse(readOrdinary(file)));
        return j.checkoutIdentity === identity(s).checkoutIdentity ? j : "unusable";
    }
    catch {
        return "unusable";
    }
}
const running = (s, j) => {
    // Gone in this moment: the other one has just finished.
    const at = statSync(journalFile(s), { throwIfNoEntry: false });
    return j.pid !== process.pid && alive(j.pid) && !!at && Date.now() - at.mtimeMs < JOURNAL_MAX_MS;
};
const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
};
/** The directories an apply made go with their last file; one that holds anything stays. */
function dropEmpty(root, rel) {
    for (let dir = path.dirname(rel); dir !== "."; dir = path.dirname(dir))
        try {
            rmdirSync(path.join(root, dir));
        }
        catch {
            break;
        }
}
/** What a killed apply was still writing, by the name only that process gave it. */
function dropTemporaries(root, rel, pid) {
    const dir = path.join(root, path.dirname(rel));
    const start = `${path.basename(rel)}.comforge-${pid}-`;
    try {
        for (const name of readdirSync(dir))
            if (name.startsWith(start) && /^[0-9a-f]{8}\.tmp$/.test(name.slice(start.length)))
                rmSync(path.join(dir, name));
    }
    catch { }
}
/** Puts back what an apply wrote, and only that: a file that is not exactly its text is left alone. */
function undo(root, { files, pid }, 
/** Whether a text may be written back. The record of another process is a file anybody can write. */
mayRestore = () => true) {
    const restored = [];
    const left = [];
    for (const f of [...files].reverse()) {
        if (linkIn(root, f.path)) {
            left.push(f.path);
            continue;
        }
        dropTemporaries(root, f.path, pid);
        const now = readText(root, f.path);
        if (now === f.before) {
            if (now === null)
                dropEmpty(root, f.path);
            continue;
        }
        if (now === null || sha256(now) !== f.afterDigest) {
            left.push(f.path);
            continue;
        }
        const abs = path.join(root, f.path);
        if (f.before !== null && !mayRestore(f.path, f.before)) {
            left.push(f.path);
            continue;
        }
        if (f.before === null) {
            rmSync(abs);
            dropEmpty(root, f.path);
        }
        else
            replace(abs, f.before);
        restored.push(f.path);
    }
    return { restored, left };
}
const temporary = (abs) => `${abs}.comforge-${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
function replace(abs, text) {
    const tmp = temporary(abs);
    try {
        writeFileSync(tmp, text, { flag: "wx" });
        chmodSync(tmp, statSync(abs).mode & 0o777);
        renameSync(tmp, abs);
    }
    finally {
        rmSync(tmp, { force: true });
    }
}
/** Creates and never replaces: a file that appeared meanwhile makes the link fail. */
function create(root, abs, text) {
    mkdirSync(path.dirname(abs), { recursive: true });
    // Read back: a directory that became a link after it was checked does not take the file elsewhere.
    if (realpathSync(path.dirname(abs)) !==
        path.join(realpathSync(root), path.dirname(path.relative(root, abs))))
        fail("conflict", "a directory of the plan is a symbolic link", { reason: "SYMLINK" });
    const tmp = temporary(abs);
    try {
        writeFileSync(tmp, text, { flag: "wx" });
        linkSync(tmp, abs);
    }
    finally {
        rmSync(tmp, { force: true });
    }
}
/** `-` is standard input: a client can let an agent pipe a plan and not let it write a file. */
function readJsonFile(file, flag, what) {
    let text;
    try {
        // Standard input is read by its number and never looked at first.
        const piped = file === "-" || file === "/dev/stdin";
        if (!piped && statSync(file).size > MAX_PLAN_BYTES)
            return fail("usage", `the ${what} is too large`);
        text = readFileSync(piped ? 0 : file, "utf8");
        if (text.length > MAX_PLAN_BYTES)
            return fail("usage", `the ${what} is too large`);
    }
    catch (error) {
        if (error instanceof CliError)
            throw error;
        return fail("usage", `${flag} names no readable file`);
    }
    try {
        return JSON.parse(text);
    }
    catch {
        return fail("usage", `the ${what} is not JSON`, {
            action: "comforge onboarding plan --json > plan.json",
        });
    }
}
/** A receipt alone, or the plan output it came in. */
function readReceipt(file) {
    const value = readJsonFile(file, "--from", "receipt");
    const parsed = ContinuationSchema.safeParse(value?.guide?.continuation ?? value);
    if (!parsed.success)
        return fail("usage", "--from takes the continuation of a plan (guide.continuation)", {
            issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
        });
    return parsed.data;
}
function readPlan(rt, file) {
    const value = readJsonFile(file, "--plan", "plan file");
    const parsed = PlanSchema.safeParse(value);
    if (!parsed.success)
        return fail("usage", `the plan file is not a ${PLAN_SCHEMA}`, {
            issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
        });
    if (planDigest(parsed.data) !== parsed.data.planDigest)
        return fail("stale", "the plan file was changed after it was made", {
            reason: "PLAN_EDITED",
            action: "make the plan again, with the choices you want",
            status: "stale",
            next: action({
                id: "plan-again",
                by: "agent",
                after: null,
                what: "Make the plan again and show it to the developer. Nothing of an edited plan is used.",
                argv: [...program(rt, rt.cwd), "onboarding", "plan", ...choiceArgs(parsed.data.choices)],
                followedBy: null,
            }),
        });
    return parsed.data;
}
/** Which part of a plan no longer holds, in the order a person would look. */
function whatChanged(was, is) {
    if (was.repository.checkoutIdentity !== is.repository.checkoutIdentity)
        return { reason: "OTHER_CHECKOUT", paths: [] };
    if (was.repository.head !== is.repository.head)
        return { reason: "HEAD_MOVED", paths: [] };
    if (was.generator.cli !== is.generator.cli ||
        was.generator.validation !== is.generator.validation)
        return { reason: "OTHER_VERSION", paths: [] };
    const key = (p) => new Map(p.inputs.map((i) => [i.path, `${i.digest}:${i.link}`]));
    const [a, b] = [key(was), key(is)];
    const paths = [...new Set([...a.keys(), ...b.keys()])]
        .filter((k) => a.get(k) !== b.get(k))
        .sort();
    if (paths.length > 0)
        return { reason: "INPUT_CHANGED", paths };
    if (stableJson(was.repository.base) !== stableJson(is.repository.base))
        return { reason: "BASE_MOVED", paths: [] };
    const say = (p) => new Map(p.operations.map((x) => [x.path, `${x.kind} ${x.reasonCode} ${x.afterDigest ?? ""}`.trim()]));
    const [before, after] = [say(was), say(is)];
    const changed = [...new Set([...before.keys(), ...after.keys()])]
        .filter((k) => before.get(k) !== after.get(k))
        .slice(0, 20)
        .map((k) => ({ path: k, was: before.get(k) ?? "none", is: after.get(k) ?? "none" }));
    return { reason: "PROPOSAL_CHANGED", paths: changed.map((c) => c.path), changed };
}
export async function applyOnboarding(rt, o) {
    /**
     * By its file, or by its digest and the choices it was made with. Both name one plan exactly, since the
     * digest covers all of it and the plan is made again here; the file only lets a refusal say more.
     */
    const reviewed = "plan" in o ? readPlan(rt, o.plan) : null;
    const expected = reviewed?.planDigest ?? o.expectDigest;
    const choices = reviewed?.choices ?? choicesOf(rt, o);
    const s = readLocalState(rt, o.resolvable ?? resolvesNextToCli);
    const { root } = s;
    const base = { schema: APPLY_SCHEMA, planDigest: expected };
    const again = refusal("stale", replan(rt, root, choices));
    if (reviewed && reviewed.repository.checkoutIdentity !== identity(s).checkoutIdentity)
        fail("stale", "this plan was made for another checkout", {
            reason: "OTHER_CHECKOUT",
            action: "comforge onboarding plan in this one",
            ...again,
        });
    const journal = readJournal(s);
    if (journal === "unusable" && o.execute)
        fail("conflict", "the record of an earlier apply is not usable, so nothing is undone by it", {
            reason: "JOURNAL_UNUSABLE",
            ...refusal("conflict", action({
                id: "look-at-record",
                by: "developer",
                after: null,
                what: "Look at what is in the checkout, then remove the record that is named here.",
                argv: null,
                followedBy: "comforge onboarding plan",
            })),
            action: `look at what is in the checkout, then remove ${path.relative(root, journalFile(s)).startsWith("..") ? "comforge/onboarding-apply.json in this worktree's Git directory" : path.relative(root, journalFile(s))}`,
        });
    if (journal && journal !== "unusable" && running(s, journal))
        fail("conflict", "another apply is writing in this repository", { reason: "APPLY_RUNNING" });
    if (journal && journal !== "unusable" && o.execute) {
        // An existing file gets back only the text it has in the last commit. Another text is not written on the
        // word of the record; the file keeps the additions, and is named.
        const guarded = guardedRuntime(rt);
        const back = undo(root, journal, (rel, text) => {
            const r = gitRun(guarded, root, ["show", `HEAD:${rel}`]);
            return r.status === 0 && r.stdout === text;
        });
        dropJournal(s);
        fail("stale", "an earlier apply had stopped part-way; what it wrote was undone first, except what is named under left", {
            reason: "INTERRUPTED_APPLY_UNDONE",
            ...back,
            action: "comforge onboarding plan, then review and apply that",
            ...again,
        });
    }
    const adds = reviewed?.operations.filter((p) => p.kind === "add") ?? [];
    // The same plan again: everything it adds is already there, so there is nothing to do.
    if (adds.length > 0 &&
        adds.every((p) => {
            const now = linkIn(root, p.path) ? null : readText(root, p.path);
            return now !== null && sha256(now) === p.afterDigest;
        }))
        return {
            result: {
                ...base,
                applied: false,
                alreadyApplied: true,
                written: [],
                status: statusOfState(s.report.state),
                next: ["comforge doctor"],
            },
        };
    const now = await computePlan(rt, { choices, ...injected(o) });
    if (now.plan.planDigest !== expected) {
        // By digest alone what the plan was is not known; that nothing is left for these choices is.
        if (!reviewed && now.writes.length === 0)
            return {
                result: {
                    ...base,
                    applied: false,
                    alreadyApplied: false,
                    nothingToWrite: true,
                    written: [],
                    status: statusOfState(s.report.state),
                    next: ["nothing is left to write for these choices", "comforge doctor"],
                },
            };
        fail("stale", "the repository is not what this plan was made for; nothing was written", {
            ...(reviewed
                ? whatChanged(reviewed, now.plan)
                : {
                    reason: "NOT_THIS_PLAN",
                    detail: "by a digest alone it is not known what moved: a commit, a file, the version or a choice",
                }),
            action: "comforge onboarding plan again, and review what is different",
            ...again,
        });
    }
    if (now.plan.unresolved.some((u) => u.id === "base-differs") && now.writes.length > 0)
        fail("conflict", `two branches are named as the trusted base: ${s.baseRef}, ${s.otherBase}`, {
            reason: "BASE_AMBIGUOUS",
            bases: { checkout: s.baseRef, defaultBranch: s.otherBase },
            ...refusal("awaiting-owner-decision", planNext("awaiting-owner-decision", now.plan, [], program(rt, root))),
        });
    const files = now.writes.map((w) => w.path);
    if (!o.execute || files.length === 0)
        return {
            result: {
                ...base,
                applied: false,
                alreadyApplied: false,
                written: [],
                wouldWrite: files,
                guide: guideOf(rt, s, now.plan),
                next: files.length > 0 ? ["the plan still holds"] : now.plan.next,
            },
        };
    const record = {
        schema: JOURNAL_SCHEMA,
        planDigest: expected,
        checkoutIdentity: now.plan.repository.checkoutIdentity,
        pid: process.pid,
        files: now.writes.map((w) => ({
            path: w.path,
            before: w.before,
            afterDigest: sha256(w.after),
        })),
    };
    // Before anything is written: every place has to take a file. A client's sandbox can protect some (Codex:
    // .git, .agents and .codex), and an agent cannot change that.
    const all = now.writes.map((w) => w.path);
    // Asked first; only where nothing says no is it tried.
    const denied = all.filter((rel) => placeOf(rt, root, rel).status === "protected");
    const refused = denied.length
        ? denied
        : all.filter((rel) => !writable(path.dirname(path.join(root, rel))));
    if (refused.length > 0)
        fail("io", `these places cannot be written from here: ${refused.join(", ")}; nothing was written`, {
            reason: "NOT_WRITABLE",
            paths: refused,
            action: "a coding agent's sandbox can protect them: the developer runs the command under next in a terminal of their own, or plans with --profile assurance, which writes no agent files",
            ...refusal("assisted-required", planNext("assisted-required", now.plan, refused
                .map((rel) => ({
                path: topOf(rel),
                status: "protected",
                reasonCode: "ACCESS_DENIED",
            }))
                .filter((p, i, a) => a.findIndex((q) => q.path === p.path) === i), program(rt, root))),
        });
    const [inGit, inCheckout] = journalFiles(s);
    if (!writable(path.dirname(inGit)) && !inCheckout)
        fail("conflict", `${CHECKOUT_RECORD} is committed to the repository, and an apply keeps its record there`, {
            reason: "RECORD_COMMITTED",
            action: `remove ${CHECKOUT_RECORD} from the repository`,
        });
    if (lstatSync(path.dirname(inGit), { throwIfNoEntry: false })?.isSymbolicLink())
        fail("conflict", "comforge in this worktree's Git directory is a symbolic link; no record is written through it", {
            reason: "SYMLINK",
        });
    const file = writable(path.dirname(inGit)) ? inGit : inCheckout;
    if (file === inCheckout) {
        const link = linkIn(root, CHECKOUT_RECORD);
        if (link)
            fail("conflict", `${link} is a symbolic link`, { reason: "SYMLINK" });
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(path.join(path.dirname(file), ".gitignore"), "*\n");
    }
    // Whole or not at all, and only one: a link to a finished file fails where a record is already there.
    const draft = temporary(file);
    mkdirSync(path.dirname(file), { recursive: true });
    try {
        writeFileSync(draft, JSON.stringify(record), { flag: "wx", mode: 0o600 });
        linkSync(draft, file);
    }
    catch (error) {
        if (error.code !== "EEXIST")
            throw error;
        fail("conflict", "another apply is writing in this repository", { reason: "APPLY_RUNNING" });
    }
    finally {
        rmSync(draft, { force: true });
    }
    const written = [];
    try {
        for (const w of now.writes) {
            o.beforeWrite?.(w.path);
            const link = linkIn(root, w.path);
            if (link)
                fail("conflict", `${link} became a symbolic link`, { reason: "SYMLINK" });
            if (readText(root, w.path) !== w.before)
                fail("conflict", `${w.path} changed while the plan was applied`, {
                    reason: "INPUT_CHANGED",
                });
            const abs = path.join(root, w.path);
            if (w.before === null)
                create(root, abs, w.after);
            else
                replace(abs, w.after);
            written.push(w.path);
        }
    }
    catch (error) {
        const back = undo(root, {
            pid: record.pid,
            files: record.files.filter((f) => written.includes(f.path)),
        });
        dropJournal(s);
        const known = error instanceof CliError ? error : null;
        fail(known?.code ?? "io", `${known?.message ?? "a file could not be written"}; nothing of this plan was left`, {
            reason: known?.detail.reason ?? error.code ?? "WRITE_FAILED",
            ...back,
            action: "comforge onboarding plan again",
            ...again,
        });
    }
    dropJournal(s);
    return {
        result: {
            ...base,
            applied: true,
            alreadyApplied: false,
            written,
            status: "applied-local-draft",
            unresolved: now.plan.unresolved,
            next: [
                ...now.plan.unresolved.map((u) => `still open: ${u.question} (${u.action})`),
                `review the files, then on a branch: git add ${[...new Set(written.map((f) => (/^\.(claude|agents)\/skills\//.test(f) ? f.split("/").slice(0, 2).join("/") : f)))].join(" ")}`,
                "commit them; the owner merges them to the base branch (comforge pushes nothing)",
                "comforge doctor",
                "comforge audit plan --mode quick, for a first look: it reads the last commit, so these files are in it once they are committed",
            ],
        },
        exit: EXIT.ok,
    };
}
// --- for people ----------------------------------------------------------------------------------
const sayNext = (status, n) => [
    `status: ${status}`,
    `next (${n.by}${n.after ? `, once ${n.after}` : ""}): ${n.what}`,
    ...(n.command ? [`  ${n.command}`] : []),
    ...(n.followedBy ? [`then: ${n.followedBy}`] : []),
];
const KIND_WORDS = {
    add: "will be written",
    conflict: "yours, kept: needs your decision",
    suggest: "a step of its own, not in this plan",
    keep: "kept as it is",
};
export function renderOnboarding(result) {
    const lines = [];
    if (result.schema === INSPECTION_SCHEMA) {
        const r = result;
        const i = result;
        lines.push(`setup: ${r.state}`, `status: ${i.status}`);
        if (i.interrupted)
            lines.push(`an earlier apply stopped part-way (${i.interrupted.files.join(", ") || "its record is not usable"}): the next one undoes it first`);
        for (const o of r.observations)
            if (o.reasonCode !== "NOT_SEEN")
                lines.push(`  ${o.status.padEnd(12)} ${o.kind} ${o.id}${o.evidence.length ? ` (${o.evidence.join(", ")})` : ""}`);
        lines.push("stages:");
        for (const s of r.stages)
            lines.push(`  ${s.state.padEnd(12)} ${s.id}: ${s.detail}`);
        lines.push(`fits here: ${r.recommendation.profile}, because ${r.recommendation.reason}`);
    }
    else if (result.schema === PLAN_SCHEMA) {
        const p = result;
        const r = p.guide?.receipt;
        if (r)
            lines.push(`from a receipt: ${r.meaning}${r.differs.length ? ` (${r.differs.join(", ")})` : ""}`);
        lines.push(`plan for ${p.choices.profile}${p.choices.agents.length ? ` with ${p.choices.agents.join(", ")}` : ""}: nothing is written yet`);
        for (const kind of ["add", "conflict", "suggest", "keep"]) {
            const all = p.operations.filter((o) => o.kind === kind);
            if (all.length === 0)
                continue;
            lines.push(`${KIND_WORDS[kind]}:`);
            for (const o of all) {
                lines.push(`  ${o.path}${o.bytes !== null ? ` (${o.bytes} bytes)` : ""}: ${o.rationale}`);
                if (o.command)
                    lines.push(`    ${o.command}`);
            }
        }
        if (p.notes.length)
            lines.push("to know:", ...p.notes.map((n) => `  ${n}`));
        if (p.unresolved.length)
            lines.push("only you can answer:");
        for (const u of p.unresolved)
            lines.push(`  ${u.question} ${u.action}`);
        lines.push(`left off: ${p.optIns.map((o) => o.label.toLowerCase()).join(", ")}`);
        lines.push("the exact text of each file: the same command with --json");
        const guide = p.guide;
        if (guide) {
            lines.push(...sayNext(guide.status, guide.next));
            if (guide.alternative)
                lines.push(`or, a choice of its own: ${guide.alternative.what}`, `  ${guide.alternative.command}`);
        }
        return `${lines.join("\n")}\n`;
    }
    else {
        lines.push(result.applied
            ? `written: ${result.written.join(", ")}`
            : result.alreadyApplied
                ? "already there: nothing was written"
                : result.nothingToWrite
                    ? "nothing is left to write"
                    : `nothing was written; the plan still holds${result.wouldWrite?.length ? ` for ${result.wouldWrite.join(", ")}` : ""}`);
    }
    for (const n of result.next ?? [])
        lines.push(`next: ${n}`);
    return `${lines.join("\n")}\n`;
}
