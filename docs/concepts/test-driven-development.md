# Test-driven development policy

An opt-in policy that makes an initiative's work test-first. The tests for each acceptance
criterion are written, then shown to fail for the expected reason, and only then may the
implementation change. Each step is proven by a run Comforge executes itself. The lifecycle
around it (`start`, `verify`, `deliver`, `recover`, `cleanup`) is unchanged. TDD is off unless
the repository's trusted configuration or the task turns it on. To use it, see
[run an initiative test-first](../guides/run-test-first.md).

The policy is deterministic. Every decision is code over recorded facts: file digests, and the
structured results of the test runner the trusted configuration names. No step calls a model,
the network or a service, and nothing an agent reports about its own runs is evidence.

That is the difference from instruction-only TDD. A skill or a prompt asks the agent to watch its
test fail, and trusts that it did. Here, Comforge runs the failing test itself, records which
tests failed and why, and freezes them. A commit whose evidence is missing or stale does not
pass `verify`. The instructions still help the agent work well; the evidence is what a reviewer
can check.

## The cycle

Each acceptance criterion gets one cycle, nested inside the initiative:

| State | Entered by | Permitted writes | Leaves by |
|---|---|---|---|
| `test-authoring` | `tdd begin --criterion ID` | tests, fixtures, documentation | `tdd red`: the selected tests fail for the expected reason |
| `red-verified` | an accepted RED run | implementation, documentation | `tdd green`: the same tests pass |
| `green-verified` | an accepted GREEN run | implementation (refactoring) | `tdd refactor` (rerun) or `tdd refactor --no-op` |
| `cycle-complete` | an accepted refactor | — | `tdd begin` for the next criterion |

Implementation happens in `red-verified` and refactoring in `green-verified`. They are not
separate stored states, because what makes them safe is the evidence that opened them.

