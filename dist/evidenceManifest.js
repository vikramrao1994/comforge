/**
 * Evidence manifests: a committed record of files removed from the working tree whose original
 * bytes stay recoverable from Git, and the verification that lets a document keep citing them.
 *
 * Trust boundary: a manifest is repository data and may be wrong or hostile. An entry counts as
 * evidence only after its bytes were read from Git at the exact recorded commit and path, its
 * length and SHA-256 match, and that commit is reachable from HEAD. Membership in a manifest, a
 * plausible hash or some other ref proves nothing. When Git cannot answer (unavailable, shallow
 * history, a failed read) the result is `incomplete`, never verified. Nothing here fetches,
 * writes or restores: recovery instructions are printed, never executed.
 */
import { z } from "zod";
import { compareStrings, isSafeRelativePath, isWithin } from "./paths.js";
export const EVIDENCE_MANIFEST_SCHEMA = "comforge-evidence-manifest/v1";
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
/** Largest original an entry may name; larger evidence belongs in a separate, reviewed store. */
export const MAX_EVIDENCE_BYTES = 256 * 1024 * 1024;
/** A path safe both for the file system and for `git cat-file --batch`'s line protocol. */
const EntryPath = z
    .string()
    .max(4096)
    .refine((p) => isSafeRelativePath(p) &&
    !p.endsWith("/") &&
    ![...p].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f), "must be a contained project-relative file path without control characters");
export const EvidenceManifestEntry = z
    .object({
    path: EntryPath,
    commit: z.string().regex(/^[0-9a-f]{40}$/, "must be a full lowercase 40-hex commit id"),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, "must be a lowercase 64-hex SHA-256"),
    bytes: z.number().int().min(0).max(MAX_EVIDENCE_BYTES),
    kind: z.string().regex(/^[a-z0-9][a-z0-9.+-]{0,31}$/),
    retention: z.enum(["archived", "ephemeral", "duplicate"]),
    report: EntryPath.optional(),
})
    .strict();
export const EvidenceManifest = z
    .object({
    schema: z.literal(EVIDENCE_MANIFEST_SCHEMA),
    /** The removal identity: which reviewed batch took these paths out of the tree. */
    batch: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
    entries: z.array(EvidenceManifestEntry).min(1).max(100_000),
})
    .strict();
/** The one canonical serialization: fixed key order, entries sorted by path, 2-space JSON. */
export function serializeEvidenceManifest(manifest) {
    const entries = [...manifest.entries]
        .sort((a, b) => compareStrings(a.path, b.path))
        .map((e) => ({
        path: e.path,
        commit: e.commit,
        sha256: e.sha256,
        bytes: e.bytes,
        kind: e.kind,
        retention: e.retention,
        ...(e.report !== undefined && { report: e.report }),
    }));
    return `${JSON.stringify({ schema: manifest.schema, batch: manifest.batch, entries }, null, 2)}\n`;
}
export const DEFAULT_ARCHIVE_LIMITS = {
    objectBytes: 64 * 1024 * 1024,
    batchBytes: 64 * 1024 * 1024,
    totalBytes: 1024 * 1024 * 1024,
};
/** Per-object `cat-file --batch` framing beyond content: `<40-hex> blob <size>\n` … `\n`. */
const FRAME_BYTES = 128;
const REF_PART = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){0,7}$/;
export const isSafeRefPart = (value) => REF_PART.test(value) && !value.includes("..") && !value.endsWith(".lock");
/** Reads and checks each manifest file; entries of a manifest that fails a check are dropped. */
function loadManifests(repo, manifests, problems) {
    const out = [];
    for (const file of manifests) {
        const size = repo.size(file);
        const text = size !== undefined && size <= MAX_MANIFEST_BYTES ? repo.readText(file) : undefined;
        if (text === undefined) {
            problems.push({
                code: "manifest-unreadable",
                manifest: file,
                message: `evidence manifest ${file} is missing, not a regular file, or larger than ${MAX_MANIFEST_BYTES} bytes`,
            });
            continue;
        }
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            problems.push({
                code: "manifest-malformed",
                manifest: file,
                message: `evidence manifest ${file} is not valid JSON`,
            });
            continue;
        }
        const result = EvidenceManifest.safeParse(parsed);
        if (!result.success) {
            const issue = result.error.issues[0];
            problems.push({
                code: "manifest-malformed",
                manifest: file,
                message: `evidence manifest ${file} does not match ${EVIDENCE_MANIFEST_SCHEMA}: ${issue?.path.join(".") || "(root)"}: ${issue?.message}`,
            });
            continue;
        }
        const paths = result.data.entries.map((e) => e.path);
        const duplicate = paths.find((p, i) => paths.indexOf(p) !== i);
        if (duplicate !== undefined) {
            problems.push({
                code: "manifest-malformed",
                manifest: file,
                entry: duplicate,
                message: `evidence manifest ${file} lists ${duplicate} more than once`,
            });
            continue;
        }
        if (serializeEvidenceManifest(result.data) !== text) {
            problems.push({
                code: "manifest-noncanonical",
                manifest: file,
                message: `evidence manifest ${file} is not in canonical form (entries sorted by path, fixed key order, 2-space JSON, trailing newline); rewrite it with serializeEvidenceManifest`,
            });
            continue;
        }
        for (const entry of result.data.entries)
            out.push({ manifest: file, entry });
    }
    return out;
}
/**
 * Verifies every entry of the given manifests against Git. `roots` bounds where an entry may
 * point: an entry outside every root is refused, so a manifest cannot vouch for arbitrary paths.
 */
