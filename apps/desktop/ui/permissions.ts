/**
 * Repository permissions (issue #198): what the Permissions screen reads and drafts. Pure
 * functions over the dispatch configuration and what the native side discovered; nothing here
 * reads a file, a value or the network. Saving is `configSave`, which the native side validates
 * with the engine, confirms (naming what widens) and writes atomically.
 */
import type { DispatchConfig, FollowUpSetting, RepositoryEntry, SecretPass } from "./types.ts";

/** The bundled engine version from which a setting is honoured; earlier, it is shown unavailable. */
export const NEEDS = {
  /** agentPolicy.research, repositories.<key>.tdd and policy-bound authorizations. */
  dispatch: "0.7.0",
  /** Owner-grant artifact attachments (`artifacts attach --grant`). */
  cli: "0.27.0",
} as const;

export function atLeast(version: string | undefined | null, min: string): boolean {
  if (!version) return false;
  const parse = (v: string) => (v.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  const [a, b] = [parse(version), parse(min)];
  if (a.length !== 3 || b.length !== 3) return false;
  for (let i = 0; i < 3; i++)
    if ((a[i] as number) !== (b[i] as number)) return (a[i] as number) > (b[i] as number);
  return true;
}

// ── Environment discovery ─────────────────────────────────────────────────────────────────

export type EnvStatus =
  | "ok"
  | "empty"
  | "too-short"
  | "malformed"
  | "reserved"
  | "client-login"
  | "invalid-name";
export interface EnvEntry {
  name: string;
  line: number;
  status: EnvStatus;
  reason?: string;
}
export interface EnvFile {
  handle: string;
  file: string;
  template: boolean;
  modified: number;
  bytes: number;
  entries: EnvEntry[];
}
export interface EnvDiscovery {
  repository: string;
  precedence: string[];
  files: EnvFile[];
  problems: { file: string | null; code: string; message: string }[];
  /** Names whose stored value is not known after an import that could not be undone: withheld. */
  unreconciled?: string[];
  /** The most values one import moves. */
  limit?: number;
}

/** The most values one import moves (the native layer refuses more): each is named in its confirmation. */
export const IMPORT_LIMIT = 64;

/** One variable across the discovered files: where it is taken from, and whether it can be. */
export interface Candidate {
  name: string;
  /** The file its value is taken from by default (the last in precedence order that sets it). */
  file: string | null;
  handle: string | null;
  status: EnvStatus | "template-only";
  /** Every importable file that sets it, in precedence order (more than one: a choice to review). */
  sources: string[];
  /** Already bound in this repository's configuration. */
  bound: SecretPass | null;
}

export const STATUS_TEXT: Record<Candidate["status"], string> = {
  ok: "Ready to import",
  empty: "Empty in the file",
  "too-short": "Under 8 characters: a setting, not a credential",
  malformed: "Not readable as NAME=value",
  reserved: "Never given to an agent (control-plane or system variable)",
  "client-login": "Would change an agent client's own sign-in",
  "invalid-name": "Not a secret name (capital letters, digits, _)",
  "template-only": "Only in a template: no value to import",
};

/** Merges the discovered files by precedence; a template only says which names are expected. */
export function candidates(d: EnvDiscovery | null, bound: readonly SecretPass[]): Candidate[] {
  if (!d) return [];
  const byName = new Map<string, Candidate>();
  const order = (file: string) => d.precedence.indexOf(file);
  const importable = d.files
    .filter((f) => !f.template)
    .sort((a, b) => order(a.file) - order(b.file));
  for (const f of importable)
    for (const e of f.entries) {
      if (!e.name) continue;
      const prev = byName.get(e.name);
      byName.set(e.name, {
        name: e.name,
        file: f.file,
        handle: f.handle,
        status: e.status,
        sources: [...(prev?.sources ?? []), f.file],
        bound: bound.find((b) => b.name === e.name) ?? null,
      });
    }
  for (const f of d.files.filter((x) => x.template))
    for (const e of f.entries)
      if (e.name && !byName.has(e.name))
        byName.set(e.name, {
          name: e.name,
          file: null,
          handle: null,
          status: "template-only",
          sources: [],
          bound: bound.find((b) => b.name === e.name) ?? null,
        });
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Takes a name's value from another file that sets it (the person's choice of precedence). */
export function chooseSource(
  list: Candidate[],
  d: EnvDiscovery,
  name: string,
  file: string,
): Candidate[] {
  const f = d.files.find((x) => x.file === file && !x.template);
  const e = f?.entries.find((x) => x.name === name);
  if (!f || !e) return list;
  return list.map((c) =>
    c.name === name ? { ...c, file: f.file, handle: f.handle, status: e.status } : c,
  );
}

export const eligible = (c: Candidate) => c.status === "ok";

/**
 * A name that reads like an administrative, production or root credential (issue #206 §3). A
 * heuristic on the name alone, never a promise about the value: such a name is left out of a
 * bulk selection and needs its own confirmation, and nothing is refused by it.
 */
const PRIVILEGED =
  /(^|_)(ADMIN|ADMINISTRATOR|ROOT|SUPERUSER|SUDO|OWNER|MASTER|PROD|PRODUCTION|LIVE|SERVICE_ROLE|BILLING|PAYMENT|PAYMENTS)(_|$)|PRIVATE_KEY/;
export const privileged = (name: string) => PRIVILEGED.test(name);
/** Eligible, and not privileged by name: what a bulk selection may take. */
export const bulkEligible = (c: Candidate) => eligible(c) && !privileged(c.name);

/** The import dialog's views of the discovered names. */
export type CandidateFilter = "available" | "existing" | "ineligible" | "selected" | "all";
/** Why a name cannot be imported, in the import dialog's terms. */
export const ineligible = (c: Candidate) => !eligible(c);
export function filterCandidates(
  list: readonly Candidate[],
  filter: CandidateFilter,
  query: string,
  selection: Selection,
): Candidate[] {
  const q = query.trim().toUpperCase();
  return list.filter((c) => {
    if (q && !c.name.includes(q)) return false;
    switch (filter) {
      case "available":
        return eligible(c) && !c.bound;
      case "existing":
        return c.bound !== null;
      case "ineligible":
        return ineligible(c);
      case "selected":
        return Boolean(selection[c.name]?.agent || selection[c.name]?.verify);
      default:
        return true;
    }
  });
}
export function countsOf(
  list: readonly Candidate[],
  selection: Selection,
): Record<CandidateFilter, number> {
  return {
    available: list.filter((c) => eligible(c) && !c.bound).length,
    existing: list.filter((c) => c.bound !== null).length,
    ineligible: list.filter(ineligible).length,
    selected: chosen(selection).length,
    all: list.length,
  };
}

export interface Phases {
  agent: boolean;
  verify: boolean;
}
export type Selection = Record<string, Phases>;

export const chosen = (s: Selection) => Object.entries(s).filter(([, p]) => p.agent || p.verify);

/**
 * Selects every currently eligible variable for a phase (or both). Only the names discovered now:
 * a variable added to the file later is never selected by this choice.
 */
export function selectEligible(
  list: Candidate[],
  current: Selection,
  phase: "agent" | "verify" | "both",
  limit = IMPORT_LIMIT,
): Selection {
  const next: Selection = { ...current };
  // Privileged-looking names never come with a bulk choice: each is chosen on its own.
  for (const c of list.filter(bulkEligible)) {
    // One import moves at most `limit` values: the rest are left for the next import.
    if (!next[c.name] && chosen(next).length >= limit) break;
    const was = next[c.name] ?? { agent: false, verify: false };
    next[c.name] = {
      agent: phase === "verify" ? was.agent : true,
      verify: phase === "agent" ? was.verify : true,
    };
  }
  return next;
}

/** The selected names, grouped by the discovered file each is imported from. */
export function importsByFile(
  list: Candidate[],
  s: Selection,
): { handle: string; file: string; names: string[] }[] {
  const out = new Map<string, { handle: string; file: string; names: string[] }>();
  for (const [name] of chosen(s)) {
    const c = list.find((x) => x.name === name);
    if (!c?.handle || !c.file || !eligible(c)) continue;
    const g = out.get(c.handle) ?? { handle: c.handle, file: c.file, names: [] };
    g.names.push(name);
    out.set(c.handle, g);
  }
  return [...out.values()];
}

// ── Drafts ────────────────────────────────────────────────────────────────────────────────

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export interface Research {
  webSearch: boolean;
  webFetch: boolean;
}
type Policy = NonNullable<RepositoryEntry["agentPolicy"]>;

function withPolicy(
  config: DispatchConfig,
  key: string,
  change: (p: Policy, entry: RepositoryEntry) => void,
): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  if (!entry) return draft;
  const policy: Policy = { ...(entry.agentPolicy ?? {}) };
  change(policy, entry);
  if (Object.keys(policy).length === 0) delete entry.agentPolicy;
  else entry.agentPolicy = policy;
  return draft;
}

