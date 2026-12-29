/**
 * Reads what `comforge verification check --scope consumer --json` wrote, from a file that somebody else has.
 * As with the built-in models, nothing is run and nothing is believed: a file that contradicts itself is
 * refused, and one that does not is still only a claim.
 */
import { z } from "zod";
import {
  contradicts,
  guardHolds,
  MODEL_PROVED,
  MODEL_RUN_SCHEMA,
  type ModelReport,
  ModelReportSchema,
  modelInputDigest,
  modelRunOutcome,
} from "./modelEngine.ts";
import { modelDigest, REDUNDANT } from "./models.ts";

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
export type ModelRun = z.infer<typeof ModelRunSchema>;

/** What of a report cannot be, whoever wrote it. */
function contradiction(r: ModelReport): string | null {
  if (r.modelDigest !== modelDigest(r.model)) return "its model is not the one of its digest";
  const { repository, head, namespace, model, engine, sourceDigest, limits } = r;
  if (
    r.inputDigest !==
    modelInputDigest({ repository, head, namespace, model, engine, sourceDigest, limits })
  )
    return "its question is not the one of its digest";
  if (!model.id.startsWith(`${namespace}-`)) return "its model is outside its namespace";
  const ran = r.engine.sha256 && r.engine.compiler && r.engine.containment && r.sourceDigest;
  if (r.states > 0 && !ran) return "it has states and no engine";
  if (r.property !== null && !model.invariants.includes(r.property))
    return "it breaks an invariant that the model does not have";
  if (r.outcome === "counterexample")
    return r.witness.length > 0 && r.property !== null && r.guards.length === 0 && !r.complete
      ? null
      : "a counterexample is not one";
  if (r.witness.length > 0 || r.property !== null) return "it has a way to a fault and names none";
  // The guards are only asked about once the model as it is was walked to its end.
  if (r.complete !== r.guards.length > 0) return "its guards do not fit its walk";
  if (r.guards.length > 0) {
    const named = r.guards.map((g) => g.name);
    const same =
      new Set(named).size === named.length &&
      named.length === Object.keys(model.guards).length &&
      r.guards.every((g) => model.guards[g.name] === g.expected);
    if (!same) return "its guards are not those of the model";
    if (r.guards.some((g) => g.ok !== guardHolds(g.expected, g)))
      return "a guard is judged wrongly";
    const unknown = (p: string | null) => p !== null && !model.invariants.includes(p);
    if (r.guards.some((g) => unknown(g.property))) return "a guard breaks an unknown invariant";
    const walked =
      ran &&
      r.states > 0 &&
      r.states <= r.limits.maxStates &&
      r.allowed > 0 &&
      r.refused > 0 &&
      Math.max(r.allowed, r.refused) <= r.states;
    if (!walked) return "its walk is not one that proves anything";
  }
  const bad = r.guards.filter((g) => !g.ok);
  const expected = bad.some(contradicts)
    ? "guard-not-noticed"
    : bad.length > 0
      ? "guard-unresolved"
      : null;
  if (r.complete)
    return r.reason === expected &&
      r.outcome === (expected ? "inconclusive" : "proved") &&
      (expected !== null || r.detail === MODEL_PROVED)
      ? null
      : "its outcome is not the one of its guards";
  return r.outcome === "proved" || r.reason === null
    ? "it calls something proved that is not"
    : null;
}

export type ModelRunRead =
  | { readonly ok: true; readonly run: ModelRun }
  | { readonly ok: false; readonly why: string };

/** `raw`: the parsed file. */
export function readModelRun(raw: unknown): ModelRunRead {
  const no = (why: string): ModelRunRead => ({ ok: false, why });
  const read = ModelRunSchema.safeParse(raw);
  if (!read.success) return no("it does not have the form of a model report");
  const run = read.data;
  const [first] = run.results;
  if (run.results.some((r) => r.head !== run.head || r.repository !== first?.repository))
    return no("its answers are about different commits or repositories");
  const ids = run.results.map((r) => r.model.id);
  if (new Set([...ids, ...run.notAsked]).size !== ids.length + run.notAsked.length)
    return no("it answers a question twice");
  const programs = new Map<string, string | null>();
  for (const r of run.results) {
    const key = `${r.engine.id} ${r.sourceDigest}`;
    if (programs.has(key) && programs.get(key) !== r.engine.sha256)
      return no("one engine is two programs");
    programs.set(key, r.engine.sha256);
    const why = contradiction(r);
    if (why) return no(`${r.model.id}: ${why}`);
  }
  if (run.outcome !== modelRunOutcome(run.results))
    return no("its outcome is not the one of its answers");
  return { ok: true, run };
}

/** What a reader wants to know of one model, without its states. */
export const modelClaims = (r: ModelReport) => ({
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
