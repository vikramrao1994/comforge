/**
 * Onboarding diagnostics for `comforge doctor`: where a repository is on the way to a governed
 * setup, and the status of every capability in the adoption catalog, each with a stable reason
 * code, its prerequisites, the next step and the evidence it was decided from.
 *
 * Deterministic and advisory: it reads files and Git metadata (and, unless offline, asks the
 * remote for its default branch), never writes, never grants and never prints a credential.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ADOPTION_CAPABILITIES, type CapabilityId } from "./adoption.ts";
import { CONFIG_FILE, type ComforgeConfig, parseConfig } from "./config.ts";
import {
  type BranchDiscovery,
  detectRepository,
  discoverBaseBranch,
  proposeTddRunner,
} from "./onboarding.ts";
import { gitRun, type Runtime } from "./runtime.ts";

export const ONBOARDING_STATES = [
  "uninitialized",
  "local-plan",
  "awaiting-trusted-baseline",
  "awaiting-owner-authorization",
  "ready-read-only",
  "ready-governed",
] as const;
export type OnboardingState = (typeof ONBOARDING_STATES)[number];

export const CAPABILITY_STATUSES = [
  "active",
  "available",
  "recommended",
  "blocked",
  "unsupported",
  "unknown",
] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export interface CapabilityReport {
  readonly id: CapabilityId;
  readonly status: CapabilityStatus;
  /** Stable, upper-case: CONFIG_MISSING, BASELINE_MISSING, AUTHORIZATION_MISSING… */
  readonly reasonCode: string;
  readonly reason: string;
  readonly prerequisites: readonly string[];
  readonly remediation: string | null;
  readonly evidence: readonly string[];
}

export interface OnboardingInput {
  readonly root: string;
  readonly working: ComforgeConfig | null;
  /** The trusted configuration's text on the configured base, as last fetched; null when absent. */
  readonly trustedText: string | null;
  /** Trusted sections the working copy changes (empty when equal or absent). */
  readonly trustedChanged: readonly string[];
  readonly lifecycleReady: boolean;
  readonly credentialPresent: boolean;
  readonly missingTools: readonly string[];
  /** Whether an optional package resolves next to this CLI. */
  readonly resolvable: (specifier: string) => boolean;
  readonly offline: boolean;
}

const has = (root: string, rel: string) => existsSync(path.join(root, rel));
const read = (root: string, rel: string): string | null => {
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
};

/** Whether a file exists at the configured base, as last fetched. */
function onBase(rt: Runtime, root: string, config: ComforgeConfig | null, rel: string): boolean {
  if (!config) return false;
  const ref = `refs/remotes/${config.repository.remote}/${config.repository.baseBranch}`;
  return gitRun(rt, root, ["cat-file", "-e", `${ref}:${rel}`]).status === 0;
}

function skillsInstalled(root: string): string[] {
  const out: string[] = [];
  for (const dir of [".claude/skills", ".agents/skills", ".opencode/skills"]) {
    try {
      if (readdirSync(path.join(root, dir)).some((n) => n.startsWith("comforge-"))) out.push(dir);
    } catch {}
  }
  return out;
}

function mcpConfigured(root: string): string[] {
  return [".mcp.json", ".codex/config.toml", "opencode.json"].filter((f) =>
    /comforge/.test(read(root, f) ?? ""),
  );
}

function hooksInstalled(root: string): string[] {
  const out = [".claude/settings.json", ".claude/settings.local.json", ".codex/hooks.json"].filter(
    (f) => (read(root, f) ?? "").includes("comforge-hook"),
  );
  const plugin = ".opencode/plugins/comforge/index.ts";
  if (has(root, plugin)) out.push(plugin);
  return out;
}

function packageJson(root: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  } catch {
    return null;
  }
}
const depends = (pkg: Record<string, unknown> | null, name: string) =>
  !!pkg &&
  ["dependencies", "devDependencies"].some(
    (k) => typeof pkg[k] === "object" && pkg[k] !== null && name in (pkg[k] as object),
  );

type Reporter = (
  id: CapabilityId,
  status: CapabilityStatus,
  reasonCode: string,
  reason: string,
  remediation: string | null,
  evidence?: string[],
) => CapabilityReport;