export function researchOf(entry: RepositoryEntry | null | undefined): Research | null {
  const r = entry?.agentPolicy?.research as Partial<Research> | undefined;
  return r ? { webSearch: r.webSearch === true, webFetch: r.webFetch === true } : null;
}

/** Research tools are part of an enforced policy: choosing them enforces the policy. */
export function setResearch(
  config: DispatchConfig,
  key: string,
  research: Research | null,
): DispatchConfig {
  return withPolicy(config, key, (p) => {
    if (research === null) delete p.research;
    else {
      p.research = { ...research };
      p.mode = "enforce";
    }
  });
}

/** Issue #206 R4: one MCP server of the policy, as the dispatch configuration writes it. */
/** dispatch 0.8.0 (R5): how the dispatcher's broker signs in to a remote server; secrets by name. */
export type McpRemoteAuth =
  | { kind: "none" }
  | { kind: "bearer"; secret: string }
  | {
      kind: "oauth";
      tokenUrl: string;
      clientId: string;
      refreshSecret: string;
      clientSecret?: string;
      scope?: string;
    };

export interface McpPolicyServer {
  /** A local server's program; absent for a remote one. */
  command?: string;
  /** dispatch 0.8.0 (R5): a remote server over Streamable HTTP. */
  url?: string;
  auth?: McpRemoteAuth;
  allowPrivate?: true;
  args?: string[];
  env?: string[];
  tools: string[];
  readOnly: true;
  mode?: "proxied" | "declared";
  pins?: Record<string, string>;
}

