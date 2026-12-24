/**
 * A repository's own rules as a person can read them (issue #223): what each one does, what happens
 * when it is broken, which file and line of policy it comes from, where that file stands against the
 * commit and the base branch, and what is known to run it. Pure: everything said here is read from
 * the policy files; the published engines judge them, and a rule of a type this build does not know is
 * shown with its type and no invented explanation.
 */
import type { Label } from "./model.ts";
import type { Policy, PolicyKind } from "./policyDraft.ts";

export const POLICY_KINDS: PolicyKind[] = ["architecture", "hygiene", "security", "config"];

/** `policyRead`, with where the file stands (blob ids the native side compared; absent before #223). */
export interface PolicyFile {
  kind: PolicyKind;
  path: string;
  exists: boolean;
  revision: string | null;
  value: Policy | null;
  problem: string | null;
  /** The file could not be read at all: nothing is known of it, and nothing is counted. */
  unread?: string;
  sources?: {
    working: string | null;
    head: string | null;
    base: string | null;
    baseRef: string | null;
  } | null;
}

export type Area = "architecture" | "hygiene" | "security" | "validation" | "tdd" | "authorization";
export const AREAS: { value: Area; label: string; icon: string; kind: PolicyKind }[] = [
  { value: "architecture", label: "Architecture", icon: "i-lucide-network", kind: "architecture" },
  { value: "hygiene", label: "Hygiene", icon: "i-lucide-list-checks", kind: "hygiene" },
  { value: "security", label: "Security", icon: "i-lucide-shield-check", kind: "security" },
  { value: "validation", label: "Validation", icon: "i-lucide-flask-conical", kind: "config" },
  { value: "tdd", label: "Test first", icon: "i-lucide-circle-dot", kind: "config" },
  { value: "authorization", label: "Authorization", icon: "i-lucide-lock", kind: "config" },
];
export const areaOf = (value: string | undefined): Area | null =>
  AREAS.find((a) => a.value === value)?.value ?? null;

/** Where a policy file stands. Only the one on the base branch is what governed work is judged by. */
export function standing(file: PolicyFile | null | undefined): { label: Label; detail: string } {
  const of = (text: string, tone: Label["tone"], detail: string) => ({
    label: { text, tone },
    detail,
  });
  if (!file) return of("Not read", "neutral", "This file has not been read yet.");
  if (file.unread) return of("Could not be read", "error", file.unread);
  const s = file.sources;
  if (!file.exists)
    return s?.head || s?.base
      ? of("Missing here", "warn", `${file.path} is committed and is not in this folder.`)
      : of("Not set up", "neutral", `The repository has no ${file.path}.`);
  if (file.problem) return of("Not valid JSON", "error", file.problem);
  if (!s?.working) return of("In this folder", "neutral", "Whether it is committed is not known.");
  if (s.base && s.working === s.base)
    return of(
      `On ${s.baseRef}`,
      "ok",
      `The same as on ${s.baseRef}, as last fetched: governed work is judged by it.`,
    );
  if (s.working === s.head)
    return s.baseRef
      ? of(
          "Committed, not on the base",
          "warn",
          `Committed on this branch. ${s.baseRef} has ${s.base ? "another version" : "none"}, and that is what governed work is judged by.`,
        )
      : of(
          "Committed",
          "info",
          "No remote base branch is known here, so nothing says it is trusted.",
        );
  return of(
    "Changed here",
    "warn",
    `Different from the last commit${s.baseRef ? `; governed work is judged by ${s.baseRef}` : ""}.`,
  );
}

export interface RuleFact {
  label: string;
  value: string;
}
export interface PolicyRule {
  /** Stable while the policy names it the same: `<file kind>:<its id>`. */
  id: string;
  area: Area;
  title: string;
  /** The policy's own type, as written. */
  type: string;
  /** What it does, in words, or null for a type this build does not know. */
  does: string | null;
  /** What happens when it is broken. */
  consequence: Label;
  why: string | null;
  fix: string | null;
  facts: RuleFact[];
  path: string;
  /** JSON pointer in that file. */
  pointer: string;
  exceptions: string[];
}

