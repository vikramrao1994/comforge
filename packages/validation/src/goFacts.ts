/**
 * Pure Go facts for the Go analyzer: build constraints, import path checks, string literal
 * decoding, and the `go.mod`, `go.work` and `vendor/modules.txt` formats. No I/O and no parser:
 * every function takes text and returns data, so each rule is tested on its own.
 *
 * Each rule follows the official Go toolchain (`go/build`, `go/build/constraint` and
 * `golang.org/x/mod`) as of the release named in `goStdlib.ts`; where Go is stricter or looser,
 * the difference is stated where it is implemented.
 */

// ---------------------------------------------------------------------------------------------
// Target profiles and build constraints
// ---------------------------------------------------------------------------------------------

/** One build configuration the analyzer evaluates: what `GOOS`, `GOARCH`, cgo and tags select. */
export interface GoProfile {
  readonly goos: string;
  readonly goarch: string;
  readonly cgo: boolean;
  readonly tags: readonly string[];
}

/** `internal/syslist.KnownOS` (Go 1.27). */
export const KNOWN_OS: ReadonlySet<string> = new Set([
  "aix",
  "android",
  "darwin",
  "dragonfly",
  "freebsd",
  "hurd",
  "illumos",
  "ios",
  "js",
  "linux",
  "nacl",
  "netbsd",
  "openbsd",
  "plan9",
  "solaris",
  "wasip1",
  "windows",
  "zos",
]);

/** `internal/syslist.UnixOS` (Go 1.27): the systems the `unix` tag selects. */
export const UNIX_OS: ReadonlySet<string> = new Set([
  "aix",
  "android",
  "darwin",
  "dragonfly",
  "freebsd",
  "hurd",
  "illumos",
  "ios",
  "linux",
  "netbsd",
  "openbsd",
  "solaris",
]);

/** `internal/syslist.KnownArch` (Go 1.27). */
export const KNOWN_ARCH: ReadonlySet<string> = new Set([
  "386",
  "amd64",
  "amd64p32",
  "arm",
  "armbe",
  "arm64",
  "arm64be",
  "loong64",
  "mips",
  "mipsle",
  "mips64",
  "mips64le",
  "mips64p32",
  "mips64p32le",
  "ppc",
  "ppc64",
  "ppc64le",
  "riscv",
  "riscv64",
  "s390",
  "s390x",
  "sparc",
  "sparc64",
  "wasm",
]);

export const profileName = (p: GoProfile): string =>
  `${p.goos}/${p.goarch}${p.cgo ? "+cgo" : ""}${p.tags.length > 0 ? `[${p.tags.join(",")}]` : ""}`;

/**
 * `go/build.Context.matchTag` for one profile: the gc compiler, release tags `go1.1`…`go1.N`,
 * the OS aliases (android ⇒ linux, illumos ⇒ solaris, ios ⇒ darwin) and `unix`. Tool tags
 * (`goexperiment.*`, `amd64.v2`) are set only when a profile lists them in `tags`.
 */
export function matchTag(tag: string, profile: GoProfile, goMinor: number): boolean {
  if (tag === "cgo") return profile.cgo;
  if (tag === profile.goos || tag === profile.goarch || tag === "gc") return true;
  if (profile.goos === "android" && tag === "linux") return true;
  if (profile.goos === "illumos" && tag === "solaris") return true;
  if (profile.goos === "ios" && tag === "darwin") return true;
  if (tag === "unix" && UNIX_OS.has(profile.goos)) return true;
  const release = /^go1\.(\d+)$/.exec(tag);
  if (release) return Number(release[1]) >= 1 && Number(release[1]) <= goMinor;
  const name = tag === "boringcrypto" ? "goexperiment.boringcrypto" : tag;
  return profile.tags.includes(name);
}

