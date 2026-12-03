import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  checkFilename,
  classify,
  createLocalProvider,
  discoverUnmanaged,
  inspectArchive,
  presentation,
  sha256Hex,
} from "../src/index.ts";

const enc = new TextEncoder();

function zipWith(
  names: string[],
  opts: { symlink?: boolean; usize?: number; csize?: number; localNames?: string[] } = {},
): Uint8Array {
  const locals: number[] = [];
  const offsets: number[] = [];
  for (const [k, n] of names.entries()) {
    const nb = [...enc.encode(opts.localNames?.[k] ?? n)];
    const h = new Uint8Array(30);
    const dv = new DataView(h.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(26, nb.length, true);
    offsets.push(locals.length);
    locals.push(...h, ...nb);
  }
  const cd: number[] = [];
  for (const [k, n] of names.entries()) {
    const nb = [...enc.encode(n)];
    const h = new Uint8Array(46);
    const dv = new DataView(h.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint32(20, opts.csize ?? 10, true);
    dv.setUint32(24, opts.usize ?? 10, true);
    dv.setUint16(28, nb.length, true);
    if (opts.symlink) dv.setUint32(38, (0o120777 << 16) >>> 0, true);
    dv.setUint32(42, offsets[k] as number, true);
    cd.push(...h, ...nb);
  }
  const eocd = new Uint8Array(22);
  const dv = new DataView(eocd.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(10, names.length, true);
  dv.setUint32(16, locals.length, true);
  return new Uint8Array([...locals, ...cd, ...eocd]);
}

function tarWith(entries: { name: string; type?: string; size?: number }[]): Uint8Array {
  const blocks: number[] = [];
  for (const e of entries) {
    const h = new Uint8Array(512);
    h.set(enc.encode(e.name), 0);
    h.set(enc.encode((e.size ?? 0).toString(8).padStart(11, "0")), 124);
    h[156] = (e.type ?? "0").charCodeAt(0);
    h.set(enc.encode("ustar"), 257);
    blocks.push(...h, ...new Uint8Array(Math.ceil((e.size ?? 0) / 512) * 512));
  }
  return new Uint8Array([...blocks, ...new Uint8Array(1024)]);
}

describe("archives are inspected, never extracted", () => {
  test("zip traversal, absolute paths and symlinks are findings", () => {
    const r = inspectArchive(zipWith(["ok.txt", "../../etc/passwd", "/abs", "C:\\win.ini"]));
    expect(r?.noFindings).toBe(false);
    expect(r?.findings.map((f) => f.finding).sort()).toEqual([
      "absolute-path",
      "absolute-path",
      "path-traversal",
    ]);
    expect(inspectArchive(zipWith(["link"], { symlink: true }))?.findings[0]?.finding).toBe(
      "link-entry",
    );
  });
  test("a local header that names another path than the central directory is a finding", () => {
    const r = inspectArchive(zipWith(["safe.txt"], { localNames: ["../../evil.txt"] }));
    expect(r?.noFindings).toBe(false);
    expect(r?.findings.map((f) => f.finding).sort()).toEqual(["header-mismatch", "path-traversal"]);
  });
  test("a zip bomb ratio is a finding", () => {
    expect(
      inspectArchive(zipWith(["big"], { usize: 4_000_000_000, csize: 1000 }))?.findings.map(
        (f) => f.finding,
      ),
    ).toContain("bomb-ratio");
  });
  test("tar traversal and links are findings; a clean tar is safe", () => {
    expect(inspectArchive(tarWith([{ name: "a.txt", size: 3 }]))?.noFindings).toBe(true);
    const r = inspectArchive(
      tarWith([
        { name: "../x", size: 1 },
        { name: "l", type: "2" },
        { name: "h", type: "1" },
      ]),
    );
    expect(r?.findings.map((f) => f.finding).sort()).toEqual([
      "link-entry",
      "link-entry",
      "path-traversal",
    ]);
  });
  test("a truncated zip is reported, not trusted", () => {
    expect(inspectArchive(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2]))?.findings[0]?.finding).toBe(
      "truncated",
    );
  });
  test("gzip reports its declared size from the trailer without inflating", () => {
    const g = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3, 4, 0, 0, 0, 0x40]);
    expect(inspectArchive(g)?.findings.map((f) => f.finding)).toContain("bomb-ratio");
  });
  test("non-archives return null", () => expect(inspectArchive(enc.encode("hello"))).toBeNull());
});

