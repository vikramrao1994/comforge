# 0011 — Go is analyzed statically by tree-sitter, and a package import is one dependency fanned out to its files

Status: accepted.

Extends [0006](0006-repository-policy-as-data.md): Go becomes the third built-in analyzer of
`@comforge/validation`, under the same policy, graph and report contracts. No new package,
command, MCP tool or policy engine.

## Context

Issue #114 asked for Go source and dependency analysis that the existing architecture and
hygiene rules can judge, with the TypeScript and Rust analyzers' properties: an optional peer
that only a policy that configures it loads, offline and read-only by default, and incomplete
facts never reported as a pass. Go differs from both existing languages in two ways that shape
the design. An import names a **package**, a directory of files, not a file. Which files form
the package depends on **build constraints** (`//go:build`, `_GOOS` file names, cgo, tags), so
"the dependencies of this repository" only exist for a stated target configuration.

## Options considered

| Option | For | Against |
|---|---|---|
| Tree-sitter Go grammar (`tree-sitter-go` `.wasm`) under the existing `web-tree-sitter` runtime, with `go.mod`, `go.work` and `vendor/modules.txt` parsed in TypeScript | the Rust analyzer's model and runtime; no native code, no Go toolchain; a 217 KB grammar; MIT | module and build rules are reimplemented, so they must be held to the go command by an oracle |
| Go's own parser in a helper binary | the language's own parser | a native binary per platform, or a Go toolchain on every consumer; a subprocess in the default path |
| `go list` from the analyzer | exact answers | runs the go command on untrusted repositories: toolchain selection (`GOTOOLCHAIN`), module downloads, `go.work` and cache outside the root; needs Go installed; violates offline-by-default |

Chosen: the first. The official toolchain is used only as an **oracle**, by maintainer tooling
(`tooling/go-oracle.ts`) on controlled fixtures and pinned public projects, never by the
analyzer.

## Decision

- **Parsing.** `tree-sitter-go` `^0.25` (`.wasm` only; install scripts not needed) with
  `web-tree-sitter` `^0.27.2`, both optional peers. A missing peer or grammar makes the analyzer
  `unavailable`, and a required unavailable analyzer makes the run `incomplete` (exit 4).
- **Build profiles.** A policy declares target profiles (`goos`, `goarch`, `cgo`, `tags`); the
  default is one, `linux/amd64` without cgo, and is printed in the coverage line. The host's
  configuration is never used. File selection follows `go/build` exactly: `//go:build` over
  `// +build`, `_GOOS`/`_GOARCH` names, files importing `"C"` only with cgo, `_`/`.` names and
  `package documentation` never built.
- **Modules.** The nearest `go.mod`, nested module boundaries, the longest module path,
  `require`, local and remote `replace` (version-qualified when the required version matches),
  `go.work` `use` and `replace` (the workspace wins), and vendor mode with a consistency check.
  Standard library paths come from a list generated from Go 1.27.5 across every platform
  (`tooling/go-stdlib.ts`), never from "no dot in the first element".
- **Graph mapping.** One import becomes one edge per file of the imported package that some
  profile builds together with the importing file (an external test package also reaches its
  package's `_test.go` files). All edges of one import share `from`, `line`, `specifier`,
  `relation` and `kind`, the new `dependencyKey`; the rules report and count a key once, and a Go
  cycle is reported once per set of packages. So a policy cannot miss a prohibited target because
  one representative file was chosen, and a package of ten files does not produce ten findings.
  An exception or known edge may name a Go import path to cover every file of the package.
- **Metadata.** `go.mod`, `go.work` and `vendor/modules.txt` are graph files (languages
  `go-mod`, `go-work`, `go-vendor`) with content digests, so a supplied graph is stale when they
  change; like Cargo manifests, they are never domain nodes. In `check`, a staged `go.mod`,
  `go.sum`, `go.work`, `go.work.sum` or `vendor/modules.txt` is relevant wherever it is.
- **Reported, never guessed.** `unresolved`: what no module, requirement or standard library
  provides. `unsupported`: invalid import paths, GOPATH mode, replacements outside the
  repository. Diagnostics: files no profile builds, symlinked Go files, malformed metadata,
  several packages in one directory, imports of another tree's `internal` package. A graph that
  reaches the edge limit is `incomplete`.

## Consequences

- No schema changes: `comforge-dependency-graph/v1` and `comforge-validation-report/v1` are
  unchanged; the policy schema gains the additive, optional `analyzers.go`.
- Shared rule changes, held by the existing TypeScript and Rust tests: findings, matrix counts and
  cycle signatures are per dependency key. For TypeScript and Rust every edge already has its own
  key, so their output is unchanged. One pre-existing defect is fixed on the way: the hygiene
  `import-restriction` text prefilter skipped every file for an anchored specifier pattern
  (`^lodash$`), so such a rule never fired; it no longer prefilters anchored patterns or Go files.
- With several profiles, edges are a union. No edge links files of mutually exclusive profiles,
  but a file-level path through files every profile builds can still mix profiles; a policy that
  needs one configuration cycle-free declares that profile alone.
- Compiler legality is out of scope; `internal` visibility is the one rule surfaced, as a
  diagnostic. `//go:embed`, cgo directives, assembly and external modules' code are not
  analyzed.
- Evidence and measurements: [validation-go-001](../reports/validation-go-001.md).
