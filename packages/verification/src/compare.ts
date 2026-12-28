/**
 * Two engines, one graph. The TypeScript engine and the oracle are asked the same thing and their
 * answers compared on what both can say: which file imports which domain without leave, which files are
 * in a circle, and whether the facts sufficed. A disagreement is reported, never resolved: it does not
 * say which of the two is wrong.
 */
import type { VerificationReport } from "./contracts.ts";
import type { GraphFacts, PolicyFacts } from "./graph.ts";

/** The parts of `comforge-validation-report/v1` that are compared. */
export interface EngineReport {
  readonly outcome: string;
  readonly findings: readonly {
    readonly type: string;
    readonly severity?: string | undefined;
    readonly path?: string | undefined;
    readonly message: string;
  }[];
}

export interface Disagreement {
  readonly about: "import" | "circle" | "coverage" | "reading";
  readonly only: "typescript" | "oracle";
  readonly what: string;
}
export type Comparison =
  | { readonly result: "agree"; readonly imports: number; readonly circles: number }
  | { readonly result: "disagree"; readonly disagreements: readonly Disagreement[] }
  | { readonly result: "not-comparable"; readonly why: string };

const IMPORT = /^imports ".*" .*— ([^\s]+) -> ([^\s]+) is not in \1's mayImport/;
const CYCLE = "file-level dependency cycle: ";

export function compareReports(engine: EngineReport, oracle: VerificationReport): Comparison {
  if (oracle.model !== "graph-policy/v1")
    return { result: "not-comparable", why: "not a graph result" };
  if (
    ["unsupported", "error"].includes(oracle.outcome) ||
    (oracle.states === 0 && oracle.reason !== null)
  )
    return { result: "not-comparable", why: oracle.detail || oracle.outcome };
  const out: Disagreement[] = [];

  const theirs = new Set<string>();
  const circles: string[][] = [];
  for (const f of engine.findings) {
    // The oracle is not asked about a rule that only warns.
    if (f.severity === "warning") continue;
    if (f.type === "domain-dependencies") {
      const m = IMPORT.exec(f.message);
      if (m) theirs.add(`${f.path} -> ${m[2]}`);
      else out.push({ about: "reading", only: "typescript", what: f.message });
    } else if (f.type === "cycles") {
      if (f.message.startsWith(CYCLE)) circles.push(f.message.slice(CYCLE.length).split(" -> "));
      else out.push({ about: "reading", only: "typescript", what: f.message });
    }
  }
  const ours = new Set(oracle.imports.map((i) => `${i.from} -> ${i.toDomain}`));
  for (const k of theirs)
    if (!ours.has(k)) out.push({ about: "import", only: "typescript", what: k });
  for (const k of ours) if (!theirs.has(k)) out.push({ about: "import", only: "oracle", what: k });

  // The TypeScript engine names some ways round, the oracle each group of files that reach each other:
  // every way round must lie in one group, and every group must have at least one.
  const groupOf = new Map(oracle.circles.flatMap((c, i) => c.files.map((f) => [f, i] as const)));
  const met = new Set<number>();
  // The TypeScript engine names a circle of Go packages once, whichever of their files it runs through: a
  // group of files is met when the circles named within its packages cover all of them. Which files of a
  // package are in it is not compared then.
  const unit = (f: string) => (f.endsWith(".go") ? f.slice(0, f.lastIndexOf("/") + 1) : f);
  const named = circles.map((c) => new Set(c.map(unit)));
  const covered = (files: readonly string[]) => {
    const own = new Set(files.map(unit));
    const within = named.filter((n) => [...n].every((u) => own.has(u)));
    return files.every((f) => f.endsWith(".go") && within.some((n) => n.has(unit(f))));
  };
  for (const c of circles) {
    const groups = new Set(c.map((f) => groupOf.get(f)));
    const [only] = groups;
    if (groups.size === 1 && only !== undefined) met.add(only);
    else out.push({ about: "circle", only: "typescript", what: c.join(" -> ") });
  }
  oracle.circles.forEach((c, i) => {
    if (!met.has(i) && !covered(c.files))
      out.push({ about: "circle", only: "oracle", what: c.path.join(" -> ") });
  });

  const complete = oracle.gaps.length === 0;
  if (engine.outcome === "pass" && !complete)
    out.push({ about: "coverage", only: "oracle", what: oracle.gaps.join("; ") });
  if (engine.outcome === "incomplete" && complete)
    out.push({
      about: "coverage",
      only: "typescript",
      what: "the engine calls the facts incomplete",
    });
  return out.length > 0
    ? { result: "disagree", disagreements: out }
    : { result: "agree", imports: ours.size, circles: oracle.circles.length };
}

export interface Case {
  readonly graph: GraphFacts;
  readonly policy: PolicyFacts;
}

/**
 * The smallest graph found that still disagrees: edges are taken away in halves, then quarters, down
 * to one at a time, then the files that no edge needs. The same case always shrinks to the same one.
 */
export async function shrinkCase<C extends Case>(
  start: C,
  disagrees: (c: C) => Promise<boolean>,
  maxTries = 400,
): Promise<{ readonly smallest: C; readonly tries: number }> {
  let best = start;
  let tries = 0;
  const attempt = async (c: C): Promise<boolean> => {
    if (tries >= maxTries) return false;
    tries++;
    if (!(await disagrees(c))) return false;
    best = c;
    return true;
  };
  const withGraph = (c: C, graph: Partial<GraphFacts>): C => ({
    ...c,
    graph: { ...c.graph, ...graph },
  });
  let size = Math.ceil(best.graph.edges.length / 2);
  while (size >= 1 && tries < maxTries) {
    let removed = false;
    for (let at = 0; at < best.graph.edges.length; ) {
      const edges = best.graph.edges.filter((_, i) => i < at || i >= at + size);
      if (await attempt(withGraph(best, { edges }))) removed = true;
      else at += size;
      if (tries >= maxTries) break;
    }
    if (size === 1 && !removed) break;
    if (size > 1) size = Math.floor(size / 2);
  }
  const used = new Set(best.graph.edges.flatMap((e) => (e.to ? [e.from, e.to] : [e.from])));
  await attempt(withGraph(best, { files: best.graph.files.filter((f) => used.has(f.path)) }));
  return { smallest: best, tries };
}