describe("classification", () => {
  test("bytes decide the format; text formats must be UTF-8", () => {
    expect(classify("x.csv", new Uint8Array([0xff, 0xfe, 0]))).toMatchObject({
      cls: "binary",
      mismatch: true,
    });
    expect(classify("x.exe.png", new Uint8Array([0x4d, 0x5a, 0x90]))).toMatchObject({
      cls: "binary",
      mismatch: true,
    });
    expect(classify("noext", enc.encode("hi"))).toMatchObject({ mime: "text/plain", cls: "text" });
    expect(classify("plan.docx", new Uint8Array([0x50, 0x4b, 3, 4]))).toMatchObject({
      cls: "document",
      mismatch: false,
    });
  });
  test("presentation: raster images natively, active content as text, binaries as downloads", () => {
    expect(
      presentation(
        classify("a.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      ),
    ).toBe("image");
    expect(presentation(classify("a.svg", enc.encode("<svg/>")))).toBe("text");
    expect(presentation(classify("a.pdf", enc.encode("%PDF-1.4")))).toBe("download");
  });
  test("filenames: unicode is kept, unsafe spellings are refused", () => {
    expect(checkFilename("Entwurf für Login.png")).toEqual({
      ok: true,
      name: "Entwurf für Login.png",
    });
    expect(checkFilename("a".repeat(256)).ok).toBe(false);
    expect(checkFilename("evil\u2066.png").ok).toBe(false);
  });
});

describe("discovery of human attachments", () => {
  test("assets and files links are found once each; malformed escapes do not throw", () => {
    const body = [
      "![shot](https://github.com/user-attachments/assets/11111111-2222-4333-8444-555555555555)",
      "[spec.pdf](https://github.com/user-attachments/files/123456/spec%20v2.pdf)",
      "again https://github.com/user-attachments/assets/11111111-2222-4333-8444-555555555555",
      "[bad](https://github.com/user-attachments/files/9/%E0%A4%A.pdf)",
      "not ours https://evil.example/user-attachments/assets/11111111-2222-4333-8444-555555555555",
    ].join("\n");
    const found = discoverUnmanaged(body);
    expect(found.map((f) => [f.kind, f.name])).toEqual([
      ["asset", null],
      ["file", "spec v2.pdf"],
      ["file", "%E0%A4%A.pdf"],
    ]);
  });
});

describe("local provider", () => {
  test("content-addressed, deduplicated, revocable", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "local-"));
    const p = createLocalProvider(root);
    const bytes = enc.encode("hello");
    const sha = sha256Hex(bytes);
    const ref = await p.put?.({
      id: "art_x",
      filename: "a.txt",
      mime: "text/plain",
      bytes,
      sha256: sha,
      issue: 1,
    });
    const again = await p.put?.({
      id: "art_y",
      filename: "b.txt",
      mime: "text/plain",
      bytes,
      sha256: sha,
      issue: 1,
    });
    expect(ref).toEqual(again);
    expect(new TextDecoder().decode(await p.get(ref as never, 100))).toBe("hello");
    const owner = {
      id: "art_x",
      filename: "a.txt",
      sha256: sha,
      target: { kind: "issue" as const, number: 1 },
    };
    await expect(
      p.revoke(ref as never, { ...owner, sha256: "0".repeat(64) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(await p.revoke(ref as never, owner)).toBe("revoked");
    expect(await p.revoke(ref as never, owner)).toBe("already-gone");
    await expect(p.get(ref as never, 100)).rejects.toMatchObject({ code: "not-found" });
  });
});
