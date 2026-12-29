/**
 * The architecture engine: domain ownership, permitted dependency directions, cycles, restricted
 * roots, resource and literal ownership, manifest drift and unmodeled dependencies — evaluated on
 * the normalized graph, so the same policy applies to every analyzed language.
 *
 * Graph-wide rules (dependencies between domains, cycles, manifest checks) always see the whole
 * graph; per-file rules only look at staged files in `check`. A rule never reports clean when a
 * fact it needs is missing: unavailable analyzers and configured coverage gaps make the run
 * `incomplete` (see `evaluateCoverage`).
 */
import type { AnalyzerOptions } from "./analyzers.ts";
import {
  buildReport,
  type Finding,
  type Mode,
  type Report,
  VALIDATION_VERSION,
} from "./contracts.ts";
import { domainOf } from "./domains.ts";
import {
  type AnalyzerLoader,
  type EngineContext,
  ExceptionLedger,
  evaluateCoverage,
  expectedGraphFiles,
  finding,
  isAnalyzerMetadata,
  isArchived,
  runAnalyzers,
  rustPathFactsReason,
  scopedFiles,
  selectFiles,
  unconfiguredRequired,
  unusedAcknowledgementFindings,
} from "./engine.ts";
import {
  type DependencyGraph,
  declaresFacts,
  dependencyKey,
  type GraphEdge,
  type GraphSymbol,
  METADATA_LANGUAGES,
} from "./graph.ts";
import { checkSuppliedGraph, withProvenance } from "./graphTrust.ts";
import { basenameOf, compareStrings, dirnameOf, isWithin, matchesAny } from "./paths.ts";
import type { ArchitecturePolicy, ArchitectureRule, Domain, LoadedPolicy } from "./policy.ts";
import type { Repository } from "./repository.ts";
import { matchesAnySpecifier, specifierPatternProblem } from "./specifiers.ts";

type RuleOf<T extends ArchitectureRule["type"]> = Extract<ArchitectureRule, { type: T }>;

interface ArchitectureContext extends EngineContext {
  readonly policy: ArchitecturePolicy;
  readonly graph: DependencyGraph;
  readonly ledger: ExceptionLedger;
  /** Files the analyzers parsed — only these are module nodes for domain reasoning. */
  readonly analyzed: ReadonlySet<string>;
  readonly owner: Map<string, Domain | undefined>;
  /** Graph file → language (how specifiers and exception targets are read). */
  readonly languages: ReadonlyMap<string, string>;
  readonly policyPath: string;
  /** Why a rule could not judge part of its scope; each makes the run `incomplete`. */
  readonly reasons: string[];
}

/**
 * Whether an import's target is judged: every file but an analyzer's own metadata (a `Cargo.toml`). A
 * file that no analyzer lists, such as JSON or a `.js` file beside `.ts` ones, belongs to the domain of
 * its folder like any other.
 */
const isTarget = (ctx: ArchitectureContext, path: string): boolean =>
  ctx.analyzed.has(path) || !ctx.languages.has(path);

function ownerOf(ctx: ArchitectureContext, path: string): Domain | undefined {
  if (!ctx.owner.has(path)) ctx.owner.set(path, domainOf(path, ctx.policy.domains));
  return ctx.owner.get(path);
}

/**
 * Whether an exception or known-edge target names this edge's target: the file itself, or — for a
 * Go import, which names a package — the import path, which covers every file of the package.
 */
function namesTarget(ctx: ArchitectureContext, target: string, e: GraphEdge): boolean {
  return target === e.to || (ctx.languages.get(e.from) === "go" && target === e.specifier);
}

/** Groups edges by dependency (see `dependencyKey`), keeping graph order. */
function byDependency(edges: Iterable<GraphEdge>): GraphEdge[][] {
  const groups = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    const key = dependencyKey(e);
    const group = groups.get(key);
    if (group) group.push(e);
    else groups.set(key, [e]);
  }
  return [...groups.values()];
}

const alsoFiles = (n: number): string =>
  n > 1 ? ` and ${n - 1} other file${n > 2 ? "s" : ""} of the same package` : "";

function edgesFromFiles(ctx: ArchitectureContext, files: readonly string[]): GraphEdge[] {
  const wanted = new Set(files);
  return ctx.graph.edges.filter((e) => wanted.has(e.from));
}

