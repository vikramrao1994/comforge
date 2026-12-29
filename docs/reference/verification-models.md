# Verification models

What `comforge verification` (optional and experimental) asks, what each model leaves out, and which code each guard stands for.
A proof is about the model within its bounds. Where a model and the code differ, the code is right. A repository can bring
[models of its own](consumer-models.md).

## Outcomes

| Outcome | Means | Exit |
|---|---|---|
| `proved` | every state within the bounds was seen, and none breaks the rule | 0 |
| `counterexample` | there is a way; the report has it step by step | 1 |
| `inconclusive` | a limit was reached, facts are missing, or nothing that was asked about occurs | 4 |
| `unsupported` | a rule, a policy or a platform that is not covered | 4 |
| `error` | the engine is missing, changed, broken, or answered something else | 4 |

`not-run` is said when the engine is disabled or not ready, and exits 4 too. For several questions the exit status is 1 if any
has a counterexample, else 0 only if all are proved. A report whose `weakened` is not null is of a model that a test
changed: it says nothing about Comforge and never exits 0.

## graph-policy/v1

The oracle judges the graph that `comforge architecture graph` computes, at a commit. It is not asked when the tree differs from
the commit, when Git was told not to look at a file (`assume-unchanged`, `skip-worktree`), or when a name holds a control
character. Files of the graph that the commit does not have are a gap.

TypeScript, Rust and Go are judged by the same rules, over the edges that their analyzers give:

| Language | What an import is in the graph | Needs |
|---|---|---|
| TypeScript, JavaScript | an edge from file to file | the analyzer |
| Rust | an edge from file to file, with paths written outside `use` | the analyzer's `qualified-paths` facts |
| Go | an edge to each file of the imported package, with the import path as its specifier; build and test files by their profiles | the analyzer. An exception may name the import path |

Symbols, literals and annotations are not read, so rules about them are named as not covered.

| Covered | Meaning |
|---|---|
| `domain-dependencies` | an import, resolved and not of an ignored kind, between files of two domains needs `mayImport` or an exception. A file belongs to the domain with the longest root above it |
| `cycles` | files that reach themselves over the rule's kinds and relations; with `scope: domains`, files that a domain owns |
| required analyzers | one that is not configured, absent or unavailable makes the facts incomplete |

Rules of other types, and rules that only warn, are not asked: the result names them as not covered, and can still be `proved`
for the rest. **Refused by name** (`unsupported`): two rules of one type or none, two domains with one root or id, a root that is the
whole repository or not written plainly, an exception for a Go import path whose files are imported by another path as well, Rust
files without facts about paths outside `use`, a file listed twice, and coverage choices that report gaps as errors or acknowledge them by glob. **Gaps**
(`inconclusive`): parse failures and unresolved or unsupported imports where the policy calls them incomplete, an analyzer that is
partial without saying of what, limits, files that import something and are not listed, and files that the commit does not have.
A proof names only the rules that were asked, and the incomplete facts that the policy let pass. A graph in which no import is one that
the rules are about proves nothing.

An imported file that no analyzer lists, such as a JSON file, counts for the domain whose folder it is in. `comforge architecture`
does the same since validation 0.8.0; an earlier one leaves such imports out, so the two can disagree there.

`comforge verification compare` gives both engines the same graphs. The TypeScript engine names some ways round a circle and
the oracle each group of files that reach each other, so they agree when every way lies in one group and every group has one.
A disagreement is reduced to a small graph and does not say which of the two is wrong.

## policy-relaxation/v1

Can a change that weakens a policy be accepted without authority for exactly that candidate? Up to three candidates, one
grant, every combination of changes, all three authorization modes. An operator's reason counts for the run it is given to.

| Guard | In the code |
|---|---|
| `candidate`, `repository`, `base`, `expiry`, `revocation` | `authorizeAction` and `verifyEnvelope` in `packages/core/src/grant.ts` |
| `authority` | `authorizePolicyRelaxation` in `packages/cli/src/authorization.ts` |
| `unknown-class`, `mixed-class` | `diffPolicy` in `packages/validation/src/policyDiff.ts` |
| `other-findings` | the security gate of `comforge verify`: an approval covers policy changes only |

Assumed: signatures were checked, the clock is right, and the comparison of two policies saw every part of a change for what it
is. A comparison that takes a weakening for something else is not found here: that a domain inside another can lift a ban on
imports was found by reading and by reviews, and `packages/validation/test/nestedDomains.test.ts` covers it. Left out: tickets, issues and specification digests,
which a grant binds as well; a second grant. A grant does not bind the digest of the policy, and the model does not claim that.

