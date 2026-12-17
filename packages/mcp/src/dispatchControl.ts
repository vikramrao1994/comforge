/**
 * 0.19.0: remote dispatch control, composed by a host. An owner approves one exact job (or one
 * exact cancel, revoke or retry of it) through the host's own control plane; the host signs it
 * through a signing port it owns and publishes it as a marked comment on the specification
 * issue; the owner's local dispatcher finds it on its own outbound poll, verifies it against the
 * keys its owner pinned, and acts. Nothing here reaches the dispatcher or its machine.
 *
 * What this module is not: a signer (it never sees a private key), an approval (the host's
 * `approve` decides, outside any model's reach), a mutation tool (none is registered: a host
 * that wants one exposes `submit` itself, behind its own authenticated route), or proof that
 * anything ran. Each answer names its stage exactly: prepared, refused, approval-denied,
 * published, publication-uncertain. Whether the dispatcher accepted it, and whether an agent was
 * launched, is only ever what the dispatcher later reports through its signed events.
 *
 * `@comforge/dispatch/control` is loaded by `dispatchStore.ts` (the one module that loads the
 * optional package), through a specifier no bundler follows; without it, there is no control.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { GitHubWriter } from "@comforge/github";
import { z } from "zod";
import type { Principal } from "./contracts.ts";
import { loadDispatchModule } from "./dispatchStore.ts";
import type { KnowledgeRepository } from "./host.ts";

/** The control actions: an execution authorization, and the three commands on one job. */
export const DISPATCH_CONTROL_ACTIONS = ["authorize", "cancel", "revoke", "retry"] as const;
export type DispatchControlAction = (typeof DISPATCH_CONTROL_ACTIONS)[number];

interface TrustedKey {
  keyId: string;
  publicKeyPem: string;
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
  repository: KnowledgeRepository;
  /** The authenticated principal that asked (a person's session, or a model acting for one). */
  requestedBy: Principal;
  action: DispatchControlAction;
  /** The unsigned authorization or command, exactly as it will be signed. */
  payload: Record<string, unknown>;
  /** SHA-256 of the exact bytes that will be signed. */
  digest: string;
}

/**
 * The host's side. Every hook is host code: no tool input reaches it except as the typed,
 * validated request it is handed.
 */
export interface DispatchControlHost {
  /**
   * Per call, for every call: may this principal ask for this action on this repository? Tool
   * visibility is never the check. Return false (or throw) to refuse.
   */
  admit(input: {
    repository: KnowledgeRepository;
    principal: Principal;
    action: DispatchControlAction | "inspect";
  }): boolean | Promise<boolean>;
  /**
   * The owner's explicit approval, through the host's own channel (a confirmation on the
   * owner's device, a signed-in session that is not the requester's). It returns the digest it
   * approved; anything else is a refusal. A model's tool call can never answer it.
   */
  approve(
    request: ApprovalRequest,
  ): Promise<{ approved: true; digest: string } | { approved: false; reason: string }>;
  /** The signer for this repository, or null when there is none (nothing is signed). */
  signer(repository: KnowledgeRepository): DispatchSigner | null | Promise<DispatchSigner | null>;
  /**
   * The public keys the repository's dispatcher pinned (its `signers.keys`). A signature they do
   * not verify is never published: the dispatcher would refuse it.
   */
  pinnedKeys(
    repository: KnowledgeRepository,
  ): readonly TrustedKey[] | Promise<readonly TrustedKey[]>;
  /**
   * The host's `@comforge/github` writer for this repository, with `issues:comment` and the
   * host's own authorization of each exact descriptor: the existing idempotent publication
   * machinery (operation ledger, reconciliation of an uncertain write), never a raw comment.
   */
  writer(repository: KnowledgeRepository): GitHubWriter | Promise<GitHubWriter>;
  /** Comment bodies of an issue, read through the host's credential (for `inspect`). */
  comments(
    repository: KnowledgeRepository,
    issue: number,
  ): Promise<readonly { commentId: number; body: string }[]>;
  /** Optional clock (tests). */
  now?(): number;
}

