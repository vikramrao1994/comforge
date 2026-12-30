/**
 * The homepage's bounded model (issue #239), read from what the engine answered
 * (evidence/homepage-010/model/). One rule, asked twice: of the public example with one guard taken out of its
 * source, and of the example as it is. A pure projection that refuses what the answers do not say: a
 * counterexample is one, with its steps, and a proof is one only where every state was seen, every guard did what is
 * declared and the engine was contained. Nothing here runs an engine.
 */
export interface ModelStep {
  /** What happened, in the model's own words. */
  action: string;
  /** How often the document was sent by then. */
  sent: number;
}
export interface ModelCase {
  id: string;
  says: string;
  bounds: string;
  engine: string;
  broken: { states: number; transitions: number; property: string; steps: ModelStep[] };
  fixed: { states: number; transitions: number; needed: number; redundant: number };
  /** What the repair adds to the line that was too weak. */
  repair: string;
  packages: string;
  source: string;
}
interface Answer {
  outcome: string;
  property: string | null;
  complete: boolean;
  states: number;
  transitions: number;
  model: {
    id: string;
    says: string;
    bounds: Record<string, number>;
    guards: Record<string, string>;
  };
  engine: { compiler: string | null; containment: string | null };
  guards: { expected?: string; ok?: boolean }[];
  witness: { action: string; state: Record<string, unknown> }[];
}

export const MODEL_DIR = "evidence/homepage-010/model";
export class AssuranceProblem extends Error {}

export function buildModelCase(read: (rel: string) => string): ModelCase {
  const no = (why: string): never => {
    throw new AssuranceProblem(`${MODEL_DIR}: ${why}`);
  };
  const answer = (name: string): Answer => {
    const run = JSON.parse(read(`${MODEL_DIR}/${name}.json`)) as {
      schema: string;
      results: Answer[];
    };
    if (run.schema !== "comforge-model-run/v1" || run.results.length !== 1)
      no(`${name}.json is not a run over one model`);
    const a = run.results[0] as Answer;
    if (!a.engine.containment || !a.engine.compiler)
      no(`${name}.json: its engine was not contained`);
    return a;
  };
  const [broken, fixed] = [answer("broken"), answer("fixed")];
  if (
    broken.model.id !== fixed.model.id ||
    JSON.stringify(broken.model.bounds) !== JSON.stringify(fixed.model.bounds)
  )
    no("the two answers are not about the same model and bounds");
  if (broken.outcome !== "counterexample" || !broken.property || broken.witness.length < 2)
    no("the broken one has no counterexample");
  if (fixed.outcome !== "proved" || !fixed.complete)
    no("the repaired one is not proved in every state");
  const declared = Object.values(fixed.model.guards);
  const lines = read(`${MODEL_DIR}/repair.diff`).split("\n");
  const one = (sign: string) => {
    const found = lines.filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)));
    return found.length === 1
      ? (found[0] ?? "").slice(1)
      : no("the repair is not one line for another");
  };
  const [was, is] = [one("-"), one("+")];
  // What the repair adds to the line: all but what both begin and end with.
  let [a, b] = [0, 0];
  while (a < was.length && was[a] === is[a]) a++;
  while (b < was.length - a && was.at(-1 - b) === is.at(-1 - b)) b++;
  if (a + b !== was.length) no("the repair does more than add to a line");
  const repair = is.slice(a, is.length - b).trim();
  const versions = [...read(`${MODEL_DIR}/run.sh`).matchAll(/@comforge\/(\w+)@([\d.]+)/g)].map(
    (m) => `${m[1]} ${m[2]}`,
  );
  if (versions.length !== 2) no("run.sh does not say which packages it used");
  return {
    id: fixed.model.id,
    says: fixed.model.says,
    bounds: Object.entries(fixed.model.bounds)
      .map(([k, v]) => `${v} ${v === 1 ? k.replace(/s$/, "") : k}`)
      .join(", "),
    engine: (fixed.engine.compiler ?? "").replace(/ \(.*/, ""),
    broken: {
      states: broken.states,
      transitions: broken.transitions,
      property: broken.property ?? "",
      steps: broken.witness.slice(1).map((w) => ({ action: w.action, sent: Number(w.state.sent) })),
    },
    fixed: {
      states: fixed.states,
      transitions: fixed.transitions,
      needed: declared.filter((g) => g !== "redundant").length,
      redundant: declared.filter((g) => g === "redundant").length,
    },
    repair,
    packages: versions.join(", "),
    source: "/docs/guides/verify-your-own-models",
  };
}
