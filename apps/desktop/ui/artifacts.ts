/**
 * Issue #208 R1 §1: the artifact viewer's model. Pure, and tested as truth tables
 * (ui/test/artifacts.test.ts).
 *
 * What a file is worth comes from the published `comforge artifacts list` (its manifest and the
 * listing's flags) and, once fetched, from checking the bytes against that manifest here as well
 * (size, SHA-256 and the sniffed type). Integrity is never safety: a verified HTML file is still
 * only shown as source or as an inert outline, never rendered; an SVG is shown as source; a PDF,
 * a video or an archive is not previewed. An unmanaged attachment (a file a person dropped into
 * the issue) has no manifest: it is listed, never verified, and never fetched here.
 */
import type { Block, Inline } from "./markdown.ts";
import type { Label } from "./model.ts";

/** The largest file previewed in the window: base64 of it fits one engine answer (8 MiB). */
export const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
/** What the window keeps of fetched files, at most (a session cache; never written to disk). */
export const CACHE_BYTES = 24 * 1024 * 1024;

export interface ArtifactManifest {
  id: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  createdAt: string;
  publisher: string;
  repository?: string;
  association?: { kind: "issue" | "pull-request"; number: number; commentId: number | null };
  commit?: string | null;
  purpose: string;
  access?: { visibility: "repository" | "writers" | "local" };
  retention?: { expiresAt: string | null };
  supersedes?: string | null;
}

export interface ListedArtifact {
  manifest: ArtifactManifest;
  commentId?: number;
  author?: string;
  trusted: boolean;
  expired: boolean;
  superseded: boolean;
  revoked: boolean;
  untrustedReason?: string | null;
}

export interface UnmanagedListed {
  url: string;
  kind?: "asset" | "file";
  name: string | null;
  source?: "description" | number;
  author?: string;
}

export interface Listing {
  artifacts?: ListedArtifact[];
  unmanaged?: UnmanagedListed[];
}

export type TrustState =
  | "verifiable"
  | "superseded"
  | "expired"
  | "revoked"
  | "untrusted"
  | "unmanaged";
export interface Trust {
  state: TrustState;
  label: Label;
  /** Whether the bytes may be asked for at all: a current or superseded trusted manifest. */
  fetchable: boolean;
}

export function trustOf(a: ListedArtifact): Trust {
  if (a.revoked)
    return { state: "revoked", label: { text: "Revoked", tone: "error" }, fetchable: false };
  if (!a.trusted)
    return {
      state: "untrusted",
      label: {
        text: `Untrusted${a.untrustedReason ? `: ${a.untrustedReason}` : ""}`,
        tone: "error",
      },
      fetchable: false,
    };
  if (a.expired)
    return { state: "expired", label: { text: "Expired", tone: "warn" }, fetchable: false };
  if (a.superseded)
    return { state: "superseded", label: { text: "Superseded", tone: "neutral" }, fetchable: true };
  return {
    state: "verifiable",
    label: { text: "Manifest trusted", tone: "info" },
    fetchable: true,
  };
}

export type ArtifactKind =
  | "image"
  | "svg"
  | "markdown"
  | "html"
  | "json"
  | "diff"
  | "log"
  | "text"
  | "pdf"
  | "video"
  | "binary";
export type Preview = "image" | "markdown" | "html" | "json" | "text" | "source" | "none";

const ext = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? "";
const RASTER = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

/**
 * What a file is, from its declared type and its name. Where they disagree, the reading that is
 * shown more cautiously wins: an "image" named `.html` is HTML (source), anything named `.svg` is
 * SVG (source), and an executable or archive name is binary whatever its type says.
 */
export function kindOf(mime: string, filename: string): ArtifactKind {
  const m = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  const e = ext(filename);
  if (e === "svg" || m === "image/svg+xml") return "svg";
  if (["html", "htm", "xhtml"].includes(e) || m === "text/html" || m === "application/xhtml+xml")
    return "html";
  if (
    [
      "sh",
      "exe",
      "bat",
      "cmd",
      "app",
      "dmg",
      "pkg",
      "msi",
      "zip",
      "gz",
      "tgz",
      "tar",
      "jar",
      "bin",
    ].includes(e)
  )
    return "binary";
  if (m.startsWith("image/") && RASTER.has(m.slice(6)) && (RASTER.has(e) || e === ""))
    return "image";
  if (m.startsWith("image/") && RASTER.has(e)) return "image";
  if (m === "application/pdf" || e === "pdf") return "pdf";
  if (m.startsWith("video/") || ["webm", "mp4", "mov"].includes(e)) return "video";
  if (m === "text/markdown" || ["md", "markdown"].includes(e)) return "markdown";
  if (m === "application/json" || m.endsWith("+json") || e === "json") return "json";
  if (m === "text/x-diff" || m === "text/x-patch" || ["diff", "patch"].includes(e)) return "diff";
  if (e === "log") return "log";
  if (m.startsWith("text/") || ["txt", "csv", "yml", "yaml", "toml"].includes(e)) return "text";
  return "binary";
}

