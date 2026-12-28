# @comforge/verification

> **Experimental and optional.** Model checking for [Comforge](https://github.com/vikramrao1994/comforge): it looks for the
> one sequence of events that breaks a rule. It approves nothing, blocks nothing by itself and replaces no check.

It asks a small, separately built program (the engine) three kinds of question:

| Scope | Question | Within |
|---|---|---|
| `graph` | Does the dependency graph break a domain rule, or does a file import itself in a circle? An oracle written independently of `@comforge/validation` | the facts the analyzers gave |
| `policy` | Can a change that weakens a policy pass without the owner's authority for exactly that candidate? | 3 candidates, one grant, all modes |
| `dispatcher` | Can two agents run for one job, can a write be repeated blindly, can unchecked work be delivered or hidden? Two of its questions found gaps, closed in `@comforge/dispatch` 0.10.0 ([which](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/verification-models.md#what-two-models-found)) | 1 job, 2 workers, 3 attempts; 2 jobs, 2 workers, 1 attempt |

## What an answer means

- **`proved`**: every state of that model, within the bounds in the report, was seen and none breaks the rule. It is said
  of the *model*, not of the TypeScript that the model describes. Rules that it does not cover are named beside it.
- **`counterexample`**: there is a way, and the report has it step by step. Exit 1.
- **`inconclusive`**, **`unsupported`**, **`error`**: not a proof, and the reason why: a limit, missing facts, a rule that is
  not covered, an engine that is missing, changed or broken. Exit 4, never 0.

A report names the commit, the question's digest, the engine's digest, the bounds and the number of states. For another
commit, question or engine it is stale (`isCurrent`).

## Set it up

There is no engine in this package, and nothing downloads one. Build it once from the source in
[`engine/`](https://github.com/vikramrao1994/comforge/tree/main/packages/verification/engine), which takes the
[Blood](https://blood-lang.org) 0.0.25 compiler: macOS on Apple silicon, or Linux on x86-64 or arm64. Then name it in your own
file, `~/.config/comforge/verification.json`:

```json
{
  "schema": "comforge-verification-engine/v1",
  "path": "/absolute/path/to/comforge-engine",
  "sha256": "<the SHA-256 of that file>"
}
```

and enable it in `comforge.config.json`:

```json
{ "verification": { "engine": { "enabled": true } } }
```

```sh
comforge verification doctor
comforge verification check --scope all
comforge verification compare --seed 232 --cases 100
```

To remove it, delete the file and the setting.

## Use it as a library

```ts
import { createEngine, LimitsSchema, QUESTIONS } from "@comforge/verification";

const engine = createEngine({ checkout: process.cwd() });
const [question] = QUESTIONS.policy;
const report = await engine.verify(
  {
    schema: "comforge-verification-input/v1",
    repository: "acme/widgets",
    head: "0123456789abcdef0123456789abcdef01234567",
    model: question.model,
    bounds: question.bounds,
    weaken: 0,
  },
  LimitsSchema.parse({ timeoutMs: 5000 }),
);
```

## Trust and limits

- The engine is started without a shell or arguments, with an empty environment, from a copy of exactly the bytes whose
  SHA-256 you configured, in a private folder that is deleted after. Time, input, output and memory are bounded, and its
  whole process group is ended at a limit or when you stop the command.
- **There is no sandbox.** The engine has no file or network access because its compiler refuses a program that asks for
  more than its manifest lists. That is Blood's promise; this package does not enforce it.
- Blood is an early pre-alpha without a compatibility promise. Its cryptography is not used. Its releases have checksums, but
  no signed provenance.
- The oracle covers `domain-dependencies` and `cycles` over resolved imports, not Go, and refuses by name what it does not
  cover. Whether the graph's facts are complete stays the analyzers' and the policy's decision.
- The models were written by reading the code. Where they and the code differ, the code is right:
  [what each guard stands for](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/verification-models.md).

Runs on Node 22, 24 and 26 and Bun 1.4. Without an engine, or on another platform, every answer is `unsupported` or
`error`, and nothing else in Comforge changes.
