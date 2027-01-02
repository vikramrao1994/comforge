/**
 * What can happen next with a setup, from here: which places this session can write, one status, one
 * next action with its exact arguments, and a receipt another session can carry on from. Pure: the
 * facts come in from `commands/onboarding.ts`.
 *
 * None of it is part of what is reviewed. It depends on who asks (a coding agent's sandbox, a terminal), so
 * it stands beside the plan and outside its digest, and `apply` never reads it.
 */
import { z } from "zod";
import { ChoicesSchema, PLAN_CAPABILITIES, } from "./onboardingPlan.js";
export const CONTINUATION_SCHEMA = "comforge-onboarding-continuation/v1";
// --- who is asking --------------------------------------------------------------------------------
export const SESSION_HOSTS = ["codex", "claude-code", "opencode"];
/** By the names of variables the agents set for their commands. No value of a secret is looked at. */
export function sessionOf(env) {
    // Codex first: it can be started from inside another agent, and its sandbox is the one that holds.
    const codex = env.CODEX_SANDBOX !== undefined || env.CODEX_SANDBOX_NETWORK_DISABLED !== undefined;
    const host = codex ? "codex" : env.OPENCODE ? "opencode" : env.CLAUDECODE ? "claude-code" : null;
    return {
        host,
        sandbox: codex ? "restricted" : "unknown",
        authority: host ? "harness" : "local",
    };
}
/** What Codex keeps read-only inside a writable checkout, also where it does not exist yet. */
const CODEX_PROTECTS = [".git", ".agents", ".codex"];
export const protectedBy = (session, rel) => session.host === "codex" && CODEX_PROTECTS.includes(rel.split("/")[0]);
// --- status ---------------------------------------------------------------------------------------
export const SETUP_STATUSES = [
    "ready-read-only",
    "plan-ready",
    "awaiting-owner-decision",
    "ready-to-apply-local",
    "assisted-required",
    "applied-local-draft",
    "awaiting-trusted-baseline",
    "awaiting-authorization",
    "ready-governed",
    "stale",
    "conflict",
    "unavailable",
    "refused",
];
/** Doctor's own state in these words: a projection, never a second opinion. */
export const statusOfState = (state) => ({
    uninitialized: "unavailable",
    "local-plan": "applied-local-draft",
    "awaiting-trusted-baseline": "awaiting-trusted-baseline",
    "awaiting-owner-authorization": "awaiting-authorization",
    "ready-read-only": "ready-read-only",
    "ready-governed": "ready-governed",
})[state];
/** Questions without whose answer the plan is not the one the developer wants. */
const DECIDES = new Set(["agents", "base-differs", "interrupted-apply"]);
export function planStatus(plan, places, state) {
    const undecided = plan.unresolved.some((u) => DECIDES.has(u.id)) ||
        plan.operations.some((o) => o.reasonCode === "BASE_BRANCH_UNKNOWN");
    if (undecided)
        return "awaiting-owner-decision";
    if (!plan.operations.some((o) => o.kind === "add"))
        return statusOfState(state);
    if (places.some((p) => p.status === "protected"))
        return "assisted-required";
    if (places.some((p) => p.status === "unknown"))
        return "plan-ready";
    return "ready-to-apply-local";
}
// --- the next action ------------------------------------------------------------------------------
/** For a POSIX shell. Everything that is not plainly safe is quoted; nothing is ever evaluated here. */
export const shellWord = (word) => /^[A-Za-z0-9_./:=@%+,-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
export const action = (a) => ({
    ...a,
    command: a.argv ? a.argv.map(shellWord).join(" ") : null,
});
/** The flags that make the same plan again. Every value is from a closed set or a checked name. */
export function choiceArgs(c) {
    return [
        "--profile",
        c.profile,
        ...(c.profile === "custom" ? ["--capabilities", c.capabilities.join(",")] : []),
        // An empty list is said too: left out, the receiving side would look for agents again.
        "--agents",
        c.agents.join(",") || "none",
        ...(c.languages.length ? ["--language", c.languages.join(",")] : []),
        ...(c.baseBranch && c.baseBranchSource === "owner" ? ["--base-branch", c.baseBranch] : []),
        ...(c.baseBranchSource === "remote" ? ["--ask-remote"] : []),
    ];
}
export const applyArgs = (program, plan) => [
    ...program,
    "onboarding",
    "apply",
    ...choiceArgs(plan.choices),
    "--expect-digest",
    plan.planDigest,
    "--execute",
];
const CHECK_THEN = "comforge onboarding inspect: read what is there now. Then a first quick audit, which reads the last commit";
export function planNext(status, plan, places, program) {
    const agreed = `the developer read this plan and agreed to it (digest ${plan.planDigest.slice(0, 12)})`;
    const argv = applyArgs(program, plan);
    switch (status) {
        case "awaiting-owner-decision": {
            const open = plan.unresolved.find((u) => DECIDES.has(u.id)) ??
                plan.unresolved.find((u) => u.id === "base-branch");
            return action({
                id: "answer",
                by: "owner",
                after: null,
                what: `${open?.question ?? "a question of the plan is open"} ${open?.action ?? ""}`.trim(),
                argv: null,
                followedBy: "make the plan again with the answer",
            });
        }
        case "assisted-required":
            return action({
                id: "apply-in-own-terminal",
                by: "developer",
                after: null,
                what: `This session cannot write ${places
                    .filter((p) => p.status === "protected")
                    .map((p) => p.path)
                    .join(", ")}. Show the plan and this command together, and end your turn: the developer who agrees runs it in a terminal of their own, in this checkout. Do not look for another way.`,
                argv,
                followedBy: CHECK_THEN,
            });
        case "plan-ready":
        case "ready-to-apply-local":
            return action({
                id: "apply",
                by: "agent",
                after: agreed,
                what: "Show the plan and ask. After a yes to this plan, run the command: the yes is the approval, and there is no second question.",
                argv,
                followedBy: CHECK_THEN,
            });
        default:
            return action({
                id: "doctor",
                by: "agent",
                after: null,
                what: status === "unavailable"
                    ? "Nothing can be written yet: the plan's suggestions say what is missing."
                    : "Nothing is left to write. Doctor names what the setup still waits for.",
                argv: [...program, "doctor"],
                followedBy: null,
            });
    }
}
// --- the receipt ----------------------------------------------------------------------------------
/**
 * What another session needs to carry on, and nothing else: no file content, no path of this computer, no
 * chat. It proves nothing and grants nothing. The receiver takes the choices from it, makes the plan
 * again from its own checkout, and compares.
 */
export const ContinuationSchema = z
    .object({
    schema: z.literal(CONTINUATION_SCHEMA),
    repository: z
        .object({
        stableId: z.string().max(300),
        checkoutIdentity: z.string().regex(/^[0-9a-f]{64}$/),
        head: z
            .string()
            .regex(/^[0-9a-f]{40,64}$/)
            .nullable(),
    })
        .strict(),
    generator: z.object({ cli: z.string().max(40), validation: z.string().max(40) }).strict(),
    planDigest: z.string().regex(/^[0-9a-f]{64}$/),
    choices: ChoicesSchema,
    /** What was already answered when it was made; a yes to the plan is never among it. */
    answered: z.array(z.enum(["profile", "agents", "base-branch"])).max(3),
    open: z.array(z.string().max(80)).max(20),
    /** The files that plan writes, and the ones it leaves to the owner. */
    scope: z.array(z.string().max(400)).max(200),
    conflicts: z.array(z.string().max(400)).max(200),
    capabilities: z.array(z.enum(PLAN_CAPABILITIES)),
    status: z.enum(SETUP_STATUSES),
    authorization: z.literal("none: a receipt is not an approval"),
})
    .strict();
const paths = (plan, kind) => plan.operations.filter((o) => o.kind === kind).map((o) => o.path);
export const continuationOf = (plan, status) => ({
    schema: CONTINUATION_SCHEMA,
    repository: {
        stableId: plan.repository.stableId,
        checkoutIdentity: plan.repository.checkoutIdentity,
        head: plan.repository.head,
    },
    generator: plan.generator,
    planDigest: plan.planDigest,
    choices: plan.choices,
    answered: [
        "profile",
        ...(plan.choices.agents.length || plan.choices.noAgents ? ["agents"] : []),
        ...(plan.choices.baseBranch ? ["base-branch"] : []),
    ],
    open: plan.unresolved.map((u) => u.id),
    scope: paths(plan, "add"),
    conflicts: paths(plan, "conflict"),
    capabilities: plan.capabilities,
    status,
    authorization: "none: a receipt is not an approval",
});
