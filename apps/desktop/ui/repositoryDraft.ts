/**
 * One repository's local settings draft, shared by its tabs (issue #206 §2): Environment,
 * Capabilities, Governance and Automation edit one draft of the dispatch configuration and save
 * it once, through the native confirmation. Alongside it, the two facts a draft is not:
 *
 * - the **effective policy** the engine computes from the *saved* configuration, read by the
 *   repository's configuration key (never its GitHub name), in one of six explicit states;
 * - the **credential readiness** of each bound value: present, absent, unreadable or unknown,
 *   from the native store, never a value.
 *
 * "Saved" is only ever said of the file. Whether the engine computed a policy from it is the
 * policy state's to say, and whether the running dispatcher uses it is the runtime's.
 */
import { computed, type InjectionKey, inject, provide, type Ref, ref, watch } from "vue";
import { changed } from "./draft.ts";
import { useFeedback } from "./feedback.ts";
import { byKey, type Resolution } from "./identity.ts";
import { changesFor } from "./permissions.ts";
import { useBridge, useDispatcher } from "./store.ts";
import type { DispatchConfig } from "./types.ts";

/** The engine's effective policy for one agent (`dispatch policy`), as the window reads it. */
export interface EffectivePolicy {
  repository?: string;
  agent: string;
  mode: string;
  commands?: { allowed: string[]; enforcement: string };
  mcp?: { servers: { id: string; mode: string; tools: string[] }[]; enforcement: string };
  research?: { webSearch: boolean; webFetch: boolean; enforcement: string } | null;
  tdd?: string | null;
  secrets?: { names: string[]; verify: string[] };
  refusals?: { capability: string; agent: string }[];
  launchable?: boolean;
  digest?: string;
}

/**
 * Where the effective policy stands. `stale` is a policy read from a configuration revision that
 * is no longer the saved one; `failed` names the engine's refusal. Only `ready` is a policy.
 */
export type PolicyState =
  | { status: "not-configured"; reason: string }
  | { status: "loading" }
  | { status: "failed"; code: string; message: string; recovery: string }
  | { status: "stale"; policies: EffectivePolicy[]; revision: string | null; readAt: number }
  | { status: "ready"; policies: EffectivePolicy[]; revision: string | null; readAt: number };

/**
 * A bound value's readiness in the native store: `unreadable` when the store refused to read it
 * (denied, locked), `unmanaged` for a binding Studio does not store (its `from` is not one of
 * Studio's accounts), `unknown` when the store could not be asked at all.
 */
export type CredentialState = "present" | "absent" | "unreadable" | "unmanaged" | "unknown";

/** The native answer, current (a state per account) or from 0.1.5 (a boolean per account). */
export function credentialStates(
  accounts: readonly string[],
  answer: Record<string, unknown> | null,
): Record<string, CredentialState> {
  const out: Record<string, CredentialState> = {};
  for (const account of accounts) {
    const v = answer?.[account];
    out[account] =
      v === true || v === "present"
        ? "present"
        : v === false || v === "absent"
          ? "absent"
          : v === "unreadable" || v === "unmanaged"
            ? v
            : "unknown";
  }
  return out;
}

const POLICY_RECOVERY: Record<string, string> = {
  usage:
    "The engine does not know this route. Reload the configuration; if it persists, add the route again under Automation.",
  "config-invalid":
    "The saved configuration is not valid. Open it under Automation and correct the named field.",
  "config-missing":
    "No dispatch configuration is saved yet. Add this repository's route under Automation.",
};