/** `go/build.Context.goodOSArchFile`: the `_GOOS`, `_GOARCH`, `_GOOS_GOARCH` file name rules. */
export function goodOSArchFile(name: string, profile: GoProfile, goMinor: number): boolean {
  let base = name;
  const dot = base.indexOf(".");
  if (dot >= 0) base = base.slice(0, dot);
  const underscore = base.indexOf("_");
  if (underscore < 0) return true;
  const parts = base.slice(underscore).split("_");
  if (parts.length > 0 && parts[parts.length - 1] === "test") parts.pop();
  const n = parts.length;
  const last = parts[n - 1] ?? "";
  const previous = parts[n - 2] ?? "";
  if (n >= 2 && KNOWN_OS.has(previous) && KNOWN_ARCH.has(last))
    return matchTag(previous, profile, goMinor) && matchTag(last, profile, goMinor);
  if (n >= 1 && (KNOWN_OS.has(last) || KNOWN_ARCH.has(last)))
    return matchTag(last, profile, goMinor);
  return true;
}

export type Constraint =
  | { readonly op: "tag"; readonly tag: string }
  | { readonly op: "not"; readonly x: Constraint }
  | { readonly op: "and" | "or"; readonly x: Constraint; readonly y: Constraint };

export function evalConstraint(c: Constraint, matches: (tag: string) => boolean): boolean {
  switch (c.op) {
    case "tag":
      return matches(c.tag);
    case "not":
      return !evalConstraint(c.x, matches);
    case "and":
      return evalConstraint(c.x, matches) && evalConstraint(c.y, matches);
    case "or":
      return evalConstraint(c.x, matches) || evalConstraint(c.y, matches);
  }
}

const TAG = /^[\p{L}\p{N}_.]+$/u;
const MAX_CONSTRAINT_SIZE = 1000;

export class ConstraintError extends Error {}

/** Parses a `//go:build` expression (`go/build/constraint.parseExpr`), bounded like Go's. */
export function parseGoBuildExpr(text: string): Constraint {
  const tokens = text.match(/&&|\|\||[!()]|[^\s!()&|]+|[&|]/g) ?? [];
  let pos = 0;
  let size = 0;
  const peek = (): string | undefined => tokens[pos];
  const next = (): string | undefined => tokens[pos++];
  const or = (): Constraint => {
    let x = and();
    while (peek() === "||") {
      next();
      x = { op: "or", x, y: and() };
    }
    return x;
  };
  const and = (): Constraint => {
    let x = not();
    while (peek() === "&&") {
      next();
      x = { op: "and", x, y: not() };
    }
    return x;
  };
  const not = (): Constraint => {
    if (++size > MAX_CONSTRAINT_SIZE) throw new ConstraintError("build expression too large");
    if (peek() === "!") {
      next();
      if (peek() === "!") throw new ConstraintError("double negation not allowed");
      return { op: "not", x: atom() };
    }
    return atom();
  };
  const atom = (): Constraint => {
    const t = next();
    if (t === "(") {
      const x = or();
      if (next() !== ")") throw new ConstraintError("missing close paren");
      return x;
    }
    if (t === undefined) throw new ConstraintError("unexpected end of expression");
    if (!TAG.test(t)) throw new ConstraintError(`invalid syntax at ${t}`);
    return { op: "tag", tag: t };
  };
  const x = or();
  if (pos !== tokens.length) throw new ConstraintError(`unexpected token ${tokens[pos]}`);
  return x;
}

/** Parses a `// +build` line's expression (`parsePlusBuildExpr`): invalid terms become `ignore`. */
export function parsePlusBuildExpr(text: string): Constraint {
  let x: Constraint | undefined;
  let size = 0;
  for (const clause of text.split(/\s+/).filter(Boolean)) {
    let y: Constraint | undefined;
    for (let lit of clause.split(",")) {
      if (++size > 100) throw new ConstraintError("build expression too large");
      let z: Constraint;
      if (lit.startsWith("!!") || lit === "!") z = { op: "tag", tag: "ignore" };
      else {
        const neg = lit.startsWith("!");
        if (neg) lit = lit.slice(1);
        z = { op: "tag", tag: TAG.test(lit) ? lit : "ignore" };
        if (neg) z = { op: "not", x: z };
      }
      y = y ? { op: "and", x: y, y: z } : z;
    }
    if (y) x = x ? { op: "or", x, y } : y;
  }
  return x ?? { op: "tag", tag: "ignore" };
}

