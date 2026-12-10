/**
 * Declarative, schema-validated consumer policies.
 *
 * A policy is data, never code: no executable configuration, no plugin paths, no network. Each
 * rule is an *instance* of an engine rule *type*: the consumer chooses the instance `id` (its
 * stable rule id, which findings carry), the severity, the remediation text and the reasoned
 * exceptions. The engine owns only the mechanism, so no consumer path, symbol or product name
 * lives in this package.
 *
 * A policy is repository configuration and is reviewed like code. Widening an exception list is
 * visible: every exception needs a reason, and an exception that matches nothing is reported.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { isSafeRefPart, MAX_EVIDENCE_BYTES } from "./evidenceManifest.js";
import { importPathProblem } from "./goFacts.js";
import { EDGE_KINDS, EDGE_RELATIONS } from "./graph.js";
import { compileRegex, isSafeRelativePath } from "./paths.js";
import { specifierPatternProblem } from "./specifiers.js";
export const HYGIENE_POLICY_SCHEMA = "comforge-hygiene-policy/v1";
export const ARCHITECTURE_POLICY_SCHEMA = "comforge-architecture-policy/v1";
export const DEFAULT_POLICY_PATHS = {
    hygiene: "comforge.hygiene.json",
    architecture: "comforge.architecture.json",
};
const MAX_POLICY_BYTES = 4 * 1024 * 1024;
const Text = z.string().min(1).max(4000);
const Reason = z.string().min(3).max(4000);
const RelPath = z
    .string()
    .max(4096)
    .refine(isSafeRelativePath, "must be a contained project-relative POSIX path");
const Glob = z
    .string()
    .min(1)
    .max(512)
    .refine((g) => !g.startsWith("/") && !g.includes("..") && !g.includes("\\"), "must be a project-relative glob");
const Globs = z.array(Glob).max(512);
const RegexSource = z.string().min(1).max(512);
const RegexFlags = z
    .string()
    .regex(/^[gimsuy]*$/)
    .max(6)
    .default("");
const RuleId = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/, "letters, digits, _ . / - (max 128)");
const Severity = z.enum(["error", "warning"]);
/** An external package or built-in pattern; unsupported forms are refused, never ignored. */
const SpecifierPattern = z
    .string()
    .min(1)
    .max(256)
    .superRefine((value, ctx) => {
    const problem = specifierPatternProblem(value);
    if (problem)
        ctx.addIssue({ code: "custom", message: `"${value}": ${problem}` });
});
/** A repository-file target; a package written as a path is refused with the field to use. */
const RepositoryTargetGlob = Glob.superRefine((value, ctx) => {
    if (/(^|\/)node_modules(\/|$)/.test(value) || /^[a-z][a-z0-9+.-]*:/.test(value))
        ctx.addIssue({
            code: "custom",
            message: `"${value}" names an installed or built-in package, which is never a repository file: list it in \`packages\``,
        });
});
const PathException = z
    .object({ path: RelPath, target: z.string().min(1).max(4096), reason: Reason })
    .strict();
