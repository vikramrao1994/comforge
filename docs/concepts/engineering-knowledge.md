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

Lexical retrieval is complete on its own and involves no model. Hybrid retrieval is optional:
you add a semantic ranking from an embedder you supply. The package contacts no provider, ships
none, and never chooses one. Tested walk-through: [recipe 12](../recipes/12-knowledge-retrieval.md).

**Ranking** (`hybridSearchIndex`, `@comforge/knowledge/semantic`):
1. The lexical exact tiers stay first, in the lexical order: the document's own ticket ID, a
   ticket in the filename, then an exact path.
2. The rest is reciprocal-rank fusion (k = 10) of two lists, each capped at 100 documents and
   each honouring the request's filters (ticket, document type, domain, path prefix, archive):
   - the lexical section ranking (SQLite FTS5, BM25);
   - the semantic ranking, by the best cosine over each document's section chunks.
3. Results are documents with their best sections, each with its path, heading path, commit
   state, revision and the index's freshness.

**Contracts in 0.1.0.**
- **`Embedder`:** `{ model, dimensions, embed(inputs, { timeoutMs }) }`. It returns one
  `Float32Array` per input and throws `EmbeddingProviderError` with a class (`not_configured`,
  `rate_limited`, `http`, `timeout`, `network`, `contract`).
- **Stored format:** fixed per package version. Vectors are 1536-dimensional int8, keyed by the
  model id `text-embedding-3-small`, the input contract `ek003-section-v1` and the text.
  - An embedder must return at least 1,536 dimensions; longer vectors are shortened and
    normalized.
  - The ranking constants were measured with that model. Vectors from another model are stored
    under the same label, so changing models means deleting the vector file and embedding
    again.
- **Vector storage:** a local SQLite file beside the index (`vectorFile`), holding only
  content-addressed vectors and no text. A bundle can carry its own vectors file. 0.1.0 has no
  adapter for an external vector database.
- **Indexing:** `embed({ budgetUsd })` embeds new or changed sections and removes orphaned
  vectors.
  - Spend is estimated as characters ÷ 4 at list price before any call. A run past the budget
    throws `EmbedBudgetExceededError`; the default budget is $0.50.
  - Rate limits back off and retry up to 8 times.
  - Archived documents are never embedded.
  - Run it after the index refreshes, for example on merges to the base branch. A section
    changed since the last run ranks lexically until then.
- **Queries:** one embedding per search, with `timeoutMs` = 2,500 passed to your adapter, which
  must enforce it. A process makes at most 60 query embeddings per minute.

**Exact fallback.** The answer is the lexical ranking, byte for byte, whenever:
- the kill switch `semanticDisabled` is set;
- the query is empty;
- there is no embedder, or no vectors;
- the query embedding throws, returns nothing, or returns a short vector;
- the rate cap is reached.

`lastSearchMode()` reports `hybrid` or `lexical`. A provider failure never errors a search and
never widens what is returned.

**Where it runs.**
- The stock `comforge knowledge` CLI and `comforge-mcp` are lexical.
- Hybrid needs your own program (`createKnowledgeService` with an `embedder`) or your own MCP host
  (a `knowledge` host returning `serviceSource(service, { hybrid: true })`, or a bundle with its
  vectors).

**Data and credentials.**
- At `embed()` time, section text (title, heading path, body window) goes to your provider. At
  search time, the query goes to it.
- Text is redacted for secret-like values before it is stored, and so before it is embedded.
- The credential stays in your adapter.

**Evidence.**
- Hybrid ranking was not part of the [guided campaign](../benchmarks/guided-integration-001.md),
  which was lexical-only.
- The reference consumer's migration showed parity with its previous implementation (30 of 30
  identical ranked answers, recorded query vectors) and nothing more
  ([benchmarks](../benchmarks/README.md#measurements-from-the-reference-consumer)).
- No claim is made that hybrid outranks lexical in general.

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
[runnable example](../../examples/knowledge-consumer/). This repository indexes its own documents
the same way: [the knowledge map](../contributing/knowledge.md).
