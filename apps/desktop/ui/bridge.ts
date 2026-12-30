/**
 * The window's only way out: the native commands, typed. The window holds no path, no URL and
 * no credential; it names a job, a repository handle or a plan, and the native side decides.
 * Tests replace this interface with a recording fake (no privileged API is imported there).
 */
import type { EnvDiscovery } from "./permissions.ts";
import type {
  Bootstrap,
  ConfigRead,
  DoctorResult,
  EventsPage,
  PickedFile,
  Prefs,
  RepositoryHandle,
  RuntimeState,
  StatusResult,
  UpdateState,
} from "./types.ts";

export interface NativeError {
  code: string;
  message: string;
  detail: Record<string, unknown>;
}

export const isNativeError = (e: unknown): e is NativeError =>
  typeof e === "object" && e !== null && typeof (e as NativeError).code === "string";

export type Json = Record<string, unknown>;

export interface Bridge {
  bootstrap(): Promise<Bootstrap>;
  read<T = Json>(method: string, params?: Json): Promise<T>;
  runtimeState(): Promise<RuntimeState>;
  /**
   * Issue #211: from now on, `listener` hears that the dispatcher's record changed, never what
   * changed: the window then reads, with its cursor. `heartbeat`: only the sign of life was
   * written. `lost`: something may have been missed. One listener per page.
   */
  changesListen(listener: (change: Change) => void): Promise<unknown>;
  runtimeStart(): Promise<Json>;
  runtimePause(paused: boolean): Promise<Json>;
  runtimeStop(strategy: "drain" | "cancel"): Promise<Json>;
  control(action: string, params: Json): Promise<{ result: Json; exit: number }>;
  configSave(draft: Json, expectedRevision: string | null): Promise<Json>;
  repositoryPick(): Promise<RepositoryHandle>;
  repositoryOpen(key: string): Promise<RepositoryHandle>;
  /** Issue #223: the folders chosen in the picker before, newest first, that are still checkouts. */
  repositoryRecent(): Promise<RepositoryHandle[]>;
  /** Takes a folder off that list, and answers with what is left. The folder is not touched. */
  repositoryForget(handle: string): Promise<RepositoryHandle[]>;
  repositoryIdentity(handle: string): Promise<{ repository: string; repositoryId: number }>;
  repositoryRead<T = Json>(handle: string, method: string, params?: Json): Promise<T>;
  repositoryPreview(
    handle: string,
    kind: "setup" | "onboarding" | "agent" | "policy" | "packages" | "spec" | "artifacts",
    params: Json,
  ): Promise<Json>;
  /**
   * Applies a reviewed plan after a native confirmation. A specification's publication may carry
   * the owner's signed grant (owner-grants mode); the engine verifies it.
   */
  repositoryApply(planId: string, digest: string, envelope?: Json): Promise<Json>;
  /** The native file picker: handles, names and sizes of the files chosen; refusals by reason. */
  artifactPick(): Promise<{ files: PickedFile[]; refused: { code: string; message: string }[] }>;
  repositoryRebuildKnowledge(handle: string): Promise<Json>;
  /**
   * Issue #208: fetches one artifact into the application's private directory, verified by the
   * published CLI and by the native side, and answers with a token for it. `request` names the
   * transfer for `artifactCancel`. The window never learns or names a path.
   */
  artifactFetch(
    handle: string,
    target: "issue" | "pull",
    number: number,
    id: string,
    request: string,
  ): Promise<{ token: string; bytes: number; sha256: string }>;
  /** At most 1 MiB of a fetched file from `offset`, as raw bytes; empty at its end. */
  artifactRead(token: string, offset: number): Promise<ArrayBuffer>;
  artifactCancel(request: string): Promise<unknown>;
  artifactRelease(token: string): Promise<unknown>;
  /** Saves a fetched file where the person chooses in the native dialog, its digest checked again. */
  artifactSave(
    token: string,
    filename: string,
  ): Promise<{ saved: boolean; bytes: number; sha256: string }>;
  /**
   * Issue #216: starts an audit planned in this session, in a process of its own, and answers at
   * once. With an agent, the native side asks first, in the engine's words.
   */
  auditStart(handle: string, planId: string): Promise<{ started: boolean }>;
  /** The audit this application runs now, or how the last one ended. */
  auditState(): Promise<AuditProcess>;
  auditCancel(handle: string, runId: string): Promise<Json>;
  /** Saves a job's handoff (facts and text, without local paths) where the person chooses. */
  handoffSave(jobId: string, client: string): Promise<{ saved: boolean; bytes: number }>;
  secretSet(repositoryKey: string, name: string): Promise<{ account: string }>;
  /**
   * Each bound account's state in the credential store (issue #206): never a value. A 0.1.5
   * shell answered a boolean per account; `credentialStates` reads both.
   */
  secretStatus(
    accounts: string[],
  ): Promise<Record<string, "present" | "absent" | "unreadable" | "unmanaged" | boolean>>;
  secretDelete(account: string): Promise<Json>;
  /** The repository's standard development `.env` files: names and statuses, never a value. */
  envDiscover(repositoryKey: string): Promise<EnvDiscovery>;
  /**
   * Moves the named values of one or more discovered files into the credential store, after one
   * native confirmation: all or nothing, or an `env-import-partial` error naming what is unknown.
   */
  envImport(
    repositoryKey: string,
    selections: { handle: string; names: string[] }[],
  ): Promise<{
    files: string[];
    stored: { name: string; file: string; account: string; replaced: boolean }[];
  }>;
  openLink(
    kind: "issue" | "pull" | "docs" | "github-device",
    repository: string,
    number: number,
  ): Promise<Json>;
  notifyAttention(jobId: string, category: string): Promise<Json>;
  /** A test notification, whatever the categories say. */
  notifyTest(): Promise<{ sent: boolean }>;
  prefsSave(prefs: Prefs): Promise<Prefs>;
  githubIdentity(): Promise<{ connected: boolean; login?: string; remedy?: string }>;
  /** The GitHub CLI's own browser sign-in: its one-time code; the token never comes here. */
  githubSignIn(): Promise<SignInState>;
  githubSignInState(): Promise<SignInState>;
  /** An issue's title from GitHub, for display (untrusted text), or null when unavailable. */
  issueTitle(repository: string, number: number): Promise<{ title: string | null }>;
  /** An event target's signing secret, typed into a native prompt and kept in the OS store. */
  webhookSecretSet(target: string): Promise<{ account: string }>;
  exportDiagnostics(): Promise<Json>;
  /**
   * Updates. No parameter anywhere: the window never names a feed, a file or a version. The native
   * side verifies every package against the key built into the application before it installs it.
   */
  updateState(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  /** Starts the download of the offered update; progress arrives through `updateState`. */
  updateDownload(): Promise<UpdateState>;
  /** Asks in a native dialog, installs, and restarts. Refused while the dispatcher runs. */
  updateInstall(): Promise<Json>;
}

export type Change = "record" | "heartbeat" | "lost";

export interface AuditProcess {
  state: "idle" | "running" | "ended";
  planId?: string;
  handle?: string;
  run?: { runId: string; state: string } | null;
  problem?: NativeError | null;
}

export type SignInState = {
  state: "none" | "waiting" | "done" | "failed";
  code?: string;
  remedy?: string;
};

type Invoke = (command: string, args?: Json) => Promise<unknown>;
/** Makes the argument through which the native side calls back; Tauri's `Channel`. */
type Listen = (listener: (message: unknown) => void) => unknown;

/** The bridge over Tauri's `invoke`. Every command name here is in the native allowlist. */
export function nativeBridge(invoke: Invoke, listen: Listen): Bridge {
  const call = <T>(command: string, args?: Json) => invoke(command, args) as Promise<T>;
  return {
    bootstrap: () => call("bootstrap"),
    read: (method, params = {}) => call("engine_read", { method, params }),
    runtimeState: () => call("runtime_state"),
    changesListen: (listener) =>
      call("changes_listen", {
        onChange: listen((m) => listener(m === "heartbeat" || m === "lost" ? m : "record")),
      }),
    runtimeStart: () => call("runtime_start"),
    runtimePause: (paused) => call("runtime_pause", { paused }),
    runtimeStop: (strategy) => call("runtime_stop", { strategy }),
    control: (action, params) => call("control_submit", { action, params }),
    configSave: (draft, expectedRevision) => call("config_save", { draft, expectedRevision }),
    repositoryPick: () => call("repository_pick"),
    repositoryOpen: (key) => call("repository_open", { key }),
    repositoryRecent: () => call("repository_recent"),
    repositoryForget: (handle) => call("repository_forget", { handle }),
    repositoryIdentity: (handle) => call("repository_identity", { handle }),
    repositoryRead: (handle, method, params = {}) =>
      call("repository_read", { handle, method, params }),
    repositoryPreview: (handle, kind, params) =>
      call("repository_preview", { handle, kind, params }),
    repositoryApply: (planId, digest, envelope) =>
      call("repository_apply", { planId, digest, envelope: envelope ?? null }),
    artifactPick: () => call("artifact_pick"),
    repositoryRebuildKnowledge: (handle) => call("repository_rebuild_knowledge", { handle }),
    artifactFetch: (handle, target, number, id, request) =>
      call("artifact_fetch", { handle, target, number, id, request }),
    artifactRead: (token, offset) => call("artifact_read", { token, offset }),
    artifactCancel: (request) => call("artifact_cancel", { request }),
    artifactRelease: (token) => call("artifact_release", { token }),
    artifactSave: (token, filename) => call("artifact_save", { token, filename }),
    auditStart: (handle, planId) => call("audit_start", { handle, planId }),
    auditState: () => call("audit_state"),
    auditCancel: (handle, runId) => call("audit_cancel", { handle, runId }),
    handoffSave: (jobId, client) => call("handoff_save", { jobId, client }),
    secretSet: (repositoryKey, name) => call("secret_set", { repositoryKey, name }),
    secretStatus: (accounts) => call("secret_status", { accounts }),
    secretDelete: (account) => call("secret_delete", { account }),
    envDiscover: (repositoryKey) => call("env_discover", { repositoryKey }),
    envImport: (repositoryKey, selections) => call("env_import", { repositoryKey, selections }),
    openLink: (kind, repository, number) => call("open_link", { kind, repository, number }),
    notifyAttention: (jobId, category) => call("notify_attention", { jobId, category }),
    notifyTest: () => call("notify_test"),
    prefsSave: (prefs) => call("prefs_save", { prefs }),
    githubIdentity: () => call("github_identity"),
    githubSignIn: () => call("github_sign_in"),
    githubSignInState: () => call("github_sign_in_state"),
    issueTitle: (repository, number) => call("issue_title", { repository, number }),
    webhookSecretSet: (target) => call("webhook_secret_set", { target }),
    exportDiagnostics: () => call("export_diagnostics"),
    updateState: () => call("update_state"),
    updateCheck: () => call("update_check"),
    updateDownload: () => call("update_download"),
    updateInstall: () => call("update_install"),
  };
}

export type { ConfigRead, DoctorResult, EventsPage, StatusResult };
