/**
 * The states of the homepage's bounded model (issue #239, R3). The engine's answers have how many it saw and the
 * steps of a counterexample, not the states themselves. So the public example's model
 * (examples/verification-consumer/models/src/download.blood) is written once more here and walked at build time, as the
 * engine walks: from the first state outwards, and no further once it takes up a state that breaks a rule. Nothing of it is
 * drawn unless it agrees with what the engine recorded: for the model as it is, for the one with its guard taken out and
 * for the loss of each other guard, how many states and transitions were seen, what broke and after how many steps, and the
 * counterexample state by state. It proves nothing itself: the engine did.
 */
export interface GraphPoint {
  x: number;
  y: number;
}
/** What was seen of one of the two models. */
export interface Seen {
  states: number;
  transitions: number;
  /** The states by how many steps away from the first they are. */
  layers: GraphPoint[][];
  /** The transitions between them, as two places. */
  edges: [GraphPoint, GraphPoint][];
}
export interface ModelGraph {
  /** With its guard taken out: as far as the counterexample. */
  before: Seen;
  /** As the example has it: all of it. */
  after: Seen;
  /** The places of the recorded steps, from the first state. At the last one the two models differ: there it is broken or refused. */
  trace: GraphPoint[];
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
  outcome: string;
  property: string | null;
  model: { guards: Record<string, string> };
  guards: {
    name: string;
    ok: boolean;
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
  for (let i = 0; i < all.length; i++) {
    const { state, depth } = all[i] as (typeof all)[number];
    const property = brokenBy(state);
    if (property) return { all, index, edges, transitions, property, depth };
    for (const [, next] of stepsFrom(state, lost)) {
      transitions++;
      const key = keyOf(next);
      let to = index.get(key);
      if (to === undefined) {
        to = all.length;
        index.set(key, to);
        all.push({ state: next, depth: depth + 1 });
      }
      if (!edges.some(([a, b]) => a === i && b === to)) edges.push([i, to]);
    }
  }
  const depth = Math.max(...all.map((x) => x.depth));
  return { all, index, edges, transitions, property: null, depth };
}
type Walked = ReturnType<typeof walk>;

/** The picture's room for the states: six columns, and the height they share. */
const [LEFT, STEP, TOP, HIGH] = [24, 66, 14, 172];
/** The state that has the same place in the repaired model: where a document would be sent twice, it is refused. */
const twin = (s: State): State => (s.sent > 1 ? { ...s, sent: 1, refused: !s.expired } : s);

export function buildModelGraph(fixed: RecordedAnswer, broken: RecordedAnswer): ModelGraph {
  const no = (why: string): never => {
    throw new GraphProblem(`the model as drawn is not the one that the engine was asked: ${why}`);
  };
  const same = (
    what: string,
    w: Walked,
    a: { outcome: string; property: string | null; states: number; transitions: number },
    steps?: number,
  ) => {
    if (a.outcome !== (w.property ? "counterexample" : "proved") || a.property !== w.property)
      no(`${what}: ${w.property ?? "nothing"} breaks`);
    if (a.states !== w.all.length || a.transitions !== w.transitions)
      no(`${what}: ${w.all.length} states, ${w.transitions} transitions`);
    if (steps !== undefined && steps !== (w.property ? w.depth : 0))
      no(`${what}: ${w.depth} steps`);
  };
  const [whole, without] = [walk(null), walk("taken-once")];
  same("as it is", whole, fixed);
  same("without its guard", without, broken);
  if (fixed.depth !== whole.depth || broken.depth !== without.depth) no("its depth");
  const names = Object.keys(fixed.model.guards).sort().join();
  if (
    names !==
      fixed.guards
        .map((g) => g.name)
        .sort()
        .join() ||
    !names
  )
    no("its guards");
  for (const g of fixed.guards) {
    if (!g.ok) no(`the engine did not find ${g.name} as declared`);
    same(`without ${g.name}`, walk(g.name), g, g.steps);
  }
  // Columns by distance; in a column, near the states that they come from, so that few lines cross.
  const place = new Map<string, GraphPoint>();
  const at = (s: State) =>
    place.get(keyOf(s)) ?? place.get(keyOf(twin(s))) ?? no("a state without a place");
  const mean = (v: number[]) => v.reduce((n, x) => n + x, 0) / (v.length || 1);
  for (let d = 0; d <= whole.depth; d++) {
    const from = (i: number) =>
      mean(
        whole.edges.flatMap(
          ([a, b]) => place.get(b === i ? keyOf(whole.all[a]?.state ?? {}) : "")?.y ?? [],
        ),
      );
    const here = whole.all
      .flatMap((x, i) => (x.depth === d ? [i] : []))
      .sort((a, b) => from(a) - from(b) || a - b);
    for (const [k, i] of here.entries())
      place.set(keyOf(whole.all[i]?.state ?? {}), {
        x: LEFT + STEP * d,
        y: Math.round(TOP + (HIGH * (k + 0.5)) / here.length),
      });
  }
  const seen = (w: Walked): Seen => {
    const layers = Array.from({ length: w === whole ? w.depth + 1 : w.depth + 1 }, (_, d) =>
      w.all.filter((x) => at(x.state).x === LEFT + STEP * d).map((x) => at(x.state)),
    );
    const spots = layers.flat();
    if (
      spots.length !== w.all.length ||
      new Set(spots.map((p) => `${p.x},${p.y}`)).size !== spots.length
    )
      no("two states in one place");
    const edges = w.edges.map(([a, b]): [GraphPoint, GraphPoint] => [
      at((w.all[a] as { state: State }).state),
      at((w.all[b] as { state: State }).state),
    ]);
    return { states: w.all.length, transitions: w.transitions, layers, edges };
  };
  // The recorded steps, in both: without the guard each state is the recorded one, and with it only the last differs.
  let [lost, kept] = [FIRST, FIRST];
  const trace = [at(FIRST)];
  if (keyOf(broken.witness[0]?.state ?? {}) !== keyOf(FIRST)) no("its first state");
  for (const [i, step] of broken.witness.slice(1).entries()) {
    const find = (s: State, g: string | null) =>
      stepsFrom(s, g).find(([a]) => a === step.action)?.[1] ?? no(`the step "${step.action}"`);
    [lost, kept] = [find(lost, "taken-once"), find(kept, null)];
    if (keyOf(lost) !== keyOf(step.state)) no(`the state after step ${i + 1}`);
    if (i < broken.witness.length - 2 && keyOf(lost) !== keyOf(kept))
      no("the two part before the last step");
    trace.push(at(kept));
  }
  if (
    !kept.refused ||
    kept.sent !== 1 ||
    keyOf(twin(lost)) !== keyOf(kept) ||
    !without.index.has(keyOf(lost))
  )
    no("the guard does not refuse the last step");
  return { before: seen(without), after: seen(whole), trace };
}
