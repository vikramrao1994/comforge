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
| Graph (`comforge-dependency-graph/v1`) | files, edges (kind, relation, resolution), diagnostics, literals | no |
| Analyzers (`typescript`, `rust`, `go`) | turning source into the graph | yes |

A policy rule is an *instance* of a rule *type*: you choose its `id` (the stable rule id every
finding carries), its `severity`, its `remediation` text and its reasoned `exceptions`. The engine
owns only the mechanism, so no consumer path or name is built into the package.

## Modes and outcomes

`check` evaluates the staged change (and is `skipped` when no staged path is relevant),
`validate` the whole tree, `plan` produces a read-only inventory. The outcome is `pass`, `fail`
(an error finding), `incomplete` or `skipped`. **Incomplete facts never pass**: a configured
analyzer that cannot load, parse failures, or (if the policy says so) unresolved or unsupported
imports make the run `incomplete` (exit 4). Warnings never fail. Reports are sorted and carry no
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
| `domain-dependencies` | every edge between domains is in `mayImport` (type-only edges ignored by default) |
| `cycles` | file-level cycles of static runtime edges (configurable kinds and relations) |
| `restricted-dependency` | files under `from` never depend on the repository files in `to` or the packages in `packages` |
| `resource-ownership` | only `owners` use a resource (an external specifier or a repository file); `owners: []` with an `unowned` reason means no file may |
| `literal-ownership` | only the owner builds paths from an owned string root |
| `unmapped-directories`, `documentation-drift`, `unmodeled-dependency` | advisory drift signals |
| `typescript/bundler-ignore-local` | no local module hidden from the bundler with `webpackIgnore` |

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
directives and C code, assembly, `go:generate`, external modules' code.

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
- `provenance.policyDigest`, when present, is this policy's.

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
