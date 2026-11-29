/**
 * Exact-revision bundles: the knowledge index of one committed revision as a single file,
 * for a host that has no checkout.
 *
 * A bundle is built from git blobs only (never the working tree), each verified against its
 * object id, and it is bound to what produced it: the repository, the commit, the corpus
 * policy digest, the index schema and parser versions, and a logical digest of its rows.
 * `openKnowledgeBundle` re-checks every one of those against what the host expects and
 * fails closed; a refused bundle answers nothing.
 *
 * Two reproducibility claims, kept apart. The logical digest covers the canonical rows and
 * is equal for every build of the same revision and policy on any supported runtime. The
 * file's bytes depend on the SQLite engine that wrote them, so the file digest in the
 * descriptor is a statement about one build, which the host pins.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GetInputSchema, GetOutputSchema, SearchInputSchema, SearchOutputSchema, } from "./contracts.js";
import { classifyPath, isArchivePath } from "./discovery.js";
import { isolatedGitEnv } from "./gitEnvironment.js";
import { PARSER_VERSION } from "./parseDocument.js";
import { assertPolicy, policyDigest } from "./policy.js";
import { gitBlobOid, runGit } from "./repository.js";
import { retrieveDocument } from "./retrieve.js";
import { DEFAULT_RANKING, searchIndex } from "./search.js";
import { bundleSemantic, bundleVectorsFileFor } from "./semantic/bundleVectors.js";
import { hybridSearchIndex } from "./semantic/hybridSearch.js";
import { createQueryEmbedder } from "./semantic/queryEmbedder.js";
import { exportIndex, openIndexDatabase, openVerifiedReadonlyIndex, readMeta, SCHEMA_VERSION, writeMeta, } from "./store/database.js";
import { applySnapshot } from "./store/indexWriter.js";
import { readIndexCounts } from "./store/queries.js";
export const BUNDLE_SCHEMA = "comforge-knowledge-bundle/v1";
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}$/;
export function isBundleCorpusPath(p, policy) {
    if (classifyPath(p, policy) !== null)
        return false;
    return (policy.bundle.rootFiles.includes(p) ||
        policy.bundle.prefixes.some((prefix) => p.startsWith(prefix)));
}
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
/** Personal addresses are not engineering evidence; the policy lists the domains that stay. */
export function redactPersonalData(text, keepDomains) {
    let count = 0;
    const keep = new Set(keepDomains.map((d) => d.toLowerCase()));
    const redacted = text.replace(EMAIL, (match, domain) => {
        if (keep.has(domain.toLowerCase()))
            return match;
        count += 1;
        return "[redacted-email]";
    });
    return { text: redacted, count };
}
function gitBuffer(root, args, input) {
    const proc = spawnSync("git", ["-c", "core.quotepath=off", ...args], {
        cwd: root,
        env: { ...isolatedGitEnv(process.env), GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
        input,
        stdio: ["pipe", "pipe", "pipe"],
        maxBuffer: 512 * 1024 * 1024,
    });
    if (proc.error || proc.status !== 0)
        throw new Error(`git ${args[0]} failed (exit ${proc.status ?? "none"})`);
    return proc.stdout;
}
/** Parse `git cat-file --batch` output into oid → bytes. */
function readBlobs(root, oids) {
    const result = new Map();
    if (oids.length === 0)
        return result;
    const out = gitBuffer(root, ["cat-file", "--batch"], Buffer.from(`${oids.join("\n")}\n`));
    let offset = 0;
    while (offset < out.length) {
        const newline = out.indexOf(0x0a, offset);
        const header = out.subarray(offset, newline).toString("utf8").split(" ");
        const [oid, type, size] = header;
        if (type !== "blob" || !oid || size === undefined)
            throw new Error("unexpected cat-file output");
        const length = Number(size);
        result.set(oid, out.subarray(newline + 1, newline + 1 + length));
        offset = newline + 1 + length + 1;
    }
    return result;
}
/**
 * SHA-256 over the canonical rows: every document and section in key order, without the
 * build time, row ids or anything else the engine or the clock decides.
 */
export function logicalDigest(db) {
    const hash = createHash("sha256");
    hash.update(`${BUNDLE_SCHEMA}\n`);
    const documents = db
        .query(`SELECT path, content_oid, head_oid, git_state, title, ticket_id, ticket_source, doc_type, domain,
              directory, is_archive, verdict_text, verdict_letter, bytes, line_count, section_count,
              redaction_count, parse_status, last_commit_oid, last_commit_date, parser_version
         FROM document ORDER BY path`)
        .all();
    for (const row of documents)
        hash.update(`d${JSON.stringify(Object.values(row))}\n`);
    const sections = db
        .query(`SELECT path, ordinal, section_key, heading, heading_path, depth, start_line, end_line, body
         FROM section ORDER BY path, ordinal`)
        .all();
    for (const row of sections)
        hash.update(`s${JSON.stringify(Object.values(row))}\n`);
    return hash.digest("hex");
}
export function bundleDescriptorFile(bundleFile) {
    return `${bundleFile}.json`;
}
/**
 * Build the bundle for one committed revision of the repository at `root`, and write its
 * descriptor beside it. Both replace any previous files atomically (write beside, rename).
 */
export function buildKnowledgeBundle(options) {
    const { root, repository, outFile, sqlite } = options;
    const policy = assertPolicy(options.policy);
    if (!REPOSITORY.test(repository))
        throw new TypeError("repository must be owner/name");
    const commit = runGit(root, ["rev-parse", "--verify", `${options.revision}^{commit}`]).trim();
    if (!COMMIT.test(commit))
        throw new Error("revision did not resolve to a commit");
    const revisionDate = runGit(root, ["show", "-s", "--format=%cI", commit]).trim();
    const shallow = runGit(root, ["rev-parse", "--is-shallow-repository"]).trim() === "true";
    const listing = runGit(root, ["ls-tree", "-r", "-z", "-l", "--full-tree", commit]);
    const exclusions = {};
    const wanted = [];
    for (const record of listing.split("\0")) {
        if (!record)
            continue;
        const tab = record.indexOf("\t");
        const [mode, type, oid, size] = record.slice(0, tab).split(/\s+/);
        const file = record.slice(tab + 1);
        if (!isBundleCorpusPath(file, policy))
            continue;
        if (type !== "blob" || mode === "120000" || !oid) {
            exclusions.symlink = (exclusions.symlink ?? 0) + 1;
            continue;
        }
        if (Number(size) > policy.maxDocumentBytes) {
            exclusions.oversized = (exclusions.oversized ?? 0) + 1;
            continue;
        }
        wanted.push({ path: file, oid });
    }
    const blobs = readBlobs(root, [...new Set(wanted.map((w) => w.oid))]);
    let personal = 0;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const candidates = wanted.map(({ path: file, oid }) => {
        const raw = blobs.get(oid);
        if (!raw || gitBlobOid(raw) !== oid)
            throw new Error(`blob ${oid} did not verify`);
        const redacted = redactPersonalData(decoder.decode(raw), policy.bundle.keepEmailDomains);
        personal += redacted.count;
        return {
            path: file,
            // Provenance names the committed blob; the indexed text is the redacted rendering of it.
            bytes: redacted.count > 0 ? encoder.encode(redacted.text) : raw,
            contentOid: oid,
            headOid: oid,
            gitState: "committed",
            isArchive: isArchivePath(file, policy),
        };
    });
    const hasher = createHash("sha256");
    hasher.update(`${commit}\n`);
    for (const c of candidates)
        hasher.update(`${c.path}\0${c.contentOid}\n`);
    const snapshot = {
        head: { head: commit, branch: null, detached: true },
        candidates,
        exclusions,
        digest: hasher.digest("hex"),
    };
    const digest = policyDigest(policy);
    const work = mkdtempSync(path.join(tmpdir(), "comforge-knowledge-bundle-"));
    const staged = `${outFile}.${process.pid}.tmp`;
    try {
        // Nothing of the build machine is stored: the identity is the repository and commit.
        const identity = { root: "bundle", worktreeGitDir: repository, commonGitDir: commit };
        const index = openIndexDatabase(identity, {
            sqlite,
            policyDigest: digest,
            file: path.join(work, "index.sqlite"),
        });
        let logical;
        let counts;
        try {
            index.db.transaction(() => {
                applySnapshot(index.db, snapshot, () => new Map(), {
                    full: true,
                    now: revisionDate,
                    policy,
                });
                writeMeta(index.db, "indexed_head", commit);
                writeMeta(index.db, "indexed_at", revisionDate);
                writeMeta(index.db, "snapshot_digest", snapshot.digest);
                writeMeta(index.db, "parser_version", String(PARSER_VERSION));
                writeMeta(index.db, "bundle_schema", BUNDLE_SCHEMA);
                writeMeta(index.db, "bundle_repository", repository);
                writeMeta(index.db, "bundle_revision", commit);
                writeMeta(index.db, "bundle_revision_date", revisionDate);
                writeMeta(index.db, "bundle_policy_digest", digest);
                writeMeta(index.db, "bundle_history", shallow ? "shallow" : "full");
            });
            logical = logicalDigest(index.db);
            writeMeta(index.db, "bundle_logical_digest", logical);
            counts = readIndexCounts(index.db);
            // A single self-contained file (no WAL) that opens read-only from an image.
            rmSync(staged, { force: true });
            exportIndex(index.db, staged);
        }
        finally {
            index.db.close();
        }
        const bytes = readFileSync(staged);
        const descriptor = {
            schema: BUNDLE_SCHEMA,
            repository,
            revision: commit,
            revisionDate,
            policyDigest: digest,
            policyVersion: policy.version,
            schemaVersion: SCHEMA_VERSION,
            parserVersion: PARSER_VERSION,
            logicalDigest: logical,
            documents: counts.documents,
            sections: counts.sections,
            history: shallow ? "shallow" : "full",
            personalDataRedactions: personal,
            exclusions,
            bytes: bytes.byteLength,
            sha256: createHash("sha256").update(bytes).digest("hex"),
        };
        const stagedDescriptor = `${bundleDescriptorFile(outFile)}.${process.pid}.tmp`;
        writeFileSync(stagedDescriptor, `${JSON.stringify(descriptor, null, 2)}\n`);
        renameSync(staged, outFile);
        renameSync(stagedDescriptor, bundleDescriptorFile(outFile));
        return descriptor;
    }
    finally {
        rmSync(staged, { force: true });
        rmSync(work, { recursive: true, force: true });
    }
}
export class KnowledgeBundleUnavailableError extends Error {
    health;
    refusal;
    constructor(health, refusal) {
        super(`knowledge bundle ${health}: ${refusal}`);
        this.name = "KnowledgeBundleUnavailableError";
        this.health = health;
        this.refusal = refusal;
    }
}
function refused(file, health, refusal) {
    const refuse = () => {
        throw new KnowledgeBundleUnavailableError(health, refusal);
    };
    return {
        health,
        refusal,
        file,
        repository: null,
        revision: null,
        revisionDate: null,
        policyDigest: null,
        logicalDigest: null,
        history: null,
        bytes: null,
        documents: null,
        sections: null,
        freshness: refuse,
        search: refuse,
        searchHybrid: async () => refuse(),
        get: refuse,
        close: () => { },
    };
}
/** Open and verify a bundle. Never throws: an unusable file yields a fail-closed handle. */
export function openKnowledgeBundle(options) {
    const { file, sqlite, expect } = options;
    const policy = assertPolicy(options.policy);
    if (!existsSync(file))
        return refused(file, "unavailable", "missing");
    if (expect.sha256) {
        let actual;
        try {
            actual = createHash("sha256").update(readFileSync(file)).digest("hex");
        }
        catch {
            return refused(file, "unavailable", "missing");
        }
        if (actual !== expect.sha256)
            return refused(file, "rejected", "file-digest-mismatch");
    }
    let db;
    try {
        db = openVerifiedReadonlyIndex(sqlite, file);
    }
    catch {
        return refused(file, "rejected", "corrupt");
    }
    const reject = (refusal) => {
        db.close();
        return refused(file, "rejected", refusal);
    };
    try {
        if (readMeta(db, "bundle_schema") !== BUNDLE_SCHEMA)
            return reject("not-a-bundle");
        if (readMeta(db, "schema_version") !== String(SCHEMA_VERSION) ||
            readMeta(db, "parser_version") !== String(PARSER_VERSION))
            return reject("schema-mismatch");
        const repository = readMeta(db, "bundle_repository");
        if (!repository || repository !== expect.repository)
            return reject("repository-mismatch");
        const digest = readMeta(db, "bundle_policy_digest");
        if (!digest || digest !== policyDigest(policy))
            return reject("policy-mismatch");
        const revision = readMeta(db, "bundle_revision");
        if (!revision || !COMMIT.test(revision))
            return reject("not-a-bundle");
        if (expect.revision && expect.revision !== revision)
            return reject("revision-mismatch");
        const logical = readMeta(db, "bundle_logical_digest");
        if (!logical)
            return reject("not-a-bundle");
        if (options.verifyContent !== false && logicalDigest(db) !== logical)
            return reject("content-digest-mismatch");
        const counts = readIndexCounts(db);
        const revisionDate = readMeta(db, "bundle_revision_date");
        const semantic = bundleSemantic(sqlite, db, revision, options.vectorsFile ?? bundleVectorsFileFor(file));
        const embedQuery = createQueryEmbedder(options.embedder ?? null);
        const freshness = (reference = {}) => {
            const ref = reference.referenceHead;
            const status = ref === undefined || ref === revision ? "snapshot" : ref ? "behind" : "unknown";
            return {
                status,
                checkedAt: new Date().toISOString(),
                head: revision,
                branch: null,
                indexedHead: revision,
                indexedAt: revisionDate,
                ...(ref === undefined ? {} : { referenceHead: ref }),
            };
        };
        return {
            health: "healthy",
            refusal: null,
            file,
            repository,
            revision,
            revisionDate,
            policyDigest: digest,
            logicalDigest: logical,
            history: readMeta(db, "bundle_history"),
            bytes: statSync(file).size,
            documents: counts.documents,
            sections: counts.sections,
            freshness,
            search(input, reference) {
                const request = SearchInputSchema.parse(input);
                return SearchOutputSchema.parse(searchIndex(db, request, freshness(reference), DEFAULT_RANKING, policy));
            },
            async searchHybrid(input, reference) {
                const request = SearchInputSchema.parse(input);
                const { output } = await hybridSearchIndex(db, request, freshness(reference), {
                    semantic,
                    embedQuery,
                    disabled: options.semanticDisabled === true,
                    policy,
                });
                return SearchOutputSchema.parse(output);
            },
            get(input, reference) {
                const request = GetInputSchema.parse(input);
                return GetOutputSchema.parse(retrieveDocument(db, request, freshness(reference)));
            },
            close: () => db.close(),
        };
    }
    catch {
        return reject("corrupt");
    }
}
