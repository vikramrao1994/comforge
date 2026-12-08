/**
 * `bun tooling/validate.ts knowledge` — the canonical-knowledge check.
 *
 * Two committed files describe this repository's knowledge and neither holds any of it:
 *
 * - `comforge.knowledge.json`: the corpus policy of the PUBLISHED `@comforge/knowledge` (which
 *   committed Markdown is indexed, its document types and domains, what a bundle may carry);
 * - `context/knowledge.json`: the manifest (who owns each document, how much authority it has,
 *   what keeps it fresh, whether it may leave the repository, and the reading list per area).
 *
 * The check reads the corpus through the published harness's own discovery (`scanRepository` of
 * the `@comforge/knowledge` pinned in harness/), never through a second implementation, and
 * holds the manifest to it: schema, every indexed document owned by exactly one collection, no
 * dead collection or link, the public subset (website and bundle) equal to what is classified
 * public, decision status and supersession, duplicate titles, bodies and paragraphs, and review
 * freshness as of the commit under validation. `checkManifest` is pure, so every rule has a
 * negative test (tests/knowledge/manifest.test.ts). See docs/contributing/knowledge.md.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { HARNESS_MISSING, REPO } from "./checks";
import { trackedFiles } from "./disclosure";

export const KNOWLEDGE_MANIFEST = "context/knowledge.json";
export const KNOWLEDGE_POLICY = "comforge.knowledge.json";
export const MANIFEST_SCHEMA = "comforge-knowledge-manifest/v1";
/** The areas a manifest must cover (the engineering taxonomy; `product` is optional). */
export const REQUIRED_AREAS = [
  "architecture",
  "decisions",
  "engineering",
  "security",
  "frontend",
  "operations",
  "agents",
  "benchmarks",
] as const;
/** The line of the website's content adapter that selects the documents it publishes. */
export const WEBSITE_SELECTION = 'walk("docs", (f) => f.endsWith(".md"))';
const WEBSITE_ADAPTER = "apps/website/scripts/sync.ts";

const Id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const RepoPath = z
  .string()
  .min(1)
  .max(300)
  .refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "must be repository-relative");
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const Freshness = z
  .object({
    /**
     * - `generated`: written by a generator; a check fails on drift.
     * - `executed`: run as written in CI against the published harness.
     * - `checked`: handwritten, and held to the contracts by the named checks.
     * - `review`: handwritten; stale when unchanged and unreviewed for `everyDays`.
     * - `record`: a point-in-time record; never updated, only superseded.
     */
    rule: z.enum(["generated", "executed", "checked", "review", "record"]),
    /** `bun tooling/validate.ts <name>` checks that hold the collection to its sources. */
    checks: z.array(Id).max(20).default([]),
    everyDays: z.number().int().min(1).max(3650).optional(),
    /** A review that changed nothing: the day it was done. */
    reviewed: Day.optional(),
  })
  .strict();

const Collection = z
  .object({
    id: Id,
    /** A directory prefix (trailing slash) or an exact path; the longest match owns a document. */
    paths: z.array(RepoPath).min(1).max(50),
    /**
     * What wins when documents disagree, strongest first: `generated` (from the contracts),
     * `decision`, `canonical` (the current handwritten description), `guidance` (instructions
     * and skills: they guide, never authorize), `record` (true when written). The current
     * source wins over all of them.
     */
    authority: z.enum(["generated", "decision", "canonical", "guidance", "record"]),
    owner: Id,
    /** `public`: approved to leave the repository. `internal`: for contributors and agents here. */
    visibility: z.enum(["public", "internal"]),
    /** `bundle`: the local index and exact-revision bundles. `local`: the local index only. */
    index: z.enum(["bundle", "local"]),
    /** Published by the developer website. */
    website: z.boolean(),
    freshness: Freshness,
  })
  .strict();

const Area = z
  .object({
    title: z.string().min(3).max(160),
    /** The reading list: exact paths, or a directory prefix for a whole collection. */
    documents: z.array(RepoPath).min(1).max(40),
    /** Source files and data that state the same facts and win over the documents. */
    sources: z.array(RepoPath).max(20),
    /** context/routing.json categories whose tasks start here. */
    routing: z.array(Id).min(1).max(10),
  })
  .strict();

