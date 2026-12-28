/**
 * What of a repository's graph and policy the oracle can judge, and what it cannot.
 *
 * It covers two rule types, `domain-dependencies` and `cycles`, over resolved edges. What it does not
 * cover is refused by name, never judged approximately: a second rule of a type, two domains with one
 * root, a Go file (a Go import names a folder), a coverage choice that depends on globs. The facts are
 * the analyzers'; whether they are complete and trusted stays the host's decision, passed in `gaps`.
 */
import type { GraphInput } from "./contracts.ts";

const KINDS = ["runtime", "type", "dynamic", "build", "test", "unknown"];
const RELATIONS = [
  "import",
  "reexport",
  "require",
  "dynamic-import",
  "module-declaration",
  "use",
  "extern-crate",
  "package-dependency",
  "path",
];
const RULES = ["domain-dependencies", "cycles"];

/** The parts of `comforge-dependency-graph/v1` that are read here. */
export interface GraphFacts {
  readonly analyzers: readonly { readonly id: string; readonly status: string }[];
  readonly files: readonly { readonly path: string; readonly language: string }[];
  readonly edges: readonly {
    readonly from: string;
    readonly to?: string | undefined;
    readonly kind: string;
    readonly relation: string;
    readonly resolution: string;
  }[];
  readonly diagnostics: readonly { readonly kind: string }[];
}
interface PolicyRule {
  readonly id: string;
  readonly type: string;
  readonly severity?: string;
  readonly ignoreKinds?: readonly string[];
  readonly exceptions?: readonly unknown[];
  readonly kinds?: readonly string[];
  readonly relations?: readonly string[];
  readonly scope?: string;
}
/** The parts of `comforge-architecture-policy/v1`, defaults applied, that are read here. */
export interface PolicyFacts {
  readonly domains: readonly {
    readonly id: string;
    readonly root: string;
    readonly mayImport: readonly string[];
  }[];
  readonly analyzers: Readonly<Record<string, unknown>>;
  readonly coverage: {
    readonly require?: readonly string[] | undefined;
    readonly parseFailures: string;
    readonly unresolved: string;
    readonly unsupported: string;
    readonly acknowledged: readonly unknown[];
  };
  readonly rules: readonly PolicyRule[];
}

export type Projection =
  | { readonly ok: true; readonly input: GraphInput; readonly notCovered: readonly string[] }
  | { readonly ok: false; readonly unsupported: readonly string[] };

/** Files that configure an analyzer rather than being source. */
const METADATA = new Set(["toml", "go-mod", "go-work", "go-vendor"]);

export function projectGraph(
  graph: GraphFacts,
  policy: PolicyFacts,
  options: {
    readonly metadataLanguages?: ReadonlySet<string>;
    readonly gaps?: readonly string[];
  } = {},
): Projection {
  const unsupported: string[] = [];
  const metadata = options.metadataLanguages ?? METADATA;
  const one = (type: string): PolicyRule | undefined => {
    const rules = policy.rules.filter((r) => r.type === type);
    if (rules.length > 1) unsupported.push(`${rules.length} rules of type ${type}`);
    return rules[0];
  };
  const domains = one("domain-dependencies");
  const cycles = one("cycles");
  if (!domains && !cycles) unsupported.push("the policy has no rule of a type that is covered");
  if (new Set(policy.domains.map((d) => d.root)).size !== policy.domains.length)
    unsupported.push("two domains with the same root");
  if (new Set(policy.domains.map((d) => d.id)).size !== policy.domains.length)
    unsupported.push("two domains with the same id");
  if (policy.domains.some((d) => d.root === "" || d.root === "."))
    unsupported.push("a domain whose root is the whole repository");

  const files = graph.files.filter((f) => !metadata.has(f.language));
  if (files.some((f) => f.language === "go"))
    unsupported.push("Go files: an import names a folder");
  const index = new Map(files.map((f, i) => [f.path, i]));
  if (index.size !== files.length) unsupported.push("a file that is listed twice");

  const { coverage } = policy;
  const gaps = [...(options.gaps ?? [])];
  const gap = (action: string, what: string, count: number) => {
    if (count === 0 || action === "ignore" || action === "warn") return;
    if (action === "error" || coverage.acknowledged.length > 0)
      unsupported.push(
        `${what} that the policy ${action === "error" ? "reports as errors" : "acknowledges by glob"}`,
      );
    else gaps.push(`${count} ${what}`);
  };
  const failures = graph.diagnostics.filter(
    (d) => d.kind === "parse-error" || d.kind === "read-error",
  );
  gap(coverage.parseFailures, "parse failures", failures.length);
  for (const r of ["unresolved", "unsupported"] as const)
    gap(coverage[r], `${r} imports`, graph.edges.filter((e) => e.resolution === r).length);
  const limits = graph.diagnostics.filter((d) => d.kind === "limit").length;
  if (limits > 0) gaps.push(`${limits} analyzer limits were reached`);

  const edges: number[] = [];
  for (const e of graph.edges) {
    if (e.resolution !== "resolved" || e.to === undefined) continue;
    const from = index.get(e.from);
    const to = index.get(e.to);
    if (from === undefined || to === undefined) continue;
    const kind = KINDS.indexOf(e.kind);
    const relation = RELATIONS.indexOf(e.relation);
    if (kind < 0 || relation < 0) unsupported.push(`an edge of kind ${e.kind}, ${e.relation}`);
    edges.push(from, to, kind, relation);
  }
  if (unsupported.length > 0) return { ok: false, unsupported: [...new Set(unsupported)] };

  const configured = Object.keys(policy.analyzers).filter((k) => policy.analyzers[k] !== undefined);
  const numbers = (names: readonly string[] | undefined, all: string[], otherwise: string[]) =>
    (names ?? otherwise).map((n) => all.indexOf(n));
  return {
    ok: true,
    notCovered: policy.rules.filter((r) => !RULES.includes(r.type)).map((r) => r.id),
    input: {
      domains: policy.domains.map((d) => ({
        id: d.id,
        root: d.root,
        may_import: [...d.mayImport],
      })),
      files: files.map((f) => f.path),
      edges,
      domain_rule: domains !== undefined,
      ignore_kinds: numbers(domains?.ignoreKinds, KINDS, ["type"]),
      exceptions: ((domains?.exceptions ?? []) as { fromDomain: string; toFile: string }[]).map(
        (x) => ({
          from_domain: x.fromDomain,
          to_file: x.toFile,
        }),
      ),
      cycle_rule: cycles !== undefined,
      cycle_kinds: numbers(cycles?.kinds, KINDS, ["runtime"]),
      cycle_relations: numbers(cycles?.relations, RELATIONS, ["import", "reexport", "require"]),
      cycle_owned_only: (cycles?.scope ?? "domains") === "domains",
      required: [...(coverage.require ?? configured)],
      configured,
      analyzers: graph.analyzers.map((a) => ({ id: a.id, status: a.status })),
      gaps,
    },
  };
}
