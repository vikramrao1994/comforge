import path from "node:path";
import { z } from "zod";
import { CliError, fail } from "./errors.ts";
import { canonical } from "./json.ts";
import { isOrdinary, readOrdinary } from "./ordinary.ts";
import { RUNNER_KINDS, TDD_MODES } from "./tdd/policy.ts";
import { TASK_TYPE, TRISTATE } from "./tdd/recommend.ts";

/**
 * `comforge.config.json`: one versioned, strictly validated file at the repository root.
 *
 * Trust: configuration is repository text and grants nothing by being present. The sections
 * that decide where and how the CLI writes, what it validates and which identities it trusts
 * (`TRUSTED_SECTIONS`) are read from the base revision an initiative started from, i.e. what
 * the owner already merged, never from the candidate's working tree. A candidate that changes
 * any of them is refused for publication (`untrusted-config-change`) until the owner merges
 * the change by other means. Unknown keys and unknown versions fail closed everywhere.
 *
 * The file never holds a credential: `security.credentials` names where a token comes from
 * (an environment variable or the `gh` login), and the token itself is read per process,
 * held in memory and never written, logged or passed to a child process.
 */

export const CONFIG_FILE = "comforge.config.json";
export const CONFIG_SCHEMA = "comforge-config/v1";

const NAME = z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/, "a GitHub owner or repository name");
const LOGIN = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/, "a GitHub login");
const REF = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/, "a branch name");
const REL_PATH = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) => !path.isAbsolute(p) && !p.split(/[\\/]/).includes("..") && !p.includes("\0"),
    "a path inside the repository",
  );
/** A command is an argument vector, never a shell string: nothing is interpolated. */
const COMMAND = z.array(z.string().min(1).max(4000)).min(1).max(100);
const ORIGIN = z
  .string()
  .url()
  .refine((u) => /^https:\/\//.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(u), {
    message: "https, or http on localhost for a local test server",
  });
const ENV_NAME = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, "an environment variable name");

/** Capabilities the CLI can use; each maps to exactly one @comforge/github write kind. */
export const CLI_CAPABILITIES = ["pulls:create", "pulls:update", "issues:comment"] as const;
/**
 * Writes outside the SDK, each through one audited host adapter; never granted by default.
 * `pulls:assign` assigns the configured login; `pulls:ready` marks the pull request this
 * command published ready for review (GitHub's REST API cannot); `branches:delete` deletes an
 * initiative's own merged branch under a lease during cleanup.
 */
export const HOST_CAPABILITIES = ["pulls:assign", "pulls:ready", "branches:delete"] as const;
/**
 * SDK writes of the governance services (specification publication), never granted by default:
 * a repository opts in by listing them, and owner-grant mode still needs a scoped grant.
 */
export const GOVERNANCE_CAPABILITIES = ["issues:create", "issues:update"] as const;
/**
 * Artifact exchange writes (`comforge artifacts attach|revoke|prune`): storage objects (draft-release
 * assets, issue artifacts, native attachments) and their reference comments. Never granted by
 * default; reads need only the repository's own read access.
 */
export const ARTIFACT_CAPABILITIES = ["artifacts:write"] as const;

/**
 * Sections added after 0.1.0. Each defaults to 0.1.0 behaviour and is left out of the trusted
 * digest while it equals its default, so initiatives started under 0.1.0 keep their digest.
 */
const LEDGER_DIR = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "a directory name inside the git common directory");
const NAMESPACE = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
/**
 * Issue #206 (R1): what a validation command needs to run, declared once beside it. Read as data
 * by a readiness check (programs resolved on a PATH, value names compared with bound names),
 * never run. Optional with no default, so a configuration without it keeps its trusted digest.
 */
const REQUIREMENTS = z
  .object({
    /** Programs the command runs besides its first word (`cargo` behind `bun run desktop:check`). */
    programs: z
      .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/, "a program name"))
      .max(16)
      .optional(),
    /** Environment variable names the command reads (values are never part of a configuration). */
    values: z
      .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, "an environment variable name"))
      .max(16)
      .optional(),
    /** It needs the network (not checked: a readiness check probes nothing). */
    network: z.boolean().optional(),
    /** It needs a browser runtime (not checked). */
    browser: z.boolean().optional(),
  })
  .strict();
const NAMED_COMMAND = z
  .object({
    name: z.string().regex(/^[a-z0-9][a-z0-9:._-]{0,63}$/),
    run: COMMAND,
    requires: REQUIREMENTS.optional(),
  })
  .strict();

