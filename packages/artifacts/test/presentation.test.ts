import { describe, expect, test } from "bun:test";
import {
  type Commenter,
  composeComment,
  createAttachmentProvider,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  parseComment,
} from "../src/index.ts";
import { isSafeRepoLink } from "../src/providers.ts";
import { createFakeGitHub } from "./fakeGitHub.ts";

// What a person sees in a publication comment: every stored file opens by its name, raster images
// stored as release assets preview inline, and nothing in a filename can break the table, the
// links or the markers. Links are durable GitHub browser URLs, never signed or expiring ones.

const enc = new TextEncoder();
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 3, 1, 4]);
const svg = () => enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>');
const t1 = { kind: "issue" as const, number: 1 };

function world() {
  const gh = createFakeGitHub();
  const r = gh.repo("acme/app", "bot");
  gh.issue(r, 1);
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
  const repo = { owner: "acme", name: "app" };
  const ex = createExchange({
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
  const lastBody = () => {
    const c = r.issues.get(1)?.comments ?? [];
    return c[c.length - 1]?.body ?? "";
  };
  return { gh, r, ex, lastBody };
}

describe("publication comments a person can use", () => {
  test("each stored file links by name; release-asset images preview; drafts say push access", async () => {
    const { ex, lastBody } = world();
    const r = await ex.attach({
      target: t1,
      files: [
        { filename: "spec.md", bytes: enc.encode("# Spec\n") },
        { filename: "shot.png", bytes: png() },
        { filename: "dump.bin", bytes: enc.encode("bytes") },
      ],
      purpose: "evidence",
      deletable: true,
      execute: true,
    });
    if (r.action === "plan") throw new Error("planned");
    const body = lastBody();
    const id = (name: string) => r.manifests.find((m) => m.filename === name)?.id as string;
    expect(body).toContain("[spec.md](https://github.com/acme/app/issues/1/artifacts/1)");
    expect(body).toMatch(
      /\[shot\.png\]\(https:\/\/github\.com\/acme\/app\/releases\/download\/untagged-\d+\/art_[0-9a-f]{24}__shot\.png\) \(push access\)/,
    );
    expect(body).toMatch(/\[dump\.bin\]\(https:\/\/github\.com\/acme\/app\/releases\/download\//);
    expect(body).toMatch(
      new RegExp(
        `!\\[${id("shot.png")} shot\\.png\\]\\(https://github\\.com/acme/app/releases/download/`,
      ),
    );
    expect(body).not.toMatch(new RegExp(`!\\[${id("dump.bin")}`));
    expect(body).toContain("comforge artifacts pull");
    // Presentation never changes what a reader parses.
    expect(
      parseComment(body)
        .manifests.map((m) => m.id)
        .sort(),
    ).toEqual(r.manifests.map((m) => m.id).sort());
  });

  test("a readers asset links to the published prerelease, without the push-access note", async () => {
    const { ex, lastBody } = world();
    await ex.attach({
      target: t1,
      files: [{ filename: "report.pdf", bytes: enc.encode("%PDF-1.4\n%%EOF\n") }],
      purpose: "output",
      audience: "readers",
      execute: true,
    });
    expect(lastBody()).toMatch(
      /\[report\.pdf\]\(https:\/\/github\.com\/acme\/app\/releases\/download\/comforge-artifacts-readers\/art_[0-9a-f]{24}__report\.pdf\) \|/,
    );
  });

  test("a native attachment keeps its inline image, and its URL still resolves for readers", async () => {
    const { ex, lastBody } = world();
    const r = await ex.attach({
      target: t1,
      files: [{ filename: "mock (v2)!_#.png", bytes: png() }],
      purpose: "input",
      execute: true,
    });
    if (r.action === "plan") throw new Error("planned");
    const parsed = parseComment(lastBody()).manifests[0];
    expect(parsed?.storage).toMatchObject({ provider: "github-attachment" });
    expect((parsed?.storage as { url: string | null }).url).toMatch(
      /^https:\/\/github\.com\/user-attachments\/assets\//,
    );
  });

  test("SVG is never previewed, even as a release asset", async () => {
    const { ex, lastBody } = world();
    const r = await ex.attach({
      target: t1,
      files: [{ filename: "icon.svg", bytes: svg() }],
      purpose: "input",
      execute: true,
    });
    if (r.action === "plan") throw new Error("planned");
    expect(lastBody()).not.toMatch(/!\[art_/);
  });

  test("characters the name policy allows are escaped in the link text", async () => {
    const { ex, lastBody } = world();
    await ex.attach({
      target: t1,
      files: [{ filename: "a)(b)!_#.bin", bytes: enc.encode("z") }],
      purpose: "input",
      execute: true,
    });
    expect(lastBody()).toMatch(
      /\| \[a\\\)\\\(b\\\)\\!\\_\\#\.bin\]\(https:\/\/github\.com\/acme\/app\//,
    );
  });

  test("the composer itself neutralizes a hostile name, should one ever reach it", () => {
    const name = "x](https://evil.example)![a](https://evil.example) | <!-- c.bin";
    const m = {
      schema: "comforge-artifact/v1" as const,
      id: "art_0123456789abcdef01234567",
      filename: name,
      mime: "application/octet-stream",
      bytes: 1,
      sha256: "0".repeat(64),
      createdAt: "2026-12-04T00:00:00.000Z",
      publisher: "bot",
      repository: "acme/app",
      association: { kind: "issue" as const, number: 1, commentId: null },
      commit: null,
      purpose: "input" as const,
      storage: {
        provider: "github-release-asset" as const,
        releaseId: 1,
        assetId: 2,
        audience: "readers" as const,
        name: "n",
      },
      access: { visibility: "repository" as const },
      retention: { expiresAt: null },
      supersedes: null,
    };
    const body = composeComment({
      manifests: [m],
      operation: "0".repeat(32),
      links: { [m.id]: "https://github.com/acme/app/releases/download/t/n" },
    });
    const row = body.split("\n").find((l) => l.includes("evil.example")) as string;
    expect(row).not.toContain("](https://evil");
    expect(row).not.toContain("<!--");
    expect(row.split(" | ")).toHaveLength(7);
    // Readers re-check names on parse, so such a manifest is refused there too.
    expect(parseComment(body)).toMatchObject({ manifests: [], invalidMarkers: 1 });
  });

  test("a browser URL outside this repository, or one that could break Markdown, is not linked", async () => {
    const { gh, ex, lastBody } = world();
    gh.faults.assetBrowserUrl = "https://github.com/other/repo/releases/download/t/a.bin";
    await ex.attach({
      target: t1,
      files: [{ filename: "a.bin", bytes: enc.encode("a") }],
      purpose: "output",
      execute: true,
    });
    expect(lastBody()).not.toContain("other/repo");
    expect(lastBody()).toContain("| a.bin |");
    for (const bad of [
      "https://github.com/acme/app/releases/download/t/a.bin) ![x](https://evil",
      'https://github.com/acme/app/x"onerror=1',
      "https://github.com/acme/app/a b",
      "https://github.com.evil/acme/app/x",
      "http://github.com/acme/app/x",
    ])
      expect(isSafeRepoLink(bad, { owner: "acme", name: "app" })).toBe(false);
    expect(
      isSafeRepoLink("https://github.com/acme/app/releases/download/t/a%20b.bin", {
        owner: "acme",
        name: "app",
      }),
    ).toBe(true);
  });

  test("a failed link lookup leaves the file unlinked and still publishes; a replay posts nothing new", async () => {
    const { gh, r, ex, lastBody } = world();
    gh.faults.assetBrowserUrl = "not a url";
    const files = [{ filename: "b.bin", bytes: enc.encode("b") }];
    const first = await ex.attach({ target: t1, files, purpose: "output", execute: true });
    expect(first.action).toBe("created");
    expect(lastBody()).toContain("| b.bin |");
    const count = r.issues.get(1)?.comments.length;
    const again = await ex.attach({ target: t1, files, purpose: "output", execute: true });
    expect(again.action).toBe("replayed");
    expect(r.issues.get(1)?.comments.length).toBe(count);
  });
});
