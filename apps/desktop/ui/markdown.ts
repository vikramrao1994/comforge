/**
 * A Markdown preview that cannot run, load or link anything: the text is parsed into a small
 * tree of blocks and inline runs, and the component renders every run through Vue's text
 * interpolation (escaped). There is no HTML pass-through, no `v-html`, no image fetch and no
 * clickable link: a link shows its words and its address as text. Untrusted text (a knowledge
 * section, an issue) and the person's own draft go through the same path.
 *
 * Supported: ATX headings, paragraphs, bullet and numbered lists (one level), fenced code,
 * block quotes, rules; inline code, **strong**, *emphasis* and [links](address). Anything else
 * is shown as the text it is.
 */

export type Inline =
  | { t: "text" | "code" | "strong" | "em"; v: string }
  | { t: "link"; v: string; href: string };

export type Block =
  | { t: "heading"; level: 1 | 2 | 3 | 4; inline: Inline[] }
  | { t: "paragraph"; inline: Inline[] }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "code"; lang: string; text: string }
  | { t: "quote"; inline: Inline[] }
  | { t: "rule" };

/** Bounds: a preview of a 60 000-character body stays a preview. */
export const MAX_BLOCKS = 600;
const MAX_INLINE = 400;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (t: Inline["t"], v: string) => {
    if (!v) return;
    const last = out.at(-1);
    if (t === "text" && last?.t === "text") last.v += v;
    else out.push({ t, v } as Inline);
  };
  /** Inline rules, tried in order at each position: the first that matches wins. */
  const RULES: [RegExp, (m: RegExpExecArray) => void][] = [
    [/^`([^`]+)`/, (m) => push("code", m[1] as string)],
    [/^\*\*([^*]+)\*\*/, (m) => push("strong", m[1] as string)],
    [/^__([^_]+)__/, (m) => push("strong", m[1] as string)],
    [/^\*([^*\s][^*]*)\*/, (m) => push("em", m[1] as string)],
    [/^_([^_\s][^_]*)_(?![A-Za-z0-9])/, (m) => push("em", m[1] as string)],
    // An image is never fetched and a link never followed: both are words and an address.
    [
      // The address may hold one level of balanced parentheses.
      /^!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/,
      (m) => out.push({ t: "link", v: m[1] || (m[2] as string), href: m[2] as string }),
    ],
  ];
  let i = 0;
  while (i < text.length && out.length < MAX_INLINE) {
    const rest = text.slice(i);
    let used = 0;
    for (const [re, apply] of RULES) {
      const m = re.exec(rest);
      if (!m) continue;
      apply(m);
      used = m[0].length;
      break;
    }
    if (used === 0) {
      push("text", text[i] as string);
      used = 1;
    }
    i += used;
  }
  if (i < text.length) push("text", text.slice(i));
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "paragraph", inline: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length && blocks.length < MAX_BLOCKS; i += 1) {
    const line = lines[i] as string;
    const fence = /^(```|~~~)\s*([A-Za-z0-9_+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i += 1; i < lines.length && !(lines[i] as string).startsWith(fence[1] as string); i += 1)
        body.push(lines[i] as string);
      blocks.push({ t: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }
    if (/^\s*$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const level = Math.min(4, (heading[1] as string).length) as 1 | 2 | 3 | 4;
      blocks.push({ t: "heading", level, inline: parseInline(heading[2] as string) });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ t: "rule" });
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i] as string); i += 1)
        body.push((lines[i] as string).replace(/^>\s?/, ""));
      i -= 1;
      blocks.push({ t: "quote", inline: parseInline(body.join(" ")) });
      continue;
    }
    const item = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = item[2] !== undefined;
      const items: Inline[][] = [];
      for (; i < lines.length; i += 1) {
        const m = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/.exec(lines[i] as string);
        if (!m || (m[2] !== undefined) !== ordered) break;
        items.push(
          parseInline(
            (m[3] as string).replace(/^\[( |x)\]\s+/i, (_s, x: string) =>
              x === " " ? "☐ " : "☑ ",
            ),
          ),
        );
      }
      i -= 1;
      blocks.push({ t: "list", ordered, items });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** The section headings of a draft, for its outline and for the review's checklist. */
export function headings(source: string): string[] {
  return parseMarkdown(source)
    .filter((b): b is Extract<Block, { t: "heading" }> => b.t === "heading")
    .map((b) => b.inline.map((r) => r.v).join(""));
}
