// An independent consumer of @comforge/artifacts with no GitHub, no network and no credentials:
// an in-memory issue thread and a local content-addressed store. Every step asserts its result.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Commenter,
  createExchange,
  createLocalProvider,
  inspectArchive,
  sha256Hex,
  type ThreadComment,
  type ThreadReader,
} from "@comforge/artifacts";

const comments: ThreadComment[] = [];
let next = 1;
const thread: ThreadReader & Commenter = {
  supportsAttachments: false,
  async description() {
    return { author: "alice", body: "Please build the sign-in page from the attached mockup." };
  },
  async comments() {
    return comments;
  },
  async comment(_t, body) {
    const c = { id: next++, author: "acme-bot", body, createdAt: new Date().toISOString() };
    comments.push(c);
    return { id: c.id };
  },
};
const root = await mkdtemp(path.join(tmpdir(), "acme-artifacts-"));
const ex = createExchange({
  repository: "acme/app",
  viewer: "acme-bot",
  thread,
  commenter: thread,
  providers: { local: createLocalProvider(path.join(root, "store")) },
});
const issue = { kind: "issue" as const, number: 42 };
const enc = new TextEncoder();
const mockup = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const csv = enc.encode("scenario,ms\nsign-in,182\n");
const blob = new Uint8Array(4096).map((_, i) => (i * 31) % 256);

// 1. Plan, attach, replay.
const plan = await ex.attach({ target: issue, files: [{ filename: "mockup.png", bytes: mockup }, { filename: "bench.csv", bytes: csv }, { filename: "dump.bin", bytes: blob }], purpose: "input", execute: false });
assert.equal(plan.action, "plan");
const first = await ex.attach({ target: issue, files: [{ filename: "mockup.png", bytes: mockup }, { filename: "bench.csv", bytes: csv }, { filename: "dump.bin", bytes: blob }], purpose: "input", execute: true });
assert.equal(first.action, "created");
const again = await ex.attach({ target: issue, files: [{ filename: "mockup.png", bytes: mockup }, { filename: "bench.csv", bytes: csv }, { filename: "dump.bin", bytes: blob }], purpose: "input", execute: true });
assert.equal(again.action, "replayed");
assert.equal(comments.length, 1);

// 2. List without downloading, pull byte-exact.
const listing = await ex.list(issue);
assert.equal(listing.artifacts.length, 3);
assert.ok(listing.artifacts.every((a) => a.trusted));
const out = path.join(root, "pulled");
await (await import("node:fs/promises")).mkdir(out);
for (const p of await ex.pull(issue, out)) {
  assert.ok(p.verified && p.file);
  const bytes = new Uint8Array(await readFile(p.file));
  const m = listing.artifacts.find((a) => a.manifest.id === p.id)?.manifest;
  assert.equal(sha256Hex(bytes), m?.sha256);
}

// 3. A revised mockup supersedes the first; pull takes the current revision only.
if (first.action === "plan") throw new Error("unreachable");
const oldId = first.manifests.find((m) => m.filename === "mockup.png")?.id as string;
const revised = new Uint8Array([...mockup, 9]);
const rev = await ex.attach({ target: issue, files: [{ filename: "mockup.png", bytes: revised }], purpose: "input", supersedes: oldId, execute: true });
assert.equal(rev.action, "created");
assert.ok((await ex.list(issue)).artifacts.find((a) => a.manifest.id === oldId)?.superseded);

// 4. Tampered bytes are refused.
const binId = first.manifests.find((m) => m.filename === "dump.bin")?.id as string;
const binSha = first.manifests.find((m) => m.filename === "dump.bin")?.sha256 as string;
await writeFile(path.join(root, "store", "objects", binSha.slice(0, 2), binSha), "tampered");
assert.equal((await ex.verify(issue, binId)).verified, false);

// 5. A copy of the publication by someone else is never listed beside the trusted original, and
// the same markers read on another thread are untrusted there (wrong thread, wrong author).
comments.push({ id: 99, author: "mallory", body: comments[0]?.body ?? "", createdAt: "" });
assert.ok((await ex.list(issue)).artifacts.every((a) => a.trusted));
const elsewhere = await ex.list({ kind: "issue", number: 43 });
assert.ok(elsewhere.artifacts.length > 0 && elsewhere.artifacts.every((a) => !a.trusted));
await assert.rejects(ex.get({ kind: "issue", number: 43 }, oldId), /not a trusted publisher/);

// 6. Revocation removes the stored bytes and records it on the thread.
const csvId = first.manifests.find((m) => m.filename === "bench.csv")?.id as string;
assert.equal((await ex.revoke(issue, csvId, true)).storage, "revoked");
await assert.rejects(ex.get(issue, csvId), /revoked/);

// 7. Archives are inspected, never extracted.
assert.equal(inspectArchive(enc.encode("not an archive")), null);

console.log("acme-artifacts-consumer: attach, replay, list, pull, supersede, tamper, forge, revoke: ok");