function manifestIntegrity(
  ctx: ArchitectureContext,
  rule: RuleOf<"manifest-integrity">,
): Finding[] {
  const out: Finding[] = [];
  const ids = new Set<string>();
  const roots = new Set<string>();
  const known = new Set(ctx.policy.domains.map((d) => d.id));
  for (const d of ctx.policy.domains) {
    if (ids.has(d.id))
      out.push(
        finding(rule, {
          path: ctx.policyPath,
          code: "duplicate-id",
          message: `domain id "${d.id}" is declared more than once`,
        }),
      );
    ids.add(d.id);
    if (roots.has(d.root))
      out.push(
        finding(rule, {
          path: ctx.policyPath,
          code: "duplicate-root",
          message: `domain root "${d.root}" is declared for more than one domain`,
        }),
      );
    roots.add(d.root);
    if (!ctx.repo.exists(d.root))
      out.push(
        finding(rule, {
          path: ctx.policyPath,
          code: "missing-root",
          message: `domain "${d.id}" declares root "${d.root}", which does not exist`,
        }),
      );
    for (const target of d.mayImport)
      if (!known.has(target))
        out.push(
          finding(rule, {
            path: ctx.policyPath,
            code: "unknown-domain",
            message: `domain "${d.id}" may import "${target}", which is not a declared domain`,
          }),
        );
  }
  for (const r of ctx.policy.declaredRelationships)
    for (const end of [r.from, r.to])
      if (!known.has(end))
        out.push(
          finding(rule, {
            path: ctx.policyPath,
            code: "unknown-domain",
            message: `declared relationship ${r.from} -> ${r.to} names "${end}", which is not a declared domain`,
          }),
        );
  return out;
}

function domainDependencies(
  ctx: ArchitectureContext,
  rule: RuleOf<"domain-dependencies">,
): Finding[] {
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, `${e.fromDomain} → ${e.toFile}`);
  });
  const out: Finding[] = [];
  const candidates = ctx.graph.edges.filter(
    (e) =>
      e.resolution === "resolved" &&
      e.to !== undefined &&
      !rule.ignoreKinds.includes(e.kind) &&
      ctx.analyzed.has(e.from) &&
      isTarget(ctx, e.to),
  );
  for (const group of byDependency(candidates)) {
    // One finding per forbidden target domain of the dependency.
    const violations = new Map<string, { edge: GraphEdge; count: number }>();
    for (const e of group) {
      const to = e.to as string;
      const from = ownerOf(ctx, e.from);
      const target = ownerOf(ctx, to);
      if (!from || !target || from.id === target.id || from.mayImport.includes(target.id)) continue;
      const exception = rule.exceptions.findIndex(
        (x) => x.fromDomain === from.id && namesTarget(ctx, x.toFile, e),
      );
      if (exception !== -1) {
        ctx.ledger.use(rule.id, exception);
        continue;
      }
      const seen = violations.get(target.id);
      if (seen) seen.count++;
      else violations.set(target.id, { edge: e, count: 1 });
    }
    for (const [toId, { edge: e, count }] of violations) {
      const from = ownerOf(ctx, e.from) as Domain;
      out.push(
        finding(rule, {
          path: e.from,
          ...(e.line && { line: e.line }),
          message: `imports "${e.to}"${alsoFiles(count)} (${e.kind} ${e.relation}) — ${from.id} -> ${toId} is not in ${from.id}'s mayImport. ${from.description}`,
        }),
      );
    }
  }
  return out;
}

function cycles(ctx: ArchitectureContext, rule: RuleOf<"cycles">): Finding[] {
  const inScope = (p: string): boolean =>
    ctx.analyzed.has(p) && (rule.scope === "sources" || ownerOf(ctx, p) !== undefined);
  const adjacency = new Map<string, string[]>();
  for (const e of ctx.graph.edges) {
    if (
      e.resolution !== "resolved" ||
      !e.to ||
      !rule.kinds.includes(e.kind) ||
      !rule.relations.includes(e.relation)
    )
      continue;
    if (!inScope(e.from) || !inScope(e.to)) continue;
    const list = adjacency.get(e.from) ?? [];
    list.push(e.to);
    adjacency.set(e.from, list);
  }
  const out: Finding[] = [];
  const reported = new Set<string>();
  const color = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const dfs = (node: string): void => {
    color.set(node, 1);
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      const c = color.get(next);
      if (c === undefined) dfs(next);
      else if (c === 1) {
        const cycle = [...stack.slice(stack.indexOf(next)), next];
        // A Go import names a package (a directory) and reaches each of its files, so one package
        // cycle runs through many file paths: Go files count as their package.
        const unit = (p: string): string =>
          ctx.languages.get(p) === "go" ? `${dirnameOf(p)}/` : p;
        const signature = [...new Set(cycle.map(unit))].sort(compareStrings).join("|");
        if (reported.has(signature)) continue;
        reported.add(signature);
        out.push(
          finding(rule, {
            path: cycle[0] as string,
            message: `file-level dependency cycle: ${cycle.join(" -> ")}`,
          }),
        );
      }
    }
    stack.pop();
    color.set(node, 2);
  };
  for (const file of [...ctx.analyzed].filter(inScope).sort(compareStrings))
    if (!color.has(file)) dfs(file);
  return out;
}

