# Verification for consumers 001: a repository brings its own models (issue #236)

`@comforge/verification` 0.1.0 asked only about Comforge's own models. A downstream host with six models of its own had therefore written the
process handling, containment, provisioning and reports a second time. Issue #236 asked for one shared way, without letting a
repository choose what runs.

**Result.** A repository describes its models in `comforge.models.json`, the owner registers an engine for exactly their sources, and
`comforge verification check --scope consumer` asks it. The host's six models give the same answers that way as with its own runner, from
the same engine file. Comforge's own models, their reports and the default (off) are unchanged. Two blind reviews found 24 points, one of them a
blocker; all are fixed or stated below.

## The same answers

The host's description was written for a private copy of its reviewed commit; its model sources were not touched. Its repository
was not changed, so **its migration is shown to work and has not been done**.

| | Its own runner | Shared |
|---|---|---|
| Models proved | 6 of 6 | 6 of 6 |
| States, transitions | 303,386 and 2,479,531 | the same, model by model |
| Guards: needed, redundant | 56 and 5 of 61 | the same, each with the same broken invariant and number of steps |
| Differences in 470 paired runs | | none |
| The engine built from the same sources | `4f26492d…` | the same bytes |
| Its dependency graph, asked through the command | proved: 2,114 files, 7,691 imports | the same |

What the host can remove once it adopts this: about 660 lines (its process runner, provisioning, build script and most of its reports). What stays
its own: the models, their conformance tests, and the record that its interface shows.

The two models of the [example](../../examples/verification-consumer/) are new and synthetic: a download link that two requests use at once, and a
quota. The first was written a second time in TypeScript; both walks see 51 states and 82 transitions, and agree on each guard.

## Measured

Apple M2 Pro, macOS, 20 samples after 3, in turns. Times include all guards of a model.

| Target | Limit | Measured | |
|---|---|---|---|
| All six models, median and p95 | p95 +10 % | 1,224 → 1,227 ms, 1,298 → 1,381 ms (+6 %) | met |
| Each model, p95 | 10 s | at most 922 ms | met |
| Each model against the host's runner, p95 | the larger of +15 % and +25 ms | five of six; the fifth 41 → 67 ms over 80 more samples, median 30 → 35 ms | missed once, by 1 ms |
| Memory, engine processes together | 512 MiB | at most 480 MiB | met |
| Memory, with the command itself | 512 MiB | 523–545 MiB; the host's own runner 495–552 | missed by both |
| Verification off: `architecture validate` | median +5 %, p95 +10 % | 1,796 → 1,756 ms, 1,851 → 1,868 ms | met |
| Verification off: `hygiene validate` | the same | 1,528 → 1,596 ms (+4.5 %), 1,883 → 2,024 ms (+7.5 %) | met |
| Verification off: `--version` | the same | 55.4 → 55.5 ms, 58.2 → 56.9 ms | met |
| Dependency oracle, 1,000, 10,000 and 100,000 files, p95 | 0.5, 2 and 10 s | 280, 351 and 740 ms | met |
| Comforge's own models against 0.1.0 | no change | 115 paired reports, the same byte for byte | met |
| Studio: from the file to its answers, p95 | 100 ms | 19 ms | met |

One guard of one model needs 462 MiB by itself: without it the space is six times as large. The host had measured only its models as they are
(104 MiB). Compiling took 11 s from an archive that was already there; its download is 136 MB.

In the first 20 samples of the smallest model one run of each runner took over 100 ms (p95 61 → 114 ms); 80 more gave 29 → 35 ms. Both series are in the
evidence. These numbers are of the first version. The review fixes changed what is checked around a run, not how it runs.

## Reviewed

Two sessions of a model that had not written the change, in clones, without a word of what was thought of it. One attacked trust and soundness, the
other was a consumer.

| Found, most of it by running it | Now |
|---|---|
| The sources or the description could be swapped after they were compared with the commit, and a proof named a commit that did not have them | what is compared is the bytes that were used, and each answer must be for their digest |
| Readers accepted a guard "proved" with no states, at a limit or by a crash, and a model that posed as one of Comforge's | the same rules as for a description, and numbers and reasons that must agree, in both readers |
| Tricks with comments and strings got other capabilities or another source past the check before a build | both package files are compared word for word with what they must be |
| An engine's text could draw a line that looked like a proof in a terminal | one plain line, or the answer is refused |
| **Blocker:** "any language will do" was false. A script, Go, Rust and Bun could not start contained, and `optional` did not help | said where it matters, a hint in the error, and `none` for an owner who accepts that |
| `--model A --model B` asked only about B, so a gate could lose a model | all are asked |
| A second build replaced the engine of another branch | refused |
| Errors about the owner's file and an engine's answer said nothing useful | they name the file, the field and the reason |
| Studio did not say which models were left out, nor that it does not check digests | it says both |

Existing users: 15 command lines gave the same output and exit status with the old and the new command, without an engine.

## Limitations

- **A proof is about a model** within its bounds. Bounds and assumptions are the author's words. That the code does what the model says is for the repository's tests.
- **A CI job that builds and registers an engine from a pull request trusts the review of the models.** The digest binds the engine to its sources, not
  the sources to the truth.
- Followed as a new user, step by step, with the three packages as they would be published: npm and Node 24 in a Debian container on arm64. Both models were
  proved, and changed sources, a wrong guard and a missing bubblewrap ended with 4, 1 and 4. That is not a run from the registry.
- Contained by the macOS sandbox, and by bubblewrap in a Debian container on arm64, where all tests passed as well. On Linux x86-64 the example
  runs only in the [optional workflow](../../.github/workflows/verification-engine.yml), which had not run with this change when this was written.
- Studio checks that a report agrees with itself, not its digests. A consistent forgery cannot be told by any reader.
- Models are compiled into their engine. Blood has no way to load one that was looked at first.
- No person has tried it, apart from the owner's review of this change.

## Release

**Published on 30 December 2026** as the campaign `verification-consumer-001`: `@comforge/verification` 0.2.0, then `@comforge/cli` 0.31.0, whose peer it
is, then `@comforge/mcp` 0.25.0, which depends on that CLI exactly and reads the new reports. No other package changed. Each was read back from npm: its
files are those of its release tag, and its provenance names that tag and commit ([records](../../releases/records/)). Studio 0.1.15 carries that CLI and the
reader of these reports.

To adopt it: raise the three pins together, write `comforge.models.json`, run both runners until they agree, then remove the old one
([guide](../guides/verify-your-own-models.md#if-you-already-have-a-runner-of-your-own)).

Raw samples: [`evidence/verification-consumer-001/`](../../evidence/verification-consumer-001/README.md). Why it is built this way:
[decision 0019](../decisions/0019-consumer-models.md).
