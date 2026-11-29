/**
 * The corpus policy: which committed documents are knowledge, and how a path becomes a
 * document type and a domain. It is data, not code, so it has a digest; an index or bundle
 * built under one policy is never served under another.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { DOC_TYPES, type DocType } from "./contracts.ts";

export interface DocTypeRule {
  /** Lower-cased path prefix. */
  readonly prefix?: string;
  /** Lower-cased exact paths. */
  readonly paths?: readonly string[];
  /** Regular expression source tested on the lower-cased file name without `.md`. */
  readonly stem?: string;
  readonly type: DocType;
}

export interface KnowledgePolicy {
  /** Bumped by the owner of the policy when its meaning changes without its data changing. */
  readonly version: number;
  /** git pathspecs that bound every listing; nothing outside them is ever read. */
  readonly pathspecs: readonly string[];
  /** Directory prefixes (with trailing slash) whose Markdown is indexed at any depth. */
  readonly prefixes: readonly string[];
  /** Prefixes indexed only at an exact path depth (`depth` counts the file itself). */
  readonly shallowPrefixes: readonly { readonly prefix: string; readonly depth: number }[];
  /** Exact paths indexed although they are under no prefix. */
  readonly rootFiles: readonly string[];
  /** Directory names never indexed, at any depth. */
  readonly excludedSegments: readonly string[];
  /** Exact paths never indexed (generated files that duplicate their sources). */
  readonly excludedFiles: readonly string[];
  /** Directory name that marks historical documents. */
  readonly archiveSegment: string;
  readonly maxDocumentBytes: number;
  /**
   * Regular expression source for one ticket id, without anchors or capture groups. The
   * default is `PREFIX-…-NNN` with an optional letter-led suffix. Matched case-insensitively;
   * ids are stored upper-cased.
   */
  readonly ticketPattern: string;
  /** First match wins; without a match a document with a ticket is a report, else a document. */
  readonly docTypeRules: readonly DocTypeRule[];
  readonly domain: {
    /** Top-level directories whose second path segment is the domain. */
    readonly nestedRoots: readonly string[];
    /** Top-level directory → domain. */
    readonly byTop: Readonly<Record<string, string>>;
    /** Domain of a file at the repository root. */
    readonly root: string;
  };
  /** What an exact-revision bundle for a checkout-free host may contain. */
  readonly bundle: {
    readonly prefixes: readonly string[];
    readonly rootFiles: readonly string[];
    /** Email domains left readable in a bundle; every other address is redacted. */
    readonly keepEmailDomains: readonly string[];
  };
}

export const DEFAULT_TICKET_PATTERN =
  "[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*?-\\d{3}(?:[A-Za-z][A-Za-z0-9]*)?";

