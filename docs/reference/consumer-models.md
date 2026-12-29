# Models of your own

What `comforge verification` reads, asks and reports when a repository brings its own models: the two files, the protocol of an
engine, the outcomes and the limits. Experimental and off by default (candidates: `@comforge/verification` 0.2.0+, `@comforge/cli` 0.31.0+).
To set it up: [the guide](../guides/verify-your-own-models.md). Comforge's own models: [verification models](verification-models.md).

## comforge.models.json

It stands at the root of the repository and is part of every candidate, so it describes and never decides. It has no field for a
program, a limit or a permission, and an unknown field is refused.

| Field of a pack | Means |
|---|---|
| `namespace` | every model id of the pack begins with it. `comforge`, `graph`, `policy` and `dispatcher` are reserved |
| `engine.id`, `engine.version` | which engine is asked, and what it must call itself in each answer |
| `engine.source` | the folder that it is built from. Every file in it counts, but those whose name begins with a dot |
| `engine.main` | only for an engine in Blood, which `verification build` needs: the module with its `main` |
| `models[].id` | `<namespace>-<name>/v<number>`. A model that asks something else gets another number |
| `models[].says` | what a proof of it says, in one line |
| `models[].bounds` | how large the world of the model is. They stand in its source: they are told here, not sent |
| `models[].assumptions` | what is taken for granted or left out; at least one |
| `models[].invariants` | the names of what must never happen |
| `models[].guards` | each guard with the invariant that breaks without it, or `redundant` when another guard makes its loss harmless |

Refused as well: an id or namespace that is there twice, two namespaces of which one begins with the other, one engine described in
two ways, a guard that names an unknown invariant, a model whose guards are all redundant, text that looks like a credential,
control characters, and a file over 256 KiB.

## The owner's file

`~/.config/comforge/verification-engines.json` says which programs may answer. Only the owner can write it: a file that belongs to
somebody else, that others can write, or that is in the repository is refused, and so is an engine inside the repository. No
flag, environment variable, configuration, MCP client or model names a program.

| Field of an engine | Means |
|---|---|
| `id`, `source` | the engine, and the digest of the sources that it was built from. Both must fit; two branches can each have theirs |
| `path`, `sha256` | the program. It is hashed before each start and run from a private copy of those bytes |
| `compiler` | what built it, in the owner's words; reports repeat it |
| `namespaces` | whose models it may answer for |
| `packs` | optional: only descriptions with one of these digests (`verification list --json` has them) |
| `containment` | `required` (the default): not started where the system cannot contain it. `optional`: contained where that works. `none`: never contained. Reports say what was used |

Contained, a program gets the C library and nothing else. A compiled C or Blood program starts; a script, and in our trials on macOS
a Go, Rust or Bun program, does not (`engine-crashed`). Such an engine needs `none`, and then only its author's word says that it stays
away from the network and your files. For an engine that `verification build` did not make, write the entry by hand; `verification list --json` has
the `source` digest.

## What counts as proved

Each model is asked about as it is, then once without each guard. It is `proved` only if every state within the bounds was seen,
something was allowed and something refused in it, and the loss of **every** guard had the effect that is declared.

| Outcome, reason | Means | Exit |
|---|---|---|
| `proved` | all of the above | 0 |
| `counterexample` | the model itself can break an invariant; the report has the steps. Its guards are not asked about | 1 |
| `inconclusive`, `guard-not-noticed` | without a guard nothing breaks, or something else does: the description or the model is wrong | 1 |
| `inconclusive`, `guard-unresolved` | a run without a guard ended at a limit or in an error | 4 |
| `inconclusive`: `state-limit`, `timeout`, `memory-limit`, `input-limit`, `output-limit`, `cancelled` | not all was seen | 4 |
| `inconclusive`: `empty-subject`, `no-verdict` | nothing was allowed or nothing refused; or the engine itself says that it does not know | 4 |
| `error`: `engine-missing`, `engine-stale`, `not-permitted` | no engine of that name, none built from these sources, or not for this namespace or pack | 4 |
| `error`: `engine-changed`, `engine-crashed`, `engine-incompatible`, `malformed-reply`, `identity-mismatch`, `guard-mismatch` | the program is another, or its answer does not fit the question | 4 |
| `unsupported`: `not-contained`, `unsupported-semantics` | containment is required and this system has none; or the engine does not know the model | 4 |