const StateSection = z
  .object({
    /**
     * Directory (in the git common directory) of the GitHub write ledger. Sharing the
     * directory of an earlier lifecycle keeps its unresolved writes under their own identities.
     */
    writeLedgerDirectory: LEDGER_DIR.default("comforge"),
    /** An earlier lifecycle's local state that `comforge migrate` imports; until then its tickets are refused. */
    legacy: z
      .object({
        directory: LEDGER_DIR,
        format: z.literal("agent-lifecycle/v1"),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
const LifecycleSection = z
  .object({
    /** start refuses when the remote already has the branch or a pull request for it. */
    remotePreflight: z.boolean().default(false),
    /** A phase starts only after its ticket's initiative was cleaned up. */
    phaseRequiresCleanParent: z.boolean().default(false),
  })
  .strict();
const VerificationSection = z
  .object({
    /** Validate a fresh clone of the exact commit (provisioned like a new checkout), not the working checkout. */
    snapshot: z.boolean().default(false),
    /** Exit statuses of a validation command that mean "could not run", recorded as UNAVAILABLE. */
    unavailableExitStatuses: z.array(z.number().int().min(1).max(255)).max(20).default([]),
    /** A JSON file a validation command writes, recorded (size-bounded) with the result. */
    summary: z
      .object({ path: REL_PATH, maxBytes: z.number().int().min(1).max(1_000_000).default(200_000) })
      .strict()
      .nullable()
      .default(null),
    /** Extra validation commands run only when named with --with NAME (for example end-to-end tests). */
    optional: z.array(NAMED_COMMAND).max(10).default([]),
    /**
     * After the commands pass, judge the commit range from the initiative's base with
     * `comforge security check` (optional @comforge/validation), reading the security policy from
     * that base. A failing check is FAIL, an incomplete one UNAVAILABLE: never PASS. Optional, with
     * no default, so configurations without it keep their trusted digest.
     */
    security: z
      .object({ policy: REL_PATH.default("comforge.security.json") })
      .strict()
      .optional(),
    /**
     * `comforge verification` (optional, experimental @comforge/verification): off unless enabled, and
     * advisory only. It names neither the engine's file nor the models: the owner's own settings name
     * the file, the command line the scope. No default, so configurations without it keep their digest.
     */
    engine: z
      .object({
        enabled: z.boolean().default(false),
        id: z.literal("blood").default("blood"),
        mode: z.literal("advisory").default("advisory"),
        limits: z
          .object({
            timeoutMs: z.number().int().min(100).max(600_000).optional(),
            maxStates: z.number().int().min(1).max(5_000_000).optional(),
            maxInputBytes: z.number().int().min(1024).max(67_108_864).optional(),
            maxOutputBytes: z.number().int().min(1024).max(67_108_864).optional(),
            maxMemoryMiB: z.number().int().min(32).max(16_384).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
/** A repository-relative glob: `**` any number of segments, `*` and `?` within one segment. */
const GLOB = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) =>
      !p.startsWith("/") && !p.includes("\\") && !p.includes("\0") && !p.split("/").includes(".."),
    "a repository-relative glob",
  );
/**
 * The opt-in test-driven development policy (`workflow.tdd`). Off by default; a task can raise
 * the mode with `start --tdd MODE` but never lower it. Trusted: read from the base revision, so a
 * candidate cannot weaken the policy it is judged by.
 */
const TddSection = z
  .object({
    mode: z.enum(TDD_MODES).default("off"),
    /** Freeze verified tests, fixtures and runner configuration (required in enforce). */
    protectTests: z.boolean().default(true),
    /** Test files: writable while authoring tests, frozen once RED is verified. */
    testPaths: z.array(GLOB).max(50).default([]),
    /** Fixtures, snapshots and runner configuration, protected like tests. */
    supportPaths: z.array(GLOB).max(50).default([]),
    /** Neither tests nor implementation (documentation): never gated. */
    exemptPaths: z.array(GLOB).max(50).default(["**/*.md", "docs/**"]),
    /**
     * The trusted test command. `{report}` in an argument is replaced by a fresh report path
     * (JUnit for bun and pytest, JSON for vitest); go reads `go test -json` from stdout. An
     * argument that is exactly `{changed}` becomes the test files that differ from the
     * initiative's base (focused selection; never shell-interpolated).
     */
    runner: z
      .object({
        kind: z.enum(RUNNER_KINDS),
        run: COMMAND,
        timeoutSeconds: z.number().int().min(1).max(86400).default(900),
        /** Test files `{changed}` may select (default: testPaths). */
        selectPaths: z.array(GLOB).min(1).max(50).optional(),
        /** The most files `{changed}` may select; more is refused. Default 200. */
        maxSelected: z.number().int().min(1).max(2000).optional(),
        /** Wrapper scripts and runner configuration that must equal the base at every run. */
        trustedFiles: z.array(GLOB).min(1).max(50).optional(),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((t, issue) => {
    if (t.mode === "off") return;
    if (t.testPaths.length === 0)
      issue.addIssue({
        code: "custom",
        message: "testPaths is required when mode is not off",
        path: ["testPaths"],
      });
    if (!t.runner)
      issue.addIssue({
        code: "custom",
        message: "runner is required when mode is not off",
        path: ["runner"],
      });
    if (t.mode === "enforce" && !t.protectTests)
      issue.addIssue({
        code: "custom",
        message: "protectTests must be true in enforce mode",
        path: ["protectTests"],
      });
  });
/**
 * Advisory TDD recommendations (`workflow.tddRecommendation`): the repository's own rules for
 * which mode suits a declared kind of task. Absent or `enabled: false` (the default): no
 * recommendation. Trusted: read from the base revision. Kept out of `workflow.tdd`, so it never
 * changes a pinned policy or its digest, and it activates nothing.
 */
const TASK_TYPE_ID = z.string().regex(TASK_TYPE, "a task type is 1-40 of a-z 0-9 -");
const FACT = z.array(z.enum(TRISTATE)).min(1).max(3);
const TddRecommendationSection = z
  .object({
    enabled: z.boolean().default(false),
    /** The task types a classification may declare; any other is reported as unknown. */
    taskTypes: z.array(TASK_TYPE_ID).max(50).default([]),
    /** Evaluated in order; the first rule whose every condition holds decides. */
    rules: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
            when: z
              .object({
                taskTypes: z.array(TASK_TYPE_ID).min(1).max(50).optional(),
                deterministic: FACT.optional(),
                meaningfulRed: FACT.optional(),
                mixedScope: FACT.optional(),
              })
              .strict(),
            recommend: z.enum(TDD_MODES),
          })
          .strict(),
      )
      .max(100)
      .default([]),
    /** The advice when no rule matches. */
    fallback: z.enum(TDD_MODES).default("off"),
  })
  .strict()
  .superRefine((r, issue) => {
    const ids = new Set<string>();
    r.rules.forEach((rule, i) => {
      if (ids.has(rule.id))
        issue.addIssue({
          code: "custom",
          message: `duplicate rule id ${rule.id}`,
          path: ["rules", i, "id"],
        });
      ids.add(rule.id);
      for (const t of rule.when.taskTypes ?? [])
        if (!r.taskTypes.includes(t))
          issue.addIssue({
            code: "custom",
            message: `task type ${t} is not listed in taskTypes`,
            path: ["rules", i, "when", "taskTypes"],
          });
    });
  });
const WorkflowSection = z
  .object({
    tdd: TddSection.default(TddSection.parse({})),
    tddRecommendation: TddRecommendationSection.optional(),
  })
  .strict();

const PublicationSection = z
  .object({
    /** Trusted checks run in the checkout before anything is pushed (for example evidence or commit-message checks). */
    checks: z.array(NAMED_COMMAND).max(10).default([]),
    /** A trusted command printing the pull request body (Markdown) on stdout; the CLI appends its marker. */
    bodyCommand: COMMAND.nullable().default(null),
    /** Appends `<!-- <completion namespace>:publication ticket=… head=… -->` to the body. */
    marker: z.boolean().default(false),
    /** Create the pull request as a draft and mark it ready after the handoff checks (needs pulls:ready). */
    draftFirst: z.boolean().default(false),
    /** Namespace of the completion-link block in pull request bodies. */
    linkMarkerNamespace: NAMESPACE.default("comforge"),
    /** pullRequest.reason given to a non-implementation result delivered with its own pull request. */
    reportPullRequestReason: z.string().min(1).max(300).nullable().default(null),
  })
  .strict();
const CleanupSection = z
  .object({
    /** Delete the initiative's merged remote branch under a lease (needs branches:delete and an authorization). */
    deleteRemoteBranch: z.boolean().default(false),
    /** Delete the primary's local copy of the initiative branch when it is fully merged. */
    deleteLocalBranch: z.boolean().default(false),
    /** Fast-forward the primary's base branch when it is checked out, clean and behind. */
    fastForwardPrimary: z.boolean().default(false),
    /** Trusted commands run in the primary after the checkout is removed (for example an index refresh). */
    after: z.array(NAMED_COMMAND).max(5).default([]),
  })
  .strict();

/**
 * Advisory reviews (@comforge/core review protocol): the identity reviews are published and read
 * under, and the logins whose reviews count as trusted provenance. Absent: no review services.
 */
const ReviewSection = z
  .object({
    reviewScheme: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}\/v\d+$/),
    markerNamespace: NAMESPACE,
    publisherName: z.string().min(1).max(80),
    publishToolName: z.string().regex(/^[a-z0-9_]{1,64}$/),
    trustedAuthors: z
      .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$/))
      .max(20)
      .default([]),
  })
  .strict()
  .nullable();
/**
 * Discussion comments (0.6.0): owner-confirmed comments on a published specification issue,
 * idempotent under a hidden marker `<!-- <markerNamespace>:issue-comment v1 issue=N key=K digest=D -->`.
 * Evidence only: never a specification change, a review, a completion or an authorization.
 * Absent: no discussion publication.
 */
const DiscussionSection = z
  .object({
    scheme: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}\/v\d+$/),
    markerNamespace: NAMESPACE,
    publisherName: z.string().min(1).max(80),
    publishToolName: z.string().regex(/^[a-z0-9_]{1,64}$/),
  })
  .strict()
  .nullable();
/**
 * A canonical repository path: `/`-separated, no empty, `.` or `..` segment, no backslash, no
 * control character, no leading or trailing slash. Prefix matching is only sound on paths in
 * this one spelling; anything else is refused rather than normalized.
 */
export function isCanonicalRepoPath(p: unknown): p is string {
  if (typeof p !== "string" || p.length === 0 || p.length > 1024) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (p.includes("\\") || /[\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** Repository files a remote reader may fetch at a commit (prefixes); empty = the report directory only. */
const ArtifactsSection = z
  .object({
    readable: z
      .array(z.string().max(300).refine(isCanonicalRepoPath, "a canonical repository path"))
      .max(50)
      .refine((a) => new Set(a).size === a.length, "readable paths must be unique")
      .default([]),
  })
  .strict();

export const SECTION_DEFAULTS = {
  review: null,
  discussion: null,
  artifacts: ArtifactsSection.parse({}),
  state: StateSection.parse({}),
  lifecycle: LifecycleSection.parse({}),
  verification: VerificationSection.parse({}),
  publication: PublicationSection.parse({}),
  cleanup: CleanupSection.parse({}),
  workflow: WorkflowSection.parse({}),
} as const;

export const ConfigSchema = z
  .object({
    $schema: z.string().max(500).optional(),
    schema: z.literal(CONFIG_SCHEMA),
    repository: z
      .object({
        owner: NAME,
        name: NAME,
        baseBranch: REF.default("main"),
        remote: z
          .string()
          .regex(/^[A-Za-z0-9._-]{1,100}$/)
          .default("origin"),
        apiOrigin: ORIGIN.default("https://api.github.com"),
        webOrigin: ORIGIN.default("https://github.com"),
      })
      .strict(),
    tickets: z
      .object({
        pattern: z
          .string()
          .max(300)
          .refine((p) => {
            if (!p.startsWith("^") || !p.endsWith("$")) return false;
            try {
              new RegExp(p);
              return true;
            } catch {
              return false;
            }
          }, "an anchored regular expression (^…$)")
          .default("^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$"),
        branchPrefix: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]*\/$/, "a lower-case prefix ending in /")
          .default("agent/"),
      })
      .strict()
      .default({ pattern: "^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$", branchPrefix: "agent/" }),
    checkout: z
      .object({
        /** Where isolated checkouts are created, relative to the repository root. */
        parent: z.string().min(1).max(300).optional(),
        /** Run in each new checkout, in order, before anything else (e.g. install). */
        provision: z.array(COMMAND).max(20).default([]),
      })
      .strict()
      .default({ provision: [] }),
    validation: z
      .object({
        commands: z
          .array(
            z
              .object({
                name: z.string().regex(/^[a-z0-9][a-z0-9:._-]{0,63}$/),
                run: COMMAND,
                requires: REQUIREMENTS.optional(),
                /**
                 * Issue #206: this check may be deferred to the owner by an approval that names
                 * it (`verify --defer NAME`): then it is not run, the validation is UNAVAILABLE
                 * (never PASS) and the head is published only as a draft. Absent: never deferred.
                 */
                defer: z.literal("owner").optional(),
              })
              .strict(),
          )
          .min(1)
          .max(20),
        timeoutSeconds: z.number().int().min(1).max(86_400).default(3600),
      })
      .strict(),
    evidence: z
      .object({
        /** Where reports and evidence of an initiative are committed. */
        reportDir: REL_PATH.default("docs/comforge"),
      })
      .strict()
      .default({ reportDir: "docs/comforge" }),
    commits: z
      .object({
        /** Every commit of an initiative carries `<trailer>: <TICKET>`; null to not require one. */
        trailer: z
          .string()
          .regex(/^[A-Z][A-Za-z-]{0,39}$/)
          .nullable()
          .default("Ticket"),
      })
      .strict()
      .default({ trailer: "Ticket" }),
    specification: z
      .object({
        /** When true, `start` needs `--issue N` naming a published, digest-verified specification. */
        required: z.boolean().default(true),
        digestScheme: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}\/v\d+$/),
        markerNamespace: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
        publisherName: z.string().min(1).max(80),
        publishToolName: z.string().regex(/^[a-z0-9_]{1,64}$/),
      })
      .strict()
      .nullable()
      .default(null),
    completion: z
      .object({
        scheme: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}\/v\d+$/),
        markerNamespace: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
        runner: z
          .object({
            id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
            label: z.string().min(1).max(80),
          })
          .strict(),
        publishCommand: z.string().min(1).max(120).default("comforge complete"),
      })
      .strict()
      .nullable()
      .default(null),
    context: z.object({ manifest: REL_PATH }).strict().nullable().default(null),
    state: StateSection.default(SECTION_DEFAULTS.state),
    lifecycle: LifecycleSection.default(SECTION_DEFAULTS.lifecycle),
    verification: VerificationSection.default(SECTION_DEFAULTS.verification),
    publication: PublicationSection.default(SECTION_DEFAULTS.publication),
    cleanup: CleanupSection.default(SECTION_DEFAULTS.cleanup),
    workflow: WorkflowSection.default(SECTION_DEFAULTS.workflow),
    review: ReviewSection.default(null),
    discussion: DiscussionSection.default(null),
    artifacts: ArtifactsSection.default(SECTION_DEFAULTS.artifacts),
    security: z
      .object({
        capabilities: z
          .array(
            z.enum([
              ...CLI_CAPABILITIES,
              ...HOST_CAPABILITIES,
              ...GOVERNANCE_CAPABILITIES,
              ...ARTIFACT_CAPABILITIES,
            ]),
          )
          .max(
            CLI_CAPABILITIES.length +
              HOST_CAPABILITIES.length +
              GOVERNANCE_CAPABILITIES.length +
              ARTIFACT_CAPABILITIES.length,
          )
          .default([...CLI_CAPABILITIES]),
        /**
         * Who authorizes GitHub writes. Absent: every write is refused. `owner-grant`: each
         * write needs an owner-signed grant (Ed25519, @comforge/core grant protocol) bound to
         * this repository, ticket, issue, specification digest, base, commit and branch, with
         * an expiry and an attempt limit. `operator`: whoever runs the CLI with the credential
         * is the authority (no independent authorization; an explicit owner choice).
         */
        authorization: z
          .discriminatedUnion("mode", [
            z
              .object({
                mode: z.literal("owner-grant"),
                grantScheme: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}\/v\d+$/),
                trustedKeys: z
                  .array(
                    z
                      .object({
                        keyId: z.string().regex(/^[0-9a-f]{16,64}$/),
                        publicKeyPem: z.string().startsWith("-----BEGIN PUBLIC KEY-----").max(1000),
                        label: z.string().min(1).max(80),
                      })
                      .strict(),
                  )
                  .min(1)
                  .max(10),
                /** Grant ids the owner revoked (merged to the base): refused even when valid. */
                revokedGrants: z.array(z.string().uuid()).max(1000).optional(),
              })
              .strict(),
            z.object({ mode: z.literal("operator") }).strict(),
          ])
          .nullable()
          .default(null),
        /** Namespace of the write ledger in `<git common dir>/<state.writeLedgerDirectory>/`. */
        ledgerNamespace: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
          .default("writes"),
        /** Namespace of the correlation markers the writer appends to created bodies. */
        markerNamespace: z
          .string()
          .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
          .default("comforge-cli"),
        credentials: z
          .discriminatedUnion("source", [
            z.object({ source: z.literal("env"), variable: ENV_NAME }).strict(),
            z.object({ source: z.literal("gh") }).strict(),
          ])
          .default({ source: "env", variable: "GITHUB_TOKEN" }),
        delivery: z
          .object({
            /** Assigned to each published pull request (through the audited `gh` host adapter). */
            assignee: LOGIN.nullable().default(null),
          })
          .strict()
          .default({ assignee: null }),
      })
      .strict()
      .default({
        capabilities: [...CLI_CAPABILITIES],
        authorization: null,
        ledgerNamespace: "writes",
        markerNamespace: "comforge-cli",
        credentials: { source: "env", variable: "GITHUB_TOKEN" },
        delivery: { assignee: null },
      }),
  })
  .strict();

