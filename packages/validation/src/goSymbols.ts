/**
 * Syntax-aware Go symbol references, for the `symbol-usage` rule. Pure: it reads a tree-sitter
 * syntax tree and returns raw uses; the Go analyzer binds them to canonical import paths once it
 * has resolved the file's imports (see `bindGoSymbols`).
 *
 * What is recorded, per file:
 * - a selector `x.F` (or a qualified type `x.T`) whose operand `x` is not bound by any enclosing
 *   local scope — function parameters, results, receivers, type parameters, `:=`, `var`, `const`,
 *   local types, range and type-switch bindings, `select` receives — so it can only name an
 *   import or a package-level declaration;
 * - in a file with a dot import, an unbound identifier that could be an exported member of the
 *   dot-imported package (it starts with an upper-case letter and is not a declaration name);
 * - a `//go:linkname local importpath.name` directive, which binds a local name to a member.
 *
 * Scopes follow the Go specification: a local declaration takes effect after its statement
 * (`os := os.Args` reads the import on the right), a block, `if`/`for`/`switch` statement and
 * each case clause is its own scope, and parameters scope over the body only. Package-level names
 * cannot shadow an import (the language forbids one name in both the file and package blocks).
 *
 * A use is a `call` when the reference is the callee of a call — directly, parenthesized
 * (`(os.StartProcess)(…)`), or instantiated (`pkg.F[int](…)`) — and a `reference` otherwise:
 * a function value (`f := os.StartProcess`), an argument, an assignment, a type, a field of a
 * value (`os.Stdin`). No dataflow is followed: calling a function value later is not a second use.
 *
 * The tree is read with one tree-sitter cursor in a single pass, never by materializing node
 * objects: memory stays proportional to nesting depth and to the uses recorded.
 */

/** The structural view of a web-tree-sitter cursor this module reads. */
export interface GoCursor {
  readonly nodeType: string;
  readonly nodeTypeId: number;
  readonly nodeIsNamed: boolean;
  readonly nodeText: string;
  readonly startIndex: number;
  readonly startPosition: { readonly row: number; readonly column: number };
  readonly currentFieldName: string | null;
  copy(): GoCursor;
  gotoFirstChild(): boolean;
  gotoNextSibling(): boolean;
  gotoParent(): boolean;
  delete(): void;
}

/** The structural view of a web-tree-sitter node this module reads: only its cursor. */
export interface GoNode {
  walk(): GoCursor;
}

export type GoUsage = "call" | "reference";

export interface RawSelector {
  /** The operand identifier: an import name or a package-level declaration. */
  readonly name: string;
  /** Found by the scope walk, so shadowing was analyzed (never set by the fast search). */
  readonly checked?: boolean;
  readonly symbol: string;
  readonly usage: GoUsage;
  readonly line: number;
  readonly column: number;
}

export interface RawFree {
  readonly symbol: string;
  readonly usage: GoUsage;
  readonly line: number;
  readonly column: number;
  /** A composite literal key: a struct field name or a map key, which syntax cannot tell. */
  readonly ambiguous: boolean;
}

export interface RawLinkname {
  readonly target: string;
  readonly line: number;
}

export interface RawGoSymbols {
  readonly selectors: RawSelector[];
  readonly free: RawFree[];
  readonly linknames: RawLinkname[];
  /** Why collection stopped early (nesting or count limit): the file's facts are incomplete. */
  limited?: string;
  /**
   * Set by the fast path: names that occur somewhere in the file other than as a selector operand
   * (so possibly declared) and whose scopes were not analyzed. A selector whose operand is one of
   * them may be shadowed, so it binds only ambiguously.
   */
  unchecked?: ReadonlySet<string>;
}

/** Bounds against hostile input: syntax nesting depth and raw uses per file. */
export const GO_SYMBOL_LIMITS = { depth: 1500, perFile: 200_000 } as const;

const isExported = (name: string): boolean => /^\p{Lu}/u.test(name);
const LINKNAME = /^\/\/go:linkname\s+\S+\s+(\S+)\s*$/;