function restrictedDependency(
  ctx: ArchitectureContext,
  rule: RuleOf<"restricted-dependency">,
): Finding[] {
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, `${e.path} → ${e.target}`);
  });
  const out: { finding: Finding; edge: GraphEdge; pattern?: string }[] = [];
  const edges = edgesFromFiles(ctx, scopedFiles(ctx, rule.from)).filter(
    (e) => !rule.ignoreKinds.includes(e.kind),
  );
  for (const group of byDependency(edges)) {
    let first: { edge: GraphEdge; target: string } | undefined;
    let count = 0;
    for (const e of group) {
      // A repository target is a resolved file; a package target is the specifier itself. An
      // external edge never has a file, so it is matched only against `packages`.
      const target =
        e.resolution === "resolved" && e.to && matchesAny(e.to, rule.to)
          ? e.to
          : e.resolution === "external" &&
              matchesAnySpecifier(e.specifier, rule.packages, languageOf(ctx, e.from))
            ? e.specifier
            : undefined;
      if (target === undefined) continue;
      if (e.to && rule.excludeArchivedTargets && isArchived(ctx, e.to)) continue;
      const exception = rule.exceptions.findIndex(
        (x) => x.path === e.from && (x.target === target || namesTarget(ctx, x.target, e)),
      );
      if (exception !== -1) {
        ctx.ledger.use(rule.id, exception);
        continue;
      }
      first ??= { edge: e, target };
      count++;
    }
    if (!first) continue;
    const pattern =
      first.edge.resolution === "external"
        ? rule.packages.find((p) =>
            matchesAnySpecifier(first.edge.specifier, [p], languageOf(ctx, first.edge.from)),
          )
        : undefined;
    out.push({
      edge: first.edge,
      ...(pattern !== undefined && { pattern }),
      finding: finding(rule, {
        path: first.edge.from,
        ...(first.edge.line && { line: first.edge.line }),
        message: `depends on "${first.target}"${alsoFiles(count)}, which this policy forbids for ${rule.from.join(", ")}`,
      }),
    });
  }
  return collapsePathFindings(out);
}

/**
 * Rust `path` edges name a dependency once per distinct path written, so a file with
 * `use std::net;` and `std::net::TcpStream::connect(…)` holds two edges matching `std::net`. One
 * finding per file and matched package pattern: a `path` finding is dropped when another edge of
 * the file already matched that pattern, and further `path` findings of the pattern are counted on
 * the first. Every other finding is unchanged.
 */
function collapsePathFindings(
  items: readonly { finding: Finding; edge: GraphEdge; pattern?: string }[],
): Finding[] {
  const keyOf = (x: { edge: GraphEdge; pattern?: string }) =>
    `${x.edge.from}\u0000${x.edge.kind}\u0000${x.pattern}`;
  const covered = new Set(
    items.filter((x) => x.pattern !== undefined && x.edge.relation !== "path").map(keyOf),
  );
  const firstPath = new Map<string, { finding: Finding; more: number }>();
  const out: Finding[] = [];
  for (const x of items) {
    if (x.pattern === undefined || x.edge.relation !== "path") {
      out.push(x.finding);
      continue;
    }
    const k = keyOf(x);
    if (covered.has(k)) continue;
    const seen = firstPath.get(k);
    if (seen) seen.more++;
    else firstPath.set(k, { finding: x.finding, more: 0 });
  }
  for (const { finding: f, more } of firstPath.values())
    out.push(
      more === 0
        ? f
        : {
            ...f,
            message: `${f.message} (and ${more} more path${more > 1 ? "s" : ""} into it in this file)`,
          },
    );
  return out;
}

function languageOf(ctx: ArchitectureContext, path: string): string | undefined {
  return ctx.languages.get(path);
}

/**
 * Targets a rule names that exist nowhere in the repository (`validate` only, where every file is
 * in scope). A package that is simply never imported is not reported: forbidding an absent
 * dependency is a legitimate, passing policy. A repository glob or a resource file that matches
 * no file is reported, because the rule then cannot fire; a glob that reads like a package name
 * is reported at the rule's severity, since it was almost certainly meant for `packages`.
 */
