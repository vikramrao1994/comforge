import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createFileLedger } from "@comforge/ledger/file";
import { CLI_CAPABILITIES, CONFIG_FILE, CONFIG_SCHEMA, parseConfig, readWorkingConfig, trustedChanges, } from "../config.js";
import { onboardingReport } from "../diagnostics.js";
import { CliError, ERROR_CODES, EXIT, fail } from "../errors.js";
import { writeLedgerDir } from "../github.js";
import { classifyIntent, DEFAULT_INTENTS, intentClasses, ticketsIn, } from "../intent.js";
import { locateRepository } from "../repository.js";
import { checkManifest, routeTask } from "../routing.js";
import { childEnv, gitRun, guardedRuntime } from "../runtime.js";
import { openState } from "../state.js";
/**
 * This package's version. A literal on purpose: reading package.json when the module loads fails
 * where there is no such file (a bundled Worker), and a bundler cannot resolve it. The release
 * tooling sets it in each version PR (tooling/release/packages.ts `versionConstant`), and
 * test/version.test.ts fails when it differs from package.json.
 */
export const PACKAGE_VERSION = "0.32.0";
/** What each command does, for `--help`, `capabilities` and documentation. One table, one truth. */
export const COMMANDS = [
    {
        name: "init",
        usage: "init [--governed] [--base-branch NAME] [--language LIST] [--policies recommended|LIST] [--tdd off|observe|enforce] [--offline] [--write] [--force]",
        summary: "Detect the base branch (asking the remote), languages, CI and validation commands, and preview (or write) comforge.config.json; a rerun adds only missing settings and keeps every value the owner set. --policies proposes editable architecture, hygiene and security policies, written only where none exists. --governed adds the specification, completion and context sections and lists the capability and authorization choices left to the owner (never granted). Never runs a script it finds.",
        writes: "repository file, only with --write",
        dryRunByDefault: true,
    },
    {
        name: "agent",
        usage: "agent install --client claude-code|codex|opencode [--mcp] [--toolset NAME] [--offline] [--hooks [--mode off|observe|enforce] [--tdd-mode off|observe|enforce] [--fail-closed] [--scope project|local] [--github-servers A,B] [--other-servers C,D]] [--write] [--force] | agent hooks <status|check|uninstall> [--client claude-code|codex|opencode] [--scope project|local] [--write] [--force] | agent skills <status|update|uninstall> --client claude-code|codex|opencode [--keep A,B] [--merge A,B] [--replace A,B] [--write] | agent hooks evaluate [--client claude-code|codex|opencode] --mode MODE [--tdd-mode MODE] [--fail-closed] [--github-servers A,B] [--other-servers C,D] [--event FILE]",
        summary: "Plan (or write) the agent integration: task-shaped skills, with --mcp a comforge entry in .mcp.json, and with --hooks an opt-in tool-call hook (Claude Code and Codex PreToolUse, an OpenCode plugin) that denies direct git push, GitHub writes and package publication before they run (observe by default; enforce explicitly). hooks status/check/uninstall inspect, test and remove only Comforge's own entry; evaluate shows the decision for one event. skills compares the installed skills with this version: unedited ones can be updated or removed, an edited one is kept until --keep, --merge or --replace names it.",
        writes: "repository files, only with --write",
        dryRunByDefault: true,
    },
    {
        name: "doctor",
        usage: "doctor [--offline]",
        summary: "Read-only environment, configuration and credential checks; lifecycle.ready and its blockers say whether start, publish and deliver can run here. onboarding names the setup state (uninitialized, local-plan, awaiting-trusted-baseline, awaiting-owner-authorization, ready-read-only, ready-governed), the base branch and its evidence, the trusted baseline, scoped authorization guidance and every adoption capability with a status, reason code, prerequisites and the next step. --offline does not ask the remote.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "capabilities",
        usage: "capabilities",
        summary: "This table, exit codes, error codes and what the CLI never does.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "context",
        usage: "context [--task TEXT] | context --initiative TICKET[.phase] [--expand LIST] [--known DIGEST] | context check",
        summary: "The one routing category a task matches; or one initiative's resume brief: state, blockers and the next step in one read.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "onboarding",
        usage: "onboarding inspect | onboarding plan --profile assurance|connected|factory|minimal|custom [--capabilities A,B] [--agents A,B] [--language LIST] [--base-branch NAME] [--ask-remote] [--offline] | onboarding plan --from RECEIPT|- | onboarding apply (--plan FILE|- | --expect-digest HEX with the plan's choices) [--execute]",
        summary: "One reviewed setup plan over init, agent install and doctor. inspect says what is here, what is in force and which profile fits. plan lists every file as add, keep, suggest or conflict, with a digest over the repository, its inputs and the choices; no network unless --ask-remote. Beside it, guide says what this session can write, the status, the one next command and a receipt that plan --from takes in another session. apply computes the plan again and writes only when nothing changed, all files or none. It keeps existing values and edited files, and never installs, commits, grants or starts anything.",
        writes: "repository files, only apply with --execute",
        dryRunByDefault: true,
    },
    {
        name: "orient",
        usage: "orient --task TEXT",
        summary: "What an agent needs before it starts, in one bounded read (about 2,000 estimated tokens at most): the kind of task, pointers to committed decisions and files with their freshness, what may be written here, the ticket's state, the skills to open, what is missing, a handoff block and the next step. Local; starts nothing.",
        writes: "none (the derived knowledge index may refresh)",
        dryRunByDefault: false,
    },
    {
        name: "schema",
        usage: "schema <config|capabilities>",
        summary: "A versioned JSON Schema.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "start",
        usage: "start <TICKET[.phase]> [--issue N] [--expect-digest HEX] [--no-provision] [--tdd observe|enforce]",
        summary: "Verify the specification and create an isolated checkout from the fetched base.",
        writes: "local checkout and state",
        dryRunByDefault: false,
    },
    {
        name: "adopt",
        usage: "adopt <TICKET> --issue N --pr P --expect-head SHA [--expect-digest HEX] [--no-provision] [--execute]",
        summary: "Brings an existing same-repository pull request under the lifecycle in place, bound to its exact head, base and the verified specification. Earlier commits stay labelled ungoverned; delivery updates that pull request, cleanup never deletes its branch. No GitHub write.",
        writes: "local checkout and state, only with --execute",
        dryRunByDefault: true,
    },
    {
        name: "revise",
        usage: "revise <PR> [--reviewed-head SHA] [--no-provision]",
        summary: "Resume an initiative for a revision of its open pull request.",
        writes: "local state",
        dryRunByDefault: false,
    },
    {
        name: "status",
        usage: "status [TICKET[.phase]]",
        summary: "Local state of one or every initiative.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "tdd",
        usage: "tdd <status|begin|red|green|refactor|reset|exception> <TICKET[.phase]> [--criterion ID] [--expect TEST[,TEST]] [--allow-missing] [--accept-dirty] [--no-op] [--reason TEXT] [--grant FILE]",
        summary: "Run the initiative's test-driven cycle: RED and GREEN execute the pinned test runner and record verified evidence.",
        writes: "local state",
        dryRunByDefault: false,
    },
    {
        name: "verify",
        usage: "verify <TICKET[.phase]> [--commit SHA] [--with NAME[,NAME]] [--keep] [--reason TEXT [--grant FILE]]",
        summary: "Run the trusted validation commands on the exact committed head; record PASS/FAIL. When the only blocking security findings are policy-change findings (a policy relaxed, mixed or unknown against the trusted base), --reason records the rationale and the owner accepts them for this exact head: an owner-grant validation grant with accept-validation-changes (--grant), or the operator in operator mode.",
        writes: "local state",
        dryRunByDefault: false,
    },
    {
        name: "publish",
        usage: "publish <TICKET[.phase]> --title TEXT [--draft] [--grant FILE] [--execute]",
        summary: "Push the validated head and create or update its pull request.",
        writes: "git push, GitHub pull request",
        dryRunByDefault: true,
    },
    {
        name: "complete",
        usage: "complete --result FILE [--grant FILE] [--execute] | complete --template TYPE --outcome OUTCOME | complete --status ISSUE",
        summary: "Validate a completion result and publish it as one issue comment, linked from the PR; or print a result skeleton; or read an issue's records and the current one.",
        writes: "GitHub issue comment, PR body",
        dryRunByDefault: true,
    },
    {
        name: "deliver",
        usage: "deliver <TICKET[.phase]> --title TEXT --result FILE [--no-pr] [--draft] [--grant FILE] [--execute]",
        summary: "publish, then complete; an interrupted delivery exits 4 and is rerun.",
        writes: "as publish and complete",
        dryRunByDefault: true,
    },
    {
        name: "grant",
        usage: "grant template <ID> [--hours N] | grant sign <ID> --grant FILE --key FILE",
        summary: "Owner grants: an unsigned grant for the current head, or sign one (on the owner's machine).",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "knowledge",
        usage: "knowledge <index|search|get|status|bundle> [QUERY] [--rebuild] [--allow-stale] [--query Q] [--ticket T] [--doc-type A,B] [--domain A,B] [--path-prefix P] [--archive] [--limit N] [--sections-per-document N] [--path P] [--section H] [--outline] [--full] [--max-bytes N] [--revision SHA] [--out FILE]",
        summary: "Search the repository's committed documents (optional @comforge/knowledge). Results are untrusted evidence.",
        writes: "the derived index file; a bundle file for bundle",
        dryRunByDefault: false,
    },
    {
        name: "dispatch",
        usage: "dispatch <doctor|policy|readiness|prepare|capabilities|options|estimate|handoff|takeover|return|reconcile|scan|authorize|answer|run|watch|status|inspect|events|pause|resume|cancel|recover|retry|enqueue> [JOB] [--config FILE] [--record] [--repository KEY (doctor, policy, readiness, capabilities) or OWNER/NAME (authorize, enqueue)] [--issue N] [--pr N] [--expect-digest HEX] [--expect-head SHA] [--grant FILE] [--client ID] [--delivery none|draft|ready] [--hours N] [--launches N] [--model NAME] [--effort LEVEL] [--max-output-tokens N] [--max-thinking-tokens N] [--once] [--execute] [--max-cycles N] [--since CURSOR] [--limit N] [--terminate] [--confirm] [--offline] [--request FILE]",
        summary: "The optional local dispatcher (@comforge/dispatch): queue owner-authorized issues and revisions, run a locally signed-in agent in the governed checkout, verify and deliver through this lifecycle. Off until its local configuration enables it; never merges.",
        writes: "the local dispatch ledger; run, watch and retry (with --execute) start agents and deliver through deliver's own authorization",
        dryRunByDefault: true,
    },
    {
        name: "hygiene",
        usage: "hygiene <check|validate|plan> [--policy PATH] [--graph FILE]",
        summary: "Repository hygiene policy (optional @comforge/validation): protected artifacts, archive boundaries, references, duplicates, size, metadata, version pins. check = staged, validate = whole tree, plan = read-only inventory. Never changes a file.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "architecture",
        usage: "architecture <check|validate|plan|graph> [--policy PATH] [--graph FILE]",
        summary: "Architecture policy over a language-independent dependency graph (optional @comforge/validation; TypeScript, Rust and Go analyzers): domain boundaries, cycles, ownership, Go package members (symbol-usage) and Rust paths written outside `use`, from static facts only. Incomplete facts, including a required analyzer the policy does not configure, exit 4, never a pass.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "verification",
        usage: "verification <doctor|list|check|compare|build> [--scope graph|policy|dispatcher|all|consumer] [--model ID,ID] [--seed N] [--cases N] [--archive FILE --out FILE]",
        summary: "Experimental and off by default (optional @comforge/verification and an engine the owner builds and pins): an independent oracle for domain rules and cycles, and bounded models of policy changes and the dispatcher. check needs --scope; compare asks both engines the same graphs. A repository can bring models of its own (comforge.models.json): list shows them, --scope consumer or --model asks about them with the engine that the owner registered for their sources, build makes that engine and registers nothing. proved is said of a model within stated bounds. Advisory: it approves nothing, and whatever is not a proof exits 4, a counterexample 1.",
        writes: "none; build writes the file named by --out",
        dryRunByDefault: false,
    },
    {
        name: "security",
        usage: "security <check|validate|explain|doctor|baseline> [--base REF [--head REF]] [--policy PATH] [--sarif FILE,…] [--require-trusted-policy] [--reason TEXT]",
        summary: "Security policy for agent-made changes (optional @comforge/validation): agent permissions, MCP endpoints, workflow permissions and checks, secrets, protected paths, optional scanners. check judges a change by the trusted base's policy; incomplete facts exit 4, never a pass. Never changes a file.",
        writes: "none",
        dryRunByDefault: false,
    },
    {
        name: "audit",
        usage: "audit plan [--scopes A,B] [--ref REF] [--mode quick|deep] [--model NAME] [--effort LEVEL] | audit run --plan-id ID [--execute] | audit <status|report|cancel> --run-id ID | audit list [--limit N] | audit compare --from ID --to ID | audit events --run-id ID [--since N] [--format journal|cloudevents] | audit draft --run-id ID --findings A,B | audit handoff --run-id ID [--client claude-code|codex|generic]",
        summary: "Repository health of one exact commit: documentation, architecture, validation, security, agent readiness, maintainability and performance, as findings with evidence and coverage. Never a score, and incomplete facts are never a pass. deep adds an agent that can only read a snapshot (needs --execute). draft writes a specification text from selected findings; it publishes nothing.",
        writes: "the audit's own state under the user's state directory; never the repository or GitHub",
        dryRunByDefault: false,
    },
    {
        name: "consumer",
        usage: "consumer verify | consumer readback <PACKAGE> <VERSION> [--write] | consumer update <PACKAGE@VERSION>... [--rollback] [--execute]",
        summary: "For a repository that installs Comforge from npm: verify the installed packages against its lock record, read a published version back against its public Git release and provenance, or update pins atomically.",
        writes: "none for verify; the lock record with readback --write; package.json, the lockfile and the record with update --execute (restored on failure; never commits)",
        dryRunByDefault: true,
    },
    {
        name: "report",
        usage: "report <observe|generate|manifest|verify> [ID] [--type TYPE] [--title T] [--report PATH] [--dir PATH] [--manifest PATH] [--commit SHA]",
        summary: "Observed facts of a candidate, a report skeleton from them, its evidence manifest and their verification. Never an approval.",
        writes: "files in the initiative's checkout (observe, generate, manifest); none for verify",
        dryRunByDefault: false,
    },
    {
        name: "recover",
        usage: "recover <TICKET[.phase]> [--abandon] [--grant FILE] [--execute]",
        summary: "Reconcile this initiative's unresolved GitHub writes; --abandon gives up one a complete search did not find.",
        writes: "write ledger",
        dryRunByDefault: true,
    },
    {
        name: "cleanup",
        usage: "cleanup <PR|TICKET[.phase]> [--allow-missing-completion] [--grant FILE] [--execute]",
        summary: "After a merge: remove the checkout and close the local record.",
        writes: "local checkout and state",
        dryRunByDefault: true,
    },
    {
        name: "migrate",
        usage: "migrate [--rollback] [--wait SECONDS] [--execute]",
        summary: "Imports an earlier lifecycle's local state (state.legacy); --rollback undoes an import nothing has changed since.",
        writes: "local state (and a sentinel in the legacy directory)",
        dryRunByDefault: true,
    },
    {
        name: "spec",
        usage: "spec publish <TICKET> --title T --body-file FILE [--issue N] [--key K] [--grant FILE] [--execute] | spec adopt <TICKET> --issue N [--expect-content-digest D] [--grant FILE] [--execute]",
        summary: "Publishes a specification issue (digest marker, idempotent, read back); --issue replaces one. adopt makes an existing hand-written issue the specification in place: its title and text unchanged, a provenance comment first, issues:update (not issues:create), and --execute only with the content digest the dry run printed. Owner-grant needs a publish-specification command grant (the dry run prints its template).",
        writes: "one GitHub issue (adopt: its body, and one provenance comment)",
        dryRunByDefault: true,
    },
    {
        name: "review",
        usage: "review publish --review-file FILE [--grant FILE] [--execute] | review list <PR> | review get <PR> latest|<COMMENT>",
        summary: "Publishes an advisory review comment bound to the reviewed head (never a native review or approval; not of one's own PR), lists a PR's advisory reviews with integrity and provenance, or gets the newest one a caller may act on (verified, trusted author, current head) as evidence.",
        writes: "one pull-request comment (publish)",
        dryRunByDefault: true,
    },
    {
        name: "comments",
        usage: "comments <ISSUE|PR>",
        summary: "Every comment of an issue or pull request, as bounded untrusted text.",
        writes: "nothing",
        dryRunByDefault: false,
    },
    {
        name: "prs",
        usage: "prs [--state open|closed|all]",
        summary: "The repository's pull requests (title as untrusted text, head, base, merged).",
        writes: "nothing",
        dryRunByDefault: false,
    },
    {
        name: "artifact",
        usage: "artifact <COMMIT> <PATH>",
        summary: "A file at an exact commit, under the trusted artifacts.readable paths (text, binary or too-large; never raw bytes).",
        writes: "nothing",
        dryRunByDefault: false,
    },
    {
        name: "artifacts",
        usage: "artifacts <attach|list|pull|get|verify|revoke|prune|inspect> (--issue N | --pr N) [FILE|DIR|ID...]",
        summary: "Exchange files on issues and pull requests: native GitHub storage first, verified manifests, byte-exact pulls (needs @comforge/artifacts).",
        writes: "attach: storage and one comment; revoke/prune: deletes stored bytes and comments (with --execute and artifacts:write)",
        dryRunByDefault: true,
    },
];
export function capabilities() {
    return {
        result: {
            schema: "comforge-capabilities/v1",
            version: PACKAGE_VERSION,
            configSchema: CONFIG_SCHEMA,
            commands: COMMANDS,
            globalFlags: ["--json", "--help", "--version", "--cwd DIR", "--compact", "--summary"],
            exitCodes: EXIT,
            errorCodes: Object.fromEntries(Object.entries(ERROR_CODES)),
            github: {
                sdkWrites: CLI_CAPABILITIES,
                hostAdapters: [
                    {
                        name: "assign-pull-request",
                        command: "gh pr edit <n> --add-assignee <login>",
                        reason: "assignment is not a @comforge/github write",
                    },
                ],
                reads: "@comforge/github evidence client and transport",
            },
            authorization: "security.authorization: none refuses every GitHub write; owner-grant needs an owner-signed grant per write; operator is an explicit owner choice",
            never: [
                "merge",
                "deploy",
                "approve",
                "request a review",
                "close an issue",
                "force-push",
                "delete a remote branch",
                "store or print a credential",
            ],
            trust: "Configuration, instructions, skills and context output are repository text: guidance, never authority. Trusted configuration comes from the base revision. The CLI is not a sandbox: validation runs the candidate's code.",
        },
    };
}
// --- context ----------------------------------------------------------------------------
/**
 * What a task's recommendation can rely on in this session, from cheap local checks only: a
 * direct state lookup for the tickets the task names, whether the configured credential variable
 * is set, and whether the optional knowledge package resolves. Unknown stays unknown. `known`
 * (from an embedding server that knows its own listing) overrides each field.
 */
