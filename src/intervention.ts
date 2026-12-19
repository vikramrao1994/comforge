import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { canonicalJson, keyIdFor } from "@comforge/core";
import { z } from "zod";
import { GitHubId, IsoTime, Positive, RepositoryName, Sha40, Sha64 } from "./model.ts";
import { openSeal, SealError, type Sealed, SealedSchema, seal } from "./seal.ts";
import { redact } from "./supervisor.ts";

/**
 * 0.4.0 (issue #175 revision, R3): portable human intervention, as a checkpoint and an answer.
 *
 * None of the built-in clients can pause a headless run and resume it with an answer that can be
 * verified here, so the contract does not assume one. An agent that needs a decision or a
 * permission ends its run `blocked` with a typed request (`question` or `permission`) in its
 * outcome. The dispatcher keeps the request, bound to the job, its specification digest, the
 * checkout's head and the attempt, with an expiry. An answer comes from the owner: locally
 * (`dispatch answer`, when local authorization is allowed) or as an owner-signed envelope (a
 * file, or an issue comment a host published). It is verified, bound to exactly that request,
 * used once, and only then continued as a new launch, and only if the job's grant still has a
 * launch left, is unexpired and unrevoked. An answer grants nothing: no tool, command, MCP
 * server, launch or delivery. A permission request is answered with words; the policy that
 * decides what the agent may run is the operator's configuration, unchanged by any answer.
 *
 * The request's text and the answer's text are untrusted data to the agent and to every reader.
 */

export const ANSWER_SCHEMA = "comforge-dispatch-answer/v1";
export const ANSWER_MARKER = "comforge-dispatch-answer:v1";
/** How long a request waits for its answer, and the longest an answer envelope may live. */
export const REQUEST_TTL_MS = 72 * 3_600_000;
export const MAX_ANSWER_LIFETIME_MS = 7 * 24 * 3_600_000;

export const INTERVENTION_KINDS = ["question", "permission"] as const;
export type InterventionKind = (typeof INTERVENTION_KINDS)[number];

/** Why an answer was not applied (closed codes). */
export const ANSWER_REFUSALS = [
  "answer-malformed",
  "answer-untrusted",
  "answer-unknown-request",
  "answer-mismatch",
  "answer-expired",
  "answer-replayed",
  "answer-not-awaiting",
  "answer-cancelled",
  "answer-local-disabled",
  /** A signed answer where signed authorization is off (`authorization.signed`). */
  "answer-signed-disabled",
  /** A sealed answer this dispatcher cannot open (no answer key, or another one). */
  "answer-sealed-unreadable",
] as const;
export type AnswerRefusalReason = (typeof ANSWER_REFUSALS)[number];

export class AnswerRefusal extends Error {
  readonly reason: AnswerRefusalReason;
  readonly detail: Record<string, string | number | boolean | null>;
  constructor(
    reason: AnswerRefusalReason,
    message: string,
    detail: Record<string, string | number | boolean | null> = {},
  ) {
    super(message);
    this.name = "AnswerRefusal";
    this.reason = reason;
    this.detail = detail;
  }
}

/** The request an agent puts in its `blocked` outcome. */
export const InterventionRequestInputSchema = z
  .object({
    kind: z.enum(INTERVENTION_KINDS),
    text: z.string().min(1).max(2000),
    /** Choices the agent offers, if any (the answer is free text either way). */
    options: z.array(z.string().min(1).max(200)).max(8).optional(),
    /** For a permission request: what it would need (a command, a tool), as the agent names it. */
    capability: z.string().min(1).max(200).optional(),
  })
  .strict();
export type InterventionRequestInput = z.infer<typeof InterventionRequestInputSchema>;

/** Control characters out (line breaks kept), credentials masked, bounded. */
export function sanitizeText(text: string, max: number): string {
  const clean = [...text]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      // Bidirectional overrides and zero-width characters out too: they disguise text.
      if (
        (c >= 0x200b && c <= 0x200f) ||
        (c >= 0x202a && c <= 0x202e) ||
        (c >= 0x2066 && c <= 0x2069) ||
        c === 0xfeff
      )
        return false;
      return ch === "\n" || (c >= 0x20 && c !== 0x7f && !(c >= 0x80 && c < 0xa0));
    })
    .join("");
  return redact(clean).slice(0, max);
}

