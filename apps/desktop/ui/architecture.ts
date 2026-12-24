/**
 * The dependency picture of a repository (issue #223), from the published `comforge architecture plan`
 * and nothing else: the domains its policy names, the imports the analyzers counted between them, and
 * the findings of its rules. Pure. An import nobody counted is not drawn, and an incomplete analyzer
 * is said before anything it did not see is taken for absent.
 */
import type { Label } from "./model.ts";
import { type Domain, domainsOf, type Policy } from "./policyDraft.ts";

export interface ArchitectureFinding {
  rule: string;
  type?: string;
  severity: string;
  path?: string;
  line?: number;
  message: string;
  remediation?: string;
}
export interface ArchitecturePlan {
  outcome: string;
  findings: ArchitectureFinding[];
  coverage: {
    analyzer: string;
    language: string;
    status: string;
    files: number;
    parsed: number;
    failed: number;
    unresolved: number;
    unsupported: number;
    reason?: string;
  }[];
  plan: {
    matrix: Record<string, Record<string, number>>;
    declaredRelationships?: { from: string; to: string; kind: string; reason: string }[];
  } | null;
  policy?: { path: string; digest: string };
  reasons?: string[];
}

export interface Edge {
  from: string;
  to: string;
  /** Importing files the analyzers counted. */
  files: number;
  /** The policy's `mayImport` names it. */
  listed: boolean;
}
export interface GraphNode extends Domain {
  /** Place in the picture: importers above what they import. */
  row: number;
  column: number;
  /** Nodes in its row, to centre it. */
  width: number;
  imports: Edge[];
  importedBy: Edge[];
  findings: ArchitectureFinding[];
}
export interface Graph {
  nodes: GraphNode[];
  edges: Edge[];
  rows: number;
}

const PER_ROW = 5;

/** The domain that owns a file: the one with the longest root above it. */
export function ownerOf(domains: readonly Domain[], path: string | undefined): string | null {
  if (!path) return null;
  const above = domains.filter(
    (d) => path === d.root || path.startsWith(`${d.root.replace(/\/$/, "")}/`),
  );
  return above.sort((a, b) => b.root.length - a.root.length)[0]?.id ?? null;
}

export function graphOf(policy: Policy | null, plan: ArchitecturePlan | null): Graph {
  const domains = policy ? domainsOf(policy) : [];
  const ids = new Set(domains.map((d) => d.id));
  const matrix = plan?.plan?.matrix ?? {};
  const edges: Edge[] = domains.flatMap((d) =>
    Object.entries(matrix[d.id] ?? {})
      .filter(([to, files]) => files > 0 && to !== d.id && ids.has(to))
      .map(([to, files]) => ({ from: d.id, to, files, listed: d.mayImport.includes(to) })),
  );
  // Importers above what they import: a row is the longest way down from a domain nobody imports. A
  // circle ends where it began, so it is drawn and never followed for ever.
  const importers = new Map<string, string[]>();
  for (const e of edges) importers.set(e.to, [...(importers.get(e.to) ?? []), e.from]);
  const depth = new Map<string, number>();
  const level = (id: string, trail: ReadonlySet<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (trail.has(id)) return -1;
    const next = new Set([...trail, id]);
    const d = 1 + Math.max(-1, ...(importers.get(id) ?? []).map((from) => level(from, next)));
    if (trail.size === 0) depth.set(id, d);
    return d;
  };
  for (const d of domains) level(d.id, new Set());
  const levels = [...new Set(depth.values())].sort((a, b) => a - b);
  const rows: string[][] = [];
  for (const l of levels) {
    const here = domains.filter((d) => depth.get(d.id) === l).map((d) => d.id);
    for (let i = 0; i < here.length; i += PER_ROW) rows.push(here.slice(i, i + PER_ROW));
  }
  const nodes = rows.flatMap((ids, row) =>
    ids.map((id, column) => {
      const domain = domains.find((d) => d.id === id) as Domain;
      return {
        ...domain,
        row,
        column,
        width: ids.length,
        imports: edges.filter((e) => e.from === id),
        importedBy: edges.filter((e) => e.to === id),
        findings: (plan?.findings ?? []).filter((f) => ownerOf(domains, f.path) === id),
      };
    }),
  );
  return { nodes, edges, rows: rows.length };
}

/** Whether what is drawn is all there is. */
export function completeness(plan: ArchitecturePlan): { label: Label; detail: string } {
  const partial = plan.coverage.filter((c) => c.status !== "complete" || c.failed > 0);
  const gaps = plan.coverage.reduce((n, c) => n + c.unresolved + c.unsupported, 0);
  const files = plan.coverage.reduce((n, c) => n + c.parsed, 0);
  if (plan.coverage.length === 0 || plan.plan === null)
    return {
      label: { text: "Nothing analysed", tone: "warn" },
      detail: "No analyzer read a file, so an import that is missing here proves nothing.",
    };
  if (plan.outcome === "incomplete" || partial.length > 0)
    return {
      label: { text: "Incomplete", tone: "warn" },
      detail: `${partial.map((c) => `${c.language}: ${c.reason ?? `${c.parsed} of ${c.files} files read`}`).join("; ") || (plan.reasons ?? []).join("; ") || "The engine could not read every fact"}. An import that is missing here proves nothing.`,
    };
  return {
    label: { text: "Every file read", tone: "ok" },
    detail: `${files} files, ${plan.coverage.map((c) => c.language).join(" and ")}${gaps ? `; ${gaps} import${gaps === 1 ? "" : "s"} could not be resolved` : ""}.`,
  };
}

/** The centre of a node, in a picture 100 wide and `rows` high, for the lines between them. */
export const centre = (n: Pick<GraphNode, "row" | "column" | "width">) => ({
  x: ((n.column + 0.5) / n.width) * 100,
  y: n.row + 0.5,
});
