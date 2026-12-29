# Check models of your own rules

Describe the rules that your code depends on as small models, and let `comforge verification` look for the one sequence of events
that breaks them, on your machine and in CI. Use it for logic with an order to it: tokens, retries, quotas, single-use links.

```sh
npx comforge verification list
npx comforge verification check --scope consumer
```

## Before you begin

- `@comforge/cli` 0.31.0 and `@comforge/verification` 0.2.0 (release candidates), on Node.js 22.18+ or Bun 1.4+. Experimental.
- A repository with a committed `comforge.config.json` ([quickstart](../getting-started/quickstart-cli.md)).
- macOS on Apple silicon, or Linux with [bubblewrap](https://github.com/containers/bubblewrap), and Clang 16 or later.
- The Blood 0.0.25 archive for your platform from [its release page](https://github.com/anomalyco/blood/releases/tag/v0.0.25)
  (about 136 MB). The build uses the network once more, for the pinned model checker.

This page uses the CLI. From TypeScript, `createModelEngine` asks the same engine, and leaves it to you to check that the files are those of the
commit. MCP reads reports and starts nothing.

## 1. Add a model and its description

Copy [`models/`](../../examples/verification-consumer/models/) and
[`comforge.models.json`](../../examples/verification-consumer/comforge.models.json) from the example. Its first model is a download link that
two requests use at once. The description says what must never happen, and which guard prevents it:

```json [comforge.models.json]
"invariants": ["sent-twice", "sent-after-expiry", "sent-to-somebody-else"],
"guards": {
  "owner": "sent-to-somebody-else",
  "expiry-at-look": "redundant",
  "expiry-at-send": "sent-after-expiry",
  "taken-once": "sent-twice"
}
```

Leaving a guard out must break exactly that invariant. That shows that the model can fail, so that a proof of it means something.
Every field: [models of your own](../reference/consumer-models.md).

Switch it on in the configuration, and commit all three:

```json [comforge.config.json]
{ "verification": { "engine": { "enabled": true } } }
```

## 2. Build the engine

```sh
npx comforge verification build --archive blood-0.0.25-macos-arm64.tar.gz --out ~/.local/lib/acme-models-1
```

It refuses another archive, an engine that asks for more than standard input and output, and a place inside the repository. It prints
what you may register, and registers nothing:

```text [output]
comforge verification build: built (advisory, experimental)
  nothing is registered: the owner puts this in the file below
…
      "source": "4649f1fb833c8d3825ddd453850b5e3bba4cc9aa780a03b526c709e22dd67d31",
      "compiler": "blood 0.0.25 (427981f4d5a5)",
…
```

## 3. Register it

Which program runs is your decision and not the repository's, so it stands in your own file. Put the printed object in
`~/.config/comforge/verification-engines.json`, readable by you alone (`chmod 600`). When the models change, build again with another
`--out` and add the new entry: each branch finds the engine of its own sources. A build never replaces another engine.

## 4. Ask

```sh
npx comforge verification check --scope consumer
```

Each model is walked to its end, then once without each guard. Exit 0 only if all of it is as declared, 1 for a counterexample or a
guard that does not do what you said, 4 for anything less.

## 5. Require it in CI

Name the models in the command. A change that takes one out of the file then fails, and does not pass with one model less.

```yaml [.github/workflows/models.yml]
permissions:
  contents: read
jobs:
  models:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with: { persist-credentials: false }
      - uses: actions/setup-node@v4
        with: { node-version: 24 }
      - run: npm ci
      - name: Install the containment
        run: |
          sudo apt-get update && sudo apt-get install -y --no-install-recommends bubblewrap
          sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
      - name: Build and register the engine
        run: |
          curl -fsSL -o "$RUNNER_TEMP/blood.tar.gz" https://github.com/anomalyco/blood/releases/download/v0.0.25/blood-0.0.25-linux-x86_64.tar.gz
          npx comforge verification build --archive "$RUNNER_TEMP/blood.tar.gz" --out "$RUNNER_TEMP/acme-models" --json > "$RUNNER_TEMP/built.json"
          mkdir -p ~/.config/comforge
          (umask 077 && jq .registration "$RUNNER_TEMP/built.json" > ~/.config/comforge/verification-engines.json)
      - run: npx comforge verification check --model acme-download/v1,acme-quota/v1
```

Give this job no secrets: it compiles what the pull request brings. It also registers what the pull request brings, so review a
change of the models as you review a change of the rules. To save the build, cache the program and the registration together, with a key over
`comforge.models.json` and the engine's folder; the digests are checked again at each run.

## Verify it can fail

Say in `comforge.models.json` that `taken-once` is `redundant`, commit, and ask again. The engine disagrees, and the command exits 1:

```text [output]
  acme-download/v1: inconclusive (guard-not-noticed)
…
    without taken-once: counterexample (sent-twice), declared: redundant
```

## Troubleshooting

| You see | Because | Do |
|---|---|---|
| `engine-missing` | your file is not there, does not have its form, or names no such engine; the message says which | correct it. It is looked for in your account's home folder, whatever `HOME` says |
| `engine-crashed` | it failed, or needs more than containment gives it | [what starts contained](../reference/consumer-models.md#the-owners-file) |
| `engine-stale` | no registered engine was built from these sources | build and register again |
| `not-this-commit` | the description or the sources differ from the commit | commit or stash |
| `not-contained` | the system cannot take the network and the files away | install bubblewrap; in a container, allow it namespaces |
| `guard-mismatch` | the engine and the description list different guards | bring `guards` and the source together |
| `state-limit` | the model is larger than `verification.engine.limits.maxStates` | raise it, or make the model smaller |

## If you already have a runner of your own

Keep the models, their sources and the tests that compare them with your code. Answer in [the protocol](../reference/consumer-models.md#the-protocol),
write `comforge.models.json`, and run both until every state count and guard agrees. Then remove your own process handling, containment,
provisioning and report code. To go back, delete the registration: every answer is `engine-missing` then, never a pass.

## Next steps

- [Models of your own](../reference/consumer-models.md): every field, outcome and limit.
- [The example](../../examples/verification-consumer/): two models with their engine.
- [Decision 0019](../decisions/0019-consumer-models.md): why the repository cannot name the program.
