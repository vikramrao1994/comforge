/**
 * `KnowledgeSnapshot`: one Durable Object per deployed snapshot (named by its SHA-256), holding
 * that snapshot in its own SQLite database and answering the three knowledge reads through the
 * published `openKnowledgeBundle` and `bundleSource`. Ranking, retrieval, schemas and freshness
 * labels are the package's; this file imports, verifies and routes.
 *
 * Fail closed, in this order, before any answer:
 *   the embedded manifest and snapshot verify (structure, SHA-256, size, repository, revision,
 *   policy digest) → the import matches the snapshot (marker) → the published open verifies
 *   (`quick_check`, FTS probe, schema and parser versions, repository, revision, policy digest,
 *   logical digest recomputed over the imported rows) → its logical digest and counts equal the
 *   manifest's → the control state (revocations) is readable and does not revoke this snapshot.
 * Any failure answers a closed refusal code and nothing else; nothing falls back to another
 * snapshot.
 */

import { DurableObject } from "cloudflare:workers";
import { mkdirSync, writeFileSync } from "node:fs";
import { bundleSource, type KnowledgeSource, parsePolicy } from "@comforge/knowledge";
import { type KnowledgeBundle, openKnowledgeBundle } from "@comforge/knowledge/bundle";
import { type ControlState, readControl, revokes } from "./control.ts";
import { durableObjectOpener, type SqlStorageLike } from "./doSqlite.ts";
import { type VerifiedSnapshot, verifyEmbedded } from "./embedded.ts";
import type { Env } from "./env.ts";
import { type ReferenceReader, referenceReader } from "./freshness.ts";
import { importSnapshot } from "./snapshotImport.ts";

/** What a read returns across the RPC boundary: a value, or a closed refusal. */
export type ReadResult =
  | { ok: true; value: unknown }
  | { ok: false; kind: "unavailable"; refusal: string }
  | { ok: false; kind: "usage"; issues: { path: string; message: string }[] };

const MARKER_TABLE = "_comforge_host_import";
/** How long one read of the control state is trusted before it is read again. */
const CONTROL_TTL_MS = 60_000;

export class KnowledgeSnapshot extends DurableObject<Env> {
  #source: KnowledgeSource | null = null;
  #bundle: KnowledgeBundle | null = null;
  #refusal: string | null = null;
  #verified: VerifiedSnapshot | null = null;
  #control: { state: ControlState; at: number } | null = null;
  #reference: ReferenceReader | null = null;

