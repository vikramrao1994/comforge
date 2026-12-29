# Changelog

## 0.8.0

- An added domain or exception is relaxed whenever an import that failed before passes after, for each kind of import and also where only a watching rule failed it. Domains with one id or root, and changed owners of literals, are unknown.
- Stricter: an import of a file that no analyzer lists (JSON, a .js beside .ts) counts for the domain of its folder. An added domain that lets files import what they might not before is relaxed (domain-lifts-ban), not only tightened; two domains with one id or root make a change unknown.

## 0.7.1

- The agent-permissions fix hint recommends the space-wildcard form (Bash(bun run test *)): the `:*` form never matches a colon-named script such as test:affected.

## 0.7.0

- diffPolicy classifies a policy change against the trusted base (tightened, relaxed, equivalent, mixed, unknown); a policy-change security rule makes relaxed, mixed, unknown or deleted policies findings; scaffoldArchitecture, scaffoldHygiene and scaffoldSecurity propose editable policies.
- diffPolicy classifies workflow.tdd (a lowered mode, unprotected tests and more exempt paths are relaxed; a runner or test-path change is unknown), specification.required, and makes any other configuration change unknown. A policy renamed out of policy-change paths is deleted.

## 0.6.0

- Unconfigured, omitted or unavailable required analyzers are now incomplete (exit 4), never pass. New Go symbol-usage rule. Rust paths outside use become path edges (new Rust findings). Graphs add facts, symbols and the path relation; older readers refuse them. See decision 0012.
- Rust: globs (followed transitively) and macro_rules! bodies are read; a path through an unreadable glob is unsupported-syntax (incomplete under a strict policy). Go: an unguessed import name also declared locally binds ambiguously. Lower memory for both analyzers. See decision 0012.

## 0.5.0

- Go analyzer (optional peers web-tree-sitter, tree-sitter-go; no Go toolchain): imports, build profiles, go.mod, go.work, replace, vendor. Rules count a dependency resolved to several files once; anchored import-restriction specifiers now fire.

## 0.4.0

- agent-permissions and mcp-servers read Codex (.codex/config.toml with a strict TOML reader, .codex/hooks.json) and OpenCode (opencode.json(c), plugin files) by default; new code hook-changed reports a guard's onFailure or timeout change.

## 0.3.0

- A security engine (runSecurity): agent permissions, MCP endpoints, workflow checks, package scripts, secrets and protected paths, judged by the trusted base's policy and baseline; optional gitleaks, zizmor and osv-scanner adapters and SARIF import. Adds the yaml dependency.
- Fix: a rule whose glob starts at the repository root ("**/…") walked no files and so could never fail; it now sees the whole tree. Hygiene policies with such globs may report findings they silently missed.

## 0.2.1

- Documentation only: a plain-language README for npm, with current links and facts. No code or API change.

## 0.2.0

- reference-integrity accepts an archive of evidence manifests: a removed target resolves only when its exact bytes verify in Git at a commit reachable from HEAD; shallow or unavailable Git is incomplete.
- Archive verification needs an explicit anchor (HEAD, or a retained base that never falls back to HEAD) and reads sizes before content, in bounded batches with object, batch and total limits.

## 0.1.1

- restricted-dependency gains `packages` (packages and built-ins, matched by segments); resource-ownership matches subpaths and fs/node:fs and allows `owners: []` with `unowned`; unsupported patterns are refused and unmatched targets reported instead of passing silently.

## 0.1.0

- First release: language-independent repository hygiene and architecture policy engines with optional TypeScript and Rust analyzers, a normalized dependency graph and incomplete-never-passes coverage.