export function previewOf(kind: ArtifactKind): Preview {
  switch (kind) {
    case "image":
      return "image";
    case "markdown":
      return "markdown";
    case "html":
      return "html";
    case "json":
      return "json";
    case "svg":
      return "source";
    case "diff":
    case "log":
    case "text":
      return "text";
    default:
      return "none";
  }
}

export type Category =
  | "specification"
  | "mockup"
  | "report"
  | "screenshot"
  | "recording"
  | "test"
  | "review"
  | "other";
export const CATEGORY_LABELS: Record<Category, string> = {
  specification: "Specification",
  mockup: "Mockups",
  report: "Reports",
  screenshot: "Screenshots",
  recording: "Recordings",
  test: "Test evidence",
  review: "Reviews",
  other: "Other",
};

/** The viewer's filters, from the manifest's purpose, the file's kind and its name. */
export function categoryOf(m: Pick<ArtifactManifest, "purpose" | "filename" | "mime">): Category {
  const kind = kindOf(m.mime, m.filename);
  const name = m.filename.toLowerCase();
  if (m.purpose === "review") return "review";
  if (kind === "video") return "recording";
  if (m.purpose === "input")
    return kind === "image" ||
      kind === "html" ||
      kind === "svg" ||
      /mock|concept|design|storyboard-.*\.(png|html)/.test(name)
      ? "mockup"
      : "specification";
  if (
    /junit|test|coverage|vitest|playwright|axe/.test(name) ||
    (kind === "json" && m.purpose === "evidence")
  )
    return "test";
  if (kind === "image") return "screenshot";
  if (m.purpose === "output" || /report|audit/.test(name)) return "report";
  return "other";
}

export interface ArtifactEntry {
  /** Stable across listings: the manifest's id, or the unmanaged attachment's address. */
  key: string;
  target: { kind: "issue" | "pull"; number: number };
  filename: string;
  kind: ArtifactKind;
  preview: Preview;
  category: Category;
  trust: Trust;
  unmanaged: boolean;
  manifest: ArtifactManifest | null;
  /** An unmanaged attachment's address on GitHub (shown as text; opened only by the issue link). */
  url: string | null;
}

/** One target's listing as entries: managed files first (newest first), then unmanaged ones. */
export function entriesOf(
  listing: Listing,
  kind: "issue" | "pull",
  number: number,
): ArtifactEntry[] {
  const target = { kind, number };
  const managed = (listing.artifacts ?? [])
    .filter(
      (a) => a && typeof a.manifest?.id === "string" && typeof a.manifest.filename === "string",
    )
    .map((a): ArtifactEntry => {
      const k = kindOf(a.manifest.mime ?? "", a.manifest.filename);
      return {
        key: a.manifest.id,
        target,
        filename: a.manifest.filename,
        kind: k,
        preview: previewOf(k),
        category: categoryOf({
          purpose: a.manifest.purpose ?? "evidence",
          filename: a.manifest.filename,
          mime: a.manifest.mime ?? "",
        }),
        trust: trustOf(a),
        unmanaged: false,
        manifest: a.manifest,
        url: null,
      };
    })
    .sort((a, b) => (b.manifest?.createdAt ?? "").localeCompare(a.manifest?.createdAt ?? ""));
  const unmanaged = (listing.unmanaged ?? [])
    .filter((u) => u && typeof u.url === "string")
    .map((u, i): ArtifactEntry => {
      const filename = (u.name ?? "").trim() || `attachment ${i + 1}`;
      const k = kindOf("", filename);
      return {
        key: u.url,
        target,
        filename,
        kind: k,
        preview: "none",
        category: k === "image" ? "screenshot" : k === "video" ? "recording" : "other",
        trust: {
          state: "unmanaged",
          label: { text: "Unmanaged · not verified", tone: "warn" },
          fetchable: false,
        },
        unmanaged: true,
        manifest: null,
        url: u.url,
      };
    });
  return [...managed, ...unmanaged];
}