const RuleBase = {
    id: RuleId,
    severity: Severity,
    description: Text.optional(),
    remediation: Text.optional(),
};
/** Shared by both policies: how the working tree is enumerated and what counts as archived. */
export const FilesSchema = z
    .object({
    /** Directory names never walked (anywhere in the tree). */
    ignoreDirectories: z
        .array(z.string().min(1).max(255))
        .max(256)
        .default(["node_modules", ".git"]),
    archive: z
        .object({
        /** Directory names a walk skips unless a rule includes archived files. */
        directoryNames: z.array(z.string().min(1).max(255)).max(64).default([]),
        /** Globs of archived (historical-only) paths. */
        patterns: Globs.default([]),
    })
        .strict()
        .default({ directoryNames: [], patterns: [] }),
})
    .strict()
    .default({
    ignoreDirectories: ["node_modules", ".git"],
    archive: { directoryNames: [], patterns: [] },
});
const PathSetEntry = z.union([
    z.object({ path: RelPath, reason: Reason }).strict(),
    z.object({ glob: Glob, reason: Reason }).strict(),
    z.object({ regex: RegexSource, flags: RegexFlags, reason: Reason }).strict(),
]);
// ---------------------------------------------------------------------------------------------
// Analyzer options
// ---------------------------------------------------------------------------------------------
export const TypeScriptAnalyzerSchema = z
    .object({
    /** Source extensions parsed and tried when resolving an extensionless specifier. */
    extensions: z
        .array(z.string().regex(/^\.[a-z]{1,8}$/))
        .min(1)
        .max(16)
        .default([".ts", ".tsx"]),
    /** Local path aliases, e.g. `{ "prefix": "@/", "target": "src/" }`. */
    aliases: z
        .array(z.object({ prefix: z.string().min(1).max(256), target: z.string().max(4096) }).strict())
        .max(64)
        .default([]),
    /** Also read `compilerOptions.paths` from this tsconfig (single `*` wildcards only). */
    tsconfig: RelPath.optional(),
    /** Resolve workspace packages under this directory by package name and `exports`. */
    workspaces: z.boolean().default(true),
    /** Resolve `./x.js` to `./x.ts` as TypeScript's node16/nodenext resolution does. */
    rewriteJsExtensions: z.boolean().default(true),
})
    .strict();
export const RustAnalyzerSchema = z
    .object({
    /** Directory where `cargo metadata` runs (a package or a workspace). Default: the root. */
    workspace: RelPath.optional(),
    /** A consumer-supplied tree-sitter Rust grammar (.wasm), instead of `tree-sitter-rust`'s. */
    grammar: RelPath.optional(),
})
    .strict();
const GoProfileSchema = z
    .object({
    goos: z.string().regex(/^[a-z0-9]{1,16}$/),
    goarch: z.string().regex(/^[a-z0-9]{1,16}$/),
    /** Whether cgo is enabled: files importing "C" are built only then. Default false. */
    cgo: z.boolean().default(false),
    /** Extra build tags (`-tags`), including tool tags such as `goexperiment.x` or `amd64.v3`. */
    tags: z
        .array(z.string().regex(/^[\p{L}\p{N}_.]{1,64}$/u))
        .max(64)
        .default([]),
})
    .strict();
export const GoAnalyzerSchema = z
    .object({
    /**
     * Target profiles whose build constraints decide which files are built; edges are their
     * union. Default: one profile, linux/amd64 without cgo — never the host's configuration.
     */
    profiles: z
        .array(GoProfileSchema)
        .min(1)
        .max(16)
        .default([{ goos: "linux", goarch: "amd64", cgo: false, tags: [] }]),
    /** Go release whose `go1.N` build tags hold (`1.27`). Default: the standard library list's. */
    goVersion: z
        .string()
        .regex(/^1\.\d{1,3}$/)
        .optional(),
    /** `auto`: honour the nearest go.work as the go command does; `off`: as with GOWORK=off. */
    goWork: z.enum(["auto", "off"]).default("auto"),
    /** A consumer-supplied tree-sitter Go grammar (.wasm), instead of `tree-sitter-go`'s. */
    grammar: RelPath.optional(),
})
    .strict();
export const AnalyzersSchema = z
    .object({
    typescript: TypeScriptAnalyzerSchema.optional(),
    rust: RustAnalyzerSchema.optional(),
    go: GoAnalyzerSchema.optional(),
})
    .strict()
    .default({});
