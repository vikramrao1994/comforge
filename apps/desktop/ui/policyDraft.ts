/**
 * Edits of a repository's policy files for the structured editors. Each function returns a new
 * draft with one value changed and everything else — values this build does not know included —
 * as it was. Nothing here decides whether a policy is valid or stricter: the engine's preview asks
 * the published policy engine.
 */
export type Policy = Record<string, unknown>;
export type PolicyKind = "config" | "architecture" | "hygiene" | "security";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : [];

/** A command as words, never a shell string: `bun run test` → ["bun", "run", "test"]. */
export function words(text: string): string[] | null {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => /["'`$;&|<>\\]/.test(p))) return null;
  return parts;
}

// ── comforge.config.json ────────────────────────────────────────────────────────────────

export interface ValidationCommand {
  name: string;
  run: string;
}
export function validationCommands(config: Policy): ValidationCommand[] {
  return list(record(config.validation).commands).map((c) => ({
    name: String(c.name ?? ""),
    run: Array.isArray(c.run) ? (c.run as string[]).join(" ") : "",
  }));
}
/** Replaces the commands; a command that is not plain words is refused, not reshaped. */
export function setValidationCommands(
  config: Policy,
  commands: ValidationCommand[],
): { ok: true; draft: Policy } | { ok: false; reason: string } {
  const next = clone(config);
  const validation = record(next.validation);
  const previous = list(validation.commands);
  const out: Record<string, unknown>[] = [];
  for (const c of commands) {
    const run = words(c.run);
    if (!run)
      return {
        ok: false,
        reason: `"${c.run}" is not plain words: no quotes, variables, pipes or redirection`,
      };
    if (!/^[a-z0-9][a-z0-9:._-]{0,63}$/.test(c.name))
      return {
        ok: false,
        reason: `"${c.name}" is not a command name (lower-case letters, digits and . _ : -)`,
      };
    // A kept command keeps any field this build does not show.
    out.push({ ...(previous.find((p) => p.name === c.name) ?? {}), name: c.name, run });
  }
  next.validation = { ...validation, commands: out };
  return { ok: true, draft: next };
}

export interface Tdd {
  mode: "off" | "observe" | "enforce";
  runnerKind: "none" | "bun" | "vitest" | "go" | "pytest" | "generic";
  run: string;
  testPaths: string;
}
export function tddOf(config: Policy): Tdd {
  const tdd = record(record(config.workflow).tdd);
  const runner = record(tdd.runner);
  return {
    mode: (tdd.mode as Tdd["mode"]) ?? "off",
    runnerKind: (runner.kind as Tdd["runnerKind"]) ?? "none",
    run: Array.isArray(runner.run) ? (runner.run as string[]).join(" ") : "",
    testPaths: Array.isArray(tdd.testPaths) ? (tdd.testPaths as string[]).join("\n") : "",
  };
}
export function setTdd(
  config: Policy,
  tdd: Tdd,
): { ok: true; draft: Policy } | { ok: false; reason: string } {
  const next = clone(config);
  const workflow = record(next.workflow);
  const current = record(workflow.tdd);
  const testPaths = tdd.testPaths
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
  let runner: unknown = current.runner ?? null;
  if (tdd.runnerKind === "none") runner = null;
  else {
    const run = words(tdd.run);
    if (!run) return { ok: false, reason: "the test command must be plain words" };
    runner = { ...record(current.runner), kind: tdd.runnerKind, run };
  }
  workflow.tdd = { ...current, mode: tdd.mode, runner, testPaths };
  next.workflow = workflow;
  return { ok: true, draft: next };
}

// ── comforge.architecture.json ──────────────────────────────────────────────────────────

export interface Domain {
  id: string;
  root: string;
  description: string;
  mayImport: string[];
}
export function domainsOf(policy: Policy): Domain[] {
  return list(policy.domains).map((d) => ({
    id: String(d.id ?? ""),
    root: String(d.root ?? ""),
    description: String(d.description ?? ""),
    mayImport: Array.isArray(d.mayImport) ? (d.mayImport as string[]) : [],
  }));
}
/** Sets which domains one domain may import; other fields of the domain are kept. */
export function setMayImport(policy: Policy, id: string, mayImport: string[]): Policy {
  const next = clone(policy);
  next.domains = list(next.domains).map((d) =>
    d.id === id ? { ...d, mayImport: [...new Set(mayImport)].sort() } : d,
  );
  return next;
}
export function addDomain(
  policy: Policy,
  domain: Domain,
): { ok: true; draft: Policy } | { ok: false; reason: string } {
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(domain.id))
    return { ok: false, reason: "a domain id is lower-case letters, digits and . _ -" };
  if (list(policy.domains).some((d) => d.id === domain.id))
    return { ok: false, reason: `a domain ${domain.id} exists already` };
  if (!domain.root || domain.root.startsWith("/") || domain.root.split("/").includes(".."))
    return { ok: false, reason: "the root is a path inside the repository" };
  const next = clone(policy);
  next.domains = [
    ...list(next.domains),
    {
      id: domain.id,
      root: domain.root,
      description: domain.description || domain.id,
      mayImport: domain.mayImport,
    },
  ];
  return { ok: true, draft: next };
}
export function removeDomain(policy: Policy, id: string): Policy {
  const next = clone(policy);
  next.domains = list(next.domains)
    .filter((d) => d.id !== id)
    .map((d) =>
      Array.isArray(d.mayImport)
        ? { ...d, mayImport: (d.mayImport as string[]).filter((m) => m !== id) }
        : d,
    );
  return next;
}

// ── Rules of any policy ─────────────────────────────────────────────────────────────────

export interface Rule {
  id: string;
  type: string;
  severity?: string;
  action?: string;
  maxBytes?: number;
}
export function rulesOf(policy: Policy): Rule[] {
  return list(policy.rules).map((r) => ({
    id: String(r.id ?? ""),
    type: String(r.type ?? ""),
    ...(typeof r.severity === "string" ? { severity: r.severity } : {}),
    ...(typeof r.action === "string" ? { action: r.action } : {}),
    ...(typeof r.maxBytes === "number" ? { maxBytes: r.maxBytes } : {}),
  }));
}
/** One field of one rule: severity (error, warning), action (deny, warn) or a large-file limit. */
export function setRuleField(
  policy: Policy,
  id: string,
  field: "severity" | "action" | "maxBytes",
  value: string | number,
): Policy {
  const next = clone(policy);
  next.rules = list(next.rules).map((r) => (r.id === id ? { ...r, [field]: value } : r));
  return next;
}

/** Severity and action values each policy accepts, for the editors' choices. */
export const SEVERITIES = ["error", "warning"] as const;
export const ACTIONS = ["deny", "warn"] as const;