/** The type the first bytes say, for the formats the viewer draws or refuses by name. */
export function sniff(bytes: Uint8Array): string | null {
  const b = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, text: string) =>
    [...text].every((c, i) => b(from + i) === c.charCodeAt(0));
  if (b(0) === 0x89 && ascii(1, "PNG")) return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  return null;
}

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((x) => x.toString(16).padStart(2, "0")).join("");

export type ByteCheck =
  | { ok: true; sha256: string }
  | { ok: false; code: "size-mismatch" | "digest-mismatch" | "type-mismatch"; message: string };

/**
 * Whether the bytes are the manifest's: size, SHA-256, and a type their first bytes do not
 * contradict (a "PNG" that is a JPEG, a "text" file that is a PDF). Done here although the engine
 * verified them already: the window never draws bytes it did not check itself.
 */
export async function verifyBytes(
  bytes: Uint8Array,
  m: Pick<ArtifactManifest, "bytes" | "sha256" | "mime">,
): Promise<ByteCheck> {
  if (bytes.length !== m.bytes)
    return {
      ok: false,
      code: "size-mismatch",
      message: `${bytes.length} bytes arrived; the manifest names ${m.bytes}`,
    };
  const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  if (sha256 !== m.sha256.toLowerCase())
    return {
      ok: false,
      code: "digest-mismatch",
      message: "the bytes are not the ones the manifest names",
    };
  const sniffed = sniff(bytes);
  const declared = m.mime.toLowerCase().split(";")[0]?.trim() ?? "";
  const imageDeclared = declared.startsWith("image/") && declared !== "image/svg+xml";
  if (
    (sniffed && sniffed !== declared && !(sniffed === "image/jpeg" && declared === "image/jpg")) ||
    (imageDeclared && !sniffed)
  )
    return {
      ok: false,
      code: "type-mismatch",
      message: `declared ${declared || "no type"}, the bytes read as ${sniffed ?? "something else"}`,
    };
  return { ok: true, sha256 };
}

/** Bounds of the inert outline: a large mockup stays a preview. */
const MAX_OUTLINE_BLOCKS = 600;
const MAX_TEXT = 2000;

/**
 * An HTML file as an inert outline in the Markdown viewer's blocks: headings, paragraphs, lists,
 * quotes, preformatted text and table rows as text. The parser builds an inert document (no
 * script runs, no resource loads); nothing of it is inserted into the window: only the words are
 * kept. Scripts, styles, frames, forms, SVG, event handlers and addresses are dropped; an image
 * becomes its alternative text in brackets.
 */