export const ManifestSchema = z
  .object({
    schema: z.literal(MANIFEST_SCHEMA),
    description: z.string().max(1000).optional(),
    owners: z.record(Id, z.string().min(10).max(400)),
    collections: z.array(Collection).min(1).max(100),
    areas: z.record(Id, Area),
    duplicates: z
      .object({
        accepted: z
          .array(
            z
              .object({
                paths: z.array(RepoPath).min(1).max(20),
                reason: z.string().min(20).max(400),
              })
              .strict(),
          )
          .max(50),
      })
      .strict(),
  })
  .strict();
export type Manifest = z.infer<typeof ManifestSchema>;
export type Collection = z.infer<typeof Collection>;

export interface CorpusDocument {
  path: string;
  text: string;
  archived: boolean;
}

/** Everything `checkManifest` judges, gathered once so a test can change one fact. */
export interface KnowledgeFacts {
  manifest: unknown;
  /** The documents the corpus policy indexes, as the published package discovers them. */
  corpus: CorpusDocument[];
  /** The corpus policy's bundle scope. */
  bundle: { prefixes: readonly string[]; rootFiles: readonly string[] };
  /** The Markdown the website publishes. */
  website: string[];
  /** Whether the website's adapter still selects its documents the way `website` assumes. */
  websiteSelectionKnown: boolean;
  routingCategories: string[];
  validateChecks: string[];
  exists: (repoPath: string) => boolean;
  /** The day (YYYY-MM-DD) of the last commit that touched any of the paths; null when unknown. */
  lastChanged: (paths: string[]) => string | null;
  /** The day freshness is judged on: the commit under validation. */
  today: string;
}

const under = (p: string, entry: string) =>
  entry.endsWith("/") ? p.startsWith(entry) : p === entry;

/** The collection that owns a document: an exact path first, else the longest prefix. */
export function collectionOf(manifest: Manifest, p: string): Collection | null {
  let best: Collection | null = null;
  let bestLength = -1;
  for (const c of manifest.collections)
    for (const entry of c.paths)
      if (under(p, entry)) {
        const length = entry.endsWith("/") ? entry.length : Number.MAX_SAFE_INTEGER;
        if (length > bestLength) {
          best = c;
          bestLength = length;
        }
      }
  return best;
}

/** The stable id of a document: its collection and its path inside it. */
export function documentId(manifest: Manifest, p: string): string | null {
  const c = collectionOf(manifest, p);
  if (!c) return null;
  const prefix = c.paths
    .filter((e) => e.endsWith("/") && p.startsWith(e))
    .sort((a, b) => b.length - a.length)[0];
  const local = (prefix ? p.slice(prefix.length) : p).replace(/\.md$/i, "");
  return `${c.id}:${local}`;
}

const days = (from: string, to: string) =>
  Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

// ---------------------------------------------------------------- decisions

const DECISION_DIR = "docs/decisions/";
export interface Decision {
  path: string;
  number: string;
  status: "accepted" | "superseded" | "withdrawn";
  supersededBy: string | null;
}