const Id = z.string().uuid();
const JobId = z.string().regex(/^job-[0-9a-f]{32}$/);
const Positive = z.number().int().positive().max(1_000_000_000);
const GitHubId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** What a caller may ask for: identifiers and bounded choices, never a key, path, URL or command. */
export const DispatchControlRequestSchema = z.union([
  z
    .object({
      action: z.literal("authorize"),
      repositoryId: GitHubId,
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
    })
    .strict(),
  z
    .object({
      action: z.enum(["cancel", "revoke", "retry"]),
      repositoryId: GitHubId,
      issue: Positive,
      jobId: JobId,
      authorizationId: Id,
      hours: z.number().int().min(1).max(24).default(1),
    })
    .strict(),
]);
export type DispatchControlRequest = z.input<typeof DispatchControlRequestSchema>;

/** The stages a control request goes through. None of them is "launched". */
export type DispatchControlStage =
  | "prepared"
  | "refused"
  | "approval-denied"
  | "published"
  | "publication-uncertain";

export interface DispatchControlResult {
  stage: DispatchControlStage;
  action: DispatchControlAction;
  repository: string;
  jobId: string;
  /** The authorization's or command's id. */
  id: string | null;
  digest: string | null;
  /** Present once prepared: what `submit` takes back, unchanged. */
  payload?: Record<string, unknown>;
  reason?: string;
  /** The published comment and its idempotency key, once a write was attempted. */
  publication?: { operationId: string; commentId: number | null; replayed: boolean };
  /** Always: this service never observes the dispatcher. Read its events for acceptance. */
  dispatcher: "not-observed";
}

export interface ControlModule {
  prepareAuthorization(value: unknown): { authorization: Record<string, unknown>; digest: string };
  prepareCommand(value: unknown): { command: Record<string, unknown>; digest: string };
  signThrough(value: unknown, port: unknown, publicKeyPem: string): Promise<unknown>;
  controlComment(
    envelope: unknown,
    options?: { note?: string },
  ): { body: string; operationId: string };
  validateEnvelope(
    raw: unknown,
    trusted: readonly TrustedKey[],
    now: Date,
  ):
    | { ok: true; type: string; id: string; keyId: string }
    | { ok: false; reason: string; message: string };
  envelopesInComment(body: string): unknown[];
  commandsInComment(body: string): unknown[];
  SCHEMAS: { authorization: string; command: string };
}

/**
 * The control service a host composes, or null when `@comforge/dispatch` (0.3.0 or later) is
 * not installed.
 */
