import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Commenter,
  composeComment,
  createAttachmentProvider,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createReleaseAssetProvider,
  parseComment,
} from "../src/index.ts";
import { createFakeGitHub, type FakeRepo } from "./fakeGitHub.ts";

const enc = new TextEncoder();
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function world() {
  const gh = createFakeGitHub();
  const a = gh.repo("acme/app", "bot");
  const b = gh.repo("evil/other", "mallory");
  gh.issue(a, 1);
  gh.issue(b, 1);
  function ex(repo: FakeRepo, token = repo.token, viewer = repo.login, repository = repo.slug) {
    const http = createGitHubHttp({ token: async () => token, fetchImpl: gh.fetchImpl });
    const thread = createGitHubThread(http, repository);
    const commenter: Commenter = {
      supportsAttachments: true,
      async comment(t, body, attach) {
        return attach.length
          ? { id: await gh.ghComment(repo, t.number, body, [...attach]) }
          : thread.comment(t, body, []);
      },
    };
    const [owner, name] = repository.split("/") as [string, string];
    return createExchange({
      repository,
      viewer,
      thread,
      commenter,
      providers: {
        "github-attachment": createAttachmentProvider(http),
        "github-release-asset": createReleaseAssetProvider(http, { owner, name }),
      },
    });
  }
  return { gh, a, b, ex };
}
const t1 = { kind: "issue" as const, number: 1 };

describe("authorization and repository isolation", () => {
  test("a credential for another repository sees nothing and reads nothing", async () => {
    const { a, b, ex } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.bin", bytes: enc.encode("secret") }],
      purpose: "output",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    // Repository B's token pointed at repository A: GitHub answers 404 (private).
    const intruder = ex(a, b.token, "mallory");
    await expect(intruder.list(t1)).rejects.toMatchObject({ code: "not-found" });
    await expect(intruder.get(t1, pub.manifests[0]?.id as string)).rejects.toMatchObject({
      code: "not-found",
    });
  });

  test("an attachment URL from another repository is not readable with this repository's token", async () => {
    const { a, b, ex, gh } = world();
    await ex(b).attach({
      target: t1,
      files: [{ filename: "m.png", bytes: png() }],
      purpose: "input",
      execute: true,
    });
    const url = (b.issues
      .get(1)
      ?.comments[0]?.body.match(
        /https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}/,
      ) ?? [""])[0];
    const http = createGitHubHttp({ token: async () => a.token, fetchImpl: gh.fetchImpl });
    await expect(http.download(url, 1000)).rejects.toMatchObject({ code: "not-found" });
  });

  test("a manifest copied into another repository's thread is not trusted there", async () => {
    const { a, b, ex } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.json", bytes: enc.encode("{}") }],
      purpose: "evidence",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    // Mallory pastes A's comment, markers and all, into B's issue.
    b.issues.get(1)?.comments.push({
      id: 5,
      user: { login: "mallory" },
      body: a.issues.get(1)?.comments[0]?.body as string,
      created_at: "",
    });
    const listed = (await ex(b).list(t1)).artifacts;
    expect(listed.length).toBe(1);
    expect(listed[0]?.trusted).toBe(false); // repository and publisher do not match
  });

  test("a marker in a comment by an untrusted author is listed untrusted and refused on get", async () => {
    const { a, ex } = world();
    const forged = composeComment({
      manifests: [],
      operation: "0".repeat(32),
    });
    a.issues
      .get(1)
      ?.comments.push({ id: 9, user: { login: "stranger" }, body: forged, created_at: "" });
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.json", bytes: enc.encode("{}") }],
      purpose: "evidence",
      execute: false,
    });
    if (pub.action !== "plan") throw new Error("x");
    // A stranger republishes the bot's exact comment text under their own name.
    const real = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.json", bytes: enc.encode("{}") }],
      purpose: "evidence",
      execute: true,
    });
    if (real.action === "plan") throw new Error("x");
    const body = a.issues.get(1)?.comments.find((c) => c.user.login === "bot")?.body as string;
    a.issues.get(1)?.comments.splice(0, a.issues.get(1)?.comments.length ?? 0, {
      id: 10,
      user: { login: "stranger" },
      body,
      created_at: "",
    });
    const e = ex(a);
    const listed = (await e.list(t1)).artifacts;
    expect(listed.every((x) => !x.trusted)).toBe(true);
    await expect(e.get(t1, real.manifests[0]?.id as string)).rejects.toMatchObject({
      code: "forbidden",
    });
    // And the stranger's copy does not count as the bot's publication: attach publishes anew.
    expect(
      (
        await e.attach({
          target: t1,
          files: [{ filename: "x.json", bytes: enc.encode("{}") }],
          purpose: "evidence",
          execute: true,
        })
      ).action,
    ).toBe("created");
  });
});

