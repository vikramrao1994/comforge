# Changelog

## 0.1.0

- First release: repository hygiene and architecture policy engines. Declarative `comforge-hygiene-policy/v1` and `comforge-architecture-policy/v1` policies (strict schemas, rule instances with consumer-chosen ids, reasoned exceptions, unused-exception reporting), `check`/`validate`/`plan` modes, deterministic `comforge-validation-report/v1` reports.
- The `comforge-dependency-graph/v1` contract: edges with kind, relation and resolution, diagnostics, literals and annotations; supplied graphs are validated as untrusted input.
- Optional analyzers: TypeScript/JavaScript on ts-morph, Rust on tree-sitter with `cargo metadata`. A missing analyzer or a configured coverage gap makes a run `incomplete`, never a pass.
