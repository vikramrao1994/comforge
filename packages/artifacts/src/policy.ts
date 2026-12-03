/**
 * Format-agnostic transfer policy: a file is moved as opaque bytes whatever its format, and only
 * classified so that a reader knows how it may be presented. Nothing here parses a document,
 * renders active content or extracts an archive.
 */

export type ContentClass =
  | "image"
  | "video"
  | "audio"
  | "document"
  | "text"
  | "data"
  | "archive"
  | "active"
  | "binary";

export interface TransferPolicy {
  /** Largest file accepted, in bytes. */
  maxBytes: number;
  /** Most files in one attach. */
  maxFiles: number;
  /** Total bytes in one attach. */
  maxTotalBytes: number;
  /**
   * Extensions refused outright (lower case, without the dot). Executables are refused by default:
   * the exchange never runs anything, but a reader's tooling might.
   */
  deniedExtensions: readonly string[];
  /** When set, only these extensions are accepted (lower case, without the dot). */
  allowedExtensions: readonly string[] | null;
}

export const DEFAULT_POLICY: TransferPolicy = {
  maxBytes: 100 * 1024 * 1024,
  maxFiles: 50,
  maxTotalBytes: 500 * 1024 * 1024,
  deniedExtensions: [
    "exe",
    "dll",
    "so",
    "dylib",
    "msi",
    "com",
    "scr",
    "bat",
    "cmd",
    "ps1",
    "vbs",
    "jar",
    "app",
    "dmg",
    "pkg",
    "deb",
    "rpm",
    "apk",
    "ipa",
  ],
  allowedExtensions: null,
};

interface Kind {
  mime: string;
  cls: ContentClass;
}

const BY_EXTENSION: Record<string, Kind> = {
  png: { mime: "image/png", cls: "image" },
  jpg: { mime: "image/jpeg", cls: "image" },
  jpeg: { mime: "image/jpeg", cls: "image" },
  gif: { mime: "image/gif", cls: "image" },
  webp: { mime: "image/webp", cls: "image" },
  // SVG is an image that can carry script: never rendered inline by the exchange.
  svg: { mime: "image/svg+xml", cls: "active" },
  mp4: { mime: "video/mp4", cls: "video" },
  mov: { mime: "video/quicktime", cls: "video" },
  webm: { mime: "video/webm", cls: "video" },
  mp3: { mime: "audio/mpeg", cls: "audio" },
  wav: { mime: "audio/wav", cls: "audio" },
  pdf: { mime: "application/pdf", cls: "document" },
  docx: {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    cls: "document",
  },
  xlsx: {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    cls: "document",
  },
  pptx: {
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    cls: "document",
  },
  md: { mime: "text/markdown", cls: "text" },
  markdown: { mime: "text/markdown", cls: "text" },
  txt: { mime: "text/plain", cls: "text" },
  log: { mime: "text/plain", cls: "text" },
  patch: { mime: "text/x-diff", cls: "text" },
  diff: { mime: "text/x-diff", cls: "text" },
  json: { mime: "application/json", cls: "data" },
  yaml: { mime: "application/yaml", cls: "data" },
  yml: { mime: "application/yaml", cls: "data" },
  xml: { mime: "application/xml", cls: "data" },
  csv: { mime: "text/csv", cls: "data" },
  html: { mime: "text/html", cls: "active" },
  htm: { mime: "text/html", cls: "active" },
  css: { mime: "text/css", cls: "text" },
  js: { mime: "text/javascript", cls: "active" },
  mjs: { mime: "text/javascript", cls: "active" },
  ts: { mime: "text/plain", cls: "text" },
  tsx: { mime: "text/plain", cls: "text" },
  py: { mime: "text/plain", cls: "text" },
  rs: { mime: "text/plain", cls: "text" },
  go: { mime: "text/plain", cls: "text" },
  sh: { mime: "text/plain", cls: "text" },
  zip: { mime: "application/zip", cls: "archive" },
  tar: { mime: "application/x-tar", cls: "archive" },
  gz: { mime: "application/gzip", cls: "archive" },
  tgz: { mime: "application/gzip", cls: "archive" },
};

/** Magic numbers: the bytes decide the format whenever they can, never the name alone. */
function sniff(bytes: Uint8Array): Kind | null {
  const at = (i: number, ...sig: number[]) => sig.every((b, k) => bytes[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return BY_EXTENSION.png as Kind;
  if (at(0, 0xff, 0xd8, 0xff)) return BY_EXTENSION.jpg as Kind;
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return BY_EXTENSION.gif as Kind;
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50))
    return BY_EXTENSION.webp as Kind;
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return BY_EXTENSION.pdf as Kind;
  if (at(4, 0x66, 0x74, 0x79, 0x70)) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    return brand.startsWith("qt") ? (BY_EXTENSION.mov as Kind) : (BY_EXTENSION.mp4 as Kind);
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return BY_EXTENSION.webm as Kind;
  if (at(0, 0x1f, 0x8b)) return BY_EXTENSION.gz as Kind;
  if (at(257, 0x75, 0x73, 0x74, 0x61, 0x72)) return BY_EXTENSION.tar as Kind;
  if (at(0, 0x50, 0x4b, 0x03, 0x04) || at(0, 0x50, 0x4b, 0x05, 0x06)) return null; // zip or OOXML: the extension decides
  if (at(0, 0x4d, 0x5a))
    return { mime: "application/vnd.microsoft.portable-executable", cls: "binary" };
  return null;
}

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

function isUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export interface Classification {
  mime: string;
  cls: ContentClass;
  /** Whether the bytes are valid UTF-8 without NUL. */
  utf8: boolean;
  /** The extension and the bytes disagree (for example a PNG named `.pdf`). */
  mismatch: boolean;
}

/**
 * Classify bytes for presentation. An executable signature is `binary` whatever the name; a
 * name/content disagreement is reported, and the content wins.
 */
export function classify(filename: string, bytes: Uint8Array): Classification {
  const ext = extensionOf(filename);
  const byName = BY_EXTENSION[ext] ?? null;
  const byBytes = sniff(bytes);
  const utf8 = isUtf8Text(bytes.subarray(0, Math.min(bytes.byteLength, 1 << 20)));
  if (byBytes) {
    const zipLike = byName?.mime === "application/zip" || byName?.cls === "document";
    const mismatch =
      byName !== null && byName.mime !== byBytes.mime && !(zipLike && byBytes.cls === "archive");
    return { mime: byBytes.mime, cls: byBytes.cls, utf8, mismatch };
  }
  if (byName) {
    // A text format must be text; a binary format must not be claimed by text-looking bytes alone.
    const textual = byName.cls === "text" || byName.cls === "data" || byName.cls === "active";
    if (textual && !utf8)
      return { mime: "application/octet-stream", cls: "binary", utf8, mismatch: true };
    // A media type is believed only from its signature: a name alone never makes bytes an image.
    if (byName.cls === "image" || byName.cls === "video")
      return { mime: "application/octet-stream", cls: "binary", utf8, mismatch: true };
    return { mime: byName.mime, cls: byName.cls, utf8, mismatch: false };
  }
  return utf8
    ? { mime: "text/plain", cls: "text", utf8, mismatch: false }
    : { mime: "application/octet-stream", cls: "binary", utf8, mismatch: false };
}

export type NameVerdict = { ok: true; name: string } | { ok: false; reason: string };

/**
 * A published filename: a single path segment, no control or bidi characters, no reserved device
 * names, no leading dot, at most 255 UTF-8 bytes. Unsafe names are refused, never silently
 * rewritten, so the name a reader sees is the name the publisher chose.
 */
export function checkFilename(raw: string): NameVerdict {
  const name = raw.normalize("NFC");
  if (name.length === 0) return { ok: false, reason: "empty name" };
  if (new TextEncoder().encode(name).byteLength > 255)
    return { ok: false, reason: "name longer than 255 bytes" };
  if (/[/\\]/.test(name)) return { ok: false, reason: "a name is one path segment" };
  if (name === "." || name === ".." || name.startsWith("."))
    return { ok: false, reason: "hidden or relative name" };
  // C0/C1 controls, and bidi overrides/isolates that can disguise an extension.
  for (const ch of name) {
    const cp = ch.codePointAt(0) as number;
    if (
      cp < 0x20 ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      cp === 0x200e ||
      cp === 0x200f
    )
      return { ok: false, reason: "control or bidirectional characters" };
  }
  // `[` and `]` would break the Markdown image link that carries a native attachment's URL.
  if (/[<>:"|?*`[\]]/.test(name)) return { ok: false, reason: "reserved characters" };
  if (/[ .]$/.test(name)) return { ok: false, reason: "trailing dot or space" };
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(name))
    return { ok: false, reason: "reserved device name" };
  return { ok: true, name };
}

export type PolicyVerdict =
  | { ok: true }
  | { ok: false; code: "too-large" | "denied-type" | "unsafe-name"; reason: string };

export function checkFile(policy: TransferPolicy, filename: string, size: number): PolicyVerdict {
  const n = checkFilename(filename);
  if (!n.ok)
    return { ok: false, code: "unsafe-name", reason: `${JSON.stringify(filename)}: ${n.reason}` };
  if (size > policy.maxBytes)
    return {
      ok: false,
      code: "too-large",
      reason: `${filename} is ${size} bytes; the limit is ${policy.maxBytes}`,
    };
  const ext = extensionOf(filename);
  if (policy.deniedExtensions.includes(ext))
    return {
      ok: false,
      code: "denied-type",
      reason: `.${ext} files are refused by the transfer policy`,
    };
  if (policy.allowedExtensions && !policy.allowedExtensions.includes(ext))
    return {
      ok: false,
      code: "denied-type",
      reason: `.${ext || "(none)"} is not in the allowed extensions`,
    };
  return { ok: true };
}

/**
 * Whether a reader may be shown the bytes as model-visible content: raster images as native
 * image content, UTF-8 text and data as text. Active content (HTML, SVG, scripts) is text to read,
 * never something to render or run.
 */
export function presentation(c: Classification): "image" | "text" | "download" {
  if (c.cls === "image" && c.mime !== "image/svg+xml") return "image";
  if (c.utf8 && (c.cls === "text" || c.cls === "data" || c.cls === "active")) return "text";
  return "download";
}
