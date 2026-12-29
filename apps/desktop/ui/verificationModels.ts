/**
 * A run over the models that a repository brings itself, as `comforge verification check --scope consumer
 * --json` writes it. Studio knows none of them: their names, bounds and words are the repository's, so what
 * is checked is that the report does not contradict itself. Nothing is run.
 */
import { count, list, no, object, text, texts } from "./reportText.ts";
import { type Answer, containedBy, OUTCOMES, type VerificationRun } from "./verificationForm.ts";

export const MODEL_RUN = "comforge-model-run/v1";
const PROVED =
  "the invariants hold in every state of the model within its bounds, and the loss of each guard has the effect that is declared";
const REDUNDANT = "redundant";
/** As many as the CLI writes at most; the view shows the first of them. */
const MAX_STEPS = 10_000;
/** The models of Comforge itself: a repository's own cannot pass for one of them. */
const RESERVED = ["comforge", "dispatcher", "graph", "policy"];
const REASONS: Record<string, string> = {
  inconclusive:
    "state-limit timeout memory-limit output-limit input-limit cancelled empty-subject no-verdict guard-not-noticed guard-unresolved",
  unsupported: "unsupported-semantics not-contained",
  error:
    "engine-missing engine-stale not-permitted engine-changed engine-crashed engine-incompatible malformed-reply identity-mismatch guard-mismatch",
};
const fits = (outcome: string, reason: string | null) =>
  reason !== null && (REASONS[outcome]?.split(" ").includes(reason) ?? false);
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const name = (v: unknown, what: string) => {
  const s = text(v, what, 60);
  return NAME.test(s) ? s : no(`${what} is not a name`);
};
const only = (o: Record<string, unknown>, keys: string) =>
  Object.keys(o).sort().join(" ") === keys || no("a report holds something that is not known");
const digest = (v: unknown) =>
  (typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) || no("a report has a digest that is none");
const outcomeOf = (v: unknown) =>
  OUTCOMES.find((o) => o === v) ?? no("a report has an unknown outcome");

