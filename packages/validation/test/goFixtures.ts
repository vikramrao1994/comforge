/**
 * Controlled Go fixtures, shared by the analyzer tests (`go.test.ts`) and the official-toolchain
 * oracle (`tooling/go-oracle.ts`), so both judge exactly the same trees. Each fixture is a whole
 * repository: path → content. Fixtures marked `oracle: true` are valid input to `go list`.
 */

export interface GoFixture {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  /** Whether the official toolchain oracle compares this fixture. */
  readonly oracle: boolean;
  /** Module directories `go list` runs in (one per main module or workspace). */
  readonly roots: readonly string[];
}

const go = (lines: string[]): string => `${lines.join("\n")}\n`;

/** One module: clean architecture, every import form, tests, build constraints, cgo. */
export const SINGLE: GoFixture = {
  name: "single-module",
  oracle: true,
  roots: [""],
  files: {
    "go.mod": go([
      "// The application module.",
      "module example.com/app",
      "",
      "go 1.22",
      "",
      "require (",
      "\tgithub.com/lib/pq v1.10.9 // indirect",
      ")",
    ]),
    "cmd/api/main.go": go([
      "// Command api is the composition root.",
      "package main",
      "",
      'import "fmt"',
      "",
      "import (",
      '\th "net/http"',
      "",
      '\t"example.com/app/internal/transport"',
      '\t_ "github.com/lib/pq"',
      ")",
      "",
      "func main() { fmt.Println(h.StatusOK, transport.Handler()) }",
    ]),
    "internal/transport/http.go": go([
      "package transport",
      "",
      'import "example.com/app/internal/application"',
      "",
      "func Handler() string { return application.Run() }",
    ]),
    "internal/application/service.go": go([
      "package application",
      "",
      "import (",
      '\t"context"',
      '\t. "strings"',
      "",
      '\t"example.com/app/internal/domain"',
      ")",
      "",
      "var _ = context.Background",
      "",
      'func Run() string { return ToUpper(domain.Name("svc")) }',
    ]),
    "internal/domain/model.go": go([
      "package domain",
      "",
      'import "errors"',
      "",
      'var ErrEmpty = errors.New("empty")',
      "",
      "func Name(s string) string { return s }",
    ]),
    "internal/domain/rules.go": go(["package domain", "", "const Limit = 3"]),
    "internal/domain/model_test.go": go([
      "package domain",
      "",
      'import "testing"',
      "",
      'func TestName(t *testing.T) { _ = Name("x") }',
    ]),
    "internal/domain/export_test.go": go(["package domain", "", "var ExportedLimit = Limit"]),
    "internal/domain/model_ext_test.go": go([
      "package domain_test",
      "",
      "import (",
      '\t"testing"',
      "",
      '\t"example.com/app/internal/domain"',
      ")",
      "",
      "func TestExt(t *testing.T) { _ = domain.ExportedLimit }",
    ]),
    "internal/infrastructure/db.go": go([
      "package infrastructure",
      "",
      "import (",
      '\t"database/sql"',
      "",
      '\t"example.com/app/internal/domain"',
      ")",
      "",
      "var _ = sql.ErrNoRows",
      "var _ = domain.Limit",
    ]),
    "internal/infrastructure/db_linux.go": go([
      "package infrastructure",
      "",
      'import "syscall"',
      "",
      "var _ = syscall.Getpid",
    ]),
    "internal/infrastructure/db_windows.go": go([
      "package infrastructure",
      "",
      'import "golang.org/x/sys/windows"',
      "",
      "var _ = windows.Handle(0)",
    ]),
    "internal/infrastructure/tagged.go": go([
      "//go:build integration && !windows",
      "",
      "package infrastructure",
      "",
      'import "os"',
      "",
      "var _ = os.Getpid",
    ]),
    "internal/infrastructure/legacy.go": go([
      "// +build ignore",
      "",
      "package main",
      "",
      'import "log"',
      "",
      'func main() { log.Print("generator") }',
    ]),
    "internal/infrastructure/native.go": go([
      "package infrastructure",
      "",
      "// #include <stdlib.h>",
      'import "C"',
      "",
      "var _ = C.free",
    ]),
    "internal/infrastructure/raw.go": go([
      "package infrastructure",
      "",
      "import (",
      "\tdomainalias `example.com/app/internal/domain`",
      '\t"\\x65rrors"',
      ")",
      "",
      "var _ = domainalias.Limit",
      'var _ = errors.New("x")',
    ]),
    "internal/infrastructure/docs.go": go([
      "// Package documentation is ignored by the go command.",
      "package documentation",
    ]),
    "internal/infrastructure/_scratch.go": go(["package infrastructure", "", 'import "os"']),
    "internal/missing/use.go": go([
      "package missing",
      "",
      'import "example.com/app/internal/absent"',
      "",
      "var _ = absent.X",
    ]),
    "internal/missing/nodot.go": go([
      "package missing",
      "",
      'import "notstd/pkg"',
      "",
      "var _ = pkg.X",
    ]),
    "internal/missing/unrequired.go": go([
      "package missing",
      "",
      'import "github.com/other/thing"',
      "",
      "var _ = thing.X",
    ]),
  },
};