function unmatchedTargets(ctx: ArchitectureContext, rule: ArchitectureRule): Finding[] {
  if (ctx.mode !== "validate") return [];
  const out: Finding[] = [];
  const globs =
    rule.type === "restricted-dependency"
      ? rule.to
      : rule.type === "resource-ownership"
        ? rule.files
        : [];
  for (const glob of globs) {
    if (selectFiles(ctx, [glob]).length > 0 || ctx.repo.exists(glob)) continue;
    const packageLike =
      rule.type === "restricted-dependency" && specifierPatternProblem(glob) === undefined;
    out.push({
      rule: "policy/unmatched-target",
      type: "policy",
      severity: packageLike ? rule.severity : "warning",
      path: ctx.policyPath,
      code: packageLike ? "package-as-path" : "no-file",
      message: packageLike
        ? `rule "${rule.id}" restricts "${glob}", which matches no repository file and reads as a package name; \`to\` matches repository files only, so list packages in \`packages\``
        : `rule "${rule.id}" names "${glob}", which matches no repository file, so the rule cannot fire — fix or remove it`,
    });
  }
  return out;
}

function isOwner(path: string, owners: readonly { path: string }[]): boolean {
  return owners.some((o) => (o.path.endsWith("/") ? path.startsWith(o.path) : path === o.path));
}

function resourceOwnership(
  ctx: ArchitectureContext,
  rule: RuleOf<"resource-ownership">,
): Finding[] {
  const out: Finding[] = [];
  const files = scopedFiles(ctx, rule.from).filter((f) => !isOwner(f, rule.owners));
  const who =
    rule.owners.length > 0
      ? `only its declared owners may (${rule.owners.map((o) => o.path).join(", ")})`
      : `no file may: ${rule.unowned}`;
  const edges = edgesFromFiles(ctx, files).filter((e) => !rule.ignoreKinds.includes(e.kind));
  const items: { finding: Finding; edge: GraphEdge; pattern?: string }[] = [];
  for (const group of byDependency(edges)) {
    const e = group.find(
      (x) =>
        (x.resolution !== "resolved" &&
          matchesAnySpecifier(x.specifier, rule.specifiers, languageOf(ctx, x.from))) ||
        (x.to !== undefined && rule.files.includes(x.to)),
    );
    if (!e) continue;
    const bySpecifier = e.resolution !== "resolved";
    const pattern = bySpecifier
      ? rule.specifiers.find((p) => matchesAnySpecifier(e.specifier, [p], languageOf(ctx, e.from)))
      : undefined;
    items.push({
      edge: e,
      ...(pattern !== undefined && { pattern }),
      finding: finding(rule, {
        path: e.from,
        ...(e.line && { line: e.line }),
        message: `${bySpecifier ? `uses the resource "${e.specifier}" directly` : `depends on the resource "${e.to}"`}${e.kind === "dynamic" ? " via a dynamic import" : ""} — ${who}`,
      }),
    });
  }
  out.push(...collapsePathFindings(items));
  return out;
}

function literalOwnership(ctx: ArchitectureContext, rule: RuleOf<"literal-ownership">): Finding[] {
  const owners = new Set(rule.owners.map((o) => o.owner));
  const files = new Set(scopedFiles(ctx, rule.from).filter((f) => !owners.has(f)));
  const out: Finding[] = [];
  for (const lit of ctx.graph.literals ?? []) {
    if (!files.has(lit.path)) continue;
    for (const owner of rule.owners) {
      const root = [...owner.roots]
        .sort((a, b) => b.length - a.length)
        .find((r) => lit.value === `${r}/` || lit.value.startsWith(`${r}/`));
      if (!root) continue;
      out.push(
        finding(rule, {
          path: lit.path,
          line: lit.line,
          message: `builds a path from the literal "${root}/", an owned root of ${owner.label} (owned by ${owner.owner}) — a second definition of one layout diverges silently; call ${owner.api.length > 0 ? owner.api.join(", ") : "the owner"} instead`,
        }),
      );
      break;
    }
  }
  return out;
}

