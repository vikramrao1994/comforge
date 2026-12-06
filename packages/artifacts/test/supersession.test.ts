import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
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
} from "../src/index.ts";
import { createFakeGitHub, type FakeRepo } from "./fakeGitHub.ts";

// The same bytes published again in another storage provider: the artifact id is
// content-derived, so both publications carry it; the later one names it in `supersedes`.
const webm = () => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]);
const issue42 = { kind: "issue" as const, number: 42 };

function setup() {
  const gh = createFakeGitHub();
  const r = gh.repo("acme/app", "bot");
  gh.issue(r, 42, "alice");
  const make = (
    o: { viewer?: string; token?: string; trusted?: string[]; now?: () => Date } = {},
  ) => {
    const http = createGitHubHttp({
      token: async () => o.token ?? r.token,
      fetchImpl: gh.fetchImpl,
    });
    const thread = createGitHubThread(http, "acme/app");
    const commenter: Commenter = {
      supportsAttachments: true,
      async comment(t, body, attach) {
        if (attach.length === 0) return thread.comment(t, body, []);
        return {
          id: await gh.ghComment(gh.repos.get("acme/app") as FakeRepo, t.number, body, [...attach]),
        };
      },
    };
    return createExchange({
      repository: "acme/app",
      viewer: o.viewer ?? "bot",
      trustedPublishers: o.trusted,
      thread,
      commenter,
      clock: o.now,
      providers: {
        "github-attachment": createAttachmentProvider(http),
        "github-issue-artifact": createIssueArtifactProvider(http, { owner: "acme", name: "app" }),
        "github-release-asset": createReleaseAssetProvider(http, { owner: "acme", name: "app" }),
      },
    });
  };
  return { gh, r, make };
}

/** Publishes the video natively, then loses the native bytes (an attachment URL that never resolves). */
async function nativeCopyLost(s: ReturnType<typeof setup>, ex = s.make()) {
  const first = await ex.attach({
    target: issue42,
    files: [{ filename: "demo.webm", bytes: webm() }],
    purpose: "evidence",
    execute: true,
  });
  if (first.action === "plan") throw new Error("plan");
  const m = first.manifests[0];
  if (!m || m.storage.provider !== "github-attachment")
    throw new Error(`expected a native attachment, got ${m?.storage.provider}`);
  s.gh.attachments.clear();
  return m.id;
}

async function migrate(
  ex: ReturnType<ReturnType<typeof setup>["make"]>,
  id: string,
  extra: { expiresAt?: string } = {},
) {
  const r = await ex.attach({
    target: issue42,
    files: [{ filename: "demo.webm", bytes: webm() }],
    purpose: "evidence",
    deletable: true,
    supersedes: id,
    execute: true,
    ...extra,
  });
  if (r.action === "plan") throw new Error("plan");
  expect(r.manifests[0]?.id).toBe(id);
  expect(r.manifests[0]?.storage.provider).toBe("github-release-asset");
  return r;
}

