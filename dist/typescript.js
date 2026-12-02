/**
 * The TypeScript/JavaScript analyzer, built on ts-morph (an optional peer dependency).
 *
 * An AST, not a regex, is required: type-only imports must be told apart from runtime ones
 * (treating them as runtime invents cycles), and dynamic `import()` calls span lines. ts-morph is
 * used rather than the `typescript` package because TypeScript 7 ships no JavaScript compiler API;
 * ts-morph bundles a compatible compiler.
 *
 * Files are read through the contained `Repository` and parsed from memory, so the parser never
 * reads the disk itself. Every specifier gets a resolution: `resolved` (a repository file),
 * `external` (a package or built-in), `unresolved` (local-looking, no file), or `unsupported` (a
 * computed specifier). Nothing is silently dropped.
 */
import { AnalyzerUnavailable, importOptional, } from "./analyzers.js";
import { GRAPH_SCHEMA, } from "./graph.js";
import { dirnameOf, isSafeRelativePath, joinRelative } from "./paths.js";
const ID = "typescript";
const PEER = "ts-morph";
function kindOf(m, name) {
    const k = m.SyntaxKind[name];
    if (typeof k !== "number")
        throw new AnalyzerUnavailable(ID, `${PEER} has no SyntaxKind.${name}`);
    return k;
}
async function loadTsMorph() {
    let mod;
    try {
        mod = await importOptional(PEER);
    }
    catch {
        throw new AnalyzerUnavailable(ID, `the TypeScript analyzer needs the optional peer "${PEER}" (install ts-morph@^28)`);
    }
    const m = mod;
    if (typeof m.Project !== "function" || !m.SyntaxKind || !m.Node) {
        throw new AnalyzerUnavailable(ID, `"${PEER}" does not expose the expected API`);
    }
    return m;
}
/** JSON with comments and trailing commas (tsconfig), parsed without evaluating anything. */
export function parseJsonc(text) {
    let out = "";
    let inString = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            out += c;
            if (c === "\\") {
                out += text[i + 1] ?? "";
                i++;
            }
            else if (c === '"')
                inString = false;
            continue;
        }
        if (c === '"') {
            inString = true;
            out += c;
        }
        else if (c === "/" && text[i + 1] === "/") {
            while (i < text.length && text[i] !== "\n")
                i++;
            out += "\n";
        }
        else if (c === "/" && text[i + 1] === "*") {
            i += 2;
            while (i < text.length && !(text[i] === "*" && text[i + 1] === "/"))
                i++;
            i++;
        }
        else
            out += c;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}