export const mcpOf = (entry: RepositoryEntry | null | undefined): Record<string, McpPolicyServer> =>
  (entry?.agentPolicy as { mcp?: Record<string, McpPolicyServer> } | undefined)?.mcp ?? {};

/**
 * Adds, replaces or removes one MCP server. Adding one enforces the policy: an MCP allowlist
 * means nothing under the client's own settings.
 */
export function setMcpServer(
  config: DispatchConfig,
  key: string,
  alias: string,
  server: McpPolicyServer | null,
): DispatchConfig {
  return withPolicy(config, key, (p) => {
    const mcp = { ...((p.mcp as Record<string, McpPolicyServer> | undefined) ?? {}) };
    if (server === null) delete mcp[alias];
    else {
      mcp[alias] = {
        ...(server.url
          ? { url: server.url, ...(server.auth ? { auth: server.auth } : {}) }
          : { command: server.command }),
        ...(server.allowPrivate ? { allowPrivate: true as const } : {}),
        ...(server.args?.length ? { args: [...server.args] } : {}),
        ...(server.env?.length ? { env: [...server.env] } : {}),
        tools: [...server.tools],
        readOnly: true,
        ...(server.mode === "declared" ? { mode: "declared" as const } : {}),
        ...(server.pins && Object.keys(server.pins).length ? { pins: { ...server.pins } } : {}),
      };
      p.mode = "enforce";
    }
    if (Object.keys(mcp).length === 0) delete p.mcp;
    else p.mcp = mcp;
  });
}

export function setPolicyMode(
  config: DispatchConfig,
  key: string,
  mode: "inherit" | "enforce",
): DispatchConfig {
  return withPolicy(config, key, (p) => {
    if (mode === "inherit") delete p.mode;
    else p.mode = "enforce";
  });
}

export type Part = "commands" | "mcp" | "research";
export function acknowledgedOf(
  entry: RepositoryEntry | null | undefined,
  agent: string,
): Record<Part, boolean> {
  const a =
    (entry?.agentPolicy?.unenforced as Record<string, Record<string, string>> | undefined)?.[
      agent
    ] ?? {};
  return {
    commands: a.commands === "acknowledged",
    mcp: a.mcp === "acknowledged",
    research: a.research === "acknowledged",
  };
}
export function setAcknowledged(
  config: DispatchConfig,
  key: string,
  agent: string,
  part: Part,
  on: boolean,
): DispatchConfig {
  return withPolicy(config, key, (p) => {
    const all = { ...((p.unenforced as Record<string, Record<string, string>> | undefined) ?? {}) };
    const mine = { ...(all[agent] ?? {}) };
    if (on) mine[part] = "acknowledged";
    else delete mine[part];
    if (Object.keys(mine).length === 0) delete all[agent];
    else all[agent] = mine;
    if (Object.keys(all).length === 0) delete p.unenforced;
    else p.unenforced = all;
  });
}

