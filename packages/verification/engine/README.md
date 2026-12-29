# The verification engine

One program for [`@comforge/verification`](../README.md): it reads a question as JSON on stdin and writes the answer as JSON on
stdout. It is written in [Blood](https://blood-lang.org), an early pre-alpha language whose library has the model checker
that walks the states. It is not published, and nothing in Comforge builds or downloads it.

## Build

You need the compiler's archive for your platform from
[Blood's release v0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25), and Clang 16 or later.

```sh
sh packages/verification/engine/build.sh blood-0.0.25-macos-arm64.tar.gz ~/.local/lib/comforge-engine
```

It refuses an archive with another SHA-256, installs nothing, and prints the path and digest that go into
`~/.config/comforge/verification.json`. Three builds by this script in different folders on one Mac gave the same bytes. A
build that reuses the compiler's cache gives others, and so does another platform.

| Pinned | |
|---|---|
| Compiler | Blood 0.0.25, commit `427981f4d5a5`, MIT |
| Model checker | `pkg/verify` of that commit, `package.lock` (commit and BLAKE3 of its content), MIT |
| Capabilities | `.Stdio` only (`package.blood`): the compiler refuses files, network, processes, clock and random numbers |

## Sources

| File | Model |
|---|---|
| `src/graph.blood` | `graph-policy/v1`: domain owners by walking up a path, circles as strongly connected components (Tarjan, without recursion) |
| `src/policy.blood` | `policy-relaxation/v1` |
| `src/dispatcher.blood` | `dispatcher-lifecycle/v1`, `dispatcher-launch/v1` and `dispatcher-completion/v1` |
| `src/main.blood` | the protocol |

What each guard stands for in Comforge: [verification models](../../../docs/reference/verification-models.md).

## Test

```sh
COMFORGE_VERIFICATION_TEST_ENGINE=/absolute/path/to/comforge-engine bun test --isolate packages/verification/test
```

Without the variable the tests of the engine itself are skipped, and say so.
