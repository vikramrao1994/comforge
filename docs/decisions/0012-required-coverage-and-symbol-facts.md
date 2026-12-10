# 0012 — Required coverage is computed from the policy, and symbol and path facts are declared fact families

Status: accepted.

Extends [0006](0006-repository-policy-as-data.md) and [0011](0011-go-analyzer.md). One package
(`@comforge/validation`), one policy engine, one graph contract: no new package, command or MCP
tool.

## Context

Issue #122 reported three deficiencies of `@comforge/validation` 0.5.0. They were found in a real
adoption and reproduced independently on the published release and on `main`
([report](../reports/validation-polyglot-hardening-001.md)):

1. `coverage.require: ["go"]` with `analyzers: {}` and a forbidden `database/sql` import returned
   `pass`, exit 0. Coverage was evaluated over the analyzer records a graph happened to contain,
   so an analyzer that never ran left no record and no reason.
2. Go policies could restrict a package, never a member of one. `os.StartProcess` and `os.Stdin`
   are the same `os` import edge. The hygiene rule `restricted-symbol-import` matches imported
   names in import syntax: it is not a call restriction.
3. The Rust analyzer read `use` declarations only, so `std::net::TcpStream::connect(…)` written
   without `use` produced no edge.

## Options considered

**Coverage.**
- *Keep graph-driven coverage and also require a record per configured analyzer.* This still
  misses a required analyzer the policy does not configure, which is the reported case.
- *Chosen: compute it from the policy.* For each id in `coverage.require` (default: the configured
  analyzers), establish whether it is configured, whether the graph declares it and whether it ran.
  Missing configuration is a fault of the policy itself, so it is judged before `check` may skip
  and whatever graph is supplied.

**Go symbols.**
- *Change `restricted-symbol-import` to mean calls.* This silently changes a published rule's
  meaning; refused.
- *Type-check with the Go toolchain.* This would require a Go installation from every consumer
  and contradict 0011's "no `go` command" guarantee; refused for normal runs (it is the oracle,
  below).
- *Chosen: an additive, language-neutral `symbol-usage` architecture rule over a new optional
  graph list, `symbols`* (`package`, `symbol`, `usage: call | reference`,
  `resolution: resolved | ambiguous`, `via`). Go is the first producer: tree-sitter syntax plus
  Go's scope rules, bound to the canonical import path.

**Rust paths.**
- *A separate fact list.* The existing dependency rules would then not see these paths.
- *Chosen: `path` edges in the existing edge list.* `restricted-dependency`,
  `resource-ownership` and `domain-dependencies` govern them unchanged.

**Older graphs.** A graph without symbol facts or path edges is indistinguishable from source
without usages. So an analyzer record now declares the fact families it produced
(`facts: ["symbols"]`, `["qualified-paths"]`). A rule needing an undeclared family cannot judge
its files, and the run is `incomplete`.

## Decision

- **Required coverage.** A required analyzer that is not configured is `incomplete` (exit 4), with
  an actionable reason and a `missing` coverage entry; `check` never skips it. The same holds when
  a supplied graph does not declare the analyzer, and when the analyzer is unavailable. An error
  finding still takes precedence (`fail`, exit 1), with the incompleteness listed in `reasons`.
  Duplicate ids in `require` are refused when the policy loads (exit 2).
- **Empty scope.** A required analyzer that ran over zero source files passes, because an empty
  configured scope is legitimate. Its coverage entry counts zero files, and with an explicit
  `require` `validate` adds the warning `coverage/empty-required-analyzer`. It is never reported
  as scanned coverage.
- **`symbol-usage`.** `language` (`go`), `from`, `symbols` (`package` and `names`), `usages`
  (default both), `ignoreKinds` and `exceptions` (`path`, `package`, `name`, `reason`). There is
  one finding per file and member, at the first use. A matching `ambiguous` fact (two dot imports,
  a composite literal key, an import whose name is unknown statically) makes the run
  `incomplete`. Symbol facts are collected only when a policy has the rule, so dependency edges
  and other workloads do not change.
- **Go binding.** A selector binds through its operand when no local scope binds that name: the
  import's explicit name, or the package name the analyzer knows (standard library by path,
  repository package by its package clause). An unaliased import of a package the analyzer does
  not read has no known name. It yields an ambiguous `*` fact rather than a guess. A dot import
  binds unbound exported identifiers. The language forbids one name in both the file and package
  blocks, so this is sound for the members a policy names. `//go:linkname` targets are recorded.
  No dataflow: a function value is a `reference` where it is taken; its later calls are not
  tracked.
