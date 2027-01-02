#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_CLIENTS, agentInstall, MCP_TOOLSETS } from "./agentAssets.js";
import { COMMANDS, capabilities, context, doctor, PACKAGE_VERSION, sessionAvailability, } from "./commands/agent.js";
import { ARTIFACT_ACTIONS, artifacts } from "./commands/artifacts.js";
import { AUDIT_ACTION_FLAGS, AUDIT_ACTIONS, AUDIT_COMMON_FLAGS, audit, renderAudit, } from "./commands/audit.js";
import { CONSUMER_ACTIONS, consumer } from "./commands/consumer.js";
import { completionStatus, completionTemplate, readResultFile } from "./commands/delivery.js";
import { DISPATCH_ACTION_FLAGS, DISPATCH_ACTIONS, dispatch, renderDispatch, } from "./commands/dispatch.js";
import { grantCommand } from "./commands/grant.js";
import { INIT_LANGUAGES, init, POLICY_CHOICES } from "./commands/init.js";
import { KNOWLEDGE_ACTIONS, knowledge } from "./commands/knowledge.js";
import { BRIEF_EXPANSIONS } from "./commands/lifecycle.js";
import { applyOnboarding, inspectOnboarding, ONBOARDING_ACTIONS, planOnboarding, renderOnboarding, } from "./commands/onboarding.js";
import { orient } from "./commands/orient.js";
import { REPORT_ACTIONS } from "./commands/report.js";
import { renderSecurity, SECURITY_ACTIONS, security, } from "./commands/security.js";
import { agentSkills, SKILL_ACTIONS } from "./commands/skills.js";
import { TDD_ACTIONS } from "./commands/tdd.js";
import { ARCHITECTURE_ACTIONS, HYGIENE_ACTIONS, renderValidation, validation, } from "./commands/validation.js";
import { renderVerification, VERIFICATION_ACTIONS, verification } from "./commands/verification.js";
import { configJsonSchema } from "./config.js";
import { openContext } from "./context.js";
import { CliError, EXIT, errorJson, exitOf, fail } from "./errors.js";
import { evaluateHookEvent, HOOK_CLIENTS } from "./hooks/clients.js";
import { applyHookInstall, HOOK_SCOPES, hooksCheck, hooksStatus, hooksUninstall, MODE_NOTES, planHookInstall, } from "./hooks/install.js";
import { MODES, POLICY_VERSION } from "./hooks/policy.js";
import { compactJson, stableJson, summarize } from "./json.js";
import { ONBOARDING_PROFILES, PLAN_CAPABILITIES, } from "./onboardingPlan.js";
import { locateRepository } from "./repository.js";
import { defaultRuntime } from "./runtime.js";
import { createLifecycleServices } from "./services.js";
import { TDD_MODES } from "./tdd/policy.js";
/**
 * Flags that may be given more than once. Each value is kept whole: `--expect-test` takes one
 * full test identity, commas and all. In the `--flag=value` form the value may start with `--`.
 */