A run that asks nothing says `not-run`, with a state, and exits 4: `disabled`, `no-models`, `refused`, `unknown-model` or
`not-this-commit` (the configuration, the description or the engine's sources differ from the commit) or `cancelled`. The `outcome` of a run is
`proved` (exit 0), `counterexample` or `disagreement` (a guard; both 1), `incomplete` or `not-run` (both 4). No other command changes, and `--scope all` stays the models of Comforge.

## The protocol

One JSON object on stdin, one on stdout, then the engine ends with status 0. A question has exactly these fields:

```json
{ "protocol": 1, "id": "<64 hex digits>", "model": "acme-quota/v1", "weaken": 0, "max_states": 500000 }
```

`weaken` is 0, or the number of the guard to leave out, counted from 1 in the order of `guards`. An answer has exactly these:

| Field | Is |
|---|---|
| `protocol`, `id`, `model` | those of the question |
| `engine` | the version that the description names |
| `outcome` | `proved`, `counterexample`, `inconclusive`, `unsupported` or `error` |
| `reason` | why it is less than a proof; empty otherwise |
| `property` | the broken invariant, bare or after `custom:`; empty otherwise |
| `guards` | all guards of the model, the same in each answer |
| `states`, `transitions`, `depth` | what was seen; `depth` is at most `states` |
| `allowed`, `refused` | in how many states what the model is about was allowed, and refused. Both above 0 for a proof, also without a `redundant` guard |
| `witness` | for a counterexample: `{ "action": "", "state": "{…}" }` for the start, then one for each step. A state is JSON as text |

At `max_states` an engine stops and answers `inconclusive` with `states` equal to it. Names of invariants, guards and models are lower case
with hyphens, at most 60 characters. An action has at most 300 characters, a state 65,536 and is a JSON object, a witness 10,000 steps.
All text is plain: no line break and no control character. What does not fit is `malformed-reply`, and the report says where.

An engine gets no argument and no environment, and is [contained](#the-owners-file) unless the owner says otherwise. The
[example](../../examples/verification-consumer/models/) is in Blood, whose compiler `verification build` pins.

## The report

`verification check --scope consumer --json` writes `comforge-model-run/v1`: the commit, the outcome, the models it was not asked
about, and a `comforge-model-report/v1` for each model with its whole description, the digests of the question, the sources and
the program, what contained it, the guards, the steps, and the time and memory of that run. `readEvidence`, `comforge_artifact_content`
and Comforge Studio read it as a claim: a file that contradicts itself is refused, and one that does not may still be made up.
`isCurrent` says whether it is of this commit, question and program. Studio does not check the digests, and says so.

From TypeScript, `createModelEngine` takes the commit as you give it and does not read `comforge.config.json`. Whoever calls it makes sure that the
files are those of that commit; the command does.

## Limits

- `verification.engine.limits` holds for each run of the engine, [as for the other models](verification-models.md#limits). Up to eight guards of one
  model are asked about at once, so the memory of all processes together can be a multiple of `maxMemoryMiB`.
- **A proof is about the model.** Whether the code does what the model says is for tests of the code. `walkReference` walks a second,
  independently written version of a model in TypeScript, to compare with the engine.
- The bounds and assumptions are the author's words. Nothing checks that the source has these bounds.
- Whoever may change the models may weaken them. The owner's `source` digest stops a changed engine; a CI job that builds and registers
  from the candidate does not, so there the review of the models is the control.
- `verification build` runs the pinned compiler on the repository's sources, with an empty environment and the network. Do it where there
  are no secrets.
