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

// ── Event targets (events.webhooks) ───────────────────────────────────────────────────────

export type WebhookResult = { ok: true; draft: DispatchConfig } | { ok: false; reason: string };

/** A new target: HTTPS (or HTTP to localhost), the repositories it may hear about, no secret yet. */
export function addWebhook(
  config: DispatchConfig,
  target: { id: string; url: string; repositories: string[]; lifecycle: boolean },
): WebhookResult {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(target.id))
    return { ok: false, reason: "a target id is letters, digits, - and _" };
  let url: URL;
  try {
    url = new URL(target.url);
  } catch {
    return { ok: false, reason: "that is not a URL" };
  }
  const local =
    url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || local) || url.username || url.password)
    return {
      ok: false,
      reason: "a target is HTTPS without credentials in the URL (plain HTTP only to localhost)",
    };
  if (target.repositories.length === 0)
    return { ok: false, reason: "choose the repositories whose events this target receives" };
  const draft = clone(config);
  const events = (draft.events ?? {}) as NonNullable<DispatchConfig["events"]>;
  const webhooks = [...(events.webhooks ?? [])];
  if (webhooks.some((w) => w.id === target.id))
    return { ok: false, reason: `a target ${target.id} exists already` };
  webhooks.push({
    id: target.id,
    url: target.url,
    repositories: [...target.repositories],
    ...(target.lifecycle ? { lifecycle: true } : {}),
  });
  draft.events = { ...events, webhooks };
  return { ok: true, draft };
}

export function removeWebhook(config: DispatchConfig, id: string): DispatchConfig {
  const draft = clone(config);
  const events = (draft.events ?? {}) as NonNullable<DispatchConfig["events"]>;
  draft.events = { ...events, webhooks: (events.webhooks ?? []).filter((w) => w.id !== id) };
  return draft;
}

/** Names the variable the target's signing secret is given to the runtime under (its account). */
export function setWebhookSecret(
  config: DispatchConfig,
  id: string,
  account: string,
): DispatchConfig {
  const draft = clone(config);
  const events = (draft.events ?? {}) as NonNullable<DispatchConfig["events"]>;
  draft.events = {
    ...events,
    webhooks: (events.webhooks ?? []).map((w) => (w.id === id ? { ...w, secretEnv: account } : w)),
  };
  return draft;
}

/**
 * Sealed questions for one target: its X25519 recipient key, and optionally the dispatcher's own
 * Ed25519 signing key file (the guide's host-first order applies: the host pins it first).
 */
export function setDetailSealing(
  config: DispatchConfig,
  id: string,
  sealing: { recipientKeyId: string; recipientPublicKeyPem: string; signingKeyFile: string } | null,
): WebhookResult {
  if (sealing) {
    if (
      !sealing.recipientKeyId.trim() ||
      !sealing.recipientPublicKeyPem.includes("BEGIN PUBLIC KEY")
    )
      return { ok: false, reason: "a recipient key id and the host's public key (PEM) are needed" };
    if (sealing.signingKeyFile && !sealing.signingKeyFile.startsWith("/"))
      return { ok: false, reason: "the signing key file is an absolute path" };
  }
  const draft = clone(config);
  const events = (draft.events ?? {}) as NonNullable<DispatchConfig["events"]>;
  draft.events = {
    ...events,
    webhooks: (events.webhooks ?? []).map((w) => {
      if (w.id !== id) return w;
      const { interventionDetail: _dropped, ...rest } = w;
      if (!sealing) return rest;
      return {
        ...rest,
        interventionDetail: {
          recipientKeyId: sealing.recipientKeyId.trim(),
          recipientPublicKeyPem: sealing.recipientPublicKeyPem.trim(),
          ...(sealing.signingKeyFile ? { signingKeyFile: sealing.signingKeyFile } : {}),
        },
      };
    }),
  };
  return { ok: true, draft };
}
