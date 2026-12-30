/**
 * The states of the homepage's bounded model (issue #239, R3). The engine's answer has how many it saw and the
 * steps of a counterexample, not the states themselves. So the public example's model
 * (examples/verification-consumer/models/src/download.blood) is written once more here and walked at build time, and
 * nothing of it is drawn unless it agrees with everything that the engine recorded: the number of states and
 * transitions and the depth, the counterexample state by state, and for each guard what its loss breaks and in how
 * many steps, or, of a redundant one, how many states there are then. It proves nothing itself: the engine did.
 */
export interface GraphPoint {
  x: number;
  y: number;
}
export interface ModelGraph {
  states: number;
  transitions: number;
  /** The states by how many steps away from the first they are. */
  layers: GraphPoint[][];
  /** Each transition once, as from and to in the order of the layers. */
  edges: [number, number][];
  /** The states of the recorded steps, from the first; the last one is where the two models part. */
  trace: number[];
  /** What the last step of them does in the model with its guard. */
  refused: boolean;
}
type At = "Waiting" | "Looked" | "Over";
interface State {
  a: At;
  b: At;
  a_foreign: boolean;
  b_foreign: boolean;
  taken: boolean;
  expired: boolean;
  sent: number;
  sent_late: boolean;
  sent_foreign: boolean;
  refused: boolean;
}
export interface RecordedAnswer {
  states: number;
  transitions: number;
  depth: number;
  guards: {
    name: string;
    outcome: string;
    property: string | null;
    states: number;
    transitions: number;
    steps: number;
  }[];
  witness: { action: string; state: Record<string, unknown> }[];
}
export class GraphProblem extends Error {}

