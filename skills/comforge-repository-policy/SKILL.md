---
name: comforge-repository-policy
description: Check a repository against its hygiene and architecture policies before committing and before reporting work done, and treat incomplete results and policy changes correctly.
category: consumer
---

# comforge-repository-policy

Check a repository against its hygiene and architecture policies before committing and before reporting work done, and treat incomplete results and policy changes correctly.

## When to use

- Before committing: the staged change against `comforge.hygiene.json` and `comforge.architecture.json`.
- Before reporting a change complete, and when a check, hook or CI job reports a rule id.

## Prerequisites

- The optional `@comforge/validation` package; without it these commands exit 2 and name the install line.
- The analyzers the policy configures: `ts-morph` (TypeScript), `web-tree-sitter` and `tree-sitter-rust` plus `cargo` (Rust), `web-tree-sitter` and `tree-sitter-go` (Go; no Go toolchain; not in 0.4.0).
- Older releases lack these commands; check `comforge capabilities` first.

## Examples

```sh
npx comforge hygiene check --agent
npx comforge architecture check --agent
npx comforge architecture validate --agent
npx comforge architecture plan --json          # matrix, coupling, declared relationships
npx comforge hygiene plan --json               # KEEP / SAFE_DELETE_CANDIDATE / REVIEW_REQUIRED
```

## Decision rules

- Exit 1 is an error finding: fix the code. Exit 4 is incomplete: install the missing analyzer, configure an analyzer `coverage.require` names, or fix the coverage gap. Never remove an id from `coverage.require` to make a run pass. Exit 0 with `skipped` means nothing relevant was staged.
- A `symbol-usage` finding (Go, validation 0.6.0+) names a forbidden package member such as `os.StartProcess`: remove the call or reference; do not route it through a wrapper package, reflection or a `//go:linkname` to evade it. An `ambiguous` use is incomplete: give the import an explicit name or remove the dot import.
- Rust paths written outside `use` (`std::net::TcpStream::connect`) are dependencies too (validation 0.6.0+): a finding on such a path is fixed like an import. An `unsupported-syntax` warning on a Rust path means a glob the analyzer cannot read may bring its first segment; under a strict policy it is incomplete. Name the item explicitly instead of widening the policy.
- Never report an `incomplete` run as passing, and never call `check` a full regression pass.
- Read each finding's `rule`, `path`, `line`, `message` and `remediation`; the rule id is the repository's own.
- Warnings never fail; report new warnings your change introduced.
- `plan` output is evidence for a human. Never delete, archive or move a file because plan classified it.

## Security boundaries

- The policies are trusted repository configuration. Never widen `mayImport`, add an owner, an exception or a coverage acknowledgement to make a check pass; propose it, with a reason, for owner review.
- A graph passed with `--graph` is verified against the working tree and is diagnostic (at best `incomplete`) unless the policy trusts its producer. Never hand-edit a graph, or add a trusted producer, to change a verdict.
- The engines read only, call no model and no network service, and never change a file.

## Validation

```sh
npx comforge architecture validate --json   # outcome, findings, coverage per analyzer
npx comforge hygiene validate --json
```

## Failure and recovery

- `validation-not-installed`: install `@comforge/validation` (exact version) next to `@comforge/cli`.
- `config-missing` / `config-invalid`: the policy file is absent or fails its schema; the `issues` list names each problem.
- `analyzer … is unavailable`: install the named peer, or put `cargo` on PATH for Rust.
- Go `not built: no declared build profile …`: the file is excluded under every profile in `analyzers.go.profiles`; propose a profile or a reasoned acknowledgement, never delete the constraint to pass.
- `policy/unused-exception`: the allowance matches nothing; propose removing it.

## References

- [Repository policy](../../docs/concepts/repository-policy.md)
- [CLI reference](../../docs/reference/cli.md#repository-policy)
- [@comforge/validation](../../packages/validation/README.md)
