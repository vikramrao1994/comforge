# Repository policy

`comforge hygiene` and `comforge architecture` check a repository against policies the
repository commits: which artifacts are protected, what is archived, which domains may depend on
which, who owns a resource or a path layout. They run offline, need no model and no credentials,
and never change a file. The engines are in the optional
[`@comforge/validation`](../../packages/validation/README.md) package.

## Policies are language-independent; analysis is language-specific

```mermaid
flowchart LR
  policy["Policy (JSON)<br/>domains, rules, owners,<br/>reasoned exceptions"] --> engine
  subgraph analyzers["Analyzers (optional peers)"]
    ts["TypeScript<br/>ts-morph"]
    rs["Rust<br/>tree-sitter + cargo metadata"]
    go["Go (unreleased)<br/>tree-sitter + go.mod/go.work"]
    other["any tool<br/>--graph FILE"]
  end
  ts & rs & go & other --> graph["comforge-dependency-graph/v1"]
  graph --> engine["Engines<br/>hygiene · architecture"]
  repo["Working tree and Git"] --> engine
  engine --> report["comforge-validation-report/v1<br/>findings · coverage · outcome"]
```

A domain, a dependency rule or an ownership rule is written once and applies to every analyzed
language. An analyzer only produces facts: files, edges with a kind (`runtime`, `type`, `dynamic`,
`build`, `test`), a relation (`import`, `use`, `module-declaration`, …) and a resolution
(`resolved`, `external`, `unresolved`, `unsupported`). Relationships no static graph can show,
such as a TypeScript module calling Rust through WebAssembly, are declared in the policy and
never inferred.

Built-in analysis covers TypeScript/JavaScript and a bounded subset of Rust module resolution.
Go analysis (module, workspace and build-profile aware; not in the published 0.4.0) is in the
repository for the next release: a Go import names a package, so it becomes one edge per file of
that package, and the rules count each import once. Any other language contributes through a
supplied graph. A supplied graph is checked against the
working tree (completeness, content digests, consistency, analyzer status), and it stays
diagnostic unless the policy trusts its producer, because no check can prove a producer kept
every edge.

## A clean result means complete facts

A check that silently skips what it cannot parse is worse than no check. Every specifier gets a
resolution; parse failures, unresolved and unsupported imports are counted per analyzer and
reported. A configured analyzer that is missing, or a coverage gap the policy marks
`incomplete`, makes the outcome `incomplete` (exit 4): never `pass`. Known gaps can be
acknowledged with a reason, and an acknowledgement or exception that matches nothing is itself
reported.

## Where it runs

| Boundary | Command |
|---|---|
| pre-commit hook | `comforge hygiene check && comforge architecture check` (staged change, fast path when irrelevant) |
| `comforge verify` | list `comforge hygiene validate` and `comforge architecture validate` in `validation.commands` |
| CI | the same `validate` commands; `--json` reports are deterministic and diffable |
| review | `comforge architecture plan --json`: dependency matrix, coupling, declared relationships |

See the [CLI reference](../reference/cli.md#repository-policy) and the
[polyglot reference repository](../../examples/validation-consumer/README.md).