const TYPES: Record<string, string> = {
  // Architecture
  "manifest-integrity":
    "The architecture policy itself must be whole: every domain exists, and none overlaps another by accident.",
  "domain-dependencies": "A domain may import only the domains its policy names.",
  cycles: "Domains must not import each other in a circle.",
  "restricted-dependency": "The named files must not use the named packages.",
  "resource-ownership": "Only the named owners may reach the named system resource.",
  "literal-ownership": "Only the named owners may write the named literal values.",
  "unmapped-directories": "Every source directory belongs to a domain.",
  "documentation-drift": "The documented structure must match the source.",
  "unmodeled-dependency": "An import that crosses domains must be described in the policy.",
  "symbol-usage": "The named package members may be used only where the policy allows it.",
  "typescript/bundler-ignore-local": "A bundler's ignore directive must not hide a local file.",
  // Hygiene
  "path-exists": "The named files must be there.",
  "protected-change": "The named files must not be deleted, moved or changed in the named ways.",
  "reference-integrity": "What one file names in another must exist.",
  "command-target": "A documented command must exist.",
  "import-restriction": "The named files must not import the named paths.",
  "restricted-symbol-import": "The named imports may be used only where the policy allows it.",
  "version-pin-consistency": "One version, written in several places, must be the same everywhere.",
  "unreferenced-new-file": "A new file must be used somewhere.",
  "large-file": "No file may be larger than the limit.",
  "duplicate-content": "No two files may hold the same content.",
  "required-pattern": "The named files must contain the named text.",
  "metadata-block": "The named files must carry a metadata block.",
  "frontmatter-field": "The named documents must carry the named fields.",
  "deleted-reference": "Nothing may still name a deleted file.",
  // Security
  "protected-path": "A change to the named files is stopped or flagged.",
  "agent-permissions": "A change must not give a coding agent more permission.",
  "mcp-servers": "A change must not add or widen a tool server of a coding agent.",
  workflows: "A change must not weaken the continuous integration.",
  "package-manifest": "A change must not alter protected scripts or add install scripts.",
  "json-change": "The named setting must not be changed in the named ways.",
  "policy-change": "A change to a policy itself is judged by the policy on the base branch.",
  "instruction-signals": "Text that tries to instruct an agent is flagged. A signal, not a proof.",
  secrets: "Nothing that looks like a credential may be committed.",
};

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === "object").map(record) : [];
const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const sentence = (id: string) => {
  const words = id.replace(/[-_./]+/g, " ").trim();
  return `${words[0]?.toUpperCase() ?? ""}${words.slice(1)}`;
};
const consequenceOf = (rule: Record<string, unknown>): Label => {
  const level = rule.severity ?? rule.action;
  if (level === "error" || level === "deny") return { text: "Stops the check", tone: "info" };
  if (level === "warning" || level === "warn") return { text: "Warns", tone: "neutral" };
  return { text: level ? String(level) : "Not stated", tone: "neutral" };
};
/** Values a rule names, short: never a whole object, and never more than a few. */
const LISTED: [string, string][] = [
  ["paths", "Paths"],
  ["packages", "Packages"],
  ["specifiers", "Resource"],
  ["targets", "Targets"],
  ["codes", "Changes"],
  ["changes", "Changes"],
  ["protectedScripts", "Scripts"],
  ["files", "Files"],
];
function factsOf(rule: Record<string, unknown>, policy: Policy): RuleFact[] {
  const facts: RuleFact[] = [];
  const from = record(rule.from);
  const where = [
    ...texts(rule.from),
    ...texts(from.domains),
    ...texts(from.paths),
    ...texts(from.files),
  ];
  if (typeof rule.from === "string") where.push(rule.from);
  if (where.length) facts.push({ label: "Applies to", value: where.slice(0, 6).join(", ") });
  if (typeof rule.set === "string") {
    const set = policy.pathSets ? record(policy.pathSets)[rule.set] : undefined;
    const files = Array.isArray(set) ? set.map((x) => String(record(x).path ?? x)) : [];
    facts.push({
      label: "Files",
      value: files.length
        ? `${files.slice(0, 6).join(", ")}${files.length > 6 ? ` and ${files.length - 6} more` : ""}`
        : rule.set,
    });
  }
  for (const [key, label] of LISTED) {
    const values = texts(rule[key]);
    if (values.length)
      facts.push({
        label,
        value: `${values.slice(0, 6).join(", ")}${values.length > 6 ? ` and ${values.length - 6} more` : ""}`,
      });
  }
  const owners = Array.isArray(rule.owners)
    ? rule.owners.map((o) =>
        typeof o === "string" ? o : String(record(o).path ?? record(o).file ?? ""),
      )
    : [];
  if (owners.filter(Boolean).length)
    facts.push({ label: "Owners", value: owners.filter(Boolean).slice(0, 6).join(", ") });
  if (typeof rule.maxBytes === "number")
    facts.push({ label: "Limit", value: `${Math.round(rule.maxBytes / 1024)} KiB` });
  if (typeof rule.pointer === "string") facts.push({ label: "Setting", value: rule.pointer });
  return facts;
}
const exceptionsOf = (rule: Record<string, unknown>): string[] =>
  list(rule.exceptions).map((e) => {
    const what = [e.fromDomain, e.path, e.file, e.toFile, e.package]
      .filter((x) => typeof x === "string")
      .join(" → ");
    return `${what || "An exception"}${typeof e.reason === "string" ? `: ${e.reason}` : ""}`;
  });

