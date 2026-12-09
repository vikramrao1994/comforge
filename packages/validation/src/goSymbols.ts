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
 */

/** The structural view of a web-tree-sitter node this module reads. */
export interface GoNode {
  readonly type: string;
  readonly text: string;
  readonly isNamed: boolean;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startPosition: { readonly row: number; readonly column: number };
  readonly children: readonly GoNode[];
  readonly namedChildren: readonly GoNode[];
  readonly parent: GoNode | null;
  childForFieldName(name: string): GoNode | null;
  childrenForFieldName(name: string): readonly (GoNode | null)[];
}

export type GoUsage = "call" | "reference";

export interface RawSelector {
  /** The operand identifier: an import name or a package-level declaration. */
  readonly name: string;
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
}

/** Bounds against hostile input: syntax nesting depth and raw uses per file. */
export const GO_SYMBOL_LIMITS = { depth: 1500, perFile: 200_000 } as const;

const isExported = (name: string): boolean => /^\p{Lu}/u.test(name);
const same = (a: GoNode | null, b: GoNode): boolean =>
  a !== null && a.startIndex === b.startIndex && a.endIndex === b.endIndex && a.type === b.type;

/** Whether `node` (a selector, qualified type or identifier) is the callee of a call. */
function usageOf(node: GoNode): GoUsage {
  let n = node;
  for (;;) {
    const p = n.parent;
    if (!p) return "reference";
    if (p.type === "parenthesized_expression") {
      n = p;
      continue;
    }
    // `pkg.F[T]` — an instantiation; `pkg.T[int]` as a type — a generic type.
    if (
      (p.type === "index_expression" && same(p.childForFieldName("operand"), n)) ||
      (p.type === "generic_type" && same(p.childForFieldName("type"), n))
    ) {
      n = p;
      continue;
    }
    if (p.type === "call_expression")
      return same(p.childForFieldName("function"), n) ? "call" : "reference";
    // tree-sitter reads `pkg.F[int](x)` as a conversion to a generic type: a call or conversion.
    if (p.type === "type_conversion_expression")
      return same(p.childForFieldName("type"), n) ? "call" : "reference";
    return "reference";
  }
}

const position = (n: GoNode) => ({
  line: n.startPosition.row + 1,
  column: n.startPosition.column + 1,
});

/** The names a `const`/`var` spec, parameter or type parameter declares. */
function declaredNames(node: GoNode): string[] {
  return node
    .childrenForFieldName("name")
    .flatMap((n) => (n && n.type === "identifier" && n.text !== "_" ? [n.text] : []));
}

/** Identifiers of an expression list on the left of `:=`. */
function leftNames(list: GoNode | null): string[] {
  if (!list) return [];
  const ids = list.type === "expression_list" ? list.namedChildren : [list];
  return ids.flatMap((n) => (n.type === "identifier" && n.text !== "_" ? [n.text] : []));
}

const hasToken = (node: GoNode, token: string): boolean =>
  node.children.some((c) => !c.isNamed && c.type === token);

const LINKNAME = /^\/\/go:linkname\s+\S+\s+(\S+)\s*$/;

/**
 * Collects raw symbol uses from a parsed Go file. `dotImports`: whether the file has a dot import
 * (only then are unbound exported identifiers recorded).
 */
