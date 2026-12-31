/**
 * What the host gives the server, and the repository allowlist.
 *
 * Trust boundary: the host owns credentials, the runtime that runs repository commands, the
 * state store and the principal. A caller supplies none of them: it names an allowlisted
 * repository id, and the server resolves everything else from the host and from the
 * repository's trusted configuration (its base branch, never the working tree).
 */
import { createHash } from "node:crypto";
import {
  assumedBase,
  type ComforgeConfig,
  type CredentialProvider,
  establishedBase,
  type HostPolicy,
  parseConfig,
  type RemoteAuthorizationDecision,
  type RemoteAuthorizationRequest,
  type Runtime,
  type StateStore,
} from "@comforge/cli";
import type { OperationLedger } from "@comforge/github";
import type { Principal } from "./contracts.ts";
import { ToolRefusal } from "./results.ts";

export interface RepositoryBinding {
  /** Allowlisted id callers use. */
  id: string;
  /** Absolute path of the primary checkout. Never shown to, or taken from, a caller. */
  root: string;
  /** Git common directory; defaults to `<root>/.git`. */
  commonDir?: string;
  /** GitHub identity the trusted configuration must name. */
  owner: string;
  name: string;
}

/**
 * Host-provided isolation for repository commands over a remote transport. The host
 * attests that `runtime` runs every command inside an isolation boundary it operates
 * (container, VM, dedicated worker). A flag cannot stand in for it: without a provider,
 * executing tools are neither listed nor callable over HTTP.
 */
export interface IsolationProvider {
  /** Non-secret identifier of the isolation, recorded in audit events and capabilities. */
  readonly id: string;
  runtime(binding: RepositoryBinding, principal: Principal): Runtime;
}

export interface AuditEvent {
  tool: string;
  principal: string;
  repository: string | null;
  outcome: "ok" | "refused" | "error";
  code: string | null;
  durationMs: number;
  transport: "stdio" | "http";
  /** 0.9.0: the server's tool set, or null when it lists every permitted tool. */
  toolset: string | null;
  /**
   * 0.9.0: for comforge_context with a task, the intent class it routed to ("ambiguous" or
   * "unclassified" when none); null for every other call. Never the task text.
   */
  route: string | null;
}

export interface HostServices {
  /** The runtime for read-only work and, on stdio, for repository commands. */
  runtime(binding: RepositoryBinding): Runtime;
  /** Server-owned credentials; never returned to a caller. Omit to use the configuration's source. */
  credentials?(binding: RepositoryBinding, principal: Principal): CredentialProvider | undefined;
  /** Shared initiative store; omit for the CLI's default, so the CLI and the server agree. */
  state?(binding: RepositoryBinding): StateStore | undefined;
  /** Called once per tool call, with no arguments, bodies or credentials. */
  audit?(event: AuditEvent): void;
  /**
   * Trusted host policy for the lifecycle (checkout parent, worker preparation and removal,
   * validation), per repository. Host code only: no tool input reaches it.
   */
  hostPolicy?(binding: RepositoryBinding): HostPolicy | undefined;
}

// --- knowledge (0.7.0) ---------------------------------------------------------------------------

/** The repository a knowledge source is asked for: its allowlisted id and GitHub identity. */
export interface KnowledgeRepository {
  id: string;
  owner: string;
  name: string;
}

/**
 * One repository's knowledge: an index that follows a checkout, or a bundle of one commit.
 * Structurally the `KnowledgeSource` of the optional `@comforge/knowledge` package
 * (`serviceSource`, `bundleSource`); this package does not import it.
 */
export interface KnowledgeSource {
  search(input: Record<string, unknown>): unknown;
  get(input: Record<string, unknown>): unknown;
  status(): unknown;
}

/**
 * Host code for the knowledge tools. Without it they are neither listed nor callable.
 *
 * Isolation is the host's to keep and the server's to enforce: `source` is asked for exactly
 * the repository a call names, after the principal was checked against it, and its answer is
 * never used for another repository. Return undefined for a repository that has no knowledge,
 * or that this principal may not search; the caller is told only `repository-not-served`,
 * the same as for an id that does not exist. One index, one vector store, one embedder and
 * one cache per repository: never share them across the sources this returns.
 */
export interface KnowledgeHost {
  source(repository: KnowledgeRepository, principal: Principal): KnowledgeSource | undefined;
}