/**
 * The opt-in TDD capabilities. Never `recommended`: TDD is the owner's choice, so the best status
 * an unconfigured repository gets is `available`. Judged by the trusted base's workflow.tdd, the
 * policy every task pins; a working-copy section is reported as waiting for the merge.
 */
function tddCapabilities(
  root: string,
  trusted: ComforgeConfig | null,
  working: ComforgeConfig | null,
  report: Reporter,
): CapabilityReport[] {
  const tdd = trusted?.workflow.tdd ?? null;
  const pending = !tdd?.runner && !!working?.workflow.tdd.runner;
  const detection = detectRepository(root);
  const proposal = proposeTddRunner(root, detection);
  const out: CapabilityReport[] = [];
  if (tdd?.runner) {
    out.push(
      report(
        "tdd",
        "active",
        tdd.mode === "off" ? "TDD_TASK_OPT_IN" : `TDD_${tdd.mode.toUpperCase()}`,
        tdd.mode === "off"
          ? `a ${tdd.runner.kind} runner is configured and the default is off: a task opts in with start --tdd observe|enforce`
          : `every task runs under ${tdd.mode} (a task can raise it, never lower it)`,
        null,
        ["workflow.tdd"],
      ),
    );
  } else
    out.push(
      report(
        "tdd",
        pending ? "blocked" : proposal.section ? "available" : "unsupported",
        pending ? "TDD_NOT_ON_BASE" : proposal.section ? "TDD_OFF" : "NO_TDD_RUNNER",
        pending
          ? "workflow.tdd is in the working copy only: it is trusted, so it applies once merged to the base branch"
          : proposal.section
            ? `off (the default). If you choose it: ${proposal.reason}`
            : proposal.reason,
        pending
          ? `merge ${CONFIG_FILE} to the base branch through your normal review`
          : proposal.section
            ? "only if you want it: comforge init --tdd off (review), then --write and merge"
            : null,
        proposal.evidence.slice(),
      ),
    );
  const configured = !!tdd?.runner;
  out.push(
    report(
      "tdd-recovery",
      configured ? "active" : "available",
      configured ? "TDD_RECOVERY_READY" : "TDD_NOT_CONFIGURED",
      configured
        ? "tdd reset corrects (--expect, --allow-missing) or abandons (--abandon) a cycle with no accepted evidence; agent install --hooks --tdd-mode sets the hook's TDD enforcement on its own"
        : "needs test-driven development configured first",
      null,
    ),
  );
  const focused = tdd?.runner?.run.includes("{changed}") ?? false;
  out.push(
    focused
      ? report(
          "tdd-focused-runs",
          "active",
          "FOCUSED_SELECTION",
          "workflow.tdd.runner.run has {changed}: each cycle runs only the changed test files",
          null,
          ["workflow.tdd.runner"],
        )
      : configured
        ? report(
            "tdd-focused-runs",
            proposal.status === "focused" ? "available" : "unsupported",
            "FIXED_COMMAND",
            proposal.status === "focused"
              ? "the configured runner is a fixed command and is kept as it is; {changed} in runner.run would run only the changed test files"
              : `the configured runner is a fixed command; ${proposal.reason}`,
            proposal.status === "focused"
              ? "only if you want it: change workflow.tdd.runner on the base branch, in a change of its own (see the concept doc's migration from a wrapper)"
              : null,
            ["workflow.tdd.runner"],
          )
        : report(
            "tdd-focused-runs",
            proposal.status === "focused" ? "available" : "unsupported",
            proposal.status === "focused" ? "TDD_NOT_CONFIGURED" : "NO_FOCUSED_RUNNER",
            proposal.status === "focused"
              ? "needs test-driven development configured first; init --tdd proposes a {changed} runner here"
              : proposal.reason,
            null,
            proposal.evidence.slice(),
          ),
  );
  return out;
}