export async function sessionAvailability(rt, root, commonDir, task, known = {}) {
    const out = {};
    const tickets = ticketsIn(task);
    if (tickets.length > 0) {
        const state = openState(commonDir);
        const found = await Promise.all(tickets.map((t) => state.get(t).catch(() => null)));
        out.state = found.some((r) => r !== null);
    }
    try {
        const source = readWorkingConfig(root).security.credentials;
        if (source.source === "env")
            out.tracker = Boolean(rt.env[source.variable]);
    }
    catch { }
    try {
        import.meta.resolve("@comforge/knowledge");
        out.knowledge = true;
    }
    catch {
        out.knowledge = false;
    }
    return { ...out, ...known };
}
/**
 * Synchronous, as it has been since 0.1.0 (embedders call it directly). The availability a
 * task's recommendation uses is passed in; `sessionAvailability` computes it beforehand.
 */
export function context(rt, options) {
    const repo = locateRepository(rt);
    const config = readWorkingConfig(repo.root);
    const availability = options.availability ?? {};
    if (!config.context) {
        // Without a manifest a task still gets its intent: the generic classes need no configuration.
        if (options.task && !options.check)
            return {
                result: {
                    schema: "comforge-context/v1",
                    manifest: null,
                    task: options.task,
                    match: null,
                    ambiguous: [],
                    fallback: [],
                    alternatives: [],
                    intent: classifyIntent(options.task, DEFAULT_INTENTS, availability),
                },
            };
        fail("config-invalid", "no context.manifest in the configuration");
    }
    const rel = config.context.manifest;
    let raw;
    try {
        raw = JSON.parse(readFileSync(path.join(repo.root, rel), "utf8"));
    }
    catch {
        fail("config-invalid", `${rel} is not a readable JSON manifest`);
    }
    const { manifest, issues } = checkManifest(raw, repo.root);
    if (options.check || !manifest)
        return {
            result: { schema: "comforge-context-check/v1", manifest: rel, issues },
            exit: issues.length === 0 ? EXIT.ok : EXIT.refused,
        };
    if (!options.task)
        return {
            result: {
                schema: "comforge-context/v1",
                manifest: rel,
                categories: Object.entries(manifest.categories).map(([id, c]) => ({
                    id,
                    label: c.label ?? null,
                    description: c.description ?? null,
                })),
            },
        };
    const routed = routeTask(manifest, options.task);
    const match = routed.match
        ? (() => {
            const { triggers: _t, label, description, files, validation, guidance, ...extensions } = routed.match.category;
            return {
                id: routed.match.id,
                label: label ?? null,
                description: description ?? null,
                matchedTriggers: routed.match.matchedTriggers,
                files: files ?? [],
                guidance: guidance ?? [],
                validation: validation ?? [],
                extensions,
            };
        })()
        : null;
    // A repository's `intents` section adds cues or replaces a class's entry points; an invalid
    // section is reported by `context check` and falls back to the generic classes here.
    const intents = manifest.intents;
    let classes = DEFAULT_INTENTS;
    try {
        classes = intentClasses(intents);
    }
    catch { }
    const result = {
        schema: "comforge-context/v1",
        manifest: rel,
        task: options.task,
        match,
        ambiguous: routed.ambiguous,
        fallback: routed.fallback,
        alternatives: routed.alternatives,
        intent: classifyIntent(options.task, classes, availability),
    };
    const bytes = Buffer.byteLength(JSON.stringify(result));
    return { result: { ...result, size: { bytes, approxTokens: Math.ceil(bytes / 4) } } };
}
/**
 * Whether the governed lifecycle can run here, apart from generic health (`ok`): a repository can
 * be healthy and still unable to start, publish or deliver. Blockers name the owner's next action;
 * notes name capabilities a governance command would need. Nothing here is granted or changed.
 */
