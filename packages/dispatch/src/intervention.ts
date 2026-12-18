import { createHash, createPublicKey, verify } from "node:crypto";
import { canonicalJson, keyIdFor } from "@comforge/core";
import { z } from "zod";
import { GitHubId, IsoTime, Positive, RepositoryName, Sha40, Sha64 } from "./model.ts";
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
    text: z.string().min(1).max(4000),
    issuedAt: IsoTime,
    expiresAt: IsoTime,
  })
  .strict()
  .refine(
    (a) => Date.parse(a.expiresAt) - Date.parse(a.issuedAt) <= MAX_ANSWER_LIFETIME_MS,
    "an answer lives at most 7 days",
  )
  .refine((a) => Date.parse(a.expiresAt) > Date.parse(a.issuedAt), "expires after it is issued");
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
