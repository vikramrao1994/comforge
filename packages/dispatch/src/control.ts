import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { canonicalJson, keyIdFor } from "@comforge/core";
import { z } from "zod";
import {
  type Authorization,
  type AuthorizationEnvelope,
  AuthorizationRefusal,
  AuthorizationSchema,
  CLOCK_SKEW_MS,
  COMMENT_MARKER,
  envelopeDigestOf,
  signingBytes,
  type TrustedKey,
  verifyEnvelope,
} from "./authorization.ts";
import {
  GitHubId,
  IsoTime,
  JOB_ID,
  Positive,
  type Reason,
  RepositoryName,
  SCHEMAS,
} from "./model.ts";

/**
 * Remote dispatch control (0.3.0): the contracts an external host (a hosted control plane, an MCP
 * host) uses to hand the owner's decisions to a local dispatcher it can never reach directly.
 *
 * - An **authorization** (`comforge-dispatch-authorization/v1`) lets one exact job run.
 * - A **command** (`comforge-dispatch-command/v1`) acts on one job and the exact authorization it
 *   carries: `cancel` (stop it), `revoke` (withdraw the authorization: nothing more is launched or
 *   delivered under it), `retry` (one more try of a blocked or failed job, inside the launches the
 *   authorization still has; a retry never adds a launch).
 *
 * Both are signed with the owner's Ed25519 key over `<schema>\n<canonical JSON>`. The host may
 * sign through any signing port it owns (a hardware key, a KMS, a key on the owner's device):
 * this package never stores, receives or asks for a private key. Both travel as marked issue
 * comments, which are evidence and never trust: the dispatcher verifies every signature locally
 * against keys its owner pinned, binds it to the job as it reads it now, and spends its nonce
 * durably, so a comment cannot authorize, replay or redirect anything by being posted.
 */

export const COMMAND_ACTIONS = ["cancel", "revoke", "retry"] as const;
export type CommandAction = (typeof COMMAND_ACTIONS)[number];

/** A command acts soon or never: at most 24 hours. */
export const MAX_COMMAND_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const CommandSchema = z
  .object({
    schema: z.literal(SCHEMAS.command),
    commandId: z.string().uuid(),
    nonce: z.string().regex(/^[0-9a-f]{32}$/),
    action: z.enum(COMMAND_ACTIONS),
    repository: RepositoryName,
    repositoryId: GitHubId,
    jobId: z.string().regex(JOB_ID),
    /** The authorization the command acts on: the job's current one (revoke: any it carried). */
    authorizationId: z.string().uuid(),
    /**
     * Optional: the job's specification issue, where the command is published. A dispatcher
     * refuses a command whose issue is not its job's (`createDispatchControl` always sets it).
     */
    issue: Positive.optional(),
    issuedAt: IsoTime,
    expiresAt: IsoTime,
  })
  .strict()
  .superRefine((c, ctx) => {
    const life = Date.parse(c.expiresAt) - Date.parse(c.issuedAt);
    if (!(life > 0 && life <= MAX_COMMAND_LIFETIME_MS))
      ctx.addIssue({ code: "custom", message: "a command lives more than 0 and at most 24 hours" });
  });
export type Command = z.infer<typeof CommandSchema>;

export const CommandEnvelopeSchema = z
  .object({
    command: z.unknown(),
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    signature: z.string().regex(/^[A-Za-z0-9_-]{40,200}$/),
  })
  .strict();
export interface CommandEnvelope {
  command: Command;
  keyId: string;
  signature: string;
}

export const commandSigningBytes = (command: Command): Buffer =>
  Buffer.from(`${SCHEMAS.command}\n${canonicalJson(command)}`, "utf8");

const refuse = (reason: Reason, message: string, detail?: Record<string, unknown>): never => {
  throw new AuthorizationRefusal(reason, message, detail);
};