function lifecycleReadiness(checks, working) {
    const blockers = [];
    const notes = [];
    const check = (id) => checks.find((c) => c.id === id);
    if (!working) {
        blockers.push({
            id: "config",
            detail: "no valid comforge.config.json in this repository",
            fix: "comforge init --governed, review the plan, then --write",
        });
        return { ready: false, blockers, notes };
    }
    const trusted = check("trusted-config");
    if (trusted && trusted.status !== "pass")
        blockers.push({
            id: "trusted-config",
            detail: trusted.detail,
            fix: `commit comforge.config.json and push or merge it to ${working.repository.remote}/${working.repository.baseBranch} (an owner-approved base-branch change), then git fetch`,
        });
    const credential = check("credential");
    if (credential && credential.status !== "pass")
        blockers.push({
            id: "credential",
            detail: credential.detail,
            fix: "provide the credential the configuration names where GitHub commands run",
        });
    if (!working.security.authorization)
        blockers.push({
            id: "authorization",
            detail: "security.authorization is not set, so every GitHub write is refused",
            fix: "the owner sets security.authorization (operator or owner-grant) on the base branch",
        });
    for (const c of checks)
        if (c.id.startsWith("validation:") && c.status !== "pass")
            blockers.push({
                id: c.id,
                detail: c.detail,
                fix: "install the tool or correct validation.commands",
            });
    const granted = working.security.capabilities;
    if (!working.specification)
        notes.push("no specification section: start runs without --issue; spec publish and spec adopt are unavailable");
    else {
        if (!granted.includes("issues:create"))
            notes.push("spec publish (a new issue) needs issues:create, an owner decision on the base branch");
        if (!granted.includes("issues:update"))
            notes.push("spec adopt and spec publish --issue need issues:update, an owner decision on the base branch");
    }
    if (!working.context)
        notes.push("no context.manifest: add one once the paths it routes to exist (context check fails on missing paths)");
    return { ready: blockers.length === 0, blockers, notes };
}
export const resolvesNextToCli = (specifier) => {
    try {
        import.meta.resolve(specifier);
        return true;
    }
    catch {
        return false;
    }
};
export async function doctor(given, options = {}) {
    // Asked not to use the network, Git gets none, and no program of the folder either.
    const rt = options.offline ? guardedRuntime(given) : given;
    const checks = [];
    let trustedText = null;
    let trustedChanged = [];
    const add = (id, status, detail) => checks.push({ id, status, detail });
    add("platform", process.platform === "win32" ? "fail" : "pass", process.platform === "win32" ? "Windows is not supported" : process.platform);
    add("runtime", "pass", process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`);
    const gitVersion = rt.run("git", ["--version"], { cwd: rt.cwd, env: childEnv(rt.env) });
    add("git", gitVersion.status === 0 ? "pass" : "fail", gitVersion.status === 0 ? gitVersion.stdout.trim() : "git is not installed");
    let root = null;
    let commonDir = null;
    try {
        const repo = locateRepository(rt);
        root = repo.root;
        commonDir = repo.commonDir;
        add("repository", "pass", repo.root);
    }
    catch (error) {
        add("repository", "fail", error instanceof Error ? error.message : String(error));
    }
    let working = null;
    if (root) {
        try {
            working = readWorkingConfig(root);
            add("config", "pass", `${CONFIG_FILE} is a valid ${CONFIG_SCHEMA}`);
        }
        catch (error) {
            add("config", "fail", error instanceof CliError
                ? `${error.message}${error.detail.issues ? `: ${error.detail.issues.slice(0, 3).join("; ")}` : ""}`
                : String(error));
        }
    }
    if (root && working) {
        const ref = `refs/remotes/${working.repository.remote}/${working.repository.baseBranch}`;
        const shown = gitRun(rt, root, ["show", `${ref}:${CONFIG_FILE}`]);
        if (shown.status !== 0)
            add("trusted-config", "warn", `${CONFIG_FILE} is not committed on ${working.repository.remote}/${working.repository.baseBranch} (as last fetched); start and publish need it there`);
        else
            try {
                trustedText = shown.stdout;
                const trusted = parseConfig(shown.stdout, `${CONFIG_FILE} on ${ref}`);
                const changed = trustedChanges(trusted, working);
                trustedChanged = changed;
                add("trusted-config", changed.length === 0 ? "pass" : "warn", changed.length === 0
                    ? `matches ${working.repository.remote}/${working.repository.baseBranch}`
                    : `the working copy changes trusted sections (${changed.join(", ")}); publication would be refused`);
            }
            catch (error) {
                add("trusted-config", "fail", error instanceof Error ? error.message : String(error));
            }
        const source = working.security.credentials;
        if (source.source === "env")
            add("credential", rt.env[source.variable] ? "pass" : "warn", rt.env[source.variable]
                ? `${source.variable} is set (value not shown)`
                : `${source.variable} is not set; GitHub commands will refuse`);
        else if (options.offline)
            add("credential", "warn", "gh is asked only without --offline");
        else {
            const gh = rt.run("gh", ["auth", "status"], { cwd: root, env: childEnv(rt.env) });
            add("credential", gh.status === 0 ? "pass" : "warn", gh.status === 0
                ? "gh has a login (token not shown)"
                : "gh has no login; GitHub commands will refuse");
        }
        if (working.security.delivery.assignee) {
            const gh = rt.run("gh", ["--version"], { cwd: root, env: childEnv(rt.env) });
            add("host-adapter", gh.status === 0 ? "pass" : "warn", gh.status === 0
                ? "gh is available for pull request assignment"
                : "gh is missing; assignment will be skipped");
        }
        for (const command of working.validation.commands) {
            const exe = command.run[0];
            const found = exe.includes("/")
                ? existsSync(path.resolve(root, exe))
                : rt.run("sh", ["-c", 'command -v "$1"', "sh", exe], { cwd: root, env: childEnv(rt.env) })
                    .status === 0;
            add(`validation:${command.name}`, found ? "pass" : "warn", found ? `${exe} found` : `${exe} is not on PATH`);
        }
    }
    if (commonDir && working) {
        try {
            const inspection = await createFileLedger({
                directory: writeLedgerDir(commonDir, working),
                namespace: working.security.ledgerNamespace,
            }).inspect();
            add("write-ledger", inspection.unreadable.length === 0 ? "pass" : "warn", `${inspection.operations} operations, ${inspection.unreadable.length} unreadable, ${inspection.orphanTempFiles} orphan temp files`);
        }
        catch (error) {
            add("write-ledger", "fail", error instanceof Error ? error.message : String(error));
        }
    }
    const failed = checks.some((c) => c.status === "fail");
    const lifecycle = lifecycleReadiness(checks, working);
    const onboarding = root
        ? onboardingReport(rt, {
            root,
            working,
            trustedText,
            trustedChanged,
            lifecycleReady: lifecycle.ready,
            credentialPresent: checks.find((c) => c.id === "credential")?.status === "pass",
            missingTools: checks
                .filter((c) => c.id.startsWith("validation:") && c.status !== "pass")
                .map((c) => c.detail.split(" ")[0]),
            resolvable: options.resolvable ?? resolvesNextToCli,
            offline: options.offline ?? false,
        })
        : null;
    return {
        result: {
            schema: "comforge-doctor/v1",
            ok: !failed,
            checks,
            lifecycle,
            ...(onboarding ? { onboarding } : {}),
        },
        exit: failed ? EXIT.refused : EXIT.ok,
    };
}