// --- dispatch monitoring (0.18.0) ----------------------------------------------------------------

/**
 * One repository's dispatch view, as a developer-owned receiver stored it from the signed
 * events a local dispatcher sent out. Structurally the `RepositoryFeed` of the optional
 * `@comforge/dispatch/receiver` (`openStoreReader(...).feed(name)`); this package does not
 * import it. Every answer is read-only and describes the dispatcher's own reports.
 */
export interface DispatchFeed {
  status(): unknown;
  jobs(options: { state?: string; offset?: number; limit?: number }): unknown;
  job(jobId: string, options: { limit?: number }): unknown;
  events(options: { after?: number; limit?: number; types?: readonly string[] }): unknown;
  /**
   * Optional (mcp 0.20.0, dispatch 0.4.0): the newest events first, and the cursor a replay
   * resumes after. A feed without it is refused for `order: "newest"`, never re-sorted here.
   */
  tail?(options: { limit?: number; types?: readonly string[] }): unknown;
  /**
   * Optional (revision 2, R7): a job's newest request detail, sealed to the host's key
   * (`{ state, requestId, event }`). Without it `comforge_dispatch_intervention` is refused.
   */
  interventionDetail?(jobId: string): unknown;
  /** Changes when the feed's events or heartbeat change: what a resource subscription watches. */
  version?(): string;
}

/**
 * Host code for the dispatch monitoring tools. Without it they are neither listed nor callable.
 * As for knowledge: `feed` is asked for exactly the repository a call names, after the
 * principal was checked against it, and its answer is never used for another repository.
 * Return undefined for a repository with no feed or that this principal may not see; the
 * caller is told only `repository-not-served`.
 */
export interface DispatchHost {
  feed(repository: KnowledgeRepository, principal: Principal): DispatchFeed | undefined;
}

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Refuses an allowlist with duplicate or malformed ids, or relative paths. */
export function assertBindings(bindings: readonly RepositoryBinding[]): void {
  const seen = new Set<string>();
  for (const b of bindings) {
    if (!ID.test(b.id)) throw new Error(`repository id ${JSON.stringify(b.id)} is malformed`);
    if (seen.has(b.id)) throw new Error(`repository id ${b.id} is listed twice`);
    seen.add(b.id);
    if (!b.root.startsWith("/")) throw new Error(`repository ${b.id}: root must be absolute`);
    if (b.commonDir && !b.commonDir.startsWith("/"))
      throw new Error(`repository ${b.id}: commonDir must be absolute`);
  }
}

export function resolveBinding(
  bindings: readonly RepositoryBinding[],
  principal: Principal,
  id: string,
): RepositoryBinding {
  const binding = bindings.find((b) => b.id === id);
  const allowed = principal.repositories === "*" || principal.repositories.includes(id);
  // The same refusal whether the id is unknown or not the principal's: no allowlist probing.
  if (!binding || !allowed)
    throw new ToolRefusal("unknown-repository", `no repository ${id} for this principal`, 1, {
      repository: id,
    });
  return binding;
}

export const repositoryOf = (b: RepositoryBinding) => ({
  root: b.root,
  commonDir: b.commonDir ?? `${b.root}/.git`,
});

/** The remote's answer holds for a minute: a session that reads ten issues asks once, not ten times. */
const ANSWER_MS = 60_000;
const answers = new Map<string, { at: number; config: ComforgeConfig }>();
function askedBase(rt: Runtime, root: string): ComforgeConfig | null {
  const before = answers.get(root);
  const now = Date.now();
  if (before && now - before.at < ANSWER_MS) return before.config;
  answers.delete(root);
  const config = establishedBase(rt, root, { ask: true })?.config ?? null;
  if (config) answers.set(root, { at: now, config });
  return config;
}

/**
 * The configuration at the base branch's remote-tracking ref: what @comforge/cli trusts.
 * The working tree's copy is ignored. It must name the binding's repository.
 *
 * `credential`: a token goes where this configuration says, so it has to be established by the CLI's own
 * rule, and the remote is asked where the clone does not know its default branch. `read`: for documents and
 * local state, `main` is good enough in such a clone, as it always was.
 */
