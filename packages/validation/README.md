<p align="center">
  <a href="https://github.com/vikramrao1994/comforge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-dark.svg">
      <img alt="Comforge" src="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-light.svg" height="40">
    </picture>
  </a>
</p>

# @comforge/validation

Hygiene, architecture and agent-security rules for a repository, written as data and checked deterministically. Say which directories may import which, who owns a resource, which files must never be deleted, and which changes to an agent's own permissions, MCP servers and CI must never pass; `comforge architecture check`, `comforge hygiene check` and `comforge security check` fail the change that breaks them, the last judged by the policy on the base branch. TypeScript/JavaScript, (bounded) Rust and Go are analyzed out of the box (Go is new and not in 0.4.0); any other language can supply its own dependency graph. No model, no network, and it never changes a file.

[![npm](https://img.shields.io/npm/v/@comforge/validation?label=npm&color=1f2937)](https://www.npmjs.com/package/@comforge/validation)
[![License](https://img.shields.io/npm/l/@comforge/validation?color=1f2937)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)

Part of [Comforge](https://github.com/vikramrao1994/comforge), which gives coding agents a repository's decisions, its rules and a governed path to a pull request. Optional: with it installed next to [`@comforge/cli`](https://www.npmjs.com/package/@comforge/cli), `comforge hygiene` and `comforge architecture` check a repository. [Concept](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/repository-policy.md) · [polyglot reference repository](https://github.com/vikramrao1994/comforge/tree/main/examples/validation-consumer)

## Install

```sh
npm install --save-exact @comforge/validation             # engines and policies (zod, yaml)
npm install --save-exact ts-morph                          # TypeScript / JavaScript analyzer
npm install --save-exact web-tree-sitter tree-sitter-rust  # Rust analyzer (also needs cargo)
npm install --save-exact web-tree-sitter tree-sitter-go    # Go analyzer (no Go toolchain needed)
```

The analyzers' parsers are optional peer dependencies: install only those your policy
configures. `tree-sitter-rust` and `tree-sitter-go` are used for their `.wasm` grammars only;
installing them with `--ignore-scripts` is fine.

## Quick start

```sh
comforge architecture validate      # comforge.architecture.json against the whole repository
comforge hygiene check              # comforge.hygiene.json against the staged change
comforge architecture plan --json   # dependency matrix, coupling, declared relationships
```

```ts
import { openRepository, parseArchitecturePolicy, runArchitecture, exitStatus } from "@comforge/validation";
import { readFileSync } from "node:fs";

const loaded = parseArchitecturePolicy(readFileSync("comforge.architecture.json", "utf8"), "comforge.architecture.json");
const report = await runArchitecture({ repo: openRepository("."), loaded, mode: "validate" });
process.exitCode = exitStatus(report); // 0 pass/skipped, 1 fail, 4 incomplete
```

## The model

| Layer | Owns | Language-specific? |
|---|---|---|
| Policy (`comforge-*-policy/v1`, JSON) | rules, domains, owners, exceptions with reasons | no |
| Engines (`runHygiene`, `runArchitecture`) | evaluating rules over facts, deterministic findings | no |
| Graph (`comforge-dependency-graph/v1`) | files, edges (kind, relation, resolution), diagnostics, literals, symbol facts | no |
| Analyzers (`typescript`, `rust`, `go`) | turning source into the graph | yes |

A policy rule is an *instance* of a rule *type*: you choose its `id` (the stable rule id every
finding carries), its `severity`, its `remediation` text and its reasoned `exceptions`. The engine
owns only the mechanism, so no consumer path or name is built into the package.

## Modes and outcomes

`check` evaluates the staged change (and is `skipped` when no staged path is relevant),
`validate` the whole tree, `plan` produces a read-only inventory. The outcome is `pass`, `fail`
(an error finding), `incomplete` or `skipped`. **Incomplete facts never pass**: a required
analyzer that is not configured or cannot load, parse failures, a fact a rule needs that the graph
does not declare, or (if the policy says so) unresolved or unsupported imports make the run
`incomplete` (exit 4). An error finding takes precedence (`fail`, exit 1), with the
incompleteness still listed in `reasons`. Warnings never fail.

### Required analyzers (`coverage.require`)

`coverage.require` lists the analyzers that must run (default: every configured one; `[]`
requires none). Coverage is computed from the policy, never from what a graph happens to contain:

| Required analyzer is… | Outcome | Coverage entry |
|---|---|---|
| not configured in `analyzers` | `incomplete` in every mode; `check` never skips it | `missing` |
| configured, absent from a supplied graph | `incomplete` | `missing` |
| configured, parser or grammar unavailable | `incomplete` | `unavailable` |
| configured, ran with parse failures or a limit | per `parseFailures` (default `incomplete`); a limit is always `incomplete` | `partial` |
| configured, ran over zero source files | `pass`; with an explicit `require`, `validate` warns `coverage/empty-required-analyzer` | `complete`, `files: 0` |
| configured, ran completely | the rules decide | `complete` |

A duplicate or unknown id in `require` is refused when the policy loads (exit 2). Consumers that
do not require an analyzer never need its parser installed. The hygiene engine analyzes only the
files its import rules need; with an explicit `require`, it loads every required analyzer it did
not otherwise run, to establish availability (coverage `complete`, `files: 0`, reason "loaded to
establish availability"), so an unavailable one is `incomplete` there too. A supplied graph that
does not declare a configured analyzer is `incomplete` even without an explicit `require` (the
default requires every configured analyzer). Reports are sorted and carry no
timing or host detail, so identical input gives byte-identical output.

## Hygiene rule types

| Type | Checks | Mode |
|---|---|---|
| `path-exists` | protected paths still exist | all |
| `protected-change` | protected paths or patterns staged for deletion or rename | check |
| `reference-integrity` | path references in documents resolve (`targets: repository`) or name local-only output (`local-only`); with `archive`, a removed target resolves through a verified evidence manifest entry | all |
| `command-target` | `package.json` scripts do not run archived or restricted paths | all |
| `import-restriction` | files do not import archived or restricted targets (analyzer facts) | all |
| `restricted-symbol-import` | files do not import named primitives (analyzer facts) | all |
| `version-pin-consistency` | every pin of a tool is exact and equal to the reference pin | all |
| `unreferenced-new-file`, `large-file`, `duplicate-content`, `required-pattern`, `metadata-block` | new or staged files | check |
| `frontmatter-field` | a frontmatter field is present and not disallowed | all |
| `deleted-reference` | comments that name a file Git deleted (needs Git) | all |

### Evidence manifests (`reference-integrity` `archive`)

A historical report can keep citing a file that was removed from the working tree when the
file's original stays recoverable from Git. List the removed files in one or more committed
manifests and name them in the rule:

```json
{ "id": "refs", "type": "reference-integrity", "severity": "error",
  "sources": ["docs/**/*.md"], "references": { "prefixes": ["scripts"], "extensions": ["ts", "json"] },
  "archive": { "manifests": ["docs/evidence-archive/batch-001.json"], "roots": ["scripts/"],
               "anchor": { "remote": "origin", "branch": "main" } } }
```

A manifest (`comforge-evidence-manifest/v1`) names a `batch` (the removal identity) and one entry
per removed path: `path`, full 40-hex `commit`, `sha256`, `bytes`, `kind`, `retention`
(`archived`, `ephemeral` or `duplicate`) and an optional `report`. Write it with
`serializeEvidenceManifest`; any other byte form is refused as `manifest-noncanonical`.

A missing target resolves **only** when its exact path has an entry whose object, read from Git at
that commit and path, matches `bytes` and `sha256`, and whose commit is reachable from the anchor.
Membership, a plausible hash or another ref is never enough.

**Anchor (required).**
- `"head"` checks reachability from `HEAD`: a local check. A commit that exists only on a feature
  branch passes, and is lost when that branch is squash- or rebase-merged and deleted.
- `{ "remote", "branch" }` is the durable mode: every commit must be an ancestor of the local
  remote-tracking ref `refs/remotes/<remote>/<branch>`, the retained base. A host that resolved
  its protected base itself can pass an immutable `retainedBase` commit to `runHygiene`, which then
  wins over the ref. If the anchor cannot be resolved the run is `incomplete` with a `git fetch`
  instruction; it never falls back to `HEAD`.
- Trust assumptions: the anchor is reviewed policy configuration, never a manifest field; the
  ref's value is whatever the last fetch left, so run it after `git fetch`. Reachability is as
  durable as that branch: a force push or history rewrite of the retained branch, or losing the
  repository, loses the originals. Keep an independent copy (for example a verified `git bundle`)
  when that matters.

**Bounded reads.** Object types and sizes come first from one `git cat-file --batch-check`; an entry
whose actual size differs from `bytes` fails without its content being read. Content is then hashed
in batches whose `git cat-file --batch` output is capped at the expected size, and dropped after
hashing. `archive.limits` (`objectBytes`, `batchBytes`, `totalBytes`; defaults 64 MiB, 64 MiB,
1 GiB) bound one run; an entry over a limit is unverified and the run `incomplete`.

**Findings (codes):** `manifest-unreadable`, `manifest-malformed` (schema, duplicates, traversal,
absolute or control-character paths), `manifest-noncanonical`, `manifest-conflict` (a path in two
manifests), `entry-outside-roots`, `entry-still-present`, `entry-unrecoverable`, `entry-mismatch`,
`entry-unreachable` (`"head"`), `entry-not-retained` (durable anchor), and `archive-failed` on the
citing document. When Git cannot answer (Git unavailable, a shallow clone, an unresolvable anchor,
failed or malformed output, a spent budget) the run is `incomplete` (exit 4) with a recovery
instruction such as `git fetch --unshallow`; the engine never fetches. `check` verifies only when a
manifest is staged or a staged document needs an entry. `verifyEvidenceManifests` exposes the same
verification to hosts.

## Architecture rule types

| Type | Checks |
|---|---|
| `manifest-integrity` | unique domain ids and roots, roots exist, `mayImport` and declared relationships name real domains |
| `domain-dependencies` | every edge between domains is in `mayImport` (type-only edges ignored by default). An imported file that no analyzer lists, such as JSON, counts for the domain of its folder, also under `files.ignoreDirectories` (0.8.0+) |
| `cycles` | file-level cycles of static runtime edges (configurable kinds and relations) |
| `restricted-dependency` | files under `from` never depend on the repository files in `to` or the packages in `packages` |
| `resource-ownership` | only `owners` use a resource (an external specifier or a repository file); `owners: []` with an `unowned` reason means no file may |
| `literal-ownership` | only the owner builds paths from an owned string root |
| `unmapped-directories`, `documentation-drift`, `unmodeled-dependency` | advisory drift signals |
| `typescript/bundler-ignore-local` | no local module hidden from the bundler with `webpackIgnore` |
| `symbol-usage` | files under `from` never call or reference the listed package members (Go) |

### Package members (`symbol-usage`)

`restricted-dependency` restricts a package; `symbol-usage` restricts members of one, so a kernel
can read `os.Stdin` but never call `os.StartProcess`:

```json
{
  "id": "kernel-no-process",
  "type": "symbol-usage",
  "severity": "error",
  "language": "go",
  "from": ["internal/kernel/**"],
  "symbols": [{ "package": "os", "names": ["StartProcess"] }],
  "usages": ["call", "reference"],
  "exceptions": [{ "path": "internal/kernel/sandbox.go", "package": "os", "name": "StartProcess", "reason": "the one supervised launch" }]
}
```

`package` is the canonical import path (`os`, `net`, `github.com/x/y`), never the local name: an
alias, a grouped, raw or escaped import all bind, and `os` never matches `os/exec` or a local
package named `os`. `usages`: `call` is the callee of a call (directly, parenthesized, or
an instantiated generic such as `pkg.F[int]`); `reference` is any other use (a function value, an argument, an
assignment, a type, `os.Stdin`). One finding per file and member, at the first use, with the
count. Local declarations shadow an import exactly as Go scopes them (parameters, results,
receivers, type parameters, `:=`, `var`, range, type switch, `select`), in source order.

Never a silent pass: the rule is `incomplete` when the language's analyzer is not configured or
unavailable, when a supplied graph does not declare symbol facts, and when a use it would match is
`ambiguous` — two dot imports, a dot import's composite-literal key, or an unaliased import of a
package the analyzer does not read (its name comes from that package's source; give the import an
explicit name to make it judgeable). A dot import binds unbound exported identifiers; a
`//go:linkname local pkg.name` directive is a reference. Not a dataflow analysis: a wrapper in
another package (`os/exec`) or reflection reaches a member without naming it — restrict those
packages with `restricted-dependency`.

How the facts are collected, so their cost stays proportional: a linear lexical pass proves which
likely import names never occur except as `name.` (no declaration has that form); every selector
is then found by a search inside tree-sitter, and only the top-level declarations where a likely
import name also occurs otherwise get the full scope walk (one cursor, no node objects). A name the
proof does not cover — an import whose name was not guessed, also occurring undotted — binds
`ambiguous` outside the walked declarations, never `resolved` (where a full scope walk might have
resolved it: a precision cost, never a pass). Files with a dot import or a `//go:linkname` get the full walk.
The resolved facts are compared with `go/parser` + `go/types` by `tooling/go-symbol-oracle.ts`.

### Packages, built-ins and repository files

`to` and `files` are repository paths, matched against resolved edges. A package is never a
repository path, so it goes in `packages` (`restricted-dependency`) or `specifiers`
(`resource-ownership`), where it is matched by segments:

| Pattern | Matches | Never matches |
|---|---|---|
| `pkg` | `pkg`, `pkg/any/subpath` | `pkg-other` |
| `@scope/pkg` | `@scope/pkg`, `@scope/pkg/x` | `@scope/pkg-other` |
| `@scope/*` | every package of the scope | `@scopex/pkg` |
| `pkg/sub` | `pkg/sub`, `pkg/sub/x` | `pkg` |
| `fs` or `node:fs` | `fs`, `node:fs`, `fs/promises` (one built-in identity) | `fsevents` |
| `bun:sqlite` | `bun:sqlite` (other schemes as written) | `bun:test` |
| `serde`, `serde::de` (Rust) | `serde::…`, `serde::de::…` | `serde_json` |
| `database/sql`, `github.com/lib/pq` (Go) | `database/sql`, `database/sql/driver`; `github.com/lib/pq/…` | `github.com/lib/pqx`; a Go `os` never matches `node:os` |

Refused when the policy loads, never ignored: other wildcards, `node_modules/…` paths, relative
paths in `packages`/`specifiers`, and a package or `node:` name in `to`. A rule with nothing to
restrict or no resource is refused, and so is a `resource-ownership` rule with both or neither of
`owners` and `unowned`.

In `validate`, a `to` glob or resource file that matches no repository file is reported as
`policy/unmatched-target`: a warning, or the rule's own severity when the glob reads as a package
name (it was meant for `packages`). A package that is simply never imported is not reported:
forbidding an absent dependency passes. Type-only imports are ignored by `resource-ownership` by
default (`ignoreKinds`), and computed specifiers stay `unsupported`, reported by the coverage
checks, never matched or passed.

Domains own a directory or a single file; the longest matching root wins. Relationships a static
graph cannot show (FFI, a service call, an HTTP API) are declared in `declaredRelationships`; they
are never inferred from imports.

## Analyzers: exact scope

**TypeScript/JavaScript** (`ts-morph`): `import` (whole-clause and per-specifier type-only),
`export … from`, `import()` with a string literal or a local `const` chain, `require()`; aliases
from the policy or `tsconfig` `paths` (trailing `*` only; `extends` is not followed); workspace
packages by name and `exports`; `./x.js` → `./x.ts`. Computed specifiers are `unsupported`;
local-looking specifiers with no file are `unresolved`; packages are `external`.

**Rust** (`tree-sitter-rust` + `cargo metadata --no-deps --offline`): Cargo decides crates,
targets and `path` dependencies; `mod x;` resolves to `x.rs`/`x/mod.rs` with `#[path]`;
`use` resolves through `crate`/`self`/`super`, child modules and workspace crates to the longest
module prefix; `#[cfg(test)]` modules and test targets are `test` edges. Not supported, and
reported: macro-generated modules, `include!`, other `#[cfg]` (treated as present), re-export
chains. Rust `use` cycles are legal, so the default cycle rule does not count `use` edges.

Paths written outside `use` are `path` edges: `std::net::TcpStream::connect(…)`,
`::std::process::Command`, types, trait bounds, generic arguments, `impl Trait for`, fully
qualified `<T as Trait>::f`, attribute and macro arguments (`#[derive(serde::Serialize)]`,
`println!("{}", std::process::id())`), and `crate::`/`self::`/`super::` or child-module paths to
other files. The first segment decides, as Rust's lexical lookup in the type namespace does: a
local type or generic parameter is skipped (a function, constant or static named `std` does not
shadow the crate); a `use` binding stands for the path it binds, so `use std as s;
s::net::TcpStream` and `use std::net; net::TcpStream` are `std::net::TcpStream` (local glob
imports' names and `extern crate x as y` aliases included); a local module named `std` is that
module; an external crate is the standard library or a declared dependency, by the name used in
code (a Cargo `rename`). One edge per file, kind and path; a path to a module file a `use` of the
same file already reaches adds nothing. `restricted-dependency` and `resource-ownership` report one
finding per file and matched package pattern for `path` edges, so a `use std::net;` plus paths
into `std::net` is one violation, while a pattern longer than the `use` (`std::net::TcpStream`)
still matches the path written through it.

What syntax alone cannot see is made explicit, never left clean:

| Construct | Handling |
|---|---|
| `use std::*` (an external glob), then `net::TcpStream` | read through every external glob in scope (`std::net::TcpStream`): an over-approximation, so a restricted path is never missed; bounded to 10,000 such paths per file, a `limit` (incomplete) beyond |
| `use super::*`, then a sibling module or a relative binding of the parent | the glob brings the parent's child modules and its `use` bindings, rebased to `crate::…`, and the parent's own globs, transitively (so `use std::*;` in a crate root reaches `mod tests { use super::*; }`) |
| a glob in a block, or in a module declared in a function body | read as the module's are, for the paths of that block |
| a glob whose target is not in the module tree (macro-generated, `include!`d) | a path through an unknown first segment is `unsupported-syntax` (once per file and name), even when an external glob also applies: `coverage.unsupported` decides — `warn` by default, `incomplete` to fail closed. Every unknown first segment counts, prelude types (`Vec::new`) included: the unreadable module may re-export anything, so a strict policy is incomplete for such a file |
| a `macro_rules!` body | read as this crate's code: its paths are edges of the defining file; `$crate::` is `crate::`; metavariable paths (`$x::y`) are not paths |
| `#[cfg(…)]` items | treated as present (an over-approximation, never a miss) |
| a module or type declared in a block | a local item that shadows a crate of the same name in that block; a module declared in a function body is walked, its absolute `use` items are edges, and its relative `use` items and `self::`/`super::` paths are reported unsupported |

Not seen, and documented rather than guessed: code a procedural macro or an external crate's macro
generates, and names an unread external glob brings that do not reach a path (a bare type). The
resolution subset above is checked against `rustc` by type-identity probes
(`tooling/rust-path-oracle.ts`).

**Go** (`tree-sitter-go`; reads `go.mod`, `go.work` and `vendor/modules.txt` itself, runs no
`go` command and downloads nothing): every import form (grouped, alias, `_`, `.`, raw and
escaped strings); `_test.go` files and external test packages (`test` edges); build constraints
(`//go:build`, `// +build`, `_GOOS`/`_GOARCH` names, cgo) evaluated for declared target
profiles; module resolution through the nearest `go.mod`, nested module boundaries, the longest
module path, `require`, local and remote `replace`, `go.work` `use` and `replace` (the workspace
wins) and vendor mode; standard library paths from a list generated from Go 1.27.5, never "no
dot means standard". A Go import names a package, so it becomes one edge per file of that
package built under the importer's profiles; rules count such a group as one dependency, and an
exception may name the import path to cover the whole package. Reported, never guessed:
imports no module, requirement or standard library provides (`unresolved`); invalid import
paths, GOPATH mode and replacements outside the repository (`unsupported`); files no declared
profile builds, symlinked Go files, malformed metadata, several packages in one directory and
imports of another tree's `internal` packages (diagnostics). Not analyzed: `//go:embed`, cgo
directives and C code, assembly, `go:generate`, external modules' code. Symbol facts (for
`symbol-usage`, collected only when a policy has the rule) are described above.

```json
"analyzers": {
  "go": {
    "profiles": [
      { "goos": "linux", "goarch": "amd64" },
      { "goos": "windows", "goarch": "amd64", "cgo": true, "tags": ["integration"] }
    ],
    "goWork": "auto"
  }
}
```

| Option | Default | Meaning |
|---|---|---|
| `profiles` | one: `linux`/`amd64`, cgo off, no tags | target profiles; a file is built when any profile builds it, and an edge only links files some common profile builds. Never the host's configuration |
| `goVersion` | `1.27` | release tags `go1.1`…`go1.N` that hold |
| `goWork` | `auto` | `auto` honours the nearest `go.work` like the go command; `off` is `GOWORK=off` |
| `grammar` | `tree-sitter-go`'s | a consumer-supplied grammar `.wasm` |

In `check`, a staged `go.mod`, `go.sum`, `go.work`, `go.work.sum` or `vendor/modules.txt` is
relevant wherever it is, because it can change what every import resolves to.

## Supplied graphs and trust

Another language plugs in by producing a `comforge-dependency-graph/v1` graph (`--graph`, or the
`graph` option of the engines). A schema-valid graph proves only its shape: no check can show
that its producer kept every edge. So a supplied graph is verified against the working tree, and
**every failed check makes the result `incomplete`**:

- every file the policy's analyzers would parse is listed;
- each listed file's `sha256` matches its content now (no digest: freshness is unverifiable);
- edges start at listed files and resolved targets exist;
- every declared analyzer is `complete`, every listed file parsed;
- `provenance.policyDigest`, when present, is this policy's;
- a fact family a rule needs is declared by its analyzer (`facts: ["symbols"]` for Go symbol
  facts, `["qualified-paths"]` for Rust `path` edges): a graph from an older producer that lacks
  the declaration cannot pass those rules.

Graphs stay `comforge-dependency-graph/v1`; `facts`, `symbols` and the `path` relation are
additive. A reader older than 0.6.0 refuses a graph that carries them (exit 1, `validation-failed`) —
which is every graph with a Rust analyzer, since it always declares `facts`. A graph from an older
producer is `incomplete` only for rules that read what it lacks: `symbol-usage` without symbol
facts; edge-reading rules (architecture dependency rules, hygiene `import-restriction`) over Rust
files without `qualified-paths`.

Even then its facts are *diagnostic* unless the policy names its producer in
`graphImport.trustedProducers`. That entry records a reviewed decision to trust the channel the
graph arrives through: the producer name is self-declared, so it identifies, it does not
authenticate. Error findings from any graph still fail the run. `comforge architecture graph`
exports digests and provenance (`producer: "@comforge/validation"`), so its graphs verify when
supplied back.

## Security engine

`runSecurity` checks a change against `comforge.security.json` (`comforge-security-policy/v1`):
agent permissions, MCP endpoints, workflow permissions and required checks, package scripts, JSON
values at a pointer, credentials, protected paths, and heuristic signals in agent instructions.
It can also run gitleaks, zizmor or osv-scanner, and import SARIF. In the source, not yet
published (planned for 0.3.0). The CLI is `comforge security`.

```ts
import { openRepository, runSecurity, securityExitStatus } from "@comforge/validation";

// The staged change, judged by the policy and baseline at HEAD.
const report = await runSecurity({ repo: openRepository("."), mode: "check" });
// Or committed history, judged by main's policy: { mode: "check", base: "origin/main" }
process.exitCode = securityExitStatus(report); // 0 pass/skipped, 1 fail, 4 incomplete
```

- **Trust.** In `check`, the policy and baseline come from the base revision, never from the
  change. A change that edits the policy, or adds baseline entries, gets its own finding.
- **Findings.** Each has a stable `id` (rule, code, path, subject; no line), a `status` (`new`,
  `existing`, `resolved`, `baselined`, `unknown`) and a `confidence`. The confidence is `semantic`
  (a structured comparison), `changed` (a protected file changed), `heuristic` (a signal) or
  `reported` (a scanner's).
- **Fail closed.** A supported file the change makes unparseable is a blocking `unknown`. A
  missing required scanner, a truncated or malformed report, or too many changed files make the
  run `incomplete`.
- **Redaction.** Matched secrets are hashed and never reported. Scanner messages are redacted, and
  snippets are never read.
- **Scanners.** The adapters are fixed in the package: the binary comes from `PATH` (never from
  inside the repository), arguments are fixed, there is no shell, the environment is minimal, and
  time and output are bounded. The scanner gets a private copy of the evaluated files, with the
  change's scanner configuration and inline suppressions excluded. This is the package's only
  write, into a temporary directory it removes.

Threat model and limits: [agent security](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/agent-security.md). Setup: [secure agent changes](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/secure-agent-changes.md).

## Trust boundaries

Policies are data: strict schemas, bounded regular expressions, no executable configuration,
no plugin paths. Every path is contained to the repository (symlinks are never followed out of
it); supplied graphs are schema-checked and bounded; Git and Cargo run as argument vectors, never
through a shell. The package reads only; it never writes to the repository (the security
engine's scanner adapters write a private copy of the evaluated files to a temporary directory
and remove it).

## Limitations

- Analysis is TypeScript/JavaScript, Rust and Go only (scope above). Other languages need a
  supplied graph, with the trust rules above.
- Go symbol facts are syntactic: no type checking, no dataflow, no reachability through other
  packages, reflection, `unsafe`, assembly or cgo. What syntax cannot bind is `ambiguous`, and a
  rule it would match is `incomplete`. Build-excluded files have no facts; set
  `coverage.unsupported: "incomplete"` to fail closed on them.
- Rust qualified paths: no macro expansion (procedural macros and external `macro_rules!` are
  unseen), no type checking, no `#[cfg]` evaluation (items are treated as present); a static
  policy is not a sandbox.
- Go: a policy checks dependencies, not compiler legality; the one legality rule reported is
  `internal` visibility. With several profiles, edges are their union; a file-level path that
  mixes profiles through files every profile builds is possible in principle, so declare one
  profile per configuration that must be cycle-free.
- Cross-service relationships (HTTP, RPC, queues, FFI) are never discovered from source; declare
  them in `declaredRelationships`.
- Computed specifiers, macro-generated Rust modules, `include!`, conditional compilation other
  than `#[cfg(test)]` (treated as present) and re-export chains are reported or approximated as
  stated above, never resolved precisely.
- Documentation drift is a substring check of each domain's directory name; a very short name
  matches almost any document.
- `deleted-reference` reads Git history and is `incomplete` without Git.
- A rule needing analyzer facts sees only what the configured analyzers support (above).
- Tested on Node 22, 24 and 26 and Bun 1.4, on macOS and Linux; Windows is not supported.