const FUNCTIONS = new Set(["function_declaration", "method_declaration", "func_literal"]);
const SCOPED_STATEMENTS = new Set([
  "block",
  "if_statement",
  "for_statement",
  "expression_switch_statement",
  "type_switch_statement",
  "select_statement",
  "expression_case",
  "default_case",
  "communication_case",
  "type_case",
]);
/** Subtrees that hold no use: the package clause, imports, labels, literals. */
const SKIPPED = new Set([
  "package_clause",
  "import_declaration",
  "label_name",
  "interpreted_string_literal",
  "raw_string_literal",
  "rune_literal",
  "int_literal",
  "float_literal",
  "imaginary_literal",
]);
const IDENTIFIERS = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "package_identifier",
]);
/** Frames whose source position a recorded use reports. */
const POSITIONED = new Set(["selector_expression", "qualified_type"]);
/** `name` fields that declare rather than use. */
const DECLARING = new Set([
  "function_declaration",
  "method_declaration",
  "parameter_declaration",
  "variadic_parameter_declaration",
  "type_parameter_declaration",
  "var_spec",
  "const_spec",
  "type_spec",
  "type_alias",
]);
/** Parents whose children's field names a rule reads; elsewhere the field is never read. */
const FIELD_PARENTS = new Set([
  "index_expression",
  "generic_type",
  "call_expression",
  "type_conversion_expression",
  "short_var_declaration",
  "range_clause",
  "receive_statement",
  "type_switch_statement",
  "keyed_element",
  "function_declaration",
  "method_declaration",
  "func_literal",
  "selector_expression",
  "qualified_type",
  "parameter_declaration",
  "variadic_parameter_declaration",
  "type_parameter_declaration",
  "var_spec",
  "const_spec",
  "type_spec",
  "type_alias",
]);
/** Statements whose `left` identifiers bind after the statement when it uses `:=`. */
const DEFERRED_LEFT = new Set(["range_clause", "receive_statement"]);

type Listed = "bindOnExit" | "left" | "alias";
function append<K extends Listed>(frame: Frame, key: K, item: NonNullable<Frame[K]>[number]): void {
  const list = (frame[key] ?? []) as NonNullable<Frame[K]>[number][];
  list.push(item);
  frame[key] = list as Frame[K];
}

interface Frame {
  readonly type: string;
  readonly field: string | null;
  readonly line: number;
  readonly column: number;
  /** A scope was pushed on entry and is popped on exit. */
  scoped: boolean;
  /** Names to bind into the enclosing scope on exit (`var`, `:=`, a `:=` range or receive). */
  bindOnExit?: string[];
  /** A function: parameter, result and receiver names, bound when its body is entered. */
  params?: string[];
  /** A type switch: its alias names, bound in every clause. */
  alias?: string[];
  /** A `range`/receive left side: identifiers, decided by whether `:=` follows. */
  left?: { name: string; line: number; column: number }[];
  declares?: boolean;
  /** A selector or qualified type: its operand name, when unbound. */
  operand?: string;
  /** Bind this type's name into the scope outside the one it pushes. */
  bindOuter?: boolean;
}

/** The names declared at package level in this file (never imports, never dot-imported). */
function packageLevelNames(cursor: GoCursor): Set<string> {
  const names = new Set<string>();
  const childNames = (into: Set<string>): void => {
    if (!cursor.gotoFirstChild()) return;
    do {
      if (cursor.currentFieldName === "name" && cursor.nodeText !== "_") into.add(cursor.nodeText);
    } while (cursor.gotoNextSibling());
    cursor.gotoParent();
  };
  const specs = (types: ReadonlySet<string>): void => {
    if (!cursor.gotoFirstChild()) return;
    do {
      if (types.has(cursor.nodeType)) childNames(names);
      else if (cursor.nodeType === "var_spec_list") specs(types);
    } while (cursor.gotoNextSibling());
    cursor.gotoParent();
  };
  if (!cursor.gotoFirstChild()) return names;
  do {
    const type = cursor.nodeType;
    if (type === "function_declaration") childNames(names);
    else if (type === "var_declaration" || type === "const_declaration")
      specs(new Set(["var_spec", "const_spec"]));
    else if (type === "type_declaration") specs(new Set(["type_spec", "type_alias"]));
  } while (cursor.gotoNextSibling());
  cursor.gotoParent();
  return names;
}

/**
 * Collects raw symbol uses from a parsed Go file. `dotImports`: whether the file has a dot import
 * (only then are unbound exported identifiers recorded).
 */
