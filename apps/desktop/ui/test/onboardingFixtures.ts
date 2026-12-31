/**
 * A synthetic repository being set up (issue #241), as `comforge onboarding` answers: the inspection follows
 * from what was written, the plan from the choices. Shapes and codes are the CLI's
 * (packages/cli/src/onboardingPlan.ts).
 */
import type { Inspection, Observation, OnboardingPlan, Operation, Stage } from "../onboarding.ts";

export const HEAD = "c0ffee1234567890c0ffee1234567890c0ffee12";
const seen = (
  kind: string,
  id: string,
  status: Observation["status"],
  reasonCode: string,
  evidence: string[] = [],
  action: string | null = null,
): Observation => ({ kind, id, status, reasonCode, evidence, prerequisites: [], action });

export interface FakeSetup {
  /** The files that are there now. */
  files: string[];
  head: string;
  onBase: boolean;
  customized: boolean;
  /** Nothing in the checkout says which branch is the base: the plan asks. */
  noBase?: boolean;
  /** The remote's default branch names another trusted base than this checkout does. */
  twoBases?: boolean;
}
const hex = (n: number) => n.toString(16).repeat(64).slice(0, 64);

export function inspectionOf(s: FakeSetup): Inspection {
  const has = (f: string) => s.files.includes(f);
  const set = has("comforge.config.json");
  const skills = s.files.some((f) => f.startsWith(".claude/skills/comforge-"));
  const policy = (id: string): Observation =>
    has(`comforge.${id}.json`)
      ? seen("policy", id, s.onBase ? "trusted" : "configured", s.onBase ? "POLICY_ON_BASE" : "BASELINE_MISSING", [`comforge.${id}.json`])
      : seen("policy", id, "available", "POLICY_MISSING");
  const stages: Stage[] = [
    { id: "discover", state: "done", reasonCode: "INSPECTED", detail: "The repository's files were read; nothing of it ran." },
    set
      ? { id: "configure", state: "done", reasonCode: "FILES_PRESENT", detail: "The chosen files are in this checkout." }
      : { id: "configure", state: "open", reasonCode: "CONFIG_MISSING", detail: "There is no comforge.config.json yet." },
    skills
      ? { id: "connect", state: "done", reasonCode: "SKILLS_CURRENT", detail: "Every chosen agent has the current skills." }
      : { id: "connect", state: "open", reasonCode: "SKILLS_INCOMPLETE", detail: "Skills are missing or not current: claude-code." },
    s.onBase
      ? { id: "verify", state: "done", reasonCode: "BASE_TRUSTED", detail: "The configuration is on the base branch, as last fetched." }
      : {
          id: "verify",
          state: "open",
          reasonCode: "BASELINE_MISSING",
          detail: "A local setup is a draft: the owner reviews it and merges it to the base branch.",
        },
  ];
  return {
    schema: "comforge-onboarding-inspection/v1",
    repository: {
      head: s.head,
      branch: "main",
      base: { ref: set ? "origin/main" : null, commit: null },
      languages: ["typescript", "go"],
      layout: "multi-language",
      ambiguity: ["several languages at the root (go, typescript): check that all of them belong in validation"],
    },
    state: set ? (s.onBase ? "ready-read-only" : "local-plan") : "uninitialized",
    observations: [
      seen("language", "typescript", "detected", "MANIFEST_AT_ROOT", ["package.json", "tsconfig.json"]),
      seen("language", "go", "detected", "MANIFEST_AT_ROOT", ["go.mod"]),
      seen("ci", "github-actions", "detected", "CI_FILES"),
      seen("docs", "documents", "detected", "DOCUMENT_FILES", ["README.md", "docs"]),
      seen("validation", "commands", set ? "configured" : "available", set ? "COMMANDS_CONFIGURED" : "CONFIG_MISSING", set ? ["comforge.config.json"] : []),
      policy("architecture"),
      policy("hygiene"),
      policy("security"),
      seen("policy", "lifecycle", "available", "NO_SPECIFICATION_SECTION"),
      seen("agent", "claude-code", "detected", "AGENT_FILES", ["CLAUDE.md", ".claude"]),
      seen(
        "skills",
        "claude-code",
        skills ? "active" : "available",
        skills ? "SKILLS_CURRENT" : "SKILLS_MISSING",
        skills ? [".claude/skills"] : [],
        skills ? null : "comforge agent skills status --client claude-code",
      ),
      seen("agent", "codex", "available", "INSTALLED_ON_THIS_COMPUTER"),
      seen("agent", "opencode", "unknown", "NOT_SEEN"),
      seen("mcp", "mcp", "available", "MCP_NOT_INSTALLED", [], "add @comforge/mcp (exact version) to package.json"),
      seen("hook", "agent-hooks", "available", "HOOK_NEEDS_PACKAGE_JSON"),
    ],
    recommendation: { profile: "connected", reasonCode: "AGENT_FILES_PRESENT", reason: "the repository has files of claude-code" },
    detectedAgents: ["claude-code"],
    stages,
  };
}