- **Rust paths.** The first segment decides, as lexical lookup in the type namespace does. Local
  types and generic parameters are skipped; functions, constants and statics never shadow a crate.
  A `use` binding (including a local glob's names and an `extern crate … as` alias) stands for
  the path it binds, so `use std as s; s::net::…` is `std::net::…`. `crate`/`self`/`super` and
  child modules resolve in the module tree. A workspace crate, the standard library or a
  declared dependency (by its name in code) is the target. Paths in macro arguments and
  attributes are read from their tokens; since the revision below, so are `macro_rules!` bodies.
  Macro expansion never happens. There is one edge per file, kind and path. A `use` that names a prefix never hides a
  longer path, because a policy pattern may be longer than the `use`. Duplicate findings are
  collapsed in the rules instead: one per file and matched package pattern for `path` edges.
- **Bounds.** Syntax nesting depth and facts per file and per graph are bounded. Reaching a bound
  is a `limit` diagnostic, which is always incomplete.
- **Graph compatibility.** The schema stays `comforge-dependency-graph/v1` with additive optional
  fields (`analyzers[].facts`, `symbols`) and one new edge relation (`path`). A reader older than
  this release refuses such a graph at schema validation (exit 1, `validation-failed`), never
  passing it silently. A
  graph from an older producer lacks the declarations, so the rules that need them are
  `incomplete`.

## Consequences

- A policy that was silently passing with a missing required analyzer now exits 4. This is the
  intended bug fix, and it is listed in the release notes.
- Rust repositories gain `path` edges. A qualified path that crosses a domain or names a
  restricted crate is now reported by the architecture dependency rules and hygiene
  `import-restriction`, as it always should have been. Coverage edge and unresolved counts of Rust
  analyzers change accordingly, and every Rust graph declares `facts`, so readers older than this
  release refuse it.
- Hygiene loads analyzers an explicit `coverage.require` names but no import rule ran, to judge
  their availability. A supplied graph that omits a configured analyzer is `incomplete`.
- Public type unions widen (`EdgeRelation`, `AnalyzerCoverage.status`, `ArchitectureRule`): an
  exhaustive `switch` in a TypeScript consumer needs a case for each new member.
- A Go symbol policy is judged syntactically. Wrappers (`os/exec` reaching `os.StartProcess`),
  reflection, `unsafe`, assembly and cgo are outside it. Restrict those packages with
  `restricted-dependency`. The rule restricts direct references, not reachability.
- The toolchain stays out of normal runs. `tooling/go-symbol-oracle.ts` compares the resolved Go
  facts with `go/parser` + `go/types`, offline with a fixed argv, on controlled fixtures and
  standard-library packages.

## Revision after review (PR #124)

The owner's review of the first delivery asked for six refinements. These decisions were added.

- **Graph versioning (L1).** The schema id stays `comforge-dependency-graph/v1`, and evolution is
  additive. A `v2` id would make every graph unreadable by 0.5.x readers, TypeScript-only ones
  included. With additive fields, graphs that carry no new facts remain interchangeable both ways.
  Readers fail closed in both directions:
  - an older reader's strict schema refuses `facts`, `symbols` or a `path` edge (exit 1,
    `validation-failed`);
  - a newer reader treats an older graph as `incomplete` for every rule needing a fact family it
    lacks.

  Both directions are measured with the published and candidate CLIs (`tooling/graph-compat.ts`).
  The old reader's refusal exits 1, the same status as a policy `fail`: a CI gate that must tell
  them apart reads the JSON `error` (`validation-failed`).
- **Go symbol facts (M1).** These are collected by a lexical proof plus a search inside tree-sitter,
  with the scope walk (one cursor, no node objects) only over top-level declarations where a
  likely import name also occurs undotted. On the measured corpora the facts are identical to the
  reviewed head's (the same digest) and the `go/types` comparison is unchanged. Binding is not
  unchanged in general: an import whose name was not guessed and that also occurs undotted outside
  the walked declarations now binds `ambiguous` (a rule over it is `incomplete`) where the full
  walk resolved it — a deliberate precision-for-cost trade that never turns a use into a pass.
- **Rust traversal (M2).** The `use` pass and the qualified-path pass walk one cursor per module
  body and make a node only where a rule reads one. Before the M3 additions, the output was
  checked identical to the reviewed head on both pinned crates (a development check); nested token
  trees keep source order. With M3 the output deliberately differs (see the report).
- **Rust incompleteness (M3).**
  - External globs are read as over-approximations.
  - Local globs bring child modules and rebased bindings, and the target's own globs,
    transitively; globs of blocks and of modules declared in function bodies are read too.
  - Paths read through external globs are bounded per file (a `limit` beyond).
  - `macro_rules!` bodies are this crate's code, with `$crate::` read as `crate::`.
  - Block-declared modules are local items.
  - A path that may come from a glob the analyzer cannot read is `unsupported-syntax`, so
    `coverage.unsupported` decides between a warning and `incomplete`.

  `use` items inside a module declared in a function body become edges when they are absolute,
  and `unsupported-syntax` otherwise. A procedural or external macro's output stays unseen. Marking every macro unsupported would make
  most Rust files incomplete without any judged relevance.
- **Rust oracle (L3).** Stable `rustc` has no resolution dump, so `tooling/rust-path-oracle.ts`
  checks the supported subset by type identity instead:
  - `fn(W) -> CLAIM` compiles exactly when the written path and the analyzer's claim are one type;
  - a `()` negative control proves the probe discriminates;
  - every fixture must compile as written.

  It checks type and trait paths, not function or macro paths.

