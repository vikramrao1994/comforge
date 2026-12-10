/**
 * The declarative security policy (`comforge.security.json`).
 *
 * Data, never code: no command line, executable path or plugin can be configured. Scanners are
 * named from a fixed list of adapters this package owns; a policy chooses which run and whether
 * they are required, never how they are invoked.
 *
 * Trust: when a change is assessed, the policy and baseline are read from the trusted base
 * revision, not from the change. A change that edits them is itself a finding (`self-protection`),
 * so a proposal cannot relax the rules it is judged by.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { compileRegex, isSafeRelativePath } from "../paths.ts";
import { PolicyError } from "../policy.ts";

export const SECURITY_POLICY_SCHEMA = "comforge-security-policy/v1";
export const DEFAULT_SECURITY_POLICY_PATH = "comforge.security.json";
export const DEFAULT_BASELINE_PATH = "comforge.security-baseline.json";
const MAX_POLICY_BYTES = 1024 * 1024;

const Text = z.string().min(1).max(4000);
const RuleId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/, "letters, digits, _ . - (max 64)");
const Glob = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (g) => !g.startsWith("/") && !g.split("/").includes("..") && !g.includes("\\"),
    "must be a project-relative glob",
  );
const Globs = z.array(Glob).max(256);
const RelPath = z
  .string()
  .max(4096)
  .refine(isSafeRelativePath, "must be a contained project-relative POSIX path");
export const Action = z.enum(["deny", "warn"]);
export type Action = z.infer<typeof Action>;
const CodeAction = z.enum(["deny", "warn", "allow"]);

const RuleBase = {
  id: RuleId,
  action: Action,
  description: Text.optional(),
  remediation: Text.optional(),
  /** Per-code overrides: `allow` drops that code, `warn`/`deny` re-rate it. */
  codes: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), CodeAction).default({}),
};

/** The policy files a `policy-change` rule watches by default. */
export const DEFAULT_POLICY_CHANGE_PATHS = [
  "comforge.architecture.json",
  "comforge.hygiene.json",
  "comforge.security.json",
  "comforge.config.json",
];
const RelPathKey = z.string().min(1).max(1024);

export const DEFAULT_AGENT_SETTINGS = [
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".codex/config.toml",
  ".codex/hooks.json",
  "opencode.json",
  "opencode.jsonc",
  ".opencode/opencode.json",
  ".opencode/opencode.jsonc",
  ".opencode/plugins/**",
  ".opencode/plugin/**",
];
export const DEFAULT_MCP_CONFIGS = [
  ".mcp.json",
  ".cursor/mcp.json",
  ".vscode/mcp.json",
  ".codex/config.toml",
  "opencode.json",
  "opencode.jsonc",
  ".opencode/opencode.json",
  ".opencode/opencode.jsonc",
];
export const DEFAULT_WORKFLOWS = [".github/workflows/*.yml", ".github/workflows/*.yaml"];
export const DEFAULT_INSTRUCTIONS = [
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "**/AGENTS.md",
  "**/CLAUDE.md",
  "**/SKILL.md",
  ".github/copilot-instructions.md",
  ".cursor/rules/**",
  ".claude/agents/**",
  ".claude/commands/**",
];
/**
 * Claude Code permission rules that grant a whole tool or an interpreter (`Bash(node:*)` runs any
 * program). Matched after whitespace is removed; a consumer may replace the list.
 */
export const DEFAULT_BROAD_PERMISSIONS = [
  "Bash",
  "Bash(*)",
  "Bash(*:*)",
  "Bash(sh:*)",
  "Bash(bash:*)",
  "Bash(zsh:*)",
  "Bash(eval:*)",
  "Bash(env:*)",
  "Bash(xargs:*)",
  "Bash(sudo:*)",
  "Bash(node:*)",
  "Bash(bun:*)",
  "Bash(bunx:*)",
  "Bash(npx:*)",
  "Bash(python:*)",
  "Bash(python3:*)",
  "Bash(curl:*)",
  "Bash(wget:*)",
  "Bash(git push:*)",
  "WebFetch",
  "Write",
  "Edit",
  "mcp__*",
];

