/**
 * The snapshot and manifest deployed inside this Worker version.
 *
 * They arrive through the build-time module `comforge-knowledge-snapshot` (build.ts), read from
 * the files scripts/snapshot.ts wrote. Nothing here reads storage, a URL or a caller's input: the
 * Worker version is the snapshot's identity, and activating a version activates it atomically.
 */
import { MANIFEST_TEXT, SNAPSHOT_TEXT } from "comforge-knowledge-snapshot";
import type { Manifest } from "./snapshotFormat.ts";
import { type VerifiedSnapshot, verifySnapshot } from "./verifySnapshot.ts";

export type { VerifiedSnapshot } from "./verifySnapshot.ts";

let cached: VerifiedSnapshot | null = null;

/** The deployed snapshot, verified once per isolate. */
export function verifyEmbedded(): VerifiedSnapshot {
  if (!cached) cached = verifySnapshot(SNAPSHOT_TEXT, MANIFEST_TEXT);
  return cached;
}

/** The deployed manifest, verified, for the Worker front (names the Durable Object). */
export function embeddedManifest(): Manifest {
  return verifyEmbedded().manifest;
}
