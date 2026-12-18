/**
 * Edits to a dispatch configuration draft. Each returns a new draft and touches only the keys
 * it names: every other key of the file is carried over as it was read. Whether a draft is
 * valid is the engine's decision (`configValidate`), never this file's.
 */
import type { DispatchConfig, RepositoryEntry, SecretPass } from "./types.ts";

export const CONFIG_SCHEMA = "comforge-dispatch-config/v1";

// The configuration is JSON, and may arrive wrapped in a reactive proxy: copy it as JSON.
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A route key from `owner/name`: lower case, the characters a key may have. */
export function keyFor(repository: string, taken: readonly string[]): string {
  const base =
    (repository.split("/")[1] ?? repository)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "repository";
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}-${n}`;
  return key;
}

/** The first configuration: off until the person starts it, and an existing backlog is not queued. */
export function emptyConfig(): DispatchConfig {
  return { schema: CONFIG_SCHEMA, enabled: true, sources: [], repositories: {} };
}

export type AddResult =
  | { ok: true; draft: DispatchConfig; key: string }
  | { ok: false; reason: string };

export function addRepository(
  config: DispatchConfig | null,
  entry: Pick<RepositoryEntry, "repository" | "repositoryId" | "checkout">,
): AddResult {
  const draft = clone(config ?? emptyConfig());
  const existing = Object.values(draft.repositories);
  if (
    existing.some((e) => e.repositoryId === entry.repositoryId || e.repository === entry.repository)
  )
    return { ok: false, reason: `${entry.repository} is already routed` };
  if (existing.some((e) => e.checkout === entry.checkout))
    return { ok: false, reason: "another repository already uses that folder" };
  const key = keyFor(entry.repository, Object.keys(draft.repositories));
  draft.repositories[key] = { ...entry };
  const sources = draft.sources ?? [];
  const poll = sources.find((s) => s.kind === "github-poll");
  if (poll) poll.repositories = [...poll.repositories, key];
  else sources.push({ kind: "github-poll", repositories: [key], bootstrap: "preview" });
  draft.sources = sources;
  return { ok: true, draft, key };
}

export function removeRepository(config: DispatchConfig, key: string): DispatchConfig {
  const draft = clone(config);
  delete draft.repositories[key];
  draft.sources = (draft.sources ?? [])
    .map((s) => ({ ...s, repositories: s.repositories.filter((k) => k !== key) }))
    .filter((s) => s.repositories.length > 0);
  return draft;
}

export function setDefaultAgent(config: DispatchConfig, agent: string): DispatchConfig {
  const draft = clone(config);
  const allowed = new Set([...(draft.agents?.allowed ?? []), agent]);
  draft.agents = { ...(draft.agents ?? {}), default: agent, allowed: [...allowed] };
  return draft;
}

/** One command per line; blank lines dropped. An empty list returns the policy to `inherit`. */
export function setCommands(config: DispatchConfig, key: string, text: string): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  if (!entry) return draft;
  const commands = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const policy = { ...(entry.agentPolicy ?? {}) };
  if (commands.length === 0) {
    delete policy.commands;
    if (policy.mode === "enforce" && !policy.mcp) delete policy.mode;
  } else {
    policy.mode = "enforce";
    policy.commands = commands;
  }
  if (Object.keys(policy).length === 0) delete entry.agentPolicy;
  else entry.agentPolicy = policy;
  return draft;
}

export function setSecretBinding(
  config: DispatchConfig,
  key: string,
  binding: { name: string; account: string; phases: string[] },
): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  if (!entry) return draft;
  const policy = { ...(entry.agentPolicy ?? {}) };
  const secrets = { ...(policy.secrets ?? {}) };
  const pass: SecretPass[] = (secrets.pass ?? []).filter((p) => p.name !== binding.name);
  pass.push({ name: binding.name, from: binding.account, required: true, phases: binding.phases });
  // The engine's own acknowledgement: a bound secret's value is readable by the code it is given to.
  policy.secrets = { ...secrets, acknowledge: "agent-reads-values", source: "environment", pass };
  entry.agentPolicy = policy;
  return draft;
}

export function removeSecretBinding(
  config: DispatchConfig,
  key: string,
  name: string,
): DispatchConfig {
  const draft = clone(config);
  const entry = draft.repositories[key];
  const secrets = entry?.agentPolicy?.secrets;
  if (!entry?.agentPolicy || !secrets) return draft;
  const pass = (secrets.pass ?? []).filter((p) => p.name !== name);
  if (pass.length === 0) delete entry.agentPolicy.secrets;
  else entry.agentPolicy.secrets = { ...secrets, pass };
  if (Object.keys(entry.agentPolicy).length === 0) delete entry.agentPolicy;
  return draft;
}

export const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