export function verifyEvidenceManifests(repo, manifests, roots, options) {
    const problems = [];
    const reasons = [];
    const entries = new Map();
    const loaded = loadManifests(repo, manifests, problems);
    const byPath = new Map();
    for (const l of loaded)
        byPath.set(l.entry.path, [...(byPath.get(l.entry.path) ?? []), l]);
    const candidates = [];
    const tracked = new Set(repo.tracked());
    for (const [path, list] of byPath) {
        const first = list[0];
        if (list.length > 1) {
            problems.push({
                code: "manifest-conflict",
                manifest: first.manifest,
                entry: path,
                message: `${path} is listed in more than one evidence manifest (${list.map((l) => l.manifest).join(", ")}); one path has one archived identity`,
            });
            entries.set(path, { manifest: first.manifest, state: "failed" });
            continue;
        }
        const { manifest, entry } = first;
        if (!roots.some((r) => isWithin(entry.path, r))) {
            problems.push({
                code: "entry-outside-roots",
                manifest,
                entry: path,
                message: `${path} is outside the permitted archive roots (${roots.join(", ")})`,
            });
            entries.set(path, { manifest, state: "failed" });
            continue;
        }
        if (repo.exists(path) || tracked.has(path)) {
            problems.push({
                code: "entry-still-present",
                manifest,
                entry: path,
                message: `${path} is archived in ${manifest} but still present in the working tree or index; remove it, or remove the entry`,
            });
            entries.set(path, { manifest, state: "failed" });
            continue;
        }
        candidates.push(first);
    }
    if (candidates.length === 0)
        return { entries, problems, reasons };
    const unverified = (reason) => {
        reasons.push(reason);
        for (const c of candidates)
            entries.set(c.entry.path, { manifest: c.manifest, state: "unverified" });
        return { entries, problems, reasons };
    };
    if (!repo.gitAvailable())
        return unverified("git is unavailable, so archived evidence entries cannot be verified");
    const shallow = repo.isShallow();
    if (shallow === undefined)
        return unverified("could not determine whether Git history is shallow; archived evidence is unverified");
    if (shallow)
        return unverified("Git history is shallow, so archived evidence cannot be verified: fetch full history (`git fetch --unshallow`, or a checkout with fetch-depth 0) and run again");
    // The anchor: HEAD only when the policy says so; a durable anchor never falls back to HEAD.
    const anchor = options.anchor;
    let anchorSha;
    let anchorName;
    if (anchor === "head") {
        anchorName = "HEAD";
        anchorSha = repo.resolveCommit("HEAD");
    }
    else if (options.retainedBase !== undefined) {
        anchorName = `retained base ${options.retainedBase}`;
        anchorSha = /^[0-9a-f]{40}$/.test(options.retainedBase)
            ? repo.resolveCommit(options.retainedBase)
            : undefined;
        if (anchorSha !== options.retainedBase)
            return unverified(`the caller-supplied retained base ${JSON.stringify(options.retainedBase)} is not a full commit id present in this repository; archived evidence is unverified`);
    }
    else {
        if (!isSafeRefPart(anchor.remote) || !isSafeRefPart(anchor.branch))
            return unverified("the archive anchor names an invalid remote or branch; archived evidence is unverified");
        anchorName = `refs/remotes/${anchor.remote}/${anchor.branch}`;
        anchorSha = repo.resolveCommit(anchorName);
        if (anchorSha === undefined)
            return unverified(`the retained-history anchor ${anchorName} is not available, so archived evidence cannot be shown durable: run \`git fetch ${anchor.remote} ${anchor.branch}\` and run again (no fallback to HEAD)`);
    }
    const ancestors = anchorSha ? repo.ancestorsOf(anchorSha) : undefined;
    if (ancestors === undefined)
        return unverified(`could not list the commits reachable from ${anchorName}; archived evidence is unverified`);
    const limits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
    const specs = candidates.map((c) => ({ commit: c.entry.commit, path: c.entry.path }));
    const info = repo.objectInfo(specs);
    if (info === undefined || info.length !== candidates.length)
        return unverified("reading archived object metadata from Git failed; archived evidence is unverified");
    const fail = (c, code, message) => {
        problems.push({ code, manifest: c.manifest, entry: c.entry.path, message });
        entries.set(c.entry.path, { manifest: c.manifest, state: "failed" });
    };
    const leaveUnverified = (c) => entries.set(c.entry.path, { manifest: c.manifest, state: "unverified" });
    // Metadata first: nothing is read whose actual size disagrees or exceeds a limit.
    const toRead = [];
    let planned = 0;
    let overObject = 0;
    let overTotal = 0;
    candidates.forEach((c, i) => {
        const { entry } = c;
        const object = info[i];
        if (!ancestors.has(entry.commit)) {
            if (anchor === "head")
                fail(c, "entry-unreachable", `${entry.path}: commit ${entry.commit} is not reachable from HEAD, so it is not durable evidence (fetch it, or record a commit on the retained history)`);
            else
                fail(c, "entry-not-retained", `${entry.path}: commit ${entry.commit} is not reachable from ${anchorName}; a commit only on a feature branch can be lost by a squash or rebase merge, so record the commit that retained history has`);
            return;
        }
        if (!object || object.type !== "blob") {
            fail(c, "entry-unrecoverable", `${entry.path}: no file at ${entry.commit}:${entry.path}; the archived original cannot be restored`);
            return;
        }
        if (object.size !== entry.bytes) {
            fail(c, "entry-mismatch", `${entry.path}: the file at ${entry.commit} is ${object.size} bytes, the manifest records ${entry.bytes}`);
            return;
        }
        if (object.size > limits.objectBytes) {
            overObject++;
            leaveUnverified(c);
            return;
        }
        if (planned + object.size > limits.totalBytes) {
            overTotal++;
            leaveUnverified(c);
            return;
        }
        planned += object.size;
        toRead.push(c);
    });
    if (overObject > 0)
        reasons.push(`${overObject} archived object(s) exceed the ${limits.objectBytes}-byte per-object verification limit and are unverified; raise archive.limits.objectBytes deliberately or keep such evidence elsewhere`);
    if (overTotal > 0)
        reasons.push(`${overTotal} archived object(s) are unverified because this run's ${limits.totalBytes}-byte verification budget is spent; raise archive.limits.totalBytes or split the manifests`);
    // Content in bounded batches, hashed and dropped batch by batch; each read is capped at the
    // batch's expected output, so a subprocess writing more than its metadata promised fails closed.
    const sizeOf = new Map(candidates.map((c, i) => [c.entry.path, info[i]?.size ?? 0]));
    let batch = [];
    let batchBytes = 0;
    let failedBatches = 0;
    const flush = () => {
        if (batch.length === 0)
            return;
        const expected = batch.reduce((n, c) => n + (sizeOf.get(c.entry.path) ?? 0) + FRAME_BYTES + c.entry.path.length, 0);
        const digests = repo.blobDigests(batch.map((c) => ({ commit: c.entry.commit, path: c.entry.path })), expected);
        if (digests === undefined || digests.length !== batch.length) {
            failedBatches++;
            for (const c of batch)
                leaveUnverified(c);
        }
        else
            batch.forEach((c, j) => {
                const d = digests[j];
                const { entry } = c;
                if (!d)
                    fail(c, "entry-unrecoverable", `${entry.path}: no file at ${entry.commit}:${entry.path}; the archived original cannot be restored`);
                else if (d.size !== entry.bytes || d.sha256 !== entry.sha256)
                    fail(c, "entry-mismatch", `${entry.path}: the file at ${entry.commit} is ${d.size} bytes with sha256 ${d.sha256}, the manifest records ${entry.bytes} bytes with sha256 ${entry.sha256}`);
                else
                    entries.set(entry.path, { manifest: c.manifest, state: "verified" });
            });
        batch = [];
        batchBytes = 0;
    };
    for (const c of toRead) {
        const size = sizeOf.get(c.entry.path) ?? 0;
        if (batch.length > 0 && batchBytes + size > limits.batchBytes)
            flush();
        batch.push(c);
        batchBytes += size;
    }
    flush();
    if (failedBatches > 0)
        reasons.push(`${failedBatches} archived blob read(s) failed, exceeded their output budget or returned malformed output; those entries are unverified`);
    return { entries, problems, reasons };
}