/** A request's id: stable for one attempt's one request. */
export function requestIdFor(jobId: string, attemptId: string, kind: string, text: string): string {
  return `req-${createHash("sha256")
    .update(`${jobId}\n${attemptId}\n${kind}\n${text}`)
    .digest("hex")
    .slice(0, 32)}`;
}

export const RequestId = z.string().regex(/^req-[0-9a-f]{32}$/, "a request id");

export const AnswerSchema = z
  .object({
    schema: z.literal(ANSWER_SCHEMA),
    answerId: z.string().uuid(),
    nonce: z.string().regex(/^[0-9a-f]{32}$/),
    repository: RepositoryName,
    repositoryId: GitHubId,
    jobId: z.string().regex(/^job-[0-9a-f]{32}$/),
    issue: Positive,
    specDigest: Sha64,
    requestId: RequestId,
    /** The checkout head the request was made at: an answer to another state is refused. */
    head: Sha40,
    /** The answer in plain text, or (revision 2, R7) `sealedText`: one of them, never both. */
    text: z.string().min(1).max(4000).optional(),
    sealedText: SealedSchema.optional(),
    issuedAt: IsoTime,
    expiresAt: IsoTime,
  })
  .strict()
  .refine(
    (a) => Date.parse(a.expiresAt) - Date.parse(a.issuedAt) <= MAX_ANSWER_LIFETIME_MS,
    "an answer lives at most 7 days",
  )
  .refine((a) => Date.parse(a.expiresAt) > Date.parse(a.issuedAt), "expires after it is issued")
  .refine(
    (a) => (a.text === undefined) !== (a.sealedText === undefined),
    "text or sealedText, one of them",
  );

/** What a sealed answer's seal binds: the request it answers and the answer's own id. */
export function answerBinding(a: {
  repositoryId: number | string;
  jobId: string;
  requestId: string;
  head: string;
  answerId: string;
}): string {
  return [
    "comforge-dispatch-answer/v1",
    String(a.repositoryId),
    a.jobId,
    a.requestId,
    a.head,
    a.answerId,
  ].join("\n");
}

/**
 * For a host (revision 2, R7): the answer's text sealed to the dispatcher's own answer key
 * (`doctor` names it), so the answer never sits in a comment in plain text.
 */
export function sealAnswerText(
  dispatcherPublicKeyPem: string,
  text: string,
  answer: Parameters<typeof answerBinding>[0],
): Sealed {
  return seal(dispatcherPublicKeyPem, text, answerBinding(answer));
}
export type Answer = z.infer<typeof AnswerSchema>;

export const AnswerEnvelopeSchema = z
  .object({
    answer: z.unknown(),
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    signature: z.string().regex(/^[A-Za-z0-9_-]{40,200}$/),
  })
  .strict();
export interface AnswerEnvelope {
  answer: Answer;
  keyId: string;
  signature: string;
}

export const answerSigningBytes = (a: Answer): Buffer =>
  Buffer.from(`${ANSWER_SCHEMA}\n${canonicalJson(a)}`, "utf8");

/** A host prepares an answer: validated, with the exact bytes its signer signs. */
export function prepareAnswer(input: unknown): { answer: Answer; signingBytes: Uint8Array } {
  const parsed = AnswerSchema.safeParse(input);
  if (!parsed.success)
    throw new AnswerRefusal("answer-malformed", "not a dispatch answer", {
      issue: parsed.error.issues[0]?.message ?? null,
    });
  return { answer: parsed.data, signingBytes: new Uint8Array(answerSigningBytes(parsed.data)) };
}

/** Signs through a host's own signer; the result is checked against its public key. */
export async function signAnswerThrough(
  answer: Answer,
  port: { keyId: string; sign(bytes: Uint8Array): Promise<Uint8Array> | Uint8Array },
  publicKeyPem: string,
): Promise<AnswerEnvelope> {
  if (keyIdFor(publicKeyPem) !== port.keyId)
    throw new AnswerRefusal("answer-untrusted", "the signer's key id does not match its key");
  const bytes = prepareAnswer(answer).signingBytes;
  const signature = Buffer.from(await port.sign(bytes)).toString("base64url");
  if (!verify(null, bytes, createPublicKey(publicKeyPem), Buffer.from(signature, "base64url")))
    throw new AnswerRefusal(
      "answer-untrusted",
      "the signer returned a signature that does not verify",
    );
  return { answer, keyId: port.keyId, signature };
}

