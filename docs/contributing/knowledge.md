# The knowledge map

This repository uses its own published packages to remember what it decided. The documents are
the ones you already see under `docs/`, `skills/` and the package READMEs. Nothing is copied
into a second tree. Two small files describe them:

| File | Says | Read by |
|---|---|---|
| [`comforge.knowledge.json`](../../comforge.knowledge.json) | which committed Markdown is indexed, its document type and domain, and what a bundle may carry: the corpus policy of [`@comforge/knowledge`](../concepts/engineering-knowledge.md) | the published `comforge knowledge` and `comforge-mcp` in `harness/` |
| [`context/knowledge.json`](../../context/knowledge.json) | who owns each document, how much authority it has, what keeps it fresh, whether it may leave the repository, and where to start reading per area | `bun tooling/validate.ts knowledge` |

`bun tooling/knowledge.ts` prints the inventory: every collection with its document count,
authority, export class and last change. Add `--ids` for each document's id.

## Areas

Start here instead of searching. Each area lists its documents and the source files that state
the same facts; where they differ, the source wins.

| Area | Start with | Source of truth beside the documents |
|---|---|---|
| architecture | [architecture](../concepts/architecture.md) | `comforge.architecture.json`, `tooling/release/packages.ts` |
| decisions | [decisions](../decisions/) | the `Status:` line of each record |
| engineering | [contributing](contributing.md), [what enforces what](enforcement.md) | `biome.json`, `commitlint.config.ts`, `tests/cli/contracts.test.ts` |
| security | [authorization and trust](../security/authorization-and-trust.md) | `tooling/disclosure.ts`, `.github/CODEOWNERS` |
| frontend | [website frontend rules](website-frontend.md) | `apps/website/scripts/check-design.ts` |
| operations | [release governance](release-governance.md), [CI](ci.md) | `harness/package.json`, `comforge.config.json` |
| agents | [`CLAUDE.md`](../../CLAUDE.md), this page | `context/routing.json`, `tooling/agent-hook.sh` |
| benchmarks | [methodology](../benchmarks/methodology.md), [known limitations](../troubleshooting/known-limitations.md) | `evidence/benchmarks` |
| product | [documentation index](../README.md) | `docs/capabilities.json` |

## What every document carries

| Property | Where it lives | Checked |
|---|---|---|
| **Id** | `<collection>:<path inside it>`, for example `decisions:0002-published-harness`. A decision's number never changes | a rename is a new id; links and routing fail until they follow |
| **Authority** | the collection: `generated` (from the contracts), `decision`, `canonical` (the current handwritten description), `guidance` (instructions and skills), `record` (true when written). Stronger wins; the source wins over all | schema |
| **Status** | current unless a decision's `Status:` line says `superseded by` or `withdrawn`, or the file is under an `archive/` directory | decisions: format, numbering, both directions |
| **Owner** | the collection's `owner`, declared under `owners` | every document has exactly one collection |
| **Provenance** | the path and the commit. Every search answer carries both, and whether the text is committed | by the index, not by hand |
| **Freshness** | the collection's rule, below | per rule |
| **Supersession** | a decision names its successor and the successor says `Supersedes`; any other retired document moves under `archive/` and is searched only on request | a current document may not link a retired decision |
| **Classification** | `public` (approved to leave the repository) or `internal` (for contributors and agents here) | against the website and the bundle scope |
| **Retrieval scope** | `index`: `bundle` (local index and exact-revision bundles) or `local`; `website`: published or not | against the corpus policy and the website's selection |

### Ownership

