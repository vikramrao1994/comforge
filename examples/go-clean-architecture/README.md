# Go clean-architecture reference

A Go service (`example.com/acme/widgets`) in clean-architecture layers, checked by one
[`@comforge/validation`](https://github.com/vikramrao1994/comforge/tree/main/packages/validation#readme)
architecture policy, `comforge.architecture.json`. The Go analyzer reads the source and `go.mod`
itself: no Go toolchain, no module download, no build.

> **Unreleased.** The Go analyzer is in the repository, not yet in a published
> `@comforge/validation` (the current release, 0.4.0, has the TypeScript and Rust analyzers
> only; with it this policy is refused as invalid). The output below is from the candidate source
> build. It will be recaptured from the published packages when the release ships.

| Path | Domain | May import |
|---|---|---|
| `cmd/api/main.go` | `cmd` (composition root) | `transport`, `application`, `infrastructure` |
| `internal/transport/http.go` | `transport` | `application` |
| `internal/application/catalog.go` | `application` | `domain` |
| `internal/domain/widget.go` | `domain` | nothing |
| `internal/infrastructure/store.go` | `infrastructure` (the only `database/sql` user) | `domain` |

The domain declares the port (`domain.WidgetStore`); the infrastructure implements it; `cmd/api`
wires the two. Dependencies point inward.

## Run it

```sh
npm install @comforge/cli @comforge/validation web-tree-sitter tree-sitter-go
npx comforge architecture validate
```

```text [output]
comforge architecture: pass — 0 error(s), 0 warning(s), 5 rule(s)
coverage go: complete, 7/7 parsed, 0 unresolved, 0 unsupported
```

The seven files are the six `.go` files and `go.mod`, which the analyzer lists because module
resolution depends on it (a changed `go.mod` makes an exported graph stale).

## A forbidden dependency

Add `internal/domain/audit.go`, which reaches from the domain into the database layer:

```go [internal/domain/audit.go]
package domain

import (
	"database/sql"

	"example.com/acme/widgets/internal/infrastructure"
)

// Audit records a lookup (the wrong way: the domain reaches into the database layer).
func Audit(db *sql.DB, id string) { _ = infrastructure.NewWidgetStore(db) }
```

```text [output]
comforge architecture: fail — 3 error(s), 0 warning(s), 5 rule(s)
ERROR cycles internal/domain/audit.go
  file-level dependency cycle: internal/domain/audit.go -> internal/infrastructure/store.go -> internal/domain/audit.go
ERROR layer-dependencies internal/domain/audit.go:6
  imports "internal/infrastructure/store.go" (runtime import) — domain -> infrastructure is not in domain's mayImport. The model; imports no other layer.
  fix: Depend inward: define a port in internal/domain and implement it in internal/infrastructure; cmd/api wires the two.
ERROR sql-only-in-infrastructure internal/domain/audit.go:4
  depends on "database/sql", which this policy forbids for cmd/**/*.go, internal/transport/**/*.go, internal/application/**/*.go, internal/domain/**/*.go
  fix: Only internal/infrastructure talks to the database.
coverage go: complete, 8/8 parsed, 0 unresolved, 0 unsupported
```

The exit status is 1. One import is one finding, however many files the imported package has. The cycle is
the one the Go compiler would also refuse (`import cycle not allowed`); the policy reports it
before a build does. Staged, the same change fails `npx comforge architecture check` (exit 1).

**Remediation:** keep the domain free of I/O. Declare what it needs as an interface in
`internal/domain`, implement it in `internal/infrastructure`, and pass the implementation in from
`cmd/api`, as `domain.WidgetStore` already does.

## Verify and clean up

Remove the file (and unstage it, if you staged it), then validate again:

```sh
git reset internal/domain/audit.go; rm internal/domain/audit.go
npx comforge architecture validate   # pass, exit 0
```

The analyzer only reads: it never writes `go.mod`, `go.sum` or any other file.

## Build profiles

Build constraints (`//go:build`, `_linux.go` names, cgo) are evaluated for the profiles the
policy declares; here one, `linux/amd64` without cgo. A file no declared profile builds is
reported as a coverage warning, not silently skipped: add a profile, or acknowledge the file in
`coverage.acknowledged` with a reason.
