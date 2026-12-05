/**
 * A bounded, quote-aware splitter for one shell command line, for classification only. It never
 * evaluates, expands or runs anything: it finds the simple commands a line contains (across `;`,
 * `&&`, `||`, `|`, `&`, newlines, subshells, `$(…)`, backticks and process substitution), their
 * words with quotes removed, their redirection targets and their here-document bodies.
 *
 * It is not a shell. Variables, aliases, functions, globbing, brace expansion and scripts in files
 * are not resolved; a word that needed expansion keeps its raw `$` form so the caller can treat
 * it as opaque. Anything the splitter cannot follow (an unterminated quote or substitution, too
 * deep a nesting, too many commands) sets `incomplete` rather than guessing.
 */
export const MAX_COMMANDS = 512;
const OPERATORS = new Set([";", "&", "|", "\n", "(", ")"]);
/** Finds the end of a `$(`/`<(` body starting after its opening parenthesis; -1 if unclosed. */
function closingParen(s, from) {
    let depth = 1;
    for (let i = from; i < s.length; i++) {
        const c = s[i];
        if (c === "\\") {
            i++;
            continue;
        }
        if (c === "'") {
            const end = s.indexOf("'", i + 1);
            if (end < 0)
                return -1;
            i = end;
            continue;
        }
        if (c === '"') {
            i++;
            while (i < s.length && s[i] !== '"') {
                if (s[i] === "\\")
                    i++;
                i++;
            }
            if (i >= s.length)
                return -1;
            continue;
        }
        if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<") {
            // A here-document inside a substitution: its body is text, quotes and all.
            const m = /^<<-?\s*(['"]?)([A-Za-z0-9_.-]+)\1/.exec(s.slice(i));
            if (m) {
                const strip = s[i + 2] === "-";
                let at = s.indexOf("\n", i);
                if (at < 0)
                    return -1;
                for (;;) {
                    const end = s.indexOf("\n", at + 1);
                    const raw = s.slice(at + 1, end < 0 ? s.length : end);
                    if ((strip ? raw.replace(/^\t+/, "") : raw) === m[2]) {
                        i = end < 0 ? s.length - 1 : end - 1;
                        break;
                    }
                    if (end < 0)
                        return -1;
                    at = end;
                }
                continue;
            }
        }
        if (c === "(")
            depth++;
        else if (c === ")") {
            depth--;
            if (depth === 0)
                return i;
        }
    }
    return -1;
}
export function splitCommandLine(line) {
    const commands = [];
    const substitutions = [];
    let incomplete = false;
    let current = { words: [], expanded: [], writes: [], heredocs: [] };
    let word = "";
    let inWord = false;
    let wordExpanded = false;
    let pendingRedirect = null;
    let heredocStrip = false;
    const pendingHeredocs = [];
    const endWord = () => {
        if (!inWord)
            return;
        if (pendingRedirect === "write")
            current.writes.push(word);
        else if (pendingRedirect === "heredoc")
            pendingHeredocs.push({ delimiter: word, strip: heredocStrip, target: current });
        else if (pendingRedirect === "herestring")
            current.heredocs.push(word);
        else if (pendingRedirect !== "read") {
            current.words.push(word);
            current.expanded.push(wordExpanded);
        }
        pendingRedirect = null;
        word = "";
        inWord = false;
        wordExpanded = false;
    };
    const endCommand = () => {
        endWord();
        if (current.words.length > 0 || current.writes.length > 0)
            commands.push(current);
        current = { words: [], expanded: [], writes: [], heredocs: [] };
        if (commands.length > MAX_COMMANDS)
            incomplete = true;
    };
    let i = 0;
    const n = line.length;
    while (i < n && !incomplete) {
        const c = line[i];
        // Here-document bodies start on the line after the operator; a delimiter ending the line
        // is finished first.
        if (c === "\n" && pendingRedirect === "heredoc" && inWord)
            endWord();
        if (c === "\n" && pendingHeredocs.length > 0) {
            endCommand();
            i++;
            for (const h of pendingHeredocs.splice(0)) {
                const body = [];
                let closed = false;
                while (i <= n) {
                    const end = line.indexOf("\n", i);
                    const raw = line.slice(i, end < 0 ? n : end);
                    i = end < 0 ? n + 1 : end + 1;
                    const text = h.strip ? raw.replace(/^\t+/, "") : raw;
                    if (text === h.delimiter) {
                        closed = true;
                        break;
                    }
                    body.push(raw);
                    if (end < 0)
                        break;
                }
                if (!closed)
                    incomplete = true;
                h.target.heredocs.push(body.join("\n"));
            }
            continue;
        }
        if (c === " " || c === "\t" || c === "\r" || c === "\u00a0") {
            endWord();
            i++;
            continue;
        }
        if (c === "#" && !inWord) {
            // A comment runs to the end of the line.
            const end = line.indexOf("\n", i);
            i = end < 0 ? n : end;
            continue;
        }
        if (c === "\\") {
            if (line[i + 1] === "\n") {
                i += 2;
                continue;
            }
            if (i + 1 < n) {
                word += line[i + 1];
                inWord = true;
            }
            i += 2;
            continue;
        }
        if (c === "'") {
            const end = line.indexOf("'", i + 1);
            if (end < 0) {
                incomplete = true;
                break;
            }
            word += line.slice(i + 1, end);
            inWord = true;
            i = end + 1;
            continue;
        }
        if (c === "$" && line[i + 1] === "'") {
            // ANSI-C quoting: keep the text, escapes unresolved.
            const end = line.indexOf("'", i + 2);
            if (end < 0) {
                incomplete = true;
                break;
            }
            word += line.slice(i + 2, end);
            inWord = true;
            i = end + 1;
            continue;
        }
        if (c === '"') {
            i++;
            inWord = true;
            let closed = false;
            while (i < n) {
                const d = line[i];
                if (d === '"') {
                    closed = true;
                    i++;
                    break;
                }
                if (d === "\\" && i + 1 < n && '"\\$`\n'.includes(line[i + 1])) {
                    if (line[i + 1] !== "\n")
                        word += line[i + 1];
                    i += 2;
                    continue;
                }
                if (d === "$" && line[i + 1] === "(") {
                    const end = closingParen(line, i + 2);
                    if (end < 0) {
                        incomplete = true;
                        break;
                    }
                    substitutions.push(line.slice(i + 2, end));
                    word += line.slice(i, end + 1);
                    wordExpanded = true;
                    i = end + 1;
                    continue;
                }
                if (d === "`") {
                    const end = line.indexOf("`", i + 1);
                    if (end < 0) {
                        incomplete = true;
                        break;
                    }
                    substitutions.push(line.slice(i + 1, end));
                    word += line.slice(i, end + 1);
                    wordExpanded = true;
                    i = end + 1;
                    continue;
                }
                if (d === "$")
                    wordExpanded = true;
                word += d;
                i++;
            }
            if (!closed)
                incomplete = true;
            continue;
        }
        if (c === "$" && line[i + 1] === "(") {
            const end = closingParen(line, i + 2);
            if (end < 0) {
                incomplete = true;
                break;
            }
            substitutions.push(line.slice(i + 2, end));
            word += line.slice(i, end + 1);
            inWord = true;
            wordExpanded = true;
            i = end + 1;
            continue;
        }
        if (c === "`") {
            const end = line.indexOf("`", i + 1);
            if (end < 0) {
                incomplete = true;
                break;
            }
            substitutions.push(line.slice(i + 1, end));
            word += line.slice(i, end + 1);
            inWord = true;
            wordExpanded = true;
            i = end + 1;
            continue;
        }
        if ((c === "<" || c === ">") && line[i + 1] === "(" && !inWord) {
            // Process substitution: its body runs as a command.
            const end = closingParen(line, i + 2);
            if (end < 0) {
                incomplete = true;
                break;
            }
            substitutions.push(line.slice(i + 2, end));
            i = end + 1;
            continue;
        }
        if (c === "$")
            wordExpanded = true;
        if (c === "<" || c === ">") {
            // A leading file-descriptor number belongs to the operator, not to the command.
            if (inWord && /^\d+$/.test(word)) {
                word = "";
                inWord = false;
            }
            endWord();
            if (c === "<" && line.startsWith("<<<", i)) {
                pendingRedirect = "herestring";
                i += 3;
            }
            else if (c === "<" && line[i + 1] === "<") {
                heredocStrip = line[i + 2] === "-";
                pendingRedirect = "heredoc";
                i += heredocStrip ? 3 : 2;
            }
            else if (c === "<" && line[i + 1] === ">") {
                pendingRedirect = "write";
                i += 2;
            }
            else if (c === "<") {
                pendingRedirect = "read";
                i += 1;
            }
            else {
                pendingRedirect = "write";
                i += line[i + 1] === ">" || line[i + 1] === "|" ? 2 : 1;
                if (line[i] === "&") {
                    // `>&2`: a descriptor, not a file.
                    i++;
                    while (i < n && /[0-9-]/.test(line[i]))
                        i++;
                    pendingRedirect = null;
                }
            }
            continue;
        }
        if (c === "&" && line[i + 1] === ">") {
            endWord();
            pendingRedirect = "write";
            i += line[i + 2] === ">" ? 3 : 2;
            continue;
        }
        if (OPERATORS.has(c)) {
            endCommand();
            i++;
            continue;
        }
        word += c;
        inWord = true;
        i++;
    }
    if (pendingRedirect !== null && !inWord && pendingRedirect !== "read")
        incomplete = true;
    endCommand();
    if (pendingHeredocs.length > 0)
        incomplete = true;
    return { commands, substitutions, incomplete };
}
