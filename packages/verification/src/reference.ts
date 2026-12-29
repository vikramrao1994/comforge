/**
 * A second opinion about a model: a plain walk, breadth first, over one that was written again in
 * TypeScript from the model's description. When it and the engine agree, a fault would have to be in both.
 * It is for a test, and slower than an engine.
 */
export interface ReferenceModel<S> {
  readonly start: readonly S[];
  /** What can happen next. States are compared by their JSON. */
  next(state: S): readonly { readonly action: string; readonly state: S }[];
  /** The invariant that a state breaks, or null. */
  broken(state: S): string | null;
}
export interface ReferenceResult {
  readonly outcome: "proved" | "counterexample" | "inconclusive";
  readonly property: string | null;
  readonly states: number;
  readonly transitions: number;
  /** The actions of a shortest way to the fault. */
  readonly steps: readonly string[];
}

export function walkReference<S>(model: ReferenceModel<S>, maxStates = 1_000_000): ReferenceResult {
  interface Node {
    readonly state: S;
    readonly from: Node | null;
    readonly action: string;
  }
  const seen = new Set<string>();
  const queue: Node[] = [];
  let transitions = 0;
  const wayTo = (node: Node) => {
    const steps: string[] = [];
    for (let n: Node | null = node; n?.from; n = n.from) steps.unshift(n.action);
    return steps;
  };
  const end = (outcome: ReferenceResult["outcome"], property: string | null, node?: Node) => ({
    outcome,
    property,
    states: seen.size,
    transitions,
    steps: node ? wayTo(node) : [],
  });
  /** Null when it is new and within the limit. */
  const meet = (node: Node): ReferenceResult | null => {
    const key = JSON.stringify(node.state);
    if (seen.has(key)) return null;
    if (seen.size >= maxStates) return end("inconclusive", null);
    seen.add(key);
    queue.push(node);
    const property = model.broken(node.state);
    return property === null ? null : end("counterexample", property, node);
  };
  for (const state of model.start) {
    const done = meet({ state, from: null, action: "" });
    if (done) return done;
  }
  for (let at = 0; at < queue.length; at++) {
    const node = queue[at] as Node;
    for (const { action, state } of model.next(node.state)) {
      transitions++;
      const done = meet({ state, from: node, action });
      if (done) return done;
    }
  }
  return end(seen.size > 0 ? "proved" : "inconclusive", null);
}
