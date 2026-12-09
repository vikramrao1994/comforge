/**
 * The repository hygiene engine: protected artifacts, archive boundaries, command targets,
 * documentation and comment references, content duplicates, size limits, required metadata and
 * version pins — each a generic rule type a policy instantiates.
 *
 * Read-only by construction: it reports, and `plan` classifies; nothing is deleted, archived,
 * rewritten or fixed. Cleanup stays an owner decision.
 */
import type { AnalyzerOptions } from "./analyzers.ts";
import { buildReport, type Finding, type Mode, type Report } from "./contracts.ts";
import {
  type AnalyzerLoader,
  type CoverageOutcome,
  type EngineContext,
  ExceptionLedger,
  evaluateCoverage,
  expectedGraphFiles,
  finding,
  isAnalyzerMetadata,
  isArchived,
  probeAnalyzers,
  requiredAnalyzers,
  runAnalyzers,
  rustPathFactsReason,
  scopedFiles,
  selectFiles,
  stagedFiles,
  unconfiguredRequired,
  unusedAcknowledgementFindings,
} from "./engine.ts";
import { type ManifestVerification, verifyEvidenceManifests } from "./evidenceManifest.ts";
import {
  type DependencyGraph,
  dependencyKey,
  emptyGraph,
  type GraphEdge,
  mergeGraphs,
} from "./graph.ts";
import { checkSuppliedGraph } from "./graphTrust.ts";
import { basenameOf, compareStrings, compileRegex, dirnameOf, matchesAny } from "./paths.ts";
import type { HygienePolicy, HygieneRule, LoadedPolicy } from "./policy.ts";
import type { Repository } from "./repository.ts";
import {
  cStyleComments,
  fileReferencePattern,
  fileReferencesIn,
  findReferences,
  frontmatterField,
  hashComments,
  parseMetadataBlock,
  referencePattern,
  regionPattern,
} from "./text.ts";

type RuleOf<T extends HygieneRule["type"]> = Extract<HygieneRule, { type: T }>;

interface HygieneContext extends EngineContext {
  readonly policy: HygienePolicy;
  readonly ledger: ExceptionLedger;
  /** Present when an import-based rule is configured. */
  readonly graph?: DependencyGraph;
  /** Why a rule could not prove its result; makes the report `incomplete`. */
  readonly reasons: string[];
  /** A trusted, immutable retained-base commit for durable archive anchors (see `HygieneRunOptions`). */
  readonly retainedBase?: string;
}

const regex = (source: string, flags = ""): RegExp => {
  const r = compileRegex(source, flags);
  if (typeof r === "string") throw new Error(`policy regex was validated at load: ${r}`);
  return r;
};

type PathSetEntry = HygienePolicy["pathSets"][string][number];

function inSet(entry: PathSetEntry, path: string): boolean {
  if ("path" in entry) return entry.path === path;
  if ("glob" in entry) return matchesAny(path, [entry.glob]);
  return regex(entry.regex, entry.flags).test(path);
}

function isLocalOnly(policy: HygienePolicy, path: string): boolean {
  return matchesAny(path, policy.localOnly.patterns) && !policy.localOnly.tracked.includes(path);
}

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

function pathExists(ctx: HygieneContext, rule: RuleOf<"path-exists">): Finding[] {
  return (ctx.policy.pathSets[rule.set] ?? []).flatMap((entry) =>
    "path" in entry && !ctx.repo.exists(entry.path)
      ? [
          finding(rule, {
            path: entry.path,
            message: `protected path is missing: ${entry.path} (${entry.reason})`,
          }),
        ]
      : [],
  );
}

function protectedChange(ctx: HygieneContext, rule: RuleOf<"protected-change">): Finding[] {
  const out: Finding[] = [];
  for (const change of ctx.staged) {
    if (change.status !== "D" && change.status !== "R") continue;
    if (!rule.changes.includes(change.status)) continue;
    const checked = change.status === "R" ? (change.renamedFrom ?? change.path) : change.path;
    const entry = (ctx.policy.pathSets[rule.set] ?? []).find((e) => inSet(e, checked));
    if (!entry) continue;
    out.push(
      finding(rule, {
        path: checked,
        code: change.status === "D" ? "deleted" : "renamed",
        message: `${checked} is staged as ${change.status === "D" ? "deleted" : "renamed/moved"} (${entry.reason}) — protected paths change only in an explicitly reviewed change`,
      }),
    );
  }
  return out;
}

