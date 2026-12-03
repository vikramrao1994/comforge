import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ARTIFACT_MANIFEST_SCHEMA,
  type ArtifactManifest,
  assetName,
  type Commenter,
  classify,
  composeComment,
  createAttachmentProvider,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  inspectArchive,
  operationId,
  presentation,
  sha256Hex,
} from "../src/index.ts";
import { createFakeGitHub } from "./fakeGitHub.ts";

// Regression tests from an adversarial review of the first implementation (findings P1–P12,
// S1–S3): each test is the attack, and each must now fail.

const enc = new TextEncoder();
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]);
const t1 = { kind: "issue" as const, number: 1 };

function world(trusted: string[] = []) {
  const gh = createFakeGitHub();
  const r = gh.repo("acme/app", "bot");
  gh.issue(r, 1);
  gh.issue(r, 77);
  const http = createGitHubHttp({ token: async () => r.token, fetchImpl: gh.fetchImpl });
  const thread = createGitHubThread(http, "acme/app");
  const commenter: Commenter = {
    supportsAttachments: true,
    async comment(t, body, attach) {
      return attach.length
        ? { id: await gh.ghComment(r, t.number, body, [...attach]) }
        : thread.comment(t, body, []);
    },
  };
  const ex = createExchange({
    repository: "acme/app",
    viewer: "bot",
    trustedPublishers: trusted,
    thread,
    commenter,
    providers: {
      "github-attachment": createAttachmentProvider(http),
      "github-issue-artifact": createIssueArtifactProvider(http, { owner: "acme", name: "app" }),
      "github-release-asset": createReleaseAssetProvider(http, { owner: "acme", name: "app" }),
    },
  });
  /** A comment as `author` that is a complete, well-formed publication of `manifests`. */
  const post = (author: string, manifests: ArtifactManifest[], extra = "") => {
    const op = operationId(
      "acme/app",
      "issue:1",
      manifests.map((m) => m.id),
    );
    const body = `${composeComment({ manifests, operation: op })}${extra}`;
    const c = {
      id: 9000 + (r.issues.get(1)?.comments.length ?? 0),
      user: { login: author },
      body,
      created_at: "2030-01-01T00:00:00Z",
    };
    r.issues.get(1)?.comments.push(c);
    return c;
  };
  return { gh, r, http, ex, post };
}

const manifest = (over: Partial<ArtifactManifest>): ArtifactManifest => ({
  schema: ARTIFACT_MANIFEST_SCHEMA,
  id: "art_0123456789abcdef01234567",
  filename: "x.bin",
  mime: "application/octet-stream",
  bytes: 3,
  sha256: sha256Hex(enc.encode("abc")),
  createdAt: "2030-01-01T00:00:00.000Z",
  publisher: "bot",
  repository: "acme/app",
  association: { kind: "issue", number: 1, commentId: null },
  commit: null,
  purpose: "evidence",
  storage: { provider: "github-release-asset", releaseId: 1, assetId: 1, name: "x" },
  access: { visibility: "repository" },
  retention: { expiresAt: null },
  supersedes: null,
  ...over,
});

