# 0006 — Repository policy is data, and incomplete facts never pass

Status: accepted.

Hygiene and architecture policies are schema-validated data: rule instances of fixed engine rule
types, with the consumer's own ids, remediation text and reasoned exceptions. No executable
configuration and no plugin loading. Analyzers are optional and language-specific; they produce
one normalized dependency graph, and a run whose facts are incomplete (a missing analyzer, a
configured coverage gap) is reported as incomplete, never as a pass. The engines only read.