## dispatcher-lifecycle/v1

One agent at a time for a job, no write without the lease, no launch without a grant, only checked work delivered, no write
repeated while an earlier one is unresolved, and no more jobs at once than allowed. A pull request may be updated with newer,
checked work. One job with two workers and three attempts, and two jobs with one attempt each. Two jobs with two or three
attempts do not fit: 8 million states were not all of them. So nothing is said of a retry of one job while another one runs,
beyond that the two share only the number of jobs at once and the workers.

| Guard | In the code |
|---|---|
| `claim-ready-only`, `concurrency` | `claim` in `packages/dispatch/src/store.ts` |
| `fencing` | `update` with a lease token, same file |
| `launch-grant` | the veto in the write that starts a run, `packages/dispatch/src/dispatcher.ts` |
| `completion-evidence` | verification before delivery, same file |
| `delivery-resolved` | `requireResolved` in `packages/cli/src/commands/delivery.ts` |
| `retry-held-only`, `recover-agent-ended` | `retry` and `recover` in `packages/dispatch/src/dispatcher.ts` |

A lease may expire at any moment, a worker may crash or be late, an agent may outlive its worker, an answer may be lost. Leaving
out `fencing`, `launch-grant` or `concurrency` breaks a property that says the same as the guard: it shows that the guard is
there, not what harm follows without it.

Taken for one step: recording a launch and starting its agent (the next model does not), and a delivery, which is several writes.
Left out: discovery, manual takeover, automatic recovery, checks that the owner deferred (a draft can then be delivered
unchecked), a retry that resumes without a launch, delivery without a pull request, and that an owner's confirmation may be wrong.

## What two models found

Both had a counterexample in the dispatcher before 0.10.0, and it happened in the real one. Each has guards now; without one the
counterexample is back. `tests/verification/conformance.test.ts` takes the same steps in the real dispatcher.

| Model | Guard | In the code |
|---|---|---|
| `dispatcher-launch/v1` | `record-before-release` | the process that is recorded is a gate; it becomes the agent only after the record, `packages/dispatch/src/supervisor.ts` |
| `dispatcher-launch/v1` | `release-under-lease` | the handoff: a second write under the lease that also asks for a cancel, `packages/dispatch/src/dispatcher.ts` |
| `dispatcher-completion/v1` | `compare-heads` | `recover` and `reconcile` compare the checkout with the published head, same file |

**dispatcher-launch/v1: two agents for a moment.** A worker recorded a launch and stalled before it started the agent. Its lease
expired, the owner confirmed, truthfully, that no agent ran, and retried. Worker 2 started an agent; worker 1 woke and started its
own, and learned only then that its lease was gone. Now each launch is five steps, in the code and in the model: it is recorded;
a waiting process, the gate, is created; the gate is recorded under the lease; it is released under the lease and only if nobody
cancelled; it becomes the agent. Whenever the worker is gone, the gate reads end-of-file and ends, with nothing started. That
holds for a client that has its task among its arguments too. What is left: a worker that stalls between the write of the
handoff and the release line starts an agent that is recorded and counts as running, but whose lease may be gone. Nothing
starts beside it, its result is refused, and the next heartbeat ends it.

**dispatcher-completion/v1: completed over other work.** After a delivery whose answer was lost, a confirmed recovery, a retry
and an expired lease, `dispatch recover` or `dispatch reconcile` completed the job because the first delivery was published.
Neither looked at the checkout, where a newer commit stayed that nobody had checked, and nothing mentioned it. What was delivered
had been verified. Not in the model: a checkout that cannot be read, where both ask for the owner's word, and automatic recovery,
which had the same gap for uncommitted work and has the same comparison now.

## Limits

`verification.engine.limits` in `comforge.config.json`, with these defaults:

| Limit | Default | When it is reached |
|---|---|---|
| `timeoutMs` | 10,000 | `inconclusive`, `timeout` |
| `maxStates` | 500,000; the largest question has 202,704 | `inconclusive`, `state-limit` |
| `maxInputBytes` | 16 MiB | `inconclusive`, `input-limit` |
| `maxOutputBytes` | 8 MiB | `inconclusive`, `output-limit` |
| `maxMemoryMiB` | 1,024, looked at four times a second where the system says how much a process uses | `inconclusive`, `memory-limit` |

Setup: [the package's README](../../packages/verification/README.md). Why it is built this way:
[decision 0018](../decisions/0018-optional-verification-engine.md).