describe("P1 names: a manifest filename never becomes a path out of the pull directory", () => {
  test("a traversal or dotfile name read back from a marker is invalid, and pull writes nothing", async () => {
    const { ex, post } = world();
    for (const filename of ["z/../.envrc", ".npmrc", "a\\b", "evil]x.png"])
      post("bot", [manifest({ filename })]);
    const listing = await ex.list(t1);
    expect(listing.artifacts).toHaveLength(0);
    expect(listing.invalidMarkers).toBe(4);
    const dir = await mkdtemp(path.join(tmpdir(), "p1-"));
    await ex.pull(t1, dir);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("P2 listings: a partial listing is never acted on", () => {
  test("more comments than the listing bound is uncertain, not a silent truncation", async () => {
    const { ex, r } = world();
    const cs = r.issues.get(1)?.comments ?? [];
    for (let i = 0; i < 3001; i++)
      cs.push({ id: i + 1, user: { login: "spam" }, body: "x", created_at: "" });
    await expect(ex.list(t1)).rejects.toMatchObject({ code: "uncertain" });
  });
});

describe("P3 revocation deletes only the viewer's own storage", () => {
  test("a trusted publisher's manifest cannot steer the viewer's prune at a release binary or another issue", async () => {
    const { ex, post, gh } = world(["alice"]);
    // A real release binary that must survive, and Alice's expired manifests pointing at it.
    await ex.attach({
      target: t1,
      files: [{ filename: "seed.bin", bytes: enc.encode("seed") }],
      purpose: "output",
      execute: true,
    });
    const before = gh.log.length;
    post("alice", [
      manifest({
        id: "art_aaaaaaaaaaaaaaaaaaaaaaaa",
        publisher: "alice",
        retention: { expiresAt: "2000-01-01T00:00:00.000Z" },
        storage: {
          provider: "github-release-asset",
          releaseId: 1,
          assetId: 999,
          name: "release.zip",
        },
      }),
      manifest({
        id: "art_bbbbbbbbbbbbbbbbbbbbbbbb",
        publisher: "alice",
        filename: "n.md",
        retention: { expiresAt: "2000-01-01T00:00:00.000Z" },
        storage: { provider: "github-issue-artifact", issue: 77, artifactNumber: 3, version: null },
      }),
    ]);
    expect(await ex.prune(t1, true)).toEqual([]); // not the viewer's to delete
    await expect(ex.revoke(t1, "art_aaaaaaaaaaaaaaaaaaaaaaaa", true)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(gh.log.slice(before).filter((l) => l.startsWith("DELETE"))).toEqual([]);
  });

  test("the viewer's own manifest naming someone else's asset is refused before any DELETE", async () => {
    const { ex, post, gh, r } = world();
    await ex.attach({
      target: t1,
      files: [{ filename: "real.bin", bytes: enc.encode("real") }],
      purpose: "output",
      execute: true,
    });
    const real = r.release?.assets[0];
    const id = "art_cccccccccccccccccccccccc";
    post("bot", [
      manifest({
        id,
        filename: "f.bin",
        storage: {
          provider: "github-release-asset",
          releaseId: r.release?.id as number,
          assetId: real?.id as number,
          name: assetName(id, "f.bin"),
        },
      }),
    ]);
    const before = gh.log.length;
    await expect(ex.revoke(t1, id, true)).rejects.toMatchObject({ code: "forbidden" });
    expect(gh.log.slice(before).filter((l) => l.startsWith("DELETE"))).toEqual([]);
    expect(r.release?.assets).toHaveLength(1);
  });
});

describe("P5 types: a name never makes bytes an image", () => {
  test("HTML or random bytes named .png or .jpg are binary downloads, not image content", () => {
    for (const [name, bytes] of [
      ["evil.png", enc.encode("<html><script>x</script>")],
      ["r.jpg", new Uint8Array([1, 2, 3, 4])],
      ["v.mp4", enc.encode("hi")],
    ] as const) {
      const c = classify(name, bytes);
      expect(c).toMatchObject({ cls: "binary", mismatch: true });
      expect(presentation(c)).toBe("download");
    }
  });
});

describe("P6 plan: a manifest that would not read back is never posted", () => {
  test("a bad expiry or supersedes is refused before anything is stored", async () => {
    const { ex, gh } = world();
    const files = [{ filename: "a.bin", bytes: enc.encode("a") }];
    await expect(
      ex.attach({ target: t1, files, purpose: "output", expiresAt: "tomorrow", execute: true }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    await expect(
      ex.attach({ target: t1, files, purpose: "output", supersedes: "the old one", execute: true }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    expect(gh.log).toEqual([]);
  });
});

describe("P7 replay: a revoked publication is not silently replayed", () => {
  test("attaching the same files after revocation says so", async () => {
    const { ex } = world();
    const files = [{ filename: "a.bin", bytes: enc.encode("a") }];
    const r = await ex.attach({ target: t1, files, purpose: "output", execute: true });
    if (r.action === "plan") throw new Error("x");
    await ex.revoke(t1, r.manifests[0]?.id as string, true);
    await expect(
      ex.attach({ target: t1, files, purpose: "output", execute: true }),
    ).rejects.toMatchObject({ code: "revoked" });
  });
});

describe("P8 archives: what an extractor would create is checked, not only the directory", () => {
  test("PAX, GNU long-name and device entries are findings", () => {
    const block = (name: string, flag: string) => {
      const h = new Uint8Array(512);
      h.set(enc.encode(name), 0);
      h.set(enc.encode("00000000000"), 124);
      h[156] = flag.charCodeAt(0);
      h.set(enc.encode("ustar"), 257);
      return h;
    };
    for (const flag of ["x", "g", "L", "K", "3", "6"]) {
      const tar = new Uint8Array([
        ...block("PaxHeaders/x", flag),
        ...block("innocent.txt", "0"),
        ...new Uint8Array(1024),
      ]);
      const r = inspectArchive(tar);
      expect(r?.noFindings).toBe(false);
      expect(r?.findings.map((f) => f.finding)).toContain("unsupported-entry");
    }
  });
});

describe("P9 and P10 attachment links", () => {
  test("a ] in a filename is refused before upload", async () => {
    const { ex, gh } = world();
    await expect(
      ex.attach({
        target: t1,
        files: [{ filename: "shot]1.png", bytes: png() }],
        purpose: "evidence",
        execute: true,
      }),
    ).rejects.toMatchObject({ code: "unsafe-name" });
    expect(gh.log).toEqual([]);
  });

  test("an image link for the artifact's id in the note never chooses its URL", async () => {
    const { ex } = world();
    const files = [{ filename: "a.png", bytes: png() }];
    const plan = await ex.attach({ target: t1, files, purpose: "evidence", execute: false });
    if (plan.action !== "plan") throw new Error("x");
    const id = plan.files[0]?.id as string;
    const note = `See ![${id} a.png](https://github.com/user-attachments/assets/99999999-9999-4999-8999-999999999999)`;
    const r = await ex.attach({ target: t1, files, purpose: "evidence", note, execute: true });
    expect(r.action).toBe("created");
    expect((await ex.get(t1, id)).bytes).toEqual(png());
  });
});

describe("P11 transport: no dot segments in API paths", () => {
  test("a path that walks up is refused before anything is sent", async () => {
    const { http, gh } = world();
    for (const p of [
      "/repos/o/r/issues/../../../../user",
      "/repos/o/r/issues/%2e%2e/x",
      "/repos/o/r/issues/./1",
    ])
      await expect(http.json("GET", p)).rejects.toMatchObject({ code: "invalid-input" });
    expect(gh.log).toEqual([]);
  });
});

describe("S1 and S2: markers outside a whole, unedited publication are not trusted", () => {
  test("a publication followed by other text (as inside another kind of comment) is untrusted", async () => {
    const { ex, post } = world();
    post("bot", [manifest({})], "\n\n<!-- acme-lifecycle:completion v1 -->");
    const [a] = (await ex.list(t1)).artifacts;
    expect(a?.trusted).toBe(false);
    expect(a?.untrustedReason).toBe("not a complete Comforge publication");
  });

  test("markers added to a trusted publication break its operation hash", async () => {
    const { ex, post } = world();
    const c = post("bot", [manifest({})]);
    const forged = composeComment({
      manifests: [manifest({ id: "art_dddddddddddddddddddddddd" })],
      operation: "0".repeat(32),
    });
    c.body = `${forged
      .split("\n")
      .filter((l) => l.startsWith("<!-- comforge-artifact v1"))
      .join("\n")}\n${c.body}`;
    expect((await ex.list(t1)).artifacts.every((a) => !a.trusted)).toBe(true);
  });

  test("an edited publication is untrusted, and a revocation quoted inside other text revokes nothing", async () => {
    const { ex, post, r } = world();
    const c = post("bot", [manifest({})]);
    (c as { updated_at?: string }).updated_at = "2030-01-02T00:00:00Z";
    expect((await ex.list(t1)).artifacts[0]?.untrustedReason).toBe(
      "the comment was edited after it was published",
    );
    (c as { updated_at?: string }).updated_at = undefined;
    r.issues.get(1)?.comments.push({
      id: 77,
      user: { login: "bot" },
      body: "Quoting: <!-- comforge-artifact-revoked v1 id=art_0123456789abcdef01234567 --> as an example",
      created_at: "",
    });
    expect((await ex.list(t1)).artifacts[0]?.revoked).toBe(false);
  });
});

describe("S3 assets: a good asset is never replaced for want of a digest", () => {
  test("without a digest the bytes are compared, and the existing asset is reused", async () => {
    const { ex, gh, r } = world();
    const bytes = enc.encode("payload");
    const first = await ex.attach({
      target: t1,
      files: [{ filename: "p.bin", bytes }],
      purpose: "output",
      execute: true,
    });
    if (first.action === "plan") throw new Error("x");
    const assetId = r.release?.assets[0]?.id;
    gh.faults.noDigest = true;
    // Another publication that includes the same file: same artifact id, same asset.
    await ex.attach({
      target: t1,
      files: [
        { filename: "p.bin", bytes },
        { filename: "q.bin", bytes: enc.encode("q") },
      ],
      purpose: "output",
      execute: true,
    });
    expect(r.release?.assets.find((a) => a.name.endsWith("__p.bin"))?.id).toBe(assetId);
    expect((await ex.get(t1, first.manifests[0]?.id as string)).bytes).toEqual(bytes);
  });
});

describe("authorization context (P12) is covered by the MCP test; listing reasons are explicit", () => {
  test("a manifest on the wrong thread says so", async () => {
    const { ex, post } = world();
    post("bot", [manifest({ association: { kind: "issue", number: 2, commentId: null } })]);
    // The operation hash is the thread's own, so the binding reason is reported.
    expect((await ex.list(t1)).artifacts[0]?.untrustedReason).toBe(
      "bound to issue #2, not this thread",
    );
  });
});