function verifySignature(key: TrustedKey, bytes: Buffer, signature: string): boolean {
  try {
    if (keyIdFor(key.publicKeyPem) !== key.keyId) return false;
    return verify(
      null,
      bytes,
      createPublicKey(key.publicKeyPem),
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}

/** Verifies a command envelope's form, key, signature and lifetime. Binding to a job is the dispatcher's. */
export function verifyCommand(
  raw: unknown,
  trusted: readonly TrustedKey[],
  now: Date,
  options: {
    /**
     * Cancel and revoke only narrow what may happen: verified (signature, key, form) whenever
     * they are read, never refused for being late or early. A late revoke still revokes.
     */
    timelessNarrowing?: boolean;
  } = {},
): { command: Command; keyId: string; envelopeDigest: string } {
  const envelope = CommandEnvelopeSchema.safeParse(raw);
  if (!envelope.success)
    return refuse("authorization-mismatch", "the command envelope is malformed");
  const parsed = CommandSchema.safeParse(envelope.data.command);
  if (!parsed.success)
    return refuse("authorization-mismatch", "the command does not match its schema", {
      issues: parsed.error.issues.map((i) => i.message).slice(0, 5),
    });
  const key = trusted.find((k) => k.keyId === envelope.data.keyId);
  if (!key) return refuse("authorization-mismatch", "signed by a key that is not trusted");
  if (!verifySignature(key, commandSigningBytes(parsed.data), envelope.data.signature))
    return refuse("authorization-mismatch", "the command signature is invalid");
  const timeless = options.timelessNarrowing === true && parsed.data.action !== "retry";
  if (!timeless && Date.parse(parsed.data.issuedAt) > now.getTime() + CLOCK_SKEW_MS)
    refuse("authorization-mismatch", "the command is issued in the future");
  if (!timeless && Date.parse(parsed.data.expiresAt) <= now.getTime())
    refuse("authorization-expired", "the command has expired", {
      expiresAt: parsed.data.expiresAt,
    });
  return {
    command: parsed.data,
    keyId: envelope.data.keyId,
    envelopeDigest: envelopeDigestOf(envelope.data),
  };
}

// --- trust roots ---------------------------------------------------------------------------------

/** Where a repository's dispatch keys came from. */
export type KeySource = "lifecycle" | "pinned" | "pinned+lifecycle" | "none";

/**
 * The keys a signed authorization or command of one repository is verified against.
 *
 * - No pinned keys (`signers` absent from the repository's dispatch entry): the owner-grant keys
 *   of the repository's committed configuration, as before 0.3.0; none in operator mode.
 * - Pinned keys: exactly those the dispatcher's owner pinned in the local configuration; the
 *   lifecycle's keys too only with an explicit `lifecycleKeys: true`. Lifecycle authority is
 *   never inherited silently, and nothing a repository, issue, artifact or agent says adds a key.
 *
 * A key id that names two different public keys is ambiguous: every key is refused (fail
 * closed). A revoked key id is dropped wherever it came from.
 */
export function resolveDispatchKeys(input: {
  pinned: readonly TrustedKey[] | null;
  lifecycleKeys: boolean;
  lifecycle: readonly TrustedKey[];
  revokedKeys: readonly string[];
}): { keys: TrustedKey[]; source: KeySource; ambiguous: boolean } {
  const fromLifecycle = input.pinned === null || input.lifecycleKeys ? input.lifecycle : [];
  const all = [...(input.pinned ?? []), ...fromLifecycle];
  const byId = new Map<string, string>();
  for (const k of all) {
    const pem = k.publicKeyPem.trim();
    const seen = byId.get(k.keyId);
    if (seen !== undefined && seen !== pem) return { keys: [], source: "none", ambiguous: true };
    byId.set(k.keyId, pem);
  }
  const revoked = new Set(input.revokedKeys);
  const keys = [...byId]
    .filter(([id]) => !revoked.has(id))
    .map(([keyId, publicKeyPem]) => ({ keyId, publicKeyPem }));
  const source: KeySource =
    keys.length === 0
      ? "none"
      : input.pinned === null
        ? "lifecycle"
        : input.lifecycleKeys && input.lifecycle.length > 0
          ? "pinned+lifecycle"
          : "pinned";
  return { keys, source, ambiguous: false };
}

// --- the transport: marked issue comments --------------------------------------------------------

export const COMMAND_MARKER = "comforge-dispatch-command:v1";
/** The idempotency marker of a published control comment: one comment per envelope. */
export const CONTROL_OPERATION_MARKER = "comforge-dispatch-control-op v1";

/**
 * A control comment's operation id: the same envelope published twice is one operation, so a host
 * that lost the answer of its write can find its comment instead of posting another.
 */
export function controlOperationId(envelope: unknown): string {
  return envelopeDigestOf(envelope).slice(0, 32);
}

/** Envelopes read from one comment, at most (a comment is 64 KiB, an envelope up to 8 KiB). */
export const MAX_ENVELOPES_PER_COMMENT = 16;

/**
 * The comment body that carries a signed authorization or command: a fixed description, the one
 * envelope, and the operation marker. Nothing else, and nothing a caller supplies: every word in
 * it is either fixed text or part of what the owner signed. Only the fenced JSON after the marker
 * is read, and only as a claim to verify. No private data: identifiers, a key id and a signature.
 */
export function controlComment(envelope: AuthorizationEnvelope | CommandEnvelope): {
  body: string;
  operationId: string;
} {
  const isCommand = "command" in envelope;
  const op = controlOperationId(envelope);
  const json = JSON.stringify(envelope);
  if (json.length > 8192) throw new Error("the envelope is too large for a control comment");
  const summary = isCommand
    ? `Owner-signed dispatch command: **${(envelope as CommandEnvelope).command.action}** of job \`${(envelope as CommandEnvelope).command.jobId}\`.`
    : `Owner-signed dispatch authorization \`${String((envelope.authorization as { authorizationId?: unknown } | null)?.authorizationId ?? "?")}\`.`;
  const body = [
    summary,
    "A local dispatcher verifies the signature against its owner's pinned keys before acting; posting or quoting this comment authorizes nothing.",
    "",
    `<!-- ${isCommand ? COMMAND_MARKER : COMMENT_MARKER} -->`,
    "```json",
    json,
    "```",
    "",
    `<!-- ${CONTROL_OPERATION_MARKER} op=${op} -->`,
  ].join("\n");
  return { body, operationId: op };
}

/** Command envelopes in a comment body: candidates for `verifyCommand`, nothing more. */
export function commandsInComment(body: string): unknown[] {
  if (body.length > 65_536 || !body.includes(COMMAND_MARKER)) return [];
  const out: unknown[] = [];
  const pattern = /<!--\s*comforge-dispatch-command:v1\s*-->\s*```json\s*\n([\s\S]{1,8192}?)\n```/g;
  for (const match of body.matchAll(pattern)) {
    try {
      const value: unknown = JSON.parse(match[1] as string);
      // Only an object can be an envelope: anything else is skipped, never counted.
      if (value && typeof value === "object" && !Array.isArray(value)) out.push(value);
    } catch {
      // Not JSON: not an envelope.
    }
    if (out.length >= MAX_ENVELOPES_PER_COMMENT) break;
  }
  return out;
}

/** The operation id a control comment declares, when it has one. */
export function controlOperationOf(body: string): string | null {
  const m = body.match(/<!-- comforge-dispatch-control-op v1 op=([0-9a-f]{32}) -->\s*$/);
  return m ? (m[1] as string) : null;
}

// --- preparing and signing, for an external host -------------------------------------------------

/**
 * A signer the host owns. The key never leaves it: it is handed the exact bytes to sign and
 * returns an Ed25519 signature. `keyId` is the key's Comforge id (`keyIdFor` of its public key).
 */
export interface SigningPort {
  readonly keyId: string;
  sign(bytes: Uint8Array): Promise<Uint8Array>;
}

/** Schema issues as `path: message`, the root named `(root)`, at most eight. */
const issuesOf = (error: z.ZodError): string[] =>
  error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).slice(0, 8);

/**
 * An unsigned authorization, validated: what a host shows the owner before asking to sign.
 * `payloadDigest` is the SHA-256 of the exact bytes that are signed: the digest the owner
 * approves. (An envelope's `envelopeDigest`, the dispatcher's replay identity, is another hash.)
 */
export function prepareAuthorization(value: unknown): {
  authorization: Authorization;
  signingBytes: Uint8Array;
  payloadDigest: string;
} {
  const parsed = AuthorizationSchema.safeParse(value);
  if (!parsed.success)
    return refuse("authorization-invalid", "not a valid dispatch authorization", {
      issues: issuesOf(parsed.error),
    });
  const bytes = signingBytes(parsed.data);
  return {
    authorization: parsed.data,
    signingBytes: bytes,
    payloadDigest: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** An unsigned command, validated. */
export function prepareCommand(value: unknown): {
  command: Command;
  signingBytes: Uint8Array;
  payloadDigest: string;
} {
  const parsed = CommandSchema.safeParse(value);
  if (!parsed.success)
    return refuse("command-invalid", "not a valid dispatch command", {
      issues: issuesOf(parsed.error),
    });
  const bytes = commandSigningBytes(parsed.data);
  return {
    command: parsed.data,
    signingBytes: bytes,
    payloadDigest: createHash("sha256").update(bytes).digest("hex"),
  };
}

/**
 * Signs through the host's port and checks the result against the public key the host says the
 * port holds, so a wrong key or a broken signer is caught before anything is published.
 */
export async function signThrough<T extends Authorization | Command>(
  value: T,
  port: SigningPort,
  publicKeyPem: string,
): Promise<T extends Authorization ? AuthorizationEnvelope : CommandEnvelope> {
  if (keyIdFor(publicKeyPem) !== port.keyId)
    refuse("authorization-mismatch", "the signer's key id does not match its public key");
  const isCommand = (value as { schema: string }).schema === SCHEMAS.command;
  const bytes = isCommand
    ? prepareCommand(value).signingBytes
    : prepareAuthorization(value).signingBytes;
  const signature = Buffer.from(await port.sign(bytes)).toString("base64url");
  const key = { keyId: port.keyId, publicKeyPem };
  if (!verifySignature(key, Buffer.from(bytes), signature))
    refuse("authorization-mismatch", "the signer returned a signature that does not verify");
  return (
    isCommand
      ? { command: value as Command, keyId: port.keyId, signature }
      : { authorization: value as Authorization, keyId: port.keyId, signature }
  ) as T extends Authorization ? AuthorizationEnvelope : CommandEnvelope;
}

/**
 * Validates a signed envelope exactly as a dispatcher would (form, key, signature, lifetime),
 * without binding it to a job: what a host checks before publishing, and what an inspection
 * tool reports. Returns typed refusals, never key material.
 */
export function validateEnvelope(
  raw: unknown,
  trusted: readonly TrustedKey[],
  now: Date,
):
  | {
      ok: true;
      type: "authorization" | "command";
      id: string;
      keyId: string;
      /** The dispatcher's replay identity of the whole envelope. */
      envelopeDigest: string;
      /** SHA-256 of the signed bytes: the digest an owner approved (`prepare*`'s `payloadDigest`). */
      payloadDigest: string;
    }
  | { ok: false; reason: Reason; message: string } {
  try {
    if (raw && typeof raw === "object" && "command" in raw) {
      const v = verifyCommand(raw, trusted, now);
      return {
        ok: true,
        type: "command",
        id: v.command.commandId,
        keyId: v.keyId,
        envelopeDigest: v.envelopeDigest,
        payloadDigest: createHash("sha256").update(commandSigningBytes(v.command)).digest("hex"),
      };
    }
    const v = verifyEnvelope(raw, trusted, now);
    return {
      ok: true,
      type: "authorization",
      id: v.authorization.authorizationId,
      keyId: v.keyId,
      envelopeDigest: v.envelopeDigest,
      payloadDigest: createHash("sha256").update(signingBytes(v.authorization)).digest("hex"),
    };
  } catch (error) {
    if (error instanceof AuthorizationRefusal)
      return { ok: false, reason: error.reason, message: error.message };
    throw error;
  }
}