export function htmlOutline(html: string): Block[] {
  // Defence in depth: every element that can load or run something is renamed before parsing, so
  // even a parser that fetched would find nothing to fetch (an image keeps its alternative text).
  const inert = html.replace(
    /<(\/?)(script|iframe|frame|frameset|object|embed|img|image|link|video|audio|source|track|input|base|meta|style|svg|math|portal)\b/gi,
    "<$1x-$2",
  );
  const doc = new DOMParser().parseFromString(inert, "text/html");
  const blocks: Block[] = [];
  const DROP = new Set([
    "NOSCRIPT",
    "TEMPLATE",
    "FORM",
    "TEXTAREA",
    "SELECT",
    "BUTTON",
    "CANVAS",
    "HEAD",
    "TITLE",
  ]);
  // A renamed void element (an image, an input) is no longer void: what followed it is parsed as
  // its children, so it contributes its alternative text (or nothing) and its children are read.
  const VOID = new Set([
    "X-IMG",
    "X-IMAGE",
    "X-INPUT",
    "X-LINK",
    "X-META",
    "X-SOURCE",
    "X-TRACK",
    "X-BASE",
    "X-EMBED",
  ]);
  const drop = (tag: string) => DROP.has(tag) || (tag.startsWith("X-") && !VOID.has(tag));
  const isImage = (tag: string) => tag === "X-IMG" || tag === "X-IMAGE";
  const alt = (el: Element) =>
    isImage(el.tagName.toUpperCase())
      ? `[image: ${(el.getAttribute("alt") ?? "").trim() || "no description"}]`
      : "";
  const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);
  const textOf = (el: Element): string => {
    let out = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) out += node.textContent ?? "";
      else if (node.nodeType === 1) {
        const child = node as Element;
        if (drop(child.tagName.toUpperCase())) continue;
        out += ` ${alt(child)} ${textOf(child)} `;
      }
    }
    return out.replace(/\s+/g, " ").trim();
  };
  const inline = (text: string): Inline[] => [{ t: "text", v: clip(text) }];
  const push = (b: Block) => {
    if (blocks.length < MAX_OUTLINE_BLOCKS) blocks.push(b);
  };
  const walk = (el: Element) => {
    for (const child of el.children) {
      if (blocks.length >= MAX_OUTLINE_BLOCKS) return;
      const tag = child.tagName.toUpperCase();
      if (drop(tag)) continue;
      const h = /^H([1-6])$/.exec(tag);
      if (h) {
        const t = textOf(child);
        if (t)
          push({
            t: "heading",
            level: Math.min(4, Number(h[1])) as 1 | 2 | 3 | 4,
            inline: inline(t),
          });
      } else if (tag === "P" || tag === "FIGCAPTION" || tag === "LABEL") {
        const t = textOf(child);
        if (t) push({ t: "paragraph", inline: inline(t) });
      } else if (tag === "UL" || tag === "OL") {
        const items = [...child.children]
          .filter((li) => li.tagName.toUpperCase() === "LI")
          .map((li) => inline(textOf(li)))
          .filter((i) => i[0]?.v);
        if (items.length) push({ t: "list", ordered: tag === "OL", items: items.slice(0, 100) });
      } else if (tag === "BLOCKQUOTE") {
        const t = textOf(child);
        if (t) push({ t: "quote", inline: inline(t) });
      } else if (tag === "PRE") {
        push({ t: "code", lang: "", text: clip(child.textContent ?? "") });
      } else if (tag === "TABLE") {
        const rows = [...child.querySelectorAll("tr")]
          .map((tr) =>
            [...tr.children]
              .map((c) => textOf(c))
              .filter(Boolean)
              .join(" · "),
          )
          .filter(Boolean);
        if (rows.length)
          push({ t: "list", ordered: false, items: rows.slice(0, 100).map((r) => inline(r)) });
      } else if (tag === "HR") {
        push({ t: "rule" });
      } else if (VOID.has(tag)) {
        if (alt(child)) push({ t: "paragraph", inline: inline(alt(child)) });
        walk(child);
      } else if (child.children.length === 0) {
        const t = textOf(child);
        if (t) push({ t: "paragraph", inline: inline(t) });
      } else walk(child);
    }
  };
  if (doc.body) walk(doc.body);
  return blocks;
}

/** JSON as indented text, or the text as it is when it does not parse (shown, never evaluated). */
export function jsonText(text: string): { text: string; valid: boolean } {
  try {
    return { text: JSON.stringify(JSON.parse(text), null, 2), valid: true };
  } catch {
    return { text, valid: false };
  }
}

/** Text from bytes, decoded as UTF-8 with replacement: never interpreted. */
export const decodeText = (bytes: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: false }).decode(bytes);

/** Base64 (the engine's answer) to bytes. */
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** A data: address for a verified raster image (the window's policy allows images from data:). */
export function imageAddress(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

export const cacheKey = (e: ArtifactEntry) =>
  `${e.target.kind}:${e.target.number}:${e.key}:${e.manifest?.sha256 ?? ""}`;

/**
 * Fetched bytes, bounded by size and kept least-recently-used first out. `retain` forgets every
 * file the latest listing no longer authorizes (revoked, expired, untrusted, gone), so a file is
 * never shown from the cache after its listing withdrew it.
 */
export class ArtifactCache {
  private entries = new Map<string, Uint8Array>();
  bytes = 0;
  constructor(private readonly budget = CACHE_BYTES) {}
  get(e: ArtifactEntry): Uint8Array | null {
    const k = cacheKey(e);
    const v = this.entries.get(k);
    if (!v) return null;
    this.entries.delete(k);
    this.entries.set(k, v);
    return v;
  }
  put(e: ArtifactEntry, bytes: Uint8Array) {
    if (bytes.length > this.budget) return;
    const k = cacheKey(e);
    const old = this.entries.get(k);
    if (old) {
      this.bytes -= old.length;
      this.entries.delete(k);
    }
    this.entries.set(k, bytes);
    this.bytes += bytes.length;
    for (const [key, v] of this.entries) {
      if (this.bytes <= this.budget) break;
      this.entries.delete(key);
      this.bytes -= v.length;
    }
  }
  retain(listed: readonly ArtifactEntry[]) {
    const keep = new Set(listed.filter((e) => e.trust.fetchable).map(cacheKey));
    for (const [key, v] of this.entries)
      if (!keep.has(key)) {
        this.entries.delete(key);
        this.bytes -= v.length;
      }
  }
}

export const bytesLabel = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;
