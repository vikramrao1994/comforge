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
  const raw = await env.KNOWLEDGE_CONTROL.get(CONTROL_KEY, { type: "json", cacheTtl: 60 });
  return parseControl(raw);
}

export function revokes(state: ControlState, manifest: Manifest): boolean {
  return (
    state.revokedLogicalDigests.includes(manifest.bundle.logicalDigest) ||
    state.revokedRevisions.includes(manifest.revision) ||
    manifest.corpusPolicy.version < state.minimumPolicyVersion
  );
}