const REPEATABLE_FLAGS = new Set(["--expect-test", "--model"]);
const VALUE_FLAGS = new Set([
    "--profile",
    "--capabilities",
    "--agents",
    "--plan",
    "--grant",
    "--format",
    "--base-branch",
    "--language",
    "--policies",
    "--tdd",
    "--criterion",
    "--expect",
    "--expect-test",
    "--task-type",
    "--deterministic",
    "--meaningful-red",
    "--mixed-scope",
    "--policy",
    "--graph",
    "--seed",
    "--cases",
    "--archive",
    "--template",
    "--outcome",
    "--status",
    "--key",
    "--hours",
    "--issue",
    "--expect-digest",
    "--expect-content-digest",
    "--expect-head",
    "--pr",
    "--reviewed-head",
    "--commit",
    "--title",
    "--result",
    "--task",
    "--client",
    "--toolset",
    "--initiative",
    "--expand",
    "--known",
    "--cwd",
    "--with",
    "--defer",
    "--closes",
    "--wait",
    "--command",
    "--body-file",
    "--review-file",
    "--key",
    "--state",
    "--type",
    "--report",
    "--dir",
    "--manifest",
    "--query",
    "--ticket",
    "--doc-type",
    "--domain",
    "--path-prefix",
    "--limit",
    "--sections-per-document",
    "--path",
    "--section",
    "--max-bytes",
    "--revision",
    "--out",
    "--base",
    "--head",
    "--sarif",
    "--reason",
    "--purpose",
    "--note",
    "--expires",
    "--supersedes",
    "--output",
    "--audience",
    "--mode",
    "--tdd-mode",
    "--scope",
    "--event",
    "--github-servers",
    "--server",
    "--timeout",
    "--other-servers",
    "--config",
    "--repository",
    "--delivery",
    "--launches",
    "--max-cycles",
    "--since",
    "--request",
    "--request-id",
    "--text",
    "--register",
    "--follow-up",
    "--follow-up-rounds",
    "--follow-up-launches",
    "--follow-up-hours",
    "--follow-up-reviewers",
    "--scopes",
    "--ref",
    "--plan-id",
    "--run-id",
    "--from",
    "--to",
    "--findings",
    "--model",
    "--effort",
    "--max-output-tokens",
    "--max-thinking-tokens",
]);
/** Named skills under `agent skills update`; `verify --keep` stays a switch. */
const SKILL_DECISIONS = new Set(["--keep", "--merge", "--replace"]);
export function parseArgs(argv) {
    const positional = [];
    const flags = new Map();
    const lists = new Map();
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg.startsWith("--")) {
            const eq = arg.indexOf("=");
            const name = eq > 0 ? arg.slice(0, eq) : arg;
            if (VALUE_FLAGS.has(name) || (positional[0] === "agent" && SKILL_DECISIONS.has(name))) {
                const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
                const literal = eq > 0 && REPEATABLE_FLAGS.has(name);
                if (value === undefined || (value.startsWith("--") && !literal))
                    fail("usage", `${name} needs a value`);
                flags.set(name, value);
                if (REPEATABLE_FLAGS.has(name))
                    lists.set(name, [...(lists.get(name) ?? []), value]);
            }
            else
                flags.set(name, true);
        }
        else
            positional.push(arg);
    }
    const [command = "", ...rest] = positional;
    return { command, positional: rest, flags, lists };
}
/** What a setup plan is made from; `onboarding apply --expect-digest` takes the same. */
const CHOICE_FLAGS = [
    "--profile",
    "--capabilities",
    "--agents",
    "--language",
    "--base-branch",
    "--ask-remote",
];
const KNOWN_FLAGS = {
    init: [
        "--write",
        "--force",
        "--governed",
        "--base-branch",
        "--language",
        "--policies",
        "--tdd",
        "--offline",
    ],
    doctor: ["--offline"],
    onboarding: [
        "--profile",
        "--capabilities",
        "--agents",
        "--language",
        "--base-branch",
        "--ask-remote",
        "--offline",
        "--plan",
        "--from",
        "--expect-digest",
        "--execute",
    ],
    orient: ["--task"],
    capabilities: [],
    context: ["--task", "--initiative", "--expand", "--known"],
    agent: [
        "--client",
        "--mcp",
        "--toolset",
        "--offline",
        "--write",
        "--force",
        "--hooks",
        "--mode",
        "--tdd-mode",
        "--fail-closed",
        "--scope",
        "--event",
        "--github-servers",
        "--other-servers",
        "--keep",
        "--merge",
        "--replace",
    ],
    schema: [],
    audit: [
        "--config",
        "--repository",
        "--scopes",
        "--ref",
        "--mode",
        "--model",
        "--effort",
        "--plan-id",
        "--execute",
        "--run-id",
        "--limit",
        "--from",
        "--to",
        "--since",
        "--format",
        "--findings",
        "--client",
    ],
    start: ["--issue", "--expect-digest", "--no-provision", "--reopen", "--tdd"],
    tdd: [
        "--criterion",
        "--expect",
        "--expect-test",
        "--issue",
        "--expect-digest",
        "--task-type",
        "--deterministic",
        "--meaningful-red",
        "--mixed-scope",
        "--allow-missing",
        "--no-allow-missing",
        "--abandon",
        "--accept-dirty",
        "--no-op",
        "--reason",
        "--grant",
    ],
    adopt: ["--issue", "--expect-digest", "--pr", "--expect-head", "--no-provision", "--execute"],
    revise: ["--reviewed-head", "--no-provision"],
    status: [],
    verify: ["--commit", "--with", "--defer", "--keep", "--grant", "--reason"],
    publish: ["--title", "--draft", "--closes", "--execute", "--grant"],
    grant: ["--grant", "--key", "--hours", "--command"],
    complete: ["--result", "--execute", "--grant", "--template", "--outcome", "--status"],
    deliver: ["--title", "--result", "--no-pr", "--draft", "--closes", "--execute", "--grant"],
    recover: ["--abandon", "--execute", "--grant"],
    cleanup: ["--allow-missing-completion", "--execute", "--grant"],
    migrate: ["--execute", "--rollback", "--wait"],
    spec: [
        "--title",
        "--body-file",
        "--issue",
        "--key",
        "--grant",
        "--execute",
        "--expect-content-digest",
    ],
    review: ["--review-file", "--grant", "--execute"],
    comments: [],
    prs: ["--state"],
    artifact: [],
    artifacts: [
        "--issue",
        "--pr",
        "--purpose",
        "--commit",
        "--note",
        "--expires",
        "--supersedes",
        "--no-native",
        "--deletable",
        "--audience",
        "--dir",
        "--output",
        "--include-unmanaged",
        "--grant",
        "--execute",
    ],
    report: ["--type", "--title", "--report", "--dir", "--manifest", "--commit"],
    consumer: ["--rollback", "--execute", "--write"],
    hygiene: ["--policy", "--graph"],
    architecture: ["--policy", "--graph"],
    verification: ["--scope", "--seed", "--cases", "--model", "--archive", "--out"],
    security: ["--policy", "--base", "--head", "--sarif", "--require-trusted-policy", "--reason"],
    knowledge: [
        "--rebuild",
        "--allow-stale",
        "--query",
        "--ticket",
        "--doc-type",
        "--domain",
        "--path-prefix",
        "--archive",
        "--limit",
        "--sections-per-document",
        "--path",
        "--known",
        "--section",
        "--outline",
        "--full",
        "--max-bytes",
        "--revision",
        "--out",
    ],
    dispatch: [
        "--config",
        "--record",
        "--repository",
        "--issue",
        "--pr",
        "--expect-digest",
        "--expect-head",
        "--grant",
        "--client",
        "--server",
        "--scope",
        "--timeout",
        "--probe",
        "--delivery",
        "--hours",
        "--launches",
        "--replace",
        "--follow-up",
        "--follow-up-rounds",
        "--follow-up-launches",
        "--follow-up-hours",
        "--follow-up-reviewers",
        "--defer",
        "--stop",
        "--resume",
        "--request-id",
        "--text",
        "--once",
        "--scan",
        "--attended",
        "--execute",
        // Issue #181 (10): accepted by `dispatch authorize`; elsewhere refused with the right flag named.
        "--write",
        "--max-cycles",
        "--since",
        "--limit",
        "--format",
        "--deliver",
        "--lifecycle",
        "--lifecycle-refusals",
        "--terminate",
        "--confirm",
        "--offline",
        "--request",
        "--register",
        "--remove",
        "--model",
        "--effort",
        "--max-output-tokens",
        "--max-thinking-tokens",
    ],
};
const GLOBAL_FLAGS = [
    "--json",
    "--help",
    "--version",
    "--cwd",
    "--compact",
    "--summary",
    "--agent",
];
function help(command) {
    const entry = COMMANDS.find((c) => c.name === command);
    if (entry)
        return `comforge ${entry.usage}\n\n${entry.summary}\nWrites: ${entry.writes}.${entry.dryRunByDefault ? " A dry run unless --execute (or --write)." : ""}\n`;
    return [
        `comforge ${PACKAGE_VERSION} — a governed agent lifecycle for a Git repository`,
        "",
        ...COMMANDS.map((c) => `  comforge ${c.usage.padEnd(84)} ${c.summary}`),
        "",
        "Global: --json (deterministic JSON on stdout), --agent (the same JSON on one line, errors too), --cwd DIR, --help, --version.",
        "Exit: 0 ok, 1 refused, 2 usage/configuration, 3 environment failure, 4 incomplete (rerun).",
        "Never merges, deploys, approves, requests reviews or closes issues.",
        "",
    ].join("\n");
}
const HOOK_ACTIONS = ["status", "check", "evaluate", "uninstall"];
const intArg = (value, what) => {
    const n = Number(value);
    if (!value || !Number.isSafeInteger(n) || n < 1)
        fail("usage", `${what} must be a positive integer`);
    return n;
};
const needOne = (p, what) => {
    if (p.positional.length !== 1)
        fail("usage", `comforge ${p.command} needs exactly one ${what}`);
    return p.positional[0];
};
const str = (p, name) => {
    const v = p.flags.get(name);
    return typeof v === "string" ? v : undefined;
};
/** A comma-separated value flag as a list. */
const strs = (p, name) => (str(p, name) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const grantFile = (p, rt) => {
    const f = str(p, "--grant");
    return f ? path.resolve(rt.cwd, f) : undefined;
};
const required = (p, name) => str(p, name) ?? fail("usage", `${name} is required`);
export async function runCommand(p, rt) {
    const allowed = KNOWN_FLAGS[p.command];
    if (!allowed)
        fail("usage", p.command ? `unknown command ${p.command}` : "no command given (comforge --help)");
    for (const flag of p.flags.keys())
        if (!allowed?.includes(flag) && !GLOBAL_FLAGS.includes(flag))
            fail("usage", `${flag} is not an option of ${p.command}`);
    const execute = p.flags.has("--execute");
    switch (p.command) {
        case "init": {
            const languages = (str(p, "--language") ?? "").split(",").filter(Boolean);
            for (const l of languages)
                if (!INIT_LANGUAGES.includes(l))
                    fail("usage", `--language takes ${INIT_LANGUAGES.join(", ")} (comma-separated)`);
            const policies = str(p, "--policies");
            const chosen = policies?.split(",").filter(Boolean) ?? [];
            if (policies !== undefined &&
                policies !== "recommended" &&
                (chosen.length === 0 || chosen.some((x) => !POLICY_CHOICES.includes(x))))
                fail("usage", `--policies takes recommended or a list of ${POLICY_CHOICES.join(", ")}`);
            const branch = str(p, "--base-branch");
            if (branch !== undefined && !/^[A-Za-z0-9._/-]{1,200}$/.test(branch))
                fail("usage", "--base-branch takes a branch name");
            return init(rt, {
                write: p.flags.has("--write"),
                force: p.flags.has("--force"),
                governed: p.flags.has("--governed"),
                offline: p.flags.has("--offline"),
                ...(branch ? { baseBranch: branch } : {}),
                ...(languages.length ? { languages: languages } : {}),
                ...(policies === "recommended"
                    ? { policies: "recommended" }
                    : chosen.length
                        ? { policies: chosen }
                        : {}),
                ...(p.flags.has("--tdd") ? { tdd: tddModeArg(str(p, "--tdd")) } : {}),
            });
        }
        case "doctor":
            return doctor(rt, { offline: p.flags.has("--offline") });
        case "capabilities":
            return capabilities();
        case "schema": {
            const which = needOne(p, "schema name (config, capabilities)");
            if (which === "config")
                return { result: configJsonSchema() };
            if (which === "capabilities")
                return capabilities();
            return fail("usage", `unknown schema ${which}`);
        }
        case "onboarding": {
            const action = p.positional[0] ?? "";
            if (!ONBOARDING_ACTIONS.includes(action) || p.positional.length !== 1)
                fail("usage", `onboarding <${ONBOARDING_ACTIONS.join("|")}>`);
            const own = {
                inspect: ["--offline"],
                plan: [...CHOICE_FLAGS, "--from", "--offline"],
                apply: [...CHOICE_FLAGS, "--plan", "--expect-digest", "--execute", "--offline"],
            };
            const file = (flag) => {
                const given = required(p, flag);
                return given === "-" ? given : path.resolve(rt.cwd, given);
            };
            for (const flag of p.flags.keys())
                if (!GLOBAL_FLAGS.includes(flag) && !own[action]?.includes(flag))
                    fail("usage", `${flag} is not an option of onboarding ${action}`, { flag, action });
            if (action === "inspect")
                return inspectOnboarding(rt);
            // A plan file and a receipt carry their choices; flags beside them would be a second answer.
            for (const whole of ["--plan", "--from"])
                if (p.flags.has(whole)) {
                    const other = [...CHOICE_FLAGS, "--expect-digest"].find((x) => p.flags.has(x));
                    if (other)
                        fail("usage", `${whole} already says what ${other} would`, { flag: other });
                    return whole === "--plan"
                        ? applyOnboarding(rt, { plan: file(whole), execute })
                        : planOnboarding(rt, { from: file(whole) });
                }
            const digest = str(p, "--expect-digest");
            if (action === "apply" && !/^[0-9a-f]{64}$/.test(digest ?? ""))
                fail("usage", "onboarding apply takes --plan FILE, or --expect-digest with the plan's 64-digit digest and its choices");
            const among = (flag, known) => {
                if (!p.flags.has(flag))
                    return undefined;
                const v = strs(p, flag);
                if (v.length === 0 || v.some((x) => !known.includes(x)))
                    fail("usage", `${flag} takes a list of ${known.join(", ")}`);
                return [...new Set(v)];
            };
            const profile = required(p, "--profile");
            if (!ONBOARDING_PROFILES.includes(profile))
                fail("usage", `--profile takes ${ONBOARDING_PROFILES.join(", ")}`);
            const chosen = among("--capabilities", PLAN_CAPABILITIES);
            if ((profile === "custom") !== (chosen !== undefined))
                fail("usage", "--capabilities belongs to --profile custom, and custom needs it");
            const agents = str(p, "--agents") === "none" ? [] : among("--agents", [...AGENT_CLIENTS, "none"]);
            if (agents?.includes("none"))
                fail("usage", "--agents none stands alone");
            const languages = among("--language", INIT_LANGUAGES);
            const branch = str(p, "--base-branch");
            if (branch !== undefined && !/^[A-Za-z0-9._/][A-Za-z0-9._/-]{0,199}$/.test(branch))
                fail("usage", "--base-branch takes a branch name");
            if (p.flags.has("--ask-remote") && p.flags.has("--offline"))
                fail("usage", "--ask-remote and --offline contradict each other");
            const choices = {
                profile: profile,
                ...(chosen ? { capabilities: chosen } : {}),
                ...(agents ? { agents: agents } : {}),
                ...(languages ? { languages: languages } : {}),
                ...(branch ? { baseBranch: branch } : {}),
                askRemote: p.flags.has("--ask-remote"),
            };
            return action === "apply"
                ? applyOnboarding(rt, { ...choices, expectDigest: digest, execute })
                : planOnboarding(rt, choices);
        }
        case "orient":
            if (p.positional.length > 0)
                fail("usage", "orient takes --task TEXT");
            return orient(rt, { task: required(p, "--task") });
        case "agent": {
            const root = () => locateRepository(rt).root;
            const scope = () => {
                const v = str(p, "--scope") ?? "project";
                if (!HOOK_SCOPES.includes(v))
                    fail("usage", `--scope takes ${HOOK_SCOPES.join(" or ")}`);
                return v;
            };
            const mode = (fallback) => {
                const v = str(p, "--mode") ?? fallback;
                if (!MODES.includes(v ?? ""))
                    fail("usage", `--mode takes ${MODES.join(", ")}`);
                return v;
            };
            // The TDD rules' own mode; omitted, they follow --mode and the hook entry is unchanged.
            const tddMode = () => {
                const v = str(p, "--tdd-mode");
                if (v === undefined)
                    return {};
                if (!MODES.includes(v))
                    fail("usage", `--tdd-mode takes ${MODES.join(", ")}`);
                return { tddMode: v };
            };
            if (p.positional[0] === "hooks") {
                const action = p.positional[1];
                if (p.positional.length !== 2 || !HOOK_ACTIONS.includes(action))
                    fail("usage", `agent hooks <${HOOK_ACTIONS.join("|")}>`);
                const hookClient = () => {
                    const c = str(p, "--client") ?? "claude-code";
                    if (!HOOK_CLIENTS.includes(c))
                        fail("usage", `--client takes ${HOOK_CLIENTS.join(", ")}`);
                    return c;
                };
                if (action === "status")
                    return { result: hooksStatus(root(), { client: hookClient() }) };
                if (action === "check") {
                    const r = hooksCheck(root(), {
                        client: hookClient(),
                        ...(p.flags.has("--scope") ? { scope: scope() } : {}),
                    });
                    return { result: r, exit: r.ok ? EXIT.ok : EXIT.refused };
                }
                if (action === "uninstall")
                    return {
                        result: hooksUninstall(root(), {
                            client: hookClient(),
                            scope: scope(),
                            write: p.flags.has("--write"),
                            force: p.flags.has("--force"),
                        }),
                    };
                // evaluate: a diagnostic of what the hook would answer for one event; never the hook itself.
                const client = str(p, "--client") ?? "claude-code";
                if (!HOOK_CLIENTS.includes(client))
                    fail("usage", `--client takes ${HOOK_CLIENTS.join(", ")}`);
                const file = str(p, "--event");
                let text;
                try {
                    text = readFileSync(file ? path.resolve(rt.cwd, file) : 0, "utf8");
                }
                catch {
                    return fail("usage", file ? `${file} is not readable` : "no event on stdin");
                }
                const m = mode();
                const t = tddMode();
                const hookOptions = {
                    mode: m,
                    ...t,
                    failClosed: p.flags.has("--fail-closed"),
                    servers: { github: strs(p, "--github-servers"), other: strs(p, "--other-servers") },
                };
                const r = evaluateHookEvent(client, text, hookOptions, rt.cwd);
                return {
                    result: {
                        schema: "comforge-agent-hooks-evaluate/v1",
                        policy: POLICY_VERSION,
                        mode: m,
                        ...t,
                        hookExit: r.exit,
                        effect: r.outcome?.effect ?? (r.exit === 0 ? "not-applicable" : "not-checked"),
                        decision: r.outcome?.decision ?? null,
                        ...(r.stdout ? { hookOutput: JSON.parse(r.stdout) } : {}),
                        ...(r.stderr ? { hookError: r.stderr } : {}),
                    },
                };
            }
            const decisions = ["--keep", "--merge", "--replace"];
            if (p.positional[0] === "skills") {
                const action = p.positional[1] ?? "";
                if (!SKILL_ACTIONS.includes(action) || p.positional.length !== 2)
                    fail("usage", `agent skills <${SKILL_ACTIONS.join("|")}> --client CLIENT`);
                for (const flag of p.flags.keys())
                    if (!GLOBAL_FLAGS.includes(flag) && !["--client", "--write", ...decisions].includes(flag))
                        fail("usage", `${flag} is not an option of agent skills`);
                const client = str(p, "--client");
                if (!AGENT_CLIENTS.includes(client ?? ""))
                    fail("usage", `--client takes ${AGENT_CLIENTS.join(", ")}`);
                return agentSkills(root(), {
                    action: action,
                    client: client,
                    write: p.flags.has("--write"),
                    keep: strs(p, "--keep"),
                    merge: strs(p, "--merge"),
                    replace: strs(p, "--replace"),
                });
            }
            for (const f of decisions)
                if (p.flags.has(f))
                    fail("usage", `${f} belongs to agent skills update`);
            if (p.positional[0] !== "install" || p.positional.length !== 1)
                fail("usage", "agent install --client claude-code|codex|opencode [--mcp] [--hooks [--mode observe|enforce] [--tdd-mode off|observe|enforce] [--fail-closed] [--scope project|local] [--github-servers A,B] [--other-servers C]] [--write] | agent hooks <status|check|evaluate|uninstall> [--client CLIENT]");
            const client = str(p, "--client");
            if (!AGENT_CLIENTS.includes(client ?? ""))
                fail("usage", `--client takes ${AGENT_CLIENTS.join(", ")}`);
            const toolset = str(p, "--toolset");
            if (toolset !== undefined && !MCP_TOOLSETS.includes(toolset))
                fail("usage", "--toolset takes knowledge, investigation, review, execution or maintenance");
            const hooks = p.flags.has("--hooks");
            for (const f of [
                "--mode",
                "--tdd-mode",
                "--fail-closed",
                "--scope",
                "--github-servers",
                "--other-servers",
            ])
                if (!hooks && p.flags.has(f))
                    fail("usage", `${f} belongs to --hooks`);
            const dir = root();
            // Every refusal happens before anything is written: the hook plan first, then the skills.
            const hookPlan = hooks
                ? planHookInstall(dir, {
                    client: client,
                    servers: { github: strs(p, "--github-servers"), other: strs(p, "--other-servers") },
                    scope: scope(),
                    mode: mode("observe"),
                    ...tddMode(),
                    failClosed: p.flags.has("--fail-closed"),
                    force: p.flags.has("--force"),
                })
                : null;
            const plan = agentInstall(dir, {
                client: client,
                write: p.flags.has("--write"),
                force: p.flags.has("--force"),
                mcp: p.flags.has("--mcp"),
                ...(toolset ? { toolset } : {}),
                offline: p.flags.has("--offline"),
            });
            if (hookPlan && p.flags.has("--write"))
                applyHookInstall(dir, hookPlan);
            if (!hookPlan)
                return { result: plan };
            const { text: _text, ...shown } = hookPlan;
            return {
                result: {
                    ...plan,
                    hooks: { ...shown, modeNote: MODE_NOTES[hookPlan.mode] },
                    next: [
                        ...plan.next,
                        ...(p.flags.has("--write")
                            ? [
                                `comforge agent hooks check --client ${client}, then review and commit ${hookPlan.path} like code`,
                                ...hookPlan.activation,
                            ]
                            : []),
                    ],
                },
            };
        }
        case "context":
            if (p.positional[0] === "check")
                return context(rt, { check: true });
            if (p.positional.length > 0)
                fail("usage", "context takes --task TEXT, --initiative ID or the word check");
            if (str(p, "--initiative") !== undefined)
                break;
            if (str(p, "--expand") !== undefined || str(p, "--known") !== undefined)
                fail("usage", "--expand and --known belong to context --initiative");
            {
                const task = str(p, "--task");
                if (!task)
                    return context(rt, {});
                const repo = locateRepository(rt);
                return context(rt, {
                    task,
                    availability: await sessionAvailability(rt, repo.root, repo.commonDir, task),
                });
            }
        case "consumer": {
            const action = p.positional[0];
            if (!CONSUMER_ACTIONS.includes(action ?? ""))
                fail("usage", "consumer <verify|readback|update> ...");
            return consumer(rt, locateRepository(rt).root, {
                action: action,
                positional: p.positional.slice(1),
                rollback: p.flags.has("--rollback"),
                execute: p.flags.has("--execute"),
                write: p.flags.has("--write"),
            });
        }
        case "hygiene":
        case "architecture": {
            const actions = p.command === "hygiene" ? HYGIENE_ACTIONS : ARCHITECTURE_ACTIONS;
            const action = p.positional[0] ?? "";
            if (!actions.includes(action) || p.positional.length > 1)
                fail("usage", `${p.command} <${actions.join("|")}> [--policy PATH] [--graph FILE]`);
            if (p.command === "hygiene" && p.flags.has("--graph") && action === "plan")
                fail("usage", "hygiene plan reads no graph");
            return validation(rt, {
                engine: p.command,
                action,
                policy: str(p, "--policy"),
                graph: str(p, "--graph"),
            });
        }
        case "verification": {
            const action = p.positional[0] ?? "";
            if (!VERIFICATION_ACTIONS.includes(action) ||
                p.positional.length > (action === "build" ? 2 : 1))
                fail("usage", `verification <${VERIFICATION_ACTIONS.join("|")}>`);
            if (action !== "compare" && (p.flags.has("--seed") || p.flags.has("--cases")))
                fail("usage", "--seed and --cases apply to verification compare");
            if (!["check", "compare"].includes(action) && p.flags.has("--scope"))
                fail("usage", `verification ${action} takes no --scope`);
            if (action !== "check" && p.flags.has("--model"))
                fail("usage", "--model applies to verification check");
            if (action !== "build" && (p.flags.has("--archive") || p.flags.has("--out")))
                fail("usage", "--archive and --out apply to verification build");
            // Every one that was named: a gate must not lose a model because the flag was given twice.
            const models = p.lists
                .get("--model")
                ?.flatMap((m) => m.split(","))
                .map((m) => m.trim())
                .filter(Boolean);
            if (models?.length === 0)
                fail("usage", "--model takes one or more model ids, with commas");
            return verification(rt, {
                action: action,
                ...(str(p, "--scope") !== undefined && { scope: str(p, "--scope") }),
                ...(str(p, "--seed") !== undefined && { seed: str(p, "--seed") }),
                ...(str(p, "--cases") !== undefined && { cases: str(p, "--cases") }),
                ...(models && { models }),
                ...(str(p, "--archive") !== undefined && { archive: str(p, "--archive") }),
                ...(str(p, "--out") !== undefined && { out: str(p, "--out") }),
                ...(p.positional[1] !== undefined && { build: p.positional[1] }),
            });
        }
        case "security": {
            const action = p.positional[0] ?? "";
            if (!SECURITY_ACTIONS.includes(action))
                fail("usage", `security <${SECURITY_ACTIONS.join("|")}> [--base REF] [--policy PATH]`);
            const explainQuery = action === "explain" ? p.positional[1] : undefined;
            if (p.positional.length > (action === "explain" ? 2 : 1))
                fail("usage", `security ${action} takes no further arguments`);
            if (action !== "check" &&
                (p.flags.has("--base") || p.flags.has("--head") || p.flags.has("--require-trusted-policy")))
                fail("usage", "--base, --head and --require-trusted-policy apply to security check");
            if (p.flags.has("--head") && !p.flags.has("--base"))
                fail("usage", "--head needs --base");
            return security(rt, {
                action: action,
                ...(explainQuery !== undefined && { query: explainQuery }),
                ...(str(p, "--policy") !== undefined && { policy: str(p, "--policy") }),
                ...(str(p, "--base") !== undefined && { base: str(p, "--base") }),
                ...(str(p, "--head") !== undefined && { head: str(p, "--head") }),
                ...(str(p, "--reason") !== undefined && { reason: str(p, "--reason") }),
                sarif: str(p, "--sarif")?.split(",").filter(Boolean) ?? [],
                requireTrustedPolicy: p.flags.has("--require-trusted-policy"),
            });
        }
        case "dispatch": {
            const action = p.positional[0];
            if (!DISPATCH_ACTIONS.includes(action ?? "") ||
                p.positional.length > 2)
                fail("usage", `dispatch <${DISPATCH_ACTIONS.join("|")}> [JOB]`);
            // A flag that does not apply to the action is refused, never silently ignored.
            const allowed = ["--config", ...DISPATCH_ACTION_FLAGS[action]];
            for (const flag of p.flags.keys())
                if (!GLOBAL_FLAGS.includes(flag) && !allowed.includes(flag))
                    // Issue #181 (10): the write flag of another command names the one this action takes.
                    fail("usage", flag === "--write" && allowed.includes("--execute")
                        ? `dispatch ${action} writes with --execute, not --write`
                        : `${flag} is not an option of dispatch ${action}`, { flag, action });
            const int = (flag) => p.flags.has(flag) ? intArg(str(p, flag), flag) : undefined;
            return dispatch(rt, {
                action: action,
                ...(p.positional[1] !== undefined ? { job: p.positional[1] } : {}),
                ...(str(p, "--config") !== undefined
                    ? { config: path.resolve(rt.cwd, str(p, "--config")) }
                    : {}),
                record: p.flags.has("--record"),
                ...(str(p, "--repository") !== undefined ? { repository: str(p, "--repository") } : {}),
                ...(int("--issue") !== undefined ? { issue: int("--issue") } : {}),
                ...(int("--pr") !== undefined ? { pr: int("--pr") } : {}),
                ...(str(p, "--expect-digest") !== undefined
                    ? { expectDigest: str(p, "--expect-digest") }
                    : {}),
                ...(str(p, "--expect-head") !== undefined ? { expectHead: str(p, "--expect-head") } : {}),
                ...(str(p, "--defer") !== undefined ? { defer: str(p, "--defer") } : {}),
                ...(str(p, "--grant") !== undefined
                    ? { grant: path.resolve(rt.cwd, str(p, "--grant")) }
                    : {}),
                ...(str(p, "--client") !== undefined ? { client: str(p, "--client") } : {}),
                ...(p.flags.has("--probe") ? { probe: true } : {}),
                ...(str(p, "--server") !== undefined ? { server: str(p, "--server") } : {}),
                ...(str(p, "--scope") !== undefined ? { scope: str(p, "--scope") } : {}),
                ...(int("--timeout") !== undefined ? { timeout: int("--timeout") } : {}),
                ...(str(p, "--delivery") !== undefined ? { delivery: str(p, "--delivery") } : {}),
                ...(int("--hours") !== undefined ? { hours: int("--hours") } : {}),
                ...(int("--launches") !== undefined ? { launches: int("--launches") } : {}),
                ...(str(p, "--follow-up") !== undefined ? { followUp: str(p, "--follow-up") } : {}),
                ...(int("--follow-up-rounds") !== undefined
                    ? { followUpRounds: int("--follow-up-rounds") }
                    : {}),
                ...(int("--follow-up-launches") !== undefined
                    ? { followUpLaunches: int("--follow-up-launches") }
                    : {}),
                ...(int("--follow-up-hours") !== undefined
                    ? { followUpHours: int("--follow-up-hours") }
                    : {}),
                ...(str(p, "--follow-up-reviewers") !== undefined
                    ? { followUpReviewers: str(p, "--follow-up-reviewers") }
                    : {}),
                stop: p.flags.has("--stop"),
                resume: p.flags.has("--resume"),
                once: p.flags.has("--once"),
                execute: p.flags.has("--execute"),
                replace: p.flags.has("--replace"),
                ...(str(p, "--request-id") !== undefined ? { requestId: str(p, "--request-id") } : {}),
                ...(str(p, "--text") !== undefined ? { text: str(p, "--text") } : {}),
                scan: p.flags.has("--scan"),
                attended: p.flags.has("--attended"),
                ...(int("--max-cycles") !== undefined ? { maxCycles: int("--max-cycles") } : {}),
                ...(str(p, "--since") !== undefined ? { since: str(p, "--since") } : {}),
                ...(int("--limit") !== undefined ? { limit: int("--limit") } : {}),
                ...(str(p, "--format") !== undefined ? { format: str(p, "--format") } : {}),
                deliver: p.flags.has("--deliver"),
                lifecycle: p.flags.has("--lifecycle"),
                lifecycleRefusals: p.flags.has("--lifecycle-refusals"),
                terminate: p.flags.has("--terminate"),
                confirm: p.flags.has("--confirm"),
                remove: p.flags.has("--remove"),
                ...(str(p, "--register") !== undefined
                    ? { register: path.resolve(rt.cwd, str(p, "--register")) }
                    : {}),
                ...(str(p, "--model") !== undefined ? { model: str(p, "--model") } : {}),
                ...(str(p, "--effort") !== undefined ? { effort: str(p, "--effort") } : {}),
                ...(int("--max-output-tokens") !== undefined
                    ? { maxOutputTokens: int("--max-output-tokens") }
                    : {}),
                ...(int("--max-thinking-tokens") !== undefined
                    ? { maxThinkingTokens: int("--max-thinking-tokens") }
                    : {}),
                offline: p.flags.has("--offline"),
                ...(str(p, "--request") !== undefined
                    ? { request: path.resolve(rt.cwd, str(p, "--request")) }
                    : {}),
                stdin: () => readFileSync(0, "utf8"),
            });
        }
        case "audit": {
            const action = p.positional[0] ?? "";
            if (!AUDIT_ACTIONS.includes(action) || p.positional.length !== 1)
                fail("usage", `audit <${AUDIT_ACTIONS.join("|")}>`);
            const allowed = [...AUDIT_COMMON_FLAGS, ...AUDIT_ACTION_FLAGS[action]];
            for (const flag of p.flags.keys())
                if (!GLOBAL_FLAGS.includes(flag) && !allowed.includes(flag))
                    fail("usage", `${flag} is not an option of audit ${action}`, { flag, action });
            const text = (flag, name) => str(p, flag) !== undefined ? { [name]: str(p, flag) } : {};
            return audit(rt, {
                action: action,
                ...(str(p, "--config") !== undefined
                    ? { config: path.resolve(rt.cwd, str(p, "--config")) }
                    : {}),
                ...text("--repository", "repository"),
                ...(p.flags.has("--scopes") ? { scopes: strs(p, "--scopes") } : {}),
                ...text("--ref", "ref"),
                ...text("--mode", "mode"),
                ...text("--model", "model"),
                ...text("--effort", "effort"),
                ...text("--plan-id", "planId"),
                ...text("--run-id", "runId"),
                ...text("--from", "from"),
                ...text("--to", "to"),
                ...(p.flags.has("--limit") ? { limit: intArg(str(p, "--limit"), "--limit") } : {}),
                ...text("--since", "since"),
                ...text("--format", "format"),
                ...(p.flags.has("--findings") ? { findings: strs(p, "--findings") } : {}),
                ...text("--client", "client"),
                execute: p.flags.has("--execute"),
            });
        }
        case "knowledge": {
            const action = p.positional[0];
            if (!KNOWLEDGE_ACTIONS.includes(action ?? "") ||
                p.positional.length > 2)
                fail("usage", "knowledge <index|search|get|status|bundle> [QUERY]");
            return knowledge(rt, {
                action: action,
                rebuild: p.flags.has("--rebuild"),
                allowStale: p.flags.has("--allow-stale"),
                query: str(p, "--query") ?? p.positional[1],
                ticket: str(p, "--ticket"),
                docType: str(p, "--doc-type"),
                domain: str(p, "--domain"),
                pathPrefix: str(p, "--path-prefix"),
                archive: p.flags.has("--archive"),
                limit: str(p, "--limit"),
                sectionsPerDocument: str(p, "--sections-per-document"),
                path: str(p, "--path"),
                section: str(p, "--section"),
                mode: p.flags.has("--full") ? "full" : "outline",
                maxBytes: str(p, "--max-bytes"),
                known: str(p, "--known"),
                revision: str(p, "--revision"),
                out: str(p, "--out"),
            });
        }
    }
    // The lifecycle commands go through the same services an embedder calls (R10).
    const services = createLifecycleServices({ runtime: rt, repository: locateRepository(rt) });
    const unwrap = async (pending) => {
        const r = await pending;
        if (r.ok)
            return { result: r.value, exit: r.exit };
        if (r.error.code === "internal")
            throw new Error(r.error.message);
        throw new CliError(r.error.code, r.error.message, r.error.detail);
    };
    switch (p.command) {
        case "context": {
            if (str(p, "--task") !== undefined)
                fail("usage", "context takes --task or --initiative, not both");
            const expand = (str(p, "--expand") ?? "").split(",").filter(Boolean);
            const unknown = expand.filter((e) => !BRIEF_EXPANSIONS.includes(e));
            if (unknown.length > 0)
                fail("usage", `--expand takes ${BRIEF_EXPANSIONS.join(", ")}`, { unknown });
            const known = str(p, "--known");
            if (known !== undefined && !/^[0-9a-f]{64}$/.test(known))
                fail("usage", "--known takes the digest of an earlier brief");
            return unwrap(services.brief({
                id: str(p, "--initiative"),
                expand: expand,
                known,
            }));
        }
        case "start":
            return unwrap(services.start({
                id: needOne(p, "initiative id"),
                issue: p.flags.has("--issue") ? intArg(str(p, "--issue"), "--issue") : undefined,
                expectDigest: str(p, "--expect-digest"),
                provision: !p.flags.has("--no-provision"),
                ...(p.flags.has("--reopen") ? { reopen: true } : {}),
                ...(p.flags.has("--tdd") ? { tdd: tddModeArg(str(p, "--tdd")) } : {}),
            }));
        case "adopt":
            return unwrap(services.adopt({
                id: needOne(p, "ticket id"),
                issue: p.flags.has("--issue") ? intArg(str(p, "--issue"), "--issue") : undefined,
                expectDigest: str(p, "--expect-digest"),
                pr: intArg(required(p, "--pr"), "--pr"),
                expectHead: required(p, "--expect-head"),
                provision: !p.flags.has("--no-provision"),
                execute,
            }));
        case "revise":
            return unwrap(services.revise({
                pr: intArg(needOne(p, "pull request number"), "the pull request"),
                reviewedHead: str(p, "--reviewed-head"),
                provision: !p.flags.has("--no-provision"),
            }));
        case "status":
            if (p.positional.length > 1)
                fail("usage", "status takes at most one initiative id");
            return unwrap(services.status({ id: p.positional[0] }));
        case "tdd": {
            const [action, id, ...extra] = p.positional;
            if (!action ||
                !id ||
                extra.length > 0 ||
                !TDD_ACTIONS.includes(action))
                fail("usage", `usage: comforge tdd <${TDD_ACTIONS.join("|")}> <initiative>`);
            // An option is passed only when given, so an action can refuse one it does not read, and
            // a reset can tell omitted (keep) apart from an explicit value (--expect "", --no-allow-missing).
            if (p.flags.has("--allow-missing") && p.flags.has("--no-allow-missing"))
                fail("usage", "--allow-missing and --no-allow-missing contradict each other");
            const has = (flag) => p.flags.has(flag);
            const expect = expectations(p);
            const tristate = (flag, key) => {
                if (!has(flag))
                    return {};
                const v = str(p, flag);
                if (v !== "yes" && v !== "no" && v !== "unknown")
                    fail("usage", `${flag} takes yes, no or unknown`);
                return { [key]: v };
            };
            return unwrap(services.tdd({
                action: action,
                id: id,
                ...(p.flags.has("--criterion") ? { criterion: str(p, "--criterion") } : {}),
                ...(expect !== undefined ? { expect } : {}),
                ...(has("--issue") ? { issue: intArg(str(p, "--issue"), "--issue") } : {}),
                ...(has("--expect-digest") ? { expectDigest: str(p, "--expect-digest") } : {}),
                ...(has("--task-type") ? { taskType: str(p, "--task-type") } : {}),
                ...tristate("--deterministic", "deterministic"),
                ...tristate("--meaningful-red", "meaningfulRed"),
                ...tristate("--mixed-scope", "mixedScope"),
                ...(has("--allow-missing") ? { allowMissing: true } : {}),
                ...(has("--no-allow-missing") ? { allowMissing: false } : {}),
                ...(has("--accept-dirty") ? { acceptDirty: true } : {}),
                ...(has("--no-op") ? { noOp: true } : {}),
                ...(has("--abandon") ? { abandon: true } : {}),
                ...(p.flags.has("--reason") ? { reason: str(p, "--reason") } : {}),
                ...(p.flags.has("--grant") ? { grantFile: str(p, "--grant") } : {}),
            }));
        }
        case "verify":
            return unwrap(services.verify({
                id: needOne(p, "initiative id"),
                commit: str(p, "--commit"),
                with: str(p, "--with")?.split(",").filter(Boolean),
                defer: str(p, "--defer")?.split(",").filter(Boolean),
                keep: p.flags.has("--keep"),
                grant: str(p, "--grant"),
                reason: str(p, "--reason"),
            }));
        case "publish":
            return unwrap(services.publish({
                id: needOne(p, "initiative id"),
                title: required(p, "--title"),
                draft: p.flags.has("--draft"),
                closes: p.flags.has("--closes") ? intArg(str(p, "--closes"), "--closes") : undefined,
                execute,
                grantFile: grantFile(p, rt),
            }));
        case "complete":
            if (p.positional.length > 0)
                fail("usage", "complete takes only --result FILE");
            if (p.flags.has("--template"))
                return completionTemplate(openContext(rt), {
                    issueType: required(p, "--template"),
                    outcome: required(p, "--outcome"),
                });
            if (p.flags.has("--status"))
                return completionStatus(openContext(rt), {
                    issue: intArg(required(p, "--status"), "--status"),
                });
            return unwrap(services.complete({
                raw: readResultFile(path.resolve(rt.cwd, required(p, "--result"))),
                execute,
                grantFile: grantFile(p, rt),
            }));
        case "deliver":
            return unwrap(services.deliver({
                id: needOne(p, "initiative id"),
                title: required(p, "--title"),
                raw: readResultFile(path.resolve(rt.cwd, required(p, "--result"))),
                withoutPullRequest: p.flags.has("--no-pr"),
                draft: p.flags.has("--draft"),
                closes: p.flags.has("--closes") ? intArg(str(p, "--closes"), "--closes") : undefined,
                execute,
                grantFile: grantFile(p, rt),
            }));
        case "grant":
            return grant(openContext(rt), p);
        case "spec": {
            if (p.positional[0] === "adopt" && p.positional.length === 2)
                return unwrap(services.adoptSpecification({
                    ticket: p.positional[1],
                    issue: intArg(required(p, "--issue"), "--issue"),
                    ...(p.flags.has("--expect-content-digest")
                        ? { expectContentDigest: str(p, "--expect-content-digest") }
                        : {}),
                    execute,
                    grantFile: grantFile(p, rt),
                }));
            if (p.positional[0] !== "publish" || p.positional.length !== 2)
                fail("usage", "spec publish <TICKET> --title T --body-file FILE | spec adopt <TICKET> --issue N");
            return unwrap(services.publishSpecification({
                ticket: p.positional[1],
                title: required(p, "--title"),
                body: readText(path.resolve(rt.cwd, required(p, "--body-file"))),
                ...(p.flags.has("--issue") ? { issue: intArg(str(p, "--issue"), "--issue") } : {}),
                ...(p.flags.has("--key") ? { idempotencyKey: str(p, "--key") } : {}),
                execute,
                grantFile: grantFile(p, rt),
            }));
        }
        case "review": {
            if (p.positional[0] === "list" && p.positional.length === 2)
                return unwrap(services.advisoryReviews({ pr: intArg(p.positional[1], "the pull request") }));
            if (p.positional[0] === "get" && p.positional.length === 3) {
                const which = p.positional[2];
                return unwrap(services.advisoryReviews({
                    pr: intArg(p.positional[1], "the pull request"),
                    select: which === "latest" ? "latest" : intArg(which, "the review comment id"),
                }));
            }
            if (p.positional[0] !== "publish" || p.positional.length !== 1)
                fail("usage", "review publish --review-file FILE | review list <PR> | review get <PR> latest|<COMMENT>");
            let review;
            try {
                review = JSON.parse(readText(path.resolve(rt.cwd, required(p, "--review-file"))));
            }
            catch (error) {
                if (error instanceof CliError)
                    throw error;
                fail("usage", "--review-file must be a JSON file");
            }
            return unwrap(services.publishReview({ review, execute, grantFile: grantFile(p, rt) }));
        }
        case "comments":
            return unwrap(services.issueComments({ issue: intArg(needOne(p, "issue number"), "the issue") }));
        case "prs": {
            const state = str(p, "--state") ?? "open";
            if (!["open", "closed", "all"].includes(state))
                fail("usage", "--state is open, closed or all");
            return unwrap(services.pullRequests({ state: state }));
        }
        case "artifacts": {
            const action = p.positional[0] ?? "";
            if (!ARTIFACT_ACTIONS.includes(action))
                fail("usage", `artifacts <${ARTIFACT_ACTIONS.join("|")}> (--issue N | --pr N) [FILE|DIR|ID...]`);
            return artifacts(rt, {
                action: action,
                args: p.positional.slice(1),
                ...(p.flags.has("--issue") && { issue: intArg(str(p, "--issue"), "--issue") }),
                ...(p.flags.has("--pr") && { pr: intArg(str(p, "--pr"), "--pr") }),
                purpose: str(p, "--purpose"),
                commit: str(p, "--commit"),
                note: str(p, "--note"),
                expires: str(p, "--expires"),
                supersedes: str(p, "--supersedes"),
                native: !p.flags.has("--no-native"),
                deletable: p.flags.has("--deletable"),
                audience: str(p, "--audience"),
                dir: str(p, "--dir"),
                output: str(p, "--output"),
                includeUnmanaged: p.flags.has("--include-unmanaged"),
                ...(p.flags.has("--grant") && { grantFile: str(p, "--grant") }),
                execute,
            });
        }
        case "artifact":
            if (p.positional.length !== 2)
                fail("usage", "artifact <COMMIT> <PATH>");
            return unwrap(services.artifact({ commit: p.positional[0], path: p.positional[1] }));
        case "report": {
            const action = p.positional[0];
            if (!REPORT_ACTIONS.includes(action ?? "") || p.positional.length > 2)
                fail("usage", "report <observe|generate|manifest|verify> [INITIATIVE]");
            return unwrap(services.report({
                action: action,
                id: p.positional[1],
                type: str(p, "--type"),
                title: str(p, "--title"),
                report: str(p, "--report"),
                dir: str(p, "--dir"),
                manifest: str(p, "--manifest"),
                commit: str(p, "--commit"),
            }));
        }
        case "recover":
            return unwrap(services.recover({
                id: needOne(p, "initiative id"),
                execute,
                grantFile: grantFile(p, rt),
                abandon: p.flags.has("--abandon"),
            }));
        case "migrate":
            if (p.positional.length > 0)
                fail("usage", "migrate takes only --execute and --rollback");
            return unwrap(services.migrate({
                execute,
                rollback: p.flags.has("--rollback"),
                waitSeconds: p.flags.has("--wait") ? intArg(str(p, "--wait"), "--wait") : undefined,
            }));
        case "cleanup":
            return unwrap(services.cleanup({
                target: needOne(p, "pull request number or initiative id"),
                execute,
                allowMissingCompletion: p.flags.has("--allow-missing-completion"),
                grantFile: grantFile(p, rt),
            }));
    }
    return fail("usage", `unknown command ${p.command}`);
}
function grant(ctx, p) {
    const [sub, id] = p.positional;
    if (sub === "template" && id && p.positional.length === 2)
        return grantCommand.template(ctx, {
            id,
            hours: p.flags.has("--hours") ? intArg(str(p, "--hours"), "--hours") : 24,
            command: str(p, "--command"),
        });
    if (sub === "sign" && p.positional.length === 2 && id)
        return grantCommand.sign(ctx, {
            id,
            grantFile: path.resolve(ctx.rt.cwd, required(p, "--grant")),
            keyFile: path.resolve(ctx.rt.cwd, required(p, "--key")),
        });
    return fail("usage", "grant template <ID> [--hours N] [--command cleanup] | grant sign <ID|-> --grant FILE --key FILE");
}
/** A text input file (a specification body, a review), bounded. */
function readText(file) {
    let text;
    try {
        text = readFileSync(file, "utf8");
    }
    catch {
        return fail("usage", `${file} is not a readable file`);
    }
    if (text.length > 200_000)
        fail("usage", `${file} is larger than 200000 characters`);
    return text;
}
/** Human rendering: the result's scalar fields, one per line; nested values as compact JSON. */
export function renderHuman(command, result) {
    if (command === "hygiene" || command === "architecture")
        return renderValidation(command, result);
    if (command === "verification")
        return renderVerification(result);
    if (command === "security")
        return renderSecurity(result);
    if (command === "dispatch")
        return renderDispatch(result);
    if (command === "audit")
        return renderAudit(result);
    if (command === "onboarding")
        return renderOnboarding(result);
    const lines = [`comforge ${command}`];
    for (const [key, value] of Object.entries(result)) {
        if (value === undefined)
            continue;
        lines.push(`  ${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`);
    }
    return `${lines.join("\n")}\n`;
}
/** Runs one invocation; returns the exit status. Never throws. */
export async function main(argv, rt = defaultRuntime(), io = { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) }) {
    let parsed;
    try {
        parsed = parseArgs(argv);
    }
    catch (error) {
        io.err(stableJson(errorJson(error)));
        return exitOf(error);
    }
    if (parsed.flags.has("--version")) {
        io.out(`${PACKAGE_VERSION}\n`);
        return EXIT.ok;
    }
    if (parsed.flags.has("--help") || parsed.command === "help" || parsed.command === "") {
        io.out(help(parsed.command === "help" ? parsed.positional[0] : parsed.command));
        return parsed.command === "" && !parsed.flags.has("--help") ? EXIT.usage : EXIT.ok;
    }
    // --agent: what an agent should pass. Exactly --json --compact, and the error on stderr on one
    // line too. Same content, same exit statuses; it selects a representation, never a behaviour.
    const agent = parsed.flags.has("--agent");
    const cwd = parsed.flags.get("--cwd");
    const runtime = typeof cwd === "string" ? { ...rt, cwd: path.resolve(rt.cwd, cwd) } : rt;
    try {
        if (process.platform === "win32")
            fail("unsupported-platform", "comforge does not support Windows");
        const { result, exit = EXIT.ok } = await runCommand(parsed, runtime);
        // Opt-in context modes; the default JSON contract is unchanged.
        const shown = parsed.flags.has("--summary") ? summarize(result) : result;
        io.out(agent || parsed.flags.has("--json")
            ? agent || parsed.flags.has("--compact")
                ? visible(compactJson(shown))
                : visible(stableJson(shown))
            : renderHuman(parsed.command, shown));
        return exit;
    }
    catch (error) {
        // --agent: the same error object on one line. Without it the error keeps its indented form.
        io.err(visible((agent ? compactJson : stableJson)(errorJson(error))));
        return error instanceof CliError ? error.exit : EXIT.failed;
    }
}
/** The same JSON, with control and direction characters escaped: a terminal acts on them, a reader sees nothing. */
const visible = (json) => json.replace(/[\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const invoked = (() => {
    try {
        return (process.argv[1] !== undefined &&
            realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)));
    }
    catch {
        return false;
    }
})();
if (invoked)
    process.exitCode = await main(process.argv.slice(2));
/**
 * `tdd begin`/`reset` expectations. `--expect A,B` is the comma-separated list it always was
 * (empty items dropped; `--expect ""` is an explicit empty list). `--expect-test ID`, repeatable,
 * is one full identity each, verbatim: a test title with commas is never split. Both may be
 * given; the comma list comes first. Omitted entirely: undefined (a reset keeps its values).
 */
function expectations(p) {
    const literal = p.lists.get("--expect-test") ?? [];
    for (const id of literal)
        if (id.trim().length === 0 || id.length > 300)
            fail("usage", "--expect-test takes one test identity of 1-300 characters");
    if (!p.flags.has("--expect") && literal.length === 0)
        return undefined;
    const legacy = p.flags.has("--expect")
        ? (str(p, "--expect") ?? "").split(",").filter(Boolean)
        : [];
    return [...legacy, ...literal];
}
function tddModeArg(value) {
    if (!value || !TDD_MODES.includes(value))
        fail("usage", `--tdd takes one of ${TDD_MODES.join(", ")}`);
    return value;
}
