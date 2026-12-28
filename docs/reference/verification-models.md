# Verification models

What `comforge verification` (optional and experimental) asks, what each model leaves out, and which code each guard stands for.
A proof is about the model within its bounds. Where a model and the code differ, the code is right.

## Outcomes

| Outcome | Means | Exit |
|---|---|---|
| `proved` | every state within the bounds was seen, and none breaks the rule | 0 |
| `counterexample` | there is a way; the report has it step by step | 1 |
| `inconclusive` | a limit was reached, or facts are missing | 4 |
| `unsupported` | a rule, a policy or a platform that is not covered | 4 |
| `error` | the engine is missing, changed, broken, or answered something else | 4 |

`not-run` is said when the engine is disabled or not ready, and exits 4 too. For several questions the exit status is 1 if any
has a counterexample, else 0 only if all are proved.

## graph-policy/v1

The oracle judges the graph that `comforge architecture graph` computes, at a commit with a clean tree.

| Covered | Meaning |
|---|---|
| `domain-dependencies` | an import, resolved and not of an ignored kind, between files of two domains needs `mayImport` or an exception. A file belongs to the domain with the longest root above it |
| `cycles` | files that reach themselves over the rule's kinds and relations, within its scope |
| required analyzers | one that is not configured, absent or unavailable makes the facts incomplete |

Refused by name: two rules of one type, two domains with one root, a domain that is the whole repository, Go files (an import
names a folder), parse failures that a policy acknowledges by glob or reports as errors. Every other rule type is listed as not
covered. Imports that the analyzer could not resolve are judged by neither engine; the policy decides whether they matter.

`comforge verification compare` gives both engines the same graphs. The TypeScript engine names some ways round a circle and
the oracle each group of files that reach each other, so they agree when every way lies in one group and every group has one.
A disagreement is reduced to a small graph and does not say which of the two is wrong.

## policy-relaxation/v1

Can a change that weakens a policy be accepted without authority for exactly that candidate? Up to three candidates, one
grant, every combination of changes, all three authorization modes.

| Guard | In the code |
|---|---|
| `candidate`, `repository`, `base`, `expiry`, `revocation` | `authorizeAction` and `verifyEnvelope` in `packages/core/src/grant.ts` |
| `authority` | `authorizePolicyRelaxation` in `packages/cli/src/authorization.ts` |
| `unknown-class`, `mixed-class` | `diffPolicy` in `packages/validation/src/policyDiff.ts` |
| `other-findings` | the security gate of `comforge verify`: an approval covers policy changes only |

Assumed: a signature was checked, and the clock is right. Left out: tickets, issues and specification digests, which a grant
binds as well; a second grant. A grant does not bind the digest of the policy, and the model does not claim that it does.

## dispatcher-lifecycle/v1

One agent at a time for a job, no write without the lease, no launch without a grant, one delivery, only of checked work, and no
more jobs at once than allowed. One job with two workers and three attempts, and two jobs with one attempt each.

| Guard | In the code |
|---|---|
| `claim-ready-only`, `concurrency` | `claim` in `packages/dispatch/src/store.ts` |
| `fencing` | `update` with a lease token, same file |
| `launch-grant` | the veto in the write that starts a run, `packages/dispatch/src/dispatcher.ts` |
| `completion-evidence` | verification before delivery, same file |
| `delivery-resolved` | `requireResolved` in `packages/cli/src/commands/delivery.ts` |
| `retry-held-only`, `recover-agent-ended` | `retry` and `recover` in `packages/dispatch/src/dispatcher.ts` |

A lease may expire at any moment, a worker may crash or be late, an agent may outlive its worker, an answer may be lost. Left
out: discovery, manual takeover, automatic recovery, delivery without a pull request, and that an owner's confirmation may be
wrong.

## dispatcher-completion/v1

Can a job be completed while its last attempt left work that nobody checked? **Yes, today.** After a delivery whose answer was
lost, a confirmed recovery, a retry and an expired lease, `recover` completes the job because the first delivery was
published, and does not compare the checkout with the verified head. What was delivered had been verified; the newer commit
stays in the checkout and is not mentioned. The real dispatcher does the same in `tests/verification/conformance.test.ts`.

With that comparison the model has no counterexample. Until the dispatcher has it, `--scope dispatcher` and `--scope all` exit 1:
use `graph` or `policy` in a gate.

## Limits

`verification.engine.limits` in `comforge.config.json`, with these defaults:

| Limit | Default | When it is reached |
|---|---|---|
| `timeoutMs` | 10,000 | `inconclusive`, `timeout` |
| `maxStates` | 500,000; the largest question has 196,996 | `inconclusive`, `state-limit` |
| `maxInputBytes` | 16 MiB | `inconclusive`, `input-limit` |
| `maxOutputBytes` | 8 MiB | `inconclusive`, `output-limit` |
| `maxMemoryMiB` | 1,024, looked at four times a second | `inconclusive`, `memory-limit` |

Setup: [the package's README](../../packages/verification/README.md). Why it is built this way:
[decision 0018](../decisions/0018-optional-verification-engine.md).
