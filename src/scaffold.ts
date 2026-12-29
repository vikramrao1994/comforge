/**
 * Editable starting policies for a repository that has none: architecture, hygiene and security,
 * shaped by the languages it uses. Each is the smallest useful policy, valid against its schema,
 * and meant to be read and edited before it is committed; nothing here is written to disk.
 *
 * The architecture scaffold records the repository as it is: one domain per top-level source
 * directory, each allowed exactly the imports it has today (from the analyzers' static facts), so
 * it passes on the day it is adopted and every new dependency between domains is a visible policy
 * change (see `policyDiff.ts`). Tightening it is the owner's next step, never done silently.
 */
import { buildArchitectureGraph } from "./architecture.ts";
import { domainOf } from "./domains.ts";
import {
  type ArchitecturePolicy,
  type Domain,
  parseArchitecturePolicy,
  parseHygienePolicy,
} from "./policy.ts";
import type { Repository } from "./repository.ts";
import { parseSecurityPolicy } from "./security/policy.ts";

export const SCAFFOLD_KINDS = ["architecture", "hygiene", "security"] as const;
export type ScaffoldKind = (typeof SCAFFOLD_KINDS)[number];
/** Languages the architecture analyzers read. */
export const SCAFFOLD_LANGUAGES = ["go", "typescript", "rust"] as const;
export type ScaffoldLanguage = (typeof SCAFFOLD_LANGUAGES)[number];

export interface Scaffold {
  readonly kind: ScaffoldKind;
  readonly path: string;
  /** The policy text (2-space JSON and a final newline), already parsed by its schema. */
  readonly text: string;
  /** What the owner should review before committing it. */
  readonly notes: readonly string[];
}