export type TddDefault = "observe" | "enforce" | null;
export const tddOfEntry = (entry: RepositoryEntry | null | undefined): TddDefault =>
  entry?.tdd === "observe" || entry?.tdd === "enforce" ? entry.tdd : null;
export function setRepositoryTdd(
  config: DispatchConfig,
  key: string,
  mode: TddDefault,
): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  if (!entry) return draft;
  if (mode === null) delete entry.tdd;
  else entry.tdd = mode;
  return draft;
}

/** dispatch 0.7.0+: changes a repository's follow-up setting (absent fields: the engine's defaults). */
export function setFollowUp(
  config: DispatchConfig,
  key: string,
  patch: Partial<FollowUpSetting>,
): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  if (!entry) return draft;
  const next: FollowUpSetting = { ...(entry.followUp ?? {}), ...patch };
  for (const k of Object.keys(next) as (keyof FollowUpSetting)[])
    if (next[k] === undefined || (Array.isArray(next[k]) && (next[k] as unknown[]).length === 0))
      delete next[k];
  const off = (next.ci ?? "off") === "off" && (next.reviews ?? "manual") === "manual";
  if (off && Object.keys(next).every((k) => k === "ci" || k === "reviews")) delete entry.followUp;
  else entry.followUp = next;
  return draft;
}

export const LIMITS = [
  { field: "maxAttempts", label: "Attempts per job", min: 1, max: 5, fallback: 2 },
  {
    field: "attemptTimeoutSeconds",
    label: "Attempt timeout (seconds)",
    min: 60,
    max: 43200,
    fallback: 7200,
  },
  {
    field: "perRepositoryConcurrent",
    label: "Jobs at once per repository",
    min: 1,
    max: 4,
    fallback: 1,
  },
  { field: "globalConcurrent", label: "Jobs at once in all", min: 1, max: 8, fallback: 1 },
] as const;
export type LimitField = (typeof LIMITS)[number]["field"];
export function limitOf(config: DispatchConfig | null | undefined, field: LimitField): number {
  const v = (config?.limits as Record<string, unknown> | undefined)?.[field];
  return typeof v === "number" ? v : (LIMITS.find((l) => l.field === field)?.fallback ?? 0);
}
export function setLimit(config: DispatchConfig, field: LimitField, value: number): DispatchConfig {
  const draft = clone(config);
  const spec = LIMITS.find((l) => l.field === field);
  if (!spec || !Number.isInteger(value) || value < spec.min || value > spec.max) return draft;
  draft.limits = {
    ...((draft.limits as Record<string, unknown> | undefined) ?? {}),
    [field]: value,
  };
  return draft;
}

// ── Profiles: named drafts, never hidden grants ─────────────────────────────────────────────

export type ProfileId = "standard" | "research" | "strict-tdd" | "security-review";
export const PROFILES: { id: ProfileId; title: string; description: string }[] = [
  {
    id: "standard",
    title: "Standard development",
    description: "Your checks and nothing else, with the repository's own test-first mode.",
  },
  {
    id: "research",
    title: "Research",
    description: "Adds web search and page reading. A tool permission, not a network boundary.",
  },
  {
    id: "strict-tdd",
    title: "Strict test-first",
    description: "Every new job writes a failing test first. Needs the repository's hooks.",
  },
  {
    id: "security-review",
    title: "Security review",
    description: "No research and no secret for the agent; verification keeps its own.",
  },
];

/** A profile's explicit changes to the draft; the person previews and saves them like any edit. */
export function applyProfile(config: DispatchConfig, key: string, id: ProfileId): DispatchConfig {
  let draft = setPolicyMode(config, key, "enforce");
  if (id === "standard") {
    draft = setResearch(draft, key, { webSearch: false, webFetch: false });
    draft = setRepositoryTdd(draft, key, null);
  } else if (id === "research")
    draft = setResearch(draft, key, { webSearch: true, webFetch: true });
  else if (id === "strict-tdd") draft = setRepositoryTdd(draft, key, "enforce");
  else {
    draft = setResearch(draft, key, { webSearch: false, webFetch: false });
    draft = withPolicy(draft, key, (p) => {
      const pass = (p.secrets?.pass ?? [])
        .map((s) => ({ ...s, phases: (s.phases ?? ["agent"]).filter((x) => x !== "agent") }))
        .filter((s) => s.phases.length > 0);
      if (p.secrets) {
        if (pass.length === 0) delete p.secrets;
        else p.secrets = { ...p.secrets, pass };
      }
    });
  }
  return draft;
}