function unmappedDirectories(
  ctx: ArchitectureContext,
  rule: RuleOf<"unmapped-directories">,
): Finding[] {
  const roots = ctx.policy.domains.map((d) => d.root);
  const out: Finding[] = [];
  for (const parent of rule.watch) {
    for (const entry of ctx.repo.list(parent)) {
      if (!entry.directory) continue;
      const dir = `${parent}/${entry.name}`;
      if (roots.includes(dir) || roots.some((r) => isWithin(dir, r))) continue;
      const hasSource = ctx.repo
        .list(dir)
        .some((e) => e.file && rule.extensions.some((x) => e.name.endsWith(x)));
      if (!hasSource) continue;
      out.push(
        finding(rule, {
          path: dir,
          message: `directory under ${parent}/ holds source files but no domain owns it — add a domain, or confirm an existing one owns it`,
        }),
      );
    }
  }
  return out;
}

function documentationDrift(
  ctx: ArchitectureContext,
  rule: RuleOf<"documentation-drift">,
): Finding[] {
  const doc = ctx.repo.readText(rule.document);
  if (doc === undefined)
    return [
      finding(rule, {
        path: rule.document,
        code: "document-missing",
        message: `${rule.document} cannot be read, so domain documentation cannot be checked`,
      }),
    ];
  return ctx.policy.domains
    .filter((d) => matchesAny(d.id, rule.domains) && !doc.includes(basenameOf(d.root)))
    .map((d) =>
      finding(rule, {
        path: d.root,
        message: `domain "${d.id}" (${d.root}) is not mentioned in ${rule.document} — the document may be stale`,
      }),
    );
}

function unmodeledDependency(
  ctx: ArchitectureContext,
  rule: RuleOf<"unmodeled-dependency">,
): Finding[] {
  const known = new Set(rule.knownEdges.map((k) => `${k.from}|${k.to}`));
  rule.knownEdges.forEach((k, i) => {
    ctx.ledger.declare(rule.id, i, `${k.from} → ${k.to}`);
  });
  const files = scopedFiles(ctx, rule.watch).filter((f) => !ownerOf(ctx, f));
  const out: Finding[] = [];
  const edges = edgesFromFiles(ctx, files).filter(
    (e) =>
      e.resolution === "resolved" &&
      e.to !== undefined &&
      !rule.ignoreKinds.includes(e.kind) &&
      isTarget(ctx, e.to),
  );
  const reported = new Set<string>();
  for (const e of edges) {
    const to = ownerOf(ctx, e.to as string);
    if (!to) continue;
    const index = rule.knownEdges.findIndex((k) => k.from === e.from && namesTarget(ctx, k.to, e));
    if (index !== -1) ctx.ledger.use(rule.id, index);
    // One finding per dependency and target domain (a Go import fans out to every package file).
    const once = `${dependencyKey(e)}\u0000${to.id}`;
    if (reported.has(once)) continue;
    reported.add(once);
    const isKnown = index !== -1 || known.has(`${e.from}|${e.to}`);
    out.push(
      finding(rule, {
        path: e.from,
        ...(e.line && { line: e.line }),
        code: isKnown ? "known" : "new",
        message: `${isKnown ? "KNOWN" : "NEW"} unmodeled→domain edge: imports "${e.to}"${e.kind === "dynamic" ? " (dynamic)" : ""}, inside ${to.id}, from code no domain owns${isKnown ? "" : " — review it, and record it with a reason if intentional"}`,
      }),
    );
  }
  return out;
}

function bundlerIgnoreLocal(
  ctx: ArchitectureContext,
  rule: RuleOf<"typescript/bundler-ignore-local">,
): Finding[] {
  const files = new Set(scopedFiles(ctx, rule.from));
  const out: Finding[] = [];
  for (const a of ctx.graph.annotations ?? []) {
    if (a.kind !== "bundler-ignore-import" || !files.has(a.path) || a.specifier === undefined)
      continue;
    const relative = a.specifier.startsWith("./") || a.specifier.startsWith("../");
    const alias = rule.localPrefixes.find((p) => a.specifier?.startsWith(p));
    if (!relative && !alias) continue;
    const via = a.detail?.startsWith("via:") ? ` (via the variable "${a.detail.slice(4)}")` : "";
    out.push(
      finding(rule, {
        path: a.path,
        line: a.line,
        message: `dynamic import of the local module "${a.specifier}" carries /* webpackIgnore: true */${via}; it is local because ${relative ? "it is a relative specifier" : `it starts with the local alias "${alias}"`}. The directive hides the module from bundling and output file tracing, so it can be missing at runtime while every static check passes`,
      }),
    );
  }
  return out;
}

const SYMBOL_EXTENSIONS: Readonly<Record<RuleOf<"symbol-usage">["language"], string>> = {
  go: ".go",
};

const sampleOf = (items: readonly string[]): string =>
  `${items.slice(0, 5).join(", ")}${items.length > 5 ? `, … (${items.length} in all)` : ""}`;

