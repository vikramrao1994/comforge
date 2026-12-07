/**
 * `bun scripts/snapshot.ts --revision SHA [--out DIR] [--repo PATH]`
 *
 * Builds the immutable knowledge snapshot the Worker serves, from one exact commit:
 *
 * 1. the corpus policy is the committed `comforge.knowledge.json` at that commit (never the
 *    working tree), and the repository must use SHA-1 objects, the format the published builder
 *    verifies blobs in;
 * 2. the published `buildKnowledgeBundle` reads committed blobs only (`ls-tree`/`cat-file`),
 *    verifies each against its object id, skips symlinks, submodules and oversized files, and
 *    redacts personal addresses and secret values before indexing;
 * 3. the bundle is reopened with the published `openKnowledgeBundle`, pinned to its repository,
 *    commit and file digest, which recomputes the logical digest and runs `quick_check` and an
 *    FTS probe;
 * 4. safety gates fail closed: any document outside the bundle policy's prefixes, any agent
 *    instruction, skill or agent document, any secret redaction at index time, and any secret
 *    pattern found by a second scan of what was indexed;
 * 5. the rows and schema are exported to `snapshot.json` (the transport the Durable Object
 *    imports, verified on the Worker by the same published logical digest), and `manifest.json`
 *    binds everything. Build time and CI identity go to `provenance.json`, outside the content
 *    identity, so two builds of one commit produce byte-identical snapshot and manifest files.
 *
 * Exit 0 with the three files written; exit 1 on any refusal, with a reason and no document text.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parsePolicy, policyDigest, redactSecrets } from "@comforge/knowledge";
import {
  type BundleDescriptor,
  buildKnowledgeBundle,
  openKnowledgeBundle,
} from "@comforge/knowledge/bundle";
import { runtimeSqlite } from "@comforge/knowledge/runtime";
import {
  MANIFEST_SCHEMA,
  type Manifest,
  REPOSITORY,
  SNAPSHOT_SCHEMA,
  type Snapshot,
  type SnapshotTable,
  sha256Hex,
} from "../src/snapshotFormat.ts";
import { HOST_VERSION, PINNED } from "../src/version.ts";

const POLICY_FILE = "comforge.knowledge.json";
const FORBIDDEN_DOC_TYPES = new Set(["instructions", "skill", "agent"]);
const TABLES = ["meta", "document", "section", "index_run"] as const;

export class SnapshotRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SnapshotRefusal";
  }
}

function git(repo: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0)
    throw new SnapshotRefusal("git-failed", `git ${args[0]} failed (exit ${r.status ?? "none"})`);
  return r.stdout;
}

type Row = Record<string, unknown>;
interface Db {
  query(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown };
  close(): void;
}

function exportTables(db: Db): { ddl: string[]; tables: SnapshotTable[] } {
  const master = db
    .query(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid",
    )
    .all() as { type: string; name: string; tbl_name: string; sql: string }[];
  const virtual = master.filter((m) => m.type === "table" && /^CREATE VIRTUAL TABLE/i.test(m.sql));
  const shadow = (name: string) => virtual.some((v) => name.startsWith(`${v.name}_`));
  const ddl = master
    .filter((m) => !m.name.startsWith("sqlite_") && !shadow(m.name))
    .map((m) => m.sql);
  const known = new Set<string>([...TABLES, ...virtual.map((v) => v.name)]);
  for (const m of master)
    if (m.type === "table" && !known.has(m.name) && !shadow(m.name))
      throw new SnapshotRefusal("schema-unexpected", `unexpected table ${m.name} in the bundle`);
  const tables: SnapshotTable[] = TABLES.map((name) => {
    const columns = (db.query(`PRAGMA table_info(${name})`).all() as { name: string }[]).map(
      (c) => c.name,
    );
    // `document` has a TEXT key: its implicit rowid joins document_fts, so it travels too.
    const withRowid = name === "document";
    const select = `SELECT ${withRowid ? "rowid AS __rowid, " : ""}${columns.map((c) => `"${c}"`).join(", ")} FROM ${name} ORDER BY rowid`;
    const rows = (db.query(select).all() as Row[]).map((row) =>
      Object.values(row).map((v) => {
        if (v === null || typeof v === "string" || typeof v === "number") return v;
        if (typeof v === "bigint") return Number(v);
        throw new SnapshotRefusal("value-unexpected", `a ${typeof v} value in ${name}`);
      }),
    );
    return { name, columns: withRowid ? ["rowid", ...columns] : columns, rows };
  });
  return { ddl, tables };
}

export interface BuildResult {
  manifest: Manifest;
  snapshotText: string;
  manifestText: string;
}

export async function buildSnapshot(options: {
  repo: string;
  revision: string;
  workDir?: string;
}): Promise<BuildResult> {
  const { repo } = options;
  const format = git(repo, ["rev-parse", "--show-object-format"]).trim();
  if (format !== "sha1")
    throw new SnapshotRefusal(
      "object-format",
      `the repository uses ${format} objects; the published builder verifies SHA-1 blobs only`,
    );
  const revision = git(repo, ["rev-parse", "--verify", `${options.revision}^{commit}`]).trim();
  if (!/^[0-9a-f]{40}$/.test(revision))
    throw new SnapshotRefusal("revision", "the revision is not a commit");

  // The committed policy at the revision, by blob, never the working tree's copy.
  const policyEntry = git(repo, ["ls-tree", revision, "--", POLICY_FILE]).trim();
  const [mode, type, policyOid] = policyEntry.split(/\s+/);
  if (mode !== "100644" || type !== "blob" || !policyOid)
    throw new SnapshotRefusal("policy-missing", `${POLICY_FILE} is not a regular committed file`);
  const policyText = git(repo, ["cat-file", "blob", policyOid]);
  let policy: ReturnType<typeof parsePolicy>;
  try {
    const record = JSON.parse(policyText) as { schema?: string; policy?: unknown };
    if (record.schema !== "comforge-knowledge-config/v1") throw new Error("schema");
    policy = parsePolicy(record.policy);
  } catch {
    throw new SnapshotRefusal("policy-invalid", `${POLICY_FILE} at ${revision} is invalid`);
  }
  if (policy.bundle.rootFiles.length > 0)
    throw new SnapshotRefusal(
      "policy-root-files",
      "the bundle policy names root files; the remote corpus takes reviewed prefixes only",
    );

  const sqlite = await runtimeSqlite();
  const work = options.workDir ?? mkdtempSync(path.join(tmpdir(), "knowledge-snapshot-"));
  const bundleFile = path.join(work, "bundle.sqlite");
  let descriptor: BundleDescriptor;
  try {
    descriptor = buildKnowledgeBundle({
      root: repo,
      repository: REPOSITORY,
      revision,
      policy,
      sqlite,
      outFile: bundleFile,
    });
    const bundle = openKnowledgeBundle({
      file: bundleFile,
      sqlite,
      policy,
      expect: { repository: REPOSITORY, revision, sha256: descriptor.sha256 },
    });
    if (bundle.health !== "healthy")
      throw new SnapshotRefusal(
        "bundle-rejected",
        `the fresh bundle was refused: ${bundle.refusal}`,
      );
    bundle.close();

    const db = sqlite(bundleFile, { readonly: true }) as unknown as {
      prepare(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown };
      close(): void;
    };
    const handle: Db = { query: (sql) => db.prepare(sql), close: () => db.close() };
    try {
      const documents = handle
        .query("SELECT path, content_oid, doc_type, redaction_count FROM document ORDER BY path")
        .all() as {
        path: string;
        content_oid: string;
        doc_type: string;
        redaction_count: number;
      }[];
      const inPolicy = (p: string) => policy.bundle.prefixes.some((prefix) => p.startsWith(prefix));
      const outside = documents.filter((d) => !inPolicy(d.path));
      if (outside.length > 0)
        throw new SnapshotRefusal(
          "corpus-outside-policy",
          `${outside.length} document(s) outside the bundle prefixes, e.g. ${outside[0]?.path}`,
        );
      const forbidden = documents.filter((d) => FORBIDDEN_DOC_TYPES.has(d.doc_type));
      if (forbidden.length > 0)
        throw new SnapshotRefusal(
          "corpus-forbidden-type",
          `${forbidden.length} agent instruction, skill or agent document(s), e.g. ${forbidden[0]?.path}`,
        );
      const redacted = documents.filter((d) => d.redaction_count > 0);
      if (redacted.length > 0)
        throw new SnapshotRefusal(
          "corpus-secret",
          `secret-shaped values were redacted in ${redacted.length} document(s), e.g. ${redacted[0]?.path}; review the source before it is served`,
        );
      // Second pass over what was indexed: nothing secret-shaped may remain.
      const texts = handle
        .query(
          "SELECT d.path AS path, d.title AS title, s.heading AS heading, s.body AS body FROM section s JOIN document d ON d.path = s.path ORDER BY s.id",
        )
        .all() as { path: string; title: string; heading: string; body: string }[];
      for (const t of texts)
        for (const value of [t.title, t.heading, t.body])
          if (redactSecrets(value).count > 0)
            throw new SnapshotRefusal(
              "corpus-secret",
              `a secret-shaped value remains in the index for ${t.path}`,
            );

      const { ddl, tables } = exportTables(handle);
      const snapshot: Snapshot = {
        schema: SNAPSHOT_SCHEMA,
        descriptor,
        policyText,
        ddl,
        tables,
      };
      const snapshotText = `${JSON.stringify(snapshot)}\n`;
      const manifest: Manifest = {
        schema: MANIFEST_SCHEMA,
        repository: REPOSITORY,
        revision,
        revisionDate: descriptor.revisionDate,
        objectFormat: "sha1",
        corpusPolicy: {
          file: POLICY_FILE,
          blobOid: policyOid,
          sha256: sha256Hex(policyText),
          digest: policyDigest(policy),
          version: policy.version,
          prefixes: [...policy.bundle.prefixes],
        },
        bundle: {
          schema: descriptor.schema,
          schemaVersion: descriptor.schemaVersion,
          parserVersion: descriptor.parserVersion,
          logicalDigest: descriptor.logicalDigest,
          sha256: descriptor.sha256,
          bytes: descriptor.bytes,
          documents: descriptor.documents,
          sections: descriptor.sections,
          history: descriptor.history,
          personalDataRedactions: descriptor.personalDataRedactions,
          exclusions: descriptor.exclusions,
        },
        snapshot: { sha256: sha256Hex(snapshotText), bytes: Buffer.byteLength(snapshotText) },
        sources: documents.map((d) => ({ path: d.path, oid: d.content_oid })),
        generator: { host: HOST_VERSION, ...PINNED },
        safety: {
          forbiddenDocTypes: [...FORBIDDEN_DOC_TYPES].sort(),
          secretRedactions: 0,
          secondPassFindings: 0,
        },
      };
      return { manifest, snapshotText, manifestText: `${JSON.stringify(manifest, null, 2)}\n` };
    } finally {
      handle.close();
    }
  } finally {
    if (!options.workDir) rmSync(work, { recursive: true, force: true });
  }
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (import.meta.main) {
  const revision = arg("--revision");
  const repo = path.resolve(arg("--repo") ?? path.join(import.meta.dirname, "..", "..", ".."));
  const out = path.resolve(arg("--out") ?? path.join(import.meta.dirname, "..", ".snapshot"));
  if (!revision) {
    console.error("usage: bun scripts/snapshot.ts --revision SHA [--out DIR] [--repo PATH]");
    process.exit(2);
  }
  try {
    const result = await buildSnapshot({ repo, revision });
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "snapshot.json"), result.snapshotText);
    writeFileSync(path.join(out, "manifest.json"), result.manifestText);
    const provenance = {
      schema: "comforge-knowledge-mcp-provenance/v1",
      builtAt: new Date().toISOString(),
      revision: result.manifest.revision,
      snapshotSha256: result.manifest.snapshot.sha256,
      runner: process.env.WORKERS_CI
        ? "cloudflare-workers-builds"
        : process.env.CI
          ? "ci"
          : "local",
      ciBuildId: process.env.WORKERS_CI_BUILD_UUID ?? process.env.GITHUB_RUN_ID ?? null,
    };
    writeFileSync(path.join(out, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);
    console.log(
      JSON.stringify({
        ok: true,
        revision: result.manifest.revision,
        documents: result.manifest.bundle.documents,
        sections: result.manifest.bundle.sections,
        logicalDigest: result.manifest.bundle.logicalDigest,
        snapshotSha256: result.manifest.snapshot.sha256,
        snapshotBytes: result.manifest.snapshot.bytes,
      }),
    );
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error(JSON.stringify({ ok: false, code: e.code ?? "internal", message: e.message }));
    process.exit(1);
  }
}
