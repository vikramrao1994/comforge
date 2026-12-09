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
`packages/validation/test/goSymbols.test.ts` (46 at the first delivery; 51 after the revision).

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
change `use` results. Tests are in `packages/validation/test/rustPaths.test.ts` (20 at the first delivery; 35 after the revision). They cover:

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
  and the `path` relation. The decision against a schema bump is in decision 0012.
  Compatibility, measured both ways with the published and candidate CLIs
  ([record](../../evidence/validation-polyglot-hardening-001/graph-compat.json)):

  | Policy | Writer → reader | Result |
  |---|---|---|
  | Go + Rust | candidate → published 0.5.0 | refused: exit 1, `validation-failed`, naming `facts` and `relation` |
  | Go + Rust | published 0.5.0 → candidate | `incomplete`, exit 4: "the supplied graph's rust analyzer does not declare qualified-path facts" |
  | Go + Rust | candidate → candidate | judged: `fail`, exit 1, on the real finding |
  | Go only | candidate ↔ published | readable both ways and judged: exit 1, on the real finding |

  Every graph with a Rust analyzer declares `facts`, so 0.5.x readers refuse it. Stale digests,
  missing fact families and round trips are covered by the test suites.
- **Types:** public unions widen (`EdgeRelation`, `AnalyzerCoverage.status`, `ArchitectureRule`).
- **Safety:** no new process, network or file write. The Rust analyzer still runs only
  `cargo metadata --no-deps --offline`, and the Go analyzer runs nothing. Path extraction is
  iterative. Nesting depth, facts per file and per graph, and Rust edges are bounded, and reaching
  a bound is a `limit` (incomplete). Cursors are released on every exit.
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

**Performance** (measured, [record](../../evidence/validation-polyglot-hardening-001/performance.json);
tokio [record](../../evidence/validation-polyglot-hardening-001/performance-tokio.json); Apple
Silicon, Bun 1.4.1, raw samples included):
- **Budget,** declared before measuring: candidate warm median within 15% of published on
  unaffected workloads.
- **Run:** candidate commit `45859f7`, tree `3446ccb`. The tokio record says "dirty" only because
  the first run had just written `performance.json`.
- **Arms:** published 0.5.0 (compiled `dist`), the reviewed head `8c4bb23`, and the candidate. The
  last two run TypeScript source under the same runtime.
- **Method:** every round alternates between arms, with 3 warm children (10 analyses each after a
  warm-up) and 5 cold children per arm. Each child's peak RSS and retained heap are recorded, with
  digests of the edges and symbol facts each arm produced.

| Workload | Files | Warm median ms (published / reviewed / candidate) | Cold median ms (same) | Peak RSS MiB, warm children (same) | Output |
|---|---|---|---|---|---|
| TypeScript, `packages/*/src` (unaffected) | 159 | 287.6 / 289.6 / 291.5 | 528.0 / 520.2 / 528.6 | 355–362 / 354–363 / 346–358 | identical edge digest, 817 edges |
| Go, 6 GOROOT packages, no symbol rule (unaffected) | 273 | 265.7 / 266.0 / 266.9 | 298.9 / 299.1 / 298.7 | 172–181 / 171–174 / 169–183 | identical edge digest, 839 edges |
| Go with symbol facts (opt-in) | 273 | — / 372.6 / 366.2 | — / 410.1 / 418.2 | — / 509–529 / 378–393 | identical symbol digest: 6,298 facts, 6,198 resolved, in both |
| Rust, `aho-corasick` 1.1.5 | 32 | 115.2 / 147.2 / 141.0 | 144.5 / 173.6 / 184.1 | 335–366 / 422–438 / 307–319 | 296 / 420 / 434 edges |
| Rust, `tokio` 1.54.1 | 573 | 555.7 / 654.1 / 636.1 | 606.7 / 709.9 / 713.6 | 459–588 / 527–624 / 492–518 | 1,916 / 3,187 / 3,215 edges; 331 / 331 / 342 diagnostics |

- **Unaffected workloads** are within budget: TypeScript +1.4% and Go +0.5% against published,
  with identical output.
- **Go symbol facts (M1).** The facts are identical to the reviewed head's (the same digest).
  - **Memory:** peak RSS falls 25–27% in warm children (509–529 → 378–393 MiB) and 31% in cold
    children (307–322 → 213–222 MiB). The review's target was ≥ 30%: met for cold runs, not quite
    for warm ones.
  - **Latency:** essentially unchanged, warm −1.7% and cold +2.0%. A same-run development A/B
    earlier showed −10.8% warm, but it did not alternate warm runs. With alternation that gain is
    not reproduced, so no latency gain is claimed.
  - **Where the time goes:** development profiles (not retained as artifacts) found that a bare
    tree-sitter cursor traversal of these 273 files alone costs about 64 ms, close to the ~100 ms
    the facts add. That cost is tree-sitter's per-node call overhead, not this code's.
