/**
 * Verifies a snapshot against its manifest: structure, size, SHA-256, descriptor, policy bytes and
 * policy digest. Used by build.ts before shipping and by the Worker before serving.
 */
import { parsePolicy, policyDigest } from "@comforge/knowledge";
import {
  assertManifest,
  type Manifest,
  SNAPSHOT_SCHEMA,
  type Snapshot,
  sha256Hex,
} from "./snapshotFormat.ts";

export interface VerifiedSnapshot {
  manifest: Manifest;
  snapshot: Snapshot;
  /** The exact snapshot text whose SHA-256 the manifest names. */
  text: string;
}

/** Verifies a snapshot against its manifest. Throws a closed reason code; never document text. */
export function verifySnapshot(snapshotText: string, manifestText: string): VerifiedSnapshot {
  let manifest: Manifest;
  try {
    manifest = assertManifest(JSON.parse(manifestText));
  } catch {
    throw new Error("manifest-invalid");
  }
  if (new TextEncoder().encode(snapshotText).byteLength !== manifest.snapshot.bytes)
    throw new Error("snapshot-size-mismatch");
  if (sha256Hex(snapshotText) !== manifest.snapshot.sha256)
    throw new Error("snapshot-digest-mismatch");
  let snapshot: Snapshot;
  try {
    snapshot = JSON.parse(snapshotText) as Snapshot;
  } catch {
    throw new Error("snapshot-invalid");
  }
  if (snapshot.schema !== SNAPSHOT_SCHEMA) throw new Error("snapshot-invalid");
  const d = snapshot.descriptor;
  if (
    d.repository !== manifest.repository ||
    d.revision !== manifest.revision ||
    d.logicalDigest !== manifest.bundle.logicalDigest ||
    d.policyDigest !== manifest.corpusPolicy.digest ||
    d.documents !== manifest.bundle.documents ||
    d.sections !== manifest.bundle.sections
  )
    throw new Error("descriptor-mismatch");
  if (sha256Hex(snapshot.policyText) !== manifest.corpusPolicy.sha256)
    throw new Error("policy-mismatch");
  try {
    const record = JSON.parse(snapshot.policyText) as { policy?: unknown };
    if (policyDigest(parsePolicy(record.policy)) !== manifest.corpusPolicy.digest)
      throw new Error("policy-mismatch");
  } catch {
    throw new Error("policy-mismatch");
  }
  return { manifest, snapshot, text: snapshotText };
}