// ── Checks (issue #206 R3): the repository's declared checks, allowed exactly ───────────────

/** A declared check as the repository's trusted configuration names it. */
export interface DeclaredCheck {
  name: string;
  run: string[];
  required: boolean;
}

/** The declared checks of a committed `comforge.config.json` (validation, then optional ones). */
export function declaredChecks(value: Record<string, unknown> | null | undefined): DeclaredCheck[] {
  const list = (v: unknown, required: boolean): DeclaredCheck[] =>
    Array.isArray(v)
      ? v.flatMap((c) =>
          c &&
          typeof c.name === "string" &&
          Array.isArray(c.run) &&
          c.run.every((w: unknown) => typeof w === "string")
            ? [{ name: c.name, run: c.run as string[], required }]
            : [],
        )
      : [];
  const validation = (value?.validation as { commands?: unknown } | undefined)?.commands;
  const optional = (value?.verification as { optional?: unknown } | undefined)?.optional;
  return [...list(validation, true), ...list(optional, false)];
}

/** Which declared checks the draft allows the agent to run (each exactly, word for word). */
export function checksAllowed(
  entry: RepositoryEntry | null | undefined,
  checks: readonly DeclaredCheck[],
): DeclaredCheck[] {
  const rules = entry?.agentPolicy?.commands ?? [];
  if ((entry?.agentPolicy?.mode ?? "inherit") !== "enforce") return [];
  return checks.filter((c) =>
    rules.some((r) => {
      const words = r.split(" ");
      return words.length <= c.run.length && words.every((w, i) => c.run[i] === w);
    }),
  );
}

/**
 * Allows (or stops allowing) exactly the declared checks: each one's own command, never a
 * shorter prefix or a wildcard. Turning it on enforces the repository's policy, since a command
 * list means nothing to a client running on its own settings. Other rules are kept as they are.
 */
export function setChecks(
  config: DispatchConfig,
  key: string,
  checks: readonly DeclaredCheck[],
  on: boolean,
): DispatchConfig {
  const exact = checks.map((c) => c.run.join(" "));
  return withPolicy(config, key, (p) => {
    const current = (p.commands ?? []) as string[];
    if (on) {
      p.mode = "enforce";
      p.commands = [...current, ...exact.filter((c) => !current.includes(c))];
    } else p.commands = current.filter((c) => !exact.includes(c));
  });
}

// ── After merge: the lifecycle's own cleanup (dispatch 0.4.0) ───────────────────────────────

/** `off`: the dispatcher does not look; otherwise the released `cleanup.mode`. */
export type CleanupMode = "off" | "manual" | "plan" | "execute";
export const CLEANUP_TEXT: Record<CleanupMode, string> = {
  off: "off",
  manual: "watch for the merge",
  plan: "plan the cleanup",
  execute: "run the lifecycle's cleanup",
};
export function cleanupOf(entry: RepositoryEntry | null | undefined): CleanupMode {
  const c = (entry as { cleanup?: { mode?: string } } | null | undefined)?.cleanup;
  if (!c) return "off";
  return c.mode === "plan" || c.mode === "execute" ? c.mode : "manual";
}
/** Sets the mode only; `remoteBranch`, `primary` and `watchDays` are kept as they were. */
export function setCleanup(config: DispatchConfig, key: string, mode: CleanupMode): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key] as
    | (RepositoryEntry & { cleanup?: Record<string, unknown> })
    | undefined;
  if (!entry) return draft;
  if (mode === "off") delete entry.cleanup;
  else entry.cleanup = { ...(entry.cleanup ?? {}), mode };
  return draft;
}

// ── Review: what the draft changes, the widening first ──────────────────────────────────────

export interface Change {
  text: string;
  widens: boolean;
}

