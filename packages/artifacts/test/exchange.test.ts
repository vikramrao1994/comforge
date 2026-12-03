import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Commenter,
  createAttachmentProvider,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  type Journal,
  type JournalRecord,
  sha256Hex,
} from "../src/index.ts";
import { createFakeGitHub, type FakeRepo } from "./fakeGitHub.ts";

const enc = new TextEncoder();
function png(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3,
  ]);
}
function random(n: number, seed = 7): Uint8Array {
  const b = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    b[i] = s >>> 24;
  }
  return b;
}
/** Representative formats as their signature bytes (or valid text), each moved byte-exact. */
const FORMATS: Record<string, Uint8Array> = {
  "mock.png": png(),
  "photo.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  "anim.gif": enc.encode("GIF89a\u0001\u0000"),
  "shot.webp": new Uint8Array([...enc.encode("RIFF"), 4, 0, 0, 0, ...enc.encode("WEBP"), 9]),
  "icon.svg": enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  "spec.pdf": enc.encode("%PDF-1.4\n%âã\n1 0 obj<<>>endobj\n%%EOF\n"),
  "plan.docx": new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...random(64, 1)]),
  "notes.md": enc.encode("# Notes\r\n\r\ntrailing   \r\nümlaut ✓ 🚀\nno final newline"),
  "readme.txt": enc.encode("plain\n"),
  "data.json": enc.encode('{"a":1}\n'),
  "conf.yaml": enc.encode("a: 1\n"),
  "feed.xml": enc.encode("<a/>\n"),
  "bench.csv": enc.encode("name,ms\nx,1\n"),
  "sheet.xlsx": new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...random(80, 2)]),
  "deck.pptx": new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...random(80, 3)]),
  "proto.html": enc.encode("<!doctype html><script>document.title='x'</script>\n"),
  "site.css": enc.encode("a{color:red}\n"),
  "app.js": enc.encode("console.log(1)\n"),
  "main.ts": enc.encode("export const a = 1;\n"),
  "trace.log": enc.encode("line\n"),
  "fix.patch": enc.encode("--- a\n+++ b\n"),
  "bundle.zip": new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]),
  "src.tar": new Uint8Array(1024),
  "logs.gz": new Uint8Array([0x1f, 0x8b, 8, 0, ...random(30, 4)]),
  "demo.mp4": new Uint8Array([0, 0, 0, 0x18, ...enc.encode("ftypisom"), ...random(20, 5)]),
  "demo.webm": new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...random(20, 6)]),
  "voice.mp3": new Uint8Array([0x49, 0x44, 0x33, ...random(20, 7)]),
  "tone.wav": new Uint8Array([...enc.encode("RIFF"), 1, 0, 0, 0, ...enc.encode("WAVE")]),
  "unknown.qzx": random(5000, 8),
};

interface Setup {
  gh: ReturnType<typeof createFakeGitHub>;
  r: FakeRepo;
  make: (o?: {
    viewer?: string;
    token?: string;
    journal?: Journal;
    trusted?: string[];
    now?: () => Date;
    repository?: string;
  }) => ReturnType<typeof createExchange>;
}

function setup(): Setup {
  const gh = createFakeGitHub();
  const r = gh.repo("acme/app", "bot");
  gh.issue(
    r,
    42,
    "alice",
    "Mockup: https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001",
  );
  gh.issue(r, 43, "bob");
  const make: Setup["make"] = (o = {}) => {
    const repository = o.repository ?? "acme/app";
    const http = createGitHubHttp({
      token: async () => o.token ?? r.token,
      fetchImpl: gh.fetchImpl,
    });
    const thread = createGitHubThread(http, repository);
    const commenter: Commenter = {
      supportsAttachments: true,
      async comment(t, body, attach) {
        if (attach.length === 0) return thread.comment(t, body, []);
        const target = gh.repos.get(repository) as FakeRepo;
        return { id: await gh.ghComment(target, t.number, body, [...attach]) };
      },
    };
    const [owner, name] = repository.split("/") as [string, string];
    return createExchange({
      repository,
      viewer: o.viewer ?? "bot",
      trustedPublishers: o.trusted,
      thread,
      commenter,
      journal: o.journal,
      clock: o.now,
      providers: {
        "github-attachment": createAttachmentProvider(http),
        "github-issue-artifact": createIssueArtifactProvider(http, { owner, name }),
        "github-release-asset": createReleaseAssetProvider(http, { owner, name }),
      },
    });
  };
  return { gh, r, make };
}

const issue42 = { kind: "issue" as const, number: 42 };