const CoverageAction = z.enum(["ignore", "warn", "incomplete", "error"]);
export const CoverageSchema = z
    .object({
    /**
     * Analyzers that must run (default: every configured one). A required analyzer that is not
     * configured in `analyzers`, unavailable, or absent from a supplied graph makes the outcome
     * `incomplete` — never `pass`. `[]` requires none.
     */
    require: z
        .array(z.enum(["typescript", "rust", "go"]))
        .max(8)
        .refine((ids) => new Set(ids).size === ids.length, "lists an analyzer more than once")
        .optional(),
    parseFailures: CoverageAction.default("incomplete"),
    unresolved: CoverageAction.default("warn"),
    unsupported: CoverageAction.default("warn"),
    /** Known coverage gaps, each with a reason: no finding and no incompleteness for matching paths. */
    acknowledged: z
        .array(z.object({ glob: Glob, reason: Reason }).strict())
        .max(512)
        .default([]),
})
    .strict()
    .default({
    parseFailures: "incomplete",
    unresolved: "warn",
    unsupported: "warn",
    acknowledged: [],
});
/**
 * Producers whose supplied graphs (`--graph`) may count as authoritative once they bind to the
 * working tree. A reviewed decision about the channel a graph arrives through — the producer
 * name is self-declared by the graph, so it identifies, it does not authenticate.
 */
export const GraphImportSchema = z
    .object({
    trustedProducers: z
        .array(z.object({ producer: z.string().min(1).max(128), reason: Reason }).strict())
        .max(16)
        .default([]),
})
    .strict()
    .default({ trustedProducers: [] });
