/**
 * Issue #208: synthetic artifacts for the viewer's tests, its preview scenario and its captures.
 * Every byte is made here (a drawn PNG, Markdown, a hostile HTML mockup, JSON, a log); every
 * manifest carries the real size and SHA-256 of its bytes, except the ones that are meant to be
 * wrong. Nothing here is a screenshot or a real project's file.
 */

// ── SHA-256, synchronous (the fake answers synchronously) ─────────────────────────────────────
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74,
  0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d,
  0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e,
  0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
export function sha256Hex(data: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = data.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  view.setUint32(padded.length - 4, (len * 8) >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15] as number;
      const b = w[i - 2] as number;
      w[i] = ((w[i - 16] as number) + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + (w[i - 7] as number) + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i += 1) {
      const t1 =
        ((hh as number) +
          (rotr(e as number, 6) ^ rotr(e as number, 11) ^ rotr(e as number, 25)) +
          (((e as number) & (f as number)) ^ (~(e as number) & (g as number))) +
          (K[i] as number) +
          (w[i] as number)) >>>
        0;
      const t2 =
        ((rotr(a as number, 2) ^ rotr(a as number, 13) ^ rotr(a as number, 22)) +
          (((a as number) & (b as number)) ^ ((a as number) & (c as number)) ^ ((b as number) & (c as number)))) >>>
        0;
      hh = g;
      g = f;
      f = e;
      e = ((d as number) + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    const add = [a, b, c, d, e, f, g, hh] as number[];
    for (let i = 0; i < 8; i += 1) h[i] = ((h[i] as number) + (add[i] as number)) >>> 0;
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

// ── A PNG drawn in code (stored deflate blocks, no compression library) ──────────────────────
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const chunk = (type: string, data: Uint8Array) => {
  const t = new TextEncoder().encode(type);
  return concat([u32(data.length), t, data, u32(crc32(concat([t, data])))]);
};
export function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), y * (width * 3 + 1) + 1 + x * 3);
  }
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let at = 0; at < raw.length; at += 65535) {
    const part = raw.subarray(at, Math.min(raw.length, at + 65535));
    const last = at + 65535 >= raw.length ? 1 : 0;
    blocks.push(new Uint8Array([last, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255]), part);
  }
  let a = 1;
  let b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  blocks.push(u32(((b << 16) | a) >>> 0));
  const ihdr = concat([u32(width), u32(height), new Uint8Array([8, 2, 0, 0, 0])]);
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", concat(blocks)),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** A synthetic "mockup": a lane of five stage boxes over an inspector, in the site's greys and blue. */
export const MOCKUP_PNG = png(240, 150, (x, y) => {
  const box = Math.floor((x - 10) / 45);
  const inLane = y > 20 && y < 50 && x > 10 && x < 230 && (x - 10) % 45 < 40;
  if (inLane) return box === 2 ? [37, 99, 235] : [203, 213, 225];
  if (y > 64 && y < 140 && x > 10 && x < 230) return y < 76 ? [148, 163, 184] : [241, 245, 249];
  return [255, 255, 255];
});
/** A synthetic "screenshot" of a passing check list. */
export const SCREENSHOT_PNG = png(200, 120, (x, y) =>
  y % 24 < 14 && x > 12 && x < 24 ? [22, 163, 74] : y % 24 < 14 && x > 32 && x < 170 ? [148, 163, 184] : [248, 250, 252],
);

const text = (s: string) => new TextEncoder().encode(s);
export const STORYBOARD_MD = text(
  "# Studio visual experience: storyboard (synthetic)\n\n## Visual chapters\n\n1. Overview: one *Needs you* list.\n2. Workflows: connected stage boxes.\n3. Execution focus: **Activity**, Checks, Evidence, Details.\n\n```\nagent → verify → PR\n```\n\n[A link](javascript:alert(1)) stays text.\n",
);
export const CONCEPT_HTML = text(
  `<!doctype html><html><head><title>Execution focus concept</title><link rel="stylesheet" href="https://example.invalid/x.css"><script>fetch("https://example.invalid/steal")</script></head>
<body onload="alert(1)"><h1>Execution focus (concept)</h1><p>Agent <strong>working</strong> on <a href="javascript:alert(2)">WIDGET-42</a>.</p>
<img src="https://example.invalid/pixel.png" alt="stage lane"><ul><li>Activity</li><li>Checks</li><li>Evidence</li></ul>
<iframe src="https://example.invalid/frame"></iframe><svg onload="alert(3)"><text>x</text></svg>
<table><tr><th>Stage</th><td>Agent</td></tr><tr><th>Next</th><td>Verify</td></tr></table></body></html>`,
);
export const JUNIT_JSON = text(JSON.stringify({ suite: "studio", tests: 1180, failures: 0, skipped: 3, durationMs: 41230 }));
export const REPORT_MD = text(
  "# Report (synthetic)\n\nWhat was found, what changed, measured against the base.\n\n- Visible words: fewer.\n- Clicks: fewer.\n",
);
export const BUILD_LOG = text("$ bun run test\n✓ 1180 passed\n✓ 3 skipped\nDone in 41.2s\n");