/** Nested modules with overlapping paths, a go.work, local replacements and internal packages. */
export const WORKSPACE: GoFixture = {
  name: "workspace",
  oracle: true,
  roots: ["services/api", "libs/shared", "tools"],
  files: {
    "go.work": go([
      "go 1.22",
      "",
      "use (",
      "\t./services/api",
      "\t./libs/shared // the shared library",
      ")",
      "",
      "replace example.com/kit => ./third_party/kit",
    ]),
    "services/api/go.mod": go([
      "module example.com/api",
      "",
      "go 1.22",
      "",
      "require (",
      "\texample.com/shared v0.0.0",
      "\texample.com/kit v1.0.0",
      ")",
      "",
      'replace example.com/kit v1.0.0 => "../../vendored-kit"',
    ]),
    "services/api/main.go": go([
      "package main",
      "",
      "import (",
      '\t"example.com/api/handlers"',
      '\t"example.com/kit/log"',
      '\t"example.com/shared/model"',
      ")",
      "",
      "func main() { handlers.Serve(model.User{}); log.Print() }",
    ]),
    "services/api/handlers/serve.go": go([
      "package handlers",
      "",
      'import "example.com/shared/model"',
      "",
      "func Serve(model.User) {}",
    ]),
    "services/api/handlers/leak.go": go([
      "package handlers",
      "",
      'import "example.com/shared/internal/secret"',
      "",
      "var _ = secret.Key",
    ]),
    "libs/shared/go.mod": go(["module example.com/shared", "", "go 1.22"]),
    "libs/shared/model/user.go": go([
      "package model",
      "",
      'import "example.com/shared/internal/secret"',
      "",
      "type User struct{ ID string }",
      "",
      "var _ = secret.Key",
    ]),
    "libs/shared/internal/secret/key.go": go(["package secret", "", 'const Key = "k"']),
    "third_party/kit/go.mod": go(["module example.com/kit", "", "go 1.22"]),
    "third_party/kit/log/log.go": go(["package log", "", "func Print() {}"]),
    "vendored-kit/go.mod": go(["module example.com/kit", "", "go 1.22"]),
    "vendored-kit/log/log.go": go(["package log", "", "func Print() {}"]),
    "tools/go.mod": go(["module example.com/api/tools", "", "go 1.22"]),
    "tools/gen/gen.go": go([
      "package gen",
      "",
      'import "example.com/api/handlers"',
      "",
      "var _ = handlers.Serve",
    ]),
  },
};

