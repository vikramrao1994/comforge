/**
 * Control state the operator keeps outside any Worker version: which snapshots are revoked and the
 * minimum corpus policy version that may be served. It lives in the `KNOWLEDGE_CONTROL` KV
 * namespace under one key, so a rollback to an older Worker version (and its older snapshot) is
 * still checked against today's revocations: a privacy removal cannot be undone by a rollback.
 *
 * This code only reads it. The binding itself could write (KV bindings are read-write); no code
 * path does (test/control.test.ts scans the source), and the operator runbook keeps writes to the
 * dashboard or `wrangler kv` under the owner's credential. Missing or invalid state serves
 * nothing: an unreadable revocation list is not an empty one.
 */
import type { Env } from "./env.ts";
import type { Manifest } from "./snapshotFormat.ts";

export const CONTROL_KEY = "control/v1";
export const CONTROL_SCHEMA = "comforge-knowledge-mcp-control/v1";

export interface ControlState {
  schema: typeof CONTROL_SCHEMA;
  /** Logical digests (manifest.bundle.logicalDigest) that may never be served again. */
  revokedLogicalDigests: string[];
  /** Commits whose snapshots may never be served again. */
  revokedRevisions: string[];
  /** Snapshots built under an older corpus policy version are refused. */
  minimumPolicyVersion: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX40 = /^[0-9a-f]{40}$/;

export function parseControl(value: unknown): ControlState | null {
  const v = value as ControlState;
  if (
    !v ||
    typeof v !== "object" ||
    v.schema !== CONTROL_SCHEMA ||
    !Array.isArray(v.revokedLogicalDigests) ||
    !v.revokedLogicalDigests.every((d) => typeof d === "string" && HEX64.test(d)) ||
    !Array.isArray(v.revokedRevisions) ||
    !v.revokedRevisions.every((d) => typeof d === "string" && HEX40.test(d)) ||
    !Number.isInteger(v.minimumPolicyVersion) ||
    v.minimumPolicyVersion < 1 ||
    Object.keys(v).some(
      (k) =>
        !["schema", "revokedLogicalDigests", "revokedRevisions", "minimumPolicyVersion"].includes(
          k,
        ),
    )
  )
    return null;
  return v;
}

export async function readControl(
  env: Pick<Env, "KNOWLEDGE_CONTROL">,
): Promise<ControlState | null> {
  const raw = await env.KNOWLEDGE_CONTROL.get(CONTROL_KEY, {
    type: "json",
    cacheTtl: KV_CACHE_TTL_S,
  });
  return parseControl(raw);
}

/**
 * Consistency (docs/decisions/0009-remote-knowledge-on-workers.md, "Revocation semantics"): KV
 * is eventually consistent. Cloudflare documents that a write "may take up to 60 seconds or
 * more" to be visible in other locations, and does not guarantee it. This host adds at most
 * `KV_CACHE_TTL_S` (the platform minimum) at the edge and `CONTROL_TTL_MS` in the Durable
 * Object. A revocation takes effect eventually; nothing here promises a time the platform does
 * not.
 */
export const KV_CACHE_TTL_S = 30;
export const CONTROL_TTL_MS = 30_000;

export function revokes(state: ControlState, manifest: Manifest): boolean {
  return (
    state.revokedLogicalDigests.includes(manifest.bundle.logicalDigest) ||
    state.revokedRevisions.includes(manifest.revision) ||
    manifest.corpusPolicy.version < state.minimumPolicyVersion
  );
}

/**
 * The control state as one Durable Object sees it. Only a valid state is kept, for `ttlMs`;
 * then it is read again, and if that read fails or is invalid nothing is served: an expired
 * state is never reused to keep serving (no stale-if-error), and a refusal is never cached.
 */
export class ControlCache {
  #held: { state: ControlState; at: number } | null = null;
  readonly #read: () => Promise<ControlState | null>;
  readonly #now: () => number;
  readonly #ttlMs: number;

  constructor(
    read: () => Promise<ControlState | null>,
    now: () => number = Date.now,
    ttlMs: number = CONTROL_TTL_MS,
  ) {
    this.#read = read;
    this.#now = now;
    this.#ttlMs = ttlMs;
  }

  /** The refusal for `manifest`, or null when it may be served now. */
  async check(manifest: Manifest): Promise<"control-unavailable" | "revoked" | null> {
    const now = this.#now();
    let state = this.#held && now - this.#held.at < this.#ttlMs ? this.#held.state : null;
    if (!state) {
      try {
        state = await this.#read();
      } catch {
        state = null;
      }
      this.#held = state ? { state, at: now } : null;
      if (!state) return "control-unavailable";
    }
    return revokes(state, manifest) ? "revoked" : null;
  }
}