/** `isGoBuildComment`: `//go:build` followed by space or the end of the line. */
const isGoBuildLine = (line: string): boolean =>
  line.startsWith("//go:build") &&
  (line.length === "//go:build".length || /^\s/.test(line.slice("//go:build".length)));

export interface FileHeader {
  /** The `//go:build` expression, when the header has one. */
  readonly goBuild?: string;
  /** `// +build` expressions in the header (each line is ANDed); unused when `goBuild` is set. */
  readonly plusBuild: readonly string[];
}

/**
 * `go/build.parseFileHeader`: the leading run of `//` comments and blank lines. A `//go:build`
 * line counts anywhere in it; `// +build` lines only before the last blank line that precedes
 * the first non-comment line. Throws on two `//go:build` lines, as Go does.
 */
export function parseFileHeader(content: string): FileHeader {
  let end = 0;
  let offset = 0;
  let ended = false;
  let inSlashStar = false;
  let goBuild: string | undefined;
  lines: while (offset < content.length) {
    const nl = content.indexOf("\n", offset);
    const raw = nl >= 0 ? content.slice(offset, nl) : content.slice(offset);
    offset = nl >= 0 ? nl + 1 : content.length;
    let line = raw.trim();
    if (line.length === 0 && !ended) {
      end = offset;
      continue;
    }
    if (!line.startsWith("//")) ended = true;
    if (!inSlashStar && isGoBuildLine(line)) {
      if (goBuild !== undefined) throw new ConstraintError("multiple //go:build comments");
      goBuild = line;
    }
    while (line.length > 0) {
      if (inSlashStar) {
        const close = line.indexOf("*/");
        if (close < 0) continue lines;
        inSlashStar = false;
        line = line.slice(close + 2).trim();
        continue;
      }
      if (line.startsWith("//")) continue lines;
      if (line.startsWith("/*")) {
        inSlashStar = true;
        line = line.slice(2).trim();
        continue;
      }
      break lines;
    }
  }
  const plusBuild: string[] = [];
  for (const raw of content.slice(0, end).split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("//") || !line.includes("+build")) continue;
    const body = line.slice(2).trim();
    if (!body.startsWith("+build")) continue;
    const rest = body.slice("+build".length);
    if (rest.length > 0 && !/^\s/.test(rest)) continue;
    plusBuild.push(rest.trim());
  }
  return {
    ...(goBuild !== undefined && { goBuild: goBuild.slice("//go:build".length).trim() }),
    plusBuild,
  };
}

/** Whether a header's constraints select a profile (`go/build.Context.shouldBuild`). */
export function headerMatches(header: FileHeader, matches: (tag: string) => boolean): boolean {
  if (header.goBuild !== undefined)
    return evalConstraint(parseGoBuildExpr(header.goBuild), matches);
  return header.plusBuild.every((expr) => evalConstraint(parsePlusBuildExpr(expr), matches));
}

// ---------------------------------------------------------------------------------------------
// Import paths and string literals
// ---------------------------------------------------------------------------------------------