/** Form, key, signature and lifetime: binding to a request is the dispatcher's. */
export function verifyAnswer(
  raw: unknown,
  trusted: readonly { keyId: string; publicKeyPem: string }[],
  now: Date,
): { answer: Answer; keyId: string } {
  const env = AnswerEnvelopeSchema.safeParse(raw);
  if (!env.success) throw new AnswerRefusal("answer-malformed", "not an answer envelope");
  const parsed = AnswerSchema.safeParse(env.data.answer);
  if (!parsed.success)
    throw new AnswerRefusal("answer-malformed", "the answer does not match its schema");
  const key = trusted.find((k) => k.keyId === env.data.keyId);
  if (!key) throw new AnswerRefusal("answer-untrusted", "signed by a key that is not trusted");
  let ok = false;
  try {
    ok =
      keyIdFor(key.publicKeyPem) === key.keyId &&
      verify(
        null,
        answerSigningBytes(parsed.data),
        createPublicKey(key.publicKeyPem),
        Buffer.from(env.data.signature, "base64url"),
      );
  } catch {
    ok = false;
  }
  if (!ok) throw new AnswerRefusal("answer-untrusted", "the answer signature is invalid");
  if (Date.parse(parsed.data.issuedAt) > now.getTime() + 5 * 60_000)
    throw new AnswerRefusal("answer-mismatch", "the answer is issued in the future");
  if (Date.parse(parsed.data.expiresAt) <= now.getTime())
    throw new AnswerRefusal("answer-expired", "the answer has expired");
  return { answer: parsed.data, keyId: env.data.keyId };
}

/** The issue comment a host publishes for an answer: the envelope, and nothing it says is authority. */
export function answerComment(envelope: AnswerEnvelope): { body: string } {
  const json = JSON.stringify(envelope);
  if (json.length > 8192) throw new Error("the answer is too large for a comment");
  return {
    body: [
      `Owner-signed answer to dispatch request \`${envelope.answer.requestId}\` of job \`${envelope.answer.jobId}\`.`,
      "A local dispatcher verifies the signature against its owner's pinned keys; an answer grants no permission, launch or delivery.",
      "",
      `<!-- ${ANSWER_MARKER} -->`,
      "```json",
      json,
      "```",
    ].join("\n"),
  };
}

/** Answer envelopes in a comment body: candidates for `verifyAnswer`, nothing more. */
export function answersInComment(body: string): unknown[] {
  if (body.length > 65_536 || !body.includes(ANSWER_MARKER)) return [];
  const out: unknown[] = [];
  const pattern = /<!--\s*comforge-dispatch-answer:v1\s*-->\s*```json\s*\n([\s\S]{1,8192}?)\n```/g;
  for (const match of body.matchAll(pattern)) {
    try {
      const value: unknown = JSON.parse(match[1] as string);
      if (value && typeof value === "object" && !Array.isArray(value)) out.push(value);
    } catch {
      // Not JSON.
    }
    if (out.length >= 4) break;
  }
  return out;
}

/** The answer's digest: what the journal records instead of its text. */
export const answerDigest = (text: string) => createHash("sha256").update(text).digest("hex");

// --- Remote delivery of a request's detail (issue #175, owner revision 2, R7) ------------------

/**
 * A request's detail (its sanitized text, options and capability), sealed to one host's pinned
 * recipient key and sent only to a webhook target that names that key. Everything else that
 * leaves the dispatcher about a request (events, the feed) carries its id, kind and state only.
 * The seal's binding is the request's exact identity, so a detail cannot be moved to another
 * request, job, repository, head or expiry; the event id is derived from the request and the
 * recipient, so a repeat is a duplicate.
 */
export const INTERVENTION_DETAIL_EVENT_TYPE = "io.comforge.dispatch.intervention.detail.v1";