export function trustedConfig(
  rt: Runtime,
  binding: RepositoryBinding,
  use: "read" | "credential" = "read",
): ComforgeConfig {
  const refused = (
    code: "config-missing" | "config-invalid",
    message: string,
    more = {},
  ): never => {
    throw new ToolRefusal(code, message, 2, { repository: binding.id, ...more });
  };
  let config: ComforgeConfig;
  try {
    const found =
      use === "credential"
        ? askedBase(rt, binding.root)
        : (establishedBase(rt, binding.root)?.config ?? assumedBase(rt, binding.root));
    if (!found)
      return refused(
        "config-missing",
        "the default branch of the repository's remote names no trusted comforge.config.json (git remote set-head origin --auto, if this clone does not know that branch)",
      );
    config = found;
  } catch (error) {
    if (error instanceof ToolRefusal) throw error;
    return refused("config-invalid", "the trusted comforge.config.json is invalid", {
      reason: error instanceof Error ? error.message.slice(0, 500) : "invalid",
    });
  }
  if (config.repository.owner !== binding.owner || config.repository.name !== binding.name)
    throw new ToolRefusal(
      "repository-mismatch",
      "the trusted configuration names another repository",
      1,
      {
        repository: binding.id,
      },
    );
  return config;
}

// --- repositories without a checkout (0.2.0) ---------------------------------------------------

/**
 * An allowlisted repository the host serves without a local checkout: GitHub evidence reads
 * only (issue, pull request, pull requests, comments, advisory reviews, artifacts). Lifecycle,
 * state and executing tools are refused for it (`checkout-required`): they need a checkout and,
 * remotely, isolation, which loading a configuration never provides.
 */
export interface RemoteRepositoryBinding {
  id: string;
  owner: string;
  name: string;
  /**
   * sha256 (hex) of the trusted `comforge.config.json` bytes the host pins. When set, any other
   * configuration is refused (`config-mismatch`), even one committed at the base.
   */
  configSha256?: string;
}

/** The trusted configuration as the host observed it: bytes at one immutable base revision. */
export interface TrustedConfigSnapshot {
  /** Full 40-hex commit of the base branch the host trusts. */
  revision: string;
  /** The exact `comforge.config.json` text at `revision`. */
  text: string;
  /** When the host observed `revision` as the base head (ms since epoch). */
  observedAt: number;
}

/**
 * Host code for checkout-free repositories. The server never takes a configuration, revision,
 * URL or credential from a caller: the host supplies them, and the server checks the snapshot
 * against GitHub (the same bytes at that revision), its pin, its age and its repository.
 */
/** A governance write a checkout-free host is asked to approve (0.4.0). */
export type RemoteGovernanceCommand =
  | "publish-specification"
  | "publish-review"
  | "publish-comment"
  | "publish-artifacts";

/**
 * Checkout-free governed publication for one repository (0.4.0): the host's write credential,
 * durable write ledger and authorization policy. Present only where the host opts in; without it
 * the repository serves evidence reads only, as in 0.2.0.
 */
export interface RemoteGovernanceHost {
  /**
   * The write credential for one command, or undefined to refuse it. Kept apart from the read
   * credential, and per command, so a host can hold a review credential that cannot open issues.
   */
  credentials(command: RemoteGovernanceCommand): string | undefined;
  /** Durable, shared across processes and restarts (for example `sqliteOperationStore`). */
  operations: OperationLedger;
  /**
   * The host's decision for one exact write, after every protocol check passed and before
   * anything is sent: scopes, feature switches, rate limits. Never bypasses the repository's
   * own authorization: owner-grant repositories are refused without a checkout.
   */
  authorize(
    request: RemoteAuthorizationRequest,
  ): RemoteAuthorizationDecision | Promise<RemoteAuthorizationDecision>;
  /** The writer's correlation-marker namespace; default the configuration's `security.markerNamespace`. */
  markerNamespace?: string;
  /**
   * The login the credential for `command` acts as (0.4.1), or undefined to read it from GitHub.
   * Required for a GitHub App installation token, which cannot read `GET /user`.
   */
  identity?(command: RemoteGovernanceCommand): string | undefined;
  /**
   * The publications this host serves for this repository (0.6.0); undefined serves every command
   * the principal's profiles reach. A command outside the list is refused before any read or
   * authorization (`operation-not-served`), and `comforge_capabilities` lists only these.
   */
  commands?: readonly RemoteGovernanceCommand[];
}

