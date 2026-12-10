/**
 * The official-toolchain oracle for Go symbol facts (issue #122): compares
 * the analyzer's `resolved` symbol facts with the package-member references `go/types` binds.
 *
 *   bun tooling/go-symbol-oracle.ts --go /absolute/path/to/go [--out evidence/validation-polyglot-hardening-001/go-symbol-oracle.json]
 *
 * Corpora: controlled fixtures (standard-library imports only, written to a fresh temporary
 * directory) and standard-library packages read in place from GOROOT (a pinned toolchain, so a
 * real, varied and license-clean corpus). The oracle program (`go-symbol-oracle/main.go`) parses
 * and type-checks with `go/parser` + `go/types`; the source importer reads GOROOT. The oracle
 * type-checks exactly the non-test files the analyzer builds under its default profile
 * (linux/amd64, cgo off), so file selection — compared by `tooling/go-oracle.ts` — is not
 * re-compared here.
 *
 * Compared: the set of `(path, line, column, package, symbol, usage)` per corpus. The analyzer's
 * `ambiguous` facts and `linkname` facts are listed separately (the oracle has no counterpart),
 * never silently dropped. Isolation: fixed argv, no shell, `GOTOOLCHAIN=local`, `GOPROXY=off`,
 * `GOFLAGS=-mod=mod`, telemetry off, caches in a temporary directory; type checking runs no code.
 * Maintainer tooling: never run by tests or CI.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createGoAnalyzer } from "../packages/validation/src/go.ts";
import { GoAnalyzerSchema } from "../packages/validation/src/policy.ts";
import { openRepository } from "../packages/validation/src/repository.ts";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const GO = arg("--go");
if (!GO || !path.isAbsolute(GO)) {
  console.error(
    "usage: bun tooling/go-symbol-oracle.ts --go /absolute/path/to/go [--out file.json]",
  );
  process.exit(2);
}

const scratch = mkdtempSync(path.join(tmpdir(), "comforge-go-symbol-oracle-"));
const env = {
  PATH: path.dirname(GO),
  HOME: scratch,
  GOTOOLCHAIN: "local",
  GOPROXY: "off",
  GOFLAGS: "-mod=mod",
  GOENV: "off",
  GOTELEMETRY: "off",
  GOCACHE: path.join(scratch, "cache"),
  GOMODCACHE: path.join(scratch, "modcache"),
  GOPATH: path.join(scratch, "gopath"),
};
const goroot = spawnSync(GO, ["env", "GOROOT"], { env, encoding: "utf8" }).stdout.trim();
const version = spawnSync(GO, ["version"], { env, encoding: "utf8" }).stdout.trim();
const oracleSource = path.join(import.meta.dir, "go-symbol-oracle", "main.go");
const oracleBin = path.join(scratch, "oracle");
const build = spawnSync(GO, ["build", "-o", oracleBin, oracleSource], {
  env,
  encoding: "utf8",
  cwd: scratch,
});
if (build.status !== 0) throw new Error(`oracle build failed: ${build.stderr}`);

/** Controlled fixtures: one package per directory, standard library imports only. */
const FIXTURES: Record<string, string> = {
  "go.mod": "module example.com/oracle\n\ngo 1.24\n",
  "direct/a.go":
    'package direct\n\nimport "os"\n\nfunc f() { os.StartProcess("x", nil, nil); _ = os.Stdin }\n',
  "alias/a.go":
    'package alias\n\nimport o "os"\n\nfunc f() { (o.StartProcess)("x", nil, nil); g := o.StartProcess; _ = g }\n',
  "grouped/a.go":
    'package grouped\n\nimport (\n\t"net"\n\tstr "strings"\n)\n\nfunc f(s string) {\n\tnet.Dial("tcp", s)\n\tnet.DialTimeout("tcp", s, 0)\n\t_ = net.ParseIP(str.TrimSpace(s))\n}\n',
  "escaped/a.go": 'package escaped\n\nimport "\\x6fs"\n\nvar _ = os.Getenv\n',
  "dot/a.go":
    'package dot\n\nimport . "os"\n\nfunc f() { StartProcess("x", nil, nil); _ = Stdin; var _ File }\n',
  "shadow/a.go":
    'package shadow\n\nimport "os"\n\ntype T struct{}\n\nfunc (T) Args() {}\n\nfunc f(xs []T, v any, ch chan T) {\n\t_ = os.Args\n\tif true {\n\t\tos := T{}\n\t\tos.Args()\n\t}\n\tfor _, os := range xs {\n\t\tos.Args()\n\t}\n\tswitch os := v.(type) {\n\tcase T:\n\t\tos.Args()\n\t}\n\tselect {\n\tcase os := <-ch:\n\t\tos.Args()\n\t}\n\tfunc(os T) { os.Args() }(T{})\n\tos := os.Getenv("x")\n\t_ = os\n}\n',
  "types/a.go":
    'package types\n\nimport (\n\t"io"\n\t"os"\n\t"sync/atomic"\n)\n\ntype W struct {\n\tio.Writer\n\tf *os.File\n\tn atomic.Pointer[os.File]\n}\n\nfunc g[T io.Reader](t T) os.FileMode { return os.FileMode(0) }\n\nvar _ = atomic.Pointer[int]{}\n',
  "generic/a.go":
    'package generic\n\nimport "slices"\n\nfunc f(xs []int) { slices.Sort(xs); _ = slices.Index[[]int, int]; slices.Index[[]int](xs, 1) }\n',
  "comments/a.go":
    'package comments\n\nimport "os"\n\n// os.StartProcess in a comment\nvar s = "os.StartProcess"\n\nvar _ = os.Args\n',
};