export type ComforgeConfig = z.infer<typeof ConfigSchema>;
export type ConfigInput = z.input<typeof ConfigSchema>;

/** Sections a candidate revision may not change for its own publication. */
export const TRUSTED_SECTIONS = [
  "schema",
  "repository",
  "tickets",
  "validation",
  "specification",
  "completion",
  "security",
  "state",
  "lifecycle",
  "verification",
  "publication",
  "cleanup",
  "review",
  "discussion",
  "artifacts",
  "workflow",
] as const satisfies readonly (keyof ComforgeConfig)[];

/** Trusted sections added after 0.1.0: in the digest only when they differ from their default. */
const LATER_SECTIONS = new Set<string>(Object.keys(SECTION_DEFAULTS));

export function parseConfig(text: string, source: string): ComforgeConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail("config-invalid", `${source} is not JSON`, { source });
  }
  if (
    raw !== null &&
    typeof raw === "object" &&
    "schema" in raw &&
    (raw as { schema: unknown }).schema !== CONFIG_SCHEMA
  )
    fail("config-invalid", `${source} has an unknown schema version`, {
      source,
      schema: (raw as { schema: unknown }).schema,
      supported: CONFIG_SCHEMA,
    });
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success)
    fail("config-invalid", `${source} is not a valid ${CONFIG_SCHEMA} configuration`, {
      source,
      issues: parsed.error.issues
        .slice(0, 20)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    });
  return (parsed as { data: ComforgeConfig }).data;
}