export interface OnboardingReport {
  readonly state: OnboardingState;
  readonly readOnlyReady: boolean;
  readonly repository: {
    readonly defaultBranch: string;
    readonly branchSource: BranchDiscovery["source"];
    readonly branchStatus: BranchDiscovery["status"];
    readonly configuredBaseBranch: string | null;
    readonly ambiguity: readonly string[];
    readonly languages: readonly string[];
    readonly layout: string;
    readonly ci: readonly string[];
  };
  readonly trustedBaseline: {
    readonly status: "present" | "absent" | "differs" | "unknown";
    readonly ref: string | null;
    readonly digest: string | null;
  };
  readonly authorization: {
    readonly mode: "operator" | "owner-grant" | null;
    readonly writes: "refused" | "operator" | "owner-grant";
    readonly credential: { readonly source: string; readonly present: boolean };
    readonly capabilities: readonly string[];
    readonly guidance: readonly string[];
  };
  readonly capabilities: readonly CapabilityReport[];
  readonly next: readonly string[];
}

export function onboardingReport(rt: Runtime, input: OnboardingInput): OnboardingReport {
  const { root, working } = input;
  const remotes = gitRun(rt, root, ["remote"]).stdout.split("\n").filter(Boolean);
  const remote =
    working?.repository.remote ?? (remotes.includes("origin") ? "origin" : (remotes[0] ?? null));
  const branch = discoverBaseBranch(rt, root, remote, { offline: input.offline });
  const detection = detectRepository(root);
  const ambiguity = [...branch.notes];
  if (working && branch.status === "confirmed" && branch.branch !== working.repository.baseBranch)
    ambiguity.push(
      `the configuration's base branch is ${working.repository.baseBranch}, but the remote's default is ${branch.branch}`,
    );
  const ref = working ? `${working.repository.remote}/${working.repository.baseBranch}` : null;
  const trusted = input.trustedText;
  const trustedBaseline = {
    status: (!working
      ? "unknown"
      : trusted === null
        ? "absent"
        : input.trustedChanged.length > 0
          ? "differs"
          : "present") as OnboardingReport["trustedBaseline"]["status"],
    ref,
    digest: trusted === null ? null : createHash("sha256").update(trusted).digest("hex"),
  };
  const committedLocally = gitRun(rt, root, ["cat-file", "-e", `HEAD:${CONFIG_FILE}`]).status === 0;
  // Authority comes from the trusted base only, as in every governed command: an uncommitted
  // edit to security.authorization never makes this report ready-governed.
  let trustedConfig: ComforgeConfig | null = null;
  try {
    if (trusted !== null) trustedConfig = parseConfig(trusted, `${ref}:${CONFIG_FILE}`);
  } catch {}
  const workingMode = working?.security.authorization?.mode ?? null;
  const authorizationMode =
    trusted === null ? workingMode : (trustedConfig?.security.authorization?.mode ?? null);
  const state: OnboardingState = !working
    ? "uninitialized"
    : trusted === null
      ? committedLocally
        ? "awaiting-trusted-baseline"
        : "local-plan"
      : authorizationMode === null
        ? "awaiting-owner-authorization"
        : input.lifecycleReady
          ? "ready-governed"
          : "ready-read-only";

  const languages = detection.languages.filter((l) => l.root).map((l) => l.id);
  const analyzable = languages.some((l) => l === "go" || l === "typescript" || l === "rust");
  const validationPkg = input.resolvable("@comforge/validation");
  const pkg = packageJson(root);
  const report = (
    id: CapabilityId,
    status: CapabilityStatus,
    reasonCode: string,
    reason: string,
    remediation: string | null,
    evidence: string[] = [],
  ): CapabilityReport => ({
    id,
    status,
    reasonCode,
    reason,
    prerequisites: ADOPTION_CAPABILITIES.find((c) => c.id === id)?.prerequisites ?? [],
    remediation,
    evidence,
  });
  const policy = (id: "architecture" | "hygiene", supported: boolean): CapabilityReport => {
    const file = `comforge.${id}.json`;
    if (has(root, file))
      return validationPkg
        ? report(
            id,
            "active",
            "POLICY_PRESENT",
            `${file} is checked by comforge ${id} validate`,
            null,
            [file],
          )
        : report(
            id,
            "blocked",
            "VALIDATION_PACKAGE_MISSING",
            `${file} exists, but @comforge/validation is not installed next to this CLI`,
            "install @comforge/validation with the CLI (npm install --save-exact @comforge/validation)",
            [file],
          );
    if (!supported)
      return report(
        id,
        "unsupported",
        "NO_ANALYZER_LANGUAGE",
        "no language an architecture analyzer reads (go, typescript, rust) is at the root",
        null,
        languages.map((l) => `language:${l}`),
      );
    return report(
      id,
      "recommended",
      "POLICY_MISSING",
      `no ${file}`,
      `comforge init --policies ${id}, review the proposal, then --write`,
      languages.map((l) => `language:${l}`),
    );
  };

  const capabilities: CapabilityReport[] = [];
  // validation
  if (!working)
    capabilities.push(
      report(
        "validation",
        "recommended",
        "CONFIG_MISSING",
        `no ${CONFIG_FILE}`,
        "comforge init, review, then --write",
        languages.map((l) => `language:${l}`),
      ),
    );
  else if (working.validation.commands.some((c) => c.name === "configure-validation"))
    capabilities.push(
      report(
        "validation",
        "blocked",
        "VALIDATION_UNCONFIGURED",
        "validation.commands is the fail-closed placeholder",
        `set validation.commands in ${CONFIG_FILE}`,
      ),
    );
  else if (input.missingTools.length > 0)
    capabilities.push(
      report(
        "validation",
        "blocked",
        "TOOL_MISSING",
        `not on PATH: ${input.missingTools.join(", ")}`,
        "install the tools, or correct validation.commands",
        input.missingTools.map((t) => `missing:${t}`),
      ),
    );
  else
    capabilities.push(
      report(
        "validation",
        "active",
        "COMMANDS_CONFIGURED",
        `${working.validation.commands.length} command(s): ${working.validation.commands.map((c) => c.name).join(", ")}`,
        null,
        [CONFIG_FILE],
      ),
    );
  // agent skills
  const skills = skillsInstalled(root);
  capabilities.push(
    skills.length > 0
      ? report(
          "agent-skills",
          "active",
          "SKILLS_INSTALLED",
          `skills in ${skills.join(", ")}`,
          null,
          skills,
        )
      : report(
          "agent-skills",
          "recommended",
          "SKILLS_MISSING",
          "no Comforge skills are installed",
          "comforge agent install --client claude-code|codex|opencode, then --write",
        ),
  );
  capabilities.push(policy("architecture", analyzable));
  capabilities.push(policy("hygiene", true));
  // security
  const security = has(root, "comforge.security.json");
  const securityOnBase = onBase(rt, root, working, "comforge.security.json");
  capabilities.push(
    !security
      ? report(
          "security",
          "recommended",
          "POLICY_MISSING",
          "no comforge.security.json",
          "comforge init --policies security, review the proposal, then --write",
        )
      : !validationPkg
        ? report(
            "security",
            "blocked",
            "VALIDATION_PACKAGE_MISSING",
            "the security engine is in @comforge/validation, which is not installed next to this CLI",
            "install @comforge/validation with the CLI",
            ["comforge.security.json"],
          )
        : !securityOnBase
          ? report(
              "security",
              "blocked",
              "BASELINE_MISSING",
              "the policy judges changes only once it is on the trusted base",
              `commit comforge.security.json and merge it to ${ref ?? "the base branch"} through your normal review`,
              ["comforge.security.json"],
            )
          : report(
              "security",
              "active",
              "POLICY_ON_BASE",
              `comforge.security.json is on ${ref}`,
              null,
              ["comforge.security.json", `${ref}:comforge.security.json`],
            ),
  );
  // policy governance: the rule must be in the policy on the base, where a candidate cannot remove it
  const baseSecurity =
    working && securityOnBase
      ? gitRun(rt, root, ["show", `refs/remotes/${ref}:comforge.security.json`]).stdout
      : "";
  const gate = /"type"\s*:\s*"policy-change"/.test(baseSecurity);
  capabilities.push(
    gate
      ? report(
          "policy-governance",
          "active",
          "GATE_ON_BASE",
          "the security policy on the base classifies policy changes",
          null,
          [`${ref}:comforge.security.json`],
        )
      : !security
        ? report(
            "policy-governance",
            "blocked",
            "SECURITY_POLICY_MISSING",
            "policy changes are judged by the security policy, which does not exist yet",
            "comforge init --policies security (the scaffold includes the policy-change rule)",
          )
        : report(
            "policy-governance",
            securityOnBase ? "available" : "blocked",
            securityOnBase ? "GATE_MISSING" : "BASELINE_MISSING",
            securityOnBase
              ? "the security policy on the base has no policy-change rule"
              : "the policy-change rule takes effect once the security policy is on the trusted base",
            securityOnBase
              ? 'add { "id": "policy-change", "type": "policy-change", "action": "deny" } to its rules in an owner-reviewed change'
              : `merge comforge.security.json to ${ref ?? "the base branch"}`,
            ["comforge.security.json"],
          ),
  );
  // knowledge
  capabilities.push(
    input.resolvable("@comforge/knowledge")
      ? report(
          "knowledge",
          "available",
          "PACKAGE_INSTALLED",
          "comforge knowledge search reads the committed documents",
          null,
        )
      : report(
          "knowledge",
          "blocked",
          "KNOWLEDGE_PACKAGE_MISSING",
          "@comforge/knowledge is not installed next to this CLI",
          "install @comforge/knowledge with the CLI",
        ),
  );
  // mcp
  const mcp = mcpConfigured(root);
  capabilities.push(
    mcp.length > 0
      ? trusted === null
        ? report(
            "mcp",
            "blocked",
            "BASELINE_MISSING",
            "the MCP server reads only the trusted configuration on the base",
            `merge ${CONFIG_FILE} to ${ref ?? "the base branch"}`,
            mcp,
          )
        : report("mcp", "active", "MCP_CONFIGURED", `configured in ${mcp.join(", ")}`, null, mcp)
      : !pkg
        ? report(
            "mcp",
            "blocked",
            "MCP_NEEDS_PACKAGE_JSON",
            "agent install --mcp pins @comforge/mcp in a package.json, which this repository does not have",
            "add a package.json with @comforge/mcp pinned exactly, or use the CLI (every capability works without MCP)",
          )
        : depends(pkg, "@comforge/mcp")
          ? report(
              "mcp",
              "available",
              "MCP_NOT_CONFIGURED",
              "@comforge/mcp is installed but no agent is configured",
              "comforge agent install --client <client> --mcp, then --write",
            )
          : report(
              "mcp",
              "available",
              "MCP_NOT_INSTALLED",
              "@comforge/mcp is not a dependency",
              "add @comforge/mcp (exact version), then comforge agent install --client <client> --mcp --write",
            ),
  );
  // hooks
  const hooks = hooksInstalled(root);
  capabilities.push(
    hooks.length > 0
      ? report(
          "agent-hooks",
          "active",
          "HOOK_INSTALLED",
          `installed in ${hooks.join(", ")}`,
          null,
          hooks,
        )
      : !pkg || !depends(pkg, "@comforge/cli")
        ? report(
            "agent-hooks",
            "blocked",
            "HOOK_NEEDS_PACKAGE_JSON",
            "the hook runs node_modules/.bin/comforge-hook, so @comforge/cli must be a dependency in package.json",
            "add @comforge/cli to package.json (exact version), then comforge agent install --client <client> --hooks --write",
          )
        : report(
            "agent-hooks",
            "available",
            "HOOK_NOT_INSTALLED",
            "no tool-call hook is installed",
            "comforge agent install --client <client> --hooks (observe first), then --write",
          ),
  );
  // governed delivery
  const governed = (): CapabilityReport => {
    if (!working)
      return report(
        "governed-delivery",
        "blocked",
        "CONFIG_MISSING",
        `no ${CONFIG_FILE}`,
        "comforge init --governed, review, then --write",
      );
    if (working.repository.owner === "OWNER")
      return report(
        "governed-delivery",
        "blocked",
        "REPOSITORY_UNSET",
        "repository.owner and repository.name are placeholders",
        `set them in ${CONFIG_FILE}`,
      );
    if (trusted === null)
      return report(
        "governed-delivery",
        "blocked",
        "BASELINE_MISSING",
        `${CONFIG_FILE} is not on ${ref} (as last fetched)`,
        `commit ${CONFIG_FILE} and merge it to ${ref} through your normal review (a first commit or pull request the owner makes), then git fetch`,
      );
    if (authorizationMode === null)
      return report(
        "governed-delivery",
        "blocked",
        "AUTHORIZATION_MISSING",
        "security.authorization is not set, so every GitHub write is refused",
        "the owner sets security.authorization (owner-grant or operator) on the base branch",
      );
    if (!input.credentialPresent)
      return report(
        "governed-delivery",
        "blocked",
        "CREDENTIAL_MISSING",
        "no credential where this runs",
        "provide the credential the configuration names, only where GitHub commands run",
      );
    if (!input.lifecycleReady)
      return report(
        "governed-delivery",
        "blocked",
        "NOT_READY",
        "a lifecycle blocker remains (see lifecycle.blockers)",
        "fix the blockers doctor lists",
      );
    return report(
      "governed-delivery",
      "active",
      "READY",
      "start, publish and deliver can run here",
      null,
      [`${ref}:${CONFIG_FILE}`],
    );
  };
  capabilities.push(governed());
  capabilities.push(...tddCapabilities(root, trustedConfig, working, report));

  const credential = working?.security.credentials;
  const authorization = {
    mode: authorizationMode,
    ...(trusted !== null && workingMode !== authorizationMode
      ? {
          workingMode,
          workingNote: `the working copy sets ${workingMode ?? "no"} authorization; it applies only once merged to ${ref}`,
        }
      : {}),
    writes: (authorizationMode ?? "refused") as OnboardingReport["authorization"]["writes"],
    credential: {
      source:
        credential?.source === "env"
          ? `env:${credential.variable}`
          : (credential?.source ?? "env:GITHUB_TOKEN"),
      present: input.credentialPresent,
    },
    capabilities: [...(working?.security.capabilities ?? [])],
    guidance: [
      "writes are the owner's decision: comforge never grants itself one, and a prompt, a working-tree file or a pull request cannot",
      "owner-grant is the narrowest mode: each write needs a grant the owner signs for one ticket, one specification, the exact base and head, with an expiry of at most 7 days",
      "the credential: a fine-grained token for this one repository with Contents, Pull requests and Issues read and write; nothing broader is needed",
      "keep the token in the environment variable the configuration names, or a gh login, only where GitHub commands run; never in the repository, a prompt or an agent's instructions",
      "the default capabilities (pulls:create, pulls:update, issues:comment) are enough to deliver; add issues:create or issues:update only to publish or adopt specification issues",
    ],
  };
  const next: string[] = [];
  if (state === "uninitialized")
    next.push(
      "comforge init (add --policies recommended for starting policies), review the preview, then rerun with --write",
    );
  if (state === "local-plan")
    next.push(
      `commit ${CONFIG_FILE} (and any policies) on a branch and open a pull request to ${working?.repository.baseBranch} through your normal review; comforge never pushes it for you`,
    );
  if (state === "awaiting-trusted-baseline")
    next.push(
      `push and merge the commit with ${CONFIG_FILE} to ${working?.repository.baseBranch} through your normal review (the remote is the trusted base, a local commit is not), then git fetch and rerun comforge doctor`,
    );
  if (state === "awaiting-owner-authorization")
    next.push(
      "read-only capabilities work now; for governed writes the owner sets security.authorization on the base branch (owner-grant is the narrowest)",
    );
  if (state === "ready-read-only")
    next.push("fix the lifecycle blockers below to enable governed writes");
  if (branch.status === "ambiguous" || branch.status === "unknown")
    next.push("name the base branch explicitly: comforge init --base-branch NAME");
  return {
    state,
    readOnlyReady: trusted !== null,
    repository: {
      defaultBranch: branch.branch,
      branchSource: branch.source,
      branchStatus: branch.status,
      configuredBaseBranch: working?.repository.baseBranch ?? null,
      ambiguity,
      languages,
      layout: detection.layout,
      ci: [...detection.ci],
    },
    trustedBaseline,
    authorization,
    capabilities,
    next,
  };
}
