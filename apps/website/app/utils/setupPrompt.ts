/**
 * The setup prompt generator, as pure functions: the same options and catalog always give the same
 * text. The prompt asks an agent to adopt Comforge from the official documentation; it authorizes
 * nothing, solicits no credential, and offers only capabilities whose packages are released.
 * Test-driven development is opt-in: never in the recommended or minimal prompt, only in a custom
 * one that selects it, and its candidate features are labelled as not yet on npm.
 */
import type { AdoptionCapabilityData, AdoptionData } from "../../lib/adoptionTypes";

export type RepoKind = "new" | "existing";
/** The three paths of issue #241 and custom; recommended and minimal stay for links made before. */
export type Path = "assurance" | "connected" | "factory";
export type Profile = Path | "custom" | "recommended" | "minimal";
/** Where the agent reaches Comforge: on this machine, or also through a remote MCP host (#165). */
export type Connection = "local" | "remote";

export interface PromptOptions {
  repo: RepoKind;
  /** "auto", or a language id from the catalog. */
  language: string;
  /** An agent id from the catalog. */
  agent: string;
  profile: Profile;
  /** Custom only: capability ids, in catalog order. */
  capabilities: string[];
  connection: Connection;
}

export const DEFAULT_OPTIONS: Readonly<PromptOptions> = Object.freeze({
  repo: "existing",
  language: "auto",
  agent: "claude-code",
  profile: "connected",
  capabilities: [],
  connection: "local",
});

export const REPO_KINDS: readonly { id: RepoKind; label: string }[] = [
  { id: "existing", label: "Existing repository" },
  { id: "new", label: "New repository" },
];
/** The page offers the catalog's paths and custom. */
export const isPath = (p: Profile): p is Path => ["assurance", "connected", "factory"].includes(p);
export const CUSTOM = {
  id: "custom",
  label: "Custom",
  description: "Exactly the capabilities you select.",
} as const;
/** Chosen by a link only: no longer on the page. */
export const EARLIER_PROFILES: readonly { id: Profile; label: string; description: string }[] = [
  {
    id: "recommended",
    label: "Recommended",
    description: "The agent inspects the repository and chooses among the released capabilities.",
  },
  {
    id: "minimal",
    label: "Minimal",
    description: "Validation commands and agent skills only: no policies or extra infrastructure.",
  },
];

/**
 * Local is the CLI, its hook and a stdio MCP server on the agent's machine. Remote adds a host the
 * owner runs for clients that are not on that machine (chat assistants, cloud agents): the prompt
 * then lists the host's prerequisites and leaves deploying and connecting it to the owner. A host
 * is supported only as docs/recipes/17-remote-http-mcp.md describes it; no credential is asked for.
 */
export const CONNECTIONS: readonly { id: Connection; label: string; description: string }[] = [
  { id: "local", label: "On this machine", description: "The CLI and a local MCP server." },
  {
    id: "remote",
    label: "Also a remote MCP host",
    description: "For clients elsewhere, such as a chat assistant. You run and authenticate the host.",
  },
];

export const DOCS_ORIGIN = "https://comforge.dev";
export const ONBOARDING_GUIDE = `${DOCS_ORIGIN}/docs/getting-started/onboarding`;
export const INSTALL_GUIDE = `${DOCS_ORIGIN}/docs/getting-started/quickstart-cli`;
export const REMOTE_HOST_RECIPE = `${DOCS_ORIGIN}/docs/recipes/17-remote-http-mcp`;
export const MCP_REFERENCE = `${DOCS_ORIGIN}/docs/api/mcp`;

/** The minimal profile: the smallest useful setup. */
const MINIMAL = ["validation", "agent-skills"];
/** The capabilities that `agent install` writes files for. */
const FOR_AGENT = ["agent-skills", "mcp", "agent-hooks"];
const POLICY_IDS = ["architecture", "hygiene", "security"];

const agentOf = (catalog: AdoptionData, id: string) => catalog.agents.find((a) => a.id === id);

/** Why a capability cannot be chosen with these options, or null when it can. */
export function unavailableReason(
  c: AdoptionCapabilityData,
  options: Pick<PromptOptions, "agent" | "language">,
  catalog: AdoptionData,
): string | null {
  if (!c.released) return `next release (needs ${c.requires.join(", ")})`;
  if (c.agents !== "any" && !c.agents.includes(options.agent))
    return `not available for ${agentOf(catalog, options.agent)?.label ?? options.agent}`;
  if (options.language !== "auto" && c.languages !== "any" && !c.languages.includes(options.language)) {
    const label = catalog.languages.find((l) => l.id === options.language)?.label ?? options.language;
    return `not available for ${label}`;
  }
  return null;
}

