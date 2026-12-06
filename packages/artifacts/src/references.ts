import { type ArtifactManifest, parseManifest, sha256Hex } from "./manifest.ts";

/**
 * How artifacts are referenced from GitHub text: one managed comment per publication, readable by
 * a person (a table, inline previews of raster images) and by a machine (one hidden marker per
 * artifact carrying its manifest, plus one operation marker for idempotent replay).
 *
 * Everything parsed back from a comment is untrusted: a marker is only a claim until the comment's
 * author is checked against the trusted publishers and the bytes are verified.
 */

const ARTIFACT_MARKER = "comforge-artifact v1";
const OPERATION_MARKER = "comforge-artifacts v1";
const ARTIFACT_RE = /<!-- comforge-artifact v1 ([A-Za-z0-9_-]{16,8192}) -->/g;
const OPERATION_RE = /<!-- comforge-artifacts v1 op=([0-9a-f]{32}) -->\s*$/;
const ATTACHMENT_RE =
  /https:\/\/github\.com\/user-attachments\/(assets|files)\/([0-9a-f-]{36}|[0-9]{1,20})(?:\/([^\s)"'<>]{1,255}))?/g;
const IMAGE_ALT_RE =
  /!\[(art_[0-9a-f]{24})[^\]]*\]\((https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36})\)/g;

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64url = (s: string) => Buffer.from(s, "base64url").toString("utf8");

/** The identity of one publication: the same files to the same place replay, never duplicate. */
/**
 * The idempotency key of one publication. `migrated` lists the ids the publication republishes
 * in new storage (a manifest whose `supersedes` is its own id); it is part of the key only when
 * non-empty, so every publication without a migration keeps the key it always had, and a
 * migration is a new publication instead of a replay of the original.
 */
export function operationId(
  repository: string,
  target: string,
  manifestIds: readonly string[],
  migrated: readonly string[] = [],
): string {
  const parts = [OPERATION_MARKER, repository.toLowerCase(), target, ...[...manifestIds].sort()];
  if (migrated.length > 0) parts.push("migrated", ...[...migrated].sort());
  return sha256Hex(parts.join("\n")).slice(0, 32);
}

function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Markdown table cell: no pipes, newlines or HTML comment openers from a filename. */
function cell(s: string): string {
  return s
    .replace(/[|\r\n]/g, " ")
    .replace(/<!--/g, "&lt;!--")
    .replace(/[<>]/g, (c) => (c === "<" ? "&lt;" : "&gt;"));
}

