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
    readonly startPosition: {
        readonly row: number;
        readonly column: number;
    };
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
export declare const GO_SYMBOL_LIMITS: {
    readonly depth: 1500;
    readonly perFile: 200000;
};
/**
 * Collects raw symbol uses from a parsed Go file. `dotImports`: whether the file has a dot import
 * (only then are unbound exported identifiers recorded).
 */
export declare function collectGoSymbols(root: GoNode, dotImports: boolean, only?: readonly {
    start: number;
    end: number;
}[]): RawGoSymbols;
/** The node view the fast path reads. */
export interface GoSearchNode {
    readonly type: string;
    readonly text: string;
    readonly startIndex: number;
    readonly endIndex: number;
    readonly startPosition: {
        readonly row: number;
        readonly column: number;
    };
    readonly parent: GoSearchNode | null;
    childForFieldName(name: string): GoSearchNode | null;
    descendantsOfType(types: string[]): GoSearchNode[];
}
/**
 * Identifiers of Go source (comments, string, raw string and rune literals, and the `skip` index
 * ranges excluded; a member after `.` excluded), mapped to whether every occurrence is followed by
 * `.`. A declaration never is (`x :=`, `x int`, `(x T)`, `x,`, `type x`, `[x any]`), so a name
 * mapped to `true`, or absent, is declared nowhere in the file. Linear in the text; Unicode
 * identifiers are recognized as Go defines them (letters, digits, `_`).
 */
export declare function selectorOnlyNames(text: string, skip?: readonly {
    start: number;
    end: number;
}[], 
/** Names whose undotted occurrences' indexes are wanted, in `undotted`. */
watch?: ReadonlySet<string>, undotted?: Map<string, number[]>): Map<string, boolean>;
/**
 * The likely names of the file's imports. A wrong guess is never unsound: an import whose real
 * name was not guessed binds ambiguously unless the lexical proof also covers it.
 */
export declare function likelyImportNames(imports: readonly {
    path?: string;
    name?: string;
}[]): string[];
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
export declare function collectGoSymbolsFast(root: GoSearchNode & GoNode & {
    readonly namedChildren: readonly GoSearchNode[];
}, text: string, importNames: readonly string[], skip: readonly {
    start: number;
    end: number;
}[]): RawGoSymbols | undefined;
/** The package name the go command gives a standard library import path (`math/rand/v2` → rand). */
export declare function stdPackageName(path: string): string;
/** The import path and member a `//go:linkname` target names (`os.startProcess`). */
export declare function linknameTarget(target: string): {
    package: string;
    symbol: string;
} | undefined;