describe("byte-exact exchange of representative formats", () => {
  test("every format is attached in one comment, discovered without download, and pulled byte-exact", async () => {
    const { make, gh } = setup();
    const ex = make();
    const files = Object.entries(FORMATS).map(([filename, bytes]) => ({ filename, bytes }));
    const plan = await ex.attach({ target: issue42, files, purpose: "evidence", execute: false });
    if (plan.action !== "plan") throw new Error("expected a plan");
    const providers = Object.fromEntries(plan.files.map((f) => [f.filename, f.provider]));
    expect(providers["mock.png"]).toBe("github-attachment");
    expect(providers["demo.mp4"]).toBe("github-attachment");
    expect(providers["icon.svg"]).toBe("github-release-asset"); // active content never inline
    expect(providers["notes.md"]).toBe("github-issue-artifact");
    expect(providers["proto.html"]).toBe("github-issue-artifact");
    expect(providers["spec.pdf"]).toBe("github-release-asset");
    expect(providers["unknown.qzx"]).toBe("github-release-asset");
    expect(gh.log.length).toBe(0); // planning touches nothing

    const r = await ex.attach({ target: issue42, files, purpose: "evidence", execute: true });
    expect(r.action).toBe("created");
    const downloadsBefore = gh.log.filter((l) => l.includes("githubusercontent")).length;
    const listing = await ex.list(issue42);
    expect(gh.log.filter((l) => l.includes("githubusercontent")).length).toBe(downloadsBefore); // list never downloads
    expect(listing.artifacts.length).toBe(files.length);
    expect(listing.artifacts.every((a) => a.trusted)).toBe(true);
    expect(listing.unmanaged.map((u) => u.url)).toEqual([
      "https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001",
    ]);

    const dir = await mkdtemp(path.join(tmpdir(), "artifacts-"));
    const pulled = await ex.pull(issue42, dir);
    expect(pulled.every((p) => p.verified)).toBe(true);
    for (const p of pulled) {
      const name = path.basename(p.file as string).replace(/^art_[0-9a-f]{24}-/, "");
      expect(sha256Hex(new Uint8Array(await readFile(p.file as string)))).toBe(
        sha256Hex(FORMATS[name] as Uint8Array),
      );
    }
  });

  test("a 3 MB random binary round-trips byte-exact as a release asset", async () => {
    const { make } = setup();
    const ex = make();
    const bytes = random(3 * 1024 * 1024, 99);
    const r = await ex.attach({
      target: issue42,
      files: [{ filename: "dump.bin", bytes }],
      purpose: "output",
      execute: true,
    });
    if (r.action === "plan") throw new Error("expected execution");
    const got = await ex.get(issue42, r.manifests[0]?.id as string);
    expect(sha256Hex(got.bytes)).toBe(sha256Hex(bytes));
    expect(got.presentation).toBe("download");
  });
});

describe("association, commit binding and metadata", () => {
  test("a manifest carries every required field and binds to the thread, comment and commit", async () => {
    const { make } = setup();
    const ex = make();
    const commit = "a".repeat(40);
    const r = await ex.attach({
      target: { kind: "pull-request", number: 43 },
      files: [{ filename: "after.png", bytes: png() }],
      purpose: "evidence",
      commit,
      expiresAt: "2099-01-01T00:00:00.000Z",
      execute: true,
    });
    if (r.action === "plan") throw new Error("expected execution");
    const [listed] = (await ex.list({ kind: "pull-request", number: 43 })).artifacts;
    const m = listed?.manifest;
    expect(m?.schema).toBe("comforge-artifact/v1");
    expect(m?.commit).toBe(commit);
    expect(m?.association).toEqual({ kind: "pull-request", number: 43, commentId: r.commentId });
    expect(m?.repository).toBe("acme/app");
    expect(m?.publisher).toBe("bot");
    expect(m?.purpose).toBe("evidence");
    expect(m?.retention.expiresAt).toBe("2099-01-01T00:00:00.000Z");
    expect(m?.storage.provider).toBe("github-attachment");
    expect(m?.storage.provider === "github-attachment" && m.storage.url).toMatch(
      /^https:\/\/github\.com\/user-attachments\/assets\//,
    );
  });

  test("issue artifacts are not used on pull requests, whose documents fall back to release assets", async () => {
    const { make } = setup();
    const plan = await make().attach({
      target: { kind: "pull-request", number: 43 },
      files: [{ filename: "n.md", bytes: enc.encode("# x\n") }],
      purpose: "review",
      execute: false,
    });
    expect(plan.action === "plan" && plan.files[0]?.provider).toBe("github-release-asset");
  });

  test("native: false stores everything as release assets", async () => {
    const { make } = setup();
    const plan = await make().attach({
      target: issue42,
      files: [
        { filename: "a.png", bytes: png() },
        { filename: "n.md", bytes: enc.encode("x") },
      ],
      purpose: "input",
      native: false,
      execute: false,
    });
    expect(plan.action === "plan" && plan.files.map((f) => f.provider)).toEqual([
      "github-release-asset",
      "github-release-asset",
    ]);
  });
});