const BAD_WINDOWS_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`]),
]);

/**
 * Why `path` is not a valid import path (`golang.org/x/mod/module.CheckImportPath`), or
 * `undefined`. Relative (`./x`) and absolute paths are refused: module mode does not allow them.
 */
export function importPathProblem(path: string): string | undefined {
  if (path === "") return "empty import path";
  if (path.length > 1024) return "import path is longer than 1024 characters";
  if (path.startsWith("/") || path.endsWith("/")) return "leading or trailing slash";
  if (path.startsWith("./") || path.startsWith("../") || path === "." || path === "..")
    return "relative import paths are not supported in module mode";
  for (const elem of path.split("/")) {
    if (elem === "") return "empty path element";
    if (/^\.+$/.test(elem)) return `invalid path element "${elem}"`;
    if (elem.endsWith(".")) return "trailing dot in path element";
    if (!/^[A-Za-z0-9._~+-]+$/.test(elem)) return "invalid character in path element";
    const short = elem.split(".")[0]?.toLowerCase() ?? "";
    if (BAD_WINDOWS_NAMES.has(short)) return `"${short}" is not allowed as a path element`;
  }
  return undefined;
}

/** Decodes a Go interpreted string literal's body (between the quotes); undefined if invalid. */
export function decodeInterpreted(body: string): string | undefined {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string;
    if (c === '"' || c === "\n") return undefined;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = body[++i];
    const simple: Record<string, string> = {
      a: "\x07",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
      v: "\v",
      "\\": "\\",
      '"': '"',
    };
    if (e !== undefined && simple[e] !== undefined) {
      out += simple[e];
      continue;
    }
    const hex = (n: number): number | undefined => {
      const digits = body.slice(i + 1, i + 1 + n);
      if (!new RegExp(`^[0-9A-Fa-f]{${n}}$`).test(digits)) return undefined;
      i += n;
      return Number.parseInt(digits, 16);
    };
    let code: number | undefined;
    if (e === "x") code = hex(2);
    else if (e === "u") code = hex(4);
    else if (e === "U") code = hex(8);
    else if (e !== undefined && /[0-7]/.test(e)) {
      const digits = body.slice(i, i + 3);
      if (!/^[0-7]{3}$/.test(digits)) return undefined;
      code = Number.parseInt(digits, 8);
      i += 2;
      if (code > 255) return undefined;
    }
    if (code === undefined) return undefined;
    if (e === "x" || /[0-7]/.test(e as string)) {
      // A byte escape; import paths are UTF-8, so only ASCII bytes are representable here.
      if (code > 0x7f) return undefined;
      out += String.fromCharCode(code);
    } else {
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
      out += String.fromCodePoint(code);
    }
  }
  return out;
}

/** A Go string literal's value: interpreted (`"…"`) or raw (`` `…` ``, carriage returns dropped). */
export function decodeStringLiteral(literal: string): string | undefined {
  if (literal.length >= 2 && literal.startsWith("`") && literal.endsWith("`"))
    return literal.slice(1, -1).replace(/\r/g, "");
  if (literal.length >= 2 && literal.startsWith('"') && literal.endsWith('"'))
    return decodeInterpreted(literal.slice(1, -1));
  return undefined;
}

/**
 * `go/build`'s internal-package rule: the directory prefix above the last `internal` element,
 * which an importer's path must be within; undefined when the path has no `internal` element.
 */
export function internalParent(path: string): string | undefined {
  if (path.endsWith("/internal")) return path.slice(0, -"/internal".length);
  const i = path.lastIndexOf("/internal/");
  if (i >= 0) return path.slice(0, i);
  if (path === "internal" || path.startsWith("internal/")) return "";
  return undefined;
}

export const hasPathPrefix = (path: string, prefix: string): boolean =>
  prefix === "" || path === prefix || path.startsWith(`${prefix}/`);

// ---------------------------------------------------------------------------------------------
// go.mod / go.work
// ---------------------------------------------------------------------------------------------

export class ModFileError extends Error {
  readonly line: number;
  constructor(line: number, message: string) {
    super(message);
    this.line = line;
  }
}

interface Statement {
  readonly verb: string;
  readonly args: readonly string[];
  readonly line: number;
  readonly comment: string;
}

/** Tokenizes the `golang.org/x/mod/modfile` syntax into statements, expanding `verb ( … )` blocks. */
export function parseStatements(text: string): Statement[] {
  interface Line {
    tokens: string[];
    line: number;
    comment: string;
  }
  const lines: Line[] = [];
  let current: Line = { tokens: [], line: 1, comment: "" };
  let lineNo = 1;
  let i = 0;
  const flush = (): void => {
    if (current.tokens.length > 0) lines.push(current);
    current = { tokens: [], line: lineNo, comment: "" };
  };
  while (i < text.length) {
    const c = text[i] as string;
    if (c === "\n") {
      lineNo++;
      i++;
      flush();
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "﻿") {
      i++;
      continue;
    }
    if (text.startsWith("//", i)) {
      const nl = text.indexOf("\n", i);
      const comment = text.slice(i + 2, nl < 0 ? text.length : nl).trim();
      current.comment = current.comment ? `${current.comment} ${comment}` : comment;
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (c === "(" || c === ")") {
      current.tokens.push(c);
      i++;
      continue;
    }
    if (text.startsWith("=>", i)) {
      current.tokens.push("=>");
      i += 2;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      if (text[j] !== '"') throw new ModFileError(lineNo, "unterminated quoted string");
      const value = decodeInterpreted(text.slice(i + 1, j));
      if (value === undefined) throw new ModFileError(lineNo, "invalid quoted string");
      current.tokens.push(value);
      i = j + 1;
      continue;
    }
    if (c === "`") {
      const j = text.indexOf("`", i + 1);
      if (j < 0 || text.slice(i + 1, j).includes("\n"))
        throw new ModFileError(lineNo, "unterminated raw string");
      current.tokens.push(text.slice(i + 1, j));
      i = j + 1;
      continue;
    }
    let j = i;
    while (
      j < text.length &&
      !/[\s()"`]/.test(text[j] as string) &&
      !text.startsWith("//", j) &&
      !text.startsWith("=>", j)
    )
      j++;
    current.tokens.push(text.slice(i, j));
    i = j;
  }
  flush();

  const statements: Statement[] = [];
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k] as Line;
    const [verb, ...rest] = l.tokens;
    if (verb === undefined) continue;
    if (verb === "(" || verb === ")") throw new ModFileError(l.line, `unexpected "${verb}"`);
    if (rest.length === 1 && rest[0] === "(") {
      let closed = false;
      for (k++; k < lines.length; k++) {
        const inner = lines[k] as Line;
        if (inner.tokens.length === 1 && inner.tokens[0] === ")") {
          closed = true;
          break;
        }
        if (inner.tokens.includes("(") || inner.tokens.includes(")"))
          throw new ModFileError(inner.line, "unexpected parenthesis in block");
        statements.push({ verb, args: inner.tokens, line: inner.line, comment: inner.comment });
      }
      if (!closed) throw new ModFileError(l.line, `unclosed ${verb} block`);
      continue;
    }
    if (rest.includes("(") || rest.includes(")"))
      throw new ModFileError(l.line, "unexpected parenthesis");
    statements.push({ verb, args: rest, line: l.line, comment: l.comment });
  }
  return statements;
}

