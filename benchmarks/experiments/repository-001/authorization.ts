/**
 * Cost: none — signature checks over a JSON file
 *
 * A repository-001 run needs an owner-signed authorization (Ed25519, the owner's key, never the
 * agent's) that binds the private plan by digest, the exact client, model and package versions,
 * the run count, the limits, the isolation and its named residuals, the embedding cap and the
 * approved data boundary. The runner refuses on the first field that does not match; nothing
 * here can widen what the owner signed.
 */
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { canonicalJson } from "../../prng.ts";
import { EGRESS_ALLOWLIST_RESIDUALS } from "../e2e-001/authorization.ts";

export const AUTHORIZATION_SCHEMA = "repository-001-run-authorization/v1";
export const EMBEDDING_RESIDUAL = "embedding-credential-readable-by-agent-tools";

export interface RepositoryAuthorization {
  schema: typeof AUTHORIZATION_SCHEMA;
  authorizationId: string;
  stage: "smoke" | "comparative";
  /** SHA-256 of the private plan file the runner reads. */
  planDigest: string;
  maxRuns: number;
  maxAttemptsPerRun: number;
  retryBudget: number;
  client: { name: "claude-code"; version: string };
  model: string;
  packages: Record<string, string>;
  isolation: "owner-sandboxed-egress-allowlist";
  acceptedResiduals: string[];
  limits: {
    wallMsPerSession: number;
    inactivityMs: number;
    softMaxTurns: number;
    softMaxContextTokens: number | null;
  };
  concurrency: 1;
  embedding: null | { model: string; maxCalls: number; maxInputTokens: number; maxUsd: number };
  dataBoundary: {
    kind: "approved-private-repository";
    repository: string;
    commit: string;
    providers: string[];
    excluded: string[];
    retention: string;
    publication: "sanitized-aggregates-only";
  };
  expiresAt: string;
}

export class AuthorizationRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function signAuthorization(a: RepositoryAuthorization, privateKeyPem: string) {
  return {
    authorization: a,
    signature: sign(null, Buffer.from(canonicalJson(a)), createPrivateKey(privateKeyPem)).toString(
      "base64",
    ),
  };
}

export interface Expected {
  stage: RepositoryAuthorization["stage"];
  planDigest: string;
  runs: number;
  clientVersion: string | null;
  model: string;
  packages: Record<string, string>;
  repository: string;
  commit: string;
  needsEmbedding: boolean;
  now: Date;
}

export function verifyAuthorization(
  text: string | null,
  publicKeyPem: string | null,
  e: Expected,
): RepositoryAuthorization {
  const refuse = (code: string, m: string): never => {
    throw new AuthorizationRefusal(code, m);
  };
  if (!text) refuse("missing-authorization", "a live run needs a signed authorization file");
  if (!publicKeyPem) refuse("missing-key", "a live run needs the owner's public key");
  let file: { authorization: RepositoryAuthorization; signature: string };
  try {
    file = JSON.parse(text as string);
  } catch {
    return refuse("malformed", "the authorization is not JSON");
  }
  const a = file.authorization;
  let valid = false;
  try {
    valid = verify(
      null,
      Buffer.from(canonicalJson(a)),
      createPublicKey(publicKeyPem as string),
      Buffer.from(file.signature, "base64"),
    );
  } catch {}
  if (!valid) refuse("invalid-signature", "the signature does not verify against the given key");
  if (a.schema !== AUTHORIZATION_SCHEMA) refuse("schema", `unknown schema ${a.schema}`);
  if (Date.parse(a.expiresAt) <= e.now.getTime())
    refuse("expired", "the authorization has expired");
  if (a.stage !== e.stage)
    refuse("stage-mismatch", `authorized stage ${a.stage}, requested ${e.stage}`);
  if (a.planDigest !== e.planDigest)
    refuse("plan-mismatch", "the private plan changed since it was authorized");
  if (a.maxRuns !== e.runs)
    refuse("run-count", `the stage plans ${e.runs} runs; the authorization names ${a.maxRuns}`);
  if (!(Number.isInteger(a.retryBudget) && a.retryBudget >= 0 && a.retryBudget <= 2))
    refuse("retry-budget", "retryBudget must be an integer 0–2");
  if (!(a.maxAttemptsPerRun >= 1 && a.maxAttemptsPerRun <= 2))
    refuse("attempts", "maxAttemptsPerRun must be 1–2");
  if (a.client?.name !== "claude-code" || a.client.version !== e.clientVersion)
    refuse(
      "client-mismatch",
      `installed client ${e.clientVersion} is not the authorized ${a.client?.version}`,
    );
  if (a.model !== e.model)
    refuse("model-mismatch", `model ${e.model} is not the authorized ${a.model}`);
  for (const [name, version] of Object.entries(e.packages))
    if (a.packages?.[name] !== version)
      refuse("package-mismatch", `${name} ${version} is not the authorized ${a.packages?.[name]}`);
  if (a.concurrency !== 1) refuse("concurrency", "only one run at a time is supported");
  if (a.isolation !== "owner-sandboxed-egress-allowlist")
    refuse("isolation", "only owner-sandboxed-egress-allowlist is implemented");
  const residuals = [
    ...EGRESS_ALLOWLIST_RESIDUALS,
    ...(e.needsEmbedding ? [EMBEDDING_RESIDUAL] : []),
  ];
  const missing = residuals.filter((r) => !a.acceptedResiduals?.includes(r));
  if (missing.length) refuse("residuals-not-accepted", `accept by name: ${missing.join(", ")}`);
  const d = a.dataBoundary;
  if (d?.kind !== "approved-private-repository")
    refuse("data-boundary", "the data boundary is not an approved private repository");
  if (d.repository !== e.repository || d.commit !== e.commit)
    refuse("data-boundary", "the authorized repository or commit is not the plan's");
  if (d.publication !== "sanitized-aggregates-only")
    refuse("data-boundary", "publication must be sanitized aggregates only");
  if (!d.providers?.includes("anthropic-subscription"))
    refuse("data-boundary", "the model provider must be the subscription");
  if (e.needsEmbedding) {
    if (!a.embedding)
      refuse("embedding", "the hybrid arm needs a separately capped embedding authorization");
    if (!d.providers.includes("openai-embeddings"))
      refuse("data-boundary", "query embedding needs openai-embeddings among the providers");
  }
  const l = a.limits;
  if (
    !l ||
    !(l.wallMsPerSession > 0 && l.wallMsPerSession <= 3_600_000) ||
    !(l.inactivityMs > 0) ||
    !(l.softMaxTurns > 0)
  )
    refuse("limits", "wall-clock, inactivity and turn limits are required");
  return a;
}