describe("the same bytes republished in another storage", () => {
  test("get, verify and pull select the migrated copy; list reports both copies", async () => {
    const s = setup();
    const ex = s.make();
    const id = await nativeCopyLost(s, ex);
    await expect(ex.get(issue42, id)).rejects.toMatchObject({ code: "not-found" });
    await migrate(ex, id);

    expect((await ex.verify(issue42, id)).verified).toBe(true);
    expect((await ex.get(issue42, id)).manifest.storage.provider).toBe("github-release-asset");
    const copies = (await ex.list(issue42)).artifacts.filter((a) => a.manifest.id === id);
    expect(copies.map((c) => [c.manifest.storage.provider, c.superseded])).toEqual([
      ["github-attachment", true],
      ["github-release-asset", false],
    ]);
    const pulled = await ex.pull(issue42, await mkdtemp(path.join(tmpdir(), "mig-")));
    expect(pulled).toEqual([expect.objectContaining({ id, verified: true })]);
  });

  test("a self-supersession by another trusted publisher does not move the artifact", async () => {
    const s = setup();
    const id = await nativeCopyLost(s, s.make());
    s.gh.attachments.clear();
    const other = s.make({ viewer: "alice", token: s.r.token });
    await migrate(other, id).catch(() => {});
    const ex = s.make({ trusted: ["alice"] });
    const copies = (await ex.list(issue42)).artifacts.filter((a) => a.manifest.id === id);
    expect(
      copies.find((c) => c.manifest.storage.provider === "github-attachment")?.superseded,
    ).toBe(false);
    expect((await ex.get(issue42, id).catch((e) => e)).code).toBe("not-found");
  });

  test("an untrusted copy never supersedes and is never selected", async () => {
    const s = setup();
    const id = await nativeCopyLost(s, s.make());
    const stranger = s.make({ viewer: "mallory", token: s.r.token });
    await migrate(stranger, id).catch(() => {});
    const ex = s.make(); // trusts only itself
    const copies = (await ex.list(issue42)).artifacts.filter((a) => a.manifest.id === id);
    expect(copies.filter((c) => c.trusted).every((c) => !c.superseded)).toBe(true);
    expect((await ex.get(issue42, id).catch((e) => e)).code).toBe("not-found");
  });

  test("revocation still refuses every copy", async () => {
    const s = setup();
    const ex = s.make();
    const id = await nativeCopyLost(s, ex);
    await migrate(ex, id);
    await ex.revoke(issue42, id, true);
    await expect(ex.get(issue42, id)).rejects.toMatchObject({ code: "revoked" });
    expect((await ex.verify(issue42, id)).verified).toBe(false);
  });

  test("an expired migrated copy is refused, with no fallback to the superseded copy", async () => {
    const s = setup();
    let now = new Date("2030-01-01T00:00:00Z");
    const ex = s.make({ now: () => now });
    const first = await ex.attach({
      target: issue42,
      files: [{ filename: "demo.webm", bytes: webm() }],
      purpose: "evidence",
      execute: true,
    });
    if (first.action === "plan") throw new Error("plan");
    const id = first.manifests[0]?.id as string;
    await migrate(ex, id, { expiresAt: "2030-01-02T00:00:00.000Z" });
    expect((await ex.get(issue42, id)).manifest.storage.provider).toBe("github-release-asset");
    now = new Date("2030-01-03T00:00:00Z");
    await expect(ex.get(issue42, id)).rejects.toMatchObject({ code: "expired" });
  });

  test("without a self-supersession the earliest trusted copy is still selected", async () => {
    const s = setup();
    const ex = s.make();
    const a = await ex.attach({
      target: issue42,
      files: [{ filename: "demo.webm", bytes: webm() }],
      purpose: "evidence",
      execute: true,
    });
    const b = await ex.attach({
      target: issue42,
      files: [{ filename: "demo.webm", bytes: webm() }],
      purpose: "evidence",
      deletable: true,
      execute: true,
    });
    if (a.action === "plan" || b.action === "plan") throw new Error("plan");
    expect((await ex.get(issue42, a.manifests[0]?.id as string)).manifest.storage.provider).toBe(
      "github-attachment",
    );
  });

  test("cross-id supersession is unchanged and a cycle between two ids terminates", async () => {
    const s = setup();
    const ex = s.make();
    const v1 = await ex.attach({
      target: issue42,
      files: [{ filename: "a.md", bytes: new TextEncoder().encode("1\n") }],
      purpose: "input",
      execute: true,
    });
    if (v1.action === "plan") throw new Error("plan");
    const v2 = await ex.attach({
      target: issue42,
      files: [{ filename: "a.md", bytes: new TextEncoder().encode("2\n") }],
      purpose: "input",
      supersedes: v1.manifests[0]?.id,
      execute: true,
    });
    if (v2.action === "plan") throw new Error("plan");
    // v1 republished naming v2: a cycle. Both are superseded for a default pull; explicit gets still work.
    await ex.attach({
      target: issue42,
      files: [{ filename: "a.md", bytes: new TextEncoder().encode("1\n") }],
      purpose: "input",
      deletable: true,
      supersedes: v2.manifests[0]?.id,
      execute: true,
    });
    const listing = await ex.list(issue42);
    expect(listing.artifacts.length).toBeGreaterThan(0);
    expect((await ex.get(issue42, v2.manifests[0]?.id as string)).bytes.byteLength).toBe(2);
  });
});