describe("integrity", () => {
  test("a corrupted download is refused with both digests", async () => {
    const { a, ex, gh } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.bin", bytes: enc.encode("payload") }],
      purpose: "output",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    gh.faults.corruptDownload = String(a.release?.assets[0]?.id);
    await expect(ex(a).get(t1, pub.manifests[0]?.id as string)).rejects.toMatchObject({
      code: "integrity",
    });
    expect((await ex(a).verify(t1, pub.manifests[0]?.id as string)).verified).toBe(false);
  });

  test("a tampered marker does not parse into a manifest", () => {
    const body =
      "<!-- comforge-artifact v1 eyJzY2hlbWEiOiJ4In0AAAAAAAAAAAA -->\n<!-- comforge-artifacts v1 op=00000000000000000000000000000000 -->";
    const p = parseComment(body);
    expect(p.manifests).toEqual([]);
    expect(p.invalidMarkers).toBe(1);
  });
});

describe("transport: SSRF and token handling", () => {
  test("a redirect to a host outside GitHub's download hosts is refused", async () => {
    const { a, ex, gh } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.bin", bytes: enc.encode("p") }],
      purpose: "output",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    for (const to of [
      "https://169.254.169.254/latest/meta-data",
      "http://release-assets.githubusercontent.com/1",
      "https://evil.example/x",
      "https://release-assets.githubusercontent.com.evil.example/1",
    ]) {
      gh.faults.redirectTo = to;
      await expect(ex(a).get(t1, pub.manifests[0]?.id as string)).rejects.toMatchObject({
        code: "unapproved-host",
      });
    }
  });

  test("the token is never sent to a signed download host", async () => {
    const { a, ex } = world();
    // The fake answers 400 when a download host receives an Authorization header.
    const pub = await ex(a).attach({
      target: t1,
      files: [
        { filename: "m.png", bytes: png() },
        { filename: "b.bin", bytes: enc.encode("b") },
      ],
      purpose: "output",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    for (const m of pub.manifests)
      expect((await ex(a).get(t1, m.id)).bytes.byteLength).toBe(m.bytes);
  });

  test("download refuses URLs that are not GitHub API or attachment URLs", async () => {
    const { a, gh } = world();
    const http = createGitHubHttp({ token: async () => a.token, fetchImpl: gh.fetchImpl });
    for (const u of [
      "https://example.com/x",
      "http://api.github.com/repos/acme/app/releases/assets/1",
      "https://api.github.com:8443/repos/acme/app/releases/assets/1",
      `https://user:pw${"@"}api.github.com/repos/acme/app/releases/assets/1`,
      "https://github.com/acme/app/raw/main/x",
      "file:///etc/passwd",
    ])
      await expect(http.download(u, 10)).rejects.toMatchObject({
        code: expect.stringMatching(/unapproved-host|invalid-input/),
      });
  });

  test("a response larger than the limit is refused without buffering it", async () => {
    const { a, ex } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.bin", bytes: new Uint8Array(5000) }],
      purpose: "output",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    await expect(
      ex(a).get(t1, pub.manifests[0]?.id as string, { maxBytes: 100 }),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  test("a failing token provider sends nothing", async () => {
    const { gh } = world();
    const http = createGitHubHttp({
      token: async () => {
        throw new Error("no");
      },
      fetchImpl: gh.fetchImpl,
    });
    await expect(http.json("GET", "/repos/acme/app/issues/1")).rejects.toMatchObject({
      code: "unauthorized",
    });
    expect(gh.log.length).toBe(0);
  });
});

describe("names, limits and active content", () => {
  test("malicious names are refused before anything is sent", async () => {
    const { a, ex, gh } = world();
    for (const filename of [
      "../x.png",
      "a/b.png",
      "..",
      ".env",
      "x‮gnp.exe",
      "con.txt",
      "a\u0000.png",
      "trailing. ",
      "x<y>.md",
      "",
    ]) {
      await expect(
        ex(a).attach({
          target: t1,
          files: [{ filename, bytes: png() }],
          purpose: "input",
          execute: true,
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/unsafe-name|invalid-input/),
      });
    }
    expect(gh.log.length).toBe(0);
  });

  test("executables, oversize files and too many files are refused", async () => {
    const { a, ex } = world();
    await expect(
      ex(a).attach({
        target: t1,
        files: [{ filename: "setup.exe", bytes: new Uint8Array([0x4d, 0x5a]) }],
        purpose: "input",
        execute: false,
      }),
    ).rejects.toMatchObject({ code: "denied-type" });
    const e = createExchange({
      ...{
        repository: "acme/app",
        viewer: "bot",
        thread: { description: async () => ({ author: "", body: "" }), comments: async () => [] },
        commenter: { supportsAttachments: false, comment: async () => null },
      },
      providers: {},
      policy: {
        maxBytes: 10,
        maxFiles: 2,
        maxTotalBytes: 15,
        deniedExtensions: [],
        allowedExtensions: null,
      },
    });
    await expect(
      e.attach({
        target: t1,
        files: [{ filename: "a.txt", bytes: new Uint8Array(11) }],
        purpose: "input",
        execute: false,
      }),
    ).rejects.toMatchObject({ code: "too-large" });
    await expect(
      e.attach({
        target: t1,
        files: ["a", "b", "c"].map((n) => ({ filename: `${n}.txt`, bytes: new Uint8Array(1) })),
        purpose: "input",
        execute: false,
      }),
    ).rejects.toMatchObject({ code: "too-large" });
    await expect(
      e.attach({
        target: t1,
        files: ["a", "b"].map((n) => ({ filename: `${n}.txt`, bytes: new Uint8Array(8) })),
        purpose: "input",
        execute: false,
      }),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  test("HTML, SVG and script are presented as text to read, never as images to render", async () => {
    const { a, ex } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [
        { filename: "x.svg", bytes: enc.encode("<svg onload=alert(1)/>") },
        { filename: "p.html", bytes: enc.encode("<script>alert(1)</script>") },
      ],
      purpose: "input",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    for (const m of pub.manifests) expect((await ex(a).get(t1, m.id)).presentation).toBe("text");
  });

  test("a PNG named .pdf is classified by its bytes and not attached natively", async () => {
    const { a, ex } = world();
    const plan = await ex(a).attach({
      target: t1,
      files: [{ filename: "fake.pdf", bytes: png() }],
      purpose: "input",
      execute: false,
    });
    expect(plan.action === "plan" && plan.files[0]).toMatchObject({
      mime: "image/png",
      mismatch: true,
      provider: "github-release-asset",
    });
  });

  test("pull never overwrites an existing file", async () => {
    const { a, ex } = world();
    const pub = await ex(a).attach({
      target: t1,
      files: [{ filename: "x.json", bytes: enc.encode("{}") }],
      purpose: "evidence",
      execute: true,
    });
    if (pub.action === "plan") throw new Error("x");
    const dir = await mkdtemp(path.join(tmpdir(), "pull-"));
    const id = pub.manifests[0]?.id as string;
    await writeFile(path.join(dir, `${id}-x.json`), "mine");
    const r = await ex(a).pull(t1, dir);
    expect(r[0]?.verified).toBe(false);
    expect(await readdir(dir)).toEqual([`${id}-x.json`]);
  });

  test("a note cannot smuggle a marker into the managed comment", () => {
    expect(() =>
      composeComment({
        manifests: [],
        operation: "0".repeat(32),
        note: "<!-- comforge-artifact v1 abc -->",
      }),
    ).toThrow();
  });
});
