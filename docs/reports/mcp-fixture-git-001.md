# MCP fixture git 001: test children that stalled the dispatch release candidate (issue #186)

The dispatch 0.6.0 release candidate failed its test step in all four attempts of release run
50453961037. Git calls made by the `@comforge/mcp` test harness stalled until its 20 s bound,
MCP tests then reached their 30 s limit, and the job failed or hit its 15-minute limit. The
validation, cli and mcp candidates in the same run, and every CI test job on #184 and `main`, ran
the same suite at the same commit with no stall. This change runs every child process the MCP
harness starts without pipes, bounds it, and diagnoses any stall in detail. It also lets a fixture
setup call retry once. Only test code and this report change. The specification is issue #186
(digest `dc8d479d…`).

| State | test code only: no shipped package file, release intent or version changes |
|---|---|
| merged | no: the owner's decision |
| proven | not yet. CI cannot prove it, because CI never showed the stall. The proof is a new release run that the owner starts after merge |

## What was seen

| | |
|---|---|
| failing job | `Build the release candidate (dispatch)`, attempts 1–4, runners in eastus2, northcentralus, eastus3 and westus2, image `ubuntu-26.04` 20261214.36.1 |
| stalls per attempt | 9, 24, 24 and 13, from about 4 minutes into `bun test --isolate` |
| stalled calls | fixture setup (`git init --bare`, `git add`, `git commit`, `git rev-parse HEAD`, `git push` to a local bare remote), and calls under test, which the published CLI makes through the runtime's `run` (`git remote set-url`, `git rev-parse --show-toplevel --git-common-dir`, `git show <sha>:comforge.config.json`) |
| the process listing at each stall | the `bun test` process and nothing else; no git process running or defunct |
| passing jobs | the validation, cli and mcp candidates of the same run, and the Ubuntu and macOS CI test jobs on #184 and `main`: zero stalls |

## What was ruled out, and how

- **The code under test.** The commit is the same in every job, and every test before the first stall has the same result and nearly the same duration in the failing and passing jobs.
- **Test order.** The order of all 198 test files is identical in the failing and the passing jobs (the same digest of the order).
- **The runner and its setup.** Same runner version, same image version, same setup steps. Diffing the setup output of the dispatch and validation jobs shows only the job variable `PACKAGE`, temporary paths and process ids.
- **`PACKAGE` read by code.** Nothing in `packages/`, `tests/`, `tooling/` or `harness/` reads it, and the harness's git environment does not pass it on.
- **A local reproduction.** The candidate's test command at the same commit, with `PACKAGE=dispatch`, passed without a stall on macOS and in a 4-CPU `node:22-bookworm` container.

The cause is not proven, and why only this job stalls is still unexplained. One thing is certain
from the evidence: the old listing kept only lines that named git, node, bun, gh or comforge. So
any other process at the stall, such as one holding the child's output pipe, was never shown.

## What changed

| Change | Where | Test |
|---|---|---|
| **No pipes.** Every child the MCP harness starts now runs with stdin from a file (or none) and stdout and stderr written to files. A synchronous spawn with pipes returns only at end of file, and any process still holding the pipe withholds it. Without pipes, the call waits only for the child to exit. The children are bounded and killed with SIGKILL | `packages/mcp/test/childRun.ts` | `childRun.test.ts`: a child whose background grandchild keeps stdout open returns at once, while the old pipe route (`spawnRun`) waits for the grandchild |
| **The runtime's `run` for the code under test** (`boundedRun`) uses the same pipe-free child, with the same 20 s bound. It keeps `spawnRun`'s contract: output, status, `input` on stdin, status 127 when the executable does not exist, and `undefined` environment values left out. It is never retried: a stall is reported and fails | `packages/mcp/test/harness.ts` | `childRun.test.ts`: contract, no retry, diagnosis |
| **Fixture setup** (`world.sh`, `commitFile`, and the fake GitHub's ref lookup in the fixture remote) uses `fixtureRun`: a 5 s bound, then one retry. Each stall is reported, and a second stall fails with both diagnoses | `harness.ts`, `childRun.ts` | `childRun.test.ts`: a retry that completes, a second stall that fails, and no retry unless asked |
| **The diagnosis** of a stall gives the child's pid and whether it still exists or ended and was reaped. It gives the test process's threads, resident memory and open descriptors by kind (pipes, sockets, event descriptors), its children with their states, zombies, load average and available memory, and the unfiltered process list. It reads `/proc` where there is one, prints no environment values and no file contents, and is bounded | `childRun.ts` | `childRun.test.ts`, also run in Linux |

## Decisions and deviations from the specification

- **The calls under test also run without pipes.** The specification asked that a call under test keep its current behaviour, and that its timeouts stay failures. About half of the stalled calls came from the CLI under test. A fix for setup alone would have left the release stalling. The runtime's `run` is test infrastructure that the harness supplies, so it now uses the pipe-free child. Its bound is unchanged, it is never retried, and a stall still fails. The CLI's own `spawnRun` keeps its pipes and is tested in `@comforge/cli`.
- **The setup bound is 5 s, not 20 s.** A fixture's git call takes milliseconds, and a shorter bound keeps a stall and its single retry well inside the test's 30 s.
- **Other packages' test fixtures are unchanged.** No stall was seen outside `packages/mcp/test`. The dispatch tests have their own harness and did not stall.

## How it was tested

- `childRun.test.ts`: 10 tests, run on macOS and in a Linux container (`node:22-bookworm`, Bun 1.4.1), where the `/proc` parts of the diagnosis are checked.
- The full `@comforge/mcp` suite: 399 pass locally and 399 pass in the Linux container, with no stall.
- `bun run validate && bun run test`, and `comforge verify` on the delivered head.

## Limits

- The cause of the stall is not known. The change removes one mechanism that fits the evidence, a pipe whose end of file never comes. If the stall has another cause, the change does not remove it. A stalled call under test will still fail, but the diagnosis will name what was running and in what state.
- A fixture setup call that stalls is retried once. The retry is reported every time, so it is never silent, but it could hide a stall in fixture setup that happens only once.

## Next

- After merge, the owner starts a new release run for the dispatch round (validation 0.7.1, dispatch 0.6.0, cli 0.26.0, mcp 0.21.1). If the dispatch candidate passes, the round can be approved. If it stalls again, its log now carries the diagnosis, and that log is the evidence for a follow-up.