export interface Replacement {
  readonly path: string;
  /** Only this version is replaced; every version when absent. */
  readonly version?: string;
  /** A directory (relative to the file's directory), or a module path for a remote replacement. */
  readonly target: string;
  readonly targetVersion?: string;
  readonly local: boolean;
  readonly line: number;
}

export interface GoMod {
  readonly module?: string;
  readonly go?: string;
  readonly requires: ReadonlyMap<string, string>;
  readonly replaces: readonly Replacement[];
  /** Directives this analyzer does not know; reported, not fatal. */
  readonly unknown: readonly string[];
}

export interface GoWork {
  readonly go?: string;
  readonly uses: readonly string[];
  readonly replaces: readonly Replacement[];
  readonly unknown: readonly string[];
}

/** `modfile.IsDirectoryPath`: a replacement target that is a file system path. */
export const isDirectoryPath = (p: string): boolean =>
  p === "." ||
  p === ".." ||
  p.startsWith("./") ||
  p.startsWith("../") ||
  p.startsWith(".\\") ||
  p.startsWith("..\\") ||
  p.startsWith("/") ||
  /^[A-Za-z]:[\\/]/.test(p);

function parseReplace(s: Statement): Replacement {
  const arrow = s.args.indexOf("=>");
  const left = s.args.slice(0, arrow);
  const right = s.args.slice(arrow + 1);
  if (arrow < 0 || left.length < 1 || left.length > 2 || right.length < 1 || right.length > 2)
    throw new ModFileError(s.line, "usage: replace module/path [v1.2.3] => other/module v1.4");
  const target = right[0] as string;
  const local = isDirectoryPath(target);
  if (right.length === 1 && !local)
    throw new ModFileError(
      s.line,
      "replacement module without version must be a directory path (rooted or starting with ./ or ../)",
    );
  if (right.length === 2 && local)
    throw new ModFileError(s.line, "replacement directory cannot have a version");
  return {
    path: left[0] as string,
    ...(left[1] !== undefined && { version: left[1] }),
    target,
    ...(right[1] !== undefined && { targetVersion: right[1] }),
    local,
    line: s.line,
  };
}

