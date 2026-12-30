/**
 * The homepage's bounded model (issue #239), read from what the engine answered
 * (evidence/homepage-010/model/). One rule, asked twice: of the public example with one guard taken out of its
 * source, and of the example as it is. A pure projection that refuses what the answers do not say: a
 * counterexample is one, with its steps, and a proof is one only where every state was seen and the
 * engine was contained; what broke, the counts and the guards are compared in lib/modelGraph.ts. Nothing here runs an engine.
 */
import { buildModelGraph, type ModelGraph, type RecordedAnswer } from "./modelGraph";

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
  broken: { property: string; steps: ModelStep[] };
  fixed: { states: number; needed: number; redundant: number };
  /** The line as repaired: what was there, what the repair adds, and the rest. */
  repair: [string, string, string];
  packages: string;
  source: string;
  /** Its states, drawn only if they are as many as the engine counted. */
  graph: ModelGraph;
}
interface Answer extends Pick<RecordedAnswer, "transitions" | "depth"> {
  outcome: string;
  property: string | null;
  complete: boolean;
  states: number;
  model: {
    id: string;
    says: string;
    bounds: Record<string, number>;
    guards: Record<string, string>;
  };
  engine: { compiler: string | null; containment: string | null };
  guards: RecordedAnswer["guards"];
  witness: { action: string; state: Record<string, unknown> }[];
}

/** The commit whose copy of the record the page links: it does not change with a branch. */
const MODEL_COMMIT = "8d41c12bb72d";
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
  const repair: ModelCase["repair"] = [
    is.slice(0, a).trimStart(),
    is.slice(a, is.length - b),
    is.slice(is.length - b),
  ];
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
      property: broken.property ?? "",
      steps: broken.witness.slice(1).map((w) => ({ action: w.action, sent: Number(w.state.sent) })),
    },
    fixed: {
      states: fixed.states,
      needed: declared.filter((g) => g !== "redundant").length,
      redundant: declared.filter((g) => g === "redundant").length,
    },
    repair,
    packages: versions.join(", "),
    source: `https://github.com/vikramrao1994/comforge/tree/${MODEL_COMMIT}/${MODEL_DIR}`,
    graph: buildModelGraph(fixed, broken),
  };
}

/** What the recorded run of one change came to (docs/demos/data/assurance-loop.json), for the evidence chapter. */
export interface RunOutcome {
  failed: { commit: string; findings: number };
  passed: { commit: string };
  checks: number;
  pullRequest: number;
  source: string;
}
const RUN = "docs/demos/data/assurance-loop.json";
export function buildRunOutcome(read: (rel: string) => string): RunOutcome {
  const no = (why: string): never => {
    throw new AssuranceProblem(`${RUN}: ${why}`);
  };
  const { records: r } = JSON.parse(read(RUN)) as {
    records: Record<
      "blocked" | "passed",
      {
        exit: number;
        json: {
          commit: string;
          status: string;
          tests: string[];
          security: string;
          findings: string[];
        };
      }
    > & {
      status: {
        json: {
          publications: { commit: string; prNumber: number }[];
          validations: { commit: string; status: string }[];
        };
      };
    };
  };
  const [bad, good] = [r.blocked.json, r.passed.json];
  if (r.blocked.exit === 0 || bad.status !== "FAIL" || !bad.findings.length)
    no("the first commit did not fail");
  if (r.passed.exit !== 0 || good.status !== "PASS" || good.findings.length)
    no("the second commit did not pass");
  const blocking = Number(/(\d+) blocking/.exec(bad.security)?.[1]);
  if (blocking !== bad.findings.length)
    no("a finding that does not block, or one that is not named");
  if (bad.commit === good.commit) no("one commit both failed and passed");
  if (
    bad.tests.map((t) => t.split(":")[0]).join() !== good.tests.map((t) => t.split(":")[0]).join()
  )
    no("the two were not asked the same checks");
  const [pub, more] = r.status.json.publications;
  if (!pub || more || !pub.commit.startsWith(good.commit))
    return no("what was published is not the commit that passed");
  return {
    failed: { commit: bad.commit.slice(0, 7), findings: bad.findings.length },
    passed: { commit: good.commit.slice(0, 7) },
    checks: good.tests.length,
    pullRequest: pub.prNumber,
    source: "/docs/demos/assurance-loop",
  };
}