// ---------------------------------------------------------------------------------------------
// Hygiene rule types
// ---------------------------------------------------------------------------------------------
const HygieneRules = [
    z.object({ ...RuleBase, type: z.literal("path-exists"), set: RuleId }).strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("protected-change"),
        set: RuleId,
        changes: z
            .array(z.enum(["D", "R"]))
            .min(1)
            .default(["D", "R"]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("reference-integrity"),
        sources: Globs.min(1),
        /** Reference shapes: a path starting with one of `prefixes` and ending in one of `extensions`. */
        references: z
            .object({
            prefixes: z.array(z.string().min(1).max(256)).min(1).max(64),
            extensions: z
                .array(z.string().regex(/^[A-Za-z0-9]{1,10}$/))
                .min(1)
                .max(32),
        })
            .strict(),
        /** Regions removed before scanning (e.g. generated blocks), as start/end regexes. */
        ignoreRegions: z
            .array(z.object({ start: RegexSource, end: RegexSource }).strict())
            .max(16)
            .default([]),
        /** `repository`: references to paths that must exist. `local-only`: references to local-only output. */
        targets: z.enum(["repository", "local-only"]).default("repository"),
        exceptions: z.array(PathException).max(4096).default([]),
        /**
         * Evidence manifests that let a reference to a removed file resolve. A missing target
         * resolves only through an entry for that exact path whose bytes were verified in Git at the
         * recorded commit (see `evidenceManifest.ts`); `roots` bounds which paths an entry may name.
         */
        archive: z
            .object({
            manifests: z.array(RelPath).min(1).max(256),
            roots: z.array(RelPath).min(1).max(64),
            /**
             * Required, so durability is always a stated choice: `"head"` checks reachability from
             * HEAD only (local); `{ remote, branch }` requires every archived commit to be reachable
             * from `refs/remotes/<remote>/<branch>` and never falls back to HEAD.
             */
            anchor: z.union([
                z.literal("head"),
                z
                    .object({
                    remote: z.string().refine(isSafeRefPart, "must be a plain remote name"),
                    branch: z.string().refine(isSafeRefPart, "must be a plain branch name"),
                })
                    .strict(),
            ]),
            /** Verification resource limits in bytes (defaults: 64 MiB object, 64 MiB batch, 1 GiB total). */
            limits: z
                .object({
                objectBytes: z.number().int().min(1).max(MAX_EVIDENCE_BYTES).optional(),
                batchBytes: z
                    .number()
                    .int()
                    .min(1)
                    .max(1024 * 1024 * 1024)
                    .optional(),
                totalBytes: z
                    .number()
                    .int()
                    .min(1)
                    .max(16 * 1024 * 1024 * 1024)
                    .optional(),
            })
                .strict()
                .optional(),
        })
            .strict()
            .optional(),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("command-target"),
        manifest: RelPath.default("package.json"),
        /** Command tokens that resolve to an archived path, or to one of these globs, are refused. */
        archive: z.boolean().default(true),
        targets: Globs.default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("import-restriction"),
        from: Globs.min(1),
        /** Refuse edges whose resolved target is archived. */
        archive: z.boolean().default(false),
        /** Refuse edges whose resolved target matches. */
        targets: Globs.default([]),
        /** Refuse edges whose raw specifier matches (resolved or not). */
        specifier: z.object({ regex: RegexSource, flags: RegexFlags }).strict().optional(),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("restricted-symbol-import"),
        files: Globs.min(1),
        names: z.array(z.string().min(1).max(256)).min(1).max(512),
        exempt: z.array(RelPath).max(512).default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("version-pin-consistency"),
        /** What is pinned, for messages (e.g. "Bun"). */
        subject: z.string().min(1).max(64),
        /** The first source is the reference; capture group 1 of `regex` is the version. */
        sources: z
            .array(z.object({ files: Globs.min(1), regex: RegexSource, flags: RegexFlags }).strict())
            .min(1)
            .max(16),
        exact: RegexSource.default("^\\d+\\.\\d+\\.\\d+$"),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("unreferenced-new-file"),
        files: Globs.min(1),
        haystack: Globs.min(1),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("large-file"),
        maxBytes: z.number().int().positive(),
        exclude: Globs.default([]),
        allow: z
            .array(z.object({ path: RelPath, reason: Reason }).strict())
            .max(4096)
            .default([]),
    })
        .strict(),
    z.object({ ...RuleBase, type: z.literal("duplicate-content"), files: Globs.min(1) }).strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("required-pattern"),
        files: Globs.min(1),
        regex: RegexSource,
        flags: RegexFlags,
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("metadata-block"),
        files: Globs.min(1),
        /** The tag that marks the block inside a `/** … *\/` comment, e.g. `@diagnostic`. */
        marker: z.string().regex(/^@[A-Za-z][A-Za-z0-9-]{0,63}$/),
        /** Recognised fields, in the order problems are reported. */
        fields: z
            .array(z
            .object({
            name: z.string().regex(/^[A-Za-z]{1,64}$/),
            required: z.boolean().default(false),
            allowed: z.array(z.string().min(1).max(128)).max(64).optional(),
        })
            .strict())
            .min(1)
            .max(64),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("frontmatter-field"),
        files: Globs.min(1),
        field: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
        disallow: z.array(z.string().max(128)).max(64).default([]),
        exceptions: z
            .array(z.object({ path: RelPath, reason: Reason }).strict())
            .max(4096)
            .default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("deleted-reference"),
        sources: Globs.min(1),
        exclude: Globs.default([]),
        /** Referenced file extensions recognised inside comments. */
        extensions: z
            .array(z.string().regex(/^[A-Za-z0-9]{1,10}$/))
            .min(1)
            .max(32)
            .default([
            "ts",
            "tsx",
            "js",
            "jsx",
            "mjs",
            "cjs",
            "scss",
            "css",
            "md",
            "sql",
            "json",
            "wgsl",
        ]),
        /** Comment syntax: `c` = `//`, `/* *\/`, `{/* *\/}`; `hash` = `#`. */
        comments: z.enum(["c", "hash"]).default("c"),
        aliases: z
            .array(z.object({ prefix: z.string().min(1).max(64), target: z.string().max(256) }).strict())
            .max(16)
            .default([]),
        exceptions: z.array(PathException).max(4096).default([]),
    })
        .strict(),
];
export const HygieneRuleSchema = z.discriminatedUnion("type", HygieneRules);
export const HygienePolicySchema = z
    .object({
    schema: z.literal(HYGIENE_POLICY_SCHEMA),
    files: FilesSchema,
    /** `check` runs only when a staged path matches one of these; omitted = always. */
    relevantPaths: Globs.optional(),
    /** Generated output that is legitimately absent from a fresh checkout. */
    localOnly: z
        .object({ patterns: Globs.default([]), tracked: z.array(RelPath).max(4096).default([]) })
        .strict()
        .default({ patterns: [], tracked: [] }),
    pathSets: z.record(RuleId, z.array(PathSetEntry).max(4096)).default({}),
    analyzers: AnalyzersSchema,
    coverage: CoverageSchema,
    graphImport: GraphImportSchema,
    rules: z.array(HygieneRuleSchema).max(256),
    plan: z
        .object({
        targets: Globs.min(1),
        references: Globs.min(1),
        /** Path sets whose members are always KEEP, with the reason shown. */
        keep: z
            .array(z.object({ set: RuleId, reason: Reason }).strict())
            .max(64)
            .default([]),
    })
        .strict()
        .optional(),
})
    .strict();