function tsconfigAliases(repo, tsconfig, diagnostics) {
    const text = repo.readText(tsconfig);
    if (text === undefined) {
        diagnostics.push({
            analyzer: ID,
            kind: "read-error",
            path: tsconfig,
            message: "tsconfig could not be read",
        });
        return [];
    }
    let config;
    try {
        config = parseJsonc(text);
    }
    catch (error) {
        diagnostics.push({
            analyzer: ID,
            kind: "parse-error",
            path: tsconfig,
            message: `tsconfig is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        });
        return [];
    }
    const base = joinRelative(dirnameOf(tsconfig), typeof config.compilerOptions?.baseUrl === "string" ? config.compilerOptions.baseUrl : ".") ?? "";
    const paths = config.compilerOptions?.paths;
    if (!paths || typeof paths !== "object")
        return [];
    const aliases = [];
    for (const [key, targets] of Object.entries(paths)) {
        const first = Array.isArray(targets) ? targets.find((t) => typeof t === "string") : undefined;
        if (typeof first !== "string")
            continue;
        const wildcard = key.endsWith("*") && first.endsWith("*");
        if (key.includes("*") && !wildcard) {
            diagnostics.push({
                analyzer: ID,
                kind: "unsupported-syntax",
                path: tsconfig,
                message: `paths entry "${key}" is not a trailing-* pattern; ignored`,
            });
            continue;
        }
        const target = joinRelative(base, wildcard ? first.slice(0, -1) : first);
        if (target === undefined)
            continue;
        aliases.push({
            prefix: wildcard ? key.slice(0, -1) : key,
            target: wildcard ? (target === "" ? "" : `${target}/`) : target,
            exact: !wildcard,
        });
    }
    return aliases;
}
/** Workspace packages: name → exports subpath → project-relative file. */
function workspacePackages(repo, diagnostics) {
    const packages = new Map();
    const text = repo.readText("package.json");
    if (text === undefined)
        return packages;
    let root;
    try {
        root = JSON.parse(text);
    }
    catch {
        return packages;
    }
    const list = Array.isArray(root.workspaces)
        ? root.workspaces
        : (root.workspaces?.packages ?? []);
    const dirs = [];
    for (const entry of Array.isArray(list) ? list : []) {
        if (typeof entry !== "string")
            continue;
        const clean = entry.replace(/^\.\//, "").replace(/\/$/, "");
        if (clean.endsWith("/*")) {
            const parent = clean.slice(0, -2);
            if (!isSafeRelativePath(parent))
                continue;
            for (const child of repo.list(parent))
                if (child.directory)
                    dirs.push(`${parent}/${child.name}`);
        }
        else if (isSafeRelativePath(clean) && !clean.includes("*")) {
            dirs.push(clean);
        }
        else {
            diagnostics.push({
                analyzer: ID,
                kind: "unsupported-syntax",
                path: "package.json",
                message: `workspaces entry "${entry}" is not supported`,
            });
        }
    }
    for (const dir of dirs) {
        const manifestText = repo.readText(`${dir}/package.json`);
        if (manifestText === undefined)
            continue;
        try {
            const manifest = JSON.parse(manifestText);
            if (typeof manifest.name !== "string" || !manifest.exports)
                continue;
            const map = typeof manifest.exports === "string" ? { ".": manifest.exports } : manifest.exports;
            const entries = new Map();
            for (const [subpath, target] of Object.entries(map)) {
                const file = typeof target === "string"
                    ? target
                    : target && typeof target === "object"
                        ? (target.import ??
                            target.default)
                        : undefined;
                if (typeof file !== "string")
                    continue;
                const rel = joinRelative(dir, file);
                if (rel)
                    entries.set(subpath, rel);
            }
            packages.set(manifest.name, entries);
        }
        catch {
            // not a package
        }
    }
    return packages;
}
const JS_TO_TS = {
    ".js": [".ts", ".tsx"],
    ".jsx": [".tsx"],
    ".mjs": [".mts"],
    ".cjs": [".cts"],
};
export function createResolver(repo, options, diagnostics) {
    const aliases = [
        ...options.aliases.map((a) => ({ prefix: a.prefix, target: a.target, exact: false })),
        ...(options.tsconfig ? tsconfigAliases(repo, options.tsconfig, diagnostics) : []),
    ].sort((a, b) => b.prefix.length - a.prefix.length);
    const workspaces = options.workspaces
        ? workspacePackages(repo, diagnostics)
        : new Map();
    const isFile = (p) => repo.size(p) !== undefined;
    const fromBase = (base) => {
        const ext = options.extensions.find((e) => base.endsWith(e));
        if (ext && isFile(base))
            return base;
        if (options.rewriteJsExtensions) {
            for (const [js, tsExts] of Object.entries(JS_TO_TS)) {
                if (!base.endsWith(js))
                    continue;
                for (const t of tsExts) {
                    const candidate = base.slice(0, -js.length) + t;
                    if (isFile(candidate))
                        return candidate;
                }
            }
        }
        for (const e of options.extensions)
            if (isFile(`${base}${e}`))
                return `${base}${e}`;
        for (const e of options.extensions)
            if (isFile(`${base}/index${e}`))
                return `${base}/index${e}`;
        // A non-source file named exactly (a stylesheet, JSON, an asset) is still a resolved edge.
        if (/\.[A-Za-z0-9]+$/.test(base) && isFile(base))
            return base;
        return undefined;
    };
    return {
        resolve(fromFile, specifier) {
            let base;
            let local = false;
            if (specifier.startsWith("./") ||
                specifier.startsWith("../") ||
                specifier === "." ||
                specifier === "..") {
                base = joinRelative(dirnameOf(fromFile), specifier);
                local = true;
            }
            else {
                const alias = aliases.find((a) => a.exact ? specifier === a.prefix : specifier.startsWith(a.prefix));
                if (alias) {
                    base = alias.exact
                        ? alias.target
                        : joinRelative("", alias.target + specifier.slice(alias.prefix.length));
                    local = true;
                }
                else {
                    for (const [name, entries] of workspaces) {
                        if (specifier !== name && !specifier.startsWith(`${name}/`))
                            continue;
                        const sub = specifier === name ? "." : `.${specifier.slice(name.length)}`;
                        const target = entries.get(sub);
                        if (target && isFile(target))
                            return { resolution: "resolved", to: target };
                        return { resolution: "unresolved" };
                    }
                }
            }
            if (!local)
                return { resolution: "external" };
            if (base === undefined || base === "")
                return { resolution: "unresolved" };
            const to = fromBase(base);
            return to ? { resolution: "resolved", to } : { resolution: "unresolved" };
        },
    };
}
const WEBPACK_IGNORE = /webpackIgnore\s*:\s*true/;
function destructuredNames(call, kinds) {
    let node = call.getParent();
    if (node && node.getKind() === kinds.AwaitExpression)
        node = node.getParent();
    if (!node || node.getKind() !== kinds.VariableDeclaration)
        return undefined;
    const nameNode = node.getNameNode();
    if (nameNode.getKind() !== kinds.ObjectBindingPattern)
        return undefined;
    const elements = nameNode.getElements();
    return elements.map((e) => e.getPropertyNameNode()?.getText() ?? e.getName());
}
function extract(m, file, kinds) {
    const out = [];
    for (const decl of file.getImportDeclarations()) {
        const named = decl.getNamedImports();
        const hasDefaultOrNamespace = Boolean(decl.getDefaultImport() || decl.getNamespaceImport());
        const everyNamedTypeOnly = !hasDefaultOrNamespace && named.length > 0 && named.every((n) => n.isTypeOnly());
        const names = named.map((n) => n.getName());
        if (decl.getDefaultImport())
            names.unshift("default");
        out.push({
            specifier: decl.getModuleSpecifierValue(),
            kind: decl.isTypeOnly() || everyNamedTypeOnly ? "type" : "runtime",
            relation: "import",
            line: decl.getStartLineNumber(),
            ...(names.length > 0 && { names }),
        });
    }
    for (const decl of file.getExportDeclarations()) {
        const specifier = decl.getModuleSpecifierValue();
        if (!specifier)
            continue; // a local `export { x }` is not a module dependency
        out.push({
            specifier,
            kind: decl.isTypeOnly() ? "type" : "runtime",
            relation: "reexport",
            line: decl.getStartLineNumber(),
        });
    }
    for (const node of file.getDescendantsOfKind(kinds.CallExpression)) {
        const call = node;
        const expression = call.getExpression();
        const isImport = expression.getKind() === kinds.ImportKeyword;
        const isRequire = !isImport && m.Node.isIdentifier(expression) && expression.getText() === "require";
        if (!isImport && !isRequire)
            continue;
        const [first] = call.getArguments();
        const names = destructuredNames(call, kinds);
        // A string literal, or an identifier bound to one by a local `const` (one hop, as bundler
        // directives use it: `const name = "sharp"; import(name)`). Anything else is unsupported.
        const specifier = first && m.Node.isStringLiteral(first)
            ? first.getLiteralValue()
            : first && m.Node.isIdentifier(first)
                ? resolveLocalConst(m, file, first.getText(), kinds)
                : undefined;
        out.push({
            specifier,
            kind: isImport ? "dynamic" : "runtime",
            relation: isImport ? "dynamic-import" : "require",
            line: call.getStartLineNumber(),
            ...(names && { names }),
        });
    }
    return out;
}
/**
 * The string a local `const` holds, following `const a = b` chains (at most 5 hops, cycles
 * refused). Not scope-aware: the first declaration with the name wins, as bundler-directive
 * idioms (`const name = "sharp"; import(name)`) use it.
 */
function resolveLocalConst(m, file, name, kinds) {
    const seen = new Set();
    let current = name;
    for (let hop = 0; hop < 5 && !seen.has(current); hop++) {
        seen.add(current);
        const decl = file
            .getDescendantsOfKind(kinds.VariableDeclaration)
            .find((d) => d.getName() === current);
        const init = decl?.getInitializer();
        if (!init)
            return undefined;
        if (m.Node.isStringLiteral(init))
            return init.getLiteralValue();
        if (!m.Node.isIdentifier(init))
            return undefined;
        current = init.getText();
    }
    return undefined;
}
/** `import(/* webpackIgnore: true *\/ x)` calls, with the specifier when statically known. */
function bundlerIgnoreImports(m, path, file, kinds) {
    const found = [];
    for (const node of file.getDescendantsOfKind(kinds.CallExpression)) {
        const call = node;
        if (call.getExpression().getKind() !== kinds.ImportKeyword)
            continue;
        const [first] = call.getArguments();
        const ranges = [...(first?.getLeadingCommentRanges() ?? []), ...call.getLeadingCommentRanges()];
        const directive = ranges.some((r) => WEBPACK_IGNORE.test(r.getText())) || WEBPACK_IGNORE.test(call.getText());
        if (!directive)
            continue;
        const line = call.getStartLineNumber();
        if (first && m.Node.isStringLiteral(first)) {
            found.push({
                analyzer: ID,
                path,
                line,
                kind: "bundler-ignore-import",
                specifier: first.getLiteralValue(),
            });
        }
        else if (first && m.Node.isIdentifier(first)) {
            const name = first.getText();
            const value = resolveLocalConst(m, file, name, kinds);
            found.push({
                analyzer: ID,
                path,
                line,
                kind: "bundler-ignore-import",
                detail: `via:${name}`,
                ...(value !== undefined && { specifier: value }),
            });
        }
        else {
            found.push({ analyzer: ID, path, line, kind: "bundler-ignore-import" });
        }
    }
    return found;
}
function literalsOf(m, path, file, prefixes, kinds) {
    const out = [];
    const keep = (value, line) => {
        if (value.length <= 4096 && prefixes.some((p) => value.startsWith(p)))
            out.push({ analyzer: ID, path, line, value });
    };
    for (const node of file.getDescendantsOfKind(kinds.StringLiteral)) {
        const parent = node.getParent();
        if (m.Node.isImportDeclaration(parent) || m.Node.isExportDeclaration(parent))
            continue;
        if (m.Node.isStringLiteral(node))
            keep(node.getLiteralValue(), node.getStartLineNumber());
    }
    for (const node of file.getDescendantsOfKind(kinds.NoSubstitutionTemplateLiteral)) {
        if (m.Node.isNoSubstitutionTemplateLiteral(node))
            keep(node.getLiteralValue(), node.getStartLineNumber());
    }
    for (const node of file.getDescendantsOfKind(kinds.TemplateExpression)) {
        const head = node.getHead();
        keep(head.getLiteralText(), node.getStartLineNumber());
    }
    return out;
}
export async function createTypeScriptAnalyzer(options) {
    const m = await loadTsMorph();
    const kinds = {};
    for (const name of [
        "CallExpression",
        "ImportKeyword",
        "StringLiteral",
        "NoSubstitutionTemplateLiteral",
        "TemplateExpression",
        "VariableDeclaration",
        "AwaitExpression",
        "ObjectBindingPattern",
    ])
        kinds[name] = kindOf(m, name);
    return {
        id: ID,
        language: "typescript",
        extensions: options.extensions,
        async analyze(request) {
            const diagnostics = [];
            const resolver = createResolver(request.repo, options, diagnostics);
            const project = new m.Project({
                useInMemoryFileSystem: true,
                skipAddingFilesFromTsConfig: true,
                skipFileDependencyResolution: true,
                compilerOptions: { allowJs: true },
            });
            const files = [];
            const edges = [];
            const literals = [];
            const annotations = [];
            for (const path of request.files) {
                const text = request.repo.readText(path);
                if (text === undefined) {
                    files.push({ path, analyzer: ID, language: "typescript", parsed: false });
                    diagnostics.push({
                        analyzer: ID,
                        kind: "read-error",
                        path,
                        message: "file could not be read (missing, too large, or outside the root)",
                    });
                    continue;
                }
                let source;
                try {
                    source = project.createSourceFile(`/${path}`, text, { overwrite: true });
                }
                catch (error) {
                    files.push({ path, analyzer: ID, language: "typescript", parsed: false });
                    diagnostics.push({
                        analyzer: ID,
                        kind: "parse-error",
                        path,
                        message: error instanceof Error ? error.message : String(error),
                    });
                    continue;
                }
                const syntaxErrors = source.compilerNode.parseDiagnostics?.length ?? 0;
                files.push({ path, analyzer: ID, language: "typescript", parsed: syntaxErrors === 0 });
                if (syntaxErrors > 0)
                    diagnostics.push({
                        analyzer: ID,
                        kind: "parse-error",
                        path,
                        message: `${syntaxErrors} syntax error(s); edges are best effort`,
                    });
                for (const raw of extract(m, source, kinds)) {
                    const base = {
                        from: path,
                        kind: raw.kind,
                        relation: raw.relation,
                        line: raw.line,
                        analyzer: ID,
                        ...(raw.names && { names: raw.names }),
                    };
                    if (raw.specifier === undefined) {
                        edges.push({ ...base, specifier: "<computed>", resolution: "unsupported" });
                        continue;
                    }
                    const r = resolver.resolve(path, raw.specifier);
                    edges.push({
                        ...base,
                        specifier: raw.specifier,
                        resolution: r.resolution,
                        ...(r.to && { to: r.to }),
                    });
                }
                if (request.literalPrefixes &&
                    request.literalPrefixes.length > 0 &&
                    request.literalPrefixes.some((p) => text.includes(p)))
                    literals.push(...literalsOf(m, path, source, request.literalPrefixes, kinds));
                if (request.annotations && text.includes("webpackIgnore"))
                    annotations.push(...bundlerIgnoreImports(m, path, source, kinds));
                project.removeSourceFile(source);
            }
            const failed = files.some((f) => !f.parsed);
            return {
                schema: GRAPH_SCHEMA,
                analyzers: [
                    {
                        id: ID,
                        language: "typescript",
                        version: `ts-morph (typescript ${m.ts?.version ?? "unknown"})`,
                        status: failed ? "partial" : "complete",
                    },
                ],
                files,
                edges,
                diagnostics,
                ...(literals.length > 0 && { literals }),
                ...(annotations.length > 0 && { annotations }),
            };
        },
    };
}