export function offered(catalog: AdoptionData, options: Pick<PromptOptions, "agent" | "language">) {
  return catalog.capabilities.filter((c) => unavailableReason(c, options, catalog) === null);
}

type Query = Record<string, string | (string | null)[] | null | undefined>;
const one = (q: Query, key: string): string | undefined => {
  const v = q[key];
  return typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : undefined;
};

/**
 * Options from a URL query: only known enum values are accepted, anything else falls back to the
 * default; custom capability ids are filtered to offered ones and put in catalog order.
 */
export function parseOptions(query: Query, catalog: AdoptionData): PromptOptions {
  const pick = <T extends string>(value: string | undefined, allowed: readonly string[], fallback: T): T =>
    value !== undefined && allowed.includes(value) ? (value as T) : fallback;
  const repo = pick(one(query, "repo"), REPO_KINDS.map((r) => r.id), DEFAULT_OPTIONS.repo);
  const language = pick(one(query, "language"), ["auto", ...catalog.languages.map((l) => l.id)], "auto");
  const agent = pick(one(query, "agent"), catalog.agents.map((a) => a.id), DEFAULT_OPTIONS.agent);
  const profiles = [...catalog.paths.map((p) => p.id), CUSTOM.id, ...EARLIER_PROFILES.map((p) => p.id)];
  const profile = pick(one(query, "profile"), profiles, DEFAULT_OPTIONS.profile);
  const connection = pick(one(query, "connection"), CONNECTIONS.map((c) => c.id), DEFAULT_OPTIONS.connection);
  const wanted = new Set((one(query, "capabilities") ?? "").split(",").filter(Boolean));
  const capabilities =
    profile === "custom"
      ? offered(catalog, { agent, language })
          .map((c) => c.id)
          .filter((id) => wanted.has(id))
      : [];
  return { repo, language, agent, profile, capabilities, connection };
}

/** The query for a shareable URL: defaults omitted, values from enums only. */
export function toQuery(options: PromptOptions): Record<string, string> {
  const q: Record<string, string> = {};
  if (options.repo !== DEFAULT_OPTIONS.repo) q.repo = options.repo;
  if (options.language !== DEFAULT_OPTIONS.language) q.language = options.language;
  if (options.agent !== DEFAULT_OPTIONS.agent) q.agent = options.agent;
  if (options.profile !== DEFAULT_OPTIONS.profile) q.profile = options.profile;
  if (options.profile === "custom" && options.capabilities.length > 0)
    q.capabilities = options.capabilities.join(",");
  if (options.connection !== DEFAULT_OPTIONS.connection) q.connection = options.connection;
  return q;
}

const bullet = (c: AdoptionCapabilityData) => `   - ${c.label}: ${c.summary}`;

/** The CLI version that adds `init --tdd`, the TDD recovery options and focused selection. */
const TDD_CANDIDATE_CLI = "0.20.0";

/**
 * The test-driven development step, chosen explicitly by the owner. Released features are stated
 * plainly; features of an unreleased CLI are labelled as candidates the agent may use only when
 * the installed CLI has them.
 */
function tddSection(catalog: AdoptionData, onboardingCli: boolean): string[] {
  const released = (id: string) => catalog.capabilities.some((c) => c.id === id && c.released);
  const candidate = `candidate, not yet on npm (cli ${TDD_CANDIDATE_CLI}): use it only if \`comforge --version\` reports ${TDD_CANDIDATE_CLI} or later`;
  const recovery =
    "`tdd reset --expect`, `--allow-missing` and `--abandon` correct or abandon a cycle that holds no accepted evidence; the hook's `--tdd-mode` sets TDD enforcement apart from its general mode; `runner.trustedFiles` pins wrapper scripts and runner configuration to the base";
  const focused =
    "`{changed}` in the runner command, with `selectPaths` and `maxSelected`, runs only the changed test files with Bun or Vitest";
  return [
    "Test-driven development (opt-in, chosen by the owner). It stays off unless the owner chooses it; never turn it on for the repository yourself:",
    "   - Inspect the test runner the repository actually uses. Supported runners are bun, vitest, go and pytest; Jest, Mocha and Playwright have no adapter, and Go has no file selection (each cycle runs the whole go test command).",
    onboardingCli
      ? "   - Run `comforge init --tdd off` without `--write` to preview the proposed `workflow.tdd`, and show it to the owner."
      : `   - Write the proposed \`workflow.tdd\` (runner, test paths, mode off) from the TDD guide and show it to the owner (\`comforge init --tdd off\` proposes it, ${candidate}).`,
    "   - Write it and merge it only with the owner's approval: `workflow.tdd` is trusted, so it applies once merged to the base branch.",
    "   - Each task opts in with `comforge start <TICKET> --issue N --tdd observe` (or `enforce`); a task can raise the repository's mode, never lower it.",
    "   - Prevention and detection: a tool-call hook in enforce mode denies writes to verified tests and runner files before they run; `comforge verify` detects any other change by digest. Codex runs hooks only in a trusted project.",
    released("tdd-recovery") ? `   - Recovery: ${recovery}.` : `   - Recovery, ${candidate}: ${recovery}.`,
    released("tdd-focused-runs")
      ? `   - Focused runs: ${focused}.`
      : `   - Focused runs, ${candidate}: ${focused}.`,
  ];
}