/**
 * Verifies a rule's evidence manifests once per run. In `check` mode only when a manifest is
 * staged or a staged source cites a missing target (resolved lazily by the caller), so an
 * unrelated commit never pays for a full blob read.
 */
function archiveVerification(
  ctx: HygieneContext,
  rule: RuleOf<"reference-integrity">,
): { findings: Finding[]; verification: ManifestVerification } | undefined {
  if (!rule.archive) return undefined;
  const verification = verifyEvidenceManifests(
    ctx.repo,
    rule.archive.manifests,
    rule.archive.roots,
    {
      anchor: rule.archive.anchor,
      ...(ctx.retainedBase !== undefined && { retainedBase: ctx.retainedBase }),
      ...(rule.archive.limits && { limits: rule.archive.limits }),
    },
  );
  for (const r of verification.reasons) ctx.reasons.push(`${rule.id}: ${r}`);
  const findings = verification.problems.map((p) =>
    finding(rule, {
      path: p.manifest,
      code: p.code,
      message: p.message,
    }),
  );
  return { findings, verification };
}

function referenceIntegrity(ctx: HygieneContext, rule: RuleOf<"reference-integrity">): Finding[] {
  const pattern = referencePattern(rule.references.prefixes, rule.references.extensions);
  const regions = rule.ignoreRegions.map((r) => regionPattern(r.start, r.end));
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, `${e.path} → ${e.target}`);
  });
  const out: Finding[] = [];
  let archive: ReturnType<typeof archiveVerification>;
  let archiveRan = false;
  const runArchive = () => {
    if (!archiveRan) {
      archiveRan = true;
      archive = archiveVerification(ctx, rule);
      if (archive) out.push(...archive.findings);
    }
    return archive;
  };
  if (
    rule.archive &&
    (ctx.mode === "validate" || ctx.staged.some((c) => rule.archive?.manifests.includes(c.path)))
  )
    runArchive();
  for (const file of scopedFiles(ctx, rule.sources)) {
    const content = ctx.repo.readText(file);
    if (content === undefined) continue;
    for (const target of findReferences(content, pattern, regions)) {
      const localOnly = isLocalOnly(ctx.policy, target);
      if (rule.targets === "local-only") {
        if (localOnly && !ctx.repo.exists(target))
          out.push(
            finding(rule, {
              path: file,
              code: "local-only-absent",
              message: `references local-only output "${target}", which is not present in this checkout — expected where that output was never generated; check the reference if it should exist`,
            }),
          );
        continue;
      }
      const exception = rule.exceptions.findIndex((e) => e.path === file && e.target === target);
      if (exception !== -1) {
        ctx.ledger.use(rule.id, exception);
        continue;
      }
      if (localOnly || ctx.repo.exists(target)) continue;
      const entry = rule.archive ? runArchive()?.verification.entries.get(target) : undefined;
      if (entry?.state === "verified") continue;
      // Unverified (Git could not answer) is reported once as an incomplete reason, not a pass.
      if (entry?.state === "unverified") continue;
      out.push(
        finding(rule, {
          path: file,
          code: entry ? "archive-failed" : "missing",
          message: entry
            ? `references "${target}", archived in ${entry.manifest}, but that entry failed verification`
            : `references "${target}", which does not exist`,
        }),
      );
    }
  }
  return out;
}