function ruleFile(file: PolicyFile, area: Area): PolicyRule[] {
  const policy = file.value;
  if (!policy) return [];
  return list(policy.rules).map((r, i) => ({
    id: `${file.kind}:${String(r.id ?? i)}`,
    area,
    title: sentence(String(r.id ?? r.type ?? `rule ${i + 1}`)),
    type: String(r.type ?? "unknown"),
    does: TYPES[String(r.type)] ?? null,
    consequence: consequenceOf(r),
    why: typeof r.description === "string" ? r.description : null,
    fix: typeof r.remediation === "string" ? r.remediation : null,
    facts: factsOf(r, policy),
    path: file.path,
    pointer: `/rules/${i}`,
    exceptions: exceptionsOf(r),
  }));
}

function configRules(file: PolicyFile): PolicyRule[] {
  const config = file.value;
  if (!config) return [];
  const base = { path: file.path, exceptions: [] as string[] };
  const out: PolicyRule[] = [];
  const validation = record(config.validation);
  const commands = (from: unknown, pointer: string, optional: boolean) =>
    list(from).forEach((c, i) => {
      const owner = c.defer === "owner";
      out.push({
        ...base,
        id: `config:${pointer}:${String(c.name ?? i)}`,
        area: "validation",
        title: String(c.name ?? `command ${i + 1}`),
        type: optional ? "optional command" : "validation command",
        does: optional
          ? "Runs only when a verification names it."
          : "Must pass on the exact commit before Comforge delivers it.",
        consequence: optional
          ? { text: "Optional", tone: "neutral" }
          : { text: "Blocks delivery", tone: "info" },
        why: null,
        fix: null,
        facts: [
          { label: "Runs", value: texts(c.run).join(" ") || "nothing" },
          ...(owner
            ? [{ label: "May be deferred", value: "by the owner, to a draft pull request" }]
            : []),
        ],
        pointer: `${pointer}/${i}`,
      });
    });
  commands(validation.commands, "/validation/commands", false);
  commands(record(config.verification).optional, "/verification/optional", true);
  const tdd = record(record(config.workflow).tdd);
  if (config.workflow !== undefined && tdd.mode !== undefined) {
    const mode = String(tdd.mode);
    out.push({
      ...base,
      id: "config:tdd",
      area: "tdd",
      title: "Test-first work",
      type: `mode ${mode}`,
      does:
        mode === "enforce"
          ? "A failing test is recorded before the change that makes it pass."
          : mode === "observe"
            ? "Whether a failing test came first is recorded, and nothing is stopped."
            : "Off by default: each task may opt in.",
      consequence:
        mode === "enforce"
          ? { text: "Blocks delivery", tone: "info" }
          : mode === "observe"
            ? { text: "Records", tone: "info" }
            : { text: "Off", tone: "neutral" },
      why: null,
      fix: null,
      facts: [{ label: "Runner", value: texts(record(tdd.runner).run).join(" ") || "none" }],
      pointer: "/workflow/tdd",
    });
  }
  const security = record(config.security);
  if (config.security !== undefined) {
    const mode = String(record(security.authorization).mode ?? "not stated");
    out.push({
      ...base,
      id: "config:authorization",
      area: "authorization",
      title: "Who may write to GitHub",
      type: `mode ${mode}`,
      does:
        mode === "owner-grant"
          ? "Each write needs a grant the owner signed for exactly that work."
          : mode === "operator"
            ? "The person who runs Comforge authorizes its writes, within the capabilities below."
            : "Nobody is named, so every write is refused.",
      consequence: { text: "Refuses the write", tone: "info" },
      why: null,
      fix: null,
      facts: [{ label: "Capabilities", value: texts(security.capabilities).join(", ") || "none" }],
      pointer: "/security",
    });
  }
  return out;
}