/**
 * The remote MCP host step, chosen by the owner: prepare, never deploy or connect. The host's
 * prerequisites and authorization are the owner's; the prompt never asks for a credential.
 */
function remoteSection(): string[] {
  return [
    "Remote MCP host (chosen by the owner): prepare it, but do not deploy, expose or connect it; those are owner actions.",
    `   - Follow ${REMOTE_HOST_RECIPE} and ${MCP_REFERENCE}: the host is the owner's own server, which mounts the published handler.`,
    "   - Prerequisites the owner provides: their own authentication (OAuth or a session) that maps each caller to a principal with profiles and repositories; the host's GitHub credential, read by the host's code and never pasted into a prompt, a chat or the repository; comforge.config.json merged to the base branch.",
    "   - Start every principal read-only. Publishing specifications, files or advisory reviews needs the publisher or reviewer profile and host governance, granted by the owner.",
    "   - start, verify and deliver stay local, through the CLI in a checkout; a remote host runs them only with an isolation provider the owner supplies.",
    "   - Clients verified against a remote host: ChatGPT on a deployed host (files as embedded resources; images dropped, links not fetched) and the MCP SDK client in CI. Other clients are untested there.",
  ];
}

/** Whether the command is on npm: a prompt never names one that is not. */
export const commandReleased = (catalog: AdoptionData, id: string) =>
  catalog.commands.some((c) => c.id === id && c.released);

const RULES = [
  "Rules:",
  "- Preserve the repository's conventions, existing files and validation commands: propose changes, never overwrite them.",
  "- Run only commands from the official documentation or commands you have read and verified.",
  "- Never push to the base branch or bypass the trusted baseline: commit the configuration on a branch and leave the first merge to the owner.",
  "- Never create, request, paste or store a credential, and never grant yourself a permission. Ask the owner for any authorization and say what it minimally needs.",
  "- This prompt authorizes nothing: every write permission is the owner's decision in the repository's trusted configuration.",
];

/**
 * One of the three paths: inspect, preview, the developer's review, the explicit local apply, a first
 * orientation and audit, then the owner's review of the trusted base. With the onboarding release it
 * is one reviewed plan; before it, the same steps with the commands npm has today.
 */
