/**
 * The snapshot the Worker serves and the manifest that binds it. Both are written by
 * scripts/snapshot.ts from one exact commit and deployed inside the Worker version, so the Worker
 * version is the immutable, atomically activated unit (docs/decisions/0009).
 *
 * The snapshot is a transport of the published bundle, not a second knowledge schema: the
 * bundle's own DDL and rows, plus the descriptor `buildKnowledgeBundle` returned and the committed
 * policy text. The Durable Object replays it and the published `openKnowledgeBundle` re-verifies
 * the logical digest over what was imported.
 */
import { createHash } from "node:crypto";
import type { BundleDescriptor } from "@comforge/knowledge/bundle";

export const SNAPSHOT_SCHEMA = "comforge-knowledge-mcp-snapshot/v1";
export const MANIFEST_SCHEMA = "comforge-knowledge-mcp-manifest/v1";
/** The one repository this host serves. Fixed in code; never taken from configuration or a caller. */
export const REPOSITORY = "vikramrao1994/comforge";
export const REPOSITORY_ID = "comforge";

export interface SnapshotTable {
  name: string;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface Snapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  descriptor: BundleDescriptor;
  /** The committed `comforge.knowledge.json` bytes at the revision. */
  policyText: string;
  /** The bundle's schema, in creation order, without SQLite internals or FTS shadow tables. */
  ddl: string[];
  tables: SnapshotTable[];
}

export interface Manifest {
  schema: typeof MANIFEST_SCHEMA;
  repository: string;
  revision: string;
  revisionDate: string;
  objectFormat: "sha1";
  corpusPolicy: {
    file: string;
    blobOid: string;
    sha256: string;
    digest: string;
    version: number;
    prefixes: string[];
  };
  bundle: {
    schema: string;
    schemaVersion: number;
    parserVersion: number;
    logicalDigest: string;
    /** The SQLite file the CI build produced; its bytes depend on the engine that wrote them. */
    sha256: string;
    bytes: number;
    documents: number;
    sections: number;
    history: string;
    personalDataRedactions: number;
    exclusions: Record<string, number>;
  };
  snapshot: { sha256: string; bytes: number };
  sources: { path: string; oid: string }[];
  generator: Record<string, string>;
  safety: { forbiddenDocTypes: string[]; secretRedactions: number; secondPassFindings: number };
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX40 = /^[0-9a-f]{40}$/;

export function sha256Hex(text: string): string {
  // node:crypto under Bun and Node, and in workerd with nodejs_compat.
  return createHash("sha256").update(text).digest("hex");
}

/** Structural check of a manifest; a manifest that fails it serves nothing. */
export function assertManifest(value: unknown): Manifest {
  const m = value as Manifest;
  const ok =
    m?.schema === MANIFEST_SCHEMA &&
    m.repository === REPOSITORY &&
    HEX40.test(m.revision) &&
    m.objectFormat === "sha1" &&
    HEX64.test(m.corpusPolicy?.sha256) &&
    HEX64.test(m.corpusPolicy?.digest) &&
    HEX64.test(m.bundle?.logicalDigest) &&
    HEX64.test(m.snapshot?.sha256) &&
    Number.isInteger(m.snapshot?.bytes) &&
    Number.isInteger(m.bundle?.documents) &&
    Number.isInteger(m.bundle?.sections) &&
    Array.isArray(m.sources) &&
    m.sources.length === m.bundle.documents &&
    m.safety?.secretRedactions === 0 &&
    m.safety?.secondPassFindings === 0;
  if (!ok) throw new Error("manifest-invalid");
  return m;
}