// ---------------------------------------------------------------------------------------------
// Architecture rule types
// ---------------------------------------------------------------------------------------------
const DomainId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/);
const GoPackagePath = z
    .string()
    .min(1)
    .max(1024)
    .superRefine((value, ctx) => {
    const problem = importPathProblem(value);
    if (problem)
        ctx.addIssue({ code: "custom", message: `"${value}": ${problem}` });
});
const GoIdentifier = z
    .string()
    .regex(/^[\p{L}_][\p{L}\p{N}_]{0,255}$/u, "must be a Go identifier (a member name, no package)");
const EdgeKinds = z.array(z.enum(EDGE_KINDS)).max(EDGE_KINDS.length);
const ArchitectureRules = [
    z.object({ ...RuleBase, type: z.literal("manifest-integrity") }).strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("domain-dependencies"),
        /** Edge kinds never checked against `mayImport` (default: type-only imports). */
        ignoreKinds: EdgeKinds.default(["type"]),
        exceptions: z
            .array(z.object({ fromDomain: DomainId, toFile: RelPath, reason: Reason }).strict())
            .max(4096)
            .default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("cycles"),
        /** Edge kinds that form a cycle (default: static runtime only). */
        kinds: EdgeKinds.min(1).default(["runtime"]),
        relations: z.array(z.enum(EDGE_RELATIONS)).min(1).default(["import", "reexport", "require"]),
        /** `domains`: files owned by a domain; `sources`: every analyzed file. */
        scope: z.enum(["domains", "sources"]).default("domains"),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("restricted-dependency"),
        from: Globs.min(1),
        /** Repository files that `from` may not depend on (globs over resolved edges). */
        to: z.array(RepositoryTargetGlob).max(512).default([]),
        /** External packages and built-ins that `from` may not import (see `specifiers.ts`). */
        packages: z.array(SpecifierPattern).max(512).default([]),
        ignoreKinds: EdgeKinds.default([]),
        excludeArchivedTargets: z.boolean().default(false),
        exceptions: z.array(PathException).max(4096).default([]),
    })
        .strict()
        .refine((r) => r.to.length + r.packages.length > 0, {
        message: "names nothing to restrict: set `to` (repository files) or `packages`",
    }),
    z
        .object({
        ...RuleBase,
        type: z.literal("resource-ownership"),
        from: Globs.min(1),
        /** External specifiers (packages, built-ins) that are the resource (see `specifiers.ts`). */
        specifiers: z.array(SpecifierPattern).max(64).default([]),
        /** Repository files that are the resource. */
        files: z.array(RelPath).max(64).default([]),
        /** Who may depend on it: an exact file, or a directory prefix ending in `/`. */
        owners: z
            .array(z.object({ path: RelPath, reason: Reason }).strict())
            .max(512)
            .default([]),
        /** Why no file may use the resource; required exactly when `owners` is empty. */
        unowned: Reason.optional(),
        ignoreKinds: EdgeKinds.default(["type"]),
    })
        .strict()
        .refine((r) => r.specifiers.length + r.files.length > 0, {
        message: "names no resource: set `specifiers` or `files`",
    })
        .refine((r) => (r.owners.length === 0) === (r.unowned !== undefined), {
        message: "declare who may use the resource in `owners`, or that nobody may with an `unowned` reason (exactly one)",
    }),
    z
        .object({
        ...RuleBase,
        type: z.literal("literal-ownership"),
        from: Globs.min(1),
        owners: z
            .array(z
            .object({
            owner: RelPath,
            label: z.string().min(1).max(256),
            /** Owned roots without a trailing slash; a literal starting with `<root>/` is owned. */
            roots: z.array(z.string().min(1).max(256)).min(1).max(32),
            /** The owner's API a consumer should call instead. */
            api: z.array(z.string().min(1).max(256)).max(64).default([]),
            reason: Reason,
        })
            .strict())
            .min(1)
            .max(64),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("unmapped-directories"),
        watch: z.array(RelPath).min(1).max(64),
        extensions: z
            .array(z.string().regex(/^\.[a-z]{1,8}$/))
            .min(1)
            .max(16),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("documentation-drift"),
        document: RelPath,
        /** Domain id globs whose root directory name the document must mention. */
        domains: Globs.min(1),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("unmodeled-dependency"),
        /** Files outside every domain, under these globs, whose edges into a domain are reported. */
        watch: Globs.min(1),
        ignoreKinds: EdgeKinds.default(["type"]),
        /** Reviewed edges; still reported, as `known`, so the list never hides growth. */
        knownEdges: z
            .array(z.object({ from: RelPath, to: RelPath, reason: Reason }).strict())
            .max(4096)
            .default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("symbol-usage"),
        /**
         * The language whose symbol facts the rule reads; it applies to that language's files in
         * `from`. Go is the language with symbol facts today.
         */
        language: z.enum(["go"]),
        from: Globs.min(1),
        /** Package members `from` may not use: canonical import path and member names. */
        symbols: z
            .array(z
            .object({
            package: GoPackagePath,
            names: z.array(GoIdentifier).min(1).max(256),
        })
            .strict())
            .min(1)
            .max(256),
        /** `call`: callee of a call. `reference`: any other use (a function value, a type…). */
        usages: z
            .array(z.enum(["call", "reference"]))
            .min(1)
            .max(2)
            .default(["call", "reference"]),
        ignoreKinds: EdgeKinds.default([]),
        exceptions: z
            .array(z
            .object({ path: RelPath, package: GoPackagePath, name: GoIdentifier, reason: Reason })
            .strict())
            .max(4096)
            .default([]),
    })
        .strict(),
    z
        .object({
        ...RuleBase,
        type: z.literal("typescript/bundler-ignore-local"),
        from: Globs.min(1),
        /** Specifier prefixes that denote a local module besides `./` and `../`. */
        localPrefixes: z.array(z.string().min(1).max(64)).max(32).default([]),
    })
        .strict(),
];
export const ArchitectureRuleSchema = z.discriminatedUnion("type", ArchitectureRules);
export const DomainSchema = z
    .object({
    id: DomainId,
    /** A directory, or a single file, the domain owns. The longest matching root wins. */
    root: RelPath,
    description: Text,
    mayImport: z.array(DomainId).max(512).default([]),
    language: z.string().max(32).optional(),
})
    .strict();