/**
 * `symbol-usage`: files in `from` (of the rule's language) may not call or reference the listed
 * package members. Facts come from the graph's symbol list and are trusted only when the
 * language's analyzer declares the `symbols` fact family; otherwise — analyzer not configured,
 * unavailable, or a graph produced without symbol facts — the rule cannot judge its files and the
 * run is incomplete. A fact the analyzer marks `ambiguous` that the rule would match makes the run
 * incomplete too: never a silent pass. One finding per file and member, at its first use.
 */
function symbolUsage(ctx: ArchitectureContext, rule: RuleOf<"symbol-usage">): Finding[] {
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, `${e.path} → ${e.package}.${e.name}`);
  });
  const extension = SYMBOL_EXTENSIONS[rule.language];
  const files = new Set(scopedFiles(ctx, rule.from).filter((f) => f.endsWith(extension)));
  if (files.size === 0) return [];
  if (!declaresFacts(ctx.graph, rule.language, "symbols")) {
    ctx.reasons.push(
      `rule "${rule.id}" needs ${rule.language} symbol facts for ${files.size} file(s), but the graph's ${rule.language} analyzer does not declare them (not configured, unavailable, or a graph produced without them)`,
    );
    return [];
  }
  // Several entries may name one package: their members are merged, never overwritten.
  const wanted = new Map<string, Set<string>>();
  for (const s of rule.symbols) {
    const names = wanted.get(s.package) ?? new Set<string>();
    for (const n of s.names) names.add(n);
    wanted.set(s.package, names);
  }
  const exceptionIndex = new Map<string, number>();
  rule.exceptions.forEach((x, i) => {
    const k = `${x.path}\u0000${x.package}\u0000${x.name}`;
    if (!exceptionIndex.has(k)) exceptionIndex.set(k, i);
  });
  const out: Finding[] = [];
  const unjudged: string[] = [];
  const groups = new Map<string, { first: GraphSymbol; count: number }>();
  for (const s of ctx.graph.symbols ?? []) {
    if (!files.has(s.path) || s.analyzer !== rule.language) continue;
    const names = wanted.get(s.package);
    if (!names || (s.symbol !== "*" && !names.has(s.symbol))) continue;
    if (s.symbol !== "*" && !rule.usages.includes(s.usage)) continue;
    if (rule.ignoreKinds.includes(s.kind)) continue;
    const exception = exceptionIndex.get(`${s.path}\u0000${s.package}\u0000${s.symbol}`) ?? -1;
    if (exception !== -1) {
      ctx.ledger.use(rule.id, exception);
      continue;
    }
    if (s.resolution === "ambiguous") {
      unjudged.push(
        `${s.path}:${s.line} ${s.package}.${s.symbol} (${s.symbol === "*" ? "the import's name is not known statically — give it an explicit name" : s.via === "dot-import" ? "dot import" : "ambiguous name"})`,
      );
      continue;
    }
    const key = `${s.path}\u0000${s.package}\u0000${s.symbol}`;
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { first: s, count: 1 });
  }
  if (unjudged.length > 0)
    ctx.reasons.push(
      `rule "${rule.id}" cannot judge ${unjudged.length} use(s) syntax alone does not bind: ${sampleOf(unjudged)}`,
    );
  for (const { first: s, count } of groups.values()) {
    const more =
      count > 1 ? ` (and ${count - 1} more use${count > 2 ? "s" : ""} in this file)` : "";
    out.push(
      finding(rule, {
        path: s.path,
        line: s.line,
        code: s.usage,
        message: `${s.usage === "call" ? "calls" : "references"} ${s.package}.${s.symbol}${s.via === "selector" ? "" : ` via a ${s.via === "dot-import" ? "dot import" : "go:linkname directive"}`}${more}, which this policy forbids for ${rule.from.join(", ")}`,
      }),
    );
  }
  return out;
}

function runRule(ctx: ArchitectureContext, rule: ArchitectureRule): Finding[] {
  switch (rule.type) {
    case "manifest-integrity":
      return manifestIntegrity(ctx, rule);
    case "domain-dependencies":
      return domainDependencies(ctx, rule);
    case "cycles":
      return cycles(ctx, rule);
    case "restricted-dependency":
      return restrictedDependency(ctx, rule);
    case "resource-ownership":
      return resourceOwnership(ctx, rule);
    case "literal-ownership":
      return literalOwnership(ctx, rule);
    case "unmapped-directories":
      return unmappedDirectories(ctx, rule);
    case "documentation-drift":
      return documentationDrift(ctx, rule);
    case "unmodeled-dependency":
      return unmodeledDependency(ctx, rule);
    case "typescript/bundler-ignore-local":
      return bundlerIgnoreLocal(ctx, rule);
    case "symbol-usage":
      return symbolUsage(ctx, rule);
  }
}