const FIRST: State = {
  a: "Waiting",
  b: "Waiting",
  a_foreign: false,
  b_foreign: false,
  taken: false,
  expired: false,
  sent: 0,
  sent_late: false,
  sent_foreign: false,
  refused: false,
};
const keyOf = (s: object) => JSON.stringify(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Every step from a state, without the guard `lost`. The words are the model's own. */
function stepsFrom(s: State, lost: string | null): [string, State][] {
  const keeps = (g: string) => g !== lost;
  const out: [string, State][] = [];
  for (const second of [false, true]) {
    const at = second ? s.b : s.a;
    const n = second ? "2" : "1";
    if (at === "Waiting")
      for (const foreign of [false, true]) {
        const refused = (foreign && keeps("owner")) || (s.expired && keeps("expiry-at-look"));
        const to: At = refused ? "Over" : "Looked";
        out.push([
          `request ${n}, from ${foreign ? "somebody else" : "the owner"}, looks at the link`,
          {
            ...s,
            refused,
            ...(second ? { b: to, b_foreign: foreign } : { a: to, a_foreign: foreign }),
          },
        ]);
      }
    if (at === "Looked") {
      const over: State = { ...s, refused: false, ...(second ? { b: "Over" } : { a: "Over" }) };
      const no = (s.expired && keeps("expiry-at-send")) || (s.taken && keeps("taken-once"));
      out.push([
        `request ${n} sends the document`,
        no
          ? { ...over, refused: true }
          : {
              ...over,
              taken: true,
              sent: s.sent + 1,
              sent_late: s.sent_late || s.expired,
              sent_foreign: s.sent_foreign || (second ? s.b_foreign : s.a_foreign),
            },
      ]);
    }
  }
  if (!s.expired) out.push(["the link expires", { ...s, expired: true, refused: false }]);
  return out;
}
const brokenBy = (s: State) =>
  s.sent > 1
    ? "sent-twice"
    : s.sent_late
      ? "sent-after-expiry"
      : s.sent_foreign
        ? "sent-to-somebody-else"
        : null;

function walk(lost: string | null) {
  const index = new Map([[keyOf(FIRST), 0]]);
  const all = [{ state: FIRST, depth: 0 }];
  const edges: [number, number][] = [];
  let transitions = 0;
  let broken: { property: string; steps: number } | null = null;
  for (let i = 0; i < all.length; i++) {
    const { state, depth } = all[i] as (typeof all)[number];
    for (const [, next] of stepsFrom(state, lost)) {
      transitions++;
      const key = keyOf(next);
      let to = index.get(key);
      if (to === undefined) {
        to = all.length;
        index.set(key, to);
        all.push({ state: next, depth: depth + 1 });
        const property = brokenBy(next);
        if (property && !broken) broken = { property, steps: depth + 1 };
      }
      if (!edges.some(([a, b]) => a === i && b === to)) edges.push([i, to]);
    }
  }
  return { all, index, edges, transitions, broken, depth: Math.max(...all.map((x) => x.depth)) };
}

/** The picture's room for the states: six columns, and the height they share. */
const [LEFT, STEP, TOP, HIGH] = [24, 66, 14, 172];

export function buildModelGraph(fixed: RecordedAnswer, broken: RecordedAnswer): ModelGraph {
  const no = (why: string): never => {
    throw new GraphProblem(`the model as drawn is not the one that the engine was asked: ${why}`);
  };
  const w = walk(null);
  if (w.broken) no(`it breaks ${w.broken.property}`);
  if (
    w.all.length !== fixed.states ||
    w.transitions !== fixed.transitions ||
    w.depth !== fixed.depth
  )
    no(`${w.all.length} states, ${w.transitions} transitions, ${w.depth} deep`);
  for (const g of fixed.guards) {
    const without = walk(g.name);
    if (
      g.outcome === "proved"
        ? without.broken || without.all.length !== g.states || without.transitions !== g.transitions
        : without.broken?.property !== g.property || without.broken?.steps !== g.steps
    )
      no(`without ${g.name}`);
  }
  // The recorded steps, in both: with the guard gone each state is the recorded one, and with it only the last differs.
  let [lost, kept] = [FIRST, FIRST];
  const trace = [0];
  if (keyOf(broken.witness[0]?.state ?? {}) !== keyOf(FIRST)) no("its first state");
  for (const [i, step] of broken.witness.slice(1).entries()) {
    const find = (s: State, g: string | null) =>
      stepsFrom(s, g).find(([a]) => a === step.action)?.[1] ?? no(`the step "${step.action}"`);
    [lost, kept] = [find(lost, "taken-once"), find(kept, null)];
    if (keyOf(lost) !== keyOf(step.state)) no(`the state after step ${i + 1}`);
    if (i < broken.witness.length - 2 && keyOf(lost) !== keyOf(kept))
      no(`the two part before the last step`);
    trace.push(w.index.get(keyOf(kept)) ?? no("a state that was not walked"));
  }
  if (!kept.refused || kept.sent !== 1) no("the guard does not refuse the last step");
  // Columns by distance; in a column, near the states that they come from, so that few lines cross.
  const place = new Map<number, GraphPoint>();
  const order: number[] = [];
  const layers = Array.from({ length: w.depth + 1 }, (_, d) => {
    const parents = (i: number) =>
      w.edges
        .filter(([, b]) => b === i)
        .map(([a]) => place.get(a)?.y ?? 0)
        .filter(Boolean);
    const mean = (v: number[]) => v.reduce((n, x) => n + x, 0) / (v.length || 1);
    const here = w.all
      .flatMap((x, i) => (x.depth === d ? [i] : []))
      .sort((a, b) => mean(parents(a)) - mean(parents(b)) || a - b);
    return here.map((i, k) => {
      const p = { x: LEFT + STEP * d, y: Math.round(TOP + (HIGH * (k + 0.5)) / here.length) };
      place.set(i, p);
      order.push(i);
      return p;
    });
  });
  const at = (i: number) => order.indexOf(i);
  return {
    states: w.all.length,
    transitions: w.transitions,
    layers,
    edges: w.edges.map(([a, b]) => [at(a), at(b)]),
    trace: trace.map(at),
    refused: kept.refused,
  };
}
