<a id="recipes-and-examples"></a>

# Recipes: end-to-end scripts CI runs

A recipe is the complete script for one task, run in CI exactly as written. Read the
[guide](../guides/README.md) for a task first: it has the steps and the code to copy. Come here
to reproduce a result end to end, or to see every command and its expected outcome.

CI runs every `sh recipe` block on these pages (`tests/docs/recipes.test.ts`;
`bun tooling/docs/recipes.ts` locally) against the **published** packages pinned in
[`harness/package.json`](../../harness/package.json), never the unreleased workspace sources.
GitHub is a local synthetic server and no recipe needs a credential. Two reach the network:
recipe 14's captured section 4 (not executed in CI), and recipe 16, which installs the
benchmark's own pins from npm when they are missing. Recipe 20's command-line section needs real
GitHub and is not executed; its SDK section is.

## By task

| You want to | Read | Reproduce |
|---|---|---|
| find why something was decided, what was rejected, and the section to cite | [guide](../guides/find-decisions.md) | [12](12-knowledge-retrieval.md) |
| add hybrid retrieval with your own embedding provider, and know when it falls back | [guide](../guides/hybrid-retrieval.md) | [12](12-knowledge-retrieval.md) |
| bring existing issues and pull requests under the lifecycle | [guide](../getting-started/existing-repository.md) | [18](18-brownfield-adoption.md) |
| block a change that widens an agent's permissions or drops a CI check | [guide](../guides/secure-agent-changes.md) | [19](19-secure-agent-changes.md) |
| hand a specification and mockups to a coding agent, and get screenshots back bound to a commit | [guide](../guides/exchange-artifacts.md) | [20](20-artifact-exchange.md) |
| run a governed change from specification to pull request | [guide](../guides/govern-writes.md) | [1](01-first-governed-initiative.md), then [5](05-owner-grants.md) |
| resume an initiative, and tell recorded history from live state | [guide](../guides/verify-evidence.md) | [4](04-interrupted-handover-and-recovery.md) |
| recover an interrupted write without duplicating it (reconciliation, not exactly-once) | [concept](../concepts/persistence-and-reconciliation.md) | [4](04-interrupted-handover-and-recovery.md) |
| review a pull request against its specification and exact head | [guide](../guides/verify-evidence.md) | [6](06-specification-review-revision.md) |
| write a report whose facts can't be edited after the fact | [guide](../guides/verify-evidence.md) | [13](13-evidence-report.md) |
| give an agent read-only MCP tools, a tool set and skills | [guide](../integrations/README.md) | [2](02-mcp-for-coding-agents.md), [15](15-agent-setup-and-compact-reads.md) |
| read less: sections, summaries, `known` digests | [guide](../guides/find-decisions.md) | [15](15-agent-setup-and-compact-reads.md) |
| host several repositories behind your own identity and per-repository authorization | [concept](../concepts/host-services.md) | [17](17-remote-http-mcp.md), [7](07-embedded-host-services.md) |
| call the lifecycle from your own TypeScript, with your own adapters | [concept](../concepts/host-services.md) | [7](07-embedded-host-services.md), [8](08-file-and-sqlite-persistence.md) |
| use a package from TypeScript, from a complete runnable project | [examples](../../examples/typescript/) | |
| check what you installed, read a release back before adopting it, roll back | [quickstart](../getting-started/quickstart-cli.md#upgrades-rollback-and-credentials) | [14](14-consumer-verify-and-update.md) |
| run the benchmark harness on a public fixture, offline | [methodology](../benchmarks/methodology.md) | [16](16-benchmark-fixture.md) |

Architecture and hygiene policy has no recipe yet: see the
[guide](../guides/enforce-architecture.md), the [recorded demo](../demos/architecture-check.md)
and the [TypeScript example](../../examples/typescript/architecture-validation/).

## Interfaces

Each recipe names the interface it uses. **TypeScript** is the SDK, imported from the published
packages; **CLI** is `comforge`; **MCP** is `comforge-mcp` or a host you write. They are not
interchangeable everywhere: hybrid retrieval exists only in the SDK, the security check has no MCP
tool, and owner signing is a CLI workflow. A page says which interfaces support its task, and
shows tabs only where two of them do the same thing.

The [TypeScript examples](../../examples/typescript/) are the SDK path: complete projects with
native `.ts` files, pinned to published versions, that CI installs from npm and runs on Node and
Bun. Docs pages show code from them, never a copy. The `sh recipe` blocks below are the
end-to-end reproductions: CI runs them exactly as written.

## All recipes

| Recipe | You learn | Interface | World | Project |
|---|---|---|---|---|
| [1 · First governed initiative](01-first-governed-initiative.md) | configure, specify, start, verify, deliver | CLI | synthetic GitHub | Makefile |
| [2 · MCP for coding agents](02-mcp-for-coding-agents.md) | register `comforge-mcp`, profiles, what an agent sees | MCP | synthetic GitHub | Makefile |
| [3 · Parallel initiatives](03-parallel-initiatives.md) | two tickets at once, separate checkouts and records | CLI | synthetic GitHub | Makefile |
| [4 · Interrupted handover and recovery](04-interrupted-handover-and-recovery.md) | a lost answer, `recover`, `--abandon`, finishing on another agent | CLI | synthetic GitHub, injected faults | Makefile |
| [5 · Owner grants](05-owner-grants.md) | `owner-grant` mode, signing, scoped grants | CLI · [TypeScript](05-owner-grants.md#in-typescript) | synthetic GitHub | Makefile |
| [6 · Specification, review, revision](06-specification-review-revision.md) | advisory reviews bound to a head, `revise`, stale reviews | CLI | synthetic GitHub | Makefile |
| [7 · Embedded host services](07-embedded-host-services.md) | `createLifecycleServices` and `createEngineeringHost` in your program | TypeScript | synthetic GitHub | TypeScript |
| [8 · File and SQLite persistence](08-file-and-sqlite-persistence.md) | ledgers, compare-and-swap, the conformance suite | TypeScript | none | JavaScript |
| [9 · Non-TypeScript project](09-non-typescript-project.md) | governing a Python package; failing validation blocks publication | CLI | synthetic GitHub | Python |
| [10 · Governed npm release](10-governed-npm-release.md) | intents, plan, rehearsal, owner authorization (repository tooling) | repository tooling | this repository | — |
| [11 · Context routing](11-context-routing.md) | routing a task to its files, skill and validation | repository tooling | this repository | — |
| [12 · Knowledge retrieval](12-knowledge-retrieval.md) | lexical search and citation, hybrid retrieval with an injected embedder, fallback | TypeScript · CLI | none | Markdown |
| [13 · Evidence report](13-evidence-report.md) | observe, generate, manifest and verify a report; a hand-edited fact is caught | CLI | synthetic GitHub | Makefile |
| [14 · Consumer verify and update](14-consumer-verify-and-update.md) | verify installed packages, tamper detection, provenance exceptions, readback, update and rollback | CLI | none (section 4: npm and github.com, captured) | npm project |
| [15 · Agent setup and compact reads](15-agent-setup-and-compact-reads.md) | skills and a read-only MCP entry, a tool set, task routing, `known` digests | MCP · CLI | synthetic GitHub (no call made) | npm project |
| [16 · Benchmark fixture](16-benchmark-fixture.md) | build the public fixture, run the harness readiness gates with no model | repository tooling | this repository | — |
| [17 · Remote HTTP MCP](17-remote-http-mcp.md) | `createHttpHandler` behind your authentication: two principals, a checkout-free repository, a remote client | MCP (TypeScript host) | synthetic GitHub, a real HTTP listener | JavaScript |
| [18 · Brownfield adoption](18-brownfield-adoption.md) | bootstrap order; carry existing work over with `cherry-pick -x`; adopt a hand-written issue (`spec adopt`) and an open pull request (`adopt`) in place | CLI | synthetic GitHub | Makefile |
| [19 · Secure agent changes](19-secure-agent-changes.md) | a policy on the base branch; a weakening change blocked with its fixes; a relaxed policy in the same change still blocked; the fix passes | CLI · [TypeScript](../guides/secure-agent-changes.md#2-run-it) | local bare remote | Makefile, GitHub Actions |
| [20 · Artifact exchange](20-artifact-exchange.md) | attach, discover, pull verified, supersede, commit-bound evidence, a tampered file refused; the same through the CLI | TypeScript · CLI | a fetch-level GitHub stand-in (section 2: GitHub, not executed) | JavaScript |

Writing a recipe: a page `NN-name.md` here. Declare its world on the line after the title
(`<!-- recipe: {"world": "github"} -->` or `"repository"`), fence executable blocks as
` ```sh recipe `, and put an expectation after a block when it must not simply exit 0:
`<!-- recipe-expect: {"exit": 1, "json": {"error": "validation-failed"}} -->`. Variables and the
working directory carry over between blocks. Fixture hooks before a block:
`<!-- recipe-before: {"faults": ["network-after"]} -->`, `{"login": "…"}`.
The runner's contract is the header of [`tooling/docs/recipes.ts`](../../tooling/docs/recipes.ts).

Write examples use isolated synthetic fixtures only; no recipe writes to a real repository.

## Examples

Task-first TypeScript projects: [`examples/typescript`](../../examples/typescript/) (above).

The package consumers below are exhaustive conformance programs with synthetic data, each shipped on its package's release branch and
exercised from the packed tarball in CI:

| Example | Shows |
|---|---|
| [`examples/core-consumer`](../../examples/core-consumer/) | specifications, grants, receipts, lifecycle decisions, reviews, completion records |
| [`examples/github-consumer`](../../examples/github-consumer/) | the GitHub transport and caller-authorized writes against a fake server |
| [`examples/ledger-consumer`](../../examples/ledger-consumer/) | the file and SQLite ledgers |
| [`examples/cli-consumer`](../../examples/cli-consumer/) | a non-TypeScript (Makefile) project governed by the CLI |
| [`examples/mcp-consumer`](../../examples/mcp-consumer/) | stdio and HTTP MCP servers for a Makefile and a TypeScript repository |
| [`examples/knowledge-consumer`](../../examples/knowledge-consumer/) | index, search, cite, bundle and tamper with `@comforge/knowledge`, lexical and hybrid |
| [`examples/validation-consumer`](../../examples/validation-consumer/) | architecture and hygiene policy over a TypeScript web app and a Rust crate |
| [`tests/mcp/fixtures/two-package-consumer`](../../tests/mcp/fixtures/two-package-consumer/) | a host that depends on exactly `@comforge/cli` and `@comforge/mcp` |
