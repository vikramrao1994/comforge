/**
 * A strict TOML 1.0 reader for the security rules that compare agent configuration (Codex's
 * `.codex/config.toml`). It accepts tables, arrays of tables, dotted and quoted keys, all string
 * forms, numbers, booleans, date-times (kept as their text), arrays and inline tables, and
 * refuses anything else, including a key defined twice, with `Unparseable`: a file this reader
 * cannot read exactly is reported, never treated as clean. It is deliberately a reader and not
 * a dependency, keeping the package's dependency boundary (zod, and yaml for workflows).
 */
import { Unparseable } from "./rules/types.js";
const BARE = /[A-Za-z0-9_-]/;
/** Deeper keys or values than any agent configuration needs are refused, not recursed into. */
const MAX_DEPTH = 128;
const DATE = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?|^\d{2}:\d{2}:\d{2}(?:\.\d+)?/;
/** Tables that may still be extended by a header, versus those fixed by an inline table. */
const SEALED = Symbol("sealed");
const DEFINED = Symbol("defined");
export function parseToml(text, what = "TOML") {
    let i = 0;
    const fail = (message) => {
        const line = text.slice(0, i).split("\n").length;
        throw new Unparseable(`${what} is not TOML this check can read exactly (line ${line}: ${message})`);
    };
    const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
    const root = Object.create(null);
    let current = root;
    const peek = (n = 0) => text[i + n] ?? "";
    const ws = () => {
        while (peek() === " " || peek() === "\t")
            i++;
    };
    const comment = () => {
        if (peek() === "#") {
            while (i < text.length && peek() !== "\n" && !(peek() === "\r" && peek(1) === "\n")) {
                const c = text.charCodeAt(i);
                if ((c < 0x20 && c !== 0x09) || c === 0x7f)
                    fail("control character in comment");
                i++;
            }
        }
    };
    const newline = () => {
        if (peek() === "\r" && peek(1) === "\n")
            i += 2;
        else if (peek() === "\n")
            i++;
        else if (i < text.length)
            fail("expected the end of the line");
    };
    /** Whitespace, comments and newlines inside an array. */
    const blank = () => {
        for (;;) {
            ws();
            comment();
            if (peek() === "\n")
                i++;
            else if (peek() === "\r" && peek(1) === "\n")
                i += 2;
            else
                return;
        }
    };
    const hex = (n) => {
        const h = text.slice(i, i + n);
        if (!new RegExp(`^[0-9A-Fa-f]{${n}}$`).test(h))
            fail("bad unicode escape");
        i += n;
        const cp = Number.parseInt(h, 16);
        if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff))
            fail("invalid unicode scalar");
        return String.fromCodePoint(cp);
    };
    const basic = (multi) => {
        let out = "";
        for (;;) {
            if (i >= text.length)
                fail("unterminated string");
            const c = peek();
            if (multi && text.startsWith('"""', i)) {
                // Up to two quotes may end the content before the closing delimiter.
                let n = 3;
                while (peek(n) === '"' && n < 5)
                    n++;
                out += '"'.repeat(n - 3);
                i += n;
                return out;
            }
            if (!multi && c === '"') {
                i++;
                return out;
            }
            if (c === "\\") {
                i++;
                const e = peek();
                i++;
                const simple = {
                    b: "\b",
                    t: "\t",
                    n: "\n",
                    f: "\f",
                    r: "\r",
                    '"': '"',
                    "\\": "\\",
                };
                if (e in simple)
                    out += simple[e];
                else if (e === "u")
                    out += hex(4);
                else if (e === "U")
                    out += hex(8);
                else if (multi && /[ \t\r\n]/.test(e)) {
                    // A line-ending backslash trims the newline and following whitespace.
                    i--;
                    while (peek() === " " || peek() === "\t")
                        i++;
                    if (peek() !== "\n" && !(peek() === "\r" && peek(1) === "\n"))
                        fail("bad escape");
                    while (/[ \t\r\n]/.test(peek()))
                        i++;
                }
                else
                    fail("bad escape");
                continue;
            }
            if (c === "\n" && !multi)
                fail("newline in string");
            const code = text.charCodeAt(i);
            if ((code < 0x20 && c !== "\t" && !(multi && (c === "\n" || c === "\r"))) || code === 0x7f)
                fail("control character in string");
            out += c;
            i++;
        }
    };
    const literal = (multi) => {
        const start = i;
        for (;;) {
            if (i >= text.length)
                fail("unterminated string");
            if (multi && text.startsWith("'''", i)) {
                let n = 3;
                while (peek(n) === "'" && n < 5)
                    n++;
                const out = text.slice(start, i + n - 3);
                i += n;
                return out;
            }
            if (!multi && peek() === "'") {
                const out = text.slice(start, i);
                i++;
                return out;
            }
            if (!multi && peek() === "\n")
                fail("newline in string");
            i++;
        }
    };
    const string = () => {
        if (text.startsWith('"""', i)) {
            i += 3;
            if (peek() === "\n")
                i++;
            else if (peek() === "\r" && peek(1) === "\n")
                i += 2;
            return basic(true);
        }
        if (text.startsWith("'''", i)) {
            i += 3;
            if (peek() === "\n")
                i++;
            else if (peek() === "\r" && peek(1) === "\n")
                i += 2;
            return literal(true);
        }
        if (peek() === '"') {
            i++;
            return basic(false);
        }
        i++;
        return literal(false);
    };
    const key = () => {
        const parts = [];
        for (;;) {
            if (parts.length >= MAX_DEPTH)
                fail("key nested too deeply");
            ws();
            if (peek() === '"' || peek() === "'") {
                if (text.startsWith('"""', i) || text.startsWith("'''", i))
                    fail("multi-line key");
                parts.push(string());
            }
            else {
                const start = i;
                while (BARE.test(peek()))
                    i++;
                if (i === start)
                    fail("expected a key");
                parts.push(text.slice(start, i));
            }
            ws();
            if (peek() !== ".")
                return parts;
            i++;
        }
    };
    const number = () => {
        const m = /^[+-]?(?:inf|nan)\b|^0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|^0o[0-7](?:_?[0-7])*|^0b[01](?:_?[01])*|^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?/.exec(text.slice(i));
        if (!m)
            return fail("expected a value");
        const raw = m[0];
        i += raw.length;
        const clean = raw.replace(/_/g, "");
        if (/inf/.test(clean))
            return clean.startsWith("-") ? -Infinity : Infinity;
        if (/nan/.test(clean))
            return Number.NaN;
        if (/^0[xob]/.test(clean))
            return Number(clean);
        return Number(clean);
    };
    let depth = 0;
    const value = () => {
        if (++depth > MAX_DEPTH)
            fail("value nested too deeply");
        try {
            return valueAt();
        }
        finally {
            depth--;
        }
    };
    const valueAt = () => {
        const c = peek();
        if (c === '"' || c === "'")
            return string();
        if (c === "[") {
            i++;
            const out = [];
            for (;;) {
                blank();
                if (peek() === "]") {
                    i++;
                    return out;
                }
                out.push(value());
                blank();
                if (peek() === ",") {
                    i++;
                    continue;
                }
                blank();
                if (peek() !== "]")
                    fail("expected , or ] in an array");
            }
        }
        if (c === "{") {
            i++;
            const table = Object.create(null);
            ws();
            if (peek() === "}") {
                i++;
                table[SEALED] = true;
                return table;
            }
            for (;;) {
                ws();
                assign(table, key(), true);
                ws();
                if (peek() === ",") {
                    i++;
                    continue;
                }
                if (peek() === "}") {
                    i++;
                    seal(table);
                    return table;
                }
                fail("expected , or } in an inline table");
            }
        }
        if (text.startsWith("true", i) && !BARE.test(peek(4))) {
            i += 4;
            return true;
        }
        if (text.startsWith("false", i) && !BARE.test(peek(5))) {
            i += 5;
            return false;
        }
        const date = DATE.exec(text.slice(i));
        if (date && /^\d{2}[-:]|^\d{4}-/.test(text.slice(i, i + 5))) {
            i += date[0].length;
            return date[0];
        }
        return number();
    };
    const seal = (t) => {
        t[SEALED] = true;
        for (const v of Object.values(t))
            if (isRecord(v))
                seal(v);
    };
    /** Sets `path` = value under `table`, creating intermediate (dotted-key) tables. */
    const assign = (table, path, inline) => {
        let t = table;
        for (const part of path.slice(0, -1)) {
            const next = t[part];
            if (next === undefined) {
                const created = Object.create(null);
                t[part] = created;
                t = created;
            }
            else if (isRecord(next) && !next[SEALED] && !next[DEFINED])
                t = next;
            else if (isRecord(next) && !next[SEALED] && !inline)
                t = next;
            else
                fail(`key ${path.join(".")} redefines a value`);
        }
        const last = path[path.length - 1];
        if (Object.hasOwn(t, last))
            fail(`key ${path.join(".")} is defined twice`);
        ws();
        if (peek() !== "=")
            fail("expected =");
        i++;
        ws();
        t[last] = value();
    };
    /** The table a `[header]` or `[[header]]` names, created as needed. */
    const header = (path, array) => {
        let t = root;
        for (const [n, part] of path.entries()) {
            const lastPart = n === path.length - 1;
            let next = t[part];
            if (lastPart && array) {
                if (next === undefined) {
                    next = [];
                    t[part] = next;
                }
                if (!Array.isArray(next) || next[SEALED])
                    fail(`[[${path.join(".")}]] is not an array of tables`);
                const created = Object.create(null);
                next.push(created);
                return created;
            }
            if (next === undefined) {
                const created = Object.create(null);
                t[part] = created;
                next = created;
            }
            if (Array.isArray(next)) {
                const tail = next[next.length - 1];
                if (!isRecord(tail))
                    fail(`[${path.join(".")}] extends a value`);
                next = tail;
            }
            if (!isRecord(next) || next[SEALED])
                return fail(`[${path.join(".")}] redefines a value`);
            const table = next;
            if (lastPart) {
                if (table[DEFINED])
                    fail(`table [${path.join(".")}] is defined twice`);
                table[DEFINED] = true;
            }
            t = table;
        }
        return t;
    };
    if (text.charCodeAt(0) === 0xfeff)
        i = 1;
    while (i < text.length) {
        ws();
        comment();
        if (peek() === "\n" || (peek() === "\r" && peek(1) === "\n") || i >= text.length) {
            newline();
            continue;
        }
        if (peek() === "[") {
            const array = peek(1) === "[";
            i += array ? 2 : 1;
            const path = key();
            if (array) {
                if (!text.startsWith("]]", i))
                    fail("expected ]]");
                i += 2;
            }
            else {
                if (peek() !== "]")
                    fail("expected ]");
                i++;
            }
            current = header(path, array);
        }
        else
            assign(current, key(), false);
        ws();
        comment();
        newline();
    }
    // A copy without the reader's markers, so callers see plain data.
    const plain = (v) => Array.isArray(v)
        ? v.map(plain)
        : isRecord(v)
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
            : v;
    return plain(root);
}