function commandTarget(ctx: HygieneContext, rule: RuleOf<"command-target">): Finding[] {
  const text = ctx.repo.readText(rule.manifest);
  let manifest: { scripts?: Record<string, unknown> };
  try {
    if (text === undefined) throw new Error("unreadable");
    manifest = JSON.parse(text) as typeof manifest;
  } catch {
    return [
      finding(rule, {
        path: rule.manifest,
        code: "unreadable",
        message: `${rule.manifest} could not be read or parsed`,
      }),
    ];
  }
  const out: Finding[] = [];
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    if (typeof command !== "string") continue;
    for (const token of command.split(/\s+/).filter((t) => t.includes("/"))) {
      const cleaned = token.replace(/^["']|["']$/g, "");
      const archived = rule.archive && isArchived(ctx, cleaned);
      if (!archived && !matchesAny(cleaned, rule.targets)) continue;
      out.push(
        finding(rule, {
          path: rule.manifest,
          message: `script "${name}" targets ${archived ? "an archived" : "a restricted"} path (${cleaned}) — archived or restricted code must not be a supported command`,
        }),
      );
    }
  }
  return out;
}

function edgesFrom(ctx: HygieneContext, files: readonly string[]): Map<string, GraphEdge[]> {
  const wanted = new Set(files);
  const byFile = new Map<string, GraphEdge[]>();
  for (const e of ctx.graph?.edges ?? []) {
    if (!wanted.has(e.from)) continue;
    const list = byFile.get(e.from) ?? [];
    list.push(e);
    byFile.set(e.from, list);
  }
  return byFile;
}

function importRestriction(ctx: HygieneContext, rule: RuleOf<"import-restriction">): Finding[] {
  const files = scopedFiles(ctx, rule.from);
  const specifier = rule.specifier ? regex(rule.specifier.regex, rule.specifier.flags) : undefined;
  const out: Finding[] = [];
  for (const [file, edges] of edgesFrom(ctx, files)) {
    // One finding per dependency: a Go import resolves to every file of the imported package.
    const seen = new Set<string>();
    for (const e of edges) {
      const archivedTarget = rule.archive && e.to !== undefined && isArchived(ctx, e.to);
      const restrictedTarget = e.to !== undefined && matchesAny(e.to, rule.targets);
      const restrictedSpecifier = specifier?.test(e.specifier) ?? false;
      if (!archivedTarget && !restrictedTarget && !restrictedSpecifier) continue;
      const key = dependencyKey(e);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(
        finding(rule, {
          path: file,
          ...(e.line && { line: e.line }),
          message: `imports "${e.specifier}"${e.to && e.to !== e.specifier ? ` (${e.to})` : ""} — ${archivedTarget ? "an archived path is historical-only and never an active dependency" : "a restricted import target"}`,
        }),
      );
    }
  }
  return out;
}

function restrictedSymbolImport(
  ctx: HygieneContext,
  rule: RuleOf<"restricted-symbol-import">,
): Finding[] {
  const candidates = selectFiles(ctx, rule.files).filter((f) => !rule.exempt.includes(f));
  const files =
    ctx.mode === "check"
      ? candidates.filter((f) => ctx.staged.some((c) => c.path === f && c.status !== "D"))
      : candidates;
  const out: Finding[] = [];
  for (const [file, edges] of edgesFrom(ctx, files)) {
    const imported = new Set(
      edges.filter((e) => e.relation !== "reexport").flatMap((e) => e.names ?? []),
    );
    for (const name of rule.names) {
      if (!imported.has(name)) continue;
      out.push(
        finding(rule, {
          path: file,
          message: `imports "${name}" directly — this file must reuse the owning abstraction instead of the restricted primitive`,
        }),
      );
    }
  }
  return out;
}

function versionPins(ctx: HygieneContext, rule: RuleOf<"version-pin-consistency">): Finding[] {
  const all = rule.sources.flatMap((s) => s.files);
  if (ctx.mode === "check" && !ctx.staged.some((c) => matchesAny(c.path, all))) return [];
  const pins = rule.sources.map((source) => {
    const pattern = regex(
      source.regex,
      source.flags.includes("g") ? source.flags : `${source.flags}g`,
    );
    return selectFiles(ctx, source.files).flatMap((file) => {
      const content = ctx.repo.readText(file) ?? "";
      return [...content.matchAll(pattern)].map((m) => ({ file, version: m[1] ?? "" }));
    });
  });
  const primary = pins[0] ?? [];
  if (primary.length === 0) return [];
  const exact = regex(rule.exact);
  const reference = primary[0]?.version ?? "";
  const out: Finding[] = [];
  const flat = pins.flat();
  for (const pin of flat)
    if (!exact.test(pin.version))
      out.push(
        finding(rule, {
          path: pin.file,
          code: "inexact",
          message: `${rule.subject} pinned as "${pin.version}" — must be an exact version so every environment runs the same release`,
        }),
      );
  for (const pin of flat)
    if (exact.test(pin.version) && exact.test(reference) && pin.version !== reference)
      out.push(
        finding(rule, {
          path: pin.file,
          code: "drift",
          message: `${rule.subject} ${pin.version} differs from the reference ${reference} (${primary[0]?.file}) — change them together`,
        }),
      );
  return out;
}

function addedFiles(ctx: HygieneContext, globs: readonly string[]): string[] {
  return ctx.staged
    .filter((c) => c.status === "A" && matchesAny(c.path, globs) && !isArchived(ctx, c.path))
    .map((c) => c.path);
}

function unreferencedNewFile(
  ctx: HygieneContext,
  rule: RuleOf<"unreferenced-new-file">,
): Finding[] {
  const added = addedFiles(ctx, rule.files);
  if (added.length === 0) return [];
  const haystack = selectFiles(ctx, rule.haystack);
  const out: Finding[] = [];
  for (const file of added) {
    const name = basenameOf(file);
    const referenced = haystack.some(
      (h) => h !== file && (ctx.repo.readText(h) ?? "").includes(name),
    );
    if (!referenced)
      out.push(
        finding(rule, {
          path: file,
          message:
            "new file is referenced nowhere it is expected to be — check whether an existing tool already covers it, and cite it where it is used",
        }),
      );
  }
  return out;
}

function largeFile(ctx: HygieneContext, rule: RuleOf<"large-file">): Finding[] {
  const allowed = new Set(rule.allow.map((a) => a.path));
  const out: Finding[] = [];
  for (const change of ctx.staged) {
    if (change.status === "D" || matchesAny(change.path, rule.exclude) || allowed.has(change.path))
      continue;
    const size = ctx.repo.size(change.path);
    if (size === undefined || size <= rule.maxBytes) continue;
    out.push(
      finding(rule, {
        path: change.path,
        message: `staged file is ${(size / 1_000_000).toFixed(1)} MB, above the ${(rule.maxBytes / 1_000_000).toFixed(1)} MB limit — commit generated output only if it cannot be regenerated, or allow it with a reason`,
      }),
    );
  }
  return out;
}

function duplicateContent(ctx: HygieneContext, rule: RuleOf<"duplicate-content">): Finding[] {
  const out: Finding[] = [];
  for (const file of addedFiles(ctx, rule.files)) {
    const hash = ctx.repo.sha256(file);
    if (!hash) continue;
    const dir = dirnameOf(file);
    const siblings = ctx.repo.walk([dir], {
      ignoreDirectories: ctx.files.ignoreDirectories,
      archiveDirectories: ctx.files.archive.directoryNames,
    });
    const same = siblings.find((other) => other !== file && ctx.repo.sha256(other) === hash);
    if (same)
      out.push(
        finding(rule, {
          path: file,
          message: `byte-identical to ${same} — reference the existing file instead of adding a copy`,
        }),
      );
  }
  return out;
}

function requiredPattern(ctx: HygieneContext, rule: RuleOf<"required-pattern">): Finding[] {
  const pattern = regex(rule.regex, rule.flags);
  return addedFiles(ctx, rule.files).flatMap((file) => {
    const content = ctx.repo.readText(file);
    return content !== undefined && !pattern.test(content)
      ? [finding(rule, { path: file, message: "new file does not contain the required marker" })]
      : [];
  });
}

function metadataBlock(ctx: HygieneContext, rule: RuleOf<"metadata-block">): Finding[] {
  const out: Finding[] = [];
  for (const file of addedFiles(ctx, rule.files)) {
    const content = ctx.repo.readText(file);
    if (content === undefined) continue;
    const values = parseMetadataBlock(
      content,
      rule.marker,
      rule.fields.map((f) => f.name),
    );
    if (!values) {
      out.push(
        finding(rule, {
          path: file,
          code: "missing",
          message: `new file has no ${rule.marker} metadata block (${rule.fields
            .filter((f) => f.required)
            .map((f) => f.name)
            .join(", ")})`,
        }),
      );
      continue;
    }
    const errors: string[] = [];
    for (const field of rule.fields) {
      const value = values[field.name];
      if (value === undefined) {
        if (field.required) errors.push(`missing required field: ${field.name}`);
      } else if (field.allowed && !field.allowed.includes(value)) {
        errors.push(
          `invalid ${field.name} value "${value}" — must be one of: ${field.allowed.join(", ")}`,
        );
      }
    }
    if (errors.length > 0)
      out.push(
        finding(rule, {
          path: file,
          code: "malformed",
          message: `${rule.marker} metadata block present but malformed: ${errors.join("; ")}`,
        }),
      );
  }
  return out;
}

function frontmatterRule(ctx: HygieneContext, rule: RuleOf<"frontmatter-field">): Finding[] {
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, e.path);
  });
  const out: Finding[] = [];
  for (const file of selectFiles(ctx, rule.files)) {
    const exception = rule.exceptions.findIndex((e) => e.path === file);
    if (exception !== -1) {
      ctx.ledger.use(rule.id, exception);
      continue;
    }
    const content = ctx.repo.readText(file);
    if (content === undefined) continue;
    const value = frontmatterField(content, rule.field);
    if (value !== null && !rule.disallow.includes(value)) continue;
    out.push(
      finding(rule, {
        path: file,
        code: value === null ? "missing" : "disallowed",
        message:
          value === null
            ? `declares no \`${rule.field}:\` in its frontmatter`
            : `declares \`${rule.field}: ${value}\`, which the policy disallows`,
      }),
    );
  }
  return out;
}