export const ArchitecturePolicySchema = z
    .object({
    schema: z.literal(ARCHITECTURE_POLICY_SCHEMA),
    files: FilesSchema,
    relevantPaths: Globs.default([]),
    /** Extra files analyzers parse besides domain roots (rule `from`/`watch` globs are added). */
    sources: Globs.default([]),
    analyzers: AnalyzersSchema,
    coverage: CoverageSchema,
    graphImport: GraphImportSchema,
    domains: z.array(DomainSchema).max(4096),
    /** Intentional relationships a static graph cannot show (FFI, a service call, an API). */
    declaredRelationships: z
        .array(z
        .object({
        from: DomainId,
        to: DomainId,
        kind: z.enum(["ffi", "service", "api", "build", "other"]),
        reason: Reason,
    })
        .strict())
        .max(4096)
        .default([]),
    rules: z.array(ArchitectureRuleSchema).max(256),
})
    .strict();
// ---------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------
export class PolicyError extends Error {
    issues;
    constructor(message, issues) {
        super(message);
        this.issues = issues;
        this.name = "PolicyError";
    }
}
function parseJson(text, path) {
    if (Buffer.byteLength(text) > MAX_POLICY_BYTES) {
        throw new PolicyError(`${path} is larger than ${MAX_POLICY_BYTES} bytes`, []);
    }
    try {
        return JSON.parse(text);
    }
    catch (error) {
        throw new PolicyError(`${path} is not valid JSON`, [
            error instanceof Error ? error.message : String(error),
        ]);
    }
}
function zodIssues(error) {
    return error.issues.slice(0, 50).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}