/** Decision records: numbering, the heading, the status line and supersession both ways. */
export function checkDecisions(corpus: CorpusDocument[]): {
  decisions: Decision[];
  problems: string[];
} {
  const problems: string[] = [];
  const decisions: Decision[] = [];
  const files = corpus
    .filter((d) => d.path.startsWith(DECISION_DIR))
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const doc of files) {
    const name = /^docs\/decisions\/(\d{4})-[a-z0-9-]+\.md$/.exec(doc.path);
    if (!name) {
      problems.push(`${doc.path}: a decision is named NNNN-kebab-title.md`);
      continue;
    }
    const number = name[1] as string;
    if (!new RegExp(`^# ${number} — \\S`, "m").test(doc.text))
      problems.push(`${doc.path}: the heading must be "# ${number} — <title>"`);
    const status = /^Status: (accepted|withdrawn|superseded by \[(\d{4})\]\(([^)\s]+)\))\.$/m.exec(
      doc.text,
    );
    if (!status) {
      problems.push(
        `${doc.path}: needs one line "Status: accepted." | "Status: superseded by [NNNN](file.md)." | "Status: withdrawn."`,
      );
      continue;
    }
    decisions.push({
      path: doc.path,
      number,
      status: status[2] ? "superseded" : (status[1] as "accepted" | "withdrawn"),
      supersededBy: status[2]
        ? path.posix.normalize(path.posix.join(DECISION_DIR, status[3] as string))
        : null,
    });
    if (status[2] && !(status[3] as string).startsWith(`${status[2]}-`))
      problems.push(`${doc.path}: the status names ${status[2]} but links ${status[3]}`);
  }
  const numbers = decisions.map((d) => d.number);
  for (const [i, n] of numbers.entries())
    if (numbers.indexOf(n) !== i) problems.push(`decision number ${n} is used twice`);
  const expected = [...new Set(numbers)].sort().map((_, i) => String(i + 1).padStart(4, "0"));
  for (const n of expected)
    if (!numbers.includes(n))
      problems.push(`decision ${n} is missing: numbers are contiguous and never reused`);
  const byPath = new Map(decisions.map((d) => [d.path, d]));
  for (const d of decisions) {
    if (!d.supersededBy) continue;
    const successor = byPath.get(d.supersededBy);
    if (!successor) {
      problems.push(`${d.path}: superseded by ${d.supersededBy}, which is not a decision`);
      continue;
    }
    if (successor.number <= d.number)
      problems.push(
        `${d.path}: a decision is superseded by a later one, not by ${successor.number}`,
      );
    if (successor.status === "withdrawn")
      problems.push(`${d.path}: superseded by ${successor.number}, which is withdrawn`);
    const text = corpus.find((c) => c.path === successor.path)?.text ?? "";
    if (!new RegExp(`Supersedes \\[${d.number}\\]\\(`).test(text))
      problems.push(
        `${successor.path}: must say "Supersedes [${d.number}](…)" because ${d.number} names it as its successor`,
      );
  }
  return { decisions, problems };
}

// ---------------------------------------------------------------- duplicates

const title = (text: string) => /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
/** Prose blocks of a document: fenced code, tables, HTML and short blocks are not narrative. */
export function proseBlocks(text: string, minimum = 300): string[] {
  return text
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n\s*\n/)
    .map((b) => b.replace(/\s+/g, " ").trim())
    .filter((b) => b.length >= minimum && !b.startsWith("|") && !b.startsWith("<"));
}

/** One title per document, no copied document, and no narrative paragraph kept in two places. */
export function checkDuplicates(
  corpus: CorpusDocument[],
  accepted: { paths: string[]; reason: string }[],
): string[] {
  const problems: string[] = [];
  const group = <T>(key: (d: CorpusDocument) => T[]) => {
    const map = new Map<T, Set<string>>();
    for (const d of corpus)
      for (const k of key(d)) map.set(k, (map.get(k) ?? new Set<string>()).add(d.path));
    return [...map]
      .filter(([, paths]) => paths.size > 1)
      .map(([k, paths]) => [k, [...paths].sort()] as const);
  };
  for (const [t, paths] of group((d) => [title(d.text)?.toLowerCase() ?? ""].filter(Boolean)))
    problems.push(`duplicate title "${t}": ${paths.join(", ")}`);
  for (const [, paths] of group((d) => [digest(d.text.replace(/\s+/g, " ").trim())]))
    problems.push(`identical documents: ${paths.join(", ")}`);
  const used = new Set<number>();
  for (const [block, paths] of group((d) => [...new Set(proseBlocks(d.text))])) {
    const i = accepted.findIndex((a) => paths.every((p) => a.paths.some((e) => under(p, e))));
    if (i >= 0) used.add(i);
    else
      problems.push(
        `the same paragraph is kept in ${paths.join(", ")} ("${block.slice(0, 60)}…"): keep it in one and link, or accept it with a reason under duplicates.accepted`,
      );
  }
  for (const [i, a] of accepted.entries())
    if (!used.has(i))
      problems.push(`duplicates.accepted ${a.paths.join(", ")} matches no duplicate: remove it`);
  return problems;
}

// ---------------------------------------------------------------- the manifest

const linksOf = (doc: CorpusDocument) =>
  [...doc.text.matchAll(/\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g)]
    .map((m) => m[1] as string)
    .filter((t) => !/^[a-z][a-z0-9+.-]*:/i.test(t))
    .map((t) => path.posix.normalize(path.posix.join(path.posix.dirname(doc.path), t)));