/** A conservative default for a repository that keeps its documents under `docs/`. */
export const DEFAULT_POLICY: KnowledgePolicy = {
  version: 1,
  pathspecs: ["docs", "README.md", "AGENTS.md", "CLAUDE.md"],
  prefixes: ["docs/"],
  shallowPrefixes: [],
  rootFiles: ["README.md", "AGENTS.md", "CLAUDE.md"],
  excludedSegments: ["node_modules", ".git", "dist", "build", "target", "generated"],
  excludedFiles: [],
  archiveSegment: "archive",
  maxDocumentBytes: 512 * 1024,
  ticketPattern: DEFAULT_TICKET_PATTERN,
  docTypeRules: [
    { prefix: "docs/security/", type: "security" },
    { prefix: "docs/decisions/", type: "decision" },
    { paths: ["claude.md", "agents.md"], type: "instructions" },
    { paths: ["readme.md"], type: "guide" },
    { stem: "(^|-)report$", type: "report" },
    { stem: "(^|-)audit(-|$)", type: "audit" },
    { stem: "(^|-)review$", type: "review" },
    { stem: "(^|-)protocol$", type: "protocol" },
    { stem: "roadmap|(^|-)plan$", type: "planning" },
    { prefix: "docs/architecture/", type: "architecture" },
    { stem: "architecture", type: "architecture" },
  ],
  domain: { nestedRoots: ["docs"], byTop: {}, root: "repository" },
  bundle: {
    prefixes: ["docs/"],
    rootFiles: [],
    keepEmailDomains: ["example.com", "example.org", "example.net", "users.noreply.github.com"],
  },
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 of the policy's canonical JSON: equal digests mean the same corpus rules. */
export function policyDigest(policy: KnowledgePolicy): string {
  return createHash("sha256")
    .update(`comforge-knowledge-policy/v1\n${canonical(policy)}`)
    .digest("hex");
}

export interface TicketGrammar {
  readonly inHeading: RegExp;
  readonly inFilename: RegExp;
  /** Global; use with `matchAll` or `replace` only. */
  readonly anywhere: RegExp;
}

const grammars = new Map<string, TicketGrammar>();

export function ticketGrammar(policy: KnowledgePolicy): TicketGrammar {
  const core = policy.ticketPattern;
  let grammar = grammars.get(core);
  if (!grammar) {
    grammar = {
      inHeading: new RegExp(`^(?:[*_\`]+)?(${core})(?=$|[\\s:—–,.)*_\`]|-\\s)`, "i"),
      inFilename: new RegExp(`^(${core})(?=$|-)`, "i"),
      anywhere: new RegExp(`\\b(${core})\\b`, "gi"),
    };
    grammars.set(core, grammar);
  }
  return grammar;
}

/** Refuses a policy that could read outside the repository or that cannot be compiled. */
export function assertPolicy(policy: KnowledgePolicy): KnowledgePolicy {
  const relative = (p: string): boolean =>
    p.length > 0 &&
    !p.startsWith("/") &&
    !p.includes("\\") &&
    !p.split("/").some((segment) => segment === ".." || segment === ".");
  for (const p of [
    ...policy.pathspecs,
    ...policy.prefixes,
    ...policy.rootFiles,
    ...policy.excludedFiles,
    ...policy.shallowPrefixes.map((s) => s.prefix),
    ...policy.bundle.prefixes,
    ...policy.bundle.rootFiles,
  ]) {
    if (!relative(p.replace(/\/$/, "")))
      throw new TypeError(`knowledge policy: "${p}" is not a repository-relative path`);
  }
  if (policy.pathspecs.length === 0)
    throw new TypeError("knowledge policy: at least one pathspec is required");
  if (!(policy.maxDocumentBytes > 0 && policy.maxDocumentBytes <= 8 * 1024 * 1024))
    throw new TypeError("knowledge policy: maxDocumentBytes must be between 1 and 8 MiB");
  if (/\((?!\?[:=!])/.test(policy.ticketPattern))
    throw new TypeError("knowledge policy: ticketPattern must not contain capture groups");
  ticketGrammar(policy);
  for (const rule of policy.docTypeRules) if (rule.stem) new RegExp(rule.stem);
  return policy;
}

const PathList = z.array(z.string().min(1).max(400)).max(200);

/** The policy as untrusted JSON (a configuration file): strict, bounded, then `assertPolicy`. */
export const KnowledgePolicySchema = z
  .object({
    version: z.number().int().min(1).max(1_000_000),
    pathspecs: PathList.min(1),
    prefixes: PathList,
    shallowPrefixes: z
      .array(
        z
          .object({ prefix: z.string().min(1).max(400), depth: z.number().int().min(1).max(20) })
          .strict(),
      )
      .max(50),
    rootFiles: PathList,
    excludedSegments: z.array(z.string().min(1).max(100)).max(100),
    excludedFiles: PathList,
    archiveSegment: z.string().min(1).max(100),
    maxDocumentBytes: z.number().int().min(1),
    ticketPattern: z.string().min(1).max(300),
    docTypeRules: z
      .array(
        z
          .object({
            prefix: z.string().min(1).max(400).optional(),
            paths: PathList.optional(),
            stem: z.string().min(1).max(200).optional(),
            type: z.enum(DOC_TYPES),
          })
          .strict(),
      )
      .max(100),
    domain: z
      .object({
        nestedRoots: z.array(z.string().min(1).max(100)).max(50),
        byTop: z.record(z.string().max(100), z.string().regex(/^[a-z0-9-]{2,40}$/)),
        root: z.string().regex(/^[a-z0-9-]{2,40}$/),
      })
      .strict(),
    bundle: z
      .object({
        prefixes: PathList,
        rootFiles: PathList,
        keepEmailDomains: z.array(z.string().min(3).max(200)).max(50),
      })
      .strict(),
  })
  .strict();

/** Parses and checks a policy read from a file. Throws a `TypeError` naming the first problem. */
export function parsePolicy(value: unknown): KnowledgePolicy {
  const parsed = KnowledgePolicySchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new TypeError(
      `knowledge policy: ${issue ? `${issue.path.join(".") || "(root)"}: ${issue.message}` : "invalid"}`,
    );
  }
  return assertPolicy(parsed.data);
}
