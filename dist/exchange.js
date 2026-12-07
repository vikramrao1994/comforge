import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ArtifactError } from "./http.js";
import { ARTIFACT_MANIFEST_SCHEMA, artifactId, isExpired, sha256Hex, verifyBytes, } from "./manifest.js";
import { checkFile, checkFilename, classify, DEFAULT_POLICY, presentation, } from "./policy.js";
import { chooseProvider } from "./providers.js";
import { composeComment, discoverUnmanaged, operationId, parseComment, } from "./references.js";
/** A revocation is a whole comment of its own, its marker last: never a marker quoted inside other text. */
const REVOKED_RE = /^Revoked artifact `(art_[0-9a-f]{24})` [^\n]*\n\n<!-- comforge-artifact-revoked v1 id=\1 -->\s*$/;
function accessOf(p, audience) {
    if (p === "local")
        return "local";
    if (p === "github-release-asset")
        return audience === "readers" ? "repository" : "writers";
    return "repository";
}
export function createExchange(options) {
    const policy = options.policy ?? DEFAULT_POLICY;
    const clock = options.clock ?? (() => new Date());
    const trusted = new Set([
        options.viewer.toLowerCase(),
        ...(options.trustedPublishers ?? []).map((s) => s.toLowerCase()),
    ]);
    const available = new Set(Object.keys(options.providers));
    const targetKey = (t) => `${t.kind}:${t.number}`;
    function provider(id) {
        const p = options.providers[id];
        if (!p)
            throw new ArtifactError("unsupported", `provider ${id} is not configured`);
        return p;
    }
    function plan(input) {
        if (input.files.length === 0)
            throw new ArtifactError("invalid-input", "nothing to attach");
        if (input.files.length > policy.maxFiles)
            throw new ArtifactError("too-large", `at most ${policy.maxFiles} files per attach`);
        const total = input.files.reduce((s, f) => s + f.bytes.byteLength, 0);
        if (total > policy.maxTotalBytes)
            throw new ArtifactError("too-large", `${total} bytes exceeds the ${policy.maxTotalBytes}-byte total`);
        if (input.commit && !/^[0-9a-f]{40}$/.test(input.commit))
            throw new ArtifactError("invalid-input", "a commit is a full 40-character sha");
        // Checked before anything is stored: a manifest that would not parse back is never posted.
        if (input.expiresAt != null &&
            (!/^\d{4}-\d{2}-\d{2}T[0-9:.]+(Z|[+-]\d{2}:\d{2})$/.test(input.expiresAt) ||
                Number.isNaN(Date.parse(input.expiresAt))))
            throw new ArtifactError("invalid-input", "expiresAt is an ISO-8601 date-time with a zone");
        if (input.supersedes != null && !/^art_[0-9a-f]{24}$/.test(input.supersedes))
            throw new ArtifactError("invalid-input", "supersedes is an artifact id (art_ and 24 hex)");
        const names = new Set();
        const avail = new Set(available);
        if (input.native === false) {
            avail.delete("github-attachment");
            avail.delete("github-issue-artifact");
        }
        // An expiry or a deletion guarantee is honoured by routing, not promised afterwards: attachments
        // cannot be deleted, so such files go where revocation deletes the bytes.
        if (input.deletable || input.expiresAt != null)
            avail.delete("github-attachment");
        // Issue artifacts are documented for issues only.
        if (input.target.kind !== "issue")
            avail.delete("github-issue-artifact");
        if (!options.commenter.supportsAttachments)
            avail.delete("github-attachment");
        const files = input.files.map((f) => {
            const v = checkFile(policy, f.filename, f.bytes.byteLength);
            if (!v.ok)
                throw new ArtifactError(v.code, v.reason);
            if (names.has(f.filename))
                throw new ArtifactError("invalid-input", `${f.filename} is listed twice`);
            names.add(f.filename);
            const c = classify(f.filename, f.bytes);
            const sha = sha256Hex(f.bytes);
            const p = chooseProvider(c, f.filename, f.bytes.byteLength, avail);
            return {
                id: artifactId({
                    repository: options.repository,
                    association: input.target,
                    purpose: input.purpose,
                    sha256: sha,
                    filename: f.filename,
                    commit: input.commit ?? null,
                }),
                filename: f.filename,
                mime: c.mime,
                bytes: f.bytes.byteLength,
                sha256: sha,
                provider: p,
                presentation: presentation(c),
                mismatch: c.mismatch,
                access: accessOf(p, input.audience ?? "writers"),
                deletable: p !== "github-attachment",
            };
        });
        const ids = files.map((f) => f.id);
        // Republishing the same bytes (in other storage) names its own id in `supersedes`.
        const migrated = input.supersedes && ids.includes(input.supersedes) ? [input.supersedes] : [];
        return {
            files,
            op: operationId(options.repository, targetKey(input.target), ids, migrated),
        };
    }
    /**
     * Whether a comment can carry trusted markers: written by the viewer or a trusted publisher,
     * never edited since (a collaborator can edit someone else's comment), and ending with the
     * operation marker that its own manifests hash to (a marker pasted into any other comment of a
     * trusted identity does not count). Null when it can; the reason otherwise.
     */
    function commentDistrust(c, target, p = parseComment(c.body)) {
        if (!trusted.has(c.author.toLowerCase()))
            return `written by ${c.author}, not a trusted publisher`;
        if (c.updatedAt && c.updatedAt !== c.createdAt)
            return "the comment was edited after it was published";
        const ids = p.manifests.map((m) => m.id);
        const migrated = p.manifests.filter((m) => m.supersedes === m.id).map((m) => m.id);
        const op = operationId(options.repository, targetKey(target), ids, migrated);
        // A migration published before migrations had their own key carries the plain key.
        const legacy = migrated.length > 0 &&
            p.operation === operationId(options.repository, targetKey(target), ids);
        if (p.manifests.length === 0 || (p.operation !== op && !legacy))
            return "not a complete Comforge publication";
        return null;
    }
    async function findPublished(target, op) {
        const comments = await options.thread.comments(target);
        return (comments.find((c) => {
            const p = parseComment(c.body);
            return p.operation === op && commentDistrust(c, target, p) === null;
        }) ?? null);
    }
    async function attach(input) {
        const { files, op } = plan(input);
        if (!input.execute)
            return { action: "plan", operation: op, files };
        const existing = await findPublished(input.target, op);
        if (existing) {
            const revokedIds = (await list(input.target)).artifacts
                .filter((a) => a.revoked)
                .map((a) => a.manifest.id);
            const gone = files.filter((f) => revokedIds.includes(f.id)).map((f) => f.id);
            if (gone.length > 0)
                throw new ArtifactError("revoked", "this publication was revoked; publish it again under another name or purpose, or as a new revision", { ids: gone });
        }
        if (existing)
            return {
                action: "replayed",
                operation: op,
                commentId: existing.id,
                manifests: parseComment(existing.body).manifests,
            };
        const j = options.journal;
        let rec = j ? await j.get(op) : null;
        if (j && !rec) {
            rec = {
                operationId: op,
                version: 1,
                state: "storing",
                commentId: null,
                manifests: files.map((f) => f.id),
            };
            if (!(await j.create(rec)))
                rec = await j.get(op);
        }
        const now = clock().toISOString();
        const manifests = [];
        const attachPaths = {};
        const attachFiles = [];
        for (const [i, f] of files.entries()) {
            const src = input.files[i];
            let storage;
            if (f.provider === "github-attachment") {
                storage = { provider: "github-attachment", url: null };
                // A name of our own: `gh` reads `#` as the start of alt text and resolves body paths
                // relative to the body file, so the file is staged beside it under the artifact id.
                const as = `${f.id}.${f.filename.toLowerCase().split(".").pop()}`;
                attachPaths[f.id] = `./${as}`;
                attachFiles.push({ bytes: src.bytes, as });
            }
            else {
                const p = provider(f.provider);
                if (!p.put)
                    throw new ArtifactError("unsupported", `${f.provider} cannot store files`);
                // Providers deduplicate: a retry after a partial publication reuses what was stored.
                storage = await p.put({
                    id: f.id,
                    filename: f.filename,
                    mime: f.mime,
                    bytes: src.bytes,
                    sha256: f.sha256,
                    issue: input.target.number,
                    audience: input.audience ?? "writers",
                });
            }
            manifests.push({
                schema: ARTIFACT_MANIFEST_SCHEMA,
                id: f.id,
                filename: f.filename,
                mime: f.mime,
                bytes: f.bytes,
                sha256: f.sha256,
                createdAt: now,
                publisher: options.viewer,
                repository: options.repository,
                association: { kind: input.target.kind, number: input.target.number, commentId: null },
                commit: input.commit ?? null,
                purpose: input.purpose,
                storage,
                access: { visibility: f.access },
                retention: { expiresAt: input.expiresAt ?? null },
                supersedes: input.supersedes ?? null,
            });
        }
        if (j && rec) {
            const next = { ...rec, version: rec.version + 1, state: "commenting" };
            if (await j.replace(op, rec.version, next))
                rec = next;
        }
        // Re-check just before the one non-idempotent step: a concurrent publisher may have won.
        const raced = await findPublished(input.target, op);
        if (raced)
            return {
                action: "replayed",
                operation: op,
                commentId: raced.id,
                manifests: parseComment(raced.body).manifests,
            };
        // Browser links are presentation only: a provider that cannot name one leaves the file
        // unlinked, and a failed lookup never fails the publication.
        const links = {};
        for (const m of manifests) {
            const href = await options.providers[m.storage.provider]?.link?.(m.storage).catch(() => null);
            if (href)
                links[m.id] = href;
        }
        const body = composeComment({
            manifests,
            operation: op,
            note: input.note,
            attachPaths,
            links,
        });
        let posted;
        try {
            posted = await options.commenter.comment(input.target, body, attachFiles);
        }
        catch (e) {
            if (e instanceof ArtifactError && e.code !== "uncertain")
                throw e;
            posted = null;
        }
        const readBack = await findPublished(input.target, op);
        if (!readBack)
            throw new ArtifactError("uncertain", "the comment could not be confirmed; run the same attach again to reconcile", { operation: op, commentId: posted?.id ?? null });
        const parsed = parseComment(readBack.body).manifests;
        const planned = files
            .map((f) => f.id)
            .sort()
            .join(",");
        if (parsed
            .map((m) => m.id)
            .sort()
            .join(",") !== planned)
            throw new ArtifactError("integrity", "the published comment does not carry exactly the planned manifests", { commentId: readBack.id });
        const unresolved = parsed.filter((m) => m.storage.provider === "github-attachment" && m.storage.url === null);
        if (unresolved.length > 0)
            throw new ArtifactError("integrity", "an attachment URL did not resolve in the published comment", { ids: unresolved.map((m) => m.id) });
        // What GitHub stored is checked, not assumed: each attachment is downloaded and verified.
        const att = options.providers["github-attachment"];
        for (const m of parsed.filter((x) => x.storage.provider === "github-attachment")) {
            if (!att)
                break;
            const v = verifyBytes(m, await att.get(m.storage, m.bytes));
            if (!v.verified)
                throw new ArtifactError("integrity", `${m.id}: the uploaded attachment ${v.reason}`, {
                    commentId: readBack.id,
                });
        }
        if (j && rec)
            await j.replace(op, rec.version, {
                ...rec,
                version: rec.version + 1,
                state: "published",
                commentId: readBack.id,
            });
        return { action: "created", operation: op, commentId: readBack.id, manifests: parsed };
    }
    /** Copies that a later migration of the same id replaced (per listing; never selected). */
    const replacedCopies = new WeakSet();
    async function list(target) {
        const [description, comments] = await Promise.all([
            options.thread.description(target),
            options.thread.comments(target),
        ]);
        const artifacts = [];
        const unmanaged = [];
        const revoked = new Set();
        /** Each listed copy's publication (operation marker): what concurrent duplicates share. */
        const publication = new Map();
        let invalid = 0;
        for (const u of discoverUnmanaged(description.body))
            unmanaged.push({ ...u, source: "description", author: description.author });
        for (const c of comments) {
            const editedOrForeign = !trusted.has(c.author.toLowerCase()) ||
                (c.updatedAt !== undefined && c.updatedAt !== c.createdAt);
            // A revocation counts only as a whole, unedited comment of a trusted identity.
            const revocation = editedOrForeign ? null : REVOKED_RE.exec(c.body);
            if (revocation)
                revoked.add(revocation[1]);
            const p = parseComment(c.body);
            invalid += p.invalidMarkers;
            const distrust = commentDistrust(c, target, p);
            for (const m of p.manifests) {
                const reason = distrust ??
                    (m.repository.toLowerCase() !== options.repository.toLowerCase()
                        ? `bound to ${m.repository}, not this repository`
                        : m.association.kind !== target.kind || m.association.number !== target.number
                            ? `bound to ${m.association.kind} #${m.association.number}, not this thread`
                            : m.publisher.toLowerCase() !== c.author.toLowerCase()
                                ? `claims publisher ${m.publisher}, but ${c.author} wrote the comment`
                                : null);
                const listed = {
                    manifest: { ...m, association: { ...m.association, commentId: c.id } },
                    commentId: c.id,
                    author: c.author,
                    trusted: reason === null,
                    untrustedReason: reason,
                    expired: isExpired(m, clock()),
                    superseded: false,
                    revoked: false,
                };
                artifacts.push(listed);
                publication.set(listed, p.operation ?? `comment:${c.id}`);
            }
            for (const u of discoverUnmanaged(c.body))
                unmanaged.push({ ...u, source: c.id, author: c.author });
        }
        // Concurrent publishers can each post the same publication (GitHub has no atomic
        // create-if-absent for comments): the earliest trusted copy of an id in one publication is
        // the one listed. The same id in another publication (a migration) is a separate copy, kept.
        const seen = new Set();
        const deduped = artifacts.filter((a) => {
            const copy = `${a.manifest.id}:${publication.get(a)}`;
            const key = `${copy}:${a.trusted}`;
            if (seen.has(key) || (!a.trusted && seen.has(`${copy}:true`)))
                return false;
            seen.add(key);
            return true;
        });
        artifacts.splice(0, artifacts.length, ...deduped);
        // Revisions: a trusted manifest naming another id supersedes that id.
        const supersededIds = new Set(artifacts
            .filter((a) => a.trusted && a.manifest.supersedes && a.manifest.supersedes !== a.manifest.id)
            .map((a) => a.manifest.supersedes));
        // Migrations: a trusted manifest naming its own id supersedes the earlier copies of that id
        // by the same publisher; never itself, another publisher's copy or an untrusted one.
        artifacts.forEach((a, i) => {
            if (!a.trusted || a.manifest.supersedes !== a.manifest.id)
                return;
            for (const earlier of artifacts.slice(0, i))
                if (earlier.trusted &&
                    earlier.manifest.id === a.manifest.id &&
                    earlier.manifest.publisher.toLowerCase() === a.manifest.publisher.toLowerCase())
                    replacedCopies.add(earlier);
        });
        for (const a of artifacts) {
            a.superseded = supersededIds.has(a.manifest.id) || replacedCopies.has(a);
            a.revoked = revoked.has(a.manifest.id);
        }
        return { target, artifacts, unmanaged, invalidMarkers: invalid };
    }
    /**
     * The one copy of an id that reads use. With a migration among the trusted copies, the latest
     * copy no migration replaced; otherwise the earliest trusted copy (as before migrations). An
     * untrusted copy is chosen only when no trusted copy exists, and readers refuse it.
     */
    function pick(listing, id) {
        const all = listing.artifacts.filter((a) => a.manifest.id === id);
        const trustedCopies = all.filter((a) => a.trusted);
        const active = trustedCopies.filter((a) => !replacedCopies.has(a));
        const migrated = trustedCopies.some((a) => a.manifest.supersedes === a.manifest.id);
        const found = (migrated ? active.at(-1) : trustedCopies[0]) ?? trustedCopies[0] ?? all[0];
        if (!found)
            throw new ArtifactError("not-found", `${id} is not on ${targetKey(listing.target)}`);
        return found;
    }
    /**
     * Bytes of one artifact, verified against its manifest. Untrusted, expired and revoked
     * artifacts are refused unless the caller says otherwise; nothing is returned unverified.
     */
    async function get(target, id, opts = {}) {
        const a = pick(await list(target), id);
        if (!a.trusted && !opts.allowUntrusted)
            throw new ArtifactError("forbidden", `${id} is not trusted here: ${a.untrustedReason}`, {
                author: a.author,
            });
        if (a.revoked)
            throw new ArtifactError("revoked", `${id} was revoked`);
        if (a.expired)
            throw new ArtifactError("expired", `${id} expired at ${a.manifest.retention.expiresAt}`);
        const bytes = await provider(a.manifest.storage.provider).get(a.manifest.storage, Math.min(opts.maxBytes ?? policy.maxBytes, a.manifest.bytes), { commentId: a.commentId });
        const v = verifyBytes(a.manifest, bytes);
        if (!v.verified)
            throw new ArtifactError("integrity", `${id}: ${v.reason}`, {
                expected: { bytes: a.manifest.bytes, sha256: a.manifest.sha256 },
                actual: v.actual,
            });
        return {
            manifest: a.manifest,
            bytes,
            presentation: presentation(classify(a.manifest.filename, bytes)),
        };
    }
    async function verify(target, id) {
        try {
            const r = await get(target, id);
            return { id, verified: true, bytes: r.manifest.bytes, sha256: r.manifest.sha256 };
        }
        catch (e) {
            if (e instanceof ArtifactError)
                return { id, verified: false, code: e.code, reason: e.message };
            throw e;
        }
    }
    /** An unmanaged attachment a person uploaded: its bytes, with the digest observed on download. */
    async function getUnmanaged(http, url, maxBytes = policy.maxBytes) {
        const d = await http.download(url, maxBytes, "*/*");
        return { url, bytes: d.bytes, sha256: d.sha256, contentType: d.contentType };
    }
    /** Writes verified artifacts into `dir`: never overwrites, never follows a name out of `dir`. */
    async function pull(target, dir, ids) {
        const listing = await list(target);
        const wanted = ids ?? [
            ...new Set(listing.artifacts
                .filter((a) => a.trusted && !a.revoked && !a.expired && !a.superseded)
                .map((a) => a.manifest.id)),
        ];
        const out = [];
        for (const id of wanted) {
            try {
                const r = await get(target, id);
                const name = `${id}-${r.manifest.filename}`;
                const file = path.join(path.resolve(dir), name);
                // The name was checked when the manifest was read; checked again where it becomes a path.
                if (!checkFilename(name).ok ||
                    path.basename(file) !== name ||
                    path.dirname(file) !== path.resolve(dir))
                    throw new ArtifactError("unsafe-name", "the artifact's name is not a single safe file name");
                const fh = await open(file, "wx", 0o600);
                try {
                    await fh.writeFile(r.bytes);
                }
                finally {
                    await fh.close();
                }
                out.push({ id, file, verified: true });
            }
            catch (e) {
                if (!(e instanceof ArtifactError) && e.code !== "EEXIST")
                    throw e;
                out.push({
                    id,
                    file: null,
                    verified: false,
                    code: e instanceof ArtifactError ? e.code : "conflict",
                    reason: e.message,
                });
            }
        }
        return out;
    }
    /** Deletes the stored bytes where the provider can, and records the revocation on the thread. */
    async function revoke(target, id, execute) {
        const a = pick(await list(target), id);
        if (!a.trusted)
            throw new ArtifactError("forbidden", `${id} is not trusted here: ${a.untrustedReason}`);
        // Deleting is the publisher's own act: a trusted reviewer's artifact is not the viewer's to delete.
        if (a.manifest.publisher.toLowerCase() !== options.viewer.toLowerCase())
            throw new ArtifactError("forbidden", `${id} was published by ${a.manifest.publisher}; only its publisher revokes it`);
        if (!execute)
            return { id, action: "plan", provider: a.manifest.storage.provider };
        const outcome = await provider(a.manifest.storage.provider).revoke(a.manifest.storage, {
            id,
            filename: a.manifest.filename,
            sha256: a.manifest.sha256,
            target,
        });
        // Two different things: the reference is withdrawn (readers refuse it), and the bytes are
        // deleted only where the storage allows it. A native attachment's bytes stay readable to
        // anyone with repository read access who holds its URL.
        const bytes = outcome === "revoked" ? "deleted" : outcome === "already-gone" ? "already-gone" : "retained";
        if (!a.revoked)
            await options.commenter.comment(target, `Revoked artifact \`${id}\` (${a.manifest.filename}): reference withdrawn; bytes ${bytes}.\n\n<!-- comforge-artifact-revoked v1 id=${id} -->`, []);
        return { id, action: "revoked", reference: "withdrawn", bytes };
    }
    /** Revokes every trusted artifact on the thread whose retention has run out. */
    async function prune(target, execute) {
        const expired = (await list(target)).artifacts.filter((a) => a.trusted &&
            a.expired &&
            !a.revoked &&
            a.manifest.publisher.toLowerCase() === options.viewer.toLowerCase());
        const done = [];
        for (const a of expired)
            done.push(await revoke(target, a.manifest.id, execute));
        return done;
    }
    return { plan, attach, list, get, verify, pull, revoke, prune, getUnmanaged };
}
// --- GitHub thread access ----------------------------------------------------------------------
export function createGitHubThread(http, repository) {
    const base = `/repos/${repository}`;
    return {
        supportsAttachments: false,
        async description(t) {
            const i = (await http.json("GET", `${base}/issues/${t.number}`));
            return { author: i.user?.login ?? "ghost", body: i.body ?? "" };
        },
        async comments(t) {
            const out = [];
            for (let page = 1;; page++) {
                // A partial listing is never acted on: a revocation or publication could be past it.
                if (page > 30)
                    throw new ArtifactError("uncertain", "the listing is longer than 30 pages; refusing to act on part of it");
                const l = (await http.json("GET", `${base}/issues/${t.number}/comments?per_page=100&page=${page}`));
                for (const c of l)
                    out.push({
                        id: c.id,
                        author: c.user?.login ?? "ghost",
                        body: c.body ?? "",
                        createdAt: c.created_at,
                        ...(c.updated_at ? { updatedAt: c.updated_at } : {}),
                    });
                if (l.length < 100)
                    break;
            }
            return out;
        },
        async comment(t, body, attach) {
            if (attach.length > 0)
                throw new ArtifactError("unsupported", "native attachments need the GitHub CLI commenter");
            const c = (await http.json("POST", `${base}/issues/${t.number}/comments`, { body }));
            return { id: c.id };
        },
    };
}
/**
 * Posts through the GitHub CLI so images and videos become native attachments (`--attach`, the
 * documented interface). The body is passed as a file; arguments are an argv array, never a
 * shell string. Requires gh 2.99.0 or later.
 */
