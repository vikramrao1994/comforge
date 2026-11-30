/**
 * Cost: none — signature verification and file bookkeeping
 *
 * The owner's scoped run authorization and the run ledger.
 *
 * An authorization is Ed25519-signed canonical JSON naming exactly what may run: protocol and
 * schedule digests, phase, run and attempt counts, client version, model, isolation profile
 * (with any residual risk accepted by name), hard and soft limits, concurrency, expiry, and
 * separately an embedding cap. Subscription mode is the default and carries no spend budget;
 * API mode needs its own budget block and is never a fallback. Every field is checked before
 * the first process starts.
 *
 * The ledger is append-only (`attempts.jsonl`) plus one result file per completed run, written
 * by rename. A resumed campaign never repeats a completed run; an attempt that started and
 * never finished is recorded as abandoned and counts against the limits.
 */
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { canonicalJson } from "../../prng.ts";

export const AUTHORIZATION_SCHEMA = "e2e-001-run-authorization/v1";
/**
 * The 1.x stages (optional future research), the compact schedule's stages (compact.json) and the
 * governance schedule's stages (governance.json).
 */
export const PHASES = [
  "smoke",
  "pilot",
  "exploratory",
  "confirmatory",
  "compact-smoke",
  "compact-pilot",
  "compact-final",
  "governance-diagnostic",
  "governance",
] as const;
export type Phase = (typeof PHASES)[number];
/** A stage of a staged schedule file: exact run count, bounded retries, pinned evaluator. */
export const isCompactPhase = (p: Phase) => p.startsWith("compact-") || p.startsWith("governance");
export const ISOLATION_PROFILES = [
  "owner-sandboxed",
  "owner-sandboxed-egress-allowlist",
  "worker-user",
] as const;
export type IsolationProfile = (typeof ISOLATION_PROFILES)[number];
/** What `owner-sandboxed` cannot prevent; a live run under it must accept each by name. */
export const OWNER_SANDBOXED_RESIDUALS = [
  "subscription-keychain-reachable-by-agent-tools",
  "https-to-any-host",
] as const;
/**
 * The egress-allowlist profile replaces "HTTPS to any host" with the proxy's named hosts. The
 * keychain stays reachable (only a separate OS user removes it), allowed hosts are reachable by
 * the agent's tools too, and the system resolver still answers DNS queries.
 */
export const EGRESS_ALLOWLIST_RESIDUALS = [
  "subscription-keychain-reachable-by-agent-tools",
  "allowlisted-hosts-reachable-by-agent-tools",
  "dns-queries-to-system-resolver",
] as const;
export const RESIDUALS_BY_PROFILE: Record<IsolationProfile, readonly string[]> = {
  "owner-sandboxed": OWNER_SANDBOXED_RESIDUALS,
  "owner-sandboxed-egress-allowlist": EGRESS_ALLOWLIST_RESIDUALS,
  "worker-user": [],
};

