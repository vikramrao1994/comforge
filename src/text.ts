/**
 * Text scanners for documentation and comment references. Deliberately line/regex based: these
 * read prose and comments, where no language parser applies. Each scanner is parameterised by the
 * policy (prefixes, extensions, comment syntax) so no consumer layout is built in.
 */

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * A path reference in prose: preceded by start, whitespace, a backtick, quote or `(`; one of the
 * `prefixes`, then path characters, ending in one of the `extensions`; followed by a delimiter.
 * Prefixes are matched with a trailing `/` (`docs` matches `docs/…`).
 */
export function referencePattern(
  prefixes: readonly string[],
  extensions: readonly string[],
): RegExp {
  const p = prefixes.map((x) => escapeRegex(x.endsWith("/") ? x.slice(0, -1) : x)).join("|");
  const e = extensions.map(escapeRegex).join("|");
  return new RegExp(
    `(?:^|[\`"'(\\s])((?:${p})\\/[A-Za-z0-9_\\-./ ]+?\\.(?:${e}))(?:[\`"')\\s,]|$)`,
    "g",
  );
}

/** Distinct references in `content`, in order of first appearance; a match containing a space is ignored. */
export function findReferences(
  content: string,
  pattern: RegExp,
  ignoreRegions: readonly RegExp[] = [],
): string[] {
  let prose = content;
  for (const region of ignoreRegions) prose = prose.replace(region, "");
  const seen = new Set<string>();
  for (const match of prose.matchAll(pattern)) {
    const target = (match[1] ?? "").trim();
    if (target.length === 0 || target.includes(" ") || seen.has(target)) continue;
    seen.add(target);
  }
  return [...seen];
}

/** A region regex built from start/end sources: start, anything (lazily), end. */
export function regionPattern(start: string, end: string): RegExp {
  return new RegExp(`(?:${start})[\\s\\S]*?(?:${end})`, "g");
}

export interface CommentLine {
  readonly line: number;
  readonly text: string;
}

/**
 * Comment lines of C-family source: `//` lines, `/* … *\/` blocks (and JSX `{/* … *\/}`), and a
 * trailing `//` comment after code when the code before it has balanced quotes (so a URL inside
 * a string is not a comment). Line-oriented by design: it never claims to parse the language.
 */
export function cStyleComments(content: string): CommentLine[] {
  const out: CommentLine[] = [];
  let inBlock = false;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const line = i + 1;
    if (inBlock) {
      const end = raw.indexOf("*/");
      if (end === -1) {
        out.push({ line, text: raw });
        continue;
      }
      out.push({ line, text: raw.slice(0, end) });
      inBlock = false;
      continue;
    }
    const trimmed = raw.trimStart();
    if (trimmed.startsWith("//")) {
      out.push({ line, text: trimmed.slice(2) });
      continue;
    }
    const blockOffset = trimmed.startsWith("/*") ? 2 : trimmed.startsWith("{/*") ? 3 : -1;
    if (blockOffset !== -1) {
      const body = trimmed.slice(blockOffset);
      const end = body.indexOf("*/");
      if (end === -1) inBlock = true;
      out.push({ line, text: end === -1 ? body : body.slice(0, end) });
      continue;
    }
    const trailing = trailingComment(raw, "//");
    if (trailing !== null) out.push({ line, text: trailing });
  }
  return out;
}

/** Comment lines of `#`-commented source (shell, Python, YAML, TOML). */
export function hashComments(content: string): CommentLine[] {
  const out: CommentLine[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trimStart();
    if (trimmed.startsWith("#")) {
      out.push({ line: i + 1, text: trimmed.slice(1) });
      continue;
    }
    const trailing = trailingComment(raw, "#");
    if (trailing !== null) out.push({ line: i + 1, text: trailing });
  }
  return out;
}

function trailingComment(raw: string, token: string): string | null {
  let search = 0;
  while (true) {
    const at = raw.indexOf(token, search);
    if (at <= 0) return null;
    const before = raw.slice(0, at);
    if (/\s$/.test(before) && balancedQuotes(before)) return raw.slice(at + token.length);
    search = at + token.length;
  }
}

function balancedQuotes(code: string): boolean {
  for (const quote of ["'", '"', "`"]) {
    if ((code.split(quote).length - 1) % 2 !== 0) return false;
  }
  return true;
}

/** A file-like reference inside a comment: optional alias/relative prefix, segments, a known extension. */
export function fileReferencePattern(
  extensions: readonly string[],
  aliasPrefixes: readonly string[],
): RegExp {
  const aliases = aliasPrefixes.map(escapeRegex);
  const lead = [...aliases, "\\.{1,2}\\/"].join("|");
  const e = extensions.map(escapeRegex).join("|");
  return new RegExp(
    `(?<![\\w@/.-])((?:${lead})?(?:[\\w.-]+\\/)*[A-Za-z_][\\w.-]*\\.(?:${e}))(?![\\w/-])`,
    "g",
  );
}

export function fileReferencesIn(text: string, pattern: RegExp): string[] {
  return [...new Set([...text.matchAll(pattern)].map((m) => m[1] ?? ""))].filter(Boolean);
}

/**
 * A JSDoc-style metadata block: the first `/** … *\/` containing `marker`, as `field: value` lines.
 * Unknown fields are ignored, so a block may carry more than the policy checks.
 */
export function parseMetadataBlock(
  content: string,
  marker: string,
  fields: readonly string[],
): Record<string, string> | undefined {
  const block = new RegExp(`\\/\\*\\*([\\s\\S]*?${escapeRegex(marker)}[\\s\\S]*?)\\*\\/`).exec(
    content,
  );
  if (!block) return undefined;
  const known = new Set(fields);
  const values: Record<string, string> = {};
  for (const raw of (block[1] ?? "").split("\n")) {
    if (raw.includes(marker)) continue;
    const m = /^\s*\*?\s*([a-zA-Z]+)\s*:\s*(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const [, key, value] = m;
    if (key && value !== undefined && known.has(key)) values[key] = value.trim();
  }
  return values;
}

/** The value of `field` in a leading `---` frontmatter block; null when absent or empty. */
export function frontmatterField(content: string, field: string): string | null {
  if (!content.startsWith("---")) return null;
  const end = content.indexOf("\n---", 3);
  if (end === -1) return null;
  const block = content.slice(3, end);
  const match = new RegExp(`^[ \\t]*${escapeRegex(field)}:[ \\t]*(.*)$`, "m").exec(block);
  if (!match) return null;
  const value = (match[1] ?? "").trim().replace(/^["']|["']$/g, "");
  return value.length > 0 ? value : null;
}
