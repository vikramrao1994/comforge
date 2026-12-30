# 0019 — A repository describes its models, and the owner names their engine

Status: accepted.

`@comforge/verification` 0.1.0 asked only about Comforge's own models. A repository with models of its own had to write the
process handling, containment, provisioning and reports again (issue #236). Now it can use those of the package.

**Two files, because they have two authors.** `comforge.models.json` is part of the candidate: it says what the models claim and
where the engine's sources are. The owner's file outside every repository says which program may answer. The candidate's file has no
field that could choose a program, a limit or a permission. [Decision 0018](0018-optional-verification-engine.md) holds unchanged.

**An engine is bound to its sources.** It is registered with the digest of what it was built from. A candidate that changes a model
has no engine until the owner, or a job of the owner's, builds one. No older one answers instead.

**The guards are part of the proof.** A walk that finds nothing may have looked at nothing. Each guard is left out once, and the
invariant that is declared for it must break. A proof whose guards were not all tried is not called one.

**Containment is required unless the owner says otherwise.** For Comforge's own engine it stays advisory. An engine compiled from a
repository's sources is less known, and an owner who wants a gate must be able to rely on it.

**One small protocol.** Another engine can answer it, but contained only if the C library is all that it needs. A state is JSON as text, so the protocol does not grow with the models. Loading models into one
common engine was not done: Blood compiles them in, and has no way to load one that was looked at.

**Reports of their own.** The schemas for Comforge's models stay as they are, so older readers read them and refuse the new ones.

**Building is a command, registering is not.** `verification build` pins the compiler and prints an entry. That it writes none keeps an
agent that may run commands from also deciding what they trust, as far as a file of the same user can.

## Consequences

- Bounds and assumptions are told, not checked. Conformance with the code stays with the repository's tests.
- A CI job that builds and registers from the candidate trusts the review of the models, and the guide says so.
- `check --scope all` does not include these models. A gate names them.