const RequiredStep = z
  .object({
    /** A label for findings. */
    name: z.string().min(1).max(128),
    /** A step whose `run` (or `uses`) matches this regular expression is a required check. */
    pattern: z.string().min(1).max(512),
  })
  .strict();

const ScannerConfig = z
  .object({
    /** A required scanner that is missing or fails makes the outcome `incomplete`. */
    required: z.boolean().default(false),
    /** How the scanner's findings are rated. */
    action: Action.default("deny"),
    timeoutSeconds: z.number().int().min(5).max(1800).default(120),
    /** osv-scanner only: allow it to query the OSV API. Off by default (no network). */
    network: z.boolean().default(false),
  })
  .strict();
export type ScannerConfig = z.infer<typeof ScannerConfig>;
export const SCANNER_NAMES = ["gitleaks", "zizmor", "osv-scanner"] as const;
export type ScannerName = (typeof SCANNER_NAMES)[number];

const SecurityRules = [
  z
    .object({
      ...RuleBase,
      type: z.literal("protected-path"),
      paths: Globs.min(1),
      events: z
        .array(z.enum(["added", "modified", "deleted", "renamed", "mode"]))
        .min(1)
        .default(["added", "modified", "deleted", "renamed", "mode"]),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("agent-permissions"),
      paths: Globs.min(1).default(DEFAULT_AGENT_SETTINGS),
      broad: z.array(z.string().min(1).max(256)).max(256).default(DEFAULT_BROAD_PERMISSIONS),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("mcp-servers"),
      paths: Globs.min(1).default(DEFAULT_MCP_CONFIGS),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("workflows"),
      paths: Globs.min(1).default(DEFAULT_WORKFLOWS),
      /** Checks whose removal or weakening is a finding. */
      requiredSteps: z.array(RequiredStep).max(64).default([]),
      /** Action references allowed without a full commit SHA (`./` local actions always are). */
      unpinnedAllowed: Globs.default([]),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("package-manifest"),
      paths: Globs.min(1).default(["package.json", "**/package.json"]),
      /** Scripts that are verification: emptying or neutralizing one is a finding. */
      protectedScripts: z.array(z.string().min(1).max(128)).max(64).default([]),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("json-change"),
      paths: Globs.min(1),
      /** RFC 6901 JSON pointer, e.g. `/validation/commands`. */
      pointer: z
        .string()
        .max(512)
        .regex(/^(\/[^/]*)*$/, "an RFC 6901 JSON pointer"),
      /** For an array: items `removed`/`added`; for any value: `changed`. */
      forbid: z
        .array(z.enum(["removed", "added", "changed"]))
        .min(1)
        .max(3),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("policy-change"),
      /** Policy files whose changes are classified against the trusted base. */
      paths: Globs.min(1).default(DEFAULT_POLICY_CHANGE_PATHS),
      /** The kind of a file whose name is not a default one (path → kind). */
      kinds: z
        .record(RelPathKey, z.enum(["architecture", "hygiene", "security", "config"]))
        .default({}),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("instruction-signals"),
      paths: Globs.min(1).default(DEFAULT_INSTRUCTIONS),
    })
    .strict(),
  z
    .object({
      ...RuleBase,
      type: z.literal("secrets"),
      paths: Globs.min(1).default(["**"]),
      exclude: Globs.default([]),
    })
    .strict(),
] as const;

export const SecurityRuleSchema = z.discriminatedUnion("type", SecurityRules);
export type SecurityRule = z.infer<typeof SecurityRuleSchema>;
export type SecurityRuleType = SecurityRule["type"];