export interface Unsupported {
  readonly kind: ScaffoldKind;
  readonly reason: string;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const IGNORED: Record<ScaffoldLanguage, readonly string[]> = {
  go: ["vendor"],
  typescript: ["node_modules", "dist", "build", "coverage"],
  rust: ["target"],
};
const EXTENSIONS: Record<ScaffoldLanguage, readonly string[]> = {
  go: [".go"],
  typescript: [".ts", ".tsx", ".mts", ".cts"],
  rust: [".rs"],
};
/** Directories whose children are the units of a codebase, not one unit. */
const CONTAINERS = new Set(["internal", "pkg", "src", "packages", "apps", "crates", "libs", "lib"]);

function ignoreDirectories(languages: readonly ScaffoldLanguage[]): string[] {
  return [...new Set([".git", ...languages.flatMap((l) => IGNORED[l])])].sort();
}

/** The governance files that exist: what the hygiene and security scaffolds protect. */
function governed(repo: Repository): string[] {
  return [
    "comforge.config.json",
    "comforge.architecture.json",
    "comforge.hygiene.json",
    "comforge.security.json",
  ].filter((p) => repo.exists(p));
}

export function scaffoldHygiene(
  repo: Repository,
  languages: readonly ScaffoldLanguage[],
  planned: readonly string[] = [],
): Scaffold {
  const files = [...new Set([...governed(repo), ...planned])].sort();
  const policy = {
    schema: "comforge-hygiene-policy/v1",
    files: { ignoreDirectories: ignoreDirectories(languages) },
    pathSets: {
      governance: files.map((path) => ({ path, reason: "a Comforge policy or configuration" })),
    },
    rules: [
      ...(files.length > 0
        ? [
            {
              id: "governance-present",
              type: "path-exists",
              severity: "error",
              set: "governance",
              remediation: "Restore the file; removing a policy is an owner change of its own.",
            },
          ]
        : []),
      {
        id: "large-file",
        type: "large-file",
        severity: "error",
        maxBytes: 1048576,
        remediation: "Keep generated or binary output out of Git.",
      },
    ],
  };
  const text = json(policy);
  parseHygienePolicy(text, "comforge.hygiene.json");
  return {
    kind: "hygiene",
    path: "comforge.hygiene.json",
    text,
    notes: [
      "protects the Comforge policy files from deletion and refuses files over 1 MiB; add path sets for your own protected files",
    ],
  };
}

export function scaffoldSecurity(
  repo: Repository,
  languages: readonly ScaffoldLanguage[],
): Scaffold {
  const workflows = repo.isDirectory(".github/workflows");
  const policy = {
    schema: "comforge-security-policy/v1",
    ignoreDirectories: ignoreDirectories(languages),
    rules: [
      { id: "agent-permissions", type: "agent-permissions", action: "deny" },
      { id: "mcp-servers", type: "mcp-servers", action: "deny" },
      ...(workflows ? [{ id: "workflows", type: "workflows", action: "deny" }] : []),
      ...(languages.includes("typescript")
        ? [{ id: "package-manifest", type: "package-manifest", action: "deny" }]
        : []),
      {
        id: "validation-commands",
        type: "json-change",
        action: "deny",
        paths: ["comforge.config.json"],
        pointer: "/validation/commands",
        forbid: ["removed"],
      },
      { id: "policy-change", type: "policy-change", action: "deny" },
      { id: "instructions", type: "instruction-signals", action: "warn" },
      { id: "secrets", type: "secrets", action: "deny" },
    ],
  };
  const text = json(policy);
  parseSecurityPolicy(text, "comforge.security.json");
  return {
    kind: "security",
    path: "comforge.security.json",
    text,
    notes: [
      "judges each change by the policy on the trusted base; it takes effect once it is merged there",
      ...(workflows
        ? [
            "list your required CI steps in the workflows rule's requiredSteps so removing one is refused",
          ]
        : []),
      "repository security only: application dependency scanning (govulncheck, npm audit, osv-scanner) stays in your validation commands or CI",
    ],
  };
}

const domainId = (root: string, taken: Set<string>) => {
  const segments = root.toLowerCase().split("/");
  for (let n = 1; n <= segments.length; n++) {
    const id = segments
      .slice(-n)
      .join("-")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[^a-z0-9]+/, "")
      .slice(0, 128);
    if (id && !taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
  const fallback = `domain-${taken.size + 1}`;
  taken.add(fallback);
  return fallback;
};

/** One domain per top-level source directory (or child of a container such as `internal/`). */
function candidateRoots(repo: Repository, languages: readonly ScaffoldLanguage[]): string[] {
  const extensions = languages.flatMap((l) => EXTENSIONS[l]);
  const ignored = new Set(ignoreDirectories(languages));
  const roots = new Set<string>();
  for (const file of repo.tracked()) {
    if (!extensions.some((e) => file.endsWith(e))) continue;
    const parts = file.split("/");
    if (parts.some((p) => ignored.has(p) || p === "testdata")) continue;
    if (parts.length === 1) continue; // root-level files belong to no domain
    const first = parts[0] as string;
    roots.add(CONTAINERS.has(first) && parts.length > 2 ? `${first}/${parts[1]}` : first);
  }
  return [...roots].sort();
}

export async function scaffoldArchitecture(
  repo: Repository,
  languages: readonly ScaffoldLanguage[],
): Promise<Scaffold | Unsupported> {
  if (languages.length === 0)
    return {
      kind: "architecture",
      reason:
        "no supported language detected (go, typescript, rust); add one or pass the language explicitly",
    };
  const roots = candidateRoots(repo, languages);
  if (roots.length === 0)
    return {
      kind: "architecture",
      reason: "no source directories yet; rerun once the first packages exist",
    };
  const taken = new Set<string>();
  const domains: Domain[] = roots.map((root) => ({
    id: domainId(root, taken),
    root,
    description: `Code under ${root}/.`,
    mayImport: [],
  }));
  const analyzers = Object.fromEntries(languages.map((l) => [l, {}]));
  const draft = {
    schema: "comforge-architecture-policy/v1",
    analyzers,
    domains,
    rules: [] as unknown[],
  };
  const loaded = parseArchitecturePolicy(json(draft), "comforge.architecture.json");
  const graph = await buildArchitectureGraph(repo, loaded.policy as ArchitecturePolicy, "validate");
  const uses = new Map<string, Set<string>>(domains.map((d) => [d.id, new Set<string>()]));
  for (const edge of graph.edges) {
    if (!edge.to || edge.kind === "type") continue;
    const from = domainOf(edge.from, domains);
    const to = domainOf(edge.to, domains);
    if (from && to && from.id !== to.id) uses.get(from.id)?.add(to.id);
  }
  const policy = {
    ...draft,
    domains: domains.map((d) => ({ ...d, mayImport: [...(uses.get(d.id) ?? [])].sort() })),
    rules: [
      {
        id: "domain-dependencies",
        type: "domain-dependencies",
        severity: "error",
        remediation:
          "Depend only on the domains this one may import, or change the policy in a reviewed change.",
      },
      { id: "cycles", type: "cycles", severity: "error" },
    ],
  };
  const text = json(policy);
  parseArchitecturePolicy(text, "comforge.architecture.json");
  return {
    kind: "architecture",
    path: "comforge.architecture.json",
    text,
    notes: [
      `${domains.length} domain(s) from the source directories; each may import exactly what it imports today`,
      "review the domains and remove imports you do not want: from then on, each new dependency between domains is a policy change the owner approves",
    ],
  };
}