`begin` records the production baseline: the production files that differ from the
initiative's base. Production changes that no completed cycle covers are refused, so
implementation written first cannot be relabelled as RED later. The only way past that check
is `--accept-dirty` with an owner grant for exactly those files (see
[applicability and exceptions](#applicability-and-exceptions)). The files are then recorded as
excused, never as test-first work.

After the last cycle, the existing `verify` runs as before, and in enforce mode it also
requires that the TDD evidence covers the commit:

- every cycle is complete or excepted;
- the protected files are unchanged since the last cycle froze them;
- no production file changed after the last cycle completed.

A commit the evidence does not cover is `FAIL`, so `deliver` refuses it as it refuses any
unverified head.

## Evidence

<a id="red"></a>

### RED

A nonzero exit is not RED. The run is accepted only when all of these hold:

- the runner produced a structured result;
- every `--expect` test executed;
- each selected test failed on an assertion;
- nothing was skipped;
- nothing unrelated failed;
- the runner did not time out;
- production files are exactly as they were at `begin`.

These are rejected: no tests, skipped tests, unrelated failures, errors that are not
assertions, runner crashes, timeouts, an exit status of 0 with failures, and output that is
malformed or missing.

Code that does not exist yet is the usual first failure. In TypeScript, the test imports a
module that is not there. In Go, the test does not compile (`undefined: Mul`). In both cases no
test executes. That counts as RED only when the criterion opted in with `--allow-missing` and
named its tests with `--expect`, and every load or build failure is classified as missing code.
A syntax error or any other build failure is still rejected.

### GREEN, refactor and later cycles

GREEN requires the same tests to execute and pass. An expectation recorded at RED resolves to
the concrete test identities that now run, and those are what later runs must keep passing. A
GREEN run also fails if:

- any test fails or is skipped;
- a test file does not load;
- a protected file changed after RED.

A refactor reruns the same check, or it is a recorded no-op (`--no-op`) when the checkout is
byte-identical to GREEN. Each GREEN also requires every earlier cycle's tests to pass.

### What is recorded

Each run is recorded as a `comforge-tdd-evidence/v1` entry on the initiative's ledger record,
accepted or not. The entry holds:

- the initiative, cycle and criterion;
- the base commit and HEAD;
- a digest of the workspace and the pinned policy digest;
- the runner kind and command;
- the exit status, timeout flag and duration;
- the SHA-256 of stdout, stderr and the report file;
- the test identities and counts;
- the classified load failures;
- the classification and the time.

Test output is never stored, only its digest and its classification.

## Configuration and precedence

`workflow.tdd` in `comforge.config.json` is a trusted section. It is read from the base
revision, so a branch cannot weaken the policy it is judged by.

| Key | Default | Meaning |
|---|---|---|
| `mode` | `off` | `off`, `observe` (record violations, block nothing) or `enforce` |
| `protectTests` | `true` | freeze tests, support files and runner configuration after RED; must be `true` in `enforce` |
| `testPaths` | `[]` | globs of test files (required unless `off`) |
| `supportPaths` | `[]` | fixtures and snapshots, protected like tests |
| `exemptPaths` | `["**/*.md", "docs/**"]` | neither tests nor implementation: never gated |
| `runner` | `null` | `{ kind, run, timeoutSeconds }`: the trusted test command (required unless `off`) |

Runner configuration files are always protected once RED is verified: `bunfig.toml`,
`vitest.config.*`, `vitest.workspace.*`, `vite.config.*`, `jest.config.*`, `pytest.ini`,
`conftest.py` and `.mocharc*`.

A task can raise the mode with `start --tdd observe|enforce`, but never lower it below the
repository's. `start` pins the resolved policy and its digest on the initiative. Later edits
to the working configuration change nothing for a running initiative. Rollback is a
configuration change merged to the base: with `mode: "off"`, new initiatives start without
TDD, and running ones keep the policy they pinned.

## Where it is enforced

| Point | Covers | When |
|---|---|---|
| Tool-call hook (Claude Code, Codex, OpenCode) | native edits; shell writes the parser models (redirection, `tee`, `mv`, `cp`, `rm`, `sed -i`, `git checkout`/`restore`, `apply_patch`, `sh -c`, `cd`) | before the call runs |
| `tdd red`, `tdd green`, `tdd refactor` | every file Git can see, by digest | at the transition |
| `verify` | the committed head | before delivery |

The hook reads the initiative's state from the primary checkout's Git directory. It never runs
git, a test or a network call, and it adds about 0.06 ms to a write decision (see
[the report](../reports/tdd-001.md#overhead)).

The hook denies these, each with a stable code:

- `tdd-implementation-before-red`: a production write before RED;
- `tdd-protected-test-write`: a test write after RED;
- `tdd-phase-transition-denied`: a test write with no cycle open;
- `tdd-policy-write`: a write to the policy, to Comforge's state, or to the checkout's `.git`
  (including `git config comforge.*`);
- `tdd-state-unavailable`: a write when the state cannot be read (fail-safe).

In `observe`, the hook records a `would-deny` entry instead of denying. A denial needs both
the hook and the task in `enforce`.

Some writes are only detected later, not denied before the call:

- an inline interpreter (`python -c`, `node -e`);
- a script file;
- a program the parser does not model;
- `git reset --hard` without paths.

Their writes show up as changed digests at the next transition, or at `verify`. Running tests
and scripts stays possible in every phase.

Codex's `workspace-write` sandbox keeps `.git` read-only, Comforge's state included. An agent
inside it is still checked by the hook, but it cannot run `comforge tdd` or `verify`. Run those
outside the sandbox, or with a sandbox that can write the primary checkout's Git directory.

## Threat model and limits

The policy guards against a cooperating agent taking shortcuts, not against a malicious agent
or a hostile shell.

**What holds without the hook.** The policy is pinned from the base. Evidence comes only from
runs Comforge executed itself, and is stored outside the checkout. Final verification reads
digests of the committed tree.

**What does not hold.**

- **The hook is not a sandbox.** An agent with a shell can run a script that writes production
  code during test authoring. That is caught at RED or `verify`, not prevented.
- **Comforge's state is reachable.** The state lives in the Git common directory on the same
  machine and account, so a process outside the hook's view can rewrite it. Independent
  sandboxing, restricted credentials, CI and branch protection remain the boundaries.
- **The test command runs as you.** It runs the candidate's code, just as `verify` does.
- **Ignored files are invisible.** Files Git ignores are invisible to the digests.
- **Runner output is the judge.** A runner that reports a failing test as passing defeats RED
  and GREEN. Use the structured reporters listed below, from the trusted configuration.

Nothing here is tamper-proof, and no claim is made that it contains a malicious agent.

## Supported runners

| `runner.kind` | Output read | Test identity | Notes |
|---|---|---|---|
| `bun` | JUnit (`--reporter=junit --reporter-outfile={report}`) and the console | `file::describe > test` | Bun 1.4 leaves files that fail to load out of its JUnit report, and writes no report when none load; those are read from its console, and an unattributed error count is a problem |
| `vitest` | JSON reporter (`--reporter=json --outputFile={report}`) | `file::describe > test` | a file-level failure without tests is a load failure |
| `pytest` | JUnit (`--junitxml={report}`) | `module::test` | collection errors are load failures |
| `go` | `go test -json` on stdout | `package::Test/subtest` | subtests are the leaves; a build failure is a load failure |
| `generic` | none | — | reduced guarantees: it can never satisfy RED in `enforce` |

`{report}` is replaced by a fresh path for each run. Adapter contract tests use output captured
from real runs of each runner.

## Applicability and exceptions

Every case below is recorded; none is faked or silently skipped:

- **Documentation:** files under `exemptPaths` are never gated.
- **Existing behaviour:** a regression test for behaviour that already works passes before
  implementation, so its RED is rejected. Excuse the criterion with
  `tdd exception --reason TEXT`, or leave the test outside a cycle.
- **Untestable work:** an initiative-level exception (`tdd exception` with no open cycle)
  replaces the cycles.
- **A changed requirement:** `tdd reset --reason TEXT` closes the open cycle as `reset`, keeps
  its evidence, and opens a new cycle for the criterion. The new cycle keeps the old production
  baseline, so implementation written meanwhile is still implementation before RED.
- **Implementation that predates the cycle:** `tdd begin --accept-dirty --reason TEXT` records
  the uncovered production files as the cycle's baseline.

A cycle with no accepted evidence can always be reset, because nothing verified is lost. In
`enforce`, three operations need authority established outside the agent:

- resetting a verified cycle;
- an exception;
- `--accept-dirty`.

That authority is an owner-signed grant, verified against the trusted keys, scoped to the
`tdd-exception` command and to a digest of the exact request: initiative, action, cycle,
criterion, reason, and the production files with their digests. Each grant spends an attempt.
Without `--grant FILE` the command refuses and prints the `grantTemplate` for the owner to sign
(`comforge grant sign`).

A configuration setting is not authority, and neither is operator mode: whoever runs the CLI may
be the agent. So in a repository without `owner-grant` authorization these operations are
refused. In `observe`, they are recorded with authority `observe`, which never counts as
authorization.

Every excusal keeps its reason, the files it excused, the request digest and its authority (the
grant id and key). `tdd status` and `verify` list it under `excused`, apart from the verified
cycles. An excused file is covered only as it was when excused: a later change to it needs a
cycle.

## Minimal implementation

The policy enforces order and evidence. It does not judge quality. It cannot prove that an
implementation is minimal, and it sets no line or file limit. GREEN and refactor results carry
a scope diagnostic that is reported, never enforced: the production files the cycle changed.
Intent, design and minimality stay with review.

## Working with methodology skills

A TDD methodology skill, such as Superpowers' `test-driven-development`, tells an agent how to
work: write the failing test, watch it fail, then implement. Comforge does not replace it, and
its own TDD hook does not conflict with the skill's instructions or its session-start hook. Its
`PreToolUse` hook lets the skill's loop through at each phase: writing tests and running the
runner pass. The implementation step is denied, with guidance naming `comforge tdd red`, until
RED is verified. Only Comforge's own runs are evidence. The skill's own "watch it fail" run is
methodology, not proof.

## How it compares

Other tools enforce test-first work in other ways:

- Probity, and TDD Guard before it, ask a model to judge each write.
- oh-my-harness checks the order of edits without running tests.
- Superpowers and SpecSafe give instructions.

Comforge's policy is one option among these, with a different basis: deterministic, recoverable,
evidence-backed test-first execution inside an existing governed lifecycle. Test identity and
protected files are tracked across the cycle, and evidence is bound to requirements and to the
delivered commit. The [report](../reports/tdd-001.md#competitive-audit) has the pinned,
source-cited comparison and its unknowns.

GitHub Copilot CLI is not supported. Its `preToolUse` hook can deny a call, but a hook timeout
lets the call run, and the shape of its edit-tool arguments is not documented. An adapter has
not been validated in a real Copilot session, so none ships
([details](../reports/tdd-001.md#copilot-cli)).

## Related

- [Run an initiative test-first](../guides/run-test-first.md)
- [Tool-call enforcement](tool-call-enforcement.md)
- [Configuration](../reference/configuration.md) and [CLI reference](../reference/cli.md#test-driven-cycles)
