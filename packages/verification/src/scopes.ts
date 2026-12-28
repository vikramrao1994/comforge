/** What each scope asks: the models, and the bounds in which each is walked to its end. */
import type { Bounds, ModelId, Scope } from "./contracts.ts";

export interface Question {
  readonly model: ModelId;
  readonly bounds: Bounds;
  /** What a proof within these bounds says, and what it leaves open. */
  readonly says: string;
}

const BOUNDS: Bounds = { candidates: 3, jobs: 1, workers: 2, attempts: 3, concurrent: 2 };

/** What a proof about a graph says of each rule that was asked. A rule that is not there is not claimed. */
export const GRAPH_SAYS: Readonly<Record<string, string>> = {
  "domain-dependencies": "no import breaks the domain rule",
  cycles: "no file is in a circle",
};
export const graphSays = (asked: readonly string[]): string =>
  `${Object.keys(GRAPH_SAYS)
    .filter((type) => asked.includes(type))
    .map((type) => GRAPH_SAYS[type])
    .join(" and ")}, by the facts the analyzers gave`;

export const QUESTIONS: Readonly<Record<Scope, readonly Question[]>> = {
  graph: [
    {
      model: "graph-policy/v1",
      bounds: BOUNDS,
      says: graphSays(Object.keys(GRAPH_SAYS)),
    },
  ],
  policy: [
    {
      model: "policy-relaxation/v1",
      bounds: BOUNDS,
      says: "a weakening policy change is accepted only with authority for exactly that candidate; signatures are assumed checked",
    },
  ],
  dispatcher: [
    {
      model: "dispatcher-lifecycle/v1",
      bounds: BOUNDS,
      says: "one job, two workers, three attempts: one agent at a time, launches with a grant, only checked work delivered, no write repeated while one is unresolved, none without the lease",
    },
    {
      model: "dispatcher-lifecycle/v1",
      bounds: { ...BOUNDS, jobs: 2, attempts: 1, concurrent: 1 },
      says: "the same for two jobs and two workers with one attempt each and one job at a time",
    },
    {
      model: "dispatcher-launch/v1",
      bounds: BOUNDS,
      says: "one agent at a time also when a worker stalls between recording a launch and starting its agent",
    },
    {
      model: "dispatcher-completion/v1",
      bounds: BOUNDS,
      says: "what a completed job's last attempt left is what was delivered",
    },
  ],
};