export interface InterventionDetailEvent {
  specversion: "1.0";
  id: string;
  source: string;
  type: typeof INTERVENTION_DETAIL_EVENT_TYPE;
  subject: string;
  time: string;
  datacontenttype: "application/json";
  data: {
    schemaVersion: 1;
    repositoryId: string;
    repository: string;
    jobId: string;
    requestId: string;
    kind: InterventionKind;
    specDigest: string;
    head: string;
    attempt: number;
    expiresAt: string;
    sealed: Sealed;
    /**
     * Issue #181 (9): the dispatcher's Ed25519 signature over the detail (its id, every identity
     * the seal binds, the attempt and the sealed bytes), when the operator configured a signing
     * key. A host that pins the dispatcher's public key refuses a detail without it.
     */
    signature?: DetailSignature;
  };
}

export const DETAIL_SIGNATURE_ALG = "ed25519";

export const DetailSignatureSchema = z
  .object({
    alg: z.literal(DETAIL_SIGNATURE_ALG),
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    value: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
export type DetailSignature = z.infer<typeof DetailSignatureSchema>;

/** The id of a dispatcher's detail-signing public key: SHA-256 of its SPKI DER, 16 hex digits. */
export function detailSigningKeyId(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex").slice(0, 16);
}

/**
 * Issue #181 (9): a new Ed25519 key pair for a dispatcher to sign intervention details with. The
 * private key stays with the dispatcher (a file outside every checkout, readable by its user
 * only); a host pins the public key.
 */
export function generateDetailSigningKeys(): {
  publicKeyPem: string;
  privateKeyPem: string;
  keyId: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    publicKeyPem,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    keyId: detailSigningKeyId(publicKeyPem),
  };
}

/** What a detail's signature covers: its id, the seal's binding, the attempt and the sealed bytes. */
function detailSigningBytes(
  id: string,
  d: Omit<InterventionDetailEvent["data"], "signature" | "sealed"> & { sealed: Sealed },
): Buffer {
  return Buffer.from(
    [
      "comforge-dispatch-intervention-signature/v1",
      id,
      interventionBinding(d),
      String(d.attempt),
      d.sealed.alg,
      d.sealed.recipientKeyId,
      d.sealed.ephemeralPublicKey,
      d.sealed.nonce,
      d.sealed.ciphertext,
    ].join("\n"),
    "utf8",
  );
}

/** What the seal binds: every identity the detail belongs to. */
export function interventionBinding(d: {
  repositoryId: string | number;
  jobId: string;
  requestId: string;
  kind: string;
  specDigest: string;
  head: string;
  expiresAt: string;
}): string {
  return [
    "comforge-dispatch-intervention/v1",
    String(d.repositoryId),
    d.jobId,
    d.requestId,
    d.kind,
    d.specDigest,
    d.head,
    d.expiresAt,
  ].join("\n");
}

const detailId = (requestId: string, recipientKeyId: string) =>
  `detail-${createHash("sha256").update(`${requestId}\n${recipientKeyId}`).digest("hex").slice(0, 40)}`;

export function interventionDetailEvent(
  r: {
    requestId: string;
    kind: InterventionKind;
    text: string;
    options: readonly string[];
    capability: string | null;
    attempt: number;
    specDigest: string;
    head: string;
    createdAt: string;
    expiresAt: string;
  },
  context: { repositoryId: number; repository: string; jobId: string },
  recipient: { publicKeyPem: string },
  /** Issue #181 (9): the dispatcher's Ed25519 signing key; absent: the detail is not signed. */
  signer?: { privateKeyPem: string },
): InterventionDetailEvent {
  const data = {
    schemaVersion: 1 as const,
    repositoryId: String(context.repositoryId),
    repository: context.repository,
    jobId: context.jobId,
    requestId: r.requestId,
    kind: r.kind,
    specDigest: r.specDigest,
    head: r.head,
    attempt: r.attempt,
    expiresAt: r.expiresAt,
  };
  const plaintext = JSON.stringify({
    requestId: r.requestId,
    kind: r.kind,
    text: sanitizeText(r.text, 2000),
    options: r.options.map((o) => sanitizeText(o, 200)).slice(0, 8),
    capability: r.capability ? sanitizeText(r.capability, 200) : null,
  });
  const sealed = seal(recipient.publicKeyPem, plaintext, interventionBinding(data));
  const id = detailId(r.requestId, sealed.recipientKeyId);
  let signature: DetailSignature | undefined;
  if (signer) {
    const key = createPrivateKey(signer.privateKeyPem);
    if (key.asymmetricKeyType !== "ed25519")
      throw new Error("the detail signing key is not Ed25519");
    const publicKeyPem = createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
    signature = {
      alg: DETAIL_SIGNATURE_ALG,
      keyId: detailSigningKeyId(publicKeyPem),
      value: sign(null, detailSigningBytes(id, { ...data, sealed }), key).toString("base64url"),
    };
  }
  return {
    specversion: "1.0",
    id,
    source: `urn:comforge:repository:${context.repositoryId}:dispatcher`,
    type: INTERVENTION_DETAIL_EVENT_TYPE,
    subject: `jobs/${context.jobId}`,
    time: r.createdAt,
    datacontenttype: "application/json",
    data: { ...data, sealed, ...(signature ? { signature } : {}) },
  };
}

export const detailEventKey = (e: Pick<InterventionDetailEvent, "time" | "id">): string =>
  `${e.time}|00|${e.id}`;

const DetailEnvelope = z
  .object({
    specversion: z.literal("1.0"),
    id: z.string().regex(/^detail-[0-9a-f]{40}$/),
    source: z.string().max(120),
    type: z.literal(INTERVENTION_DETAIL_EVENT_TYPE),
    subject: z.string().max(100),
    time: IsoTime,
    datacontenttype: z.literal("application/json"),
    data: z
      .object({
        schemaVersion: z.literal(1),
        repositoryId: z.string().regex(/^[1-9]\d{0,15}$/),
        repository: RepositoryName,
        jobId: z.string().regex(/^job-[0-9a-f]{32}$/),
        requestId: RequestId,
        kind: z.enum(INTERVENTION_KINDS),
        specDigest: Sha64,
        head: Sha40,
        attempt: z.number().int().min(1).max(100),
        expiresAt: IsoTime,
        sealed: SealedSchema,
        signature: DetailSignatureSchema.optional(),
      })
      .strict(),
  })
  .strict();

/** A detail event as the contract allows it (shape, subject, source, id); never opened here. */
export function parseInterventionDetailEvent(
  raw: unknown,
): { ok: true; event: InterventionDetailEvent } | { ok: false; field: string } {
  const r = DetailEnvelope.safeParse(raw);
  if (!r.success) {
    const p = r.error.issues[0]?.path ?? [];
    return {
      ok: false,
      field: p[0] === "data" ? `data.${String(p[1] ?? "")}` : String(p[0] ?? "envelope"),
    };
  }
  const e = r.data;
  if (e.source !== `urn:comforge:repository:${e.data.repositoryId}:dispatcher`)
    return { ok: false, field: "source" };
  if (e.subject !== `jobs/${e.data.jobId}`) return { ok: false, field: "subject" };
  if (e.id !== detailId(e.data.requestId, e.data.sealed.recipientKeyId))
    return { ok: false, field: "id" };
  return { ok: true, event: e as InterventionDetailEvent };
}

/** The sealed payload's own shape: checked after opening, never trusted as is. */
const DetailPayload = z
  .object({
    requestId: RequestId,
    kind: z.enum(INTERVENTION_KINDS),
    text: z.string().max(4000),
    options: z.array(z.string().max(400)).max(8),
    capability: z.string().max(400).nullable(),
  })
  .strict();

/** Why a host could not read a request's detail (closed codes). */
export type DetailRefusal =
  | "detail-malformed"
  | "detail-mismatch"
  | "detail-expired"
  | "detail-wrong-recipient"
  | "detail-undecryptable"
  /** Issue #181 (9): the host pins dispatcher keys and the detail carries no signature. */
  | "detail-unsigned"
  /** Issue #181 (9): signed by no pinned dispatcher key, or the signature does not verify. */
  | "detail-signature-invalid";

/**
 * The host's side: checks a detail event against the request it expects (repository, job,
 * request, and the head when it knows it), refuses an expired one, opens the seal with its own
 * private key under the exact binding, and returns the request's text as untrusted, bounded,
 * sanitized data. Never an instruction.
 *
 * `expect.head` is the head the request was made at: `JobSummary.intervention.head`, or the
 * `head` of the note that announced the request (issue #181 (8)). It is not `JobSummary.head`,
 * which moves only when the job is verified, so a request made after the agent's first commit
 * would never match it.
 *
 * Issue #181 (9): the seal makes a detail confidential to the host, not authentic: anyone who
 * holds the webhook secret can seal a well-formed detail. Pass the dispatcher's pinned public
 * key(s) as `trust.dispatcherKeys` and a detail opens only when one of them signed it; without
 * `trust`, a signature is not checked (the behaviour before), and the detail's text is to be
 * shown as not authenticated.
 */
export function openInterventionDetail(
  raw: unknown,
  recipientPrivateKeyPem: string,
  /** From the host's own job record: every field is compared (review of revision 2). */
  expect: {
    repositoryId: number | string;
    jobId: string;
    requestId: string;
    head: string;
    specDigest: string;
  },
  now: number,
  trust?: { dispatcherKeys: readonly string[] },
):
  | {
      ok: true;
      detail: {
        requestId: string;
        kind: InterventionKind;
        text: string;
        options: string[];
        capability: string | null;
        head: string;
        expiresAt: string;
        untrusted: true;
        authenticated: boolean;
      };
    }
  | { ok: false; reason: DetailRefusal } {
  const p = parseInterventionDetailEvent(raw);
  if (!p.ok) return { ok: false, reason: "detail-malformed" };
  const d = p.event.data;
  if (
    d.repositoryId !== String(expect.repositoryId) ||
    d.jobId !== expect.jobId ||
    d.requestId !== expect.requestId ||
    d.head !== expect.head ||
    d.specDigest !== expect.specDigest
  )
    return { ok: false, reason: "detail-mismatch" };
  if (Date.parse(d.expiresAt) <= now) return { ok: false, reason: "detail-expired" };
  if (trust) {
    // Fail closed: a host that pins keys accepts nothing it cannot verify against one of them.
    if (!d.signature) return { ok: false, reason: "detail-unsigned" };
    const sig = d.signature;
    let pinned: string | undefined;
    for (const pem of trust.dispatcherKeys) {
      try {
        if (detailSigningKeyId(pem) === sig.keyId) pinned = pem;
      } catch {
        // A pinned key that does not parse verifies nothing.
      }
    }
    let valid = false;
    if (pinned)
      try {
        const key = createPublicKey(pinned);
        valid =
          key.asymmetricKeyType === "ed25519" &&
          verify(null, detailSigningBytes(p.event.id, d), key, Buffer.from(sig.value, "base64url"));
      } catch {
        valid = false;
      }
    if (!valid) return { ok: false, reason: "detail-signature-invalid" };
  }
  let text: string;
  try {
    text = openSeal(d.sealed, recipientPrivateKeyPem, interventionBinding(d));
  } catch (error) {
    if (error instanceof SealError)
      return {
        ok: false,
        reason:
          error.reason === "seal-wrong-recipient"
            ? "detail-wrong-recipient"
            : "detail-undecryptable",
      };
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "detail-malformed" };
  }
  const shape = DetailPayload.safeParse(parsed);
  if (!shape.success) return { ok: false, reason: "detail-malformed" };
  const body = shape.data;
  if (body.requestId !== d.requestId || body.kind !== d.kind)
    return { ok: false, reason: "detail-mismatch" };
  return {
    ok: true,
    detail: {
      requestId: d.requestId,
      kind: d.kind,
      text: sanitizeText(String(body.text ?? ""), 2000),
      options: (Array.isArray(body.options) ? body.options : [])
        .slice(0, 8)
        .map((o) => sanitizeText(String(o), 200)),
      capability: typeof body.capability === "string" ? sanitizeText(body.capability, 200) : null,
      head: d.head,
      expiresAt: d.expiresAt,
      untrusted: true,
      /** Issue #181 (9): opened under pinned dispatcher keys, and one of them signed it. */
      authenticated: trust !== undefined,
    },
  };
}
