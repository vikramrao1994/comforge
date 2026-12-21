/**
 * 0.19.0: remote dispatch control, composed by a host. An owner approves one exact job (or one
 * exact cancel, revoke or retry of it) through the host's own control plane; the host signs it
 * through a signing port it owns and publishes it as a marked comment on the job's
 * specification issue; the owner's local dispatcher finds it on its own outbound poll, verifies
 * it against the keys its owner pinned, and acts. Nothing here reaches the dispatcher.
 *
 * What this module is not: a signer (it never sees a private key), an approval (the host's
 * `approve` decides, outside any model's reach, and must name an approver who is not the
 * requester), a mutation tool (none is registered: a host that wants one exposes `submit`
 * behind its own authenticated route), or proof that anything ran. Each answer names its stage
 * exactly; whether the dispatcher accepted it, and whether an agent was launched, is only ever
 * what the dispatcher later reports through its signed events.
 *
 * `@comforge/dispatch/control` is loaded by `dispatchStore.ts` (the one module that loads the
 * optional package), through a specifier no bundler follows; without it, there is no control.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { GitHubWriter, WriteOutcome } from "@comforge/github";
import { z } from "zod";
import type { Principal } from "./contracts.ts";
import { loadDispatchModule } from "./dispatchStore.ts";
import type { KnowledgeRepository } from "./host.ts";

/** The control actions: an execution authorization, and the three commands on one job. */
export const DISPATCH_CONTROL_ACTIONS = ["authorize", "cancel", "revoke", "retry"] as const;
export type DispatchControlAction = (typeof DISPATCH_CONTROL_ACTIONS)[number];

/** The profile a principal needs to ask for a control action (inspection needs none). */
export const DISPATCH_CONTROL_PROFILE = "publisher" as const;

interface TrustedKey {
  keyId: string;
  publicKeyPem: string;
}

/**
 * A repository this host serves control for: its allowlisted id (what callers name), its GitHub
 * name and its numeric id. Both identities go into what the owner signs; a caller supplies none.
 */
export interface ControlRepository extends KnowledgeRepository {
  repositoryId: number;
}

/** A signer the host owns (`SigningPort` of `@comforge/dispatch/control`): the key never leaves it. */
export interface DispatchSigner {
  readonly keyId: string;
  /** The signer's public key: checked against the signature before anything is published. */
  readonly publicKeyPem: string;
  sign(bytes: Uint8Array): Promise<Uint8Array>;
}

/** What the host's owner is asked to approve: the exact payload and its digest, and who asked. */
export interface ApprovalRequest {
  repository: ControlRepository;
  /** The authenticated principal that asked (a person's session, or a model acting for one). */
  requestedBy: Principal;
  action: DispatchControlAction;
  /** The issue the signed comment is published on. */
  issue: number;
  /** The unsigned authorization or command, exactly as it will be signed. */
  payload: Record<string, unknown>;
  /** SHA-256 of the exact bytes that will be signed. */
  payloadDigest: string;
}

/**
 * The host's side. Every hook is host code: no tool input reaches it except as the typed,
 * validated request it is handed. A hook that throws is a typed refusal, never a raw error.
 */
export interface DispatchControlHost {
  /** The repositories served: a call naming any other id is refused. */
  repositories: readonly ControlRepository[];
  /**
   * Per call, for every call (and again after an approval): may this principal ask for this
   * action on this repository? Tool visibility is never the check. Return false to refuse.
   */
  admit(input: {
    repository: ControlRepository;
    principal: Principal;
    action: DispatchControlAction | "inspect";
  }): boolean | Promise<boolean>;
  /**
   * The owner's explicit approval, through the host's own channel (a confirmation on the
   * owner's device, a signed-in session that is not the requester's). It returns the digest it
   * approved and who approved it; an approver who is the requester is refused. A model's tool
   * call can never answer it.
   */
  approve(
    request: ApprovalRequest,
  ): Promise<
    | { approved: true; payloadDigest: string; approvedBy: string }
    | { approved: false; reason: string }
  >;
  /** The signer for this repository, or null when there is none (nothing is signed). */
  signer(repository: ControlRepository): DispatchSigner | null | Promise<DispatchSigner | null>;
  /**
   * The keys the repository's dispatcher accepts: its `signers.keys` minus its `revokedKeys`
   * (and its owner-grant keys only if it sets `lifecycleKeys`). A signature they do not verify is
   * never published. This is the host's copy: keep it in step with the dispatcher's.
   */
  pinnedKeys(repository: ControlRepository): readonly TrustedKey[] | Promise<readonly TrustedKey[]>;
  /**
   * The host's `@comforge/github` writer for this repository, with `issues:comment` and the
   * host's own authorization of each exact descriptor: the existing idempotent publication
   * machinery (operation ledger, reconciliation of an uncertain write), never a raw comment.
   */
  writer(repository: ControlRepository): GitHubWriter | Promise<GitHubWriter>;
  /** Comment bodies of an issue, read through the host's credential (for `inspect`). */
  comments(
    repository: ControlRepository,
    issue: number,
  ): Promise<readonly { commentId: number; body: string }[]>;
  /**
   * Optional (0.20.0): the host's own durable storage for prepared requests, so an approval
   * survives a restart. Without it, control is ephemeral: a prepared request lives in this
   * process only and is lost when it stops, which is the default and stays safe.
   */
  prepared?(repository: ControlRepository): PreparedStore | null | Promise<PreparedStore | null>;
  /** Optional clock (tests). */
  now?(): number;
}

