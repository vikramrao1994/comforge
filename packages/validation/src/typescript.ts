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
import {
  type Analyzer,
  type AnalyzerOptions,
  type AnalyzerRequest,
  AnalyzerUnavailable,
  importOptional,
} from "./analyzers.ts";
import {
  type DependencyGraph,
  GRAPH_SCHEMA,
  type GraphAnnotation,
  type GraphDiagnostic,
  type GraphEdge,
  type GraphFile,
  type GraphLiteral,
} from "./graph.ts";
import { dirnameOf, isSafeRelativePath, joinRelative } from "./paths.ts";
import type { Repository } from "./repository.ts";

const ID = "typescript";
const PEER = "ts-morph";

// Minimal structural view of the ts-morph API this analyzer uses. Declared here instead of
// imported so the optional peer is never a static (type or value) dependency of the package.
interface TsNode {
  getKind(): number;
  getText(): string;
  getStartLineNumber(): number;
  getParent(): TsNode | undefined;
  getLeadingCommentRanges(): { getText(): string }[];
}
interface TsCall extends TsNode {
  getExpression(): TsNode;
  getArguments(): TsNode[];
}
interface TsNamed extends TsNode {
  getName(): string;
  isTypeOnly(): boolean;
}
interface TsImportDeclaration extends TsNode {
  isTypeOnly(): boolean;
  getNamedImports(): TsNamed[];
  getDefaultImport(): TsNode | undefined;
  getNamespaceImport(): TsNode | undefined;
  getModuleSpecifierValue(): string;
}
interface TsExportDeclaration extends TsNode {
  isTypeOnly(): boolean;
  getModuleSpecifierValue(): string | undefined;
}
interface TsSourceFile extends TsNode {
  getImportDeclarations(): TsImportDeclaration[];
  getExportDeclarations(): TsExportDeclaration[];
  getDescendantsOfKind(kind: number): TsNode[];
  compilerNode: { parseDiagnostics?: readonly unknown[] };
}
interface TsProject {
  createSourceFile(path: string, text: string, options: { overwrite: boolean }): TsSourceFile;
  removeSourceFile(file: TsSourceFile): boolean;
}
interface TsMorph {
  Project: new (options: object) => TsProject;
  SyntaxKind: Record<string, number>;
  ts: { version: string };
  Node: {
    isStringLiteral(n: TsNode): n is TsNode & { getLiteralValue(): string };
    isNoSubstitutionTemplateLiteral(n: TsNode): n is TsNode & { getLiteralValue(): string };
    isIdentifier(n: TsNode): boolean;
    isImportDeclaration(n: TsNode | undefined): boolean;
    isExportDeclaration(n: TsNode | undefined): boolean;
  };
}

function kindOf(m: TsMorph, name: string): number {
  const k = m.SyntaxKind[name];
  if (typeof k !== "number") throw new AnalyzerUnavailable(ID, `${PEER} has no SyntaxKind.${name}`);
  return k;
}

async function loadTsMorph(): Promise<TsMorph> {
  let mod: unknown;
  try {
    mod = await importOptional(PEER);
  } catch {
    throw new AnalyzerUnavailable(
      ID,
      `the TypeScript analyzer needs the optional peer "${PEER}" (install ts-morph@^28)`,
    );
  }
  const m = mod as Partial<TsMorph>;
  if (typeof m.Project !== "function" || !m.SyntaxKind || !m.Node) {
    throw new AnalyzerUnavailable(ID, `"${PEER}" does not expose the expected API`);
  }
  return m as TsMorph;
}

// ---------------------------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------------------------

interface Alias {
  readonly prefix: string;
  readonly target: string;
  /** Exact-match alias (a tsconfig path without `*`). */
  readonly exact: boolean;
}

export interface Resolver {
  resolve(
    fromFile: string,
    specifier: string,
  ): { resolution: GraphEdge["resolution"]; to?: string };
}

