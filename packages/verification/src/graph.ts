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
  readonly analyzers: readonly {
    readonly id: string;
    readonly status: string;
    readonly facts?: readonly string[] | undefined;
  }[];
  readonly files: readonly {
    readonly path: string;
    readonly analyzer?: string | undefined;
    readonly language: string;
    readonly parsed?: boolean | undefined;
  }[];
  readonly edges: readonly {
    readonly from: string;
    readonly to?: string | undefined;
    readonly specifier?: string | undefined;
    readonly kind: string;
    readonly relation: string;
    readonly resolution: string;
  }[];
  readonly diagnostics: readonly {
    readonly kind: string;
    readonly analyzer?: string | undefined;
  }[];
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
  | {
      readonly ok: true;
      readonly input: GraphInput;
      /** The types of rule that are judged. */
      readonly asked: readonly string[];
      /** Rules of the policy that are not, by id. */
      readonly notCovered: readonly string[];
      /** Incomplete facts that the policy lets pass: a proof is in spite of them. */
      readonly tolerated: readonly string[];
    }
  | { readonly ok: false; readonly unsupported: readonly string[] };

/** Files that configure an analyzer rather than being source. */
const METADATA = new Set(["toml", "go-mod", "go-work", "go-vendor"]);

export function projectGraph(
  graph: GraphFacts,
  policy: PolicyFacts,
  options: {
    readonly metadataLanguages?: ReadonlySet<string>;
    readonly gaps?: readonly string[];
    readonly tolerated?: readonly string[];
  } = {},
): Projection {
  const unsupported: string[] = [];
  const metadata = options.metadataLanguages ?? METADATA;
  // A warning fails nothing, so a rule that only warns is not asked: it is named with the rest.
  const asked = policy.rules.filter((r) => RULES.includes(r.type) && r.severity !== "warning");
  const one = (type: string): PolicyRule | undefined => {
    const rules = asked.filter((r) => r.type === type);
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
  if (
    policy.domains.some(
      (d) => d.root.endsWith("/") || d.root.includes("//") || d.root.startsWith("./"),
    )
  )
    unsupported.push(
      "a domain whose root is not written plainly (a slash at its end, or ./ before it)",
    );

  const files = graph.files.filter((f) => !metadata.has(f.language));
  // A Go import names a package; the graph has it as an edge to each file of the package, with the
  // import path as its specifier, so the rules about files say the same of it.
  const go = new Set(files.filter((f) => f.language === "go").map((f) => f.path));
  const index = new Map(files.map((f, i) => [f.path, i]));
  if (index.size !== files.length) unsupported.push("a file that is listed twice");
  // Facts count for the files of the analyzer that has them, not for another one's.
  const complete = new Set(
    graph.analyzers.filter((a) => a.facts?.includes("qualified-paths")).map((a) => a.id),
  );
  if (files.some((f) => f.language === "rust" && !complete.has(f.analyzer ?? "rust")))
    unsupported.push("Rust files without the facts about paths written outside `use`");

  const { coverage } = policy;
  const gaps = [...(options.gaps ?? [])];
  const configured = Object.keys(policy.analyzers).filter((k) => policy.analyzers[k] !== undefined);
  const required = coverage.require ?? configured;
  const tolerated = [...(options.tolerated ?? [])];
  const gap = (action: string, what: string, count: number) => {
    if (count === 0) return;
    if (action === "ignore" || action === "warn") {
      tolerated.push(`${count} ${what}`);
      return;
    }
    if (action === "error" || coverage.acknowledged.length > 0)
      unsupported.push(
        `${what} that the policy ${action === "error" ? "reports as errors" : "acknowledges by glob"}`,
      );
    else gaps.push(`${count} ${what}`);
  };
  const failures = graph.diagnostics.filter(
    (d) => d.kind === "parse-error" || d.kind === "read-error",
  );
  // A manifest that could not be read is one too: imports are resolved by it.
  const unparsed = graph.files.filter((f) => f.parsed === false);
  gap(coverage.parseFailures, "parse failures", Math.max(failures.length, unparsed.length));
  // An analyzer may tell of what it could not resolve without an edge for it. `architecture` counts both
  // kinds of such words as unsupported syntax, and so does this.
  const told = { unresolved: [] as string[], unsupported: ["unsupported-syntax", "unresolved"] };
  for (const r of ["unresolved", "unsupported"] as const)
    gap(
      coverage[r],
      `${r} imports`,
      graph.edges.filter((e) => e.resolution === r).length +
        graph.diagnostics.filter((d) => told[r].includes(d.kind)).length,
    );
  // Partial for a reason that is told is counted above, under what the reason is about.
  for (const a of graph.analyzers) {
    const told =
      graph.diagnostics.some((d) => (d.analyzer ?? a.id) === a.id) ||
      unparsed.some((f) => (f.analyzer ?? a.id) === a.id);
    if (a.status === "partial" && !told)
      gaps.push(`analyzer ${a.id} calls itself partial and does not say of what`);
    if (!["complete", "partial"].includes(a.status) && !required.includes(a.id))
      tolerated.push(`analyzer ${a.id} is ${a.status}`);
  }
  const limits = graph.diagnostics.filter((d) => d.kind === "limit").length;
  if (limits > 0) gaps.push(`${limits} analyzer limits were reached`);

  /**
   * A file that is imported and not listed (JSON, CSS, a language that no analyzer reads) is a file of
   * its domain like any other: it is added. One that imports and is not listed is a hole in the facts.
   */
  const paths = files.map((f) => f.path);
  const skip = new Set(graph.files.filter((f) => metadata.has(f.language)).map((f) => f.path));
  // Asked of what is listed, before anything is added: an importer may be somebody else's target too, and
  // what it imports may be anything.
  const strays = new Set(
    graph.edges.map((e) => e.from).filter((from) => !index.has(from) && !skip.has(from)),
  );
  const edges: number[] = [];
  for (const e of graph.edges) {
    if (e.resolution !== "resolved" || e.to === undefined || skip.has(e.from) || skip.has(e.to))
      continue;
    const from = index.get(e.from);
    if (from === undefined || strays.has(e.from)) continue;
    let to = index.get(e.to);
    if (to === undefined) {
      to = paths.push(e.to) - 1;
      index.set(e.to, to);
    }
    const kind = KINDS.indexOf(e.kind);
    const relation = RELATIONS.indexOf(e.relation);
    if (kind < 0 || relation < 0) unsupported.push(`an edge of kind ${e.kind}, ${e.relation}`);
    edges.push(from, to, kind, relation);
  }
  // An exception of a Go import may name the import path instead of a file: it is each file behind it. It
  // excuses imports by that path only, so where its domain imports one of these files in another way as well,
  // by another path or from another language, files cannot say it, and nothing is said.
  const behind = new Map<string, Set<string>>();
  for (const e of graph.edges)
    if (e.to !== undefined && e.specifier !== undefined && go.has(e.from))
      behind.set(e.specifier, (behind.get(e.specifier) ?? new Set()).add(e.to));
  const excepted = (domains?.exceptions ?? []) as { fromDomain: string; toFile: string }[];
  const ownerOf = (file: string) =>
    policy.domains
      .filter((d) => file === d.root || file.startsWith(`${d.root}/`))
      .sort((a, b) => b.root.length - a.root.length)[0]?.id;
  for (const x of excepted) {
    const files = behind.get(x.toFile);
    const otherwise = (e: GraphFacts["edges"][number]) =>
      e.to !== undefined &&
      files?.has(e.to) &&
      !(go.has(e.from) && e.specifier === x.toFile) &&
      ownerOf(e.from) === x.fromDomain;
    if (files && graph.edges.some(otherwise))
      unsupported.push(
        `an exception for ${x.toFile}, whose files are imported by another path as well`,
      );
  }
  if (strays.size > 0) gaps.push(`${strays.size} files import something and are not listed`);
  if (unsupported.length > 0) return { ok: false, unsupported: [...new Set(unsupported)] };

  const numbers = (names: readonly string[] | undefined, all: string[], otherwise: string[]) =>
    (names ?? otherwise).map((n) => all.indexOf(n));
  return {
    ok: true,
    asked: asked.map((r) => r.type),
    tolerated,
    notCovered: policy.rules.filter((r) => !asked.includes(r)).map((r) => r.id),
    input: {
      domains: policy.domains.map((d) => ({
        id: d.id,
        root: d.root,
        may_import: [...d.mayImport],
      })),
      files: paths,
      edges,
      domain_rule: domains !== undefined,
      ignore_kinds: numbers(domains?.ignoreKinds, KINDS, ["type"]),
      exceptions: excepted.flatMap((x) =>
        [x.toFile, ...(behind.get(x.toFile) ?? [])].map((to_file) => ({
          from_domain: x.fromDomain,
          to_file,
        })),
      ),
      cycle_rule: cycles !== undefined,
      cycle_kinds: numbers(cycles?.kinds, KINDS, ["runtime"]),
      cycle_relations: numbers(cycles?.relations, RELATIONS, ["import", "reexport", "require"]),
      cycle_owned_only: (cycles?.scope ?? "domains") === "domains",
      required: [...required],
      configured,
      analyzers: graph.analyzers.map((a) => ({ id: a.id, status: a.status })),
      gaps,
    },
  };
}