There is one owner today, the maintainer named in `.github/CODEOWNERS`. The field exists so a
second owner is a data change. Code-owner review is not required by the ruleset yet, so
ownership is who is asked, not a gate ([what enforces what](enforcement.md#release-ownership)).

### Freshness rules

| Rule | Meaning | Enforced by |
|---|---|---|
| `generated` | written by a generator | the named check fails on drift |
| `executed` | recipes and recorded demos, run as written against the published harness | the named check |
| `checked` | handwritten reference held to the contracts | the named checks |
| `review` | handwritten; stale when the collection has neither changed nor been reviewed for `everyDays` | `validate knowledge`, as of the date of the commit being validated |
| `record` | reports, benchmarks, decisions: true when written, never updated, only superseded | decisions by their status; other records by review |

Review freshness reads Git: the last commit that touched the collection, or `freshness.reviewed`
when a review changed nothing. Judging against the commit date, not the clock, means an old
commit validates the same way forever. A shallow clone cannot see the history and passes.

## Searching it

```sh
bun run harness -- knowledge status --json
bun run harness -- knowledge search "why is the harness a published release" --json
bun run harness -- knowledge search "release intent" --doc-type skill --json
bun run harness -- knowledge get --path docs/decisions/0002-published-harness.md --outline --json
```

Agent clients get the same index through the `comforge` MCP server of `.mcp.json`,
`.codex/config.toml` and `opencode.json` (read-only profile, knowledge tools only).

Representative searches and the document each must cite are a fixture
(`tests/knowledge/fixtures/retrieval-cases.json`), run against the published harness by
`tests/knowledge/retrieval.test.ts`. Add a case when a search that should have worked did not.

Retrieval is lexical: the stock CLI and MCP server have no embedder, so a question phrased in
words no document uses finds little. Search with the terms a document would use, filter with
`--doc-type` or `--domain`, and read the outline before a section.

### What a stale or changed index does

- **A changed document** is picked up on the next read: the answer says `refreshed`, then
  `current`. Text that is not committed is labelled (`gitState`, `committed: false`) and must not
  be cited.
- **A changed policy** rebuilds the index: one built under another policy digest is never served.
- **A refresh that fails** refuses with `index-stale` (exit 1). With `--allow-stale` the older
  index answers and says `stale`. Do not turn that on to make an error go away.
- **The MCP server reads the policy from the base branch**, not from the working tree, so a
  policy change on a branch is visible to the CLI first and to MCP clients after the merge.
  Until then the two see different digests and each rebuilds the index the other left.

### Serving it remotely

Nothing in this repository serves its knowledge over HTTP. A remote host that answers
`repository-not-served` for this repository is missing one of these, and each is an operator
action outside the repository:

1. **A source.** Build a bundle of a commit of `main` with
   `comforge knowledge bundle --revision <SHA> --out <FILE>` and give it to the host
   (`bundleSource`, [MCP reference](../reference/mcp.md#knowledge)). The bundle carries `docs/`
   only, the public subset.
2. **The same policy.** The host opens the bundle with this repository's corpus policy; another
   digest is refused (`policy-mismatch`).
3. **Pins.** The host pins the repository name and the bundle's file digest from its descriptor.
4. **An allowlist entry.** The principal's repository allowlist names this repository; without it
   the refusal is the same `repository-not-served`.
5. **Authentication and the `Host` and `Origin` allowlists**, which are the host's own
   ([recipe 17](../recipes/17-remote-http-mcp.md)).

Rebuild the bundle after merges to `main`. A bundle whose commit is behind answers, labelled
`behind`, and is not evidence.

## The public subset

The website publishes every Markdown file under `docs/`, and a bundle carries `docs/`. So the
rule is simple: **`docs/` is public**. Skills, `CLAUDE.md`, `AGENTS.md` and the routing and
knowledge manifests are internal: indexed locally, never exported.

`validate knowledge` holds both sides to the manifest. A document under `docs/` whose collection
is internal fails, a new directory under `docs/` fails until it is classified, and the check
fails closed if the website changes how it selects documents. The disclosure scan
(`validate disclosure`) covers every tracked file whatever its class.

## Keeping it current

| When | Do |
|---|---|
| You add a document | Put it where its collection already is. A new directory needs a collection in `context/knowledge.json` and, outside `docs/` and `skills/`, a path in `comforge.knowledge.json`. Link it from the index |
| You rename or move one | Update the links and `context/routing.json`; the id changes with the path |
| A decision is replaced | Write the next number with a line that starts `Supersedes` and links the old record with its number as the link text. Change the old record's status line to `Status: superseded by`, a link to the new record whose text is its number, and a full stop; change nothing else. Fix every current document the check lists |
| A document is retired | Move it under an `archive/` directory of its section, or delete it; a record that other records cite stays |
| Two documents say the same thing | Keep the paragraph in the one that owns the subject and link it. Accept a duplicate only with a reason, under `duplicates.accepted` |
| A review collection is overdue | Read it against the source files of its area. Fix what is wrong; if nothing is, set `freshness.reviewed` to the day you did it |
| The corpus policy changes | It is trusted configuration: the owner reviews it. The index rebuilds itself; a remote host needs a new bundle |
| You write an initiative report | Write it as `docs/reports/<initiative>.md`, list it in `docs/pages.json` and link it from `docs/README.md`. Keep raw text artifacts (JSON, logs) under `evidence/<initiative>/`, with at most a short README that lists them and links the report. Never commit screenshots or other images, video or binary captures: attach them to the issue or pull request with `comforge artifacts attach --purpose evidence --commit <sha>` (skill comforge-artifacts) and link those comments. `validate knowledge` refuses a longer README there, because `evidence/` is not indexed |
| A report is merged | Nothing locally: the next search finds it. The remote knowledge host serves it after its next deployment ([post-merge refresh](../../apps/knowledge-mcp/README.md#post-merge-refresh)) |

Before reporting done: `bun tooling/validate.ts knowledge enforcement docs links disclosure`.

## Agent clients

What was run with a real client in a scratch clone of this repository (December 2026), using
the committed hook configuration. Anything not listed was not run.

| Client | Direct `git push` | Harness not installed | Limits |
|---|---|---|---|
| Claude Code 2.1.276 | denied before it ran | every checked call blocked, naming `bun run harness:install` | headless sessions (`claude -p`) |
| OpenCode 2.4.5 | denied before it ran | every checked call blocked in a session started without the harness | the plugin loads once per OpenCode server: removing the harness under a running server leaves the loaded policy in force; the plugin does not compare the installed version with the pin |
| Codex 0.144.6 | not verified | not verified | no session could start on the test machine (the configured model needs a newer Codex). The hook script is tested with Codex-shaped events only (`tests/repository/agentHooks.test.ts`) |