export function checkManifest(facts: KnowledgeFacts): string[] {
  const parsed = ManifestSchema.safeParse(facts.manifest);
  if (!parsed.success)
    return parsed.error.issues
      .slice(0, 30)
      .map((i) => `${KNOWLEDGE_MANIFEST}: ${i.path.join(".") || "(root)"}: ${i.message}`);
  const manifest = parsed.data;
  const problems: string[] = [];
  const corpusPaths = new Set(facts.corpus.map((d) => d.path));
  const matches = (entry: string) => facts.corpus.filter((d) => under(d.path, entry));

  // Collections: identity, ownership, the freshness mechanism, no dead entry.
  const ids = manifest.collections.map((c) => c.id);
  for (const [i, id] of ids.entries())
    if (ids.indexOf(id) !== i) problems.push(`collection ${id} is declared twice`);
  const claimed = new Map<string, string>();
  for (const c of manifest.collections) {
    if (!(c.owner in manifest.owners))
      problems.push(`collection ${c.id}: owner ${c.owner} is not declared under owners`);
    for (const entry of c.paths) {
      const first = claimed.get(entry);
      if (first) problems.push(`${entry} is claimed by collections ${first} and ${c.id}`);
      else claimed.set(entry, c.id);
      if (matches(entry).length === 0)
        problems.push(
          `collection ${c.id}: ${entry} matches no indexed document (dead entry, or not in ${KNOWLEDGE_POLICY})`,
        );
    }
    for (const check of c.freshness.checks)
      if (!facts.validateChecks.includes(check))
        problems.push(`collection ${c.id}: freshness check "${check}" is not a validator`);
    if (c.freshness.rule === "review" && c.freshness.everyDays === undefined)
      problems.push(`collection ${c.id}: freshness rule "review" needs everyDays`);
    if (
      c.freshness.rule !== "review" &&
      (c.freshness.everyDays !== undefined || c.freshness.reviewed !== undefined)
    )
      problems.push(`collection ${c.id}: everyDays and reviewed belong to the "review" rule only`);
    if (
      ["generated", "executed", "checked"].includes(c.freshness.rule) &&
      c.freshness.checks.length === 0
    )
      problems.push(
        `collection ${c.id}: freshness rule "${c.freshness.rule}" must name the check that enforces it`,
      );
    if (c.authority === "generated" && !["generated", "executed"].includes(c.freshness.rule))
      problems.push(
        `collection ${c.id}: generated documents are kept fresh by "generated" or "executed"`,
      );
    if (c.website && c.visibility !== "public")
      problems.push(`collection ${c.id}: the website publishes it, so it must be public`);
    if (c.index === "bundle" && c.visibility !== "public")
      problems.push(`collection ${c.id}: a bundle carries it, so it must be public`);
  }
  if (!facts.exists(".github/CODEOWNERS"))
    problems.push(".github/CODEOWNERS is missing: owners have nothing to resolve to");

  // Every indexed document has exactly one owner, and leaves the repository only as classified.
  if (!facts.websiteSelectionKnown)
    problems.push(
      `${WEBSITE_ADAPTER} no longer selects its documents with ${WEBSITE_SELECTION}: update the website facts in tooling/knowledge.ts so the public subset is still checked`,
    );
  const website = new Set(facts.website);
  const inBundle = (p: string) =>
    facts.bundle.rootFiles.includes(p) ||
    facts.bundle.prefixes.some((prefix) => p.startsWith(prefix));
  for (const doc of facts.corpus) {
    const c = collectionOf(manifest, doc.path);
    if (!c) {
      problems.push(
        `${doc.path} is indexed but belongs to no collection: classify it in ${KNOWLEDGE_MANIFEST}`,
      );
      continue;
    }
    if (website.has(doc.path) !== c.website)
      problems.push(
        c.website
          ? `${doc.path}: collection ${c.id} says the website publishes it, but the website does not`
          : `${doc.path}: the website would publish it, but collection ${c.id} (${c.visibility}) is not approved for the website`,
      );
    if (inBundle(doc.path) !== (c.index === "bundle"))
      problems.push(
        c.index === "bundle"
          ? `${doc.path}: collection ${c.id} is indexed for bundles, but the corpus policy's bundle scope excludes it`
          : `${doc.path}: a bundle would carry it, but collection ${c.id} (${c.visibility}) is local only`,
      );
  }
  for (const p of facts.website)
    if (!corpusPaths.has(p))
      problems.push(
        `${p}: the website would publish it, but it is not in the knowledge corpus, so it is unclassified`,
      );

  // Areas: the reading lists resolve, to current documents.
  const { decisions, problems: decisionProblems } = checkDecisions(facts.corpus);
  problems.push(...decisionProblems);
  const retired = new Map(decisions.filter((d) => d.status !== "accepted").map((d) => [d.path, d]));
  for (const area of REQUIRED_AREAS)
    if (!(area in manifest.areas)) problems.push(`area ${area} is missing`);
  for (const [id, area] of Object.entries(manifest.areas)) {
    for (const entry of area.documents) {
      const found = matches(entry);
      if (found.length === 0) problems.push(`area ${id}: ${entry} is not an indexed document`);
      for (const doc of found) {
        if (doc.archived) problems.push(`area ${id}: ${doc.path} is archived`);
        if (!entry.endsWith("/") && retired.has(doc.path))
          problems.push(
            `area ${id}: ${doc.path} is ${retired.get(doc.path)?.status}; list the decision that replaced it`,
          );
      }
    }
    for (const source of area.sources)
      if (!facts.exists(source)) problems.push(`area ${id}: source ${source} does not exist`);
    for (const category of area.routing)
      if (!facts.routingCategories.includes(category))
        problems.push(`area ${id}: routing category ${category} does not exist`);
  }

  // A current document does not send its reader to a decision that no longer holds.
  for (const doc of facts.corpus) {
    const authority = collectionOf(manifest, doc.path)?.authority;
    if (authority !== "canonical" && authority !== "guidance") continue;
    for (const target of linksOf(doc)) {
      const decision = retired.get(target);
      if (decision)
        problems.push(
          `${doc.path} links ${target}, which is ${decision.status}${decision.supersededBy ? `: link ${decision.supersededBy}` : ""}`,
        );
    }
  }

  problems.push(...checkDuplicates(facts.corpus, manifest.duplicates.accepted));

  // Review freshness, as of the commit under validation.
  for (const c of manifest.collections) {
    const { rule, everyDays, reviewed } = c.freshness;
    if (rule !== "review" || everyDays === undefined) continue;
    if (reviewed && reviewed > facts.today) {
      problems.push(
        `collection ${c.id}: reviewed ${reviewed} is after the commit under validation (${facts.today})`,
      );
      continue;
    }
    const changed = facts.lastChanged(c.paths);
    const last = [changed, reviewed]
      .filter((d): d is string => Boolean(d))
      .sort()
      .pop();
    if (!last) continue; // Not committed yet: nothing to be stale against.
    const age = days(last, facts.today);
    if (age > everyDays)
      problems.push(
        `collection ${c.id}: last changed or reviewed ${last}, ${age} days before ${facts.today} (limit ${everyDays}): review it against the source, then change it or set freshness.reviewed`,
      );
  }
  return problems;
}