export interface RunAuthorization {
  schema: typeof AUTHORIZATION_SCHEMA;
  authorizationId: string;
  mode: "subscription" | "api";
  protocolDigest: string;
  scheduleDigest: string;
  phase: Phase;
  maxRuns: number;
  maxAttemptsPerRun: number;
  client: { name: "claude-code"; version: string };
  model: string;
  isolation: IsolationProfile;
  acceptedResiduals: string[];
  /**
   * Attempts allowed beyond the planned runs (a retry, or a resume after a quota stop). Compact
   * stages require it, bounded by the stage's `maxRetries`; it never adds a run to the schedule.
   */
  retryBudget?: number;
  limits: {
    wallMsPerSession: number;
    inactivityMs: number;
    softMaxTurns: number | null;
    softMaxContextTokens: number | null;
  };
  concurrency: 1;
  embedding: null | { model: string; maxCalls: number; maxInputTokens: number; maxUsd: number };
  api: null | { budgetUsd: number; perRunMaxUsd: number };
  dataBoundary: "synthetic fixtures only";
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

export function signAuthorization(a: RunAuthorization, privateKeyPem: string) {
  return {
    authorization: a,
    signature: sign(null, Buffer.from(canonicalJson(a)), createPrivateKey(privateKeyPem)).toString(
      "base64",
    ),
  };
}

export interface Expected {
  protocolDigest: string;
  scheduleDigest: string;
  phase: Phase;
  runs: number;
  clientVersion: string | null;
  model: string;
  now: Date;
  needsEmbedding: boolean;
  /** Compact stages: maxRuns must equal the planned runs, and retryBudget is bounded. */
  compact?: { maxRetries: number };
}

/** The verified authorization, or a refusal naming the first field that does not match. */
export function verifyAuthorization(
  text: string | null,
  publicKeyPem: string | null,
  e: Expected,
): RunAuthorization {
  const refuse = (code: string, m: string): never => {
    throw new AuthorizationRefusal(code, m);
  };
  if (!text) refuse("missing-authorization", "a live run needs a signed authorization file");
  if (!publicKeyPem) refuse("missing-key", "a live run needs the owner's public key");
  let file: { authorization: RunAuthorization; signature: string };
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
  if (a.protocolDigest !== e.protocolDigest)
    refuse("protocol-mismatch", "the protocol changed since it was authorized");
  if (a.scheduleDigest !== e.scheduleDigest)
    refuse("schedule-mismatch", "the schedule is not the authorized one");
  if (a.phase !== e.phase)
    refuse("phase-mismatch", `authorized phase ${a.phase}, requested ${e.phase}`);
  if (e.runs > a.maxRuns) refuse("run-count", `${e.runs} planned runs exceed maxRuns ${a.maxRuns}`);
  if (a.client?.name !== "claude-code" || a.client.version !== e.clientVersion)
    refuse(
      "client-mismatch",
      `installed client ${e.clientVersion} is not the authorized ${a.client?.version}`,
    );
  if (a.model !== e.model)
    refuse("model-mismatch", `model ${e.model} is not the authorized ${a.model}`);
  if (a.concurrency !== 1) refuse("concurrency", "only one run at a time is supported");
  if (a.dataBoundary !== "synthetic fixtures only")
    refuse("data-boundary", "the data boundary must be synthetic fixtures only");
  if (!(ISOLATION_PROFILES as readonly string[]).includes(a.isolation))
    refuse("isolation", `unknown isolation ${a.isolation}`);
  if (a.isolation === "worker-user")
    refuse(
      "isolation-unavailable",
      "the worker-user profile needs an owner-provisioned OS account; not implemented by this runner",
    );
  const missing = RESIDUALS_BY_PROFILE[a.isolation].filter(
    (r) => !a.acceptedResiduals?.includes(r),
  );
  if (missing.length)
    refuse(
      "residuals-not-accepted",
      `${a.isolation} needs these residuals accepted by name: ${missing.join(", ")}`,
    );
  if (e.compact) {
    if (a.maxRuns !== e.runs)
      refuse("run-count", `a compact stage authorizes exactly its ${e.runs} planned runs`);
    const r = a.retryBudget;
    if (!(Number.isInteger(r) && (r as number) >= 0 && (r as number) <= e.compact.maxRetries))
      refuse("retry-budget", `retryBudget must be an integer 0–${e.compact.maxRetries}`);
  } else if (a.retryBudget !== undefined && a.retryBudget !== 0)
    refuse("retry-budget", "only compact stages carry a retry budget");
  const l = a.limits;
  if (!l || !(l.wallMsPerSession > 0 && l.wallMsPerSession <= 3_600_000) || !(l.inactivityMs > 0))
    refuse("limits", "wall-clock and inactivity limits are required");
  if (a.mode === "api" && !a.api) refuse("api-budget", "API mode needs its own budget block");
  if (a.mode === "subscription" && a.api)
    refuse("api-budget", "subscription mode carries no API budget");
  if (e.needsEmbedding && !a.embedding)
    refuse("embedding", "the hybrid arm needs a separately capped embedding authorization");
  if (!(a.maxAttemptsPerRun >= 1 && a.maxAttemptsPerRun <= 3))
    refuse("attempts", "maxAttemptsPerRun must be 1–3");
  return a;
}

export type AttemptEvent =
  | { event: "started"; runId: string; attempt: number; at: string }
  | { event: "completed" | "stopped"; runId: string; attempt: number; at: string; reason: string };

export class RunLedger {
  private readonly file: string;
  constructor(
    readonly dir: string,
    readonly authorizationId: string,
  ) {
    mkdirSync(path.join(dir, "results"), { recursive: true });
    this.file = path.join(dir, `attempts.${authorizationId}.jsonl`);
  }
  events(): AttemptEvent[] {
    if (!existsSync(this.file)) return [];
    return readFileSync(this.file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as AttemptEvent);
  }
  completed(runId: string) {
    return existsSync(path.join(this.dir, "results", `${runId}.json`));
  }
  /** Attempts that started and never reached a terminal event (the process died). */
  abandoned(): { runId: string; attempt: number }[] {
    const ev = this.events();
    return ev
      .filter((e) => e.event === "started")
      .filter(
        (s) =>
          !ev.some((t) => t.event !== "started" && t.runId === s.runId && t.attempt === s.attempt),
      )
      .map((s) => ({ runId: s.runId, attempt: s.attempt }));
  }
  /** Records the start before anything is spawned; refuses past the authorized limits. */
  reserve(runId: string, a: RunAuthorization, now = new Date()): number {
    const ev = this.events();
    const started = ev.filter((e) => e.event === "started");
    if (started.length >= a.maxRuns + (a.retryBudget ?? 0))
      throw new AuthorizationRefusal(
        "run-count",
        "the authorized attempts (maxRuns plus retryBudget) are used up",
      );
    const mine = started.filter((e) => e.runId === runId).length;
    if (mine >= a.maxAttemptsPerRun)
      throw new AuthorizationRefusal("attempts", `${runId} reached maxAttemptsPerRun`);
    const attempt = mine + 1;
    appendFileSync(
      this.file,
      `${JSON.stringify({ event: "started", runId, attempt, at: now.toISOString() })}\n`,
    );
    return attempt;
  }
  finish(runId: string, attempt: number, reason: string, result: unknown | null, now = new Date()) {
    if (result !== null) {
      const final = path.join(this.dir, "results", `${runId}.json`);
      writeFileSync(`${final}.tmp`, `${JSON.stringify(result, null, 2)}\n`);
      renameSync(`${final}.tmp`, final);
    }
    appendFileSync(
      this.file,
      `${JSON.stringify({ event: result !== null ? "completed" : "stopped", runId, attempt, at: now.toISOString(), reason })}\n`,
    );
  }
}