const POLICIES = ["architecture", "hygiene", "security"];
export function planOf(s: FakeSetup, params: Record<string, unknown>): OnboardingPlan & Record<string, unknown> {
  const profile = String(params.profile);
  const agents = (params.agents as string[] | undefined) ?? [];
  const parts = (params.capabilities as string[] | undefined) ?? [
    "validation",
    ...POLICIES,
    ...(profile === "assurance" ? [] : ["agent-skills", "mcp"]),
    ...(profile === "factory" ? ["governed-delivery"] : []),
  ];
  const operations: Operation[] = [];
  let n = 1;
  const op = (path: string, kind: Operation["kind"], capability: string, reasonCode: string, rationale: string, command: string | null = null) =>
    operations.push({
      path,
      kind,
      capability,
      reasonCode,
      rationale,
      command,
      diff: kind === "add" ? { text: `+{\n+  "example": "${path}"\n+}`, truncated: false } : null,
      ...({ beforeDigest: null, afterDigest: kind === "add" ? hex(++n) : null, bytes: kind === "add" ? 40 : null } as object),
    });
  const file = (path: string, capability: string, rationale: string) =>
    s.files.includes(path) ? op(path, "keep", capability, "FILE_PRESENT", "kept as it is") : op(path, "add", capability, "FILE_MISSING", rationale);
  if (parts.includes("validation"))
    file(
      "comforge.config.json",
      "validation",
      "validation runs: lint, test, vet, architecture, hygiene; the policy checks fetch their own packages with npx; none of it runs now; the trusted base branch is main",
    );
  for (const p of POLICIES) if (parts.includes(p)) file(`comforge.${p}.json`, p, `A starting ${p} policy that passes today. Edit it before you commit it.`);
  if (parts.includes("agent-skills"))
    for (const agent of agents) {
      const dir = agent === "claude-code" ? ".claude/skills" : ".agents/skills";
      if (operations.some((o) => o.path.startsWith(dir))) continue;
      for (const skill of ["history", "onboarding"]) file(`${dir}/comforge-${skill}/SKILL.md`, "agent-skills", `Task instructions for ${agent}`);
      if (s.customized && agent === "claude-code")
        op(
          `${dir}/comforge-handover/SKILL.md`,
          "conflict",
          "agent-skills",
          "SKILL_CUSTOMIZED",
          "you edited this skill: it is kept until you decide",
          "comforge agent skills update --client claude-code --keep|--merge|--replace comforge-handover",
        );
    }
  if (parts.includes("mcp") && agents.length)
    op(
      ".mcp.json",
      "suggest",
      "mcp",
      "MCP_PACKAGE_MISSING",
      "--mcp needs @comforge/mcp as a project dependency",
      "npm install --save-dev --save-exact @comforge/mcp@<version>",
    );
  const command = `comforge onboarding apply --profile ${profile} --agents ${agents.join(",") || "none"} --expect-digest ${hex(3)} --execute`;
  return {
    schema: "comforge-onboarding-plan/v1",
    guide: s.twoBases ? { status: "awaiting-owner-decision", next: { command: null } } : { status: "ready-to-apply-local", next: { command } },
    repository: {
      stableId: "github.com/example/api",
      checkoutIdentity: hex(1),
      head: s.head,
      base: { branch: "main", status: "inferred", commit: null, configDigest: null },
    },
    generator: { cli: "0.32.0", validation: "0.8.0" },
    choices: {
      profile,
      capabilities: params.capabilities ?? [],
      agents,
      languages: [],
      baseBranch: params.baseBranch ?? null,
      baseBranchSource: params.baseBranch ? "owner" : null,
    },
    capabilities: parts,
    inputs: [{ path: "package.json", digest: hex(2), link: false }],
    operations,
    unresolved: s.twoBases
      ? [{ id: "base-differs", question: "This checkout trusts origin/release/1.x, the default branch origin/main. Which one holds?", action: "the owner" }]
      : s.noBase && !params.baseBranch && !s.files.includes("comforge.config.json")
        ? [{ id: "base-branch", question: "Which branch is the base? Nothing here says so.", action: "--base-branch NAME, or --ask-remote to ask the remote" }]
        : [],
    optIns: [
      { id: "tdd", label: "Test-first cycles", command: "comforge init --tdd off" },
      { id: "model-checking", label: "Bounded model checking", command: "comforge verification doctor" },
      { id: "agent-hooks", label: "Tool-call hook", command: "comforge agent install --client <client> --hooks" },
      { id: "dispatcher", label: "Local dispatcher", command: "comforge dispatch doctor" },
    ],
    notes: [],
    next: [],
    planDigest: hex(3),
  };
}

export function fakeOnboarding(over: Partial<FakeSetup> = {}) {
  const setup: FakeSetup = { files: [], head: HEAD, onBase: false, customized: false, ...over };
  let last: OnboardingPlan | null = null;
  return {
    setup,
    inspect: () => inspectionOf(setup),
    preview: (params: Record<string, unknown>) => {
      last = planOf(setup, params);
      return { preview: last, plan: { planId: "plan-onboarding", digest: "po1" }, files: [] };
    },
    apply: () => {
      const files = (last?.operations ?? []).filter((o) => o.kind === "add").map((o) => o.path);
      setup.files.push(...files);
      return { applied: { applied: true, written: files }, files };
    },
  };
}