// ---------------------------------------------------------------------------------------------
// Plan: dependency matrix and coupling (evidence for review, never a verdict)
// ---------------------------------------------------------------------------------------------

export interface ArchitecturePlan {
  readonly matrix: Record<string, Record<string, number>>;
  readonly coupling: { domain: string; outgoingFiles: number; incomingFiles: number }[];
  readonly declaredRelationships: ArchitecturePolicy["declaredRelationships"];
}

function buildPlan(ctx: ArchitectureContext): ArchitecturePlan {
  const ids = ctx.policy.domains.map((d) => d.id);
  const matrix: Record<string, Record<string, number>> = {};
  for (const a of ids) matrix[a] = Object.fromEntries(ids.map((b) => [b, 0]));
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  const counted = new Set<string>();
  for (const e of ctx.graph.edges) {
    if (
      e.resolution !== "resolved" ||
      !e.to ||
      e.kind === "type" ||
      !ctx.analyzed.has(e.from) ||
      !isTarget(ctx, e.to)
    )
      continue;
    const from = ownerOf(ctx, e.from);
    const to = ownerOf(ctx, e.to);
    if (!from || !to || from.id === to.id) continue;
    // A dependency counts once per domain pair, however many files of a package it reaches.
    const once = `${dependencyKey(e)}\u0000${to.id}`;
    const row = matrix[from.id];
    if (row && !counted.has(once)) row[to.id] = (row[to.id] ?? 0) + 1;
    counted.add(once);
    outgoing.set(from.id, (outgoing.get(from.id) ?? new Set()).add(e.from));
    incoming.set(to.id, (incoming.get(to.id) ?? new Set()).add(e.to));
  }
  return {
    matrix,
    coupling: ids.map((id) => ({
      domain: id,
      outgoingFiles: outgoing.get(id)?.size ?? 0,
      incomingFiles: incoming.get(id)?.size ?? 0,
    })),
    declaredRelationships: ctx.policy.declaredRelationships,
  };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

const PER_FILE_GLOBS = (rule: ArchitectureRule): readonly string[] => {
  switch (rule.type) {
    case "restricted-dependency":
    case "resource-ownership":
    case "literal-ownership":
    case "typescript/bundler-ignore-local":
    case "symbol-usage":
      return rule.from;
    case "unmodeled-dependency":
      return rule.watch;
    default:
      return [];
  }
};

/** Rule types that read dependency edges (and so Rust `path` edges). */
const EDGE_RULES: ReadonlySet<ArchitectureRule["type"]> = new Set([
  "domain-dependencies",
  "cycles",
  "restricted-dependency",
  "resource-ownership",
  "unmodeled-dependency",
]);

export interface ArchitectureRunOptions {
  readonly repo: Repository;
  readonly loaded: LoadedPolicy<ArchitecturePolicy>;
  readonly mode: Mode;
  readonly graph?: DependencyGraph;
  /** Overrides how analyzers are loaded (tests, or a host that provides its own). */
  readonly loadAnalyzer?: AnalyzerLoader;
}

/** Files the analyzers parse: every domain root's files, `sources`, and per-file rule scopes. */
export function analysisFiles(base: EngineContext, policy: ArchitecturePolicy): string[] {
  const globs = [
    ...policy.domains.map((d) => (base.repo.isDirectory(d.root) ? `${d.root}/**` : d.root)),
    ...policy.sources,
  ];
  const files = new Set(selectFiles(base, globs));
  for (const rule of policy.rules)
    for (const f of scopedFiles(base, PER_FILE_GLOBS(rule))) files.add(f);
  return [...files].sort(compareStrings);
}

/**
 * The graph `architecture graph` exports: what the policy's analyzers produce, with content
 * digests and provenance, so the same graph can later be supplied (`--graph`) and verified.
 */
export async function exportArchitectureGraph(
  repo: Repository,
  loaded: LoadedPolicy<ArchitecturePolicy>,
  load?: AnalyzerLoader,
): Promise<DependencyGraph> {
  const graph = await buildArchitectureGraph(repo, loaded.policy, "validate", load);
  return withProvenance(graph, repo, loaded.identity.digest, VALIDATION_VERSION);
}

/** Builds the graph a policy needs (used by `run` and by `architecture graph`). */
export async function buildArchitectureGraph(
  repo: Repository,
  policy: ArchitecturePolicy,
  mode: Mode,
  load?: AnalyzerLoader,
): Promise<DependencyGraph> {
  const base: EngineContext = {
    repo,
    mode,
    files: policy.files,
    staged: mode === "check" ? repo.staged() : [],
  };
  const literalPrefixes = policy.rules.flatMap((r) =>
    r.type === "literal-ownership" ? r.owners.flatMap((o) => o.roots.map((x) => `${x}/`)) : [],
  );
  return runAnalyzers(
    repo,
    policy.analyzers as Partial<AnalyzerOptions>,
    analysisFiles(base, policy),
    {
      ...(literalPrefixes.length > 0 && { literalPrefixes }),
      annotations: policy.rules.some((r) => r.type === "typescript/bundler-ignore-local"),
      symbols: policy.rules.some((r) => r.type === "symbol-usage"),
    },
    load,
  );
}

export async function runArchitecture(options: ArchitectureRunOptions): Promise<Report> {
  const { repo, loaded, mode } = options;
  const policy = loaded.policy;
  const staged = mode === "check" ? repo.staged() : [];
  const base: EngineContext = { repo, mode, files: policy.files, staged };
  const configured = Object.keys(policy.analyzers);
  // A required analyzer the policy does not configure is a fault of the policy itself, judged
  // before anything is staged-scoped: `check` never skips it.
  const unconfigured = unconfiguredRequired(policy.coverage, configured);

  if (mode === "check" && unconfigured.length === 0) {
    const relevant = (p: string): boolean =>
      p === loaded.identity.path ||
      isAnalyzerMetadata(p, policy.analyzers as Partial<AnalyzerOptions>) ||
      policy.domains.some((d) => isWithin(p, d.root)) ||
      matchesAny(p, policy.relevantPaths) ||
      policy.rules.some((r) => matchesAny(p, PER_FILE_GLOBS(r)));
    if (
      !staged.some(
        (c) => relevant(c.path) || (c.renamedFrom !== undefined && relevant(c.renamedFrom)),
      )
    )
      return buildReport({
        engine: "architecture",
        mode,
        policy: loaded.identity,
        findings: [],
        rules: policy.rules.length,
        skipped: true,
        reasons: ["no staged change touches an architecture-relevant path"],
      });
  }

  const graph =
    options.graph ?? (await buildArchitectureGraph(repo, policy, mode, options.loadAnalyzer));
  const supplied = options.graph
    ? checkSuppliedGraph(options.graph, repo, {
        graphImport: policy.graphImport,
        policyDigest: loaded.identity.digest,
        expectedFiles: expectedGraphFiles(
          analysisFiles(base, policy),
          policy.analyzers as Partial<AnalyzerOptions>,
        ),
      })
    : undefined;
  const analyzed = new Set(
    graph.files.filter((f) => !METADATA_LANGUAGES.has(f.language)).map((f) => f.path),
  );
  const scope = new Set(mode === "check" ? staged.map((c) => c.path) : analyzed);
  const coverage = evaluateCoverage(graph, policy.coverage, {
    configured,
    analyzersRan: true,
    mode,
    ...(mode === "check" && { inScope: (p: string) => scope.has(p) }),
  });
  const reasons = [...coverage.reasons, ...(supplied?.reasons ?? [])];
  // A graph from elsewhere may predate Rust qualified-path facts: its absence of `path` edges
  // proves nothing, so dependency rules over its Rust files cannot be judged.
  const stale = options.graph ? rustPathFactsReason(graph) : undefined;
  if (stale && policy.rules.some((r) => EDGE_RULES.has(r.type))) reasons.push(stale);

  const ctx: ArchitectureContext = {
    ...base,
    policy,
    graph,
    ledger: new ExceptionLedger(),
    analyzed,
    owner: new Map(),
    languages: new Map(graph.files.map((f) => [f.path, f.language])),
    policyPath: loaded.identity.path,
    reasons,
  };
  const findings: Finding[] = [...coverage.findings];
  for (const rule of policy.rules)
    findings.push(...runRule(ctx, rule), ...unmatchedTargets(ctx, rule));
  if (mode === "validate")
    findings.push(
      ...ctx.ledger.unusedFindings(),
      ...unusedAcknowledgementFindings(coverage.unusedAcknowledgements),
    );
  return buildReport({
    engine: "architecture",
    mode,
    policy: loaded.identity,
    findings,
    rules: policy.rules.length,
    reasons,
    coverage: coverage.coverage,
    ...(mode === "plan" && { plan: buildPlan(ctx) }),
  });
}