const Id = z.string().uuid();
const JobId = z.string().regex(/^job-[0-9a-f]{32}$/);
const Positive = z.number().int().positive().max(1_000_000_000);

/**
 * What a caller may ask for: identifiers and bounded choices, never a key, a path, a URL, a
 * repository identity (the host's binding gives it) or free text that lands in the comment.
 */
export const DispatchControlRequestSchema = z.union([
  z
    .object({
      action: z.literal("authorize"),
      issue: Positive,
      jobId: JobId,
      ticket: z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,79}$/),
      specDigest: z.string().regex(/^[0-9a-f]{64}$/),
      kind: z.enum(["initial", "revision"]),
      revision: z
        .object({
          pullRequest: Positive,
          reviewedHead: z.string().regex(/^[0-9a-f]{40}$/),
          reviewDigest: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .strict()
        .optional(),
      agents: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/))
        .min(1)
        .max(8),
      maxLaunches: z.number().int().min(1).max(3),
      delivery: z.enum(["none", "draft", "ready"]),
      hours: z.number().int().min(1).max(168).default(24),
      inputs: z.array(z.record(z.string(), z.unknown())).max(16).optional(),
      /**
       * 0.21.0 (issue #178): the repository's secret scope the owner approves, as the dispatcher
       * reports it for the job (`secrets.scope` and `secrets.names`): names and a digest, never a
       * value. Signed into the authorization, so the owner sees exactly which credentials it lets
       * the agent have. The dispatcher refuses a grant that does not name its current scope.
       */
      secrets: z
        .object({
          scope: z.string().regex(/^[0-9a-f]{64}$/),
          names: z
            .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
            .min(1)
            .max(16),
          /** Issue #178 revision: the names the dispatcher's verification is given too. */
          verify: z
            .array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/))
            .max(16)
            .optional(),
        })
        .strict()
        .optional(),
      /**
       * 0.22.0 (issue #198): the effective agent policy the owner approves, per agent, by digest,
       * as the dispatcher reports it for the job (`policy`). Signed into the authorization; the
       * dispatcher (0.7.0) refuses a grant that names none (`policy-unbound`) or another one
       * (`policy-changed`).
       */
      policy: z
        .record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), z.string().regex(/^[0-9a-f]{64}$/))
        .optional(),
      /**
       * 0.22.1 (issue #206 R2): the grant the dispatcher itself derived for this job (`payload`
       * of `comforge dispatch prepare JOB`), signed unchanged instead of one built here. It must
       * bind exactly the job asked for, and carry each agent's policy digest; its nonce, id and
       * expiry are the dispatcher's. The other fields of the request must agree with it.
       */
      prepared: z.record(z.string(), z.unknown()).optional(),
      /**
       * 0.22.0 (issue #198, second revision): a bounded follow-up budget for the pull request an
       * initial job delivers (CI corrections, trusted review revisions), signed into the grant.
       * The dispatcher (0.7.0) authorizes each later round from it and never beyond it.
       */
      followUp: z
        .object({
          ci: z.boolean(),
          reviews: z.boolean(),
          rounds: z.number().int().min(1).max(5),
          launches: z.number().int().min(1).max(10),
          expiresAt: z.string().datetime(),
          reviewers: z
            .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/))
            .max(8)
            .optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.enum(["cancel", "revoke", "retry"]),
      /** The job's specification issue: signed into the command, and where it is published. */
      issue: Positive,
      jobId: JobId,
      authorizationId: Id,
      hours: z.number().int().min(1).max(24).default(24),
    })
    .strict(),
]);
export type DispatchControlRequest = z.input<typeof DispatchControlRequestSchema>;

/**
 * The stages a control request goes through. None of them is "launched".
 * `prepared`: validated and pending the owner's approval, in this process (and, when the host
 * stores it, durably).
 * `restored`: a record the host persisted, read back and verified; still pending approval.
 * `expired`: the preparation outlived its own expiry. Never refreshed: prepare again.
 * `stale`: a persisted record this build will not read as the request it claims to be — another
 * schema or version, a digest that does not match its bytes, a payload that does not hash to the
 * digest the record states, or another repository, issue or principal.
 * `claimed`: another process (or another host) holds this prepared request. Not submitted again.
 * `published`: written, and a fresh read showed exactly what was authorized.
 * `publication-unverified`: written, but the read-back differed or was unavailable.
 * `publication-uncertain`: the write may or may not have happened: `reconcile` it, never
 * submit again blind.
 */
export type DispatchControlStage =
  | "prepared"
  | "restored"
  | "refused"
  | "approval-denied"
  | "expired"
  | "stale"
  | "claimed"
  | "published"
  | "publication-unverified"
  | "publication-uncertain";