- **Rust (M2/M3).**
  - **Warm time against published:** +22.4% on `aho-corasick` and +14.5% on `tokio`, against
    +27.8% and +17.7% for the reviewed head in the same runs. The ≤ 15% target is met on `tokio`,
    not on `aho-corasick`.
  - **Cold time:** above the reviewed head (+6.0% and +0.5%), because the M3 additions do more
    work per file.
  - **Peak RSS:** below the reviewed head on both crates, and below published on `aho-corasick`.
  - **What the cost buys:** more dependency edges than published (138 on `aho-corasick`, 1,299 on
    `tokio`), plus 11 explicit `unsupported-syntax` diagnostics on `tokio`, all in the record. Warm
    Rust runs include one `cargo metadata` each.
- **Package** ([record](../../evidence/validation-polyglot-hardening-001/package-impact.json)):
  unpacked +113,416 bytes (+18.1%) against published 0.5.0, up from +83,499 (+13.3%) at the
  reviewed head. There is one new module, `dist/goSymbols.{js,d.ts}`, and the dependencies are
  unchanged.

## F — Revision after review (PR #124)

The owner's revision request on #122 reviewed `8c4bb23` and asked for six refinements, with no
intermediate approval. What changed, with the measured result:

| Finding | Change | Measured result |
|---|---|---|
| **M1** Go symbol traversal allocation | Profiled first: node-object materialization dominated, not fact accumulation. Replaced by a lexical proof of which import names are never declared, a selector search inside tree-sitter, and a one-cursor scope walk only for declarations that redeclare a likely import name. Unproven names bind `ambiguous`. | Identical facts (same digest); `go/types` oracle unchanged ([record](../../evidence/validation-polyglot-hardening-001/go-symbol-oracle.json): 26/26 fixtures, 1,400/1,400 resolved agree, 13 ambiguous); peak RSS −25–27% warm, −31% cold; latency unchanged |
| **M2** Rust qualified-path cost | The `use` pass and the qualified-path pass walk one cursor per module body; a node object is made only for maximal paths, generic items and declaring children; nested token trees keep source order. | Warm `tokio` +14.5% against published (target met), `aho-corasick` +22.4% (not met); both lower than the reviewed head; peak RSS lower than the reviewed head |
| **M3** Rust incomplete analysis | External globs read as bounded over-approximations; local globs followed transitively with rebased bindings; globs of blocks and function-local modules read; `macro_rules!` bodies read (`$crate` = `crate`); block-declared modules are local; function-local modules' absolute `use` items are edges; a path through a glob the analyzer cannot read is `unsupported-syntax`, so `coverage.unsupported` decides. | `aho-corasick` 420 → 434 edges; `tokio` 3,187 → 3,215 edges and 331 → 342 diagnostics; fixtures in every mode and engine |
| **L1** Graph compatibility | Additive v1 kept (decision 0012); compatibility measured both ways with the real CLIs. | Table in E; a stale claim fixed: an old reader refuses with exit 1 (`validation-failed`), not exit 2 |
| **L2** CLI help and documentation | `architecture` help, CLI reference, concept pages, package README and `llms.txt`, root `llms.txt`, the repository-policy skill, the architecture diagram and the package version table updated; CLI patch intent and a second validation intent added. The `@comforge/validation` peer pin moves in the release round. | `bun run validate` passes |
| **L3** Rust semantic verification | `tooling/rust-path-oracle.ts`: stable `rustc` type-identity probes. Each case needs the claim to compile, a negative control to fail with a type error, and the fixture to be legal. 16 cases: crate aliases, extern-prelude aliases, shadowing, globs, nested modules, `crate`/`self`/`super`, a generic argument and a trait. | Candidate 16/16 agree; the reviewed head's analyzer 11/16 ([record](../../evidence/validation-polyglot-hardening-001/rust-path-oracle-reviewed-head.json)). Its five misses are what M3 and the block-module fix address. |

**Oracle limits.** A resolved claim not spelled `crate::…` is built from the case's module map
plus the last segment. Spurious glob over-approximation edges are not checked. Function, macro,
`impl Trait for`, trait-bound and turbofish contexts are outside the probes; the test suites cover
them.

The test files now hold 26 (coverage), 51 (Go symbols) and 35 (Rust paths) tests.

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
- Go symbol collection keeps a measured cost of about 100 ms on 273 files, with latency unchanged
  against the reviewed head. Peak RSS fell 25–27% in warm runs, short of the review's ≥ 30%
  target, and 31% in cold runs. An import whose name was not guessed and also occurs undotted
  binds `ambiguous`, never `resolved`: a precision cost.