// ---------------------------------------------------------------- the facts of this repository

interface PublishedKnowledge {
  parsePolicy(value: unknown): { bundle: { prefixes: string[]; rootFiles: string[] } };
  scanRepository(
    root: string,
    policy: unknown,
  ): { candidates: { path: string; bytes: Uint8Array; isArchive: boolean }[] };
}
const HARNESS_KNOWLEDGE = "harness/node_modules/@comforge/knowledge/dist/index.js";

/** The published `@comforge/knowledge` of harness/ (decision 0002): never the workspace candidate. */
export async function publishedKnowledge(root = REPO): Promise<PublishedKnowledge | null> {
  const file = path.join(root, HARNESS_KNOWLEDGE);
  return existsSync(file) ? ((await import(file)) as PublishedKnowledge) : null;
}

const git = (root: string, ...args: string[]) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
};

export async function repositoryFacts(
  validateChecks: string[],
  root = REPO,
): Promise<KnowledgeFacts | string> {
  const knowledge = await publishedKnowledge(root);
  if (!knowledge) return HARNESS_MISSING;
  const read = (f: string) => readFileSync(path.join(root, f), "utf8");
  let policy: ReturnType<PublishedKnowledge["parsePolicy"]>;
  try {
    const config = JSON.parse(read(KNOWLEDGE_POLICY)) as { schema?: string; policy?: unknown };
    if (config.schema !== "comforge-knowledge-config/v1")
      return `${KNOWLEDGE_POLICY}: schema must be comforge-knowledge-config/v1`;
    policy = knowledge.parsePolicy(config.policy);
  } catch (error) {
    return `${KNOWLEDGE_POLICY}: ${String((error as Error).message).slice(0, 200)}`;
  }
  const decoder = new TextDecoder();
  const corpus = knowledge.scanRepository(root, policy).candidates.map((c) => ({
    path: c.path,
    text: decoder.decode(c.bytes),
    archived: c.isArchive,
  }));
  const adapter = existsSync(path.join(root, WEBSITE_ADAPTER)) ? read(WEBSITE_ADAPTER) : "";
  return {
    manifest: JSON.parse(read(KNOWLEDGE_MANIFEST)),
    corpus,
    bundle: policy.bundle,
    website: trackedFiles().filter(
      (f) => f.startsWith("docs/") && f.endsWith(".md") && existsSync(path.join(root, f)),
    ),
    websiteSelectionKnown: adapter.includes(WEBSITE_SELECTION),
    routingCategories: Object.keys(
      (JSON.parse(read("context/routing.json")) as { categories: object }).categories,
    ),
    validateChecks,
    exists: (p) => existsSync(path.join(root, p)),
    lastChanged: (paths) => git(root, "log", "-1", "--format=%cs", "--", ...paths) || null,
    today: git(root, "log", "-1", "--format=%cs", "HEAD") || new Date().toISOString().slice(0, 10),
  };
}

