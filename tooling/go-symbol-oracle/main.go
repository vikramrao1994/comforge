// Command oracle prints, for the listed .go files (relative to the root, the first argument;
// type-checked one package directory at a time), the package-member
// references go/types binds: one JSON line per use, {path, line, column, package, symbol, usage}.
// A use is a selector whose operand is an import name, or an identifier a dot import binds.
// It reads source only (the "source" importer resolves the standard library from GOROOT), so it
// needs no network and runs no code. Maintainer tooling for tooling/go-symbol-oracle.ts.
package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/importer"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"sort"
)

type use struct {
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Package string `json:"package"`
	Symbol  string `json:"symbol"`
	Usage   string `json:"usage"`
}

func main() {
	root := os.Args[1]
	// The files to type-check, relative to root: exactly the files the analyzer built, so the
	// comparison is of symbol binding, never of build-constraint selection.
	dirs := map[string][]string{}
	for _, rel := range os.Args[2:] {
		p := filepath.Join(root, filepath.FromSlash(rel))
		dirs[filepath.Dir(p)] = append(dirs[filepath.Dir(p)], p)
	}
	keys := make([]string, 0, len(dirs))
	for k := range dirs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	enc := json.NewEncoder(os.Stdout)
	for _, dir := range keys {
		fset := token.NewFileSet()
		var files []*ast.File
		for _, p := range dirs[dir] {
			f, err := parser.ParseFile(fset, p, nil, parser.SkipObjectResolution)
			if err != nil {
				fmt.Fprintln(os.Stderr, "parse:", err)
				continue
			}
			files = append(files, f)
		}
		info := &types.Info{Uses: map[*ast.Ident]types.Object{}}
		conf := types.Config{
			Importer: importer.ForCompiler(fset, "source", nil),
			Error:    func(error) {},
		}
		conf.Check(dir, fset, files, info)
		for _, f := range files {
			parents := map[ast.Node]ast.Node{}
			var stack []ast.Node
			ast.Inspect(f, func(n ast.Node) bool {
				if n == nil {
					stack = stack[:len(stack)-1]
					return true
				}
				if len(stack) > 0 {
					parents[n] = stack[len(stack)-1]
				}
				stack = append(stack, n)
				return true
			})
			usage := func(n ast.Node) string {
				for {
					p := parents[n]
					switch q := p.(type) {
					case *ast.ParenExpr:
						n = q
						continue
					case *ast.IndexExpr:
						if q.X == n {
							n = q
							continue
						}
					case *ast.IndexListExpr:
						if q.X == n {
							n = q
							continue
						}
					case *ast.CallExpr:
						if q.Fun == n {
							return "call"
						}
					}
					return "reference"
				}
			}
			rel, _ := filepath.Rel(root, fset.Position(f.Pos()).Filename)
			emit := func(n ast.Node, pkg, sym string) {
				pos := fset.Position(n.Pos())
				enc.Encode(use{filepath.ToSlash(rel), pos.Line, pos.Column, pkg, sym, usage(n)})
			}
			ast.Inspect(f, func(n ast.Node) bool {
				switch x := n.(type) {
				case *ast.SelectorExpr:
					if id, ok := x.X.(*ast.Ident); ok {
						if pn, ok := info.Uses[id].(*types.PkgName); ok {
							emit(x, pn.Imported().Path(), x.Sel.Name)
							return false
						}
					}
				case *ast.Ident:
					obj := info.Uses[x]
					if obj != nil && obj.Pkg() != nil && obj.Pkg().Path() != dir && obj.Parent() == obj.Pkg().Scope() {
						emit(x, obj.Pkg().Path(), x.Name)
					}
				}
				return true
			})
		}
	}
}