function pathPrompt(options: PromptOptions, path: AdoptionData["paths"][number], catalog: AdoptionData): string {
  const agent = agentOf(catalog, options.agent);
  const language = catalog.languages.find((l) => l.id === options.language);
  const withAgent = path.capabilities.includes("agent-skills");
  const client = withAgent && agent?.integration ? agent.id : null;
  const delivery = path.capabilities.includes("governed-delivery");
  const languages = options.repo === "new" && language ? ` --language ${language.id}` : "";
  const steps = [
    "Read the repository first: manifests, build and test commands, CI and any existing Comforge files. Do not run a script you have not read.",
    "Install the Comforge CLI as the installation documentation describes, pinned to an exact version.",
  ];
  if (commandReleased(catalog, "onboarding")) {
    const agents = client ? ` --agents ${client}` : withAgent ? " --agents none" : "";
    steps.push(
      "Run `comforge onboarding inspect` and tell me what it found, what is already set up and what it recommends.",
      `Run \`comforge onboarding plan --profile ${path.id}${agents}${languages}\`. Show me every file it writes, keeps or leaves for my decision, what the configuration will run, and every open question. ${client === "codex" ? "Read its status before you ask (next step)." : "Ask me whether to apply this plan, then end your turn."} Nothing is written before I answer.`,
      ...(client === "codex"
        ? [
            "Your sandbox protects `.agents`, `.codex` and `.git`, so expect the status `assisted-required`. Then show me the printed command together with the plan and end your turn: if I agree, I run it in a terminal of my own in this folder and tell you. Do not run it yourself first, do not ask for wider permissions, and do not write the files another way. With the status `ready-to-apply-local` instead, ask me, end your turn, and run that command after my yes.",
          ]
        : [
      "When I say yes to that plan, go on at once: run the `comforge onboarding apply ... --expect-digest ... --execute` command that the plan printed. My yes covers exactly that plan, so do not ask a second time. If it answers `stale`, make the plan again, show me what is different and ask.",
            "If the plan's status is `assisted-required`, your sandbox protects a place. Then show me the printed command together with the plan and end your turn: if I agree, I run it in a terminal of my own in this folder. When I say it ran, go on with the next step. Do not ask for wider permissions, and do not write the files another way.",
          ]),
      "Run `comforge onboarding inspect` again: its status is now `applied-local-draft`. Tell me what was written and what is still open.",
    );
  } else {
    steps.push(
      "Run `comforge doctor` and tell me what is already set up.",
      `Run \`comforge init${languages} --policies recommended${delivery ? " --governed" : ""}\`: a preview that writes nothing. Show me the files, what it keeps and every open question, then stop and wait for my answer.`,
      `Only after I agreed: rerun the same command with \`--write\`${client ? `. Then the same for \`comforge agent install --client ${client}\`: preview, my answer, \`--write\`` : ""}.`,
    );
  }
  if (client)
    steps.push(
      `The read-only MCP server is a step of its own: it needs \`@comforge/mcp\` pinned to an exact version in package.json. Tell me, and only if I want it, install it and preview \`comforge agent install --client ${client} --mcp\`.`,
    );
  if (withAgent && commandReleased(catalog, "orient"))
    steps.push('Run `comforge orient --task "<what I work on next>"` and check that you can use what it returns.');
  if (commandReleased(catalog, "audit"))
    steps.push(
      `Run a first quick audit: \`comforge audit plan --mode quick\`, then \`comforge audit run --plan-id <ID>\` and \`comforge audit report --run-id <ID>\`. It reads the last commit and runs no test, so findings about the setup itself are expected until I commit it.${commandReleased(catalog, "onboarding") ? " If it answers \`NOT_WRITABLE\`, set \`XDG_STATE_HOME\` to a new directory in your own temporary folder for all three commands." : ""} Report the findings with their files, and what was not checked.`,
    );
  if (withAgent && options.connection === "remote") steps.push(remoteSection().join("\n"));
  steps.push(
    `Run \`comforge doctor\` and stop there: the setup is a local draft until the owner reviews it and merges it to the base branch.${delivery ? " Governed delivery also needs the owner's `security.authorization` there; until then every GitHub write is refused." : ""}`,
  );
  return `${[
    `Adopt Comforge in this ${options.repo === "new" ? "new" : "existing"} repository, following its official documentation:`,
    `- Onboarding guide: ${ONBOARDING_GUIDE}`,
    `- Installation: ${INSTALL_GUIDE}`,
    "",
    `Path: ${path.label}. ${withAgent && !client ? "Assurance, and your agent works with the comforge command directly: Comforge installs no skills or MCP server for it." : path.summary}`,
    `Repository: ${options.repo === "new" ? "new, possibly still empty" : "existing; keep its conventions, files and validation commands"}.`,
    `Language: ${language ? language.label : "detect it from the repository's files"}.`,
    ...(withAgent
      ? [`Coding agent: ${agent?.label ?? options.agent}${agent && !agent.integration ? " (no Comforge integration: use the comforge CLI directly)" : ""}.`]
      : []),
    "",
    "Steps:",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    ...RULES,
    "- Leave off, unless I ask: test-driven development, model checking, tool-call hooks and the dispatcher.",
    "",
    "Finish with a summary: what you set up, what you skipped and why, the limitations, and the manual steps left for the owner.",
  ].join("\n")}\n`;
}