export function useRepositoryDraftState(key: Ref<string | null>) {
  const store = useDispatcher();
  const bridge = useBridge();
  const feedback = useFeedback();

  const saved = computed(() => store.config?.config ?? null);
  const revision = computed(() => store.config?.revision ?? null);
  const draft = ref<DispatchConfig | null>(null);
  const identity = computed<Resolution>(() => byKey(saved.value, key.value));
  const entry = computed(() =>
    key.value && draft.value ? (draft.value.repositories[key.value] ?? null) : null,
  );
  const savedEntry = computed(() => (identity.value.ok ? identity.value.entry : null));
  const dirty = computed(() => changed(draft.value, saved.value));
  const changes = computed(() =>
    key.value ? changesFor(saved.value, draft.value, key.value) : [],
  );
  const widened = computed(() => changes.value.some((c) => c.widens));
  /** The last save's answer: whether the running dispatcher reads it only after a restart. */
  const lastSave = ref<{ restartRequired: boolean; revision: string | null } | null>(null);

  function reload() {
    draft.value = saved.value ? (JSON.parse(JSON.stringify(saved.value)) as DispatchConfig) : null;
  }

  // ── Effective policy ──────────────────────────────────────────────────────────────────────
  const policy = ref<PolicyState>({ status: "loading" });
  let generation = 0;
  async function readPolicy() {
    const resolution = identity.value;
    if (!resolution.ok) {
      policy.value = {
        status: "not-configured",
        reason: `${resolution.message} ${resolution.recovery}`,
      };
      return;
    }
    const mine = ++generation;
    const at = revision.value;
    policy.value = { status: "loading" };
    try {
      // The configuration key, never `owner/name`: the engine looks the key up (issue #206).
      const r = await bridge.read<{ policies?: unknown }>("policy", {
        repositoryKey: resolution.key,
      });
      if (mine !== generation) return;
      const policies = Array.isArray(r?.policies)
        ? (r.policies as EffectivePolicy[]).filter(
            (p) =>
              p &&
              typeof p.agent === "string" &&
              (p.repository === undefined || p.repository === resolution.key),
          )
        : [];
      policy.value = {
        status: revision.value === at ? "ready" : "stale",
        policies,
        revision: at,
        readAt: Date.now(),
      };
    } catch (error) {
      if (mine !== generation) return;
      const e = error as { code?: string; message?: string };
      const code = typeof e?.code === "string" ? e.code : "unknown";
      policy.value = {
        status: "failed",
        code,
        message: typeof e?.message === "string" ? e.message : "The engine did not answer.",
        recovery:
          POLICY_RECOVERY[code] ??
          "Try again. If it repeats, export diagnostics from Settings › Advanced.",
      };
    }
  }
  // A configuration revision the policy was not read from makes it stale at once, then re-read.
  watch(revision, (now, before) => {
    if (now === before) return;
    const p = policy.value;
    if (p.status === "ready" && p.revision !== now) policy.value = { ...p, status: "stale" };
    void readPolicy();
  });

  // ── Credential readiness ──────────────────────────────────────────────────────────────────
  const bindings = computed(() => entry.value?.agentPolicy?.secrets?.pass ?? []);
  const credentials = ref<Record<string, CredentialState>>({});
  const credentialsRead = ref<"idle" | "loading" | "read" | "failed">("idle");
  async function readCredentials() {
    const accounts = bindings.value.map((b) => b.from).filter((a): a is string => Boolean(a));
    if (accounts.length === 0) {
      credentials.value = {};
      credentialsRead.value = "read";
      return;
    }
    credentialsRead.value = "loading";
    try {
      const answer = (await bridge.secretStatus(accounts)) as Record<string, unknown>;
      credentials.value = credentialStates(accounts, answer);
      credentialsRead.value = "read";
    } catch {
      // The store could not be asked: every value is unknown, never "no value stored".
      credentials.value = credentialStates(accounts, null);
      credentialsRead.value = "failed";
    }
  }
  /** A binding's readiness: its account's state, or `unknown` for a binding with no store account. */
  function credentialOf(from: string | undefined): CredentialState {
    return from ? (credentials.value[from] ?? "unknown") : "unmanaged";
  }

  // ── The repository's committed configuration (its declared checks, test-first mode) ────────
  const committed = ref<Record<string, unknown> | null>(null);
  const committedRead = ref<"idle" | "read" | "failed">("idle");
  async function readCommitted(handle: string | null | undefined) {
    if (!handle) return;
    try {
      const file = await bridge.repositoryRead<{ value?: Record<string, unknown> }>(
        handle,
        "policyRead",
        { kind: "config" },
      );
      committed.value = file?.value ?? null;
      committedRead.value = "read";
    } catch {
      committedRead.value = "failed";
    }
  }

  // ── The engine's capabilities (cli 0.28.0+, issue #206 R3): each agent's support ────────────
  /** Support per capability id and agent; `null` when this engine cannot say (older CLI). */
  const capabilities = ref<Record<string, { agent: string; support: string }[]> | null>(null);
  async function readCapabilities() {
    const resolution = identity.value;
    if (!resolution.ok) return;
    try {
      const r = await bridge.read<{
        repositories?: {
          repository: string;
          capabilities: { id: string; agents: { agent: string; support: string }[] }[];
        }[];
      }>("capabilities", { repositoryKey: resolution.key });
      const mine = r.repositories?.find((x) => x.repository === resolution.key);
      capabilities.value = mine
        ? Object.fromEntries(mine.capabilities.map((c) => [c.id, c.agents]))
        : null;
    } catch {
      capabilities.value = null;
    }
  }

  // ── Save ──────────────────────────────────────────────────────────────────────────────────
  async function save(): Promise<boolean> {
    if (!draft.value) return false;
    const result = await store.run("save", () =>
      bridge.configSave(draft.value as unknown as Record<string, unknown>, revision.value),
    );
    if (!result) {
      if (store.lastError?.code === "config-stale")
        feedback.notify({
          key: "repository:stale",
          tone: "warn",
          title: "The configuration changed elsewhere",
          detail: "Reload it and review your changes again.",
          sticky: true,
        });
      return false;
    }
    const restartRequired = Boolean((result as { restartRequired?: boolean }).restartRequired);
    await store.loadConfig();
    lastSave.value = { restartRequired, revision: revision.value };
    feedback.notify({
      key: "repository:saved",
      tone: restartRequired ? "warn" : "ok",
      title: restartRequired ? "Saved · restart the dispatcher to use it" : "Saved",
      detail: restartRequired
        ? "The running dispatcher keeps the configuration it started with until it restarts. Jobs approved before keep what they were approved for."
        : "Future jobs use it once approved. Jobs approved before keep what they were approved for; a changed policy needs a new approval.",
    });
    reload();
    await Promise.all([readPolicy(), readCredentials(), readCapabilities()]);
    return true;
  }

  // The configuration may arrive after the screen mounts; an unsaved draft is never replaced.
  watch(saved, () => {
    if (draft.value === null || !dirty.value) reload();
  });
  // Issue #206 (found in the captures): a read before the configuration arrived saw no route and
  // no bindings; once they arrive, read again rather than keep "not configured" or "unknown".
  watch(
    () => identity.value.ok,
    (ok, was) => {
      if (ok && !was) {
        void readPolicy();
        void readCapabilities();
      }
    },
  );
  watch(
    () => bindings.value.map((b) => b.from ?? "").join(","),
    (now, before) => {
      if (now !== before) void readCredentials();
    },
  );

  return {
    key,
    saved,
    revision,
    draft,
    identity,
    entry,
    savedEntry,
    dirty,
    changes,
    widened,
    lastSave,
    reload,
    save,
    policy,
    readPolicy,
    bindings,
    credentials,
    credentialsRead,
    readCredentials,
    credentialOf,
    committed,
    committedRead,
    readCommitted,
    capabilities,
    readCapabilities,
  };
}

export type RepositoryDraft = ReturnType<typeof useRepositoryDraftState>;
const KEY: InjectionKey<RepositoryDraft> = Symbol("repository-draft");

/** Called once by the repository screen; its tabs `useRepositoryDraft()`. */
export function provideRepositoryDraft(key: Ref<string | null>): RepositoryDraft {
  const state = useRepositoryDraftState(key);
  provide(KEY, state);
  return state;
}

export function useRepositoryDraft(): RepositoryDraft {
  const state = inject(KEY, null);
  if (!state) throw new Error("useRepositoryDraft() outside a repository screen");
  return state;
}
