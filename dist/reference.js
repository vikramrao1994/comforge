export function walkReference(model, maxStates = 1_000_000) {
    const seen = new Set();
    const queue = [];
    let transitions = 0;
    const wayTo = (node) => {
        const steps = [];
        for (let n = node; n?.from; n = n.from)
            steps.unshift(n.action);
        return steps;
    };
    const end = (outcome, property, node) => ({
        outcome,
        property,
        states: seen.size,
        transitions,
        steps: node ? wayTo(node) : [],
    });
    /** Null when it is new and within the limit. */
    const meet = (node) => {
        const key = JSON.stringify(node.state);
        if (seen.has(key))
            return null;
        if (seen.size >= maxStates)
            return end("inconclusive", null);
        seen.add(key);
        queue.push(node);
        const property = model.broken(node.state);
        return property === null ? null : end("counterexample", property, node);
    };
    for (const state of model.start) {
        const done = meet({ state, from: null, action: "" });
        if (done)
            return done;
    }
    for (let at = 0; at < queue.length; at++) {
        const node = queue[at];
        for (const { action, state } of model.next(node.state)) {
            transitions++;
            const done = meet({ state, from: node, action });
            if (done)
                return done;
        }
    }
    return end(seen.size > 0 ? "proved" : "inconclusive", null);
}
