/**
 * The Go analyzer, built on tree-sitter (`web-tree-sitter` plus the `tree-sitter-go` grammar,
 * both optional peers; only the grammar's prebuilt `.wasm` is used, never a native binding).
 * It reads files and runs no process: no `go` command, no module download, no build.
 *
 * Supported, following `go/build` and the go command in module mode (Go 1.27):
 * - import declarations in every form (single, grouped, alias, blank `_`, dot `.`, interpreted and
 *   raw string paths with escapes), package clauses, `_test.go` files and external test packages;
 * - build constraints per declared target profile (`GOOS`, `GOARCH`, cgo, tags): `//go:build`,
 *   legacy `// +build`, `_GOOS`/`_GOARCH` file names, files importing `"C"` (built only with cgo),
 *   `_`/`.` file names and `package documentation`, all as `go/build` decides them;
 * - modules: the nearest `go.mod`, nested module boundaries, the longest module path, `require`,
 *   local and remote `replace` (version-qualified ones when the required version matches),
 *   `go.work` `use` and `replace` (workspace replacements win), and vendor mode with a
 *   consistency check of `vendor/modules.txt`;
 * - standard library imports from a generated list (`goStdlib.ts`), never "no dot means std".
 *
 * Mapping a package import onto the file graph: Go imports a package (a directory), so one import
 * becomes one edge per file of the imported package that is built under a profile the importing
 * file is built under (test files excluded, except the package's own `_test.go` files for its
 * external test package). Every edge of one import shares `from`, `line`, `specifier`, `relation`
 * and `kind`; the policy rules count such a group as one dependency. No edge links files of
 * mutually exclusive profiles, and files in one package never link to each other.
 *
 * Reported rather than guessed: imports no analyzed module, required module or standard library
 * provides (`unresolved`); invalid import paths, GOPATH mode, replacements outside the repository
 * and workspace vendoring (`unsupported`); files no profile builds, symlinked Go files, malformed
 * metadata, multiple packages in one directory and imports of another module's `internal`
 * packages (diagnostics). Not analyzed: `//go:embed` patterns, cgo directives and C sources,
 * assembly, `go:generate`, and the code of external modules (the module cache is never read).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { AnalyzerUnavailable, importOptional, } from "./analyzers.js";
import { ConstraintError, decodeStringLiteral, goMinor, goodOSArchFile, hasPathPrefix, headerMatches, importPathProblem, internalParent, ModFileError, matchTag, parseFileHeader, parseGoMod, parseGoWork, parseModulesTxt, profileName, } from "./goFacts.js";
import { GO_STDLIB, GO_STDLIB_VERSION } from "./goStdlib.js";
import { collectGoSymbols, collectGoSymbolsFast, likelyImportNames, linknameTarget, stdPackageName, } from "./goSymbols.js";
import { GRAPH_SCHEMA, LIMITS, } from "./graph.js";
import { basenameOf, compareStrings, dirnameOf, isWithin, joinRelative } from "./paths.js";
const ID = "go";
const DEFAULT_GO_MINOR = goMinor(GO_STDLIB_VERSION.replace(/^go/, "")) ?? 27;
/** Graph file languages of the module metadata this analyzer reads (not source modules). */
export const GO_METADATA_LANGUAGES = ["go-mod", "go-work", "go-vendor"];
const MISSING_RUNTIME = 'the Go analyzer needs the optional peer "web-tree-sitter" (install web-tree-sitter@^0.27)';
async function loadTreeSitter(repo, options) {
    let wts;
    try {
        wts = (await importOptional("web-tree-sitter"));
    }
    catch {
        throw new AnalyzerUnavailable(ID, MISSING_RUNTIME);
    }
    let grammar;
    if (options.grammar) {
        grammar = repo.readBytes(options.grammar);
        if (!grammar)
            throw new AnalyzerUnavailable(ID, `the Go grammar ${options.grammar} could not be read`);
    }
    else {
        try {
            const require = createRequire(import.meta.url);
            grammar = new Uint8Array(readFileSync(require.resolve("tree-sitter-go/tree-sitter-go.wasm")));
        }
        catch {
            throw new AnalyzerUnavailable(ID, 'the Go analyzer needs the optional peer "tree-sitter-go" (install tree-sitter-go@^0.25; its .wasm grammar is used, install scripts are not needed)');
        }
    }
    try {
        await wts.Parser.init();
        const language = await wts.Language.load(grammar);
        const parser = new wts.Parser();
        parser.setLanguage(language);
        return { parser, abi: language.abiVersion };
    }
    catch (error) {
        throw new AnalyzerUnavailable(ID, `the Go grammar could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    }
}
/**
 * Binds a file's raw symbol uses to canonical import paths. A selector binds through the import
 * that declares its operand's name; a name two imports declare (the go command rejects that) binds
 * ambiguously to both. An import whose name is unknown — an unaliased import of a module the
 * analyzer does not read, whose package clause decides the name — yields one `ambiguous` fact
 * with symbol `*`: a rule restricting that package cannot judge the file. A dot import binds
 * unbound exported identifiers: `resolved` when it is the file's only dot import, `ambiguous`
 * otherwise or for composite literal keys.
 */
function bindGoSymbols(file, kind, raw, imports) {
    const out = new Map();
    const add = (s) => {
        const fact = { path: file, kind, analyzer: ID, ...s };
        out.set(`${fact.line}|${fact.column ?? 0}|${fact.package}|${fact.symbol}|${fact.usage}|${fact.via}`, fact);
    };
    const byName = new Map();
    const dots = [];
    for (const i of imports) {
        if (i.dot)
            dots.push(i.path);
        else if (i.name === undefined)
            add({
                line: i.line,
                package: i.path,
                symbol: "*",
                usage: "reference",
                resolution: "ambiguous",
                via: "selector",
            });
        else if (i.name !== "_")
            byName.set(i.name, [...(byName.get(i.name) ?? []), i.path]);
    }
    for (const sel of raw.selectors) {
        const paths = byName.get(sel.name);
        if (!paths)
            continue;
        // Scopes were not analyzed for this selector, and its operand occurs undotted somewhere.
        const shadowable = sel.checked !== true && raw.unchecked?.has(sel.name) === true;
        for (const pkg of paths)
            add({
                line: sel.line,
                column: sel.column,
                package: pkg,
                symbol: sel.symbol,
                usage: sel.usage,
                resolution: paths.length === 1 && !shadowable ? "resolved" : "ambiguous",
                via: "selector",
            });
    }
    for (const use of raw.free)
        for (const pkg of dots)
            add({
                line: use.line,
                column: use.column,
                package: pkg,
                symbol: use.symbol,
                usage: use.usage,
                resolution: dots.length === 1 && !use.ambiguous ? "resolved" : "ambiguous",
                via: "dot-import",
            });
    for (const l of raw.linknames) {
        const target = linknameTarget(l.target);
        if (target)
            add({
                line: l.line,
                package: target.package,
                symbol: target.symbol,
                usage: "reference",
                resolution: "resolved",
                via: "linkname",
            });
    }
    return [...out.values()];
}
const isGoSource = (name) => name.endsWith(".go");
/** The longest module path that is `path` or a path prefix of it. */
function longestModule(modules, path) {
    let best;
    for (const m of modules)
        if (hasPathPrefix(path, m.path) && (!best || m.path.length > best.path.length))
            best = m;
    return best;
}
export async function createGoAnalyzer(options, observe) {
    await importOptional("web-tree-sitter").catch(() => {
        throw new AnalyzerUnavailable(ID, MISSING_RUNTIME);
    });
    const profiles = options.profiles.map((p) => ({
        goos: p.goos,
        goarch: p.goarch,
        cgo: p.cgo,
        tags: [...p.tags].sort(compareStrings),
    }));
    const minor = goMinor(options.goVersion) ?? DEFAULT_GO_MINOR;
    return {
        id: ID,
        language: "go",
        extensions: [".go"],
        async analyze(request) {
            const { repo } = request;
            const { parser, abi } = await loadTreeSitter(repo, options);
            return analyzeFiles();
            function analyzeFiles() {
                const diagnostics = [];
                const files = new Map();
                const edges = [];
                const literals = [];
                const symbols = [];
                const requested = new Set(request.files);
                let partial = false;
                let limited = false;
                let symbolsLimited = false;
                const diag = (d) => {
                    diagnostics.push({ analyzer: ID, ...d });
                };
                // -- File facts -------------------------------------------------------------------------
                const facts = new Map();
                const factsOf = (file) => {
                    const cached = facts.get(file);
                    if (cached)
                        return cached;
                    const name = basenameOf(file);
                    const isTest = name.endsWith("_test.go");
                    const none = profiles.map(() => false);
                    const text = repo.readText(file);
                    if (text === undefined) {
                        const f = {
                            path: file,
                            readable: false,
                            ok: false,
                            imports: [],
                            isTest,
                            built: none,
                            excluded: "unreadable",
                            literals: [],
                        };
                        facts.set(file, f);
                        return f;
                    }
                    const tree = parser.parse(text);
                    const root = tree?.rootNode;
                    let pkg;
                    const imports = [];
                    const importRanges = [];
                    const lits = [];
                    if (root) {
                        for (const child of root.namedChildren) {
                            if (child.type === "package_clause" && pkg === undefined)
                                pkg = child.namedChildren.find((c) => c.type === "package_identifier")?.text;
                            if (child.type !== "import_declaration")
                                continue;
                            importRanges.push({ start: child.startIndex, end: child.endIndex });
                            for (const spec of child.descendantsOfType("import_spec")) {
                                const lit = spec.childForFieldName("path");
                                if (!lit)
                                    continue;
                                const value = decodeStringLiteral(lit.text);
                                const alias = spec.childForFieldName("name")?.text;
                                imports.push({
                                    ...(value !== undefined && { path: value }),
                                    ...(alias !== undefined && { name: alias }),
                                    literal: lit.text,
                                    line: spec.startPosition.row + 1,
                                });
                            }
                        }
                        if (requested.has(file) &&
                            request.literalPrefixes &&
                            request.literalPrefixes.length > 0)
                            for (const lit of root.descendantsOfType([
                                "interpreted_string_literal",
                                "raw_string_literal",
                            ])) {
                                if (lit.parent?.type === "import_spec")
                                    continue;
                                const value = decodeStringLiteral(lit.text);
                                if (value !== undefined && request.literalPrefixes.some((p) => value.startsWith(p)))
                                    lits.push({ line: lit.startPosition.row + 1, value });
                            }
                    }
                    const dotImport = imports.some((i) => i.name === ".");
                    let symbols;
                    try {
                        symbols =
                            root && request.symbols && requested.has(file)
                                ? ((dotImport
                                    ? undefined
                                    : collectGoSymbolsFast(root, text, likelyImportNames(imports), importRanges)) ?? collectGoSymbols(root, dotImport))
                                : undefined;
                    }
                    catch (error) {
                        // The tree holds WebAssembly memory: released on failure too.
                        tree?.delete();
                        throw error;
                    }
                    const syntaxOk = root !== undefined && !root.hasError && pkg !== undefined;
                    tree?.delete();
                    let problem = syntaxOk ? undefined : "syntax errors; imports are best effort";
                    let built = none;
                    let excluded;
                    const neverBuilt = name.startsWith("_") || name.startsWith(".") || pkg === "documentation";
                    if (name.startsWith("_") || name.startsWith(".")) {
                        excluded = "the go command ignores files whose names start with _ or .";
                    }
                    else if (pkg === "documentation") {
                        excluded = "the go command ignores package documentation";
                    }
                    else {
                        try {
                            const header = parseFileHeader(text);
                            const importsC = imports.some((i) => i.path === "C");
                            built = profiles.map((profile) => goodOSArchFile(name, profile, minor) &&
                                headerMatches(header, (tag) => matchTag(tag, profile, minor)) &&
                                (!importsC || profile.cgo));
                            if (!built.some(Boolean))
                                excluded = `no declared build profile (${profiles.map(profileName).join(", ")}) builds it`;
                        }
                        catch (error) {
                            problem =
                                error instanceof ConstraintError
                                    ? `invalid build constraint: ${error.message}`
                                    : "invalid build constraint";
                            excluded = "its build constraints are invalid";
                            built = none;
                        }
                    }
                    const f = {
                        path: file,
                        readable: true,
                        ok: problem === undefined,
                        ...(problem !== undefined && { problem }),
                        ...(pkg !== undefined && { pkg }),
                        imports,
                        isTest,
                        built,
                        ...(excluded !== undefined && { excluded }),
                        ...(neverBuilt && { neverBuilt }),
                        literals: lits,
                        ...(symbols && { symbols }),
                    };
                    facts.set(file, f);
                    return f;
                };
                /** Go files of a directory (regular files only); symlinked ones are reported separately. */
                const dirEntries = new Map();
                const goFilesIn = (dir) => {
                    const cached = dirEntries.get(dir);
                    if (cached)
                        return cached;
                    const out = { files: [], symlinks: [] };
                    for (const e of repo.list(dir)) {
                        if (!isGoSource(e.name))
                            continue;
                        const p = dir === "" ? e.name : `${dir}/${e.name}`;
                        if (e.file)
                            out.files.push(p);
                        else if (!e.directory)
                            out.symlinks.push(p);
                    }
                    out.files.sort(compareStrings);
                    out.symlinks.sort(compareStrings);
                    dirEntries.set(dir, out);
                    return out;
                };
                // -- Metadata ---------------------------------------------------------------------------
                const listMetadata = (path, language, parsed) => {
                    if (!files.has(path))
                        files.set(path, { path, analyzer: ID, language, parsed });
                };
                const modules = new Map(); // dir → module
                const parseModule = (dir) => {
                    const cached = modules.get(dir);
                    if (cached)
                        return cached;
                    const gomod = dir === "" ? "go.mod" : `${dir}/go.mod`;
                    const text = repo.readText(gomod);
                    let module = { dir, gomod };
                    try {
                        if (text === undefined)
                            throw new ModFileError(0, "go.mod could not be read");
                        const mod = parseGoMod(text);
                        if (mod.module === undefined)
                            throw new ModFileError(0, "no module directive");
                        module = { dir, gomod, mod };
                        if (mod.unknown.length > 0)
                            diag({
                                kind: "unsupported-syntax",
                                path: gomod,
                                message: `unknown go.mod directives are ignored: ${[...new Set(mod.unknown)].join(", ")}`,
                            });
                        listMetadata(gomod, "go-mod", true);
                    }
                    catch (error) {
                        partial = true;
                        listMetadata(gomod, "go-mod", false);
                        diag({
                            kind: "parse-error",
                            path: gomod,
                            ...(error instanceof ModFileError && error.line > 0 && { line: error.line }),
                            message: `malformed go.mod: ${error instanceof Error ? error.message : String(error)}`,
                        });
                    }
                    modules.set(dir, module);
                    return module;
                };
                const hasGoMod = (dir) => repo.size(dir === "" ? "go.mod" : `${dir}/go.mod`) !== undefined;
                const moduleDirCache = new Map();
                /** The directory of the nearest go.mod at or above `dir` (inside the repository). */
                const moduleDirOf = (dir) => {
                    const cached = moduleDirCache.get(dir);
                    if (cached !== undefined)
                        return cached ?? undefined;
                    const found = hasGoMod(dir) ? dir : dir === "" ? undefined : moduleDirOf(dirnameOf(dir));
                    moduleDirCache.set(dir, found ?? null);
                    return found;
                };
                const workspaces = new Map();
                const workspaceOf = (dir) => {
                    if (options.goWork === "off")
                        return undefined;
                    if (workspaces.has(dir))
                        return workspaces.get(dir) ?? undefined;
                    const file = dir === "" ? "go.work" : `${dir}/go.work`;
                    let found;
                    if (repo.size(file) !== undefined) {
                        const text = repo.readText(file);
                        try {
                            if (text === undefined)
                                throw new ModFileError(0, "go.work could not be read");
                            const work = parseGoWork(text);
                            const uses = [];
                            for (const use of work.uses) {
                                const target = joinRelative(dir, use.replace(/\\/g, "/"));
                                if (target === undefined || use.startsWith("/")) {
                                    diag({
                                        kind: "unsupported-syntax",
                                        path: file,
                                        message: `use ${use} is outside the repository; that module is not analyzed`,
                                    });
                                    continue;
                                }
                                uses.push(target);
                            }
                            if (work.unknown.length > 0)
                                diag({
                                    kind: "unsupported-syntax",
                                    path: file,
                                    message: `unknown go.work directives are ignored: ${[...new Set(work.unknown)].join(", ")}`,
                                });
                            listMetadata(file, "go-work", true);
                            found = { dir, file, work, uses };
                        }
                        catch (error) {
                            partial = true;
                            listMetadata(file, "go-work", false);
                            diag({
                                kind: "parse-error",
                                path: file,
                                ...(error instanceof ModFileError && error.line > 0 && { line: error.line }),
                                message: `malformed go.work: ${error instanceof Error ? error.message : String(error)}`,
                            });
                            found = { dir, file, uses: [] };
                        }
                    }
                    else if (dir !== "")
                        found = workspaceOf(dirnameOf(dir));
                    workspaces.set(dir, found ?? null);
                    return found;
                };
                const packageDeps = new Map();
                const addPackageDep = (e) => {
                    packageDeps.set(`${e.from}|${e.line ?? 0}|${e.specifier}|${e.to ?? ""}`, e);
                };
                /** Modules inside a workspace but not in its `use` list, and directories used as replacements. */
                const outsideWorkspace = new Map();
                const replacementDirs = new Set();
                /** A local replacement's module, or why it cannot be one. */
                const replacementTarget = (base, r, from) => {
                    const dir = r.target.startsWith("/") || /^[A-Za-z]:/.test(r.target)
                        ? undefined
                        : joinRelative(base, r.target.replace(/\\/g, "/"));
                    if (dir === undefined)
                        return "outside";
                    if (!hasGoMod(dir)) {
                        diag({
                            kind: "unresolved",
                            path: from,
                            line: r.line,
                            message: `replacement directory ${r.target} for ${r.path} does not contain go.mod`,
                        });
                        return undefined;
                    }
                    const target = parseModule(dir);
                    if (target.mod?.module !== undefined && target.mod.module !== r.path)
                        diag({
                            kind: "unresolved",
                            path: from,
                            line: r.line,
                            message: `${r.target}/go.mod declares module ${target.mod.module}, but it replaces ${r.path} (the go command rejects this)`,
                        });
                    return { path: r.path, dir };
                };
                const views = new Map(); // main module dir → view
                const viewOf = (main) => {
                    const cached = views.get(main.dir);
                    if (cached)
                        return cached;
                    const ws = workspaceOf(main.dir);
                    /** The workspace this module belongs to: the go command builds it in workspace mode. */
                    const member = ws?.uses.includes(main.dir) ? ws : undefined;
                    const inWorkspace = member !== undefined;
                    if (ws && !member && main.mod)
                        outsideWorkspace.set(main.dir, { main, ws });
                    const mains = member
                        ? member.uses.filter((d) => hasGoMod(d)).map((d) => parseModule(d))
                        : [main];
                    const locals = [];
                    const requires = new Map();
                    const outside = new Set();
                    for (const m of mains) {
                        if (m.mod?.module)
                            locals.push({ path: m.mod.module, dir: m.dir });
                        for (const [p, v] of m.mod?.requires ?? [])
                            requires.set(p, v);
                    }
                    // Workspace replacements win; otherwise every main module's own replacements apply.
                    const chosen = new Map();
                    for (const r of member?.work?.replaces ?? [])
                        chosen.set(r.path, { base: member?.dir ?? "", r, from: member?.file ?? "" });
                    for (const m of mains)
                        for (const r of m.mod?.replaces ?? []) {
                            const existing = chosen.get(r.path);
                            if (existing && existing.from !== member?.file && existing.r.target !== r.target)
                                diag({
                                    kind: "unresolved",
                                    path: m.gomod,
                                    line: r.line,
                                    message: `conflicting replacements for ${r.path} in workspace modules; the go command requires go.work to choose one`,
                                });
                            if (!existing)
                                chosen.set(r.path, { base: m.dir, r, from: m.gomod });
                        }
                    for (const { base, r, from } of chosen.values()) {
                        const required = requires.get(r.path);
                        if (required === undefined)
                            continue; // a replacement applies only to a required module
                        if (r.version !== undefined && r.version !== required)
                            continue;
                        if (!r.local)
                            continue; // remote: the module stays external
                        const target = replacementTarget(base, r, from);
                        if (target === "outside") {
                            outside.add(r.path);
                            addPackageDep({
                                from,
                                specifier: r.path,
                                kind: "runtime",
                                relation: "package-dependency",
                                resolution: "unsupported",
                                line: r.line,
                                analyzer: ID,
                            });
                            diag({
                                kind: "unsupported-syntax",
                                path: from,
                                line: r.line,
                                message: `${r.path} is replaced by ${r.target}, outside the repository; its packages are not analyzed`,
                            });
                        }
                        else if (target) {
                            locals.push(target);
                            replacementDirs.add(target.dir);
                            const to = target.dir === "" ? "go.mod" : `${target.dir}/go.mod`;
                            addPackageDep({
                                from,
                                to,
                                specifier: r.path,
                                kind: "runtime",
                                relation: "package-dependency",
                                resolution: "resolved",
                                line: r.line,
                                analyzer: ID,
                            });
                        }
                    }
                    if (inWorkspace)
                        for (const m of mains)
                            for (const [p] of m.mod?.requires ?? []) {
                                const other = mains.find((x) => x.mod?.module === p && x !== m);
                                if (other)
                                    addPackageDep({
                                        from: m.gomod,
                                        to: other.gomod,
                                        specifier: p,
                                        kind: "runtime",
                                        relation: "package-dependency",
                                        resolution: "resolved",
                                        analyzer: ID,
                                    });
                            }
                    let vendor;
                    const vendorDir = main.dir === "" ? "vendor" : `${main.dir}/vendor`;
                    if (!inWorkspace && repo.isDirectory(vendorDir) && (goMinor(main.mod?.go) ?? 0) >= 14) {
                        const txt = `${vendorDir}/modules.txt`;
                        const text = repo.readText(txt);
                        try {
                            if (text === undefined)
                                throw new ModFileError(0, "vendor/modules.txt is missing");
                            const vendored = parseModulesTxt(text);
                            listMetadata(txt, "go-vendor", true);
                            vendor = { modules: vendored };
                            const explicit = new Map(vendored.filter((v) => v.explicit).map((v) => [v.path, v]));
                            const problems = [];
                            for (const [p, v] of main.mod?.requires ?? []) {
                                const listed = explicit.get(p);
                                if (!listed)
                                    problems.push(`${p}@${v} is required but not marked explicit`);
                                else if (listed.version !== v)
                                    problems.push(`${p} is required at ${v} but vendored at ${listed.version}`);
                            }
                            for (const p of explicit.keys())
                                if (!main.mod?.requires.has(p))
                                    problems.push(`${p} is vendored but not required`);
                            if (problems.length > 0)
                                diag({
                                    kind: "unresolved",
                                    path: txt,
                                    message: `inconsistent vendoring (the go command refuses to build): ${problems.slice(0, 5).join("; ")}`,
                                });
                        }
                        catch (error) {
                            partial = true;
                            if (text !== undefined)
                                listMetadata(txt, "go-vendor", false);
                            diag({
                                kind: text === undefined ? "unresolved" : "parse-error",
                                path: text === undefined ? main.gomod : txt,
                                message: `vendor mode: ${error instanceof Error ? error.message : String(error)}; external imports are unresolved`,
                            });
                            vendor = "broken";
                        }
                    }
                    else if (inWorkspace && repo.isDirectory(vendorDir)) {
                        diag({
                            kind: "unsupported-syntax",
                            path: main.gomod,
                            message: "a module vendor directory inside a workspace is not analyzed",
                        });
                    }
                    const view = {
                        locals: locals.sort((a, b) => compareStrings(a.path, b.path)),
                        requires,
                        outside,
                        ...(vendor && { vendor }),
                        ...(member && { workspace: member }),
                    };
                    views.set(main.dir, view);
                    return view;
                };
                /** The import path of the package in `dir`, inside `module`. */
                const packagePath = (module, dir) => {
                    const base = module.mod?.module;
                    if (base === undefined)
                        return undefined;
                    if (dir === module.dir)
                        return base;
                    return `${base}/${module.dir === "" ? dir : dir.slice(module.dir.length + 1)}`;
                };
                /** A directory inside `root`, below a nested go.mod, belongs to another module. */
                const crossesModule = (root, dir) => {
                    if (!isWithin(dir, root) && root !== "")
                        return undefined;
                    for (let d = dir; d !== root && d !== ""; d = dirnameOf(d))
                        if (hasGoMod(d))
                            return d;
                    return undefined;
                };
                const resolveImport = (spec, main, view) => {
                    if (spec === "C")
                        return { kind: "external" };
                    const problem = importPathProblem(spec);
                    if (problem)
                        return { kind: "unsupported", reason: `invalid import path: ${problem}` };
                    if (GO_STDLIB.has(spec))
                        return { kind: "external" };
                    if (main && !view)
                        return {
                            kind: "unsupported",
                            reason: `${main.gomod} is malformed, so modules cannot be resolved`,
                        };
                    if (!main || !view)
                        return { kind: "unsupported", reason: "not inside a Go module (GOPATH mode)" };
                    const local = longestModule(view.locals, spec);
                    if (local) {
                        const rest = spec === local.path ? "" : spec.slice(local.path.length + 1);
                        const dir = rest === "" ? local.dir : local.dir === "" ? rest : `${local.dir}/${rest}`;
                        const nested = rest === "" ? undefined : crossesModule(local.dir, dir);
                        if (nested !== undefined)
                            return {
                                kind: "unresolved",
                                reason: `${dir} belongs to the nested module in ${nested}, which this module does not require`,
                            };
                        return { kind: "local", dir, module: local };
                    }
                    const first = spec.split("/")[0];
                    if (!first.includes("."))
                        return {
                            kind: "unresolved",
                            reason: `not in the standard library (${GO_STDLIB_VERSION}) and no analyzed module provides it`,
                        };
                    const required = longestModule([...view.requires.keys()].map((path) => ({ path })), spec);
                    if (required && view.outside.has(required.path))
                        return {
                            kind: "unsupported",
                            reason: `${required.path} is replaced by a directory outside the repository`,
                        };
                    if (view.vendor === "broken")
                        return { kind: "unresolved", reason: "vendor/modules.txt is missing or malformed" };
                    if (view.vendor) {
                        const listed = view.vendor.modules.some((m) => m.packages.includes(spec));
                        return listed
                            ? { kind: "external" }
                            : { kind: "unresolved", reason: "not listed in vendor/modules.txt" };
                    }
                    if (required)
                        return { kind: "external" };
                    return { kind: "unresolved", reason: "no required module provides it (go.mod require)" };
                };
                // -- Edges ------------------------------------------------------------------------------
                const reported = new Set();
                const once = (key, d) => {
                    if (reported.has(key))
                        return;
                    reported.add(key);
                    diag(d);
                };
                const pushEdge = (edge) => {
                    if (edges.length + packageDeps.size >= LIMITS.edges - 1) {
                        if (!limited) {
                            limited = true;
                            partial = true;
                            diag({
                                kind: "limit",
                                message: `the graph reached ${LIMITS.edges} edges; further Go imports were not recorded`,
                            });
                        }
                        return false;
                    }
                    edges.push(edge);
                    return true;
                };
                /** Package name of a directory's non-test files under the given profiles. */
                const packageNameOf = (dir, mask) => {
                    for (const f of goFilesIn(dir).files) {
                        const ff = factsOf(f);
                        if (!ff.isTest && ff.pkg && ff.built.some((b, i) => b && mask[i]))
                            return ff.pkg;
                    }
                    return undefined;
                };
                const byDir = new Map();
                for (const file of request.files) {
                    const dir = dirnameOf(file);
                    const list = byDir.get(dir) ?? [];
                    list.push(file);
                    byDir.set(dir, list);
                }
                for (const [dir, dirFiles] of [...byDir].sort((a, b) => compareStrings(a[0], b[0]))) {
                    const modDir = moduleDirOf(dir);
                    const main = modDir === undefined ? undefined : parseModule(modDir);
                    const view = main?.mod ? viewOf(main) : undefined;
                    const symlinks = goFilesIn(dir).symlinks;
                    const firstListed = [...dirFiles].sort(compareStrings)[0];
                    if (symlinks.length > 0)
                        diag({
                            kind: "unsupported-syntax",
                            path: firstListed,
                            message: `symlinked Go files in ${dir || "."} are part of the package but not analyzed: ${symlinks.map(basenameOf).join(", ")}`,
                        });
                    if (main === undefined) {
                        partial = true;
                        diag({
                            kind: "unresolved",
                            path: firstListed,
                            message: `${dir || "."} is not inside a Go module (no go.mod at or above it in the repository); GOPATH mode is not supported, so its non-standard imports are unsupported`,
                        });
                    }
                    const ignoredDir = dir
                        .split("/")
                        .find((s) => s === "testdata" || s === "vendor" || s.startsWith("_") || s.startsWith("."));
                    const names = new Set();
                    for (const file of [...dirFiles].sort(compareStrings)) {
                        const f = factsOf(file);
                        files.set(file, { path: file, analyzer: ID, language: "go", parsed: f.ok });
                        observe?.({
                            path: file,
                            ...(f.pkg !== undefined && { pkg: f.pkg }),
                            isTest: f.isTest,
                            built: ignoredDir !== undefined && main !== undefined
                                ? profiles.map(() => false)
                                : f.built,
                        });
                        if (!f.readable) {
                            partial = true;
                            diag({ kind: "read-error", path: file, message: "file could not be read" });
                            continue;
                        }
                        if (!f.ok) {
                            partial = true;
                            diag({ kind: "parse-error", path: file, message: f.problem ?? "syntax errors" });
                        }
                        for (const lit of f.literals)
                            literals.push({ analyzer: ID, path: file, line: lit.line, value: lit.value });
                        if (ignoredDir !== undefined && main !== undefined) {
                            diag({
                                kind: "unsupported-syntax",
                                path: file,
                                message: ignoredDir === "vendor"
                                    ? "vendored source is third-party code, not a package of this module; its imports are not analyzed"
                                    : `the go command ignores the ${ignoredDir} directory; its imports are not analyzed`,
                            });
                            continue;
                        }
                        if (f.excluded !== undefined) {
                            // `_`/`.` names and package documentation are never built, under any configuration:
                            // they have no dependencies to miss. Constraint-excluded files may be built elsewhere.
                            if (f.ok && !f.neverBuilt)
                                diag({
                                    kind: "unsupported-syntax",
                                    path: file,
                                    message: `not built: ${f.excluded}; its imports are not analyzed`,
                                });
                            continue;
                        }
                        if (!f.isTest && f.pkg)
                            names.add(f.pkg);
                        const importerPath = main ? packagePath(main, dir) : undefined;
                        const ownPackage = packageNameOf(dir, f.built);
                        const isXTest = f.isTest && f.pkg !== undefined && f.pkg.endsWith("_test") && f.pkg !== ownPackage;
                        const bindings = [];
                        /** Records the name an import declares in this file, for the symbol binder. */
                        const bindImport = (spec, known) => {
                            if (!f.symbols || spec.path === undefined || spec.path === "C")
                                return;
                            const name = spec.name ?? known;
                            bindings.push({
                                path: spec.path,
                                line: spec.line,
                                dot: name === ".",
                                ...(name !== undefined && { name }),
                            });
                        };
                        for (const spec of f.imports) {
                            const kind = f.isTest ? "test" : "runtime";
                            const base = {
                                from: file,
                                specifier: spec.path !== undefined && spec.path.length <= 512
                                    ? spec.path
                                    : `${spec.literal.slice(0, 256)}${spec.literal.length > 256 ? "…" : ""}`,
                                kind,
                                relation: "import",
                                line: spec.line,
                                analyzer: ID,
                            };
                            if (spec.path === undefined) {
                                pushEdge({ ...base, resolution: "unsupported" });
                                diag({
                                    kind: "unsupported-syntax",
                                    path: file,
                                    line: spec.line,
                                    message: `import ${base.specifier}: malformed string literal`,
                                });
                                continue;
                            }
                            if (spec.path === "C" && f.isTest)
                                diag({
                                    kind: "unsupported-syntax",
                                    path: file,
                                    line: spec.line,
                                    message: "use of cgo in a test file is not supported by the go command",
                                });
                            const r = resolveImport(spec.path, main, view);
                            if (r.kind === "external") {
                                bindImport(spec, GO_STDLIB.has(spec.path) ? stdPackageName(spec.path) : undefined);
                                pushEdge({ ...base, resolution: "external" });
                                continue;
                            }
                            if (r.kind === "unsupported" || r.kind === "unresolved") {
                                bindImport(spec, undefined);
                                pushEdge({ ...base, resolution: r.kind });
                                if (r.kind === "unsupported" && main !== undefined)
                                    once(`${file}|${spec.line}`, {
                                        kind: "unsupported-syntax",
                                        path: file,
                                        line: spec.line,
                                        message: `import ${base.specifier}: ${r.reason}`,
                                    });
                                else if (r.kind === "unresolved")
                                    once(`${file}|${spec.line}`, {
                                        kind: "unresolved",
                                        path: file,
                                        line: spec.line,
                                        message: `import ${base.specifier}: ${r.reason}`,
                                    });
                                continue;
                            }
                            // A local package: every file of it built under a profile this file is built under.
                            const { files: candidates, symlinks: targetLinks } = goFilesIn(r.dir);
                            const targetPkg = packageNameOf(r.dir, f.built);
                            bindImport(spec, targetPkg);
                            const ownTests = isXTest && r.dir === dir;
                            const targets = candidates.filter((t) => {
                                const tf = factsOf(t);
                                if (!tf.built.some((b, i) => b && f.built[i]))
                                    return false;
                                if (!tf.isTest)
                                    return tf.pkg === undefined || tf.pkg === targetPkg;
                                return ownTests && tf.pkg === targetPkg;
                            });
                            for (const t of targets) {
                                const tf = factsOf(t);
                                if (!tf.ok && !requested.has(t))
                                    once(`bad|${file}|${t}`, {
                                        kind: "unsupported-syntax",
                                        path: file,
                                        line: spec.line,
                                        message: `imported package file ${t} has syntax errors or invalid build constraints`,
                                    });
                            }
                            if (targetLinks.length > 0)
                                once(`link|${file}|${r.dir}`, {
                                    kind: "unsupported-syntax",
                                    path: file,
                                    line: spec.line,
                                    message: `imported package ${spec.path} has symlinked Go files that are not analyzed: ${targetLinks.map(basenameOf).join(", ")}`,
                                });
                            if (targets.length === 0) {
                                pushEdge({ ...base, resolution: "unresolved" });
                                once(`${file}|${spec.line}`, {
                                    kind: "unresolved",
                                    path: file,
                                    line: spec.line,
                                    message: `import ${spec.path}: ${repo.isDirectory(r.dir) ? `${r.dir} has no Go files built under this file's profiles` : `${r.dir} does not exist`}`,
                                });
                                continue;
                            }
                            const parent = internalParent(spec.path);
                            if (parent !== undefined &&
                                importerPath !== undefined &&
                                !hasPathPrefix(importerPath, parent))
                                once(`internal|${file}|${spec.line}`, {
                                    kind: "unsupported-syntax",
                                    path: file,
                                    line: spec.line,
                                    message: `use of internal package ${spec.path} is not allowed from ${importerPath} (the go command rejects it); the edge is recorded`,
                                });
                            for (const to of targets)
                                if (!pushEdge({ ...base, to, resolution: "resolved" }))
                                    break;
                        }
                        if (f.symbols) {
                            if (f.symbols.limited)
                                diag({
                                    kind: "limit",
                                    path: file,
                                    message: `symbol facts of ${file} are incomplete: ${f.symbols.limited}`,
                                });
                            for (const fact of bindGoSymbols(file, f.isTest ? "test" : "runtime", f.symbols, bindings)) {
                                if (symbols.length >= LIMITS.symbols) {
                                    if (!symbolsLimited) {
                                        symbolsLimited = true;
                                        partial = true;
                                        diag({
                                            kind: "limit",
                                            message: `the graph reached ${LIMITS.symbols} symbol facts; further Go symbol uses were not recorded`,
                                        });
                                    }
                                    break;
                                }
                                symbols.push(fact);
                            }
                        }
                    }
                    if (names.size > 1)
                        diag({
                            kind: "unsupported-syntax",
                            path: firstListed,
                            message: `${dir || "."} declares more than one package (${[...names].sort(compareStrings).join(", ")}); the go command refuses to build it`,
                        });
                }
                for (const { main, ws } of outsideWorkspace.values())
                    if (!replacementDirs.has(main.dir))
                        diag({
                            kind: "unresolved",
                            path: main.gomod,
                            message: `module ${main.mod?.module} is inside the workspace ${ws.file} but not in its use directives (the go command refuses to build it there); analyzed on its own`,
                        });
                for (const e of packageDeps.values())
                    pushEdge(e);
                const fileList = [...files.values()].sort((a, b) => compareStrings(a.path, b.path));
                return {
                    schema: GRAPH_SCHEMA,
                    analyzers: [
                        {
                            id: ID,
                            language: "go",
                            version: `tree-sitter-go (abi ${abi ?? "unknown"}); profiles ${profiles.map(profileName).join(", ")}; go1.${minor} build tags; standard library ${GO_STDLIB_VERSION}`,
                            status: partial || fileList.some((f) => !f.parsed) ? "partial" : "complete",
                            ...(request.symbols && { facts: ["symbols"] }),
                        },
                    ],
                    files: fileList,
                    edges,
                    diagnostics,
                    ...(literals.length > 0 && { literals }),
                    ...(symbols.length > 0 && { symbols }),
                };
            }
        },
    };
}