  /** Import (once per object) and open; afterwards every call reuses the verified handle. */
  #open(): void {
    if (this.#source || this.#refusal) return;
    let verified: VerifiedSnapshot;
    try {
      verified = verifyEmbedded();
    } catch (error) {
      this.#refusal = (error as Error).message.match(/^[a-z-]{1,40}$/)
        ? (error as Error).message
        : "snapshot-invalid";
      return;
    }
    const sql = this.ctx.storage.sql as unknown as SqlStorageLike & {
      exec(q: string, ...b: unknown[]): { toArray(): Record<string, unknown>[] };
    };
    const name = this.ctx.id.name;
    if (name !== undefined && name !== `snapshot:${verified.manifest.snapshot.sha256}`) {
      this.#refusal = "object-mismatch";
      return;
    }
    try {
      const marker = sql
        .exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${MARKER_TABLE}'`)
        .toArray();
      const imported =
        marker.length > 0
          ? (sql.exec(`SELECT sha256 FROM ${MARKER_TABLE}`).toArray()[0]?.sha256 as string)
          : null;
      if (imported !== null && imported !== verified.manifest.snapshot.sha256) {
        // The object is named by the snapshot digest, so this is never expected: refuse, never
        // serve or overwrite another snapshot's rows.
        this.#refusal = "import-mismatch";
        return;
      }
      if (imported === null) {
        // One transaction: an interrupted import leaves nothing behind, marker included.
        this.ctx.storage.transactionSync(() => {
          importSnapshot(sql, verified.snapshot);
          sql.exec(`CREATE TABLE ${MARKER_TABLE} (sha256 TEXT NOT NULL)`);
          sql.exec(
            `INSERT INTO ${MARKER_TABLE} (sha256) VALUES (?)`,
            verified.manifest.snapshot.sha256,
          );
        });
      }
    } catch {
      this.#refusal = "import-failed";
      return;
    }

    // The published open checks the file digest through node:fs; the file is the verified
    // snapshot text, written to this request's /tmp, and the opener answers with the database.
    const file = `/tmp/comforge-knowledge/${verified.manifest.snapshot.sha256}.json`;
    try {
      mkdirSync("/tmp/comforge-knowledge", { recursive: true });
      writeFileSync(file, verified.text);
    } catch {
      this.#refusal = "tmp-unavailable";
      return;
    }
    const policy = parsePolicy(JSON.parse(verified.snapshot.policyText).policy);
    const bundle = openKnowledgeBundle({
      file,
      sqlite: durableObjectOpener(file, sql),
      policy,
      expect: {
        repository: verified.manifest.repository,
        revision: verified.manifest.revision,
        sha256: verified.manifest.snapshot.sha256,
      },
    });
    if (bundle.health !== "healthy") {
      this.#refusal = bundle.refusal ?? "bundle-rejected";
      return;
    }
    if (
      bundle.logicalDigest !== verified.manifest.bundle.logicalDigest ||
      bundle.policyDigest !== verified.manifest.corpusPolicy.digest ||
      bundle.documents !== verified.manifest.bundle.documents ||
      bundle.sections !== verified.manifest.bundle.sections
    ) {
      bundle.close();
      this.#refusal = "manifest-mismatch";
      return;
    }
    this.#verified = verified;
    this.#bundle = bundle;
    this.#reference = referenceReader(this.env, verified.manifest.repository);
    const reference = this.#reference;
    this.#source = bundleSource(bundle, { reference: () => reference.read() });
  }

  async #controlled(): Promise<string | null> {
    // Only a valid state is cached (for CONTROL_TTL_MS); a missing or unreadable one is read
    // again on the next call, and serves nothing meanwhile.
    const now = Date.now();
    let state =
      this.#control && now - this.#control.at <= CONTROL_TTL_MS ? this.#control.state : null;
    if (!state) {
      try {
        state = await readControl(this.env);
      } catch {
        state = null;
      }
      this.#control = state ? { state, at: now } : null;
      if (!state) return "control-unavailable";
    }
    if (this.#verified && revokes(state, this.#verified.manifest)) return "revoked";
    return null;
  }

  async #read(run: (source: KnowledgeSource) => Promise<unknown>): Promise<ReadResult> {
    this.#open();
    if (!this.#source)
      return { ok: false, kind: "unavailable", refusal: this.#refusal ?? "unavailable" };
    const blocked = await this.#controlled();
    if (blocked) return { ok: false, kind: "unavailable", refusal: blocked };
    try {
      // A structured clone across RPC: plain JSON only.
      return { ok: true, value: JSON.parse(JSON.stringify(await run(this.#source))) };
    } catch (error) {
      const e = error as { name?: string; refusal?: string; issues?: unknown[] };
      if (e?.name === "ZodError")
        return {
          ok: false,
          kind: "usage",
          issues: (Array.isArray(e.issues) ? e.issues : []).slice(0, 5).map((i) => ({
            path: ((i as { path?: unknown[] }).path ?? []).join("."),
            message: String((i as { message?: unknown }).message ?? "").slice(0, 200),
          })),
        };
      // The error class only: never the message, which can carry SQL or document text.
      console.error(JSON.stringify({ type: "knowledge-read-error", name: e?.name ?? "Error" }));
      return { ok: false, kind: "unavailable", refusal: e?.refusal ?? "read-failed" };
    }
  }

  search(input: Record<string, unknown>): Promise<ReadResult> {
    return this.#read((s) => s.search(input));
  }

  get(input: Record<string, unknown>): Promise<ReadResult> {
    return this.#read((s) => s.get(input));
  }

  status(): Promise<ReadResult> {
    return this.#read((s) => s.status());
  }
}