/** JSON with comments and trailing commas (tsconfig), parsed without evaluating anything. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inString) {
      out += c;
      if (c === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function tsconfigAliases(
  repo: Repository,
  tsconfig: string,
  diagnostics: GraphDiagnostic[],
): Alias[] {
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
  let config: { compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
  try {
    config = parseJsonc(text) as typeof config;
  } catch (error) {
    diagnostics.push({
      analyzer: ID,
      kind: "parse-error",
      path: tsconfig,
      message: `tsconfig is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    });
    return [];
  }
  const base =
    joinRelative(
      dirnameOf(tsconfig),
      typeof config.compilerOptions?.baseUrl === "string" ? config.compilerOptions.baseUrl : ".",
    ) ?? "";
  const paths = config.compilerOptions?.paths;
  if (!paths || typeof paths !== "object") return [];
  const aliases: Alias[] = [];
  for (const [key, targets] of Object.entries(paths as Record<string, unknown>)) {
    const first = Array.isArray(targets) ? targets.find((t) => typeof t === "string") : undefined;
    if (typeof first !== "string") continue;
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
    if (target === undefined) continue;
    aliases.push({
      prefix: wildcard ? key.slice(0, -1) : key,
      target: wildcard ? (target === "" ? "" : `${target}/`) : target,
      exact: !wildcard,
    });
  }
  return aliases;
}

/** Workspace packages: name → exports subpath → project-relative file. */
function workspacePackages(
  repo: Repository,
  diagnostics: GraphDiagnostic[],
): Map<string, Map<string, string>> {
  const packages = new Map<string, Map<string, string>>();
  const text = repo.readText("package.json");
  if (text === undefined) return packages;
  let root: { workspaces?: unknown };
  try {
    root = JSON.parse(text) as typeof root;
  } catch {
    return packages;
  }
  const list = Array.isArray(root.workspaces)
    ? root.workspaces
    : ((root.workspaces as { packages?: unknown } | undefined)?.packages ?? []);
  const dirs: string[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (typeof entry !== "string") continue;
    const clean = entry.replace(/^\.\//, "").replace(/\/$/, "");
    if (clean.endsWith("/*")) {
      const parent = clean.slice(0, -2);
      if (!isSafeRelativePath(parent)) continue;
      for (const child of repo.list(parent))
        if (child.directory) dirs.push(`${parent}/${child.name}`);
    } else if (isSafeRelativePath(clean) && !clean.includes("*")) {
      dirs.push(clean);
    } else {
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
    if (manifestText === undefined) continue;
    try {
      const manifest = JSON.parse(manifestText) as { name?: unknown; exports?: unknown };
      if (typeof manifest.name !== "string" || !manifest.exports) continue;
      const map =
        typeof manifest.exports === "string" ? { ".": manifest.exports } : manifest.exports;
      const entries = new Map<string, string>();
      for (const [subpath, target] of Object.entries(map as Record<string, unknown>)) {
        const file =
          typeof target === "string"
            ? target
            : target && typeof target === "object"
              ? ((target as Record<string, unknown>).import ??
                (target as Record<string, unknown>).default)
              : undefined;
        if (typeof file !== "string") continue;
        const rel = joinRelative(dir, file);
        if (rel) entries.set(subpath, rel);
      }
      packages.set(manifest.name, entries);
    } catch {
      // not a package
    }
  }
  return packages;
}

const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};

export function createResolver(
  repo: Repository,
  options: AnalyzerOptions["typescript"],
  diagnostics: GraphDiagnostic[],
): Resolver {
  const aliases: Alias[] = [
    ...options.aliases.map((a) => ({ prefix: a.prefix, target: a.target, exact: false })),
    ...(options.tsconfig ? tsconfigAliases(repo, options.tsconfig, diagnostics) : []),
  ].sort((a, b) => b.prefix.length - a.prefix.length);
  const workspaces = options.workspaces
    ? workspacePackages(repo, diagnostics)
    : new Map<string, Map<string, string>>();
  const isFile = (p: string): boolean => repo.size(p) !== undefined;

  const fromBase = (base: string): string | undefined => {
    const ext = options.extensions.find((e) => base.endsWith(e));
    if (ext && isFile(base)) return base;
    if (options.rewriteJsExtensions) {
      for (const [js, tsExts] of Object.entries(JS_TO_TS)) {
        if (!base.endsWith(js)) continue;
        for (const t of tsExts) {
          const candidate = base.slice(0, -js.length) + t;
          if (isFile(candidate)) return candidate;
        }
      }
    }
    for (const e of options.extensions) if (isFile(`${base}${e}`)) return `${base}${e}`;
    for (const e of options.extensions) if (isFile(`${base}/index${e}`)) return `${base}/index${e}`;
    // A non-source file named exactly (a stylesheet, JSON, an asset) is still a resolved edge.
    if (/\.[A-Za-z0-9]+$/.test(base) && isFile(base)) return base;
    return undefined;
  };

  return {
    resolve(fromFile, specifier) {
      let base: string | undefined;
      let local = false;
      if (
        specifier.startsWith("./") ||
        specifier.startsWith("../") ||
        specifier === "." ||
        specifier === ".."
      ) {
        base = joinRelative(dirnameOf(fromFile), specifier);
        local = true;
      } else {
        const alias = aliases.find((a) =>
          a.exact ? specifier === a.prefix : specifier.startsWith(a.prefix),
        );
        if (alias) {
          base = alias.exact
            ? alias.target
            : joinRelative("", alias.target + specifier.slice(alias.prefix.length));
          local = true;
        } else {
          for (const [name, entries] of workspaces) {
            if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
            const sub = specifier === name ? "." : `.${specifier.slice(name.length)}`;
            const target = entries.get(sub);
            if (target && isFile(target)) return { resolution: "resolved", to: target };
            return { resolution: "unresolved" };
          }
        }
      }
      if (!local) return { resolution: "external" };
      if (base === undefined || base === "") return { resolution: "unresolved" };
      const to = fromBase(base);
      return to ? { resolution: "resolved", to } : { resolution: "unresolved" };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------------------------

interface RawSpecifier {
  specifier: string | undefined;
  kind: GraphEdge["kind"];
  relation: GraphEdge["relation"];
  line: number;
  names?: string[];
}

const WEBPACK_IGNORE = /webpackIgnore\s*:\s*true/;

function destructuredNames(call: TsNode, kinds: Record<string, number>): string[] | undefined {
  let node = call.getParent();
  if (node && node.getKind() === kinds.AwaitExpression) node = node.getParent();
  if (!node || node.getKind() !== kinds.VariableDeclaration) return undefined;
  const nameNode = (node as TsNode & { getNameNode(): TsNode }).getNameNode();
  if (nameNode.getKind() !== kinds.ObjectBindingPattern) return undefined;
  const elements = (
    nameNode as TsNode & {
      getElements(): (TsNode & { getPropertyNameNode(): TsNode | undefined; getName(): string })[];
    }
  ).getElements();
  return elements.map((e) => e.getPropertyNameNode()?.getText() ?? e.getName());
}

function extract(m: TsMorph, file: TsSourceFile, kinds: Record<string, number>): RawSpecifier[] {
  const out: RawSpecifier[] = [];
  for (const decl of file.getImportDeclarations()) {
    const named = decl.getNamedImports();
    const hasDefaultOrNamespace = Boolean(decl.getDefaultImport() || decl.getNamespaceImport());
    const everyNamedTypeOnly =
      !hasDefaultOrNamespace && named.length > 0 && named.every((n) => n.isTypeOnly());
    const names = named.map((n) => n.getName());
    if (decl.getDefaultImport()) names.unshift("default");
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
    if (!specifier) continue; // a local `export { x }` is not a module dependency
    out.push({
      specifier,
      kind: decl.isTypeOnly() ? "type" : "runtime",
      relation: "reexport",
      line: decl.getStartLineNumber(),
    });
  }
  for (const node of file.getDescendantsOfKind(kinds.CallExpression)) {
    const call = node as TsCall;
    const expression = call.getExpression();
    const isImport = expression.getKind() === kinds.ImportKeyword;
    const isRequire =
      !isImport && m.Node.isIdentifier(expression) && expression.getText() === "require";
    if (!isImport && !isRequire) continue;
    const [first] = call.getArguments();
    const names = destructuredNames(call, kinds);
    // A string literal, or an identifier bound to one by a local `const` (one hop, as bundler
    // directives use it: `const name = "sharp"; import(name)`). Anything else is unsupported.
    const specifier =
      first && m.Node.isStringLiteral(first)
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
function resolveLocalConst(
  m: TsMorph,
  file: TsSourceFile,
  name: string,
  kinds: Record<string, number>,
): string | undefined {
  const seen = new Set<string>();
  let current = name;
  for (let hop = 0; hop < 5 && !seen.has(current); hop++) {
    seen.add(current);
    const decl = file
      .getDescendantsOfKind(kinds.VariableDeclaration as number)
      .find((d) => (d as TsNode & { getName(): string }).getName() === current) as
      | (TsNode & { getInitializer(): TsNode | undefined })
      | undefined;
    const init = decl?.getInitializer();
    if (!init) return undefined;
    if (m.Node.isStringLiteral(init)) return init.getLiteralValue();
    if (!m.Node.isIdentifier(init)) return undefined;
    current = init.getText();
  }
  return undefined;
}

/** `import(/* webpackIgnore: true *\/ x)` calls, with the specifier when statically known. */
function bundlerIgnoreImports(
  m: TsMorph,
  path: string,
  file: TsSourceFile,
  kinds: Record<string, number>,
): GraphAnnotation[] {
  const found: GraphAnnotation[] = [];
  for (const node of file.getDescendantsOfKind(kinds.CallExpression)) {
    const call = node as TsCall;
    if (call.getExpression().getKind() !== kinds.ImportKeyword) continue;
    const [first] = call.getArguments();
    const ranges = [...(first?.getLeadingCommentRanges() ?? []), ...call.getLeadingCommentRanges()];
    const directive =
      ranges.some((r) => WEBPACK_IGNORE.test(r.getText())) || WEBPACK_IGNORE.test(call.getText());
    if (!directive) continue;
    const line = call.getStartLineNumber();
    if (first && m.Node.isStringLiteral(first)) {
      found.push({
        analyzer: ID,
        path,
        line,
        kind: "bundler-ignore-import",
        specifier: first.getLiteralValue(),
      });
    } else if (first && m.Node.isIdentifier(first)) {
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
    } else {
      found.push({ analyzer: ID, path, line, kind: "bundler-ignore-import" });
    }
  }
  return found;
}

function literalsOf(
  m: TsMorph,
  path: string,
  file: TsSourceFile,
  prefixes: readonly string[],
  kinds: Record<string, number>,
): GraphLiteral[] {
  const out: GraphLiteral[] = [];
  const keep = (value: string, line: number): void => {
    if (value.length <= 4096 && prefixes.some((p) => value.startsWith(p)))
      out.push({ analyzer: ID, path, line, value });
  };
  for (const node of file.getDescendantsOfKind(kinds.StringLiteral)) {
    const parent = node.getParent();
    if (m.Node.isImportDeclaration(parent) || m.Node.isExportDeclaration(parent)) continue;
    if (m.Node.isStringLiteral(node)) keep(node.getLiteralValue(), node.getStartLineNumber());
  }
  for (const node of file.getDescendantsOfKind(kinds.NoSubstitutionTemplateLiteral)) {
    if (m.Node.isNoSubstitutionTemplateLiteral(node))
      keep(node.getLiteralValue(), node.getStartLineNumber());
  }
  for (const node of file.getDescendantsOfKind(kinds.TemplateExpression)) {
    const head = (node as TsNode & { getHead(): { getLiteralText(): string } }).getHead();
    keep(head.getLiteralText(), node.getStartLineNumber());
  }
  return out;
}

export async function createTypeScriptAnalyzer(
  options: AnalyzerOptions["typescript"],
): Promise<Analyzer> {
  const m = await loadTsMorph();
  const kinds: Record<string, number> = {};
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
    async analyze(request: AnalyzerRequest): Promise<DependencyGraph> {
      const diagnostics: GraphDiagnostic[] = [];
      const resolver = createResolver(request.repo, options, diagnostics);
      const project = new m.Project({
        useInMemoryFileSystem: true,
        skipAddingFilesFromTsConfig: true,
        skipFileDependencyResolution: true,
        compilerOptions: { allowJs: true },
      });
      const files: GraphFile[] = [];
      const edges: GraphEdge[] = [];
      const literals: GraphLiteral[] = [];
      const annotations: GraphAnnotation[] = [];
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
        let source: TsSourceFile;
        try {
          source = project.createSourceFile(`/${path}`, text, { overwrite: true });
        } catch (error) {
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
        if (
          request.literalPrefixes &&
          request.literalPrefixes.length > 0 &&
          request.literalPrefixes.some((p) => text.includes(p))
        )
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