export interface DispatchControlResult {
  stage: DispatchControlStage;
  action: DispatchControlAction;
  /** The binding id the call named. */
  repository: string;
  jobId: string;
  /** The issue the comment is (to be) published on. */
  issue: number | null;
  /** The authorization's or command's id. */
  id: string | null;
  /** SHA-256 of the exact bytes that are (to be) signed: what the owner approves. */
  payloadDigest: string | null;
  /** Present once prepared: what `submit` takes back, unchanged. */
  payload?: Record<string, unknown>;
  /**
   * Present once prepared, and again once restored: the portable record of this exact request and
   * the digest of its bytes. A host that persists the pair may read it back after a restart and
   * hand it to `submit`; a host that does not may ignore it and keep passing `payload` instead.
   * It carries no approval, no signature and no credential.
   */
  prepared?: {
    /** The durable identity of this preparation: one record, one approval, one submit. */
    requestId: string;
    record: Record<string, unknown>;
    recordDigest: string;
    /** When the preparation stops being submittable, for the host's own retention. */
    expiresAt: string;
    /** Whether the host's own store holds it; false when control is in-process only. */
    stored: boolean;
  };
  reason?: string;
  /** For an invalid request: the failing fields, as `path: message`. */
  issues?: string[];
  /** The published comment and its idempotency key, once a write was attempted. */
  publication?: { operationId: string; commentId: number | null; replayed: boolean };
  /** Always: this service never observes the dispatcher. Read its events for acceptance. */
  dispatcher: "not-observed";
}

/** A prepared request exactly as a host stored it, read back after a restart. */
export interface StoredPreparedRequest {
  /** The record's bytes as JSON. Untrusted on the way back in: verified before anything uses it. */
  record: Record<string, unknown>;
  /** The digest the host stored beside it, checked against the record's own bytes. */
  recordDigest: string;
}

/**
 * Durable storage for prepared requests, owned by the host (0.20.0). Optional: without it a
 * prepared request lives in this process only, exactly as before, and a restart loses every
 * pending approval. With it, the host may read a record back after a restart and submit it
 * through the same admission, approval, signing and publication path as a request prepared in the
 * same process — no second copy of those rules, and nothing here signs or approves anything.
 *
 * What the library guarantees: a record is validated as untrusted input every time it is read
 * (schema and version, its own digest, the payload's digest re-derived from the payload, the
 * record and payload agreeing about repository, issue, job and revision, and the expiry), the
 * exact approved bytes are preserved, and nothing is renewed, re-identified or implicitly signed.
 *
 * What the host must guarantee, because no library can:
 *
 *   - **Authenticity**: records live where only the host writes them (its own authenticated row,
 *     its own trusted store). A record that arrived in a request body is not a prepared request;
 *     its digest says only that its own bytes are self-consistent.
 *   - **Durable compare-and-set**: `claim` is a transaction. It returns true at most once per
 *     record, across processes and across hosts; a false answer means something else holds it.
 *     This is the only thing standing between two hosts and publishing one authorization twice.
 *   - **Retention**: `forget` a record once it is published, refused or expired.
 *   - **No secrets**: a record holds none, and none may be added. It is written to disk.
 *
 * No exactly-once claim is made about anything outside the store: a publication whose answer was
 * lost is settled by `reconcile`, which reads GitHub, and never by submitting again.
 */
export interface PreparedStore {
  /** Writes one record durably before `prepare` answers. A throw is a typed refusal. */
  put(entry: {
    requestId: string;
    recordDigest: string;
    /** When the record stops being submittable, for the host's own retention. */
    expiresAt: string;
    record: Record<string, unknown>;
  }): Promise<void>;
  /** Reads one back by its request id, or null when the host holds none. */
  get(requestId: string): Promise<StoredPreparedRequest | null>;
  /** Durable compare-and-set: true exactly once per record, false when something else has it. */
  claim(requestId: string): Promise<boolean>;
  /** Drops a record the host no longer needs. */
  forget(requestId: string): Promise<void>;
}

export interface ControlModule {
  prepareAuthorization(value: unknown): {
    authorization: Record<string, unknown>;
    payloadDigest: string;
  };
  prepareCommand(value: unknown): { command: Record<string, unknown>; payloadDigest: string };
  exportPrepared(input: {
    requestId: string;
    action: DispatchControlAction;
    payload: Record<string, unknown>;
    requestedBy: { principal: string; binding: string; profiles: readonly string[] };
    preparedAt: string;
    expiresAt: string;
  }): { record: Record<string, unknown>; recordDigest: string };
  restorePrepared(
    raw: unknown,
    options: {
      now: Date;
      recordDigest?: string;
      expect?: {
        repository?: string;
        repositoryId?: number;
        binding?: string;
        principal?: string;
        requestId?: string;
        issue?: number;
      };
    },
  ):
    | {
        ok: true;
        record: {
          requestId: string;
          action: DispatchControlAction;
          repository: string;
          repositoryId: number;
          issue: number;
          jobId: string;
          payloadId: string;
          payload: Record<string, unknown>;
          expiresAt: string;
        };
        payloadDigest: string;
        recordDigest: string;
      }
    | { ok: false; reason: string; message: string };
  signThrough(value: unknown, port: unknown, publicKeyPem: string): Promise<unknown>;
  controlComment(envelope: unknown): { body: string; operationId: string };
  validateEnvelope(
    raw: unknown,
    trusted: readonly TrustedKey[],
    now: Date,
  ):
    | {
        ok: true;
        type: string;
        id: string;
        keyId: string;
        envelopeDigest: string;
        payloadDigest: string;
      }
    | { ok: false; reason: string; message: string };
  envelopesInComment(body: string): unknown[];
  commandsInComment(body: string): unknown[];
  envelopeDigestOf(envelope: unknown): string;
  SCHEMAS: { authorization: string; command: string };
}

