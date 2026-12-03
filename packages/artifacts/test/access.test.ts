import { describe, expect, test } from "bun:test";
import {
  type Commenter,
  createAttachmentProvider,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  inspectArchive,
} from "../src/index.ts";
import { createFakeGitHub } from "./fakeGitHub.ts";

// Who can read what, and what revocation deletes. The fake models what a live probe with GitHub
// Actions installation tokens measured: a `contents: read` token sees no draft release (403 on its
// assets), installation tokens of any permission get 404 on attachment URLs, and the comment's
// `full+json` rendering carries a signed image URL every reader of the comment can fetch.

const enc = new TextEncoder();
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);
const t1 = { kind: "issue" as const, number: 1 };

function world() {
  const gh = createFakeGitHub();
  const r = gh.repo("acme/app", "bot");
  gh.issue(r, 1);
  const make = (token: string) => {
    const http = createGitHubHttp({ token: async () => token, fetchImpl: gh.fetchImpl });
    const thread = createGitHubThread(http, "acme/app");
    const commenter: Commenter = {
      supportsAttachments: true,
      async comment(t, body, attach) {
        return attach.length
          ? { id: await gh.ghComment(r, t.number, body, [...attach]) }
          : thread.comment(t, body, []);
      },
    };
    const repo = { owner: "acme", name: "app" };
    return createExchange({
      repository: "acme/app",
      viewer: "bot",
      thread,
      commenter,
      providers: {
        "github-attachment": createAttachmentProvider(http, repo),
        "github-issue-artifact": createIssueArtifactProvider(http, repo),
        "github-release-asset": createReleaseAssetProvider(http, repo),
      },
    });
  };
  return { gh, r, publisher: make(r.token), reader: make(r.readToken) };
}

describe("M3 read access: verified for read-only and installation tokens, never broadened", () => {
  test("a writers-only asset is refused to a read-only token with the reason; a readers asset is not", async () => {
    const { publisher, reader } = world();
    const priv = await publisher.attach({
      target: t1,
      files: [{ filename: "w.bin", bytes: enc.encode("w") }],
      purpose: "output",
      execute: true,
    });
    const pub = await publisher.attach({
      target: t1,
      files: [{ filename: "r.bin", bytes: enc.encode("r") }],
      purpose: "output",
      audience: "readers",
      execute: true,
    });
    if (priv.action === "plan" || pub.action === "plan") throw new Error("x");
    expect(priv.manifests[0]?.access.visibility).toBe("writers");
    expect(pub.manifests[0]?.access.visibility).toBe("repository");
    await expect(reader.get(t1, priv.manifests[0]?.id as string)).rejects.toMatchObject({
      code: "forbidden",
      message: expect.stringContaining("push access"),
    });
    expect(
      new TextDecoder().decode((await reader.get(t1, pub.manifests[0]?.id as string)).bytes),
    ).toBe("r");
    // The publisher still reads both.
    expect((await publisher.verify(t1, priv.manifests[0]?.id as string)).verified).toBe(true);
  });

  test("an installation token reads a native attachment through the comment's signed rendering", async () => {
    const { gh, publisher, reader } = world();
    const r = await publisher.attach({
      target: t1,
      files: [{ filename: "shot.png", bytes: png() }],
      purpose: "evidence",
      execute: true,
    });
    if (r.action === "plan") throw new Error("x");
    gh.faults.appTokens = true;
    const before = gh.log.length;
    expect((await reader.get(t1, r.manifests[0]?.id as string)).bytes).toEqual(png());
    expect(gh.log.slice(before).some((l) => l.includes("private-user-images"))).toBe(true);
  });

  test("a read-only token cannot create the store or publish", async () => {
    const { reader, r } = world();
    await expect(
      reader.attach({
        target: t1,
        files: [{ filename: "x.bin", bytes: enc.encode("x") }],
        purpose: "output",
        execute: true,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(r.releases).toHaveLength(0);
    expect(r.issues.get(1)?.comments).toHaveLength(0);
  });
});

describe("M2 deletion guarantees are routing, not promises", () => {
  test("an expiry or --deletable keeps images out of native attachments", async () => {
    const { publisher } = world();
    const files = [{ filename: "shot.png", bytes: png() }];
    for (const extra of [{ expiresAt: "2099-01-01T00:00:00.000Z" }, { deletable: true }]) {
      const plan = await publisher.attach({
        target: t1,
        files,
        purpose: "evidence",
        ...extra,
        execute: false,
      });
      if (plan.action !== "plan") throw new Error("x");
      expect(plan.files[0]).toMatchObject({ provider: "github-release-asset", deletable: true });
    }
    const native = await publisher.attach({
      target: t1,
      files,
      purpose: "evidence",
      execute: false,
    });
    expect(native.action === "plan" && native.files[0]).toMatchObject({
      provider: "github-attachment",
      deletable: false,
    });
  });

  test("revoking reports the reference withdrawn and whether the bytes were deleted", async () => {
    const { publisher, r } = world();
    const res = await publisher.attach({
      target: t1,
      files: [
        { filename: "a.png", bytes: png() },
        { filename: "b.bin", bytes: enc.encode("b") },
      ],
      purpose: "output",
      execute: true,
    });
    if (res.action === "plan") throw new Error("x");
    const [img, bin] = res.manifests;
    expect(await publisher.revoke(t1, img?.id as string, true)).toMatchObject({
      reference: "withdrawn",
      bytes: "retained",
    });
    expect(await publisher.revoke(t1, bin?.id as string, true)).toMatchObject({
      reference: "withdrawn",
      bytes: "deleted",
    });
    expect(r.issues.get(1)?.comments.at(-2)?.body).toContain("reference withdrawn; bytes retained");
  });
});

describe("M5 archive inspection is preliminary metadata, never an extraction guarantee", () => {
  test("every report says what it covered and never claims extraction is safe", () => {
    const gz = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3, 4, 3, 0, 0, 0]);
    const g = inspectArchive(gz);
    expect(g).toMatchObject({ coverage: "trailer-only", extractionSafe: false, noFindings: true });
    expect(g?.limitations.join(" ")).toContain("not inspected");
    const tar = new Uint8Array(2048);
    tar.set(enc.encode("a.txt"), 0);
    tar.set(enc.encode("00000000000"), 124);
    tar[156] = "0".charCodeAt(0);
    tar.set(enc.encode("ustar"), 257);
    expect(inspectArchive(tar)).toMatchObject({
      coverage: "metadata",
      extractionSafe: false,
      noFindings: true,
    });
  });
});