function suffixIndex(paths: readonly string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const p of paths) {
    const segments = p.split("/");
    for (let i = 0; i < segments.length; i++) {
      const suffix = segments.slice(i).join("/");
      if (!index.has(suffix)) index.set(suffix, p);
    }
  }
  return index;
}

function deletedReference(ctx: HygieneContext, rule: RuleOf<"deleted-reference">): Finding[] {
  rule.exceptions.forEach((e, i) => {
    ctx.ledger.declare(rule.id, i, `${e.path} → ${e.target}`);
  });
  const tracked = ctx.repo.tracked();
  const candidates =
    ctx.mode === "check" ? ctx.staged.filter((c) => c.status !== "D").map((c) => c.path) : tracked;
  const sources = candidates.filter(
    (p) => matchesAny(p, rule.sources) && !matchesAny(p, rule.exclude),
  );
  const pattern = fileReferencePattern(
    rule.extensions,
    rule.aliases.map((a) => a.prefix),
  );
  const normalize = (target: string): string => {
    const stripped = target.replace(/^(?:\.{1,2}\/)+/, "");
    const alias = rule.aliases.find((a) => stripped.startsWith(a.prefix));
    return alias ? alias.target + stripped.slice(alias.prefix.length) : stripped;
  };
  const trackedIndex = suffixIndex(tracked);
  const unresolved: { file: string; line: number; target: string }[] = [];
  for (const file of sources) {
    const content = ctx.repo.readText(file);
    if (content === undefined) continue;
    const comments = rule.comments === "c" ? cStyleComments(content) : hashComments(content);
    for (const comment of comments) {
      for (const target of fileReferencesIn(comment.text, pattern)) {
        const normalized = normalize(target);
        if (trackedIndex.has(normalized) || isLocalOnly(ctx.policy, normalized)) continue;
        const exception = rule.exceptions.findIndex((e) => e.path === file && e.target === target);
        if (exception !== -1) {
          ctx.ledger.use(rule.id, exception);
          continue;
        }
        unresolved.push({ file, line: comment.line, target });
      }
    }
  }
  if (unresolved.length === 0) return [];
  const deleted = suffixIndex(ctx.repo.deleted());
  return unresolved.flatMap((ref) => {
    const deletedPath = deleted.get(normalize(ref.target));
    if (!deletedPath) return [];
    const sameNameAt = trackedIndex.get(basenameOf(ref.target));
    return [
      finding(rule, {
        path: ref.file,
        line: ref.line,
        message: `comment references "${ref.target}", which git deleted (was ${deletedPath})${sameNameAt ? `; a file with that name now exists at ${sameNameAt}` : ""} — describe the current code, point at the current owner, or remove the reference`,
      }),
    ];
  });
}