const MOD_VERBS = new Set([
  "module",
  "go",
  "toolchain",
  "require",
  "replace",
  "exclude",
  "retract",
  "godebug",
  "tool",
  "ignore",
]);

/** Parses `go.mod`. Throws `ModFileError` on malformed syntax or a malformed directive. */
export function parseGoMod(text: string): GoMod {
  let module: string | undefined;
  let go: string | undefined;
  const requires = new Map<string, string>();
  const replaces: Replacement[] = [];
  const unknown: string[] = [];
  for (const s of parseStatements(text)) {
    switch (s.verb) {
      case "module":
        if (s.args.length !== 1) throw new ModFileError(s.line, "usage: module module/path");
        if (module !== undefined) throw new ModFileError(s.line, "repeated module statement");
        module = s.args[0] as string;
        if (importPathProblem(module) !== undefined)
          throw new ModFileError(s.line, `invalid module path "${module}"`);
        break;
      case "go":
        if (s.args.length !== 1 || !/^1(\.\d+){0,2}((rc|beta)\d+)?$/.test(s.args[0] as string))
          throw new ModFileError(s.line, "usage: go 1.23");
        go = s.args[0];
        break;
      case "require":
        if (s.args.length !== 2)
          throw new ModFileError(s.line, "usage: require module/path v1.2.3");
        requires.set(s.args[0] as string, s.args[1] as string);
        break;
      case "replace":
        replaces.push(parseReplace(s));
        break;
      default:
        if (!MOD_VERBS.has(s.verb)) unknown.push(s.verb);
    }
  }
  return {
    ...(module !== undefined && { module }),
    ...(go && { go }),
    requires,
    replaces,
    unknown,
  };
}

/** Parses `go.work`. */
export function parseGoWork(text: string): GoWork {
  let go: string | undefined;
  const uses: string[] = [];
  const replaces: Replacement[] = [];
  const unknown: string[] = [];
  for (const s of parseStatements(text)) {
    switch (s.verb) {
      case "go":
        if (s.args.length !== 1) throw new ModFileError(s.line, "usage: go 1.23");
        go = s.args[0];
        break;
      case "use":
        if (s.args.length !== 1) throw new ModFileError(s.line, "usage: use local/dir");
        uses.push(s.args[0] as string);
        break;
      case "replace":
        replaces.push(parseReplace(s));
        break;
      case "toolchain":
      case "godebug":
        break;
      default:
        unknown.push(s.verb);
    }
  }
  return { ...(go && { go }), uses, replaces, unknown };
}

/** `go` directive version as a comparable minor number (`1.21.3` → 21); undefined if absent. */
export function goMinor(version: string | undefined): number | undefined {
  const m = version ? /^1\.(\d+)/.exec(version) : null;
  return m ? Number(m[1]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// vendor/modules.txt
// ---------------------------------------------------------------------------------------------

export interface VendoredModule {
  readonly path: string;
  readonly version: string;
  readonly explicit: boolean;
  readonly packages: readonly string[];
}

/** Parses `vendor/modules.txt` (`# module version [=> …]`, `## explicit…`, package lines). */
export function parseModulesTxt(text: string): VendoredModule[] {
  const modules: { path: string; version: string; explicit: boolean; packages: string[] }[] = [];
  let current: (typeof modules)[number] | undefined;
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.startsWith("## ")) {
      if (!current) throw new ModFileError(index + 1, "annotation before any module");
      if (line.slice(3).split(";")[0]?.trim() === "explicit") current.explicit = true;
      continue;
    }
    if (line.startsWith("# ")) {
      const fields = line.slice(2).trim().split(/\s+/);
      const [path, version] = fields;
      if (!path) throw new ModFileError(index + 1, "malformed module line");
      current = {
        path,
        version: version === "=>" ? "" : (version ?? ""),
        explicit: false,
        packages: [],
      };
      modules.push(current);
      continue;
    }
    if (line.startsWith("#")) throw new ModFileError(index + 1, "malformed comment line");
    if (!current) throw new ModFileError(index + 1, "package before any module");
    current.packages.push(line);
  }
  return modules;
}