export async function createDispatchControl(host: DispatchControlHost) {
  const mod = await loadDispatchModule<ControlModule>("control");
  if (!mod || typeof mod.prepareCommand !== "function") return null;
  const m = mod;
  const now = () => host.now?.() ?? Date.now();
  const full = (r: KnowledgeRepository) => `${r.owner}/${r.name}`;

  const base = (
    repository: KnowledgeRepository,
    action: DispatchControlAction,
    jobId: string,
  ): DispatchControlResult => ({
    stage: "refused",
    action,
    repository: full(repository),
    jobId,
    id: null,
    digest: null,
    dispatcher: "not-observed",
  });

  async function admitted(
    repository: KnowledgeRepository,
    principal: Principal,
    action: DispatchControlAction | "inspect",
  ): Promise<boolean> {
    const served = principal.repositories === "*" || principal.repositories.includes(repository.id);
    if (!served) return false;
    try {
      return (await host.admit({ repository, principal, action })) === true;
    } catch {
      return false;
    }
  }

  /** Builds the exact unsigned payload for a request: what the owner is asked to approve. */
  function payloadFor(repository: KnowledgeRepository, r: Record<string, unknown>) {
    const at = now();
    const hours = Number(r.hours);
    const common = {
      nonce: randomBytes(16).toString("hex"),
      repository: full(repository),
      repositoryId: r.repositoryId,
      issuedAt: new Date(at).toISOString(),
      expiresAt: new Date(at + hours * 3_600_000).toISOString(),
    };
    if (r.action === "authorize")
      return m.prepareAuthorization({
        schema: m.SCHEMAS.authorization,
        authorizationId: randomUUID(),
        ...common,
        ticket: r.ticket,
        issue: r.issue,
        specDigest: r.specDigest,
        kind: r.kind,
        ...(r.revision ? { revision: r.revision } : {}),
        jobId: r.jobId,
        agents: r.agents,
        maxLaunches: r.maxLaunches,
        delivery: r.delivery,
        ...(r.inputs ? { inputs: r.inputs } : {}),
      });
    return m.prepareCommand({
      schema: m.SCHEMAS.command,
      commandId: randomUUID(),
      ...common,
      action: r.action,
      jobId: r.jobId,
      authorizationId: r.authorizationId,
    });
  }

  const digestOf = (
    payload: Record<string, unknown>,
  ): {
    digest: string;
    id: string;
    action: DispatchControlAction;
    jobId: string;
    issue: number | null;
  } => {
    const isCommand = payload.schema === m.SCHEMAS.command;
    const prepared = isCommand ? m.prepareCommand(payload) : m.prepareAuthorization(payload);
    return {
      digest: prepared.digest,
      id: String(isCommand ? payload.commandId : payload.authorizationId),
      action: (isCommand ? payload.action : "authorize") as DispatchControlAction,
      jobId: String(payload.jobId ?? ""),
      issue: typeof payload.issue === "number" ? payload.issue : null,
    };
  };

  return {
    /**
     * Step 1: validate a request and return the exact payload and digest to show the owner.
     * Signs nothing, publishes nothing.
     */
    async prepare(
      principal: Principal,
      repository: KnowledgeRepository,
      input: unknown,
    ): Promise<DispatchControlResult> {
      const parsed = DispatchControlRequestSchema.safeParse(input);
      const action = ((input as { action?: unknown } | null)?.action ??
        "authorize") as DispatchControlAction;
      const jobId = String((input as { jobId?: unknown } | null)?.jobId ?? "");
      if (!parsed.success) return { ...base(repository, action, jobId), reason: "invalid-request" };
      const r = parsed.data as Record<string, unknown>;
      if (!(await admitted(repository, principal, r.action as DispatchControlAction)))
        return {
          ...base(repository, r.action as DispatchControlAction, String(r.jobId)),
          reason: "not-admitted",
        };
      let prepared: {
        digest: string;
        authorization?: Record<string, unknown>;
        command?: Record<string, unknown>;
      };
      try {
        prepared = payloadFor(repository, r);
      } catch (error) {
        return {
          ...base(repository, r.action as DispatchControlAction, String(r.jobId)),
          reason: String((error as { reason?: unknown }).reason ?? "invalid-request"),
        };
      }
      const payload = (prepared.authorization ?? prepared.command) as Record<string, unknown>;
      const d = digestOf(payload);
      return {
        ...base(repository, d.action, d.jobId),
        stage: "prepared",
        id: d.id,
        digest: prepared.digest,
        payload,
      };
    },

    /**
     * Step 2: the owner approves the exact digest through the host; then it is signed through
     * the host's port, checked against the dispatcher's pinned keys, and published once as a
     * marked comment through the host's writer. The answer is the publication, never an
     * execution: the dispatcher acts (or refuses) on its next poll.
     */
    async submit(
      principal: Principal,
      repository: KnowledgeRepository,
      /** `issue`: where the comment goes; required for a command (an authorization names its own). */
      input: { payload: unknown; digest: unknown; issue?: number; note?: string },
    ): Promise<DispatchControlResult> {
      const payload = input.payload as Record<string, unknown> | null;
      let d: ReturnType<typeof digestOf>;
      try {
        if (!payload || typeof payload !== "object") throw new Error("no payload");
        d = digestOf(payload);
      } catch {
        return { ...base(repository, "authorize", ""), reason: "invalid-payload" };
      }
      const refused = (reason: string): DispatchControlResult => ({
        ...base(repository, d.action, d.jobId),
        id: d.id,
        digest: d.digest,
        reason,
      });
      // The exact digest the owner is shown is the one that is signed: nothing in between changes.
      if (input.digest !== d.digest) return refused("digest-mismatch");
      if (String(payload.repository).toLowerCase() !== full(repository).toLowerCase())
        return refused("repository-mismatch");
      if (!(await admitted(repository, principal, d.action))) return refused("not-admitted");
      // An authorization is published on the issue it names, and nowhere else.
      const issue = d.issue ?? Number(input.issue);
      if (!Number.isInteger(issue) || issue < 1) return refused("issue-missing");
      if (d.issue !== null && input.issue !== undefined && input.issue !== d.issue)
        return refused("issue-mismatch");
      if (Date.parse(String(payload.expiresAt)) <= now()) return refused("expired");

      let approval: Awaited<ReturnType<DispatchControlHost["approve"]>>;
      try {
        approval = await host.approve({
          repository,
          requestedBy: principal,
          action: d.action,
          payload,
          digest: d.digest,
        });
      } catch {
        approval = { approved: false, reason: "approval-failed" };
      }
      if (!approval.approved || approval.digest !== d.digest)
        return {
          ...refused(approval.approved ? "approved-another-digest" : approval.reason),
          stage: "approval-denied",
        };

      const signer = await host.signer(repository);
      if (!signer) return refused("no-signer");
      let envelope: unknown;
      try {
        envelope = await m.signThrough(payload, signer, signer.publicKeyPem);
      } catch {
        return refused("signature-failed");
      }
      const pinned = await host.pinnedKeys(repository);
      const valid = m.validateEnvelope(envelope, pinned, new Date(now()));
      if (!valid.ok) return refused(`not-pinned:${valid.reason}`);

      const { body, operationId } = m.controlComment(
        envelope,
        input.note ? { note: input.note } : {},
      );
      const writer = await host.writer(repository);
      const opId = `dispatch-control:${operationId}`;
      try {
        const out = await writer.execute({
          kind: "issue.comment",
          operationId: opId,
          issueNumber: issue,
          body,
        });
        const commentId =
          out.resource && "id" in out.resource && typeof out.resource.id === "number"
            ? out.resource.id
            : null;
        return {
          ...base(repository, d.action, d.jobId),
          stage: out.status === "indeterminate" ? "publication-uncertain" : "published",
          id: d.id,
          digest: d.digest,
          publication: { operationId: opId, commentId, replayed: out.replayed },
        };
      } catch (error) {
        return {
          ...refused(String((error as { code?: unknown }).code ?? "publication-refused")),
          publication: { operationId: opId, commentId: null, replayed: false },
        };
      }
    },

    /**
     * Read-only: the signed authorizations and commands on an issue, each validated against the
     * dispatcher's pinned keys. Identifiers and verdicts only: no signature, no key material.
     * What a dispatcher did with them is in its own events, not here.
     */
    async inspect(principal: Principal, repository: KnowledgeRepository, issue: number) {
      if (!Number.isInteger(issue) || issue < 1)
        return { ok: false as const, reason: "invalid-request" };
      if (!(await admitted(repository, principal, "inspect")))
        return { ok: false as const, reason: "not-admitted" };
      const pinned = await host.pinnedKeys(repository);
      const at = new Date(now());
      const found: {
        commentId: number;
        type: string;
        id: string | null;
        valid: boolean;
        reason: string | null;
        jobId: string | null;
        action: string | null;
        expiresAt: string | null;
        digest: string;
      }[] = [];
      for (const c of (await host.comments(repository, issue)).slice(-200))
        for (const raw of [...m.envelopesInComment(c.body), ...m.commandsInComment(c.body)]) {
          const inner = ((raw as { authorization?: unknown; command?: unknown }).authorization ??
            (raw as { command?: unknown }).command ??
            {}) as Record<string, unknown>;
          const v = m.validateEnvelope(raw, pinned, at);
          found.push({
            commentId: c.commentId,
            type: "command" in (raw as object) ? "command" : "authorization",
            id: v.ok ? v.id : null,
            valid: v.ok,
            reason: v.ok ? null : v.reason,
            jobId: typeof inner.jobId === "string" ? inner.jobId : null,
            action: typeof inner.action === "string" ? inner.action : null,
            expiresAt: typeof inner.expiresAt === "string" ? inner.expiresAt : null,
            digest: createHash("sha256").update(JSON.stringify(raw)).digest("hex"),
          });
        }
      return {
        ok: true as const,
        repository: full(repository),
        issue,
        envelopes: found.slice(0, 100),
        note: "signatures verified against the dispatcher's pinned keys; acceptance and execution are only what the dispatcher reports",
      };
    },
  };
}
export type DispatchControl = NonNullable<Awaited<ReturnType<typeof createDispatchControl>>>;