export function collectGoSymbols(root: GoNode, dotImports: boolean): RawGoSymbols {
  const out: RawGoSymbols = { selectors: [], free: [], linknames: [] };
  const scopes: Set<string>[] = [];
  const bound = (name: string): boolean => scopes.some((s) => s.has(name));
  const bind = (names: readonly string[]): void => {
    const top = scopes[scopes.length - 1];
    if (top) for (const n of names) top.add(n);
  };
  let count = 0;
  const full = (): boolean => {
    if (out.limited) return true;
    if (++count > GO_SYMBOL_LIMITS.perFile) {
      out.limited = `more than ${GO_SYMBOL_LIMITS.perFile} symbol uses in one file`;
      return true;
    }
    return false;
  };

  // Package-level names of this file: never dot-imported members (the language forbids a name in
  // both the file and package blocks), and never import names.
  const fileScope = new Set<string>();
  for (const decl of root.namedChildren) {
    if (decl.type === "function_declaration") {
      const name = decl.childForFieldName("name");
      if (name) fileScope.add(name.text);
    } else if (decl.type === "var_declaration" || decl.type === "const_declaration") {
      for (const spec of decl.namedChildren.flatMap((c) =>
        c.type === "var_spec_list" ? c.namedChildren : [c],
      ))
        for (const n of declaredNames(spec)) fileScope.add(n);
    } else if (decl.type === "type_declaration") {
      for (const spec of decl.namedChildren) {
        const name = spec.childForFieldName("name");
        if (name) fileScope.add(name.text);
      }
    }
  }

  const free = (node: GoNode, ambiguous = false): void => {
    if (!dotImports || !isExported(node.text) || bound(node.text) || fileScope.has(node.text))
      return;
    if (full()) return;
    out.free.push({ symbol: node.text, usage: usageOf(node), ...position(node), ambiguous });
  };

  const visitAll = (nodes: readonly (GoNode | null)[], depth: number): void => {
    for (const n of nodes) if (n) visit(n, depth);
  };
  const inScope = (depth: number, body: () => void): void => {
    if (depth > GO_SYMBOL_LIMITS.depth) {
      out.limited ??= `syntax nested deeper than ${GO_SYMBOL_LIMITS.depth} levels`;
      return;
    }
    scopes.push(new Set());
    body();
    scopes.pop();
  };

  /** Parameter lists: visit the types now, return the names to bind in the body scope. */
  const parameters = (list: GoNode | null, depth: number): string[] => {
    if (!list) return [];
    const names: string[] = [];
    for (const p of list.namedChildren) {
      if (p.type === "parameter_declaration" || p.type === "variadic_parameter_declaration") {
        names.push(...declaredNames(p));
        visitAll([p.childForFieldName("type")], depth);
      } else visit(p, depth);
    }
    return names;
  };

  const functionLike = (node: GoNode, depth: number): void => {
    inScope(depth, () => {
      const typeParams = node.childForFieldName("type_parameters");
      if (typeParams) {
        for (const tp of typeParams.namedChildren) bind(declaredNames(tp));
        for (const tp of typeParams.namedChildren) visitAll([tp.childForFieldName("type")], depth);
      }
      // A single unnamed result type is not a parameter list.
      const result = node.childForFieldName("result");
      const names = [
        ...parameters(node.childForFieldName("receiver"), depth),
        ...parameters(node.childForFieldName("parameters"), depth),
        ...(result?.type === "parameter_list" ? parameters(result, depth) : []),
      ];
      if (result && result.type !== "parameter_list") visit(result, depth);
      bind(names);
      visitAll([node.childForFieldName("body")], depth);
    });
  };

  /** A case clause: its own scope; a type switch binds its alias in every clause. */
  const clause = (node: GoNode, depth: number, alias: readonly string[]): void => {
    inScope(depth, () => {
      bind(alias);
      for (const c of node.namedChildren) {
        if (c.type === "receive_statement") {
          visitAll([c.childForFieldName("right")], depth);
          if (hasToken(c, ":=")) bind(leftNames(c.childForFieldName("left")));
          else visitAll([c.childForFieldName("left")], depth);
        } else visit(c, depth);
      }
    });
  };

  function visit(node: GoNode, depth: number): void {
    if (out.limited) return;
    if (depth > GO_SYMBOL_LIMITS.depth) {
      out.limited = `syntax nested deeper than ${GO_SYMBOL_LIMITS.depth} levels`;
      return;
    }
    const d = depth + 1;
    switch (node.type) {
      case "comment": {
        const m = LINKNAME.exec(node.text);
        if (m && !full()) out.linknames.push({ target: m[1] as string, line: position(node).line });
        return;
      }
      case "package_clause":
      case "import_declaration":
      case "label_name":
      case "field_identifier":
      case "package_identifier":
        return;
      case "function_declaration":
      case "method_declaration":
      case "func_literal":
        functionLike(node, d);
        return;
      case "block":
        inScope(d, () => visitAll(node.namedChildren, d));
        return;
      case "if_statement":
      case "for_statement":
      case "expression_switch_statement":
      case "select_statement":
        inScope(d, () => {
          for (const c of node.namedChildren) {
            if (
              c.type === "expression_case" ||
              c.type === "default_case" ||
              c.type === "communication_case"
            )
              clause(c, d, []);
            else visit(c, d);
          }
        });
        return;
      case "type_switch_statement":
        inScope(d, () => {
          const aliasNode = node.childForFieldName("alias");
          const alias = leftNames(aliasNode);
          for (const c of node.namedChildren) {
            if (aliasNode && same(aliasNode, c)) continue;
            if (c.type === "type_case" || c.type === "default_case") clause(c, d, alias);
            else visit(c, d);
          }
        });
        return;
      case "range_clause": {
        visitAll([node.childForFieldName("right")], d);
        if (hasToken(node, ":=")) bind(leftNames(node.childForFieldName("left")));
        else visitAll([node.childForFieldName("left")], d);
        return;
      }
      case "short_var_declaration":
        visitAll([node.childForFieldName("right")], d);
        bind(leftNames(node.childForFieldName("left")));
        return;
      case "var_spec":
      case "const_spec":
        visitAll([node.childForFieldName("type"), node.childForFieldName("value")], d);
        if (scopes.length > 0) bind(declaredNames(node));
        return;
      case "type_spec":
      case "type_alias": {
        const name = node.childForFieldName("name");
        if (name && scopes.length > 0) bind([name.text]);
        const params = node.childForFieldName("type_parameters");
        inScope(d, () => {
          if (params) {
            for (const tp of params.namedChildren) bind(declaredNames(tp));
            for (const tp of params.namedChildren) visitAll([tp.childForFieldName("type")], d);
          }
          visitAll([node.childForFieldName("type")], d);
        });
        return;
      }
      case "parameter_declaration":
      case "variadic_parameter_declaration":
        // A parameter outside a function body (a function type, an interface method): its names
        // are bound nowhere; only its type can reference a package.
        visitAll([node.childForFieldName("type")], d);
        return;
      case "selector_expression": {
        const operand = node.childForFieldName("operand");
        const field = node.childForFieldName("field");
        if (operand?.type === "identifier" && field && !bound(operand.text)) {
          if (!full())
            out.selectors.push({
              name: operand.text,
              symbol: field.text,
              usage: usageOf(node),
              ...position(node),
            });
          return;
        }
        visitAll([operand], d);
        return;
      }
      case "qualified_type": {
        const pkg = node.childForFieldName("package");
        const name = node.childForFieldName("name");
        if (pkg && name && !bound(pkg.text) && !full())
          out.selectors.push({
            name: pkg.text,
            symbol: name.text,
            usage: usageOf(node),
            ...position(node),
          });
        return;
      }
      case "keyed_element": {
        const key = node.childForFieldName("key") ?? node.namedChildren[0] ?? null;
        const inner = key?.type === "literal_element" ? key.namedChildren[0] : key;
        if (inner?.type === "identifier") free(inner, true);
        else visitAll([key], d);
        for (const c of node.namedChildren) if (!key || !same(key, c)) visit(c, d);
        return;
      }
      case "identifier":
      case "type_identifier":
        free(node);
        return;
      default:
        visitAll(node.namedChildren, d);
    }
  }

  for (const decl of root.namedChildren) visit(decl, 0);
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
