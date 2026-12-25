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
  // Importers above what they import: a row is the longest way down from a domain nobody imports. An
  // import that closes a circle is drawn and not followed, so each import is looked at once.
  const down = new Map(domains.map((d) => [d.id, [] as string[]]));
  const order: string[] = [];
  const seen = new Map<string, "open" | "done">();
  const visit = (id: string) => {
    seen.set(id, "open");
    for (const e of edges.filter((x) => x.from === id)) {
      if (seen.get(e.to) === "open") continue;
      down.get(id)?.push(e.to);
      if (!seen.has(e.to)) visit(e.to);
    }
    seen.set(id, "done");
    order.unshift(id);
  };
  for (const d of domains) if (!seen.has(d.id)) visit(d.id);
  const depth = new Map(domains.map((d) => [d.id, 0]));
  for (const id of order)
    for (const to of down.get(id) ?? [])
      depth.set(to, Math.max(depth.get(to) ?? 0, (depth.get(id) ?? 0) + 1));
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
      detail: `${files === 0 ? "No analyzer read a file" : "The engine gave no picture of the imports"}, so nothing is drawn and nothing is proved.`,
    };
  if (plan.outcome === "incomplete" || partial.length > 0)
    return {
      label: { text: "Incomplete", tone: "warn" },
      detail: `${partial.map((c) => `${c.language}: ${c.reason ?? `${c.parsed} of ${c.files} files read`}`).join("; ") || (plan.reasons ?? []).join("; ") || "The engine could not read every fact"}. An import that is missing here proves nothing.`,
    };
  const read = `${files} files, ${plan.coverage.map((c) => c.language).join(" and ")}`;
  if (gaps > 0)
    return {
      label: { text: `${gaps} not resolved`, tone: "warn" },
      detail: `${read}. ${gaps} import${gaps === 1 ? "" : "s"} could not be followed to a file, so one that is missing here proves nothing.`,
    };
  return { label: { text: "Every file read", tone: "ok" }, detail: `${read}.` };
}

/** The centre of a node, in a picture 100 wide and `rows` high, for the lines between them. */
export const centre = (n: Pick<GraphNode, "row" | "column" | "width">) => ({
  x: ((n.column + 0.5) / n.width) * 100,
  y: n.row + 0.5,
});