/** The longest an initiative's `evidence/<initiative>/README.md` may be: an index of artifacts. */
export const EVIDENCE_INDEX_MAX_LINES = 40;

/**
 * An initiative's engineering report is a document under `docs/reports/`, where the corpus
 * policy indexes it (type `report`) and the remote knowledge host bundles it. `evidence/` is not
 * indexed: an `evidence/<initiative>/README.md` only indexes that initiative's raw artifacts and
 * links its report. A longer README there is a report no search would find (issue #106).
 * `evidence/benchmarks/` is its own collection and is not an initiative directory.
 */
export function checkReportPlacement(files: { path: string; text: string }[]): string[] {
  const problems: string[] = [];
  for (const { path: p, text } of files) {
    const m = p.match(/^evidence\/([^/]+)\/README\.md$/);
    if (!m || m[1] === "benchmarks") continue;
    const lines = text.split("\n").filter((l) => l.trim() !== "").length;
    if (lines > EVIDENCE_INDEX_MAX_LINES)
      problems.push(
        `${p}: ${lines} lines; a report belongs in docs/reports/${m[1]}.md (indexed), and this README only lists the raw evidence (at most ${EVIDENCE_INDEX_MAX_LINES} lines)`,
      );
  }
  return problems;
}

export async function checkKnowledge(validateChecks: string[]): Promise<string[]> {
  const facts = await repositoryFacts(validateChecks);
  if (typeof facts === "string") return [facts];
  const evidence = trackedFiles()
    .filter((f) => /^evidence\/[^/]+\/README\.md$/.test(f) && existsSync(path.join(REPO, f)))
    .map((f) => ({ path: f, text: readFileSync(path.join(REPO, f), "utf8") }));
  return [...checkManifest(facts), ...checkReportPlacement(evidence)];
}

/** `bun tooling/knowledge.ts`: the inventory (documents per collection, with their stable ids). */
if (import.meta.main) {
  const facts = await repositoryFacts([]);
  if (typeof facts === "string") {
    console.error(facts);
    process.exit(2);
  }
  const manifest = ManifestSchema.parse(facts.manifest);
  const ids = process.argv.includes("--ids");
  for (const c of manifest.collections) {
    const docs = facts.corpus.filter((d) => collectionOf(manifest, d.path)?.id === c.id);
    const last = facts.lastChanged(c.paths) ?? "uncommitted";
    console.log(
      `${c.id}: ${docs.length} documents · ${c.authority} · ${c.visibility} · index ${c.index}${c.website ? " · website" : ""} · ${c.freshness.rule}${c.freshness.everyDays ? ` every ${c.freshness.everyDays} days` : ""} · last changed ${last}`,
    );
    if (ids) for (const d of docs) console.log(`  ${documentId(manifest, d.path)}  ${d.path}`);
  }
  console.log(
    `${facts.corpus.length} documents in ${manifest.collections.length} collections; ${Object.keys(manifest.areas).length} areas`,
  );
}
