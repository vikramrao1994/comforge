/**
 * Advisory TDD recommendations: which mode (off, observe, enforce) suits a task, from the
 * repository's own trusted rules, the facts Comforge can check itself, and the task's declared
 * classification. Pure and deterministic: no I/O, no clock, no model, no keyword inference. A
 * recommendation is advice. It activates nothing, never lowers a trusted or pinned mode, and is
 * never evidence of RED: only `comforge tdd red` proves that.
 *
 * Inputs are kept apart by provenance:
 * - verified: read by Comforge from the trusted base (the policy, its runner, the
 *   recommendation rules) or from local state (a pinned initiative);
 * - declared: the classification an owner or agent supplied. It is untrusted evidence. It is
 *   validated (closed vocabularies, a task-type id format) and never echoed as free text.
 */
import { createHash } from "node:crypto";
import { canonical } from "../json.js";
export const RECOMMENDATION_SCHEMA = "comforge-tdd-recommendation/v1";
/** A declared fact: `unknown` is a declaration of ignorance, as is omitting it. */
export const TRISTATE = ["yes", "no", "unknown"];
/** A task type id: a short lowercase slug, so declared metadata cannot carry prose. */
export const TASK_TYPE = /^[a-z][a-z0-9-]{0,39}$/;
/**
 * Stable reason codes. A code is never renamed or reused; new ones may be added.
 */
export const RECOMMENDATION_REASONS = {
    "recommendation-disabled": "the trusted configuration enables no recommendation",
    "rule-matched": "a trusted rule matched the declared classification",
    "no-rule-matched": "no trusted rule matched; the configured fallback applies",
    "task-type-missing": "no task type was declared",
    "task-type-unknown": "the declared task type is not one the repository lists",
    "classification-incomplete": "a fact that enforce depends on was not declared",
    "classification-contradictory": "the declared facts contradict each other (a meaningful RED for non-deterministic behaviour)",
    "not-deterministic": "the behaviour is not declared deterministic; enforce is not advised",
    "red-not-meaningful": "no meaningful failing test is declared feasible; enforce is not advised",
    "mixed-scope": "the task mixes testable and untestable work; enforce would gate all of it, and no criterion-level exemption exists",
    "runner-missing": "the trusted policy configures no test runner; no TDD mode can run",
    "runner-unstructured": "the configured runner reports no structured results; RED cannot be classified, so enforce is not advised",
    "policy-unusable": "the trusted TDD policy cannot run in the advised mode",
    "floor-trusted-mode": "the trusted workflow.tdd.mode is higher; advice never lowers it",
    "floor-pinned-initiative": "the initiative is already pinned to a higher mode; advice never lowers it",
};
const RANK = { off: 0, observe: 1, enforce: 2 };
const max = (a, b) => (RANK[a] >= RANK[b] ? a : b);
const STRUCTURED_KINDS = new Set(["bun", "vitest", "go", "pytest"]);
export const rulesDigest = (config) => `sha256:${createHash("sha256").update(canonical(config)).digest("hex")}`;
/** Problems with a declared classification as a whole; any one refuses the request (usage). */
export function classificationProblems(c) {
    const problems = [];
    if (c.taskType !== undefined && !TASK_TYPE.test(c.taskType))
        problems.push("a task type is 1-40 of a-z 0-9 - and starts with a letter");
    for (const k of ["deterministic", "meaningfulRed", "mixedScope"]) {
        const v = c[k];
        if (v !== undefined && !TRISTATE.includes(v))
            problems.push(`${k} is one of ${TRISTATE.join(", ")}`);
    }
    return problems;
}
const ruleMatches = (rule, c) => (rule.when.taskTypes === undefined ||
    (c.taskType !== null && rule.when.taskTypes.includes(c.taskType))) &&
    (rule.when.deterministic === undefined || rule.when.deterministic.includes(c.deterministic)) &&
    (rule.when.meaningfulRed === undefined || rule.when.meaningfulRed.includes(c.meaningfulRed)) &&
    (rule.when.mixedScope === undefined || rule.when.mixedScope.includes(c.mixedScope));
/**
 * The recommendation. Order, documented and tested:
 * 1. disabled: no advice (the floor is still reported);
 * 2. the first trusted rule whose conditions all hold, else the fallback;
 * 3. Comforge's own constraints, which only lower the advice: enforce needs a structured runner
 *    and declared deterministic behaviour, a feasible meaningful RED, no mixed scope and no
 *    contradiction (else observe); any TDD mode needs a usable policy (else off);
 * 4. the floor, which only raises it: the trusted mode, then an initiative's pinned mode.
 */
