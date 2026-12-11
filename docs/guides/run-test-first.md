# Run an initiative test-first

Turn on the TDD policy and take one acceptance criterion through tests first: verified RED, the
implementation, verified GREEN, then `verify`. Comforge runs the tests itself at every step. Use
this when a repository, or one task, should prove its tests failed before code was written.

```sh
npx comforge start ACME-7 --issue 42 --tdd enforce
npx comforge tdd begin ACME-7 --criterion AC-1 --expect "sum > adds" --allow-missing
npx comforge tdd red ACME-7       # after writing the failing test
npx comforge tdd green ACME-7     # after writing the implementation
npx comforge tdd refactor ACME-7 --no-op
npx comforge verify ACME-7
```

## Before you begin

- `@comforge/cli` 0.20.0 (published; `comforge tdd` and `workflow.tdd` exist since 0.19.0),
  on Node.js 22.18+ or Bun 1.4+. Install it exactly:
  `npm install --save-dev --save-exact @comforge/cli@0.20.0`. The hook and the commands come
  from the project's own `node_modules`.
- A repository already configured for Comforge, with its base branch pushed, and a published
  specification issue for the ticket
  ([first governed initiative](../recipes/01-first-governed-initiative.md)).
- A test runner Comforge can read: Bun, Vitest, Pytest or Go
  ([supported runners](../concepts/test-driven-development.md#supported-runners)).
- The commands below run your tests in the checkout, as you. Nothing is sent to GitHub until
  `deliver`.

This page uses the CLI. The `comforge_tdd` MCP tool runs the same commands and needs the
`executor` profile.

## 1. Configure the policy

Add a `workflow.tdd` section to `comforge.config.json` and merge it to the base branch. Without
a mode it stays `off`, so it changes nothing until a task opts in.

```json [comforge.config.json]
{
  "workflow": {
    "tdd": {
      "testPaths": ["test/**"],
      "runner": {
        "kind": "bun",
        "run": ["bun", "test", "--reporter=junit", "--reporter-outfile={report}"]
      }
    }
  }
}
```

Set `"mode": "observe"` to try it: violations are recorded and nothing is blocked. Set
`"mode": "enforce"` to make every initiative test-first. Either way the policy is read from the
base branch, so a branch cannot weaken it. `{report}` is where the
runner writes the result Comforge reads. For Vitest use
`["vitest", "run", "--reporter=json", "--outputFile={report}"]`, for Pytest
`["pytest", "--junitxml={report}"]`, and for Go `["go", "test", "-json", "./..."]`.

## 2. Start the initiative with TDD

If the repository configures `workflow.tddRecommendation`, ask for advice first (cli 0.21.0+,
implemented, unreleased). It writes nothing, and the choice stays yours:

```sh
npx comforge tdd recommend ACME-7 --issue 42 --task-type bugfix \
  --deterministic yes --meaningful-red yes --mixed-scope no
```

The result gives `recommendedMode`, the `reasons` and the `next` command. It is
`authority: "advisory"` and `policyActivated: false`.

`--tdd enforce` raises this task's mode. It cannot lower a mode the repository already sets.

```sh
npx comforge start ACME-7 --issue 42 --tdd enforce
```

The result includes `tdd`, with the pinned `policyDigest` and the next step. Work in the
checkout that `start` prints.

### Let the hook deny out-of-phase edits

The commands below check the evidence at each step. To stop an agent's edits before they happen
as well, install the tool-call hook in enforce mode, commit it, and approve it in your agent
([Claude Code](../integrations/claude-code.md), [Codex](../integrations/codex.md),
[OpenCode](../integrations/opencode.md)):

```sh
npx comforge agent install --client claude-code --hooks --mode enforce --fail-closed --write
```

The same hook then denies production edits before RED and edits to the verified tests after it,
with the next step in the message. `npx comforge tdd status ACME-7` shows the current cycle and
what is permitted next.

## 3. Begin a cycle and write the failing test

Name the criterion and the test that proves it. `--allow-missing` accepts a RED in which the
test cannot load yet, because the code it imports does not exist. The test must be named
with `--expect`.

```sh
npx comforge tdd begin ACME-7 --criterion AC-1 --expect "sum > adds" --allow-missing
```

```text [output]
comforge tdd
  initiative: ACME-7
  cycle: 1
  criterion: AC-1
  phase: test-authoring
  baseline: {"head":"60f755deac962e0d6b67ab24133cf0a73dd50447","production":0,"accepted":[]}
  next: write failing tests, then comforge tdd red ACME-7
```

Write `test/sum.test.ts`, which imports `../src/sum.ts`. Do not create `src/sum.ts` yet: with
the hook installed in enforce mode, that edit is denied with `tdd-implementation-before-red`.

## 4. Verify RED

```sh
npx comforge tdd red ACME-7
```

```text [output]
comforge tdd
  initiative: ACME-7
  cycle: 1
  criterion: AC-1
  kind: red
  classification: accepted
  counts: {"total":0,"passed":0,"failed":0,"errored":0,"skipped":0}
  tests: ["sum > adds"]
  problems: []
  phase: red-verified
  protectedFiles: 1
```

The test file is now frozen. A RED with no tests, skipped tests or unrelated failures is
refused, with the reason under `problems`.

## 5. Implement, then verify GREEN

Write `src/sum.ts`, then run:

```sh
npx comforge tdd green ACME-7
```

```text [output]
comforge tdd
  initiative: ACME-7
  cycle: 1
  criterion: AC-1
  kind: green
  classification: accepted
  counts: {"total":1,"passed":1,"failed":0,"errored":0,"skipped":0}
  tests: ["test/sum.test.ts::sum > adds"]
  problems: []
  phase: green-verified
  diagnostics: {"productionFilesChanged":1,"paths":["src/sum.ts"]}
```

`diagnostics` lists what the cycle changed, for review. It never blocks.

## 6. Refactor and complete the cycle

After a refactor, `tdd refactor ACME-7` reruns the tests. With nothing changed since GREEN,
record a no-op instead:

```sh
npx comforge tdd refactor ACME-7 --no-op
```

Repeat steps 3 to 6 for each further criterion. Then commit with the ticket trailer.

## When a criterion can't go test-first

Some work has no honest RED: behaviour that already exists, a criterion that cannot be tested
here, or code written before the policy applied. Comforge records these instead of faking a
failing test, and only the owner can let them through:

```sh
npx comforge tdd exception ACME-7 --reason "negative numbers already work; regression test only"
```

The command refuses and prints the exact request, its digest and a `grantTemplate`. The owner
signs it (`npx comforge grant sign ACME-7 --grant template.json --key owner.pem`) and you rerun
with `--grant FILE`. `tdd reset` (after RED) and `begin --accept-dirty` work the same way. Excused
work is listed under `excused` in `tdd status` and `verify`, never as a verified cycle. Without
owner-grant authorization in the repository, these are refused.

## Verify the evidence covers the commit

```sh
npx comforge verify ACME-7
```

```text [output]
comforge verify
  initiative: ACME-7
  …
  status: PASS
  …
  tdd: {"mode":"enforce","policyDigest":"b1b4b96689cbd2c88c81033f02dc3b5447d0b36485f81b5980faec0609543919","cycles":1,"findings":[]}
```

`findings: []` means every cycle is complete and nothing changed after it. In enforce mode, any
finding makes the result `FAIL`, and `deliver` refuses the commit.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `policy-denied`, `reason: tdd-implementation-before-red` | production files changed before RED | revert them; existing ones can be accepted at `begin` only with `--accept-dirty --reason TEXT` and an owner grant |
| `reason: tdd-invalid-red-evidence`, `… passed before implementation` | the behaviour already exists | excuse it with `tdd exception --reason TEXT` (owner grant); a passing test is not RED |
| `reason: tdd-invalid-red-evidence`, `… did not load or build` | a syntax or build error, not missing code | fix the test; only missing code counts, with `--allow-missing` |
| `reason: tdd-protected-test-write` | a verified test or runner file changed after RED | restore it; a changed requirement needs `tdd reset --reason TEXT` |
| `authorization-required`, `reason: tdd-exception-unauthorized` | a verified-cycle reset, an exception or `--accept-dirty` without an owner grant | give the owner the printed `grantTemplate` to sign (`comforge grant sign`), then rerun with `--grant FILE`; operator-mode repositories cannot authorize these |
| GREEN: `… was not executed` after an `--allow-missing` RED | the `--expect` name does not match the test's identity (`describe > test`); it can only be checked once the file loads | name it exactly at `begin`; to change it after RED, `tdd reset` needs an owner grant |
| RED: `expected test … was not executed` and `unrelated failures`, with `detail.hints` | `--expect` split a title that contains a comma | before any evidence is accepted, `tdd reset --reason TEXT --expect-test 'whole, title'` (cli 0.21.0+) |
| `reason: tdd-reduced-guarantees` | a `generic` runner, or a runner that wrote no report | use a structured runner and put `{report}` in its command |
| `verify` FAIL with `tdd-verification-incomplete` | a cycle is open, or production changed after the last cycle | finish the cycle, or begin one for the change |
| a `tdd` command was interrupted, or two ran at once | each transition is one atomic update; the loser changes nothing | run `tdd status`, then the step it names; a repeated transition is refused, never applied twice |

For the other codes, see [errors](../reference/errors.md).

## Turn it off

Set `"mode": "off"` (or remove `mode`) and merge it to the base. New initiatives then start
without TDD. Running initiatives keep the policy they pinned until they are cleaned up. Their
recorded evidence stays in local state.

## Next steps

- [Test-driven development policy](../concepts/test-driven-development.md): the model, the
  evidence rules and the limits
- [Tool-call enforcement](../concepts/tool-call-enforcement.md): install the hook that denies
  writes out of phase
- [CLI reference](../reference/cli.md#test-driven-cycles)