/** A single module with local replacements, nested module boundaries and vendoring. */
export const REPLACE: GoFixture = {
  name: "replace-and-vendor",
  oracle: true,
  roots: ["app", "vend"],
  files: {
    "app/go.mod": go([
      "module example.com/app",
      "",
      "go 1.22",
      "",
      "require (",
      "\texample.com/lib v1.2.3",
      "\texample.com/remote v1.0.0",
      ")",
      "",
      "replace example.com/lib => ../lib",
      "replace example.com/remote => example.com/fork v1.0.1",
    ]),
    "app/main.go": go([
      "package main",
      "",
      "import (",
      '\t"example.com/app/nested/inner"',
      '\t"example.com/lib/util"',
      '\t"example.com/remote/api"',
      ")",
      "",
      "func main() { util.Do(); api.Call(); inner.X() }",
    ]),
    "app/nested/go.mod": go(["module example.com/app/nested", "", "go 1.22"]),
    "app/nested/inner/inner.go": go(["package inner", "", "func X() {}"]),
    "lib/go.mod": go(["module example.com/lib", "", "go 1.22"]),
    "lib/util/util.go": go(["package util", "", "func Do() {}"]),
    "vend/go.mod": go([
      "module example.com/vend",
      "",
      "go 1.22",
      "",
      "require github.com/acme/widget v1.4.0",
    ]),
    "vend/vendor/modules.txt": go([
      "# github.com/acme/widget v1.4.0",
      "## explicit; go 1.20",
      "github.com/acme/widget",
    ]),
    "vend/vendor/github.com/acme/widget/widget.go": go(["package widget", "", "func W() {}"]),
    "vend/main.go": go([
      "package main",
      "",
      "import (",
      '\t"github.com/acme/widget"',
      '\t"github.com/acme/widget/sub"',
      ")",
      "",
      "func main() { widget.W(); sub.S() }",
    ]),
  },
};

/** Inputs the go command rejects or this analyzer cannot resolve: never a silent pass. */
export const BROKEN: GoFixture = {
  name: "broken",
  oracle: false,
  roots: [""],
  files: {
    "go.mod": go(["module example.com/broken", "", "go 1.22", "", "require (", "\tx v1"]),
    "bad/syntax.go": go(["package bad", "", "func ( {"]),
    "bad/constraint.go": go(["//go:build linux &&", "", "package bad"]),
    "bad/twice.go": go(["//go:build linux", "//go:build darwin", "", "package bad"]),
    "bad/paths.go": go([
      "package bad",
      "",
      "import (",
      '\t"../escape"',
      '\t"a//b"',
      '\t"bad\\qescape"',
      '\t"with space/x"',
      ")",
    ]),
    "loose/main.go": go(["package main"]),
  },
};

export const GO_FIXTURES: readonly GoFixture[] = [SINGLE, WORKSPACE, REPLACE, BROKEN];

/**
 * External modules the oracle serves from a local file proxy (`GOPROXY=file://…`), so the go
 * command can load every required module offline. The analyzer never reads them: it classifies
 * these imports as `external` from go.mod alone.
 */
export const GO_PROXY_MODULES: readonly {
  readonly path: string;
  readonly version: string;
  readonly files: Readonly<Record<string, string>>;
}[] = [
  {
    path: "github.com/lib/pq",
    version: "v1.10.9",
    files: { "go.mod": "module github.com/lib/pq\n\ngo 1.13\n", "pq.go": "package pq\n" },
  },
  {
    // The workspace fixture requires its own workspace module at v0.0.0. The go command still
    // reads that version's go.mod while pruning the module graph, though the workspace provides
    // the package; served here so the oracle loads the graph offline.
    path: "example.com/shared",
    version: "v0.0.0",
    files: { "go.mod": "module example.com/shared\n\ngo 1.22\n" },
  },
  {
    path: "example.com/fork",
    version: "v1.0.1",
    files: {
      "go.mod": "module example.com/remote\n\ngo 1.22\n",
      "api/api.go": "package api\n\nfunc Call() {}\n",
    },
  },
];