const REQUIRED: readonly (keyof ControlModule)[] = [
  "prepareAuthorization",
  "prepareCommand",
  "exportPrepared",
  "restorePrepared",
  "signThrough",
  "controlComment",
  "validateEnvelope",
  "envelopesInComment",
  "commandsInComment",
  "envelopeDigestOf",
  "SCHEMAS",
];

/** How long a prepared payload may be submitted: an approval is a person's, in minutes. */
const PREPARED_TTL_MS = 60 * 60 * 1000;

const STAGE: Record<WriteOutcome["status"], DispatchControlStage> = {
  verified: "published",
  accepted: "publication-unverified",
  indeterminate: "publication-uncertain",
};

/**
 * The control service a host composes, or null when `@comforge/dispatch` (0.3.0 or later) is
 * not installed. A broken install of it throws.
 */
export async function createDispatchControl(host: DispatchControlHost) {
  const mod = await loadDispatchModule<ControlModule>("control");
  if (!mod) return null;
  const missing = REQUIRED.filter((k) => mod[k] === undefined);
  if (missing.length > 0)
    throw new Error(
      `@comforge/dispatch/control does not provide ${missing.join(", ")}: install the version @comforge/mcp peers`,
    );
  const m = mod;
  const now = () => host.now?.() ?? Date.now();
  const full = (r: ControlRepository) => `${r.owner}/${r.name}`;
  /** What `prepare` issued: `submit` takes back only these, unchanged, from the same principal. */
  const issued = new Map<
    string,
    { principal: string; repository: string; issue: number; until: number }
  >();

  const base = (
    repository: string,
    action: DispatchControlAction,
    jobId: string,
    issue: number | null,
  ): DispatchControlResult => ({
    stage: "refused",
    action,
    repository,
    jobId,
    issue,
    id: null,
    payloadDigest: null,
    dispatcher: "not-observed",
  });

  /** A host hook that throws is a typed refusal: its message (it may name a path) never leaves. */
  async function hook<T>(
    run: () => T | Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    try {
      return { ok: true, value: await run() };
    } catch {
      return { ok: false };
    }
  }

  function binding(id: string): ControlRepository | null {
    return host.repositories.find((r) => r.id === id) ?? null;
  }

  async function admitted(
    repository: ControlRepository,
    principal: Principal,
    action: DispatchControlAction | "inspect",
  ): Promise<boolean> {
    const served = principal.repositories === "*" || principal.repositories.includes(repository.id);
    if (!served) return false;
    if (action !== "inspect" && !principal.profiles.includes(DISPATCH_CONTROL_PROFILE))
      return false;
    const r = await hook(() => host.admit({ repository, principal, action }));
    return r.ok && r.value === true;
  }

  const digestOf = (payload: Record<string, unknown>) => {
    const isCommand = payload.schema === m.SCHEMAS.command;
    const payloadDigest = isCommand
      ? m.prepareCommand(payload).payloadDigest
      : m.prepareAuthorization(payload).payloadDigest;
    return {
      payloadDigest,
      id: String(isCommand ? payload.commandId : payload.authorizationId),
      action: (isCommand ? payload.action : "authorize") as DispatchControlAction,
      jobId: String(payload.jobId ?? ""),
      issue: typeof payload.issue === "number" ? payload.issue : null,
    };
  };

  const refusalOf = (error: unknown) => {
    const e = error as { reason?: unknown; detail?: { issues?: unknown } };
    return {
      reason: typeof e.reason === "string" ? e.reason : "invalid-request",
      ...(Array.isArray(e.detail?.issues) ? { issues: e.detail.issues.map(String) } : {}),
    };
  };

  const commentIdOf = (out: WriteOutcome): number | null =>
    out.resource && "id" in out.resource && typeof out.resource.id === "number"
      ? out.resource.id
      : null;

  async function publish(
    repository: ControlRepository,
    issue: number,
    envelope: unknown,
    result: DispatchControlResult,
  ): Promise<DispatchControlResult> {
    // The comment is exactly the envelope and fixed text: nothing a caller wrote.
    const { body, operationId } = m.controlComment(envelope);
    const opId = `dispatch-control:${operationId}`;
    const w = await hook(() => host.writer(repository));
    if (!w.ok) return { ...result, stage: "refused", reason: "host-writer-unavailable" };
    try {
      const out = await w.value.execute({
        kind: "issue.comment",
        operationId: opId,
        issueNumber: issue,
        body,
      });
      return {
        ...result,
        stage: STAGE[out.status],
        publication: { operationId: opId, commentId: commentIdOf(out), replayed: out.replayed },
      };
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      return {
        ...result,
        stage: "refused",
        reason: typeof code === "string" ? code : "publication-refused",
        publication: { operationId: opId, commentId: null, replayed: false },
      };
    }
  }

  /**
   * How a restore refusal reads to a caller. Closed: a reason this build does not know is
   * `refused`, never quietly treated as submittable.
   */
  const PREPARED_STAGE: Readonly<Record<string, DispatchControlStage>> = {
    "prepared-expired": "expired",
    "prepared-malformed": "stale",
    "prepared-unsupported": "stale",
    "prepared-digest-mismatch": "stale",
    "prepared-payload-mismatch": "stale",
    "prepared-mismatch": "stale",
  };

  type Restored = Extract<ReturnType<ControlModule["restorePrepared"]>, { ok: true }>;

  /**
   * Finds and verifies one persisted prepared request: from the host's store by request id, or
   * the pair a host already holds. Every path validates the record as untrusted input and binds
   * it to this repository, this binding and this principal. Reads only.
   */
  async function readPrepared(
    principal: Principal,
    repository: ControlRepository,
    input: { requestId?: unknown; record?: unknown; recordDigest?: unknown },
  ): Promise<
    | { record: Record<string, unknown>; restored: Restored; stored: boolean }
    | { stage: DispatchControlStage; reason: string }
  > {
    if (!(await admitted(repository, principal, "inspect")))
      return { stage: "refused", reason: "not-admitted" };
    const store = await hook(() => host.prepared?.(repository) ?? null);
    if (!store.ok) return { stage: "refused", reason: "host-store-unavailable" };
    let raw: unknown = input.record;
    let recordDigest = typeof input.recordDigest === "string" ? input.recordDigest : undefined;
    let stored = false;
    // Whose bytes win. A host that keeps a store is the authority on what it prepared: a record
    // is always read back from it, by its own request id, even when the caller also handed one in,
    // so a record the host never prepared cannot be submitted at all. Only a host without a store
    // is answered from the record it passes, and there it is the host's own copy by construction.
    const named =
      typeof input.requestId === "string"
        ? input.requestId
        : raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as { requestId?: unknown }).requestId
          : undefined;
    if (store.value) {
      if (typeof named !== "string" || !Id.safeParse(named).success)
        return { stage: "refused", reason: "invalid-request" };
      const held = await hook(() => (store.value as PreparedStore).get(named));
      if (!held.ok) return { stage: "refused", reason: "host-store-unavailable" };
      if (!held.value) return { stage: "refused", reason: "not-prepared" };
      raw = held.value.record;
      recordDigest = held.value.recordDigest;
      stored = true;
    } else if (typeof input.requestId === "string")
      return { stage: "refused", reason: "no-prepared-store" };
    else if (raw === undefined) return { stage: "refused", reason: "invalid-request" };
    const restored = m.restorePrepared(raw, {
      now: new Date(now()),
      ...(recordDigest === undefined ? {} : { recordDigest }),
      // The record must already be this repository's, this binding's and this principal's: a
      // record of another is refused, never rebound to the caller that handed it in.
      expect: {
        repository: full(repository),
        repositoryId: repository.repositoryId,
        binding: repository.id,
        principal: principal.id,
      },
    });
    if (!restored.ok)
      return { stage: PREPARED_STAGE[restored.reason] ?? "refused", reason: restored.reason };
    return { record: raw as Record<string, unknown>, restored, stored };
  }

  return {
    /**
     * Step 1: validate a request and return the exact payload and its digest, to show the
     * owner. Signs nothing, publishes nothing. The payload is remembered for an hour, for this
     * principal only: `submit` accepts nothing else.
     */
    async prepare(
      principal: Principal,
      repositoryId: string,
      input: unknown,
    ): Promise<DispatchControlResult> {
      const raw = (input ?? {}) as { action?: unknown; jobId?: unknown; issue?: unknown };
      const action = (
        typeof raw.action === "string" &&
        (DISPATCH_CONTROL_ACTIONS as readonly string[]).includes(raw.action)
          ? raw.action
          : "authorize"
      ) as DispatchControlAction;
      const asked = base(
        repositoryId,
        action,
        typeof raw.jobId === "string" ? raw.jobId : "",
        typeof raw.issue === "number" ? raw.issue : null,
      );
      const repository = binding(repositoryId);
      if (!repository) return { ...asked, reason: "repository-not-served" };
      const parsed = DispatchControlRequestSchema.safeParse(input);
      if (!parsed.success)
        return {
          ...asked,
          reason: "invalid-request",
          issues: parsed.error.issues
            .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
            .slice(0, 8),
        };
      const r = parsed.data as Record<string, unknown>;
      if (!(await admitted(repository, principal, r.action as DispatchControlAction)))
        return { ...asked, reason: "not-admitted" };
      const at = now();
      const common = {
        nonce: randomBytes(16).toString("hex"),
        repository: full(repository),
        repositoryId: repository.repositoryId,
        issue: r.issue,
        jobId: r.jobId,
        issuedAt: new Date(at).toISOString(),
        expiresAt: new Date(at + Number(r.hours) * 3_600_000).toISOString(),
      };
      let payload: Record<string, unknown>;
      let payloadDigest: string;
      try {
        if (r.action === "authorize" && r.prepared) {
          // The dispatcher's own derivation: validated, bound to exactly this request, signed as is.
          const p = m.prepareAuthorization(r.prepared);
          const a = p.authorization as Record<string, unknown>;
          const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
          const mismatch = [
            ["repositoryId", repository.repositoryId],
            ["issue", r.issue],
            ["jobId", r.jobId],
            ["ticket", r.ticket],
            ["specDigest", r.specDigest],
            ["kind", r.kind],
            ["agents", r.agents],
          ]
            .filter(([k, v]) => !same(a[k as string], v))
            .map(([k]) => k);
          const policy = a.policy as Record<string, string> | undefined;
          if (!policy || (r.agents as string[]).some((id) => !policy[id]))
            return {
              ...asked,
              reason: "invalid-request",
              issues: ["prepared: it binds no policy digest for every agent it names"],
            };
          if (mismatch.length > 0)
            return {
              ...asked,
              reason: "invalid-request",
              issues: mismatch.map((k) => `prepared.${k}: not the job this request names`),
            };
          payload = p.authorization;
          payloadDigest = p.payloadDigest;
        } else if (r.action === "authorize") {
          const p = m.prepareAuthorization({
            schema: m.SCHEMAS.authorization,
            authorizationId: randomUUID(),
            ...common,
            ticket: r.ticket,
            specDigest: r.specDigest,
            kind: r.kind,
            ...(r.revision ? { revision: r.revision } : {}),
            agents: r.agents,
            maxLaunches: r.maxLaunches,
            delivery: r.delivery,
            ...(r.inputs ? { inputs: r.inputs } : {}),
            ...(r.secrets ? { secrets: r.secrets } : {}),
            ...(r.policy ? { policy: r.policy } : {}),
            ...(r.followUp ? { followUp: r.followUp } : {}),
          });
          payload = p.authorization;
          payloadDigest = p.payloadDigest;
        } else {
          const p = m.prepareCommand({
            schema: m.SCHEMAS.command,
            commandId: randomUUID(),
            ...common,
            action: r.action,
            authorizationId: r.authorizationId,
          });
          payload = p.command;
          payloadDigest = p.payloadDigest;
        }
      } catch (error) {
        return { ...asked, ...refusalOf(error) };
      }
      const until = Math.min(at + PREPARED_TTL_MS, Date.parse(String(payload.expiresAt)));
      for (const [k, v] of issued) if (v.until <= at) issued.delete(k);
      issued.set(payloadDigest, {
        principal: principal.id,
        repository: repository.id,
        issue: Number(r.issue),
        until,
      });

      // The portable record of this exact request: the same payload, the same digest, plus the
      // requester, the admission context and a durable request identity. It is built whether or
      // not the host stores anything, so a host can adopt durability without changing `prepare`.
      const requestId = randomUUID();
      let exported: { record: Record<string, unknown>; recordDigest: string };
      try {
        exported = m.exportPrepared({
          requestId,
          action: r.action as DispatchControlAction,
          payload,
          requestedBy: {
            principal: principal.id,
            binding: repository.id,
            profiles: principal.profiles,
          },
          preparedAt: new Date(at).toISOString(),
          expiresAt: new Date(until).toISOString(),
        });
      } catch (error) {
        return { ...asked, ...refusalOf(error) };
      }
      const store = await hook(() => host.prepared?.(repository) ?? null);
      if (!store.ok) return { ...asked, reason: "host-store-unavailable" };
      let stored = false;
      if (store.value) {
        // Written before the answer, so a host that crashes between the two has the record and
        // not an approval it cannot place. A store that refuses is a refusal, never a silent
        // in-process-only preparation the host would believe is durable.
        const written = await hook(() =>
          (store.value as PreparedStore).put({
            requestId,
            recordDigest: exported.recordDigest,
            expiresAt: new Date(until).toISOString(),
            record: exported.record,
          }),
        );
        if (!written.ok) return { ...asked, reason: "prepared-not-stored" };
        stored = true;
      }
      const d = digestOf(payload);
      return {
        ...asked,
        stage: "prepared",
        jobId: d.jobId,
        issue: Number(r.issue),
        id: d.id,
        payloadDigest,
        payload,
        prepared: {
          requestId,
          record: exported.record,
          recordDigest: exported.recordDigest,
          expiresAt: new Date(until).toISOString(),
          stored,
        },
      };
    },

    /**
     * Step 1b, after a restart: one record the host persisted, read back and verified. Reads
     * only — it approves nothing, signs nothing, claims nothing, renews nothing and starts
     * nothing, so a host may call it for every record it holds at startup with no effect.
     *
     * `requestId` reads through the host's own store; `record` verifies a pair the host already
     * holds. The answer is `restored` with the exact payload and digest the owner must approve,
     * or `expired`, `stale` or `refused`. The record is untrusted input either way: its digest is
     * checked against its bytes, its payload against the digest it states, and its identity
     * against this repository, this binding and this principal.
     */
    async restore(
      principal: Principal,
      repositoryId: string,
      input: { requestId?: unknown; record?: unknown; recordDigest?: unknown },
    ): Promise<DispatchControlResult> {
      const asked = base(repositoryId, "authorize", "", null);
      const repository = binding(repositoryId);
      if (!repository) return { ...asked, reason: "repository-not-served" };
      const found = await readPrepared(principal, repository, input);
      if ("reason" in found) return { ...asked, stage: found.stage, reason: found.reason };
      const rec = found.restored.record;
      return {
        ...base(repositoryId, rec.action, rec.jobId, rec.issue),
        stage: "restored",
        id: rec.payloadId,
        payloadDigest: found.restored.payloadDigest,
        payload: rec.payload,
        prepared: {
          requestId: rec.requestId,
          record: found.record,
          recordDigest: found.restored.recordDigest,
          expiresAt: rec.expiresAt,
          stored: found.stored,
        },
      };
    },

    /**
     * Step 2: only a payload this service prepared, unchanged, in one of two ways.
     *
     * - `{ payload, payloadDigest }`: a payload `prepare` issued in this process, to this
     *   principal, for this repository, within the hour. The ephemeral default, unchanged.
     * - `{ requestId }` or `{ record, recordDigest }`: the portable record of that same
     *   preparation, which a host persisted and read back after a restart. The record is treated
     *   as untrusted input (its digest against its bytes, its payload against the digest it
     *   states, its identity against this repository, binding and principal), and when the host
     *   has a store, it is claimed durably — exactly once — before the owner is asked.
     *
     * Either way, everything after this point is identical and nothing is skipped: current
     * admission, the owner's explicit approval of the exact digest by somebody who is not the
     * requester, admission again after that approval, the host's signer, the dispatcher's pinned
     * keys, and one idempotent publication through the host's writer. A record restores a
     * request, never an approval. The answer is the publication, never an execution.
     */
    async submit(
      principal: Principal,
      repositoryId: string,
      input: {
        payload?: unknown;
        payloadDigest?: unknown;
        requestId?: unknown;
        record?: unknown;
        recordDigest?: unknown;
      },
    ): Promise<DispatchControlResult> {
      const durable = input.requestId !== undefined || input.record !== undefined;
      let payload = input.payload as Record<string, unknown> | null;
      let restored: Restored | null = null;
      let store: PreparedStore | null = null;
      if (durable) {
        const repo = binding(repositoryId);
        if (!repo)
          return { ...base(repositoryId, "authorize", "", null), reason: "repository-not-served" };
        const found = await readPrepared(principal, repo, input);
        if ("reason" in found)
          return {
            ...base(repositoryId, "authorize", "", null),
            stage: found.stage,
            reason: found.reason,
          };
        restored = found.restored;
        payload = found.restored.record.payload;
        const held = await hook(() => host.prepared?.(repo) ?? null);
        store = held.ok ? (held.value ?? null) : null;
      }
      let d: ReturnType<typeof digestOf>;
      try {
        if (!payload || typeof payload !== "object") throw new Error("no payload");
        d = digestOf(payload);
      } catch (error) {
        return { ...base(repositoryId, "authorize", "", null), ...refusalOf(error) };
      }
      const refused = (reason: string): DispatchControlResult => ({
        ...base(repositoryId, d.action, d.jobId, d.issue),
        id: d.id,
        payloadDigest: d.payloadDigest,
        reason,
      });
      const repository = binding(repositoryId);
      if (!repository) return refused("repository-not-served");
      if (restored) {
        // The restore already derived this digest from the payload; that it also equals what
        // `digestOf` computes here is the same bytes read twice, and a caller's `payloadDigest`,
        // when it sent one, must still be it.
        if (restored.payloadDigest !== d.payloadDigest) return refused("digest-mismatch");
        if (input.payloadDigest !== undefined && input.payloadDigest !== d.payloadDigest)
          return refused("digest-mismatch");
        // Claimed durably before the owner is asked: a second submit of the same preparation,
        // in this process or another, finds the claim taken and stops here.
        if (store) {
          const claimed = await hook(() =>
            (store as PreparedStore).claim(restored.record.requestId),
          );
          if (!claimed.ok) return refused("host-store-unavailable");
          if (claimed.value !== true) return { ...refused("already-claimed"), stage: "claimed" };
        }
      } else {
        // The exact digest the owner is shown is the one that is signed: nothing in between changes.
        if (input.payloadDigest !== d.payloadDigest) return refused("digest-mismatch");
        const ticket = issued.get(d.payloadDigest);
        if (!ticket || ticket.until <= now()) return refused("not-prepared");
        if (ticket.principal !== principal.id) return refused("prepared-by-another-principal");
        if (ticket.repository !== repository.id || d.issue !== ticket.issue)
          return refused("repository-mismatch");
      }
      if (
        String(payload?.repository).toLowerCase() !== full(repository).toLowerCase() ||
        payload?.repositoryId !== repository.repositoryId
      )
        return refused("repository-mismatch");
      if (!(await admitted(repository, principal, d.action))) return refused("not-admitted");
      if (Date.parse(String(payload?.expiresAt)) <= now())
        return durable ? { ...refused("expired"), stage: "expired" } : refused("expired");
      const issue = d.issue as number;

      const approval = await hook(() =>
        host.approve({
          repository,
          requestedBy: principal,
          action: d.action,
          issue,
          payload: payload as Record<string, unknown>,
          payloadDigest: d.payloadDigest,
        }),
      );
      const denied = (reason: string): DispatchControlResult => ({
        ...refused(reason),
        stage: "approval-denied",
      });
      if (!approval.ok) return denied("approval-failed");
      const a = approval.value;
      if (!a.approved) return denied(a.reason);
      if (a.payloadDigest !== d.payloadDigest) return denied("approved-another-digest");
      if (typeof a.approvedBy !== "string" || a.approvedBy.length === 0)
        return denied("approver-unknown");
      if (a.approvedBy === principal.id) return denied("self-approval");
      // An approval can take minutes: the requester must still be admitted.
      if (!(await admitted(repository, principal, d.action))) return refused("not-admitted");

      const signer = await hook(() => host.signer(repository));
      if (!signer.ok) return refused("host-signer-unavailable");
      if (!signer.value) return refused("no-signer");
      let envelope: unknown;
      try {
        envelope = await m.signThrough(payload, signer.value, signer.value.publicKeyPem);
      } catch {
        return refused("signature-failed");
      }
      const pinned = await hook(() => host.pinnedKeys(repository));
      if (!pinned.ok) return refused("host-keys-unavailable");
      const valid = m.validateEnvelope(envelope, pinned.value, new Date(now()));
      if (!valid.ok) return refused(`not-pinned:${valid.reason}`);
      return publish(repository, issue, envelope, {
        ...base(repositoryId, d.action, d.jobId, issue),
        id: d.id,
        payloadDigest: d.payloadDigest,
      });
    },

    /**
     * Settles a publication whose answer was lost (`publication-uncertain`) through the
     * writer's own reconciliation: reads only, nothing is sent. Never submit again blind.
     */
    async reconcile(principal: Principal, repositoryId: string, operationId: string) {
      const repository = binding(repositoryId);
      if (!repository) return { ok: false as const, reason: "repository-not-served" };
      if (!/^dispatch-control:[0-9a-f]{32}$/.test(operationId))
        return { ok: false as const, reason: "invalid-request" };
      if (!(await admitted(repository, principal, "inspect")))
        return { ok: false as const, reason: "not-admitted" };
      const w = await hook(() => host.writer(repository));
      if (!w.ok) return { ok: false as const, reason: "host-writer-unavailable" };
      try {
        const out = await w.value.reconcile(operationId);
        return {
          ok: true as const,
          stage: STAGE[out.status],
          commentId: commentIdOf(out),
          dispatcher: "not-observed" as const,
        };
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        return {
          ok: false as const,
          reason: typeof code === "string" ? code : "reconcile-failed",
        };
      }
    },

    /**
     * Read-only: the signed authorizations and commands on an issue, newest kept, each validated
     * against the host's copy of the dispatcher's keys and bound (or not) to this repository and
     * issue. Identifiers and verdicts only: no signature, no key material. Whether the dispatcher
     * accepted, used or refused one is in its own events, not here.
     */
    async inspect(principal: Principal, repositoryId: string, issue: number) {
      const repository = binding(repositoryId);
      if (!repository) return { ok: false as const, reason: "repository-not-served" };
      if (!Number.isInteger(issue) || issue < 1)
        return { ok: false as const, reason: "invalid-request" };
      if (!(await admitted(repository, principal, "inspect")))
        return { ok: false as const, reason: "not-admitted" };
      const pinned = await hook(() => host.pinnedKeys(repository));
      if (!pinned.ok) return { ok: false as const, reason: "host-keys-unavailable" };
      const read = await hook(() => host.comments(repository, issue));
      if (!read.ok) return { ok: false as const, reason: "comments-unreadable" };
      const at = new Date(now());
      const text = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);
      const found: {
        commentId: number;
        type: "authorization" | "command";
        id: string | null;
        valid: boolean;
        reason: string | null;
        bound: boolean;
        jobId: string | null;
        action: string | null;
        expiresAt: string | null;
        envelopeDigest: string | null;
        payloadDigest: string | null;
      }[] = [];
      let malformed = 0;
      for (const c of read.value)
        for (const raw of [...m.envelopesInComment(c.body), ...m.commandsInComment(c.body)]) {
          try {
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
              malformed += 1;
              continue;
            }
            const isCommand = "command" in raw;
            const inner = ((isCommand
              ? (raw as { command?: unknown }).command
              : (raw as { authorization?: unknown }).authorization) ?? {}) as Record<
              string,
              unknown
            >;
            const v = m.validateEnvelope(raw, pinned.value, at);
            const bound =
              typeof inner.repository === "string" &&
              inner.repository.toLowerCase() === full(repository).toLowerCase() &&
              inner.repositoryId === repository.repositoryId &&
              (inner.issue === undefined || inner.issue === issue);
            found.push({
              commentId: c.commentId,
              type: isCommand ? "command" : "authorization",
              id: v.ok ? v.id : null,
              valid: v.ok,
              reason: v.ok ? null : v.reason,
              bound,
              jobId: text(inner.jobId, /^job-[0-9a-f]{32}$/),
              action: isCommand ? text(inner.action, /^(cancel|revoke|retry)$/) : null,
              expiresAt: text(inner.expiresAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/),
              envelopeDigest: v.ok ? v.envelopeDigest : m.envelopeDigestOf(raw),
              payloadDigest: v.ok ? v.payloadDigest : null,
            });
          } catch {
            malformed += 1;
          }
        }
      const LIMIT = 100;
      return {
        ok: true as const,
        repository: repository.id,
        issue,
        envelopes: found.slice(-LIMIT),
        truncated: found.length > LIMIT,
        malformed,
        note: "verified against the keys this host supplied, which must mirror the dispatcher's; acceptance, use and execution are only what the dispatcher reports",
      };
    },
  };
}
export type DispatchControl = NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