/** The working tree's configuration (candidate text: guidance and local settings only). */
export function readWorkingConfig(root: string): ComforgeConfig {
  const file = path.join(root, CONFIG_FILE);
  let text: string;
  try {
    text = readOrdinary(file);
  } catch {
    if (!isOrdinary(file))
      throw new CliError("config-invalid", `${CONFIG_FILE} is no ordinary file, and is not read`, {
        root,
      });
    throw new CliError("config-missing", `no ${CONFIG_FILE} in ${root}; run comforge init`, {
      root,
    });
  }
  return parseConfig(text, CONFIG_FILE);
}

export const trustedPart = (config: ComforgeConfig) =>
  Object.fromEntries(
    TRUSTED_SECTIONS.filter(
      (k) =>
        !LATER_SECTIONS.has(k) ||
        canonical(config[k]) !== canonical(SECTION_DEFAULTS[k as keyof typeof SECTION_DEFAULTS]),
    ).map((k) => [k, config[k]]),
  );

/**
 * The path prefixes a remote reader may fetch. The default (an empty `artifacts.readable`) is the
 * report directory, so the effective set is what is compared and authorized, never the raw list.
 */
export const readableArtifacts = (config: ComforgeConfig): readonly string[] =>
  config.artifacts.readable.length > 0
    ? config.artifacts.readable
    : [config.evidence.reportDir.replace(/\/+$/, "")];

/**
 * Trusted sections in which `candidate` differs from `trusted`. `artifacts` is also reported when
 * only its effective default moved (an `evidence.reportDir` edit widens what may be read).
 */
export function trustedChanges(trusted: ComforgeConfig, candidate: ComforgeConfig): string[] {
  const changed: string[] = TRUSTED_SECTIONS.filter(
    (k) => canonical(trusted[k]) !== canonical(candidate[k]),
  );
  if (
    !changed.includes("artifacts") &&
    canonical(readableArtifacts(trusted)) !== canonical(readableArtifacts(candidate))
  )
    changed.push("artifacts");
  return changed;
}

/** The JSON Schema of the configuration, for editors and agents (`comforge schema config`). */
export function configJsonSchema(): unknown {
  return z.toJSONSchema(ConfigSchema, { io: "input", unrepresentable: "any" });
}
