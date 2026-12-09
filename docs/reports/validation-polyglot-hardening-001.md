# validation-polyglot-hardening-001: fail-closed analyzer coverage, Go symbol usage, Rust qualified paths

Issue #122. Base `25de1aa01225a4d8a0423bbd2c4edb9f7b14cabf`; published baseline
`@comforge/validation` 0.5.0 with `@comforge/cli` 0.18.3 (the harness's pins). Design:
[decision 0012](../decisions/0012-required-coverage-and-symbol-facts.md). Raw artifacts:
[evidence](../../evidence/validation-polyglot-hardening-001/README.md).

Labels: **measured** (a recorded run), **derived** (computed from measured values),
**unverified** (not run here).

## Summary

| Defect | Published 0.5.0 (measured) | Candidate (measured) |
|---|---|---|
| `coverage.require: ["go"]`, `analyzers: {}`, a forbidden `database/sql` import | `pass`, exit 0 | `incomplete`, exit 4, reason names `analyzers.go` and the fix; coverage `go=missing`; `check` and `plan` too |
| `os.StartProcess` in the kernel, `net.DialTimeout` in the parser; `os.Stdin`, `net.ParseIP` allowed | not expressible: package-level rules flag the `os`/`net` import line, legitimate uses included; the `symbol-usage` policy is refused (exit 2) | `symbol-usage` findings at `supervisor.go:12` and `parse.go:12`; no finding for `os.Stdin`, `net.SplitHostPort`, `net.ParseIP` |
| Rust `std::net::TcpStream::connect` without `use` under `restricted-dependency` `std::net` | no finding | finding at `crates/engine/src/engine.rs:8`; `std::cmp::max` allowed |

Transcripts: [published](../../evidence/validation-polyglot-hardening-001/baseline-published.json),
[candidate](../../evidence/validation-polyglot-hardening-001/candidate.json). The fixture is
sanitized: no consumer code or data, only the policy shapes the consumer report described.

## A — Baseline and audit

- **Coverage** (`engine.ts` `evaluateCoverage`, 0.5.0): `required = require ?? configured`, then a
  reason only for each *graph analyzer record* that is `unavailable` and required. A required id
  with no record (never configured) produced nothing. Hygiene evaluated coverage only when an
  import rule built a graph, so a hygiene `require` without such a rule was never checked, and
  `check` skipped before any coverage evaluation.
- **Precedence** (`contracts.ts` `buildReport`): errors → `fail` before reasons → `incomplete`.
  Kept, and now documented on the `Outcome` type and in the README.
- **Go** (`go.ts`): imports only (`import_spec` path, no names); the Go report already stated no
  type checking and no symbol imports. **Rust** (`rust.ts`): `use`, `extern crate`, `mod`,
  `include!`; no expression or type paths. **Hygiene `restricted-symbol-import`**: matches names
  in import syntax; left unchanged (decision 0012).
- Toolchains on the measuring host: Go 1.27.5 darwin/arm64, cargo 1.99.1, Bun 1.4.1, Node 26.3.0.

## B — Required analyzer coverage

Implemented in `engine.ts` (`requiredAnalyzers`, `unconfiguredRequired`, `evaluateCoverage`),
shared by both engines. The truth table is in the
[package README](../../packages/validation/README.md#required-analyzers-coveragerequire) and is
tested case by case in `packages/validation/test/coverage.test.ts` (26 tests): the adoption
case; each analyzer individually; partial mixed configuration; error precedence; absent grammar
and failed initialization; a limit with `parseFailures: "ignore"`; malformed source; an empty
scope (pass, `files: 0`, warning `coverage/empty-required-analyzer` only with an explicit
`require`); `require: []`; duplicate and unknown ids (policy errors, exit 2); `check` with an
irrelevant change, a relevant change, and the staged policy change that removes the
configuration; `plan`; a supplied graph without the required analyzer; a supplied graph standing
in for an unconfigured analyzer; a stale graph; and the hygiene engine with and without import
rules and `relevantPaths`.

Behaviour changes, summarized in the release intent and listed in full in decision 0012:
- A policy that passed with an unconfigured required analyzer now exits 4.
- A supplied graph that omits a configured analyzer is `incomplete`, even without an explicit
  `require`.
- With an explicit `require`, hygiene loads each required analyzer no import rule ran, so an
  unavailable one is `incomplete`.
- Duplicate `require` ids are refused (exit 2).

A TypeScript or Go policy that uses neither `coverage.require` nor `symbol-usage` keeps
byte-identical output on a graph the engine computes (independent contracts review). Rust
policies do not: see D. All 376 validation tests that existed before this change pass unmodified.
They are part of the suites recorded in
[validation.txt](../../evidence/validation-polyglot-hardening-001/validation.txt).

## C — Go symbol usage

`goSymbols.ts` walks the tree-sitter syntax tree with Go's scopes. The analyzer binds the raw uses
to canonical import paths after it resolves the imports. `symbol-usage` in `architecture.ts`
judges them. The semantics and limits are in decision 0012 and the README. Tests are in
`packages/validation/test/goSymbols.test.ts` (46).

- **Blocked:** a direct call; alias; grouped; escaped and raw-string import paths; a
  parenthesized callee; a function value; an assignment; an argument; a dot import; a use before
  a later shadowing declaration; the right-hand side of a shadowing `:=`; `//go:linkname`;
  `net.Dial` and `net.DialTimeout`; a generic instantiation (`call`); a chained selector; two
  rule entries naming one package.
- **Allowed:** `os.Stdin`, `os.Getenv`; parameters, nested locals, range, type-switch, `select`,
  receivers, named results, type parameters and closure parameters named `os`; the same member of
  an unrelated import path; a local package named `os`; comments and strings; a struct field named
  `StartProcess`; uses outside `from`.
- **Incomplete:** two dot imports; a dot import's composite-literal key; an unaliased import of an
  unread module; the analyzer not configured; invalid syntax; hostile nesting; a graph produced
  without symbol facts.
- **Also:** test files are `test` facts (`ignoreKinds`); build-excluded files have no facts and
  are coverage gaps (`coverage.unsupported: "incomplete"` fails closed); `check` judges the staged
  file; exceptions and unused exceptions; round trip through an exported graph; dependency edges
  identical with and without symbol facts; facts produced only when a rule needs them.

**Oracle** (measured; [record](../../evidence/validation-polyglot-hardening-001/go-symbol-oracle.json)):
`tooling/go-symbol-oracle.ts` type-checks with `go/parser` and `go/types` (Go 1.27.5; offline,
fixed argv) exactly the files the analyzer builds. It compares
`(path, line, column, package, member, usage)`.

| Corpus | Files | `go/types` uses | Analyzer `resolved` | Agree | Analyzer only | Oracle only | Ambiguous |
|---|---|---|---|---|---|---|---|
| Controlled fixtures | 9 | 26 | 26 | 26 | 0 | 0 | 0 |
| GOROOT `os/exec`, `net/http/httputil`, `encoding/json`, `flag`, `text/template`, `net/netip`, `bufio`, `io/fs` | 49 | 1,438 | 1,400 | 1,400 | 0 | 38 | 13 |

The 38 oracle-only uses are all uses of the 13 imports the analyzer reports as `ambiguous`. These
are standard-library `internal/…` and vendored `golang.org/x/…` packages, whose names come from
source the analyzer does not read. A rule restricting one of them is therefore `incomplete`, not
clean. No analyzer fact disagrees with the type checker.

A first run differed only because `goexperiment.jsonv2` build tags selected different files.
File selection is already compared by `tooling/go-oracle.ts`, so this oracle now type-checks
exactly the analyzer's file set and compares binding alone.

## D — Rust qualified paths

`rust.ts` phase 3 (`qualifiedPaths`) reuses the `use` resolver (`resolveSegments`). The
independent review compared the refactor against the base line by line and confirmed it does not
change `use` results. Tests are in `packages/validation/test/rustPaths.test.ts` (20). They cover:

- network and process access with no `use`;
- types, trait bounds, generic arguments, `impl Trait for`, fully qualified syntax and turbofish;
- attribute and macro arguments, but not strings, comments or `macro_rules!` bodies;
- declared, renamed and `extern crate`-aliased crates;
- `crate`/`self`/`super` and child modules, resolving to files;
- a local module named `std`;
- `use` aliases standing for their paths (`use std as s`, `use ::std::process as proc`), and local
  types and generic parameters;
- block-scoped shadowing, and functions, constants or statics named like a crate (they do not
  shadow it);
- an unaliased `extern crate std;`;
- a module declared in a function body;
- repeated paths (one edge each), and `use` prefixes that must not hide longer paths;
- a local `use super::*`;
- malformed source, hostile nesting and a 20,000-segment path;
- `restricted-dependency` blocking `std::net` and `std::process` while allowing `std::cmp`, with
  one finding per file and pattern, and a pattern longer than the `use`;
- a supplied graph without `qualified-paths`: incomplete only when a rule reads edges.

The real-`cargo` polyglot reference repository (`examples/validation-consumer`) passes with the
exact findings its test pins (`packages/validation/test/polyglot.test.ts`, 7). No rustc oracle
was run (unverified against rustc): the facts are syntactic paths, resolved by Cargo metadata and
the module tree the analyzer already used.

Rust output changes for every Rust policy:
- new `path` edges, which change coverage edge counts and can produce `unresolved` warnings for
  `crate::`/`self::`/`super::` paths;
- `facts: ["qualified-paths"]` on the analyzer record;
- new findings wherever a path crosses a domain or names a restricted crate;
- hygiene `import-restriction` messages for a `path` edge still say "imports".

## E — Compatibility, safety and performance

- **Graph:** still `comforge-dependency-graph/v1`, with additive `analyzers[].facts`, `symbols`
  and the `path` relation. Readers older than this release refuse graphs carrying them (exit 2).
  That is every graph with a Rust analyzer. Older graphs are `incomplete` only for rules that read
  what they lack, and `symbols` paths are covered by the supplied-graph stray-fact check.
- **Types:** public unions widen (`EdgeRelation`, `AnalyzerCoverage.status`, `ArchitectureRule`).
- **Safety:** no new process, network or file write. The Rust analyzer still runs only
  `cargo metadata --no-deps --offline`, and the Go analyzer runs nothing. Path extraction is
  iterative. Nesting depth, facts per file and per graph, and Rust edges are bounded, and reaching
  a bound is a `limit` (incomplete).
- **Consumers:**
  - The packed tarball runs the sanitized fixture under Node and Bun
    (`tests/validation/consumerInstall.test.ts`).
  - The workspace CLI drives five cases in `tests/validation/adoptionRegression.test.ts`:
    - `validate`: exit 1;
    - the unconfigured policy under `validate`, `check` and `plan`: exit 4 each;
    - graph export and re-import: exit 1;
    - a malformed policy: exit 2.
  - CI and the pre-commit hooks use the same CLI exit path.
  - Dependencies are unchanged: `yaml`, `zod`, and the same optional peers.

**Performance**
([record](../../evidence/validation-polyglot-hardening-001/performance.json); tokio
[record](../../evidence/validation-polyglot-hardening-001/performance-tokio.json); Apple Silicon,
Bun 1.4.1, raw samples included):
- **Budget,** declared before measuring: candidate warm median within 15% of published on
  unaffected workloads.
- **Measurements** are taken after the review fixes. Cold runs alternate between versions. The
  published version runs compiled `dist`; the candidate runs TypeScript source, a bias against the
  candidate.

| Workload | Files | Published warm / cold median (ms) | Candidate warm / cold median (ms) | Warm change | Peak RSS published → candidate | Retained heap (MiB) |
|---|---|---|---|---|---|---|
| TypeScript, this repository's `packages/*/src` (unaffected) | 159 | 289.3 / 539.1 | 295.2 / 542.1 | +2.0% | 362 → 358 MiB | 31 → 32 |
| Go, 6 GOROOT packages, no symbol rule (unaffected) | 273 | 273.4 / 305.6 | 276.3 / 306.0 | +1.1% | 179 → 179 MiB | 73 → 73 |
| Go with symbol facts (new, opt-in) | 273 | — | 386.8 / 425.3 | +40.0% vs. candidate without the rule (derived) | 535 MiB | 78 |
| Rust, `aho-corasick` 1.1.5 (affected) | 32 | 119.7 / 150.0 | 150.3 / 177.9 | +25.6% | 345 → 473 MiB | 70 → 90 |
| Rust, `tokio` 1.54.1 (affected) | 573 | 579.7 / 623.7 | 688.0 / 726.6 | +18.7% | 502 → 636 MiB | 283 → 284 |

- **Unaffected workloads** are within budget. The TypeScript analyzer is unchanged; its +2.0% is
  run-to-run variation (the first run, before the review fixes, measured −0.1%).
- **Rust.** The cost pays for qualified paths, which are dependency facts and so always
  collected: 124 more edges on `aho-corasick`, 1,271 on `tokio`. Warm Rust runs include one
  `cargo metadata` each.
- **Go symbol facts** cost only policies with a `symbol-usage` rule. The peak-RSS growth is
  transient allocation from materializing tree-sitter nodes: the retained heap grows 5 MiB. A
  cursor-based walk would lower the peak; it is not done here.
- **Package** ([record](../../evidence/validation-polyglot-hardening-001/package-impact.json)):
  unpacked +83,499 bytes (+13.3%), measured after the review fixes. There is one new module,
  `dist/goSymbols.{js,d.ts}`.

## Residual limitations

- Go symbol facts are syntactic. The following are out of scope and documented: reachability
  through other packages (`os/exec`), reflection, `unsafe`, assembly, cgo, and dataflow (a
  function value's later calls). Restrict those packages with `restricted-dependency`.
- Go: a file no declared profile builds has no facts; a selector on an import with a malformed
  path literal is not bound (the import is reported `unsupported`). With
  `parseFailures: "warn"` a symbol rule reads a recovered syntax tree.
- An unaliased import of a package the analyzer does not read (another module,
  standard-library `internal`, vendored code) has no known name. A rule restricting it is
  `incomplete` until the import is given an explicit name.
- Rust: no macro expansion and no `#[cfg]` evaluation. Paths produced by expansion, `$crate`
  paths in `macro_rules!`, names an external glob brings into scope, and sibling modules reached
  through a local glob are not seen. `self::`/`super::` inside a module declared in a function
  body are reported unsupported, not resolved. Paths in macro token trees are read syntactically,
  which can over-report (the safe direction).
- The CLI's `architecture --help` text still names TypeScript and Rust only. Its peer pin on
  `@comforge/validation` moves to the new version in the release round (skill
  `contributor-release`), not here.
- Publishing, deploying and merging were not done and are not authorized by this issue.

## Reviews

Two independent read-only reviews ran on the candidate diff: correctness and security, and
performance and contracts. The first attempt used the `repository-explorer` role. Its guard
refuses reads outside the primary checkout, so it inspected nothing. Its empty result was not
counted as a review. Both reviews were rerun by read-only reviewers that could read the
initiative checkout. Each finding and what was done:

| Finding (review) | Resolution |
|---|---|
| Two `symbols` entries for one package overwrite each other, so a forbidden member passed (correctness, blocking) | merged per package; test "review B1" |
| `extern crate std;` hid every `std::` path (correctness) | an unaliased extern crate binds nothing; test "review S1" |
| a function, const or static named like a crate shadowed it (correctness) | only type-namespace items bind; test "review S2" |
| paths in a module declared in a function body were never walked (correctness) | walked with its own scope; `self`/`super` there reported unsupported; test "review S3" |
| `use std as s; s::net::…` was invisible (correctness) | `use` bindings stand for their paths; test "review S4" |
| a 20,000-segment path overflowed the stack (correctness) | path extraction iterative; overflow guarded as a `limit`; Rust edges capped; test "review S5" |
| hygiene passed when a required analyzer no import rule needed was unavailable (correctness) | hygiene loads required analyzers to establish availability; test "review S6" |
| a `use` prefix hid longer paths (follows from S1, S4) | analyzer no longer dedups against `use` prefixes; the rules collapse `path` findings per file and pattern |
| "byte-identical output" claim too broad; Rust and hygiene effects undocumented (contracts) | claim scoped; effects listed here, in the README, decision 0012 and the release intent |
| an older Rust graph was incomplete even when no rule reads edges; hygiene had no check (contracts) | reason only with an edge-reading rule over Rust files, in both engines; tested |
| a supplied graph omitting a configured analyzer is newly incomplete (contracts) | kept as intended fail-closed behaviour; documented |
| Rust graphs from this release are unreadable by 0.5.x (contracts) | documented ("every graph with a Rust analyzer") |
| widened public unions (contracts) | listed in the release intent and decision 0012 |
| `compareSymbols` lacked tie-breaks; one `limited` flag for two limits (contracts) | total order; separate flags |
| `covered()` scanned all edges per path; exceptions scanned per fact (performance) | replaced by a set of reached module files; exceptions indexed by key; `typeParameterNames` only on generic items |
| benchmark not interleaved, Rust corpus too small, heap claim without artifact (performance) | cold runs alternate; `tokio` (573 files) added; retained heap recorded per run |
| missing evidence (`validation.txt`), "Pending" sections, garbled oracle sentence (contracts) | recorded and rewritten |

Not changed:
- Go files no profile builds stay coverage gaps (default `warn`): the policy is judged for the
  declared profiles, and `coverage.unsupported: "incomplete"` fails closed.
- `parseFailures: "warn"` remains the consumer's stated choice.

## Validation

Commands and results on the delivered head are in
[validation.txt](../../evidence/validation-polyglot-hardening-001/validation.txt):
`bun run lint`, `bun run typecheck`, `bun run validate` and `bun run test`. In an earlier
full-suite run, `tests/release/multiPackage.test.ts` "a release build refuses the unreleased
placeholder version" failed once. `npm pack` was killed (status null) after 177 s under
full-suite load. Rerun alone, it passes. The `@comforge/github` package it builds is untouched by
this change.
