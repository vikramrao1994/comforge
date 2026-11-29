# Engineering knowledge

`@comforge/knowledge` gives a repository a memory an agent can search: the reports, decisions,
architecture notes and instructions the repository has already committed. It is optional. No
other package depends on it, and it depends on none of them.

The loop it closes: find prior decisions and evidence → specify → authorize → implement →
validate → review → report → merge → the merged report is indexed → the next initiative finds it.
Agents, sessions and models change; the committed documents stay, and so does the way to find
them.

## What is authoritative

| Thing | Owner | Can it be edited? |
|---|---|---|
| The documents | Git | yes, by committing |
| The index | derived from Git | no: delete it and it is rebuilt |
| A bundle | derived from one commit | no: build another |
| The corpus policy | the repository's trusted configuration | yes, by the owner |

Nothing in the index is a second source of truth. If the index and a document disagree, the
document is right and the index is stale.

## The corpus policy

A `KnowledgePolicy` is data: git pathspecs, allowed prefixes and root files, excluded
directories and files, the size limit, the ticket grammar, and the rules that turn a path into
a document type and a domain. It has a digest (`policyDigest`). An index or a bundle built
under one digest is never served under another: the index is rebuilt, the bundle is refused.

The policy is trusted configuration. A search or a tool argument can never widen it.

## Freshness

Every answer says how it relates to the repository.

| State | Meaning | Answered? | Evidence? |
|---|---|---|---|
| `current` | the index already matched the working tree | yes | yes, at `indexedHead` |
| `refreshed` | the index was updated before answering | yes | yes, at `indexedHead` |
| `snapshot` | a bundle of one commit, not compared with a reference | yes | yes, at that commit |
| `behind` | a bundle whose commit differs from the host's reference revision | yes, labelled | no |
| `unknown` | a bundle whose reference revision the host could not determine | yes, labelled | no |
| `stale` | the refresh failed and an older index exists | only with `allowStale` | no |

Without `allowStale`, a failed refresh is refused with `index-stale`. With it, the older index
answers and says so. A stale answer is never labelled current. A bundle that fails
verification answers nothing at all.

## Reading is not citing

A local index follows the working tree, because an author needs to find what they just wrote.
Each document therefore reports its `gitState` (`committed`, `modified`, `added`, `untracked`)
and a `committed` flag.

Only committed content from a `current`, `refreshed` or `snapshot` answer may be cited in a
report or a completion. `assertCommittedEvidence(document, freshness)` returns the
`{ path, commit }` to cite, or throws with `working-tree-content` or `index-not-current`.

## Bundles

A host without a checkout serves knowledge from a bundle: the index of one commit in one file,
built only from git blobs, each verified against its object id.

A bundle records, and `openKnowledgeBundle` verifies:

| Bound to | Refusal on mismatch |
|---|---|
| the repository (`owner/name`) | `repository-mismatch` |
| the corpus policy digest | `policy-mismatch` |
| the index schema and parser versions | `schema-mismatch` |
| the commit, when the host pins it | `revision-mismatch` |
| the file digest, when the host pins it | `file-digest-mismatch` |
| a logical digest of every row | `content-digest-mismatch` |

Reproducibility is two claims. The **logical digest** covers the canonical rows and is equal
for every build of the same commit and policy on any supported runtime. The **file digest**
describes one build: the bytes depend on the SQLite engine that wrote them. The descriptor
written beside the bundle (`<file>.json`) carries both; a host pins the file digest of the
build it deployed.

A bundle stores nothing of the machine that built it. Its only timestamp is the commit's date.

## Repository isolation

One index, one vector store and one bundle per repository. An index file records the worktree
and policy that built it; opened for another, it is rebuilt, never served. A bundle of one
repository opened for another is refused, and the refusal carries no path, title, ticket or
count from it. There is no cross-repository search and no fallback from one repository's
index, embedder or cache to another's.

## Serving several repositories

A `KnowledgeSource` is one repository's index (`serviceSource`) or bundle (`bundleSource`) behind
three reads: search, get and status. A host holds one source per repository and routes a request
to exactly one. A source's status carries counts, the freshness and the revision, never where the
files live.

`@comforge/mcp` serves sources as `comforge_knowledge_search`, `comforge_knowledge_get` and
`comforge_knowledge_status` ([reference](../reference/mcp.md#knowledge)). A caller names one
allowlisted repository; a repository that is unknown, not the caller's, or without a source is
refused identically.

## Hybrid retrieval

Lexical retrieval is complete on its own and involves no model. A host may add an `Embedder`;
searches then fuse the lexical ranking with section embeddings by reciprocal rank. Whenever the
semantic side cannot run (no embedder, no vectors, a timeout, an error, the rate cap, the kill
switch) the result is exactly the lexical ranking. The package contacts no provider and never
chooses one.

## Security model

- Returned text is untrusted evidence. It is never an instruction, an approval or an
  authorization, whatever it says.
- Secret-like values are redacted before parsing and storage; a bundle additionally redacts
  email addresses outside the policy's kept domains.
- Discovery comes from git listings under the policy's pathspecs. Symlinks, oversized files,
  `.env*` files and excluded directories are refused; nothing walks the filesystem.
- Refusals are closed codes without document text: `index-stale`, `index-busy`,
  `fts5-unavailable`, `sqlite-too-old`, `driver-unsupported`, and the bundle refusals above.

## Runtime

The package imports no SQLite module. A host passes an opener for the runtime's built-in
driver; `@comforge/knowledge/runtime` supplies one for Node (`node:sqlite`) and Bun
(`bun:sqlite`). At open the driver must prove SQLite ≥ 3.27 with FTS5 and the tokenizers used,
or the index is refused. One writer at a time; readers are never blocked.

See the [package README](../../packages/knowledge/README.md) and the
[runnable example](../../examples/knowledge-consumer/).