export function collectGoSymbols(
  root: GoNode,
  dotImports: boolean,
  only?: readonly { start: number; end: number }[],
): RawGoSymbols {
  const out: RawGoSymbols = { selectors: [], free: [], linknames: [] };
  const cursor = root.walk();
  try {
    const fileScope = packageLevelNames(cursor);
    walk(cursor, out, fileScope, dotImports, only);
  } finally {
    cursor.delete();
  }
  return out;
}

function walk(
  cursor: GoCursor,
  out: RawGoSymbols,
  fileScope: Set<string>,
  dot: boolean,
  only?: readonly { start: number; end: number }[],
): void {
  const scopes: Set<string>[] = [];
  const frames: Frame[] = [];
  let count = 0;
  const bound = (name: string): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i]?.has(name)) return true;
    return false;
  };
  const bind = (names: readonly string[], scope = scopes[scopes.length - 1]): void => {
    if (scope) for (const n of names) if (n !== "_") scope.add(n);
  };
  const full = (): boolean => {
    if (out.limited) return true;
    if (++count > GO_SYMBOL_LIMITS.perFile) {
      out.limited = `more than ${GO_SYMBOL_LIMITS.perFile} symbol uses in one file`;
      return true;
    }
    return false;
  };
  /** Call or reference, for the frame at `index` (a selector, qualified type or identifier). */
  const usageAt = (index: number): GoUsage => {
    for (let j = index; j > 0; j--) {
      const n = frames[j] as Frame;
      const p = frames[j - 1] as Frame;
      if (p.type === "parenthesized_expression") continue;
      if (
        (p.type === "index_expression" && n.field === "operand") ||
        (p.type === "generic_type" && n.field === "type")
      )
        continue;
      // tree-sitter reads `pkg.F[int](x)` as a conversion to a generic type: a call or conversion.
      if (p.type === "call_expression") return n.field === "function" ? "call" : "reference";
      if (p.type === "type_conversion_expression") return n.field === "type" ? "call" : "reference";
      return "reference";
    }
    return "reference";
  };
  const free = (name: string, line: number, column: number, usage: GoUsage, ambiguous: boolean) => {
    if (!dot || !isExported(name) || bound(name) || fileScope.has(name) || full()) return;
    out.free.push({ symbol: name, usage, line, column, ambiguous });
  };

  /** Binds the names of the type parameter list under the cursor, before its constraints. */
  const bindTypeParameters = (): void => {
    const k = cursor.copy();
    try {
      if (!k.gotoFirstChild()) return;
      do {
        if (k.nodeType !== "type_parameter_declaration" || !k.gotoFirstChild()) continue;
        do if (k.currentFieldName === "name") bind([k.nodeText]);
        while (k.gotoNextSibling());
        k.gotoParent();
      } while (k.gotoNextSibling());
    } finally {
      k.delete();
    }
  };
  /**
   * Whether the identifier being entered is a type argument of a method's receiver type
   * (`func (r L[os]) M()`): a type parameter declaration, bound in the method.
   */
  const receiverTypeParameter = (): Frame | undefined => {
    let inTypeArguments = false;
    for (let j = frames.length - 1; j >= 1; j--) {
      const f = frames[j] as Frame;
      if (f.type === "type_arguments") inTypeArguments = true;
      if (f.type === "parameter_list")
        return inTypeArguments &&
          f.field === "receiver" &&
          frames[j - 1]?.type === "method_declaration"
          ? frames[j - 1]
          : undefined;
      if (f.type === "block" || FUNCTIONS.has(f.type)) return undefined;
    }
    return undefined;
  };

  /** Handles the node under the cursor on entry; returns whether to descend into it. */
  /** Type id → type name and whether it is named: one call into WebAssembly per node. */
  const kinds = new Map<number, { type: string; named: boolean }>();
  const kind = (): { type: string; named: boolean } => {
    const id = cursor.nodeTypeId;
    let k = kinds.get(id);
    if (!k) {
      k = { type: cursor.nodeType, named: cursor.nodeIsNamed };
      kinds.set(id, k);
    }
    return k;
  };
  const enter = (): boolean => {
    const parent = frames[frames.length - 1];
    const { type, named } = kind();
    // Restricted to some top-level declarations: the others are not walked.
    if (only && frames.length === 0) {
      const at = cursor.startIndex;
      if (!only.some((r) => r.start <= at && at < r.end)) return false;
    }
    // Read from the cursor only what a node needs: every read is a call into WebAssembly.
    if (!named) {
      if (
        type === ":=" &&
        parent &&
        (DEFERRED_LEFT.has(parent.type) || parent.type === "short_var_declaration")
      )
        parent.declares = true;
      return false;
    }
    if (type === "comment") {
      const m = LINKNAME.exec(cursor.nodeText);
      if (m && !full())
        out.linknames.push({ target: m[1] as string, line: cursor.startPosition.row + 1 });
      return false;
    }
    if (SKIPPED.has(type)) return false;
    const field = parent && FIELD_PARENTS.has(parent.type) ? cursor.currentFieldName : null;
    const grand = frames[frames.length - 2];
    const position = (): { line: number; column: number } => {
      const p = cursor.startPosition;
      return { line: p.row + 1, column: p.column + 1 };
    };

    if (IDENTIFIERS.has(type)) {
      // Selector operand and member; qualified type package and name.
      if (parent && (parent.type === "selector_expression" || parent.type === "qualified_type")) {
        if (field === "operand" || field === "package") {
          const text = cursor.nodeText;
          if (!bound(text)) parent.operand = text;
          return false;
        }
        if ((field === "field" || field === "name") && parent.operand !== undefined) {
          if (!full())
            out.selectors.push({
              name: parent.operand,
              checked: true,
              symbol: cursor.nodeText,
              usage: usageAt(frames.length - 1),
              line: parent.line,
              column: parent.column,
            });
          return false;
        }
        return false;
      }
      if (type === "field_identifier" || type === "package_identifier") return false;
      // Declarations.
      if (field === "name" && parent && DECLARING.has(parent.type)) {
        const text = cursor.nodeText;
        if (
          parent.type === "parameter_declaration" ||
          parent.type === "variadic_parameter_declaration"
        ) {
          // Bound only when the list is a function's own receiver, parameters or result.
          const fn = frames[frames.length - 3];
          if (grand?.type === "parameter_list" && fn && FUNCTIONS.has(fn.type))
            fn.params?.push(text);
        } else if (parent.type === "type_parameter_declaration") bind([text]);
        else if (parent.type === "var_spec" || parent.type === "const_spec")
          append(parent, "bindOnExit", text);
        else if (parent.type === "type_spec" || parent.type === "type_alias") {
          if (parent.bindOuter) bind([text], scopes[scopes.length - 2]);
        }
        return false;
      }
      if (parent && field === "left" && parent.type === "short_var_declaration") {
        append(parent, "bindOnExit", cursor.nodeText);
        return false;
      }
      if (parent?.type === "expression_list" && grand && parent.field !== null) {
        if (grand.type === "short_var_declaration" && parent.field === "left") {
          append(grand, "bindOnExit", cursor.nodeText);
          return false;
        }
        if (DEFERRED_LEFT.has(grand.type) && parent.field === "left") {
          append(grand, "left", { name: cursor.nodeText, ...position() });
          return false;
        }
        if (grand.type === "type_switch_statement" && parent.field === "alias") {
          append(grand, "alias", cursor.nodeText);
          return false;
        }
      }
      if (parent && DEFERRED_LEFT.has(parent.type) && field === "left") {
        append(parent, "left", { name: cursor.nodeText, ...position() });
        return false;
      }
      if (type === "type_identifier" || type === "identifier") {
        const method = receiverTypeParameter();
        if (method) {
          method.params?.push(cursor.nodeText);
          return false;
        }
      }
      // Only a file with a dot import records unbound identifiers.
      if (!dot || type === "field_identifier") return false;
      // A composite literal key: a struct field name or a map key.
      const key =
        parent?.type === "literal_element" &&
        parent.field === "key" &&
        grand?.type === "keyed_element";
      const at = position();
      frames.push({ type, field, line: at.line, column: at.column, scoped: false });
      const usage = usageAt(frames.length - 1);
      frames.pop();
      free(cursor.nodeText, at.line, at.column, usage, key);
      return false;
    }

    const at = POSITIONED.has(type) ? position() : { line: 0, column: 0 };
    const frame: Frame = { type, field, line: at.line, column: at.column, scoped: false };
    if (frames.length >= GO_SYMBOL_LIMITS.depth) {
      out.limited ??= `syntax nested deeper than ${GO_SYMBOL_LIMITS.depth} levels`;
      return false;
    }
    if (FUNCTIONS.has(type)) {
      scopes.push(new Set());
      frame.scoped = true;
      frame.params = [];
    } else if (type === "block" && field === "body" && parent && FUNCTIONS.has(parent.type)) {
      bind(parent.params ?? []);
      scopes.push(new Set());
      frame.scoped = true;
    } else if (type === "type_parameter_list") {
      // Every type parameter of the list is in scope across the whole list (`[S ~[]E, E any]`).
      bindTypeParameters();
    } else if (SCOPED_STATEMENTS.has(type)) {
      scopes.push(new Set());
      frame.scoped = true;
      if (
        (type === "type_case" || type === "default_case") &&
        parent?.type === "type_switch_statement"
      )
        bind(parent.alias ?? []);
    } else if (type === "type_spec" || type === "type_alias") {
      frame.bindOuter = scopes.length > 0;
      scopes.push(new Set());
      frame.scoped = true;
    }
    frames.push(frame);
    return true;
  };

  /** Leaves the frame on top of the stack. */
  const exit = (): void => {
    const frame = frames.pop();
    if (!frame) return;
    if (frame.scoped) scopes.pop();
    if (frame.left) {
      if (frame.declares) bind(frame.left.map((l) => l.name));
      else for (const l of frame.left) free(l.name, l.line, l.column, "reference", false);
    }
    if (frame.bindOnExit && scopes.length > 0) bind(frame.bindOnExit);
  };

  // Pre-order traversal over the cursor; `frames` mirrors the named ancestors entered.
  if (!cursor.gotoFirstChild()) return;
  for (;;) {
    const depth = frames.length;
    const descend = !out.limited && enter();
    if (descend && cursor.gotoFirstChild()) continue;
    if (frames.length > depth) exit();
    for (;;) {
      if (cursor.gotoNextSibling()) break;
      if (!cursor.gotoParent() || frames.length === 0) return;
      exit();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Fast path: a lexical proof that no import name is declared, then a search inside tree-sitter
// ---------------------------------------------------------------------------------------------

/** The node view the fast path reads. */
export interface GoSearchNode {
  readonly type: string;
  readonly text: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startPosition: { readonly row: number; readonly column: number };
  readonly parent: GoSearchNode | null;
  childForFieldName(name: string): GoSearchNode | null;
  descendantsOfType(types: string[]): GoSearchNode[];
}

const UNICODE_START = /[\p{L}_]/u;
const UNICODE_PART = /[\p{L}\p{N}_]/u;
/** 1: identifier start (letter, `_`), 2: identifier part only (digit), for ASCII codes. */
const ASCII_CLASS = new Uint8Array(128);
for (let c = 0; c < 128; c++)
  ASCII_CLASS[c] =
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 ? 1 : c >= 48 && c <= 57 ? 2 : 0;
const isStart = (code: number, ch: string): boolean =>
  code < 128 ? ASCII_CLASS[code] === 1 : UNICODE_START.test(ch);
const isPart = (code: number, ch: string): boolean =>
  code < 128 ? ASCII_CLASS[code] !== 0 : UNICODE_PART.test(ch);
const isSpace = (code: number): boolean =>
  code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11;
const SLASH = 47;
const STAR = 42;
const DOT = 46;

/**
 * Identifiers of Go source (comments, string, raw string and rune literals, and the `skip` index
 * ranges excluded; a member after `.` excluded), mapped to whether every occurrence is followed by
 * `.`. A declaration never is (`x :=`, `x int`, `(x T)`, `x,`, `type x`, `[x any]`), so a name
 * mapped to `true`, or absent, is declared nowhere in the file. Linear in the text; Unicode
 * identifiers are recognized as Go defines them (letters, digits, `_`).
 */
export function selectorOnlyNames(
  text: string,
  skip: readonly { start: number; end: number }[] = [],
  /** Names whose undotted occurrences' indexes are wanted, in `undotted`. */
  watch: ReadonlySet<string> = new Set(),
  undotted: Map<string, number[]> = new Map(),
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const n = text.length;
  const ranges = [...skip].sort((a, b) => a.start - b.start);
  let skipIndex = 0;
  let afterDot = false;
  /**
   * Whether the previous significant token can be a selector's operand (an identifier, `)`, `]`,
   * `}`): only then does a following `.` make the next identifier a member. After a number (`1.`,
   * a float) or any other token, it does not.
   */
  let afterOperand = false;
  /** The next significant index at or after `k` (spaces and comments skipped). */
  const significant = (start: number): number => {
    let k = start;
    for (;;) {
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (text.charCodeAt(k) !== SLASH) return k;
      const next = text.charCodeAt(k + 1);
      if (next === SLASH) {
        const nl = text.indexOf("\n", k);
        k = nl === -1 ? n : nl;
      } else if (next === STAR) {
        const end = text.indexOf("*/", k + 2);
        k = end === -1 ? n : end + 2;
      } else return k;
    }
  };
  let i = 0;
  while (i < n) {
    const range = ranges[skipIndex];
    if (range && i >= range.start) {
      if (i < range.end) i = range.end;
      skipIndex++;
      continue;
    }
    const code = text.charCodeAt(i);
    if (isSpace(code)) {
      i++;
      continue;
    }
    if (code === SLASH && (text.charCodeAt(i + 1) === SLASH || text.charCodeAt(i + 1) === STAR)) {
      i = significant(i);
      continue;
    }
    if (code === 34 || code === 39) {
      // An interpreted string or a rune: up to the closing quote, escapes skipped.
      i++;
      while (i < n) {
        const c = text.charCodeAt(i);
        if (c === code || c === 10) break;
        i += c === 92 ? 2 : 1;
      }
      i++;
      afterDot = false;
      afterOperand = false;
      continue;
    }
    if (code === 96) {
      const end = text.indexOf("`", i + 1);
      i = end === -1 ? n : end + 1;
      afterDot = false;
      afterOperand = false;
      continue;
    }
    const ch = text[i] as string;
    if (isStart(code, ch)) {
      let k = i + 1;
      while (k < n && isPart(text.charCodeAt(k), text[k] as string)) k++;
      if (!afterDot) {
        const name = text.slice(i, k);
        const next = significant(k);
        const dotted = text.charCodeAt(next) === DOT && text.charCodeAt(next + 1) !== DOT;
        if (out.get(name) !== false) out.set(name, dotted);
        if (!dotted && watch.has(name)) {
          const at = undotted.get(name);
          if (at) at.push(i);
          else undotted.set(name, [i]);
        }
      }
      afterDot = false;
      afterOperand = true;
      i = k;
      continue;
    }
    // Only a `.` after an operand, and not part of `...`, sets `afterDot`; a number's `.` never.
    afterDot =
      code === DOT &&
      afterOperand &&
      text.charCodeAt(i + 1) !== DOT &&
      text.charCodeAt(i - 1) !== DOT;
    afterOperand = code === 41 || code === 93 || code === 125; // ) ] }
    i++;
  }
  return out;
}

const usageOfSearchNode = (node: GoSearchNode): GoUsage => {
  const same = (a: GoSearchNode | null, b: GoSearchNode): boolean =>
    a !== null && a.startIndex === b.startIndex && a.endIndex === b.endIndex && a.type === b.type;
  let n = node;
  for (;;) {
    const p = n.parent;
    if (!p) return "reference";
    if (p.type === "parenthesized_expression") {
      n = p;
      continue;
    }
    if (
      (p.type === "index_expression" && same(p.childForFieldName("operand"), n)) ||
      (p.type === "generic_type" && same(p.childForFieldName("type"), n))
    ) {
      n = p;
      continue;
    }
    if (p.type === "call_expression")
      return same(p.childForFieldName("function"), n) ? "call" : "reference";
    if (p.type === "type_conversion_expression")
      return same(p.childForFieldName("type"), n) ? "call" : "reference";
    return "reference";
  }
};

/**
 * The likely names of the file's imports. A wrong guess is never unsound: an import whose real
 * name was not guessed binds ambiguously unless the lexical proof also covers it.
 */
export function likelyImportNames(imports: readonly { path?: string; name?: string }[]): string[] {
  const out = new Set<string>();
  for (const imp of imports) {
    if (imp.name !== undefined) {
      if (imp.name !== "_" && imp.name !== ".") out.add(imp.name);
      continue;
    }
    if (imp.path === undefined) continue;
    const parts = imp.path.split("/");
    let last = parts[parts.length - 1] as string;
    if (/^v\d+$/.test(last) && parts.length > 1) last = parts[parts.length - 2] as string;
    for (const guess of [
      last,
      last.replace(/^go-/, ""),
      last.replace(/-go$/, ""),
      last.split(".")[0] as string,
      last.replace(/-/g, ""),
      last.replace(/-/g, "_"),
    ])
      if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(guess)) out.add(guess);
  }
  return [...out];
}

/**
 * The fast path, for a file with no dot import and no `//go:linkname`. The lexical proof finds
 * where a likely import name occurs other than as a selector operand; only the top-level
 * declarations holding such an occurrence get the scope walk. Every other selector and qualified
 * type with an identifier operand is recorded as it stands — found by a search inside
 * tree-sitter, without walking scopes, since no import can be shadowed there. Names the proof does
 * not cover (an import whose name was not guessed) are carried in `unchecked`: a selector the walk
 * did not check binds ambiguously when its operand is one of them. Returns `undefined` for a file
 * the fast path does not apply to; the full scope walk (`collectGoSymbols`) then decides.
 */
export function collectGoSymbolsFast(
  root: GoSearchNode & GoNode & { readonly namedChildren: readonly GoSearchNode[] },
  text: string,
  importNames: readonly string[],
  skip: readonly { start: number; end: number }[],
): RawGoSymbols | undefined {
  if (text.includes("//go:linkname")) return undefined;
  const undotted = new Map<string, number[]>();
  const names = selectorOnlyNames(text, skip, new Set(importNames), undotted);
  // A guessed import name is covered by the walk wherever it may be declared; any other name that
  // occurs undotted may be an import whose name was not guessed, declared somewhere unwalked.
  const guessed = new Set(importNames);
  const unchecked = new Set<string>();
  for (const [name, dotOnly] of names) if (!dotOnly && !guessed.has(name)) unchecked.add(name);
  // An import name that also occurs undotted may be declared there. Locals never outlive their
  // top-level declaration (a package-level declaration of an import name does not compile), so
  // only the top-level declarations holding such an occurrence need the scope walk.
  const conflicts = [...undotted.values()].flat();
  const walked =
    conflicts.length === 0
      ? []
      : root.namedChildren
          .filter((d) => conflicts.some((at) => d.startIndex <= at && at < d.endIndex))
          .map((d) => ({ start: d.startIndex, end: d.endIndex }));
  const out: RawGoSymbols =
    walked.length > 0
      ? { ...collectGoSymbols(root, false, walked), unchecked }
      : { selectors: [], free: [], linknames: [], unchecked };
  const inWalked = (at: number): boolean => walked.some((r) => r.start <= at && at < r.end);
  for (const use of root.descendantsOfType(["selector_expression", "qualified_type"])) {
    if (out.limited) break;
    if (inWalked(use.startIndex)) continue;
    const operand = use.childForFieldName(use.type === "qualified_type" ? "package" : "operand");
    const member = use.childForFieldName(use.type === "qualified_type" ? "name" : "field");
    if (!operand || !member) continue;
    if (operand.type !== "identifier" && operand.type !== "package_identifier") continue;
    if (out.selectors.length >= GO_SYMBOL_LIMITS.perFile) {
      out.limited = `more than ${GO_SYMBOL_LIMITS.perFile} symbol uses in one file`;
      break;
    }
    out.selectors.push({
      name: operand.text,
      symbol: member.text,
      usage: usageOfSearchNode(use),
      line: use.startPosition.row + 1,
      column: use.startPosition.column + 1,
    });
  }
  return out;
}

/** The package name the go command gives a standard library import path (`math/rand/v2` → rand). */
export function stdPackageName(path: string): string {
  const parts = path.split("/");
  const last = parts[parts.length - 1] as string;
  return /^v\d+$/.test(last) && parts.length > 1 ? (parts[parts.length - 2] as string) : last;
}

/** The import path and member a `//go:linkname` target names (`os.startProcess`). */
export function linknameTarget(target: string): { package: string; symbol: string } | undefined {
  const slash = target.lastIndexOf("/");
  const dot = target.indexOf(".", slash + 1);
  if (dot <= 0 || dot === target.length - 1) return undefined;
  return { package: target.slice(0, dot), symbol: target.slice(dot + 1) };
}