export function createGhCommenter(run, repository) {
    return {
        supportsAttachments: true,
        async comment(t, body, attach) {
            const dir = await mkdtemp(path.join(tmpdir(), "comforge-artifacts-"));
            try {
                const bodyFile = path.join(dir, "body.md");
                await writeFile(bodyFile, body, { mode: 0o600 });
                const args = [
                    t.kind === "issue" ? "issue" : "pr",
                    "comment",
                    String(t.number),
                    "-R",
                    repository,
                    "--body-file",
                    bodyFile,
                ];
                for (const a of attach) {
                    if (!/^art_[0-9a-f]{24}\.[a-z0-9]{1,8}$/.test(a.as))
                        throw new ArtifactError("invalid-input", "unexpected staged name");
                    const staged = path.join(dir, a.as);
                    await writeFile(staged, a.bytes, { mode: 0o600, flag: "wx" });
                    args.push("--attach", staged);
                }
                const r = await run("gh", args);
                if (r.status !== 0)
                    throw new ArtifactError("uncertain", `gh exited ${r.status}: ${r.stderr.trim().slice(0, 300)}`);
                const id = /#issuecomment-([0-9]+)/.exec(r.stdout)?.[1];
                return id ? { id: Number(id) } : null;
            }
            finally {
                await rm(dir, { recursive: true, force: true });
            }
        },
    };
}
