import path from "node:path";
/** GitHub's heading anchor: lower case, punctuation dropped, spaces as dashes. */
export function slug(heading) {
    return heading
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<[^>]+>/g, "")
        .replace(/[`*]/g, "")
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
        .replace(/\s/g, "-");
}
const RUN = /(?:^|[\s;&|(])(?:npm|pnpm|yarn|bun)\s+run\s+(?:--silent\s+|-s\s+)?([A-Za-z0-9](?:[\w:.-]*\w)?)(?![\w:*<{[])/g;
/** Inline code as spaces, positions kept. */
const blank = (s) => s.replace(/(`+)(?:(?!\1).)*?\1/g, (m) => " ".repeat(m.length));
export function markdownFacts(text) {
    const links = [];
    const anchors = new Set();
    const scripts = [];
    const seen = new Map();
    const heading = (title) => {
        const base = slug(title);
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        anchors.add(n === 0 ? base : `${base}-${n}`);
    };
    let fence = null;
    let comment = false;
    const lines = text.split(/\r?\n/);
    for (const [i, raw] of lines.entries()) {
        const line = i + 1;
        const mark = /^\s{0,3}(?:>\s?)*(?:[-*+]\s+|\d+\.\s+)?\s*(`{3,}|~{3,})/.exec(raw)?.[1];
        if (fence !== null) {
            if (mark?.startsWith(fence) && /^[\s>`~]*$/.test(raw))
                fence = null;
            // A command in a code block is an instruction to a reader; a comment line in it is not.
            else if (!/^\s*(?:#|\/\/)/.test(raw))
                for (const m of raw.replace(/\s#\s.*$/, "").matchAll(RUN))
                    scripts.push({ name: m[1], line });
            continue;
        }
        if (mark && !comment) {
            fence = mark;
            continue;
        }
        let s = raw;
        if (comment) {
            const end = s.indexOf("-->");
            if (end < 0)
                continue;
            s = s.slice(end + 3);
            comment = false;
        }
        s = s.replace(/<!--.*?-->/g, "");
        // `<!--` inside inline code is text, not a comment that hides the rest of the file.
        const open = blank(s).indexOf("<!--");
        if (open >= 0) {
            s = s.slice(0, open);
            comment = true;
        }
        for (const m of s.matchAll(/<a\s[^>]*(?:id|name)=["']([^"']+)["']/gi))
            anchors.add(m[1]);
        for (const m of s.matchAll(/<h[1-6][^>]*\sid=["']([^"']+)["']/gi))
            anchors.add(m[1]);
        const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(s);
        if (h)
            heading(h[1]);
        else if (/^\s{0,3}(?:=+|-+)\s*$/.test(s) && i > 0) {
            const above = lines[i - 1];
            if (above.trim() !== "" && !/^\s*(?:[|>#-]|\d+\.)/.test(above))
                heading(above);
        }
        const prose = blank(s);
        for (const m of prose.matchAll(/\]\(\s*(?:<([^>]*)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+["'(][^)]*)?\s*\)/g))
            links.push({ target: (m[1] ?? m[2]), line });
        const def = /^\s{0,3}\[(?!\^)[^\]]+\]:\s*(?:<([^>]*)>|(\S+))/.exec(prose);
        if (def)
            links.push({ target: (def[1] ?? def[2]), line });
        for (const m of prose.matchAll(/<(?:a|img)\s[^>]*(?:href|src)=["']([^"']+)["']/gi))
            links.push({ target: m[1], line });
    }
    return { links, anchors, scripts };
}
/** Where a link in `from` points in the repository. A site-absolute path is not a repository path. */
export function linkTarget(from, target) {
    if (target === "" || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//"))
        return { kind: "external" };
    // A site's own routes and template placeholders are not files of the repository.
    if (target.startsWith("/") || /[{}<>$]/.test(target))
        return { kind: "external" };
    const hash = target.indexOf("#");
    const file = (hash < 0 ? target : target.slice(0, hash)).split("?")[0];
    const anchor = hash < 0 ? null : target.slice(hash + 1);
    let decoded = file;
    let decodedAnchor = anchor;
    try {
        decoded = decodeURIComponent(file);
        decodedAnchor = anchor === null ? null : decodeURIComponent(anchor);
    }
    catch {
        // Used as written.
    }
    const resolved = decoded === ""
        ? from
        : path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded));
    if (resolved === ".." || resolved.startsWith("../"))
        return { kind: "outside", path: resolved };
    return {
        kind: "internal",
        path: resolved === "." ? "" : resolved.replace(/\/$/, ""),
        anchor: decodedAnchor || null,
    };
}
