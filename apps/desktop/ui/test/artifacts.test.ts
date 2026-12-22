/**
 * Issue #208 R1 §1: the artifact viewer's model as truth tables. What a listed file is worth
 * (verified manifest, superseded, expired, revoked, untrusted, unmanaged), what it is (kind),
 * how it may be previewed (never by running it), which filter it belongs to, whether bytes that
 * arrived are the bytes the manifest names, the inert outline of an HTML mockup, and the bounded
 * cache that forgets what the latest listing no longer authorizes.
 */
import { describe, expect, test } from "vitest";
import {
  ArtifactCache,
  type ArtifactEntry,
  categoryOf,
  entriesOf,
  htmlOutline,
  htmlPicture,
  kindOf,
  MAX_SAVE_BYTES,
  PREVIEW_BYTES,
  previewOf,
  sniff,
  trustOf,
  verifyBytes,
} from "../artifacts.ts";

const SHA = "a".repeat(64);
const listed = (over: Record<string, unknown> = {}, manifest: Record<string, unknown> = {}) => ({
  manifest: {
    schema: "comforge-artifact/v1",
    id: "art_0123456789abcdef01234567",
    filename: "inbox-mockup.png",
    mime: "image/png",
    bytes: 1024,
    sha256: SHA,
    createdAt: "2026-12-21T17:29:57.977Z",
    publisher: "example-bot[bot]",
    repository: "example/widgets",
    association: { kind: "issue", number: 42, commentId: 7 },
    commit: null,
    purpose: "input",
    storage: { provider: "github-issue-artifact", issue: 42, artifactNumber: 1, version: 1 },
    access: { visibility: "repository" },
    retention: { expiresAt: null },
    supersedes: null,
    ...manifest,
  },
  commentId: 7,
  author: "example-bot[bot]",
  trusted: true,
  expired: false,
  superseded: false,
  revoked: false,
  untrustedReason: null,
  ...over,
});

describe("trust: what a listed file is worth, never more", () => {
  test("each listing state has its own words; only a current trusted manifest can be fetched", () => {
    const t = (over: Record<string, unknown>) => trustOf(listed(over) as never);
    expect(t({})).toMatchObject({ state: "verifiable", fetchable: true });
    expect(t({ superseded: true })).toMatchObject({ state: "superseded", fetchable: true });
    expect(t({ expired: true })).toMatchObject({ state: "expired", fetchable: false });
    expect(t({ revoked: true })).toMatchObject({ state: "revoked", fetchable: false });
    // Revoked wins over every other flag: its bytes are withdrawn whatever else is true.
    expect(t({ revoked: true, expired: true, superseded: true }).state).toBe("revoked");
    expect(t({ trusted: false, untrustedReason: "edited" })).toMatchObject({ state: "untrusted", fetchable: false });
    expect(t({ trusted: false, untrustedReason: "edited" }).label.text).toMatch(/edited/);
  });
  test("an unmanaged attachment is never verified and never fetched here", () => {
    const entries = entriesOf(
      { artifacts: [], unmanaged: [{ url: "https://github.com/user-attachments/assets/x", name: "shot.png", source: "description", author: "someone" }] },
      "issue",
      42,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ unmanaged: true, trust: { state: "unmanaged", fetchable: false } });
    expect(entries[0]?.trust.label.text).toMatch(/not verified/i);
  });
  test("verification is a separate fact: a manifest is 'verifiable' until its bytes were checked", () => {
    expect(trustOf(listed() as never).label.text).not.toMatch(/^verified/i);
  });
});

describe("kind and preview: by declared type and name, never by running anything", () => {
  test.each([
    ["image/png", "a.png", "image", "image"],
    ["image/jpeg", "a.jpg", "image", "image"],
    ["image/webp", "a.webp", "image", "image"],
    ["image/gif", "a.gif", "image", "image"],
    ["image/svg+xml", "a.svg", "svg", "source"],
    ["text/markdown", "a.md", "markdown", "markdown"],
    ["text/html", "a.html", "html", "html"],
    ["application/json", "a.json", "json", "json"],
    ["text/x-diff", "a.diff", "diff", "text"],
    ["text/plain", "build.log", "log", "text"],
    ["text/plain", "notes.txt", "text", "text"],
    ["application/pdf", "a.pdf", "pdf", "pdf"],
    ["video/webm", "a.webm", "video", "video"],
    ["application/zip", "a.zip", "binary", "none"],
    ["application/octet-stream", "run.sh", "binary", "none"],
  ])("%s %s → %s, previewed as %s", (mime, name, kind, preview) => {
    expect(kindOf(mime, name)).toBe(kind);
    expect(previewOf(kindOf(mime, name))).toBe(preview);
  });
  test("a declared type the name contradicts is decided by the safer reading", () => {
    // An HTML file declared as an image is never drawn as an image or rendered: it is source.
    expect(kindOf("image/png", "mock.html")).toBe("html");
    expect(kindOf("text/plain", "mock.svg")).toBe("svg");
  });
});

