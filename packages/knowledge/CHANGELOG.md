# Changelog

## 0.1.2

- Reads bind at most 100 values per statement: lists of paths and section ids are read in chunks (MAX_IN_LIST), so search and retrieval work on SQLite builds with a lower variable limit, such as Cloudflare Durable Objects, with the same results.

## 0.1.1

- Documentation only: a plain-language README for npm, with current links and facts. No code or API change.

## 0.1.0

- First release: a derived, rebuildable index over a repository's committed Markdown. Policy-driven discovery from git, redaction before storage, FTS5 retrieval on a caller-opened SQLite connection, explicit freshness, exact-revision bundles and an injected embedder. No provider, no network call.
- KnowledgePolicySchema and parsePolicy: a corpus policy read from a configuration file is parsed strictly and bounded before use.
- serviceSource and bundleSource: one repository's index or bundle as a KnowledgeSource (search, get, status) for hosts that serve several repositories. A source's status carries counts, freshness and revision, never a host path.