export interface FixtureArtifact {
  listed: Record<string, unknown>;
  bytes: Uint8Array | null;
}
let counter = 0;
const nextId = () => `art_${(++counter).toString(16).padStart(24, "0")}`;

export function artifact(
  filename: string,
  mime: string,
  bytes: Uint8Array | null,
  over: {
    purpose?: string;
    target?: "issue" | "pull";
    number?: number;
    commit?: string | null;
    size?: number;
    sha256?: string;
    createdAt?: string;
    flags?: Record<string, unknown>;
    visibility?: string;
    expiresAt?: string | null;
  } = {},
): FixtureArtifact {
  const id = nextId();
  return {
    bytes,
    listed: {
      manifest: {
        schema: "comforge-artifact/v1",
        id,
        filename,
        mime,
        bytes: over.size ?? bytes?.length ?? 0,
        sha256: over.sha256 ?? (bytes ? sha256Hex(bytes) : "0".repeat(64)),
        createdAt: over.createdAt ?? "2026-12-21T17:29:57.000Z",
        publisher: "example-bot[bot]",
        repository: "example/widgets",
        association: { kind: over.target === "pull" ? "pull-request" : "issue", number: over.number ?? 42, commentId: 1 },
        commit: over.commit ?? null,
        purpose: over.purpose ?? "evidence",
        storage: { provider: "github-issue-artifact", issue: over.number ?? 42, artifactNumber: counter, version: 1 },
        access: { visibility: over.visibility ?? "repository" },
        retention: { expiresAt: over.expiresAt ?? null },
        supersedes: null,
      },
      commentId: 1,
      author: "example-bot[bot]",
      trusted: true,
      expired: false,
      superseded: false,
      revoked: false,
      untrustedReason: null,
      ...(over.flags ?? {}),
    },
  };
}

/** The issue's and the pull request's files for the `artifacts` scenario (issue 42, PR 57). */
export function artifactSet(): { issue: FixtureArtifact[]; pull: FixtureArtifact[]; unmanaged: Record<string, unknown>[] } {
  counter = 0;
  const head = "c0ffee".padEnd(40, "1");
  return {
    issue: [
      artifact("studio-visual-storyboard.md", "text/markdown", STORYBOARD_MD, { purpose: "input" }),
      artifact("execution-focus-concept.html", "text/html", CONCEPT_HTML, { purpose: "input" }),
      artifact("inbox-mockup.png", "image/png", MOCKUP_PNG, { purpose: "input" }),
      artifact("storyboard-v0.md", "text/markdown", text("# Old storyboard\n"), {
        purpose: "input",
        createdAt: "2026-12-20T10:00:00.000Z",
        flags: { superseded: true },
      }),
      artifact("corrupted-notes.md", "text/markdown", text("# Notes, altered in transit\n"), { purpose: "input", sha256: "f".repeat(64) }),
      artifact("lane.jpg", "image/jpeg", MOCKUP_PNG, { purpose: "input" }),
      artifact("old-mockup.png", "image/png", MOCKUP_PNG, { purpose: "input", flags: { revoked: true } }),
      artifact("expired-trace.log", "text/plain", BUILD_LOG, { purpose: "evidence", expiresAt: "2026-12-01T00:00:00.000Z", flags: { expired: true } }),
      artifact("edited-review.md", "text/markdown", text("# Review\n"), { purpose: "review", flags: { trusted: false, untrustedReason: "edited" } }),
    ],
    pull: [
      artifact("overview-dark.png", "image/png", SCREENSHOT_PNG, { target: "pull", number: 57, commit: head }),
      artifact("vitest-junit.json", "application/json", JUNIT_JSON, { target: "pull", number: 57, commit: head }),
      artifact("build.log", "text/plain", BUILD_LOG, { target: "pull", number: 57, commit: head }),
      artifact("studio-visual-001.md", "text/markdown", REPORT_MD, { target: "pull", number: 57, purpose: "output", commit: head }),
      artifact("tour.webm", "video/webm", null, { target: "pull", number: 57, size: 2_400_000, commit: head }),
      artifact("release-notes.pdf", "application/pdf", null, { target: "pull", number: 57, size: 98_000, purpose: "output", commit: head }),
      artifact("full-trace.json", "application/json", null, { target: "pull", number: 57, size: 48 * 1024 * 1024, visibility: "writers", commit: head }),
    ],
    unmanaged: [
      {
        url: "https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001",
        kind: "asset",
        name: "whiteboard-photo.png",
        source: "description",
        author: "a-person",
      },
    ],
  };
}

export function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