export function renderPrompt(options: PromptOptions, catalog: AdoptionData): string {
  const path = isPath(options.profile) ? catalog.paths.find((p) => p.id === options.profile) : undefined;
  if (path) return pathPrompt(options, path, catalog);
  const agent = agentOf(catalog, options.agent);
  const language = catalog.languages.find((l) => l.id === options.language);
  const available = offered(catalog, options);
  const isReleased = (id: string) => catalog.capabilities.some((c) => c.id === id && c.released);
  // The CLI release with --language, --policies and doctor's capability report.
  const onboardingCli = isReleased("validation");
  const chosen =
    options.profile === "custom"
      ? available.filter((c) => options.capabilities.includes(c.id))
      : options.profile === "minimal"
        ? available.filter((c) => MINIMAL.includes(c.id))
        : available.filter((c) => !c.optIn);
  const minimalFallback = options.profile === "custom" && chosen.length === 0;
  const all = minimalFallback ? available.filter((c) => MINIMAL.includes(c.id)) : chosen;
  // Opt-in capabilities get their own section, never a line in the general list.
  const setup = all.filter((c) => !c.optIn);
  const optIn = all.filter((c) => c.optIn);

  const policies =
    options.profile === "recommended"
      ? POLICY_IDS.every(isReleased) && available.some((c) => POLICY_IDS.includes(c.id))
        ? "recommended"
        : null
      : setup
          .map((c) => c.id)
          .filter((id) => POLICY_IDS.includes(id))
          .join(",") || null;
  const languageFlag =
    options.repo === "new" && language && onboardingCli ? ` --language ${language.id}` : "";
  const governed = options.profile === "custom" && setup.some((c) => c.id === "governed-delivery") ? " --governed" : "";
  const policyFlag = policies ? ` --policies ${policies}` : "";

  const lines: string[] = [];
  lines.push(
    `Adopt Comforge in this ${options.repo === "new" ? "new" : "existing"} repository, following its official documentation:`,
    `- Onboarding guide: ${ONBOARDING_GUIDE}`,
    `- Installation: ${INSTALL_GUIDE}`,
    "",
    `Repository: ${options.repo === "new" ? "new, possibly still empty" : "existing; keep its conventions, files and validation commands"}.`,
    `Language: ${language ? (onboardingCli ? `${language.label} (validation from ${language.validation})` : language.label) : "detect it from the repository's files"}.`,
    `Coding agent: ${agent?.label ?? options.agent}${agent && !agent.integration ? " (no Comforge integration: use the comforge CLI directly)" : ""}.`,
    `Setup: ${[CUSTOM, ...EARLIER_PROFILES].find((p) => p.id === options.profile)?.label ?? options.profile}.`,
    "",
    "Steps:",
    "1. Inspect the repository first: languages, manifests, build and test commands, CI and any existing Comforge files. Do not run a script you have not read.",
    "2. Install the Comforge CLI as the installation documentation describes, pinned to an exact version.",
    "3. Run `comforge doctor` and read what it reports.",
    `4. Run \`comforge init${languageFlag}${policyFlag}${governed}\` to preview the configuration${policies ? " and the proposed policies" : ""}. Show me the preview, then stop and wait for my answer. Only after I agreed, rerun the same command with \`--write\`.`,
  );
  if (options.repo === "new" && language && !onboardingCli)
    lines.push(
      `   If the repository has no ${language.label} files yet, add them first or set validation.commands by hand.`,
    );
  let step = 5;
  if (agent?.integration && (options.profile !== "custom" || all.some((c) => FOR_AGENT.includes(c.id))))
    lines.push(
      `${step++}. Run \`comforge agent install --client ${agent.id}\` to preview the agent integration, and rerun it with \`--write\` after I agreed to it.`,
    );
  if (options.profile === "recommended") {
    lines.push(
      `${step++}. Decide which of these released capabilities give this repository practical value, set up only those, and explain each choice:`,
      ...setup.map(bullet),
    );
  } else {
    const lead = minimalFallback
      ? "No capability was selected, so set up only the minimal configuration"
      : options.profile === "minimal"
        ? "Set up only the minimal configuration, nothing else"
        : "Set up exactly these capabilities, nothing else";
    lines.push(
      setup.length > 0
        ? `${step++}. ${lead}:`
        : `${step++}. ${lead}: the configuration from step 4 and no other capability.`,
      ...setup.map(bullet),
    );
  }
  if (optIn.some((c) => c.id === "tdd"))
    lines.push(`${step++}. ${tddSection(catalog, onboardingCli).join("\n")}`);
  if (options.connection === "remote") lines.push(`${step++}. ${remoteSection().join("\n")}`);
  lines.push(
    `${step}. Verify: run \`comforge doctor\` again and run the validation commands.`,
    "",
    ...RULES,
    "",
    "Finish with a summary: what you set up, what you skipped and why, the limitations, and the manual steps left for the owner.",
  );
  return `${lines.join("\n")}\n`;
}