export interface RemoteHost {
  trustedConfig(
    binding: RemoteRepositoryBinding,
  ): TrustedConfigSnapshot | Promise<TrustedConfigSnapshot>;
  /** Server-owned GitHub token for the binding; never returned to a caller. */
  credentials(binding: RemoteRepositoryBinding, principal: Principal): string | undefined;
  /**
   * 0.4.0: governed publication for this binding and principal, or undefined (reads only). Asked
   * per call, so the answer may depend on the principal's grants.
   */
  governance?(
    binding: RemoteRepositoryBinding,
    principal: Principal,
  ): RemoteGovernanceHost | undefined;
  /** Oldest snapshot accepted; default 10 minutes. */
  configMaxAgeMs?: number;
  /**
   * 0.10.0: stores verified artifact bytes the host serves as an expiring, authorized download
   * and returns its link (for files a client cannot take as image or text content). Optional: a
   * host without it answers with how to retrieve the file instead.
   */
  artifactDownload?(file: {
    repository: string;
    filename: string;
    mime: string;
    bytes: Uint8Array;
  }): Promise<{ url: string; expiresAt: string }>;
  fetchImpl?: typeof fetch;
  now?(): number;
}

const SHA40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** Refuses malformed remote bindings, and an id used by a local and a remote binding alike. */
export function assertRemoteBindings(
  remote: readonly RemoteRepositoryBinding[],
  local: readonly RepositoryBinding[],
): void {
  const seen = new Set(local.map((b) => b.id));
  for (const b of remote) {
    if (!ID.test(b.id)) throw new Error(`repository id ${JSON.stringify(b.id)} is malformed`);
    if (seen.has(b.id)) throw new Error(`repository id ${b.id} is listed twice`);
    seen.add(b.id);
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(b.owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(b.name))
      throw new Error(`repository ${b.id}: owner and name must be GitHub names`);
    if (b.configSha256 !== undefined && !HEX64.test(b.configSha256))
      throw new Error(`repository ${b.id}: configSha256 must be 64 lowercase hex characters`);
  }
}

export function resolveRemoteBinding(
  remote: readonly RemoteRepositoryBinding[],
  principal: Principal,
  id: string,
): RemoteRepositoryBinding | null {
  const binding = remote.find((b) => b.id === id);
  const allowed = principal.repositories === "*" || principal.repositories.includes(id);
  return binding && allowed ? binding : null;
}

/** The snapshot's own checks: revision shape, age, pin, parse and repository identity. */
export function checkSnapshot(
  binding: RemoteRepositoryBinding,
  snapshot: TrustedConfigSnapshot,
  now: number,
  maxAgeMs: number,
): ComforgeConfig {
  const detail = { repository: binding.id };
  if (!snapshot || typeof snapshot.text !== "string" || typeof snapshot.revision !== "string")
    throw new ToolRefusal(
      "config-missing",
      "the host supplied no trusted configuration",
      2,
      detail,
    );
  if (!SHA40.test(snapshot.revision))
    throw new ToolRefusal(
      "config-invalid",
      "the trusted revision is not a full commit SHA",
      2,
      detail,
    );
  if (
    !Number.isFinite(snapshot.observedAt) ||
    snapshot.observedAt > now + 60_000 ||
    now - snapshot.observedAt > maxAgeMs
  )
    throw new ToolRefusal("config-stale", "the trusted configuration snapshot is too old", 3, {
      ...detail,
      maxAgeMs,
    });
  if (binding.configSha256 !== undefined && sha256(snapshot.text) !== binding.configSha256)
    throw new ToolRefusal(
      "config-mismatch",
      "the trusted configuration is not the pinned one",
      2,
      detail,
    );
  let config: ComforgeConfig;
  try {
    config = parseConfig(snapshot.text, "comforge.config.json");
  } catch (error) {
    throw new ToolRefusal("config-invalid", "the trusted comforge.config.json is invalid", 2, {
      ...detail,
      reason: error instanceof Error ? error.message.slice(0, 500) : "invalid",
    });
  }
  if (config.repository.owner !== binding.owner || config.repository.name !== binding.name)
    throw new ToolRefusal(
      "repository-mismatch",
      "the trusted configuration names another repository",
      1,
      detail,
    );
  return config;
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
