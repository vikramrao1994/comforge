# Repository policy

`comforge hygiene` and `comforge architecture` check a repository against policies the
repository commits: which artifacts are protected, what is archived, which domains may depend on
which, who owns a resource or a path layout. They run offline, need no model and no credentials,
and never change a file. The engines are in the optional
[`@comforge/validation`](../../packages/validation/README.md) package.

## Policies are language-independent; analysis is language-specific

```mermaid
flowchart LR
  accTitle: From policy and analyzers to a validation report
  accDescr: Language analyzers for TypeScript, Rust, Go or any tool's graph file produce one dependency graph. The hygiene and architecture engines read that graph, the JSON policy and the working tree, and write a validation report with findings, coverage and an outcome.
  policy["Policy (JSON)<br/>domains, rules, owners,<br/>reasoned exceptions"] --> engine
  subgraph analyzers["Analyzers (optional peers)"]
    ts["TypeScript<br/>ts-morph"]
    rs["Rust<br/>tree-sitter + cargo metadata"]
    go["Go<br/>tree-sitter + go.mod/go.work"]
    other["any tool<br/>--graph FILE"]
  end
  ts & rs & go & other --> depgraph["comforge-dependency-graph/v1"]
  depgraph --> engine["Engines<br/>hygiene · architecture"]
  repo["Working tree and Git"] --> engine
  engine --> report["comforge-validation-report/v1<br/>findings · coverage · outcome"]
```

A domain, a dependency rule or an ownership rule is written once and applies to every analyzed
language. An analyzer only produces facts: files, edges with a kind (`runtime`, `type`, `dynamic`,
`build`, `test`), a relation (`import`, `use`, `module-declaration`, …) and a resolution
(`resolved`, `external`, `unresolved`, `unsupported`). Relationships no static graph can show,
such as a TypeScript module calling Rust through WebAssembly, are declared in the policy and
never inferred.

Built-in analysis covers TypeScript/JavaScript, Go (module, workspace and build-profile aware;
published in 0.5.0) and a bounded subset of Rust module resolution. A Go import names a package,
so it becomes one edge per file of that package, and the rules count each import once. Since
validation 0.6.0, Rust paths written in code, not only
in `use` (`std::net::TcpStream::connect(…)`), become dependency edges, and Go symbol facts let a
`symbol-usage` rule restrict members of a package (`os.StartProcess`) while allowing others
(`os.Stdin`), judged syntactically, never by dataflow. Any other language contributes through a
supplied graph. A supplied graph is checked against the
working tree (completeness, content digests, consistency, analyzer status), and it stays
diagnostic unless the policy trusts its producer, because no check can prove a producer kept
every edge.

## A clean result means complete facts

A check that silently skips what it cannot parse is worse than no check. Every specifier gets a
resolution; parse failures, unresolved and unsupported imports are counted per analyzer and
reported. A configured analyzer that is missing, or a coverage gap the policy marks
`incomplete`, makes the outcome `incomplete` (exit 4): never `pass`. Required coverage
(`coverage.require`) is computed from the policy, not from what a graph contains. Since validation
0.6.0, a required analyzer the policy does not configure is
`incomplete` in every mode, and `check` cannot skip it. A fact a rule needs that a supplied graph
does not declare (symbol facts, Rust path facts) is also `incomplete`. Known gaps can be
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

## A policy is changed like code, and judged against the base

The hygiene and architecture engines read the policy in the working tree: that is what makes a
policy editable. What keeps an edit honest is the security policy's `policy-change` rule, read
from the trusted base: it compares the candidate's policy with the base's and classifies the
change as tightened, relaxed, equivalent, mixed or unknown. A relaxation, such as a new
`mayImport` entry, an exception or a removed rule, blocks until the owner accepts it for that
commit; anything the schema cannot prove safe is unknown and blocks too
([govern policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves); validation 0.7.0+). `comforge init --policies` proposes starting policies whose architecture domains
allow exactly today's imports ([setting up a repository](../getting-started/onboarding.md)).