export function rulesFrom(files: readonly (PolicyFile | null)[]): PolicyRule[] {
  return files.flatMap((f) => {
    if (!f?.value) return [];
    return f.kind === "config" ? configRules(f) : ruleFile(f, f.kind);
  });
}

/**
 * What is known to run a rule. A policy file enforces nothing by being there: something has to run
 * the engine that reads it. Only what the configuration names plainly is claimed.
 */
export function enforcement(
  area: Area,
  config: PolicyFile | null | undefined,
): { text: string; known: boolean } {
  if (area === "validation" && standing(config).label.tone !== "ok")
    return {
      known: false,
      text: "comforge verify runs the commands of the base branch, and this file is not known to be that one.",
    };
  if (area === "validation")
    return {
      known: true,
      text: "comforge verify runs it on the committed head, with the commands of the base branch.",
    };
  if (area === "tdd")
    return { known: true, text: "comforge verify, for an initiative that started with it." };
  if (area === "authorization")
    return { known: true, text: "Every GitHub write of the Comforge lifecycle." };
  const commands = list(record(config?.value?.validation).commands);
  const by = commands.find((c) => {
    const words = texts(c.run);
    return words.some((w) => /(^|\/)comforge$/.test(w)) && words.includes(area);
  });
  if (by) return { known: true, text: `The validation command "${String(by.name)}" runs it.` };
  return {
    known: false,
    text: `Not seen: no validation command names comforge ${area}. A script, a hook or CI may still run it; an audit always reads it.`,
  };
}

export function matching(
  rules: readonly PolicyRule[],
  filter: { area: Area | "all"; query: string },
): PolicyRule[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return rules
    .filter((r) => filter.area === "all" || r.area === filter.area)
    .filter((r) => {
      const hay =
        `${r.title} ${r.type} ${r.does ?? ""} ${r.why ?? ""} ${r.facts.map((f) => f.value).join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
}

/** A rule as evidence to paste: where it is, what it says, and where its file stands. */
export const ruleEvidence = (rule: PolicyRule, file: PolicyFile | null | undefined): string =>
  [
    `Rule: ${rule.title} (${rule.type})`,
    `Source: ${rule.path}#${rule.pointer}`,
    `Stands: ${standing(file).label.text}`,
    ...(rule.does ? [`Does: ${rule.does}`] : []),
    ...(rule.why ? [`Why: ${rule.why}`] : []),
    `When broken: ${rule.consequence.text}`,
    ...rule.facts.map((f) => `${f.label}: ${f.value}`),
    ...(rule.fix ? [`Fix: ${rule.fix}`] : []),
  ].join("\n");