export const SecurityPolicySchema = z
  .object({
    schema: z.literal(SECURITY_POLICY_SCHEMA),
    description: Text.optional(),
    ignoreDirectories: z
      .array(z.string().min(1).max(255))
      .max(256)
      .default(["node_modules", ".git"]),
    limits: z
      .object({
        /** Larger files are not read; a supported-format file over it makes the run incomplete. */
        maxFileBytes: z
          .number()
          .int()
          .min(1024)
          .max(16 * 1024 * 1024)
          .default(1024 * 1024),
        /** Findings in the report; the rest are counted in `omitted`. */
        maxFindings: z.number().int().min(1).max(10_000).default(200),
        /** Changed files a `check` reads; more makes the run incomplete. */
        maxChangedFiles: z.number().int().min(1).max(100_000).default(5_000),
      })
      .strict()
      .default({ maxFileBytes: 1024 * 1024, maxFindings: 200, maxChangedFiles: 5_000 }),
    /** A change to this policy or its baseline is itself a finding. */
    selfProtection: Action.default("deny"),
    baseline: z
      .object({
        path: RelPath.default(DEFAULT_BASELINE_PATH),
        /** Existing (pre-change) findings block a `check` too. Default: only new ones do. */
        blockExisting: z.boolean().default(false),
      })
      .strict()
      .nullable()
      .default({ path: DEFAULT_BASELINE_PATH, blockExisting: false }),
    /**
     * Remote endpoints agents may be configured to reach: `https://host`, `https://host/path/`
     * prefixes, or `*.host` suffixes. Loopback is always trusted.
     */
    trustedEndpoints: z.array(z.string().min(1).max(512)).max(256).default([]),
    scanners: z
      .object({
        gitleaks: ScannerConfig.optional(),
        zizmor: ScannerConfig.optional(),
        "osv-scanner": ScannerConfig.optional(),
      })
      .strict()
      .default({}),
    rules: z.array(SecurityRuleSchema).max(256),
  })
  .strict();
export type SecurityPolicy = z.infer<typeof SecurityPolicySchema>;

export interface LoadedSecurityPolicy {
  readonly policy: SecurityPolicy;
  readonly identity: { readonly path: string; readonly digest: string };
}

export function parseSecurityPolicy(text: string, path: string): LoadedSecurityPolicy {
  if (Buffer.byteLength(text) > MAX_POLICY_BYTES)
    throw new PolicyError(`${path} is larger than ${MAX_POLICY_BYTES} bytes`, []);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new PolicyError(`${path} is not valid JSON`, [
      error instanceof Error ? error.message : String(error),
    ]);
  }
  const parsed = SecurityPolicySchema.safeParse(raw);
  if (!parsed.success)
    throw new PolicyError(
      `${path} is not a valid ${SECURITY_POLICY_SCHEMA}`,
      parsed.error.issues.slice(0, 50).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  const policy = parsed.data;
  const issues: string[] = [];
  const seen = new Set<string>();
  policy.rules.forEach((rule, i) => {
    if (seen.has(rule.id)) issues.push(`rules.${i}: duplicate rule id "${rule.id}"`);
    seen.add(rule.id);
    if (rule.type === "workflows")
      rule.requiredSteps.forEach((s, j) => {
        const compiled = compileRegex(s.pattern);
        if (typeof compiled === "string")
          issues.push(`rules.${i}.requiredSteps.${j}.pattern: ${compiled}`);
      });
  });
  for (const [i, endpoint] of policy.trustedEndpoints.entries())
    if (!/^(?:https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/\S*)?|\*\.[a-z0-9.-]+)$/i.test(endpoint))
      issues.push(`trustedEndpoints.${i}: "${endpoint}" must be https://host[/path] or *.domain`);
  if (issues.length > 0) throw new PolicyError(`${path} has invalid rules`, issues);
  return {
    policy,
    identity: { path, digest: createHash("sha256").update(text).digest("hex") },
  };
}