/** Regexes compile, rule ids are unique, referenced sets exist. */
function crossChecks(rules, regexes, issues) {
    const seen = new Set();
    for (const rule of rules) {
        if (seen.has(rule.id))
            issues.push(`rules: duplicate rule id "${rule.id}"`);
        seen.add(rule.id);
    }
    for (const r of regexes) {
        const compiled = compileRegex(r.source, r.flags);
        if (typeof compiled === "string")
            issues.push(`${r.at}: ${compiled}`);
    }
}
export function parseHygienePolicy(text, path) {
    const parsed = HygienePolicySchema.safeParse(parseJson(text, path));
    if (!parsed.success)
        throw new PolicyError(`${path} is not a valid ${HYGIENE_POLICY_SCHEMA}`, zodIssues(parsed.error));
    const policy = parsed.data;
    const issues = [];
    const regexes = [];
    for (const [name, entries] of Object.entries(policy.pathSets))
        entries.forEach((e, i) => {
            if ("regex" in e)
                regexes.push({ at: `pathSets.${name}.${i}`, source: e.regex, flags: e.flags });
        });
    policy.rules.forEach((rule, i) => {
        const at = `rules.${i} (${rule.id})`;
        if ((rule.type === "path-exists" || rule.type === "protected-change") &&
            !policy.pathSets[rule.set])
            issues.push(`${at}: unknown path set "${rule.set}"`);
        if (rule.type === "reference-integrity")
            rule.ignoreRegions.forEach((r, j) => {
                regexes.push({ at: `${at}.ignoreRegions.${j}.start`, source: r.start, flags: "g" });
                regexes.push({ at: `${at}.ignoreRegions.${j}.end`, source: r.end, flags: "g" });
            });
        if (rule.type === "import-restriction" && rule.specifier)
            regexes.push({
                at: `${at}.specifier`,
                source: rule.specifier.regex,
                flags: rule.specifier.flags,
            });
        if (rule.type === "version-pin-consistency") {
            regexes.push({ at: `${at}.exact`, source: rule.exact });
            rule.sources.forEach((s, j) => {
                regexes.push({ at: `${at}.sources.${j}`, source: s.regex, flags: s.flags });
            });
        }
        if (rule.type === "required-pattern")
            regexes.push({ at, source: rule.regex, flags: rule.flags });
    });
    for (const keep of policy.plan?.keep ?? [])
        if (!policy.pathSets[keep.set])
            issues.push(`plan.keep: unknown path set "${keep.set}"`);
    crossChecks(policy.rules, regexes, issues);
    if (issues.length > 0)
        throw new PolicyError(`${path} is not a valid ${HYGIENE_POLICY_SCHEMA}`, issues);
    return { policy, identity: identityOf(text, path) };
}
export function parseArchitecturePolicy(text, path) {
    const parsed = ArchitecturePolicySchema.safeParse(parseJson(text, path));
    if (!parsed.success)
        throw new PolicyError(`${path} is not a valid ${ARCHITECTURE_POLICY_SCHEMA}`, zodIssues(parsed.error));
    const policy = parsed.data;
    const issues = [];
    crossChecks(policy.rules, [], issues);
    const tsRules = policy.rules.filter((r) => r.type === "typescript/bundler-ignore-local");
    if (tsRules.length > 0 && !policy.analyzers.typescript)
        issues.push("rules: typescript/bundler-ignore-local needs analyzers.typescript");
    if (issues.length > 0)
        throw new PolicyError(`${path} is not a valid ${ARCHITECTURE_POLICY_SCHEMA}`, issues);
    return { policy, identity: identityOf(text, path) };
}
function identityOf(text, path) {
    return { path, digest: createHash("sha256").update(text).digest("hex") };
}
