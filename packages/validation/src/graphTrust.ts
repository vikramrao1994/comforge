/**
 * Trust and binding for a dependency graph the engine did not compute itself (`--graph`, or the
 * `graph` option of the engines).
 *
 * A schema-valid graph proves only its shape. It cannot prove its producer parsed every file or
 * kept every edge, and no digest can show that an edge was omitted. So a supplied graph is
 * evidence of a lower class than one the engine computed:
 *
 * - it is checked against what can be checked here — every file the policy needs is listed, each
 *   listed file's content digest matches the working tree, every edge starts at a listed file and
 *   every resolved target exists, and every analyzer it declares ran completely;
 * - even when every check passes, its facts are *diagnostic* unless the policy names its producer
 *   in `graphImport.trustedProducers` — a reviewed decision to trust the channel the graph comes
 *   through (a CI artifact, an internal tool). Trust is never inferred from the graph itself.
 *
 * Every failed check and an untrusted producer become reasons, so the outcome is at best
 * `incomplete` (exit 4). Error findings in a supplied graph still fail the run: a false failure is
 * the safe direction. Facts are read from the working tree, as the analyzers read them; in `check`
 * a staged-but-modified file is judged by its working-tree content.
 */

import type { z } from "zod";
import type { DependencyGraph } from "./graph.ts";
import type { GraphImportSchema } from "./policy.ts";
import { MAX_TEXT_BYTES, type Repository } from "./repository.ts";

export const SELF_PRODUCER = "@comforge/validation";

export type GraphImportPolicy = z.infer<typeof GraphImportSchema>;

export interface SuppliedGraphCheck {
  /** Reasons the graph is not authoritative; empty only for a trusted, bound, complete graph. */
  readonly reasons: string[];
  readonly trusted: boolean;
}

const sample = (items: readonly string[]): string =>
  `${items.slice(0, 5).join(", ")}${items.length > 5 ? `, … (${items.length} in all)` : ""}`;

/**
 * Checks a supplied graph against the repository and the policy.
 * `expectedFiles`: the files the policy's analyzers would parse (the completeness baseline), or
 * `undefined` when no configured analyzer defines it.
 */
export function checkSuppliedGraph(
  graph: DependencyGraph,
  repo: Repository,
  options: {
    readonly graphImport: GraphImportPolicy;
    readonly policyDigest: string;
    readonly expectedFiles: readonly string[] | undefined;
  },
): SuppliedGraphCheck {
  const reasons: string[] = [];
  const producer = graph.provenance?.producer;
  const trusted =
    producer !== undefined &&
    options.graphImport.trustedProducers.some((t) => t.producer === producer);
  if (!trusted)
    reasons.push(
      `the supplied graph's producer (${producer ?? "undeclared"}) is not trusted by the policy (graphImport.trustedProducers): its facts are diagnostic, not authoritative`,
    );

  for (const a of graph.analyzers)
    if (a.status !== "complete")
      reasons.push(
        `the supplied graph declares analyzer ${a.id} as ${a.status}${a.reason ? ` (${a.reason})` : ""}`,
      );
  if (graph.analyzers.length === 0) reasons.push("the supplied graph declares no analyzer");

  if (graph.provenance?.policyDigest && graph.provenance.policyDigest !== options.policyDigest)
    reasons.push(
      "the supplied graph was produced for a different policy (provenance.policyDigest)",
    );

  const listed = new Set(graph.files.map((f) => f.path));
  if (options.expectedFiles === undefined) {
    reasons.push(
      "no configured analyzer defines which files a complete graph must list, so completeness cannot be checked",
    );
  } else {
    const omitted = options.expectedFiles.filter((f) => !listed.has(f));
    if (omitted.length > 0)
      reasons.push(
        `the supplied graph omits ${omitted.length} relevant file(s): ${sample(omitted)}`,
      );
  }

  const unparsed = graph.files.filter((f) => !f.parsed).map((f) => f.path);
  if (unparsed.length > 0)
    reasons.push(
      `the supplied graph lists ${unparsed.length} file(s) it did not parse: ${sample(unparsed)}`,
    );

  const undigested: string[] = [];
  const stale: string[] = [];
  for (const f of graph.files) {
    if (!f.sha256) {
      undigested.push(f.path);
      continue;
    }
    const size = repo.size(f.path);
    const current = size !== undefined && size <= MAX_TEXT_BYTES ? repo.sha256(f.path) : undefined;
    if (current !== f.sha256) stale.push(f.path);
  }
  if (undigested.length > 0)
    reasons.push(
      `${undigested.length} listed file(s) carry no content digest, so freshness cannot be verified: ${sample(undigested)}`,
    );
  if (stale.length > 0)
    reasons.push(
      `${stale.length} listed file(s) differ from the working tree or are missing (stale graph): ${sample(stale)}`,
    );

  const fromUnlisted = [
    ...new Set(graph.edges.filter((e) => !listed.has(e.from)).map((e) => e.from)),
  ];
  if (fromUnlisted.length > 0)
    reasons.push(
      `edges start at ${fromUnlisted.length} file(s) the graph does not list: ${sample(fromUnlisted)}`,
    );
  const dangling = [
    ...new Set(
      graph.edges
        .filter((e) => e.to !== undefined && !repo.exists(e.to))
        .map((e) => `${e.from} -> ${e.to}`),
    ),
  ];
  if (dangling.length > 0)
    reasons.push(
      `${dangling.length} resolved edge(s) point at files that do not exist: ${sample(dangling)}`,
    );
  const strays = [
    ...new Set(
      [
        ...(graph.literals ?? []),
        ...(graph.annotations ?? []),
        ...(graph.symbols ?? []),
        ...graph.diagnostics,
      ].flatMap((x) => (x.path && !listed.has(x.path) ? [x.path] : [])),
    ),
  ];
  if (strays.length > 0)
    reasons.push(`facts name ${strays.length} file(s) the graph does not list: ${sample(strays)}`);

  return { reasons, trusted };
}

/** Adds content digests and provenance, so a graph this package produced can be verified later. */
export function withProvenance(
  graph: DependencyGraph,
  repo: Repository,
  policyDigest: string,
  producerVersion: string,
): DependencyGraph {
  return {
    ...graph,
    provenance: { producer: SELF_PRODUCER, producerVersion, policyDigest },
    files: graph.files.map((f) => {
      const sha256 = repo.sha256(f.path);
      return sha256 ? { ...f, sha256 } : f;
    }),
  };
}
