/**
 * Reads what `comforge verification check --scope consumer --json` wrote, from a file that somebody else has.
 * As with the built-in models, nothing is run and nothing is believed: a file that contradicts itself is
 * refused, and one that does not is still only a claim.
 */
import { z } from "zod";
import { contradicts, guardHolds, MODEL_PROVED, MODEL_REASONS_OF, MODEL_RUN_SCHEMA, ModelReportSchema, modelInputDigest, modelRunOutcome, } from "./modelEngine.js";
import { modelDigest, modelProblem, REDUNDANT } from "./models.js";
import { firstIssue } from "./wire.js";
export const ModelRunSchema = z
    .object({
    schema: z.literal(MODEL_RUN_SCHEMA),
    action: z.literal("check"),
    scope: z.literal("consumer"),
    state: z.literal("completed"),
    head: z.string().regex(/^[0-9a-f]{40}$/),
    outcome: z.enum(["proved", "counterexample", "disagreement", "incomplete"]),
    /** Always true: it approves nothing. */
    advisory: z.literal(true),
    /** The models that the repository describes and that this run was not asked about. */
    notAsked: z.array(z.string().max(80)).max(1024),
    results: z.array(ModelReportSchema).min(1).max(1024),
})
    .strict();
/** What of a guard's result cannot be. */
function guardContradiction(g, invariants, maxStates) {
    if (g.ok !== guardHolds(g.expected, g))
        return "a guard is judged wrongly";
    if (g.property !== null && !invariants.includes(g.property))
        return "a guard breaks an unknown invariant";
    if (g.outcome === "proved" || g.outcome === "counterexample") {
        const whole = g.reason === null && g.states > 0 && g.states <= maxStates && g.steps < g.states;
        const fits = g.outcome === "proved" ? g.property === null && g.steps === 0 : g.property !== null;
        return whole && fits ? null : "a guard's outcome and its numbers disagree";
    }
    const why = g.reason !== null && MODEL_REASONS_OF[g.outcome]?.includes(g.reason);
    return why && g.property === null && g.steps === 0
        ? null
        : "a guard has an outcome without its reason";
}
/** What of a report cannot be, whoever wrote it. */
function contradiction(r) {
    const { repository, head, namespace, model, engine, sourceDigest, limits } = r;
    if (r.modelDigest !== modelDigest(model))
        return "its model is not the one of its digest";
    const question = { repository, head, namespace, model, engine, sourceDigest, limits };
    if (r.inputDigest !== modelInputDigest(question))
        return "its question is not the one of its digest";
    const wrong = modelProblem(namespace, model);
    if (wrong)
        return wrong;
    const ran = engine.sha256 && engine.compiler && engine.containment && sourceDigest;
    if (r.states > 0 && !ran)
        return "it has states and no engine";
    if (r.depth > r.states || Math.max(r.allowed, r.refused) > r.states)
        return "its numbers do not fit each other";
    if (r.outcome === "counterexample") {
        const broken = r.property !== null && model.invariants.includes(r.property);
        const seen = r.states > 0 && r.states <= limits.maxStates && r.witness.length <= r.states;
        return broken &&
            seen &&
            r.witness.length > 0 &&
            r.reason === null &&
            !r.complete &&
            !r.guards.length
            ? null
            : "a counterexample is not one";
    }
    if (r.witness.length > 0 || r.property !== null)
        return "it has a way to a fault and names none";
    if (!r.complete) {
        if (r.guards.length > 0)
            return "its guards do not fit its walk";
        if (r.reason === null || !MODEL_REASONS_OF[r.outcome]?.includes(r.reason))
            return "it calls something proved that is not";
        if (r.reason === "guard-not-noticed" || r.reason === "guard-unresolved")
            return "its reason is about guards that it does not have";
        const answered = ["state-limit", "empty-subject", "no-verdict"].includes(r.reason);
        const unasked = ["engine-missing", "engine-stale", "not-permitted", "not-contained"].includes(r.reason);
        if ((answered && !ran) || (unasked && (r.states > 0 || engine.containment !== null)))
            return "its reason and its engine disagree";
        return null;
    }
    // Only a model that was walked to its end is asked about without its guards.
    const named = new Set(r.guards.map((g) => g.name));
    if (named.size !== r.guards.length ||
        named.size !== Object.keys(model.guards).length ||
        r.guards.some((g) => model.guards[g.name] !== g.expected))
        return "its guards are not those of the model";
    for (const g of r.guards) {
        const bad = guardContradiction(g, model.invariants, limits.maxStates);
        if (bad)
            return bad;
    }
    if (!ran || r.states === 0 || r.states > limits.maxStates || !r.allowed || !r.refused)
        return "its walk is not one that proves anything";
    const bad = r.guards.filter((g) => !g.ok);
    const expected = bad.some(contradicts)
        ? "guard-not-noticed"
        : bad.length
            ? "guard-unresolved"
            : null;
    return r.reason === expected &&
        r.outcome === (expected ? "inconclusive" : "proved") &&
        (expected !== null || r.detail === MODEL_PROVED)
        ? null
        : "its outcome is not the one of its guards";
}
/** `raw`: the parsed file. */
export function readModelRun(raw) {
    const no = (why) => ({ ok: false, why });
    const { state, action } = (raw ?? {});
    if (action === "check" &&
        typeof state === "string" &&
        /^[a-z-]{1,40}$/.test(state) &&
        state !== "completed")
        return no(`nothing was asked in that run: ${state}`);
    const read = ModelRunSchema.safeParse(raw);
    if (!read.success)
        return no(`it does not have the form of a model report: ${firstIssue(read.error)}`);
    const run = read.data;
    const [first] = run.results;
    if (run.results.some((r) => r.head !== run.head || r.repository !== first?.repository))
        return no("its answers are about different commits or repositories");
    const ids = run.results.map((r) => r.model.id);
    if (new Set([...ids, ...run.notAsked]).size !== ids.length + run.notAsked.length)
        return no("it answers a question twice");
    const programs = new Map();
    for (const r of run.results) {
        const key = `${r.engine.id} ${r.sourceDigest}`;
        // One that the owner does not let answer has no program.
        if (r.engine.sha256 !== null) {
            if ((programs.get(key) ?? r.engine.sha256) !== r.engine.sha256)
                return no("one engine is two programs");
            programs.set(key, r.engine.sha256);
        }
        const why = contradiction(r);
        if (why)
            return no(`${r.model.id}: ${why}`);
    }
    if (run.outcome !== modelRunOutcome(run.results))
        return no("its outcome is not the one of its answers");
    return { ok: true, run };
}
/** What a reader wants to know of one model, without its states. */
export const modelClaims = (r) => ({
    namespace: r.namespace,
    engine: r.engine,
    sourceDigest: r.sourceDigest,
    bounds: r.model.bounds,
    assumptions: r.model.assumptions,
    invariants: r.model.invariants,
    guards: {
        caught: r.guards.filter((g) => g.ok && g.expected !== REDUNDANT).length,
        redundant: r.guards.filter((g) => g.ok && g.expected === REDUNDANT).length,
        /** Those whose loss does not do what is declared, or was not found out. */
        open: r.guards.filter((g) => !g.ok).map((g) => g.name),
        declared: Object.keys(r.model.guards).length,
    },
});