describe("idempotency, duplicates, concurrency and recovery", () => {
  const files = [
    { filename: "a.png", bytes: png() },
    { filename: "r.json", bytes: enc.encode("{}") },
  ];

  test("the same attach replays the published comment instead of duplicating it", async () => {
    const { make, r } = setup();
    const ex = make();
    const a = await ex.attach({ target: issue42, files, purpose: "evidence", execute: true });
    const b = await ex.attach({ target: issue42, files, purpose: "evidence", execute: true });
    expect(b.action).toBe("replayed");
    expect(a.action !== "plan" && b.action !== "plan" && a.commentId === b.commentId).toBe(true);
    expect(r.issues.get(42)?.comments.length).toBe(1);
    expect(r.release?.assets.length).toBe(1);
  });

  test("two concurrent publishers of the same files leave one comment and one asset", async () => {
    const { make, r } = setup();
    const [x, y] = await Promise.all([
      make()
        .attach({ target: issue42, files, purpose: "evidence", execute: true })
        .catch((e) => e),
      make()
        .attach({ target: issue42, files, purpose: "evidence", execute: true })
        .catch((e) => e),
    ]);
    // Both succeed: the loser reuses the winner's asset (or replays its comment).
    expect([x, y].map((v) => (v instanceof Error ? v.message : v.action)).sort()).toEqual(
      expect.arrayContaining([expect.stringMatching(/created|replayed/)]),
    );
    expect([x, y].every((v) => !(v instanceof Error))).toBe(true);
    expect(r.release?.assets.length).toBe(1);
    // At most a duplicate comment, which readers collapse to one listing per artifact.
    const listed = (await make().list(issue42)).artifacts;
    expect(listed.map((a) => a.manifest.id).length).toBe(2);
    expect(new Set(listed.map((a) => a.manifest.id)).size).toBe(2);
  });

  test("the same bytes on another thread get another id (scoped deduplication)", async () => {
    const { make } = setup();
    const ex = make();
    const p1 = await ex.attach({ target: issue42, files, purpose: "evidence", execute: false });
    const p2 = await ex.attach({
      target: { kind: "issue", number: 43 },
      files,
      purpose: "evidence",
      execute: false,
    });
    if (p1.action !== "plan" || p2.action !== "plan") throw new Error("plans");
    expect(p1.files[0]?.id).not.toBe(p2.files[0]?.id);
    expect(p1.operation).not.toBe(p2.operation);
  });

  test("an interrupted asset upload (starter state) is replaced on retry", async () => {
    const { make, gh, r } = setup();
    gh.faults.uploadStarterOnce = true;
    const ex = make();
    const big = [{ filename: "d.bin", bytes: random(4096) }];
    await expect(
      ex.attach({ target: issue42, files: big, purpose: "output", execute: true }),
    ).rejects.toMatchObject({ code: "uncertain" });
    expect(r.release?.assets[0]?.state).toBe("starter");
    const again = await ex.attach({
      target: issue42,
      files: big,
      purpose: "output",
      execute: true,
    });
    expect(again.action).toBe("created");
    expect(r.release?.assets.length).toBe(1);
    expect(r.release?.assets[0]?.state).toBe("uploaded");
  });

  test("a comment whose answer was lost is reconciled, not posted twice", async () => {
    const { make, gh, r } = setup();
    gh.faults.commentFailsAfterWrite = true;
    const ex = make();
    const only = [{ filename: "r.json", bytes: enc.encode("{}") }];
    const res = await ex.attach({
      target: issue42,
      files: only,
      purpose: "evidence",
      execute: true,
    });
    expect(res.action).toBe("created"); // read-back found the comment despite the 502
    expect(r.issues.get(42)?.comments.length).toBe(1);
  });

  test("a journal records the publication through to published", async () => {
    const { make } = setup();
    const store = new Map<string, JournalRecord>();
    const journal: Journal = {
      async get(id) {
        return store.get(id) ?? null;
      },
      async create(rec) {
        if (store.has(rec.operationId)) return false;
        store.set(rec.operationId, rec);
        return true;
      },
      async replace(id, v, next) {
        if (store.get(id)?.version !== v) return false;
        store.set(id, next);
        return true;
      },
    };
    const res = await make({ journal }).attach({
      target: issue42,
      files,
      purpose: "evidence",
      execute: true,
    });
    if (res.action === "plan") throw new Error("expected execution");
    const rec = store.get(res.operation);
    expect(rec?.state).toBe("published");
    expect(rec?.commentId).toBe(res.commentId);
  });
});