/** A readable list of what a draft changes for one repository (the native dialog is the authority). */
export function changesFor(
  before: DispatchConfig | null | undefined,
  after: DispatchConfig | null | undefined,
  key: string,
): Change[] {
  if (!before || !after) return [];
  const out: Change[] = [];
  const b = before.repositories[key];
  const a = after.repositories[key];
  if (!a) return out;
  const pb = b?.agentPolicy ?? {};
  const pa = a.agentPolicy ?? {};
  if ((pb.mode ?? "inherit") !== (pa.mode ?? "inherit"))
    out.push({
      text: `Policy: ${pb.mode ?? "inherit"} → ${pa.mode ?? "inherit"}`,
      widens: pa.mode !== "enforce",
    });
  const cb = new Set(pb.commands ?? []);
  const ca = new Set(pa.commands ?? []);
  for (const c of ca) if (!cb.has(c)) out.push({ text: `Allows the command ${c}`, widens: true });
  for (const c of cb) if (!ca.has(c)) out.push({ text: `No longer allows ${c}`, widens: false });
  const mb = mcpOf(b);
  const ma = mcpOf(a);
  for (const [alias, sv] of Object.entries(ma)) {
    const was = mb[alias];
    if (!was)
      out.push({ text: `Gives the MCP server ${alias}: ${sv.tools.join(", ")}`, widens: true });
    else {
      for (const t of sv.tools)
        if (!was.tools.includes(t))
          out.push({ text: `Allows the MCP tool ${alias}.${t}`, widens: true });
      for (const t of was.tools)
        if (!sv.tools.includes(t))
          out.push({ text: `No longer allows ${alias}.${t}`, widens: false });
      if (
        was.command !== sv.command ||
        JSON.stringify(was.args ?? []) !== JSON.stringify(sv.args ?? [])
      )
        out.push({ text: `Changes how the MCP server ${alias} starts`, widens: true });
    }
  }
  for (const alias of Object.keys(mb))
    if (!ma[alias]) out.push({ text: `Removes the MCP server ${alias}`, widens: false });
  const fb = b?.followUp ?? {};
  const fa = a.followUp ?? {};
  if ((fb.ci ?? "off") !== (fa.ci ?? "off"))
    out.push({
      text: `After delivery, CI: ${fb.ci ?? "off"} → ${fa.ci ?? "off"}`,
      widens: fa.ci === "correct",
    });
  if ((fb.reviews ?? "manual") !== (fa.reviews ?? "manual"))
    out.push({
      text: `After delivery, trusted reviews: ${fb.reviews ?? "manual"} → ${fa.reviews ?? "manual"}`,
      widens: fa.reviews === "authorized",
    });
  if ((fb.requiredChecks ?? []).join(",") !== (fa.requiredChecks ?? []).join(","))
    out.push({
      text: `Required checks: ${(fa.requiredChecks ?? []).join(", ") || "not known"}`,
      widens: false,
    });
  const rb = researchOf(b) ?? { webSearch: false, webFetch: false };
  const ra = researchOf(a) ?? { webSearch: false, webFetch: false };
  for (const [field, label] of [
    ["webSearch", "web search"],
    ["webFetch", "URL reading"],
  ] as const)
    if (rb[field] !== ra[field])
      out.push({ text: `Research: ${label} ${ra[field] ? "allowed" : "off"}`, widens: ra[field] });
  const phases = (p: typeof pb) =>
    new Set(
      (p.secrets?.pass ?? []).flatMap((s) => (s.phases ?? ["agent"]).map((x) => `${s.name}:${x}`)),
    );
  const sb = phases(pb);
  const sa = phases(pa);
  for (const s of sa)
    if (!sb.has(s)) out.push({ text: `Gives ${s.replace(":", " to the ")} phase`, widens: true });
  for (const s of sb)
    if (!sa.has(s))
      out.push({ text: `Stops giving ${s.replace(":", " to the ")} phase`, widens: false });
  const tb = tddOfEntry(b);
  const ta = tddOfEntry(a);
  const rank = (m: TddDefault) => (m === "enforce" ? 2 : m === "observe" ? 1 : 0);
  if (tb !== ta)
    out.push({
      text: `Test-first for new jobs: ${tb ?? "repository default"} → ${ta ?? "repository default"}`,
      widens: rank(ta) < rank(tb),
    });
  const kb = cleanupOf(b);
  const ka = cleanupOf(a);
  if (kb !== ka)
    out.push({
      text: `After merge, cleanup: ${CLEANUP_TEXT[kb]} → ${CLEANUP_TEXT[ka]}`,
      widens: ka === "execute",
    });
  if (JSON.stringify(pb.unenforced ?? {}) !== JSON.stringify(pa.unenforced ?? {}))
    out.push({ text: "Changes which unenforceable parts are acknowledged", widens: true });
  for (const l of LIMITS) {
    const x = limitOf(before, l.field);
    const y = limitOf(after, l.field);
    if (x !== y) out.push({ text: `${l.label}: ${x} → ${y} (all repositories)`, widens: y > x });
  }
  return out.sort((x, y) => Number(y.widens) - Number(x.widens));
}