export function recommend(ticket, config, declared, facts) {
    const c = {
        taskType: declared.taskType ?? null,
        deterministic: declared.deterministic ?? "unknown",
        meaningfulRed: declared.meaningfulRed ?? "unknown",
        mixedScope: declared.mixedScope ?? "unknown",
    };
    const runner = facts.policy.runner;
    const structured = runner !== null && STRUCTURED_KINDS.has(runner.kind);
    const floor = max(facts.trustedMode, facts.initiative?.pinnedMode ?? "off");
    const reasons = [];
    const rationale = [];
    const missing = [];
    const constraints = [
        "advisory only: nothing is started, pinned, activated or authorized",
        "a recommendation is not evidence: RED and GREEN are proven only by comforge tdd red and green",
    ];
    if (runner)
        constraints.push(`the ${runner.kind} runner is configured but was not run: its availability is unverified`);
    const enabled = config?.enabled === true;
    let rule = null;
    let advised = null;
    if (!enabled || !config) {
        reasons.push("recommendation-disabled");
        rationale.push("No recommendation: workflow.tddRecommendation is absent or disabled in the trusted configuration.");
    }
    else {
        if (c.taskType === null) {
            reasons.push("task-type-missing");
            missing.push("taskType");
        }
        else if (!config.taskTypes.includes(c.taskType)) {
            reasons.push("task-type-unknown");
            missing.push(`taskType (one of: ${config.taskTypes.join(", ") || "none listed"})`);
        }
        const known = c.taskType !== null && config.taskTypes.includes(c.taskType);
        const matched = config.rules.find((r) => ruleMatches(r, { ...c, taskType: known ? c.taskType : null }));
        if (matched) {
            rule = matched.id;
            advised = matched.recommend;
            reasons.push("rule-matched");
            rationale.push(`Trusted rule ${matched.id} matched and advises ${matched.recommend}.`);
        }
        else {
            advised = config.fallback;
            reasons.push("no-rule-matched");
            rationale.push(`No trusted rule matched; the fallback advises ${config.fallback}.`);
        }
        // Comforge's constraints: they lower the advice, never raise it.
        if (advised === "enforce") {
            const lower = [];
            const undeclared = ["deterministic", "meaningfulRed", "mixedScope"].filter((k) => c[k] === "unknown");
            if (undeclared.length > 0) {
                missing.push(...undeclared);
                lower.push("classification-incomplete");
            }
            if (c.deterministic === "no")
                lower.push("not-deterministic");
            if (c.meaningfulRed === "no")
                lower.push("red-not-meaningful");
            if (c.mixedScope === "yes")
                lower.push("mixed-scope");
            if (!structured && runner)
                lower.push("runner-unstructured");
            if (lower.length > 0) {
                advised = "observe";
                reasons.push(...lower);
                rationale.push(`Enforce lowered to observe: ${lower.map((r) => RECOMMENDATION_REASONS[r]).join("; ")}.`);
            }
        }
        if (c.meaningfulRed === "yes" && c.deterministic === "no") {
            reasons.push("classification-contradictory");
            if (advised === "enforce")
                advised = "observe";
            rationale.push("The declaration is contradictory: a meaningful RED was declared for non-deterministic behaviour.");
        }
        if (advised !== "off" && !runner) {
            reasons.push("runner-missing");
            rationale.push("No TDD mode can run: the trusted policy configures no test runner.");
            advised = "off";
        }
        else if (advised !== "off" && facts.problems[advised].length > 0) {
            const lowered = advised === "enforce" && facts.problems.observe.length === 0 ? "observe" : "off";
            reasons.push("policy-unusable");
            rationale.push(`The trusted policy cannot run in ${advised}: ${facts.problems[advised][0]}; advice lowered to ${lowered}.`);
            advised = lowered;
        }
    }
    const floorSource = facts.initiative && RANK[facts.initiative.pinnedMode] > RANK[facts.trustedMode]
        ? "pinned-initiative"
        : "trusted-mode";
    let recommended = advised;
    if (advised !== null && RANK[floor] > RANK[advised]) {
        recommended = floor;
        if (floorSource === "pinned-initiative" && facts.initiative) {
            reasons.push("floor-pinned-initiative");
            rationale.push(`${facts.initiative.id} is already pinned to ${facts.initiative.pinnedMode}; the advice (${advised}) does not lower it.`);
        }
        else {
            reasons.push("floor-trusted-mode");
            rationale.push(`The trusted workflow.tdd.mode is ${facts.trustedMode}; the advice (${advised}) does not lower it.`);
        }
    }
    if (facts.initiative)
        constraints.push(`${facts.initiative.id} is already started: its pinned mode (${facts.initiative.pinnedMode}) is final for this attempt`);
    return {
        schema: RECOMMENDATION_SCHEMA,
        ticket,
        authority: "advisory",
        policyActivated: false,
        enabled,
        recommendedMode: recommended,
        advisedMode: advised,
        floor: { mode: floor, source: floorSource },
        rule,
        reasons: [...new Set(reasons)],
        rationale,
        missing: [...new Set(missing)],
        constraints,
        inputs: {
            declared: { provenance: "declared", ...c },
            verified: {
                provenance: "verified",
                base: facts.base,
                configDigest: facts.configDigest,
                trustedMode: facts.trustedMode,
                runner: {
                    configured: runner !== null,
                    kind: runner?.kind ?? null,
                    structured,
                    availability: "unverified",
                },
                initiative: facts.initiative,
                specification: facts.specification,
                rulesDigest: config ? rulesDigest(config) : null,
            },
        },
        next: nextStep(ticket, recommended, facts),
    };
}
function nextStep(ticket, mode, facts) {
    if (facts.initiative)
        return `comforge tdd status ${facts.initiative.id}: the started initiative keeps its pinned mode`;
    const spec = facts.specification
        ? ` --issue ${facts.specification.issueNumber} --expect-digest ${facts.specification.digest}`
        : "";
    if (mode === null)
        return `the owner decides: comforge start ${ticket}${spec} [--tdd observe|enforce]`;
    const tdd = mode === "off" || mode === facts.trustedMode ? "" : ` --tdd ${mode}`;
    return `if the owner agrees: comforge start ${ticket}${spec}${tdd}`;
}