function answer(
  raw: unknown,
  index: number,
  head: string,
): Answer & { missed: boolean; from: string } {
  const p = object(raw, "a report");
  only(
    p,
    "allowed complete depth detail engine guards head inputDigest limits model modelDigest namespace outcome property reason refused repository resources schema sourceDigest states transitions witness",
  );
  if (p.schema !== "comforge-model-report/v1") no("a report has another schema");
  if (p.head !== head) no("a report is of another commit than its file");
  digest(p.inputDigest);
  digest(p.modelDigest);
  if (p.sourceDigest !== null) digest(p.sourceDigest);
  const namespace = name(p.namespace, "namespace");
  const model = object(p.model, "a model");
  only(model, "assumptions bounds guards id invariants says");
  const id = text(model.id, "model", 80);
  if (!/^[a-z][a-z0-9-]*\/v[1-9]\d{0,3}$/.test(id) || !id.startsWith(`${namespace}-`))
    no("a model is outside its namespace");
  if (RESERVED.some((n) => namespace === n || namespace.startsWith(`${n}-`)))
    no("a model takes the name of one of Comforge's");
  const invariants = list(model.invariants, "invariants", 64).map((i) => name(i, "an invariant"));
  const declared = Object.entries(object(model.guards, "guards")).map(
    ([k, v]) => [name(k, "a guard"), name(v, "an invariant")] as const,
  );
  if (declared.length === 0 || declared.length > 64) no("a model has no guards, or too many");
  if (new Set(invariants).size !== invariants.length || invariants.includes(REDUNDANT))
    no("a model has an invariant twice");
  if (declared.some(([, v]) => v !== REDUNDANT && !invariants.includes(v)))
    no("a guard names an invariant that its model does not have");
  if (declared.every(([, v]) => v === REDUNDANT))
    no("a model has no guard whose loss would be noticed");
  const bounds = Object.fromEntries(
    Object.entries(object(model.bounds, "bounds"))
      .slice(0, 32)
      .map(([k, v]) => [text(k, "bound", 60), count(v, "bound")]),
  );
  const engine = object(p.engine, "engine");
  only(engine, "compiler containment id protocol sha256 version");
  const limit = count(object(p.limits, "limits").maxStates, "maxStates");
  const outcome = outcomeOf(p.outcome);
  const reason = p.reason === null ? null : text(p.reason, "reason", 60);
  const property = p.property === null ? null : name(p.property, "property");
  const [states, allowed, refused] = [
    count(p.states, "states"),
    count(p.allowed, "allowed"),
    count(p.refused, "refused"),
  ];
  const complete = p.complete === true;
  const witness = list(p.witness, "witness", MAX_STEPS).map((s) => {
    const step = object(s, "a step");
    return { action: text(step.action, "action", 300), state: object(step.state, "state") };
  });
  const guards = list(p.guards, "guards", 64).map((g) => {
    const it = object(g, "a guard");
    const found = outcomeOf(it.outcome);
    const expected = name(it.expected, "an invariant");
    const broke = it.property === null ? null : name(it.property, "an invariant");
    const holds =
      expected === REDUNDANT
        ? found === "proved"
        : found === "counterexample" && broke === expected;
    if (it.ok !== holds || (broke !== null && !invariants.includes(broke)))
      no("a report judges a guard wrongly");
    const [seen, steps] = [count(it.states, "states"), count(it.steps, "steps")];
    const numbers =
      found === "proved" || found === "counterexample"
        ? it.reason === null &&
          seen > 0 &&
          seen <= limit &&
          steps < seen &&
          (found === "proved" ? broke === null && steps === 0 : broke !== null)
        : fits(found, it.reason === null ? null : text(it.reason, "reason", 60)) &&
          broke === null &&
          steps === 0;
    if (!numbers) no("a guard's outcome and its numbers disagree");
    return {
      name: name(it.name, "a guard"),
      expected,
      found: broke ?? found,
      answered: found === "proved" || found === "counterexample",
      ok: holds,
    };
  });
  // What the CLI never writes; a file that says so was not written by it.
  if (states > 0 && !(engine.sha256 && engine.compiler && engine.containment && p.sourceDigest))
    no("a report has states and no engine");
  if (property !== null && !invariants.includes(property))
    no("a report breaks an invariant that its model does not have");
  if (
    (outcome === "counterexample") !== (property !== null && witness.length > 0) ||
    (outcome !== "counterexample" && witness.length > 0)
  )
    no("a report has a counterexample without one");
  if (count(p.depth, "depth") > states || Math.max(allowed, refused) > states)
    no("a report's numbers do not fit each other");
  if (
    outcome === "counterexample" &&
    (reason !== null || complete || states === 0 || states > limit || witness.length > states)
  )
    no("a report has a counterexample that is none");
  if (
    !complete &&
    outcome !== "counterexample" &&
    (!fits(outcome, reason) || reason?.startsWith("guard-not") || reason === "guard-unresolved")
  )
    no("a report has an outcome without its reason");
  if (
    ["engine-missing", "engine-stale", "not-permitted", "not-contained"].includes(reason ?? "") &&
    (states > 0 || engine.containment !== null)
  )
    no("a report has states and no engine");
  if (complete !== guards.length > 0) no("a report's guards do not fit its walk");
  const named = new Map(guards.map((g) => [g.name, g.expected]));
  if (
    complete &&
    (named.size !== guards.length ||
      named.size !== declared.length ||
      declared.some(([k, v]) => named.get(k) !== v))
  )
    no("a report's guards are not those of its model");
  if (
    complete &&
    (states === 0 ||
      states > limit ||
      allowed === 0 ||
      refused === 0 ||
      Math.max(allowed, refused) > states)
  )
    no("a report calls something complete that is not");
  const missed = guards.some((g) => !g.ok && g.answered);
  const open = missed ? "guard-not-noticed" : guards.some((g) => !g.ok) ? "guard-unresolved" : null;
  const detail = text(p.detail, "detail");
  if (
    complete
      ? reason !== open ||
        outcome !== (open ? "inconclusive" : "proved") ||
        (open === null && detail !== PROVED)
      : outcome === "proved"
  )
    no("a report calls something proved that is not");
  return {
    id: String(index),
    scope: "consumer",
    says: text(model.says, "says", 300),
    model: id,
    outcome,
    reason,
    detail,
    complete,
    states,
    transitions: count(p.transitions, "transitions"),
    relevant: allowed,
    bounds,
    engine: `${name(engine.id, "engine")} ${text(engine.version, "version", 64)}${engine.compiler === null ? "" : `, built with ${text(engine.compiler, "compiler", 120)}`}`,
    contained: containedBy(engine.containment),
    property,
    witness,
    found: [],
    gaps: [],
    notCovered: [],
    tolerated: [],
    own: {
      namespace,
      assumptions: texts(model.assumptions, "assumptions"),
      guards: guards.map(({ answered: _, ...g }) => g),
    },
    missed,
    from: text(p.repository, "repository", 256),
  };
}

export function modelRun(r: Record<string, unknown>): VerificationRun {
  if (r.action !== "check" || r.scope !== "consumer")
    no("The file is not the result of comforge verification check with --json");
  const head = text(r.head, "head", 40);
  if (!/^[0-9a-f]{40}$/.test(head)) no("The report names no commit");
  const state = text(r.state, "state", 40);
  const results = list(r.results, "results", 1024).map((x, i) => answer(x, i, head));
  if (results.length > 0 !== (state === "completed"))
    no("The file does not have the answers that its state promises");
  if (
    new Set(results.map((a) => a.model)).size !== results.length ||
    new Set(results.map((a) => a.from)).size > 1
  )
    no("The reports are of one model twice, or of different repositories");
  const outcome = results.some((a) => a.outcome === "counterexample")
    ? "counterexample"
    : results.some((a) => a.missed)
      ? "disagreement"
      : results.length === 0
        ? "not-run"
        : results.every((a) => a.outcome === "proved")
          ? "proved"
          : "incomplete";
  if (r.outcome !== outcome) no("The file's outcome is not the one of its answers");
  return {
    setup: null,
    head,
    outcome,
    state,
    detail: text(r.detail ?? "", "detail"),
    notAsked: list(r.notAsked ?? [], "notAsked", 1024).map((m) => text(m, "a model", 80)),
    answers: results.map(({ missed: _, from: __, ...a }) => a),
  };
}