/** Standard-library packages compared in place (GOROOT of the pinned toolchain). */
const STDLIB = [
  "os/exec",
  "net/http/httputil",
  "encoding/json",
  "flag",
  "text/template",
  "net/netip",
  "bufio",
  "io/fs",
];

interface Use {
  path: string;
  line: number;
  column: number;
  package: string;
  symbol: string;
  usage: string;
}
const keyOf = (u: Use): string =>
  `${u.path}:${u.line}:${u.column} ${u.package}.${u.symbol} ${u.usage}`;

async function compare(name: string, root: string, dirs: readonly string[]) {
  const files = dirs.flatMap((d) =>
    readdirSync(path.join(root, d))
      .filter((n) => n.endsWith(".go") && !n.endsWith("_test.go"))
      .map((n) => `${d}/${n}`),
  );
  const built: string[] = [];
  const analyzer = await createGoAnalyzer(GoAnalyzerSchema.parse({}), (o) => {
    if (o.built.some(Boolean)) built.push(o.path);
  });
  const graph = await analyzer.analyze({
    repo: openRepository(root, { git: () => ({ status: 128, stdout: "" }) }),
    files,
    symbols: true,
  });
  const run = spawnSync(oracleBin, [root, ...built.sort()], {
    env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(`oracle failed on ${name}: ${run.stderr}`);
  const oracle = new Set(
    run.stdout
      .split("\n")
      .filter(Boolean)
      .map((l) => keyOf(JSON.parse(l) as Use)),
  );
  const facts = graph.symbols ?? [];
  const resolved = new Set(
    facts
      .filter((s) => s.resolution === "resolved" && s.via !== "linkname")
      .map((s) => keyOf({ ...s, column: s.column ?? 0 })),
  );
  const onlyAnalyzer = [...resolved].filter((k) => !oracle.has(k)).sort();
  const onlyOracle = [...oracle].filter((k) => !resolved.has(k)).sort();
  return {
    corpus: name,
    files: files.length,
    built: built.length,
    oracleUses: oracle.size,
    analyzerResolved: resolved.size,
    agree: [...resolved].filter((k) => oracle.has(k)).length,
    onlyAnalyzer,
    onlyOracle,
    ambiguous: facts
      .filter((s) => s.resolution === "ambiguous")
      .map((s) => `${s.path}:${s.line} ${s.package}.${s.symbol} (${s.via})`),
    linkname: facts
      .filter((s) => s.via === "linkname")
      .map((s) => `${s.path}:${s.line} ${s.package}.${s.symbol}`),
    diagnostics: graph.diagnostics.filter((d) => d.kind !== "unsupported-syntax").length,
  };
}

const fixtureRoot = path.join(scratch, "fixtures");
for (const [p, content] of Object.entries(FIXTURES)) {
  mkdirSync(path.dirname(path.join(fixtureRoot, p)), { recursive: true });
  writeFileSync(path.join(fixtureRoot, p), content);
}
const fixtureDirs = [
  ...new Set(
    Object.keys(FIXTURES)
      .filter((p) => p.endsWith(".go"))
      .map((p) => path.dirname(p)),
  ),
].sort();
const results = [
  await compare("controlled fixtures", fixtureRoot, fixtureDirs),
  await compare(`GOROOT standard library (${STDLIB.join(", ")})`, path.join(goroot, "src"), STDLIB),
];
const record = {
  tool: "tooling/go-symbol-oracle.ts",
  toolchain: version,
  profile: "linux/amd64, cgo off, non-test files",
  results,
};
rmSync(scratch, { recursive: true, force: true });
const out = arg("--out");
const text = `${JSON.stringify(record, null, 2)}\n`;
if (out) writeFileSync(out, text);
console.log(
  results
    .map(
      (r) =>
        `${r.corpus}: ${r.files} files, oracle ${r.oracleUses}, analyzer ${r.analyzerResolved}, agree ${r.agree}, only-analyzer ${r.onlyAnalyzer.length}, only-oracle ${r.onlyOracle.length}, ambiguous ${r.ambiguous.length}`,
    )
    .join("\n"),
);