function runRule(ctx: HygieneContext, rule: HygieneRule): Finding[] {
  switch (rule.type) {
    case "path-exists":
      return pathExists(ctx, rule);
    case "protected-change":
      return protectedChange(ctx, rule);
    case "reference-integrity":
      return referenceIntegrity(ctx, rule);
    case "command-target":
      return commandTarget(ctx, rule);
    case "import-restriction":
      return importRestriction(ctx, rule);
    case "restricted-symbol-import":
      return restrictedSymbolImport(ctx, rule);
    case "version-pin-consistency":
      return versionPins(ctx, rule);
    case "unreferenced-new-file":
      return unreferencedNewFile(ctx, rule);
    case "large-file":
      return largeFile(ctx, rule);
    case "duplicate-content":
      return duplicateContent(ctx, rule);
    case "required-pattern":
      return requiredPattern(ctx, rule);
    case "metadata-block":
      return metadataBlock(ctx, rule);
    case "frontmatter-field":
      return frontmatterRule(ctx, rule);
    case "deleted-reference":
      return deletedReference(ctx, rule);
  }
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

export type PlanClassification = "KEEP" | "SAFE_DELETE_CANDIDATE" | "REVIEW_REQUIRED";
export interface PlanEntry {
  readonly path: string;
  readonly classification: PlanClassification;
  readonly reason: string;
}

/** Read-only inventory: what is protected, referenced, duplicated, or needs a human decision. */
export function classifyForPlan(ctx: EngineContext, policy: HygienePolicy): PlanEntry[] {
  const plan = policy.plan;
  if (!plan) return [];
  const haystack = new Map<string, string>();
  for (const file of selectFiles(ctx, plan.references)) {
    const text = ctx.repo.readText(file);
    if (text !== undefined) haystack.set(file, text);
  }
  const targets = selectFiles(ctx, plan.targets);
  const referenced = (path: string): boolean => {
    const name = basenameOf(path);
    for (const [file, content] of haystack)
      if (file !== path && content.includes(name)) return true;
    return false;
  };
  const hashes = new Map(targets.map((t) => [t, ctx.repo.sha256(t)]));
  const entries: PlanEntry[] = [];
  for (const path of targets) {
    const keep = plan.keep.find((k) => (policy.pathSets[k.set] ?? []).some((e) => inSet(e, path)));
    if (keep) {
      entries.push({ path, classification: "KEEP", reason: keep.reason });
      continue;
    }
    if (referenced(path)) {
      entries.push({
        path,
        classification: "KEEP",
        reason: "referenced by an active reference source",
      });
      continue;
    }
    const mine = hashes.get(path);
    const twin = mine
      ? [...hashes].find(([other, h]) => other !== path && h === mine)?.[0]
      : undefined;
    if (twin) {
      const twinReferenced = referenced(twin);
      entries.push({
        path,
        classification: twinReferenced ? "SAFE_DELETE_CANDIDATE" : "REVIEW_REQUIRED",
        reason: twinReferenced
          ? `byte-identical to ${twin}, which is referenced — this copy appears redundant`
          : `byte-identical to ${twin}, but neither is referenced — needs a human decision`,
      });
      continue;
    }
    entries.push({
      path,
      classification: "REVIEW_REQUIRED",
      reason:
        "no reference and no exact duplicate — a mechanical scan cannot judge historical value",
    });
  }
  return entries.sort((a, b) => compareStrings(a.path, b.path));
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

const GRAPH_RULES = new Set<HygieneRule["type"]>([
  "import-restriction",
  "restricted-symbol-import",
]);
const GIT_RULES = new Set<HygieneRule["type"]>(["deleted-reference"]);

export interface HygieneRunOptions {
  readonly repo: Repository;
  readonly loaded: LoadedPolicy<HygienePolicy>;
  readonly mode: Mode;
  /** A precomputed graph (e.g. `--graph`); otherwise analyzers run when a rule needs one. */
  readonly graph?: DependencyGraph;
  /** Overrides how analyzers are loaded (tests, or a host that provides its own). */
  readonly loadAnalyzer?: AnalyzerLoader;
  /**
   * A trusted, immutable retained-base commit (40-hex) for `reference-integrity` archives with a
   * durable anchor, supplied by a host that resolved its protected base branch itself. It wins
   * over the policy's remote-tracking ref; it never makes a `"head"` anchor durable.
   */
  readonly retainedBase?: string;
}

export async function runHygiene(options: HygieneRunOptions): Promise<Report> {
  const { repo, loaded, mode } = options;
  const policy = loaded.policy;
  const staged = mode === "check" ? repo.staged() : [];
  const base: EngineContext = { repo, mode, files: policy.files, staged };
  const rules = mode === "plan" ? [] : policy.rules;

  const configured = Object.keys(policy.analyzers);
  // A required analyzer the policy does not configure is a fault of the policy itself: `check`
  // never skips it, whatever is staged.
  const unconfigured = unconfiguredRequired(policy.coverage, configured);
  if (mode === "check" && unconfigured.length === 0) {
    const relevant = policy.relevantPaths;
    const touchesPolicy = staged.some(
      (c) =>
        c.path === loaded.identity.path ||
        isAnalyzerMetadata(c.path, policy.analyzers as Partial<AnalyzerOptions>) ||
        (c.renamedFrom !== undefined &&
          isAnalyzerMetadata(c.renamedFrom, policy.analyzers as Partial<AnalyzerOptions>)),
    );
    if (
      relevant &&
      !touchesPolicy &&
      !staged.some(
        (c) =>
          matchesAny(c.path, relevant) ||
          (c.renamedFrom !== undefined && matchesAny(c.renamedFrom, relevant)),
      )
    )
      return buildReport({
        engine: "hygiene",
        mode,
        policy: loaded.identity,
        findings: [],
        rules: rules.length,
        skipped: true,
        reasons: ["no staged change touches a hygiene-relevant path"],
      });
  }

  const reasons: string[] = [];
  const findings: Finding[] = [];
  let graph = options.graph;
  /** Whether the graph carries a record per configured analyzer (supplied, or analyzers ran). */
  let analyzersRan = graph !== undefined;
  let coverage: CoverageOutcome["coverage"] | undefined;
  const graphRules = rules.filter((r) => GRAPH_RULES.has(r.type));
  if (graphRules.length > 0) {
    const files = new Set<string>();
    for (const r of graphRules) {
      const globs =
        r.type === "import-restriction"
          ? r.from
          : r.type === "restricted-symbol-import"
            ? r.files
            : [];
      let candidates = mode === "check" ? stagedFiles(base, globs) : selectFiles(base, globs);
      // A rule that matches only on specifier text can skip files whose text never contains the
      // pattern: a specifier is a substring of its file, so no edge from such a file can match.
      // Unsound, so not applied, for an anchored pattern (`^x$` matches a specifier, never a
      // whole file) and for Go files (an import path may be written with escapes, `"\x66mt"`).
      if (
        r.type === "import-restriction" &&
        r.specifier &&
        !r.archive &&
        r.targets.length === 0 &&
        !/[\^$]/.test(r.specifier.regex)
      ) {
        const pattern = regex(r.specifier.regex, r.specifier.flags);
        candidates = candidates.filter(
          (f) => f.endsWith(".go") || pattern.test(repo.readText(f) ?? ""),
        );
      }
      for (const f of candidates) files.add(f);
    }
    if (graph) {
      const supplied = checkSuppliedGraph(graph, repo, {
        graphImport: policy.graphImport,
        policyDigest: loaded.identity.digest,
        expectedFiles: expectedGraphFiles(
          [...files].sort(compareStrings),
          policy.analyzers as Partial<AnalyzerOptions>,
        ),
      });
      reasons.push(...supplied.reasons);
      const stale = rustPathFactsReason(graph);
      if (stale && graphRules.some((r) => r.type === "import-restriction")) reasons.push(stale);
    } else if (Object.keys(policy.analyzers).length === 0)
      reasons.push("an import rule is configured but no analyzer is");
    else if (files.size === 0)
      // Nothing can match (e.g. no staged file passes the prefilter): no parser is loaded.
      graph = emptyGraph();
    else {
      graph = await runAnalyzers(
        repo,
        policy.analyzers as Partial<AnalyzerOptions>,
        [...files].sort(compareStrings),
        {},
        options.loadAnalyzer,
      );
      analyzersRan = true;
    }
  }
  // An explicit `coverage.require` promises its analyzers can run. When no import rule needed them
  // (no graph rule, or nothing to parse), each configured one is loaded to establish that.
  let probedOnly = false;
  if (!analyzersRan && policy.coverage.require !== undefined) {
    const required = requiredAnalyzers(policy.coverage, configured).filter((id) =>
      configured.includes(id),
    );
    if (required.length > 0) {
      const probed = await probeAnalyzers(
        policy.analyzers as Partial<AnalyzerOptions>,
        required,
        options.loadAnalyzer,
      );
      graph = mergeGraphs([graph ?? emptyGraph(), probed]);
      analyzersRan = true;
      probedOnly = true;
    }
  }
  if (graph) {
    const outcome = evaluateCoverage(graph, policy.coverage, {
      configured,
      analyzersRan,
      mode,
      emptyScopeWarning: !probedOnly,
    });
    findings.push(...outcome.findings);
    if (mode === "validate")
      findings.push(...unusedAcknowledgementFindings(outcome.unusedAcknowledgements));
    reasons.push(...outcome.reasons);
    coverage = outcome.coverage;
  } else if (unconfigured.length > 0) {
    // No import rule needs a graph, but the policy still promises coverage it cannot give.
    const outcome = evaluateCoverage(emptyGraph(), policy.coverage, {
      configured,
      analyzersRan: false,
      mode,
    });
    reasons.push(...outcome.reasons);
    coverage = outcome.coverage;
  }
  if (rules.some((r) => GIT_RULES.has(r.type)) && !repo.gitAvailable())
    reasons.push("git is unavailable, so history-based rules cannot run");

  const ctx: HygieneContext = {
    ...base,
    policy,
    ledger: new ExceptionLedger(),
    reasons,
    ...(options.retainedBase !== undefined && { retainedBase: options.retainedBase }),
    ...(graph && { graph }),
  };
  for (const rule of rules) {
    if (GIT_RULES.has(rule.type) && !repo.gitAvailable()) continue;
    findings.push(...runRule(ctx, rule));
  }
  if (mode === "validate") findings.push(...ctx.ledger.unusedFindings());

  const plan = mode === "plan" ? classifyForPlan(base, policy) : undefined;
  if (mode === "plan" && !policy.plan) reasons.push("the policy has no plan section");
  return buildReport({
    engine: "hygiene",
    mode,
    policy: loaded.identity,
    findings,
    rules: rules.length,
    reasons,
    ...(coverage && { coverage }),
    ...(plan && {
      plan: {
        counts: Object.fromEntries(
          (["KEEP", "SAFE_DELETE_CANDIDATE", "REVIEW_REQUIRED"] as const).map((c) => [
            c,
            plan.filter((e) => e.classification === c).length,
          ]),
        ),
        entries: plan,
      },
    }),
  });
}