/** Markdown link text: a filename can never close the link, start another or format the cell. */
function linkText(s: string): string {
  return cell(s).replace(/[\\`*_[\]()!#]/g, (c) => `\\${c}`);
}

/** Raster images GitHub renders in a comment; SVG is active content and never rendered. */
const PREVIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** GitHub's own limit for images shown in comments. */
const PREVIEW_MAX_BYTES = 10 * 1024 * 1024;

export interface ComposeInput {
  manifests: readonly ArtifactManifest[];
  operation: string;
  /** Free text a person reads above the table. It cannot contain a Comforge marker. */
  note?: string;
  /**
   * Local paths of files `gh --attach` uploads, keyed by artifact id: rendered as image links that
   * the GitHub CLI rewrites to the uploaded asset URL, with the artifact id as alt text.
   */
  attachPaths?: Readonly<Record<string, string>>;
  /**
   * Durable browser URLs from each provider's `link()`, keyed by artifact id. The filename links to
   * it, and a raster image stored as a release asset is also previewed from it (the reader's own
   * GitHub session loads it, so it shows only to people who can read that release).
   */
  links?: Readonly<Record<string, string>>;
}

export function composeComment(input: ComposeInput): string {
  if (input.note?.includes("<!-- comforge-artifact"))
    throw new Error("the note cannot carry a Comforge marker");
  const lines: string[] = [];
  if (input.note) lines.push(input.note.trim(), "");
  lines.push(
    "**Artifacts** (published with Comforge; evidence only, not an approval or authorization)",
    "",
  );
  lines.push(
    "| File | Type | Size | SHA-256 | Purpose | Commit | Id |",
    "|---|---|---|---|---|---|---|",
  );
  const writers = (m: ArtifactManifest) =>
    m.storage.provider === "github-release-asset" && m.storage.audience === "writers";
  const name = (m: ArtifactManifest) => {
    const href = input.links?.[m.id];
    if (!href) return cell(m.filename);
    return `[${linkText(m.filename)}](${href})${writers(m) ? " (push access)" : ""}`;
  };
  for (const m of input.manifests)
    lines.push(
      `| ${name(m)} | ${cell(m.mime)} | ${humanSize(m.bytes)} | \`${m.sha256.slice(0, 12)}…\` | ${m.purpose} | ${m.commit ? `\`${m.commit.slice(0, 12)}\`` : "—"} | \`${m.id}\` |`,
    );
  lines.push(
    "",
    "Open a file by its name (needs read access to this repository, or push access where marked), or pull and verify it with `comforge artifacts pull`.",
  );
  const previews: [ArtifactManifest, string][] = [];
  for (const m of input.manifests) {
    const attach =
      m.storage.provider === "github-attachment" ? input.attachPaths?.[m.id] : undefined;
    const asset =
      m.storage.provider === "github-release-asset" &&
      PREVIEWABLE.has(m.mime) &&
      m.bytes <= PREVIEW_MAX_BYTES
        ? input.links?.[m.id]
        : undefined;
    const src = attach ?? asset;
    if (src) previews.push([m, src]);
  }
  if (previews.length > 0) {
    lines.push("");
    // Alt text carries no brackets: readers resolve an attachment's URL from `![<id> …](url)`.
    for (const [m, src] of previews)
      lines.push(`![${m.id} ${cell(m.filename).replace(/[[\]()]/g, "")}](${src})`, "");
  }
  lines.push("");
  for (const m of input.manifests)
    lines.push(`<!-- ${ARTIFACT_MARKER} ${b64url(JSON.stringify(m))} -->`);
  lines.push(`<!-- ${OPERATION_MARKER} op=${input.operation} -->`);
  return lines.join("\n");
}

export interface ParsedComment {
  operation: string | null;
  /** Manifests whose marker parsed and validated; attachment URLs resolved from the body. */
  manifests: ArtifactManifest[];
  /** Markers that did not parse: reported, never guessed. */
  invalidMarkers: number;
}

export function parseComment(body: string): ParsedComment {
  const op = OPERATION_RE.exec(body)?.[1] ?? null;
  const urls = new Map<string, string>();
  // The preview block follows the note and the table, so the last image for an id is the one
  // Comforge wrote: an earlier match (in a note) can never choose the URL.
  for (const m of body.matchAll(IMAGE_ALT_RE)) if (m[1] && m[2]) urls.set(m[1], m[2]);
  const manifests: ArtifactManifest[] = [];
  let invalid = 0;
  for (const m of body.matchAll(ARTIFACT_RE)) {
    let value: unknown;
    try {
      value = JSON.parse(unb64url(m[1] as string));
    } catch {
      invalid++;
      continue;
    }
    const parsed = parseManifest(value);
    if (!parsed) {
      invalid++;
      continue;
    }
    if (parsed.storage.provider === "github-attachment" && parsed.storage.url === null) {
      const url = urls.get(parsed.id);
      if (url) parsed.storage = { provider: "github-attachment", url };
    }
    manifests.push(parsed);
  }
  return { operation: op, manifests, invalidMarkers: invalid };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A file a person attached through GitHub's own UI (or any client), without a Comforge manifest. */
export interface UnmanagedAttachment {
  url: string;
  kind: "asset" | "file";
  /** The name GitHub put in a `files/` link, or the link text; untrusted. */
  name: string | null;
}

/**
 * Human-uploaded attachments in a body, outside Comforge comments: discovered so an agent sees a
 * mockup a person dropped into an issue, with no manifest (size and digest are learned on pull).
 */
export function discoverUnmanaged(body: string): UnmanagedAttachment[] {
  const managed = new Set<string>();
  for (const m of body.matchAll(IMAGE_ALT_RE)) if (m[2]) managed.add(m[2]);
  const out = new Map<string, UnmanagedAttachment>();
  for (const m of body.matchAll(ATTACHMENT_RE)) {
    const url = m[0];
    if (managed.has(url) || out.has(url)) continue;
    out.set(url, {
      url,
      kind: m[1] === "files" ? "file" : "asset",
      name: m[3] ? safeDecode(m[3]) : null,
    });
  }
  return [...out.values()];
}