describe("categories: the viewer's filters", () => {
  test.each([
    [{ purpose: "input", filename: "spec-notes.md", mime: "text/markdown" }, "specification"],
    [{ purpose: "input", filename: "focus-concept.html", mime: "text/html" }, "mockup"],
    [{ purpose: "input", filename: "inbox-mockup.png", mime: "image/png" }, "mockup"],
    [{ purpose: "evidence", filename: "overview-dark.png", mime: "image/png" }, "screenshot"],
    [{ purpose: "evidence", filename: "tour.webm", mime: "video/webm" }, "recording"],
    [{ purpose: "evidence", filename: "junit.json", mime: "application/json" }, "test"],
    [{ purpose: "output", filename: "studio-visual-001.md", mime: "text/markdown" }, "report"],
    [{ purpose: "review", filename: "review.md", mime: "text/markdown" }, "review"],
  ])("%o → %s", (manifest, category) => {
    expect(categoryOf(manifest as never)).toBe(category);
  });
});

describe("bytes: verified only when size, digest and type all match the manifest", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const digest = async (b: Uint8Array) =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource))].map((x) => x.toString(16).padStart(2, "0")).join("");

  test("the sniffed type of common formats", () => {
    expect(sniff(PNG)).toBe("image/png");
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniff(new TextEncoder().encode("GIF89a..."))).toBe("image/gif");
    expect(sniff(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniff(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniff(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe("video/webm");
    expect(sniff(new TextEncoder().encode("\0\0\0 ftypisom"))).toBe("video/mp4");
    expect(sniff(new TextEncoder().encode("# heading"))).toBe(null);
  });
  test("matching bytes are verified", async () => {
    const v = await verifyBytes(PNG, { bytes: PNG.length, sha256: await digest(PNG), mime: "image/png" });
    expect(v).toEqual({ ok: true, sha256: await digest(PNG) });
  });
  test("a wrong size, a wrong digest or a contradicting type is refused, each by name", async () => {
    const sha = await digest(PNG);
    expect(await verifyBytes(PNG, { bytes: PNG.length + 1, sha256: sha, mime: "image/png" })).toMatchObject({ ok: false, code: "size-mismatch" });
    expect(await verifyBytes(PNG, { bytes: PNG.length, sha256: SHA, mime: "image/png" })).toMatchObject({ ok: false, code: "digest-mismatch" });
    // Declared a JPEG, the bytes are a PNG: the image is not drawn.
    expect(await verifyBytes(PNG, { bytes: PNG.length, sha256: sha, mime: "image/jpeg" })).toMatchObject({ ok: false, code: "type-mismatch" });
    // Declared text, the bytes are a PDF.
    const pdf = new TextEncoder().encode("%PDF-1.7 x");
    expect(await verifyBytes(pdf, { bytes: pdf.length, sha256: await digest(pdf), mime: "text/plain" })).toMatchObject({ ok: false, code: "type-mismatch" });
  });
});

describe("HTML: an inert outline, never a rendering", () => {
  test("headings, paragraphs, lists and tables become text blocks; nothing active survives", () => {
    const html = `<!doctype html><html><head><title>Concept</title><style>body{}</style><script>alert(1)</script></head>
      <body onload="alert(2)"><h1>Execution focus</h1><p>Agent <b>working</b> <a href="javascript:alert(3)">link</a></p>
      <ul><li>Activity</li><li>Checks</li></ul><img src="https://example.invalid/track.png" alt="tracker">
      <iframe src="https://example.invalid"></iframe><svg onload="alert(4)"><text>x</text></svg>
      <table><tr><th>Stage</th><td>Agent</td></tr></table><form action="https://example.invalid"><input value="secret"></form></body></html>`;
    const blocks = htmlOutline(html);
    const text = JSON.stringify(blocks);
    expect(blocks[0]).toEqual({ t: "heading", level: 1, inline: [{ t: "text", v: "Execution focus" }] });
    expect(text).toContain("Activity");
    expect(text).toContain("Stage · Agent");
    expect(text).toContain("[image: tracker]");
    expect(text).not.toMatch(/alert|javascript:|example\.invalid|secret|body\{\}/);
  });
  test("bounded: a huge document stays a preview", () => {
    const html = `<body>${"<p>x</p>".repeat(5000)}</body>`;
    expect(htmlOutline(html).length).toBeLessThanOrEqual(600);
  });
});

describe("an HTML mockup as a picture", () => {
  const decoded = (html: string) => {
    const address = htmlPicture(html, "desktop");
    if (!address) return null;
    expect(address.startsWith("data:image/svg+xml;base64,")).toBe(true);
    return new TextDecoder().decode(Uint8Array.from(atob(address.split(",")[1] ?? ""), (c) => c.charCodeAt(0)));
  };
  test("keeps its markup and styles; nothing that loads, runs or links is in it", () => {
    const svg =
      decoded(`<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://example.invalid/r"><link rel="stylesheet" href="https://example.invalid/x.css"><base href="https://example.invalid/">
      <style>@import "https://example.invalid/i.css"; .lane{display:grid;color:#123456} .bg{background:url(https://example.invalid/bg.png)}</style><script>steal("one")</script></head>
      <body onload="steal()" @click="x"><div class="lane" onclick="steal()" style="background:url('https://example.invalid/s.png');margin:1px">Spec</div><a href="javascript:steal()">link</a>
      <img src="https://example.invalid/p.png" srcset="https://example.invalid/q.png 2x" onerror="steal()"><img src="data:image/png;base64,iVBORw0KGgo=">
      <iframe src="https://example.invalid/f"></iframe><object data="https://example.invalid/o"></object><form action="https://example.invalid/p"><button formaction="https://example.invalid/b">Go</button></form>
      <svg><script>steal()</script><use href="https://example.invalid/u#x"></use></svg><!-- https://example.invalid/comment --></body></html>`) as string;
    expect(svg).toContain("Spec");
    expect(svg).toContain("color:#123456");
    expect(svg).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(svg).not.toMatch(/example\.invalid|steal|javascript:|<script|<iframe|<object|<link|<meta|<base|\son[a-z]+=|@click/i);
  });
  test("an empty document has no picture", () => {
    expect(htmlPicture("<!doctype html><html><head></head><body></body></html>", "phone")).toBeNull();
  });
});

describe("cache: bounded, and only what the latest listing still authorizes", () => {
  const entry = (id: string, over: Record<string, unknown> = {}) =>
    entriesOf({ artifacts: [listed(over, { id, sha256: id.slice(4).padEnd(64, "0") }) as never], unmanaged: [] }, "issue", 42)[0] as ArtifactEntry;
  test("evicts the least recently used past its byte budget", () => {
    const cache = new ArtifactCache(10);
    cache.put(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"), new Uint8Array(4));
    cache.put(entry("art_bbbbbbbbbbbbbbbbbbbbbbbb"), new Uint8Array(4));
    cache.get(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"));
    cache.put(entry("art_cccccccccccccccccccccccc"), new Uint8Array(4));
    expect(cache.get(entry("art_bbbbbbbbbbbbbbbbbbbbbbbb"))).toBeNull();
    expect(cache.get(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"))).not.toBeNull();
    expect(cache.bytes).toBe(8);
  });
  test("a file larger than the whole budget is never kept", () => {
    const cache = new ArtifactCache(4);
    cache.put(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"), new Uint8Array(5));
    expect(cache.bytes).toBe(0);
  });
  test("a newer listing that revokes, expires or no longer lists a file drops its bytes", () => {
    const cache = new ArtifactCache(100);
    cache.put(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"), new Uint8Array(4));
    cache.put(entry("art_bbbbbbbbbbbbbbbbbbbbbbbb"), new Uint8Array(4));
    cache.put(entry("art_cccccccccccccccccccccccc"), new Uint8Array(4));
    cache.retain([entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"), entry("art_bbbbbbbbbbbbbbbbbbbbbbbb", { revoked: true })]);
    expect(cache.get(entry("art_aaaaaaaaaaaaaaaaaaaaaaaa"))).not.toBeNull();
    expect(cache.get(entry("art_bbbbbbbbbbbbbbbbbbbbbbbb"))).toBeNull();
    expect(cache.get(entry("art_cccccccccccccccccccccccc"))).toBeNull();
  });
  test("each preview has its own bound, and none is above what the published CLI reads", () => {
    for (const bound of Object.values(PREVIEW_BYTES)) expect(bound).toBeLessThanOrEqual(MAX_SAVE_BYTES);
    expect(PREVIEW_BYTES.video).toBeGreaterThan(5 * 1024 * 1024);
    expect(PREVIEW_BYTES.none).toBe(0);
  });
});