describe("revisions, expiry and revocation", () => {
  test("a revised mockup supersedes the earlier one; pull takes only the current revision", async () => {
    const { make } = setup();
    const ex = make({ trusted: ["alice"] });
    const v1 = await ex.attach({
      target: issue42,
      files: [{ filename: "mock.png", bytes: png() }],
      purpose: "input",
      execute: true,
    });
    if (v1.action === "plan") throw new Error("x");
    const v2bytes = new Uint8Array([...png(), 9, 9]);
    const v2 = await ex.attach({
      target: issue42,
      files: [{ filename: "mock.png", bytes: v2bytes }],
      purpose: "input",
      supersedes: v1.manifests[0]?.id,
      execute: true,
    });
    if (v2.action === "plan") throw new Error("x");
    const listing = await ex.list(issue42);
    expect(listing.artifacts.find((a) => a.manifest.id === v1.manifests[0]?.id)?.superseded).toBe(
      true,
    );
    const pulled = await ex.pull(issue42, await mkdtemp(path.join(tmpdir(), "rev-")));
    expect(pulled.map((p) => p.id)).toEqual([v2.manifests[0]?.id as string]);
  });

  test("a revised Markdown document becomes a new version of the same issue artifact, and both versions stay retrievable", async () => {
    const { make, r } = setup();
    const ex = make();
    const a = await ex.attach({
      target: issue42,
      files: [{ filename: "plan.md", bytes: enc.encode("v1\n") }],
      purpose: "input",
      execute: true,
    });
    const b = await ex.attach({
      target: issue42,
      files: [{ filename: "plan.md", bytes: enc.encode("v2\n") }],
      purpose: "input",
      execute: true,
    });
    if (a.action === "plan" || b.action === "plan") throw new Error("x");
    expect(r.issues.get(42)?.artifacts.length).toBe(1);
    expect(
      new TextDecoder().decode((await ex.get(issue42, a.manifests[0]?.id as string)).bytes),
    ).toBe("v1\n");
    expect(
      new TextDecoder().decode((await ex.get(issue42, b.manifests[0]?.id as string)).bytes),
    ).toBe("v2\n");
  });

  test("an expired artifact is refused and pruned", async () => {
    const { make } = setup();
    let now = new Date("2030-01-01T00:00:00Z");
    const ex = make({ now: () => now });
    const r = await ex.attach({
      target: issue42,
      files: [{ filename: "t.json", bytes: enc.encode("{}") }],
      purpose: "evidence",
      expiresAt: "2030-01-02T00:00:00.000Z",
      execute: true,
    });
    if (r.action === "plan") throw new Error("x");
    const id = r.manifests[0]?.id as string;
    expect((await ex.get(issue42, id)).bytes.byteLength).toBe(2);
    now = new Date("2030-01-03T00:00:00Z");
    await expect(ex.get(issue42, id)).rejects.toMatchObject({ code: "expired" });
    const pruned = await ex.prune(issue42, true);
    expect(pruned.map((p) => p.storage)).toEqual(["revoked"]);
    await expect(ex.get(issue42, id)).rejects.toMatchObject({ code: "revoked" });
  });

  test("revocation deletes a release asset; an attachment reports that it cannot be deleted", async () => {
    const { make, r } = setup();
    const ex = make();
    const res = await ex.attach({
      target: issue42,
      files: [
        { filename: "a.png", bytes: png() },
        { filename: "b.bin", bytes: random(10) },
      ],
      purpose: "output",
      execute: true,
    });
    if (res.action === "plan") throw new Error("x");
    const [img, bin] = res.manifests;
    expect((await ex.revoke(issue42, bin?.id as string, true)).storage).toBe("revoked");
    expect(r.release?.assets.length).toBe(0);
    expect((await ex.revoke(issue42, img?.id as string, true)).storage).toBe("unsupported");
    await expect(ex.get(issue42, img?.id as string)).rejects.toMatchObject({ code: "revoked" });
  });
});