- Rust:
  - no macro expansion, so code that procedural or external macros generate is unseen;
  - no type checking;
  - `#[cfg]` items are treated as present;
  - `self::`/`super::` inside a module declared in a function body are reported unsupported, not
    resolved;
  - external globs are read as over-approximations, and paths in macro token trees syntactically:
    both can over-report, the safe direction;
  - `aho-corasick` analysis stays +22.4% slower than published (warm), above the 15% target.
- The `@comforge/validation` peer pin of the CLI moves in the release round (skill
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

### Second round: the revision

Two new independent read-only reviews ran on the revision diff against `8c4bb23`.

| Finding | Severity | Resolution |
|---|---|---|
| A local glob's target's own globs were not followed (`use std::*;` with `mod tests { use super::*; }` passed a `std::net` rule) | blocking | scopes follow globs transitively, guarded against glob cycles; test "R1" |
| Globs of blocks and function-local modules were dropped | blocking | read per scope; test "R2" |
| An unreadable glob went unreported when an external glob also applied | blocking | always reported; test "R3" |
| External-glob reading grew quadratically (2.25M edges, 1.5 GB) | should-fix | bounded to 10,000 paths per file, a `limit` beyond; test "R4" |
| A float literal ending in `.` hid a local declaration from the lexer (an over-report) | should-fix | `.` counts as a member only after an operand; test "R5" |
| Type parameters were bound one at a time (an over-report) | should-fix | the whole list binds first; test "R6"; receiver type parameters bound too |
| `use` items in function-local modules produced no edges (pre-existing) | should-fix | absolute ones are edges, relative ones `unsupported-syntax`; test "R7" |
| Deep inline-module nesting crashed; trees leaked on a throw (pre-existing) | should-fix | a `limit`; trees released in `finally` (Go too); test "R8" |
| A binding starting with another binding was not followed (`use std::net; use net::TcpStream;`) | note | substitution repeats (bounded); tested |
| The validation record and Go oracle evidence predated the revision | blocking | regenerated on the revised tree (see Validation) |
| "Binding unchanged" was overstated | blocking | measured: identical facts by digest on the corpus; the general precision change is stated in the README, decision 0012 and the second release intent |
| M1 figures without artifacts; warm runs not alternated; one RSS number per arm; no run identity; cold results missing; output identity unrecorded | should-fix | the benchmark alternates warm and cold children per arm; records per-child RSS, output digests, the commit and the tree; development figures are labelled; cold results reported |
| Decision 0012 still said `macro_rules!` bodies are not read; the skill, package `llms.txt`, diagram and version table were stale; the release intent missed the revision's changes | should-fix | corrected; a second intent added (the first is immutable once pushed) |
| The trait probe's negative control was a syntax error | note | now a type mismatch (`&dyn W` to `&dyn Send`) |

Not changed:
- **Website demo fallback:** it still says "TypeScript and Rust". It describes the demo, which shows
  those two languages, so it is accurate.
- **The `ts-go-only` compatibility policy:** it configures Go only.
- **`Vec::new` under an unreadable glob:** it still counts as unsupported. Suppressing prelude
  names would hide a re-exported type. This is documented.

## Validation

- **Delivered tree:** commands and results are in
  [validation.txt](../../evidence/validation-polyglot-hardening-001/validation.txt), covering
  `bun run lint`, `typecheck`, `validate` and `test`. The suite includes the packed consumer
  (48 checks each under Node and Bun) and the adoption regression through the CLI.
- **Verification:** `comforge verify` reran the same gates on the exact delivered commit before
  publication.
- **Earlier failures, now resolved:**
  - In the first delivery, `tests/release/multiPackage.test.ts` "a release build refuses the
    unreleased placeholder version" failed once. `npm pack` was killed (status null) after 177 s
    under full-suite load. Rerun alone, it passed, and the `@comforge/github` package it builds is
    untouched by this change.
  - During the revision, the disclosure check caught a machine path in two benchmark records.
    It is fixed, and the tool now names an external arm by its commit.
- **Native CI at the reviewed head `8c4bb23`** (read after the revision request): 14 checks pass,
  including Tests on macOS and Ubuntu with Node 22, 24 and 26 plus Bun, release rehearsal, website
  and TypeScript examples. The 2 knowledge-host deployment jobs are skipped by design. The
  "3 macOS pending" in the review was a snapshot taken while those jobs ran. CI for the revised
  head runs after delivery; required-check merge readiness is the owner's to judge.
