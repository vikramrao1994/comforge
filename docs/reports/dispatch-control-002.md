# Dispatch control 002: remote signed control and verified artifact handoff (issue #170)

An owner can now approve one exact job from a hosted control plane, and cancel, revoke or retry
it, without opening a port on the dispatcher's machine. The host signs the decision and posts it
as an issue comment. The local dispatcher finds it on the poll it already makes, verifies it
against keys its owner pinned, and acts. An approval can also name the exact files the agent is
given. The dispatcher reads them itself, checks every byte, and hands them over read-only.
Specification: issue #170 (digest `3a87a288…`). Pull request #172, revised once on the owner's
advisory revision request (R1 to R4). Raw results: `evidence/dispatch-control-002/`.

| State | `@comforge/dispatch` 0.3.0, `@comforge/cli` 0.23.0, `@comforge/mcp` 0.19.0 |
|---|---|
| candidate | yes: this branch, versioned in one campaign (`comforge-dispatch-control-002`), rehearsed, and run on a real repository |
| merged | no: the owner's decision |
| published | no: after merge, through the owner-controlled release workflow |
| adopted | no: this repository's harness adopts only a published, read-back release |
| enabled | no: remote control is off until a dispatcher's configuration pins keys and sets `issueComments` (and `commands`) |

## What changed

- **Trust roots (U3).** Each repository's dispatch keys are pinned in the dispatcher's local
  configuration (`signers`), so an operator-mode repository can take owner-signed approvals.
  Without pins, the repository's owner-grant keys are used, as before. Lifecycle keys are never
  inherited silently, and nothing a repository, issue, artifact, agent or host says adds a key. A
  root-owned configuration is accepted, so its keys can be out of the agent user's reach.
- **Discovery by the existing poll.** Grants and commands (`comforge-dispatch-command/v1`: cancel,
  revoke, retry) are read on the poll that finds work. Cancels and revokes are settled first, then
  grants, then retries.
- **Applied once.** A verified command is reserved on its job before its nonce is spent. It
  leaves that journal only in the write that applies it, and its nonce is then settled for good.
  The launch record and the delivery start check cancel and revocation again in the same write.
- **Inputs (U2).** An approval may bind artifacts by id, size and SHA-256. The supervisor reads
  them through the verified `@comforge/artifacts` exchange and hashes them again. It checks each
  name against an allowlist and the sniffed type, scans for credentials, and stages them
  read-only for one attempt. A job with inputs runs alone.
- **Host contracts.** `@comforge/dispatch/control` (`prepareAuthorization`, `prepareCommand`,
  `signThrough` over a host's `SigningPort`, `controlComment`, `validateEnvelope`, `jobIdOf`,
  `inputFromManifest`). `createDispatchControl` in `@comforge/mcp` composes a host's admission,
  owner approval, signer, keys and `@comforge/github` writer; no tool is registered by default.

## Verification

All of these are deterministic test doubles unless marked real. Commands: `bun test --isolate
packages/dispatch/test`, `packages/cli/test/dispatch.test.ts`, `tests/mcp/dispatchControl.test.ts`;
`bun run validate && bun run test`; `bun run release:rehearse`.

- **Fault injection (revision R1).** The ledger is killed after the reservation and after the
  nonce, for cancel and for revoke, and the comment is then deleted: the command is applied after
  the restart, once. Also covered:
  - death after the effect
  - interleaved pollers, with the job failing again in between
  - a nonce reused with another payload
  - a revoke written while the agent runs
  - a revoke between the recheck and the launch record
  - a key revoked after acceptance
  - a cancel during a delivery in flight
- **Fair polling (revision R2).** 60 open issues are all read within ceil(60/25) = 3 polls.
  Continuous new work does not starve an older job. A command or grant followed by 250 comments
  is still found. A failed read moves nothing and is retried. The rotation survives a restart.
  Maximum observation delay: ceil(n/25) poll intervals for n issues of open jobs.
- **Mutation checks.** Removing the journal resume breaks 4 tests. Removing the launch-time veto
  breaks the REC-3 test. Removing timeless narrowing breaks the SEC-2 test. Removing the retry
  guard in the write, together with the settle check, breaks the interleaving test.
- **End to end on the CLI's Git fixture.** An operator-mode repository with a pinned key takes a
  grant from an issue comment and delivers. A missing required artifact blocks before any launch,
  through the real artifact exchange. A signed cancel ends the job.
- **Hosted HTTP composition.** An authenticated route prepares and submits. A reader is refused.
  The dispatcher polls. Its signed events reach a receiver, and a remote MCP client over
  Streamable HTTP sees the job move from awaiting authorization to ready to completed, only after
  the dispatcher reported each.

## Real clients

Real: the dispatcher at the stated revision, its durable ledger, the owner's signature, the poll,
the input staging, the agent process on its subscription sign-in, and a Git checkout.
Simulated: GitHub and the lifecycle's verify and deliver.

| Run | Client | Result | Agent | Dispatcher overhead |
|---|---|---|---|---|
| grant with a text and an image input | Claude Code 2.1.276 | completed; both answers right, from the staged files | 51.1 s | 0.6 s |
| the same | Codex 0.175.0 | completed; image size right, label with a trailing period | 27.8 s | 0.5 s |
| signed cancel while the agent runs | Claude Code 2.1.276 | cancelled 1.3 s after the poll; process not alive; nothing committed | 4.3 s | 0.4 s |

In every run, staged inputs were gone after the attempt. The token canary in the dispatcher's
environment never appeared in agent output. No person stepped in after the grant. A first Codex
run reported `blocked`, because the evidence harness gave it no completion template, which the
CLI does. With the template, as the CLI provides it, Codex completed.

## Real GitHub

On the owner-authorized disposable repository `vikramrao1994/comforge-dispatch-e2e` (private, in
operator mode), with the candidate CLI at `8534709` plus the fix below
([e2e-real.json](../../evidence/dispatch-control-002/e2e-real.json)). Real throughout: GitHub,
the owner's signature, and the host's publication of each grant and command through the governed
`comforge_publish_comment`. Also real: the dispatcher's own poll, the staging of artifacts
published as draft-release assets, the agent on its subscription sign-in, draft pull requests,
completion records, and a signed-webhook receiver in its own process. The owner made one change
first, to the fixture's trusted configuration (`artifacts:write` and a discussion section).
Comforge refuses to make that change itself.

| Scenario | Result on GitHub | Agent launches | Pull request |
|---|---|---|---|
| a signed grant with a text and an image input, posted on the issue | found by the poll, inputs verified and staged, delivered; the files hold the label and the image size from the inputs | 1 (Claude Code) | #132 |
| the same, with the receiver in its own process | delivered; 15 of 16 signed requests stored (the 16th a heartbeat), none rejected; the receiver's feed shows the job `completed` | 1 (Claude Code) | #141 |
| the same, on Codex | delivered with the same files, the same event count | 1 (Codex) | #143 |
| a grant signed by an unknown key, and an expired one | both refused (`authorization-mismatch`, `authorization-expired`); nothing ran | 0 | none |
| a grant naming other bytes than the published brief | blocked `input-changed` before any launch | 0 | none |
| a required brief not yet published, then published, then a signed retry | blocked `input-missing`; the published brief had the id the grant precomputed; the retry was applied and the job delivered | 1 | #136 |
| the brief revoked after the grant | blocked `input-revoked` | 0 | none |
| a signed cancel while the agent works | read as `requested`; the agent stopped about 10 s after the post; `cancelled`, process gone | 1 | none |
| the same signed comment published twice; a poll with a broken credential | `created`, then `replayed` (one comment); the broken poll reported an error and moved nothing; the next applied the grant | 0 | none |

The real run found two bugs the doubles had not, fixed in `e70ba89`. In a repository without a
review section, reading the latest review failed for every open pull request of an initiative.
That one failing candidate stopped the whole scan, so the dispatcher never stored its poll cursor
and queued nothing again. The tracker now answers no review there. The scan also reports an
unreadable candidate on its own, goes on with the rest, and keeps its cursor until that candidate
is read. A first attempt showed the event path timing out. The cause was the test driver, which
blocked its own event loop while it ran the receiver in-process; the dispatcher backed off and
kept every event, and with the receiver in its own process every event arrived.

## Independent review

Five reviewers each read the specification and an exact source snapshot (`0dd1e61`), without any
other reviewer's findings. The areas were security and trust, artifact isolation, recovery and
concurrency, MCP host composition, and developer experience. Several confirmed findings with
tests of their own.

| Area | High | Medium | Low/info | Disposition |
|---|---|---|---|---|
| Security (SEC-1 to 12) | 1 | 5 | 6 | fixed, except SEC-5 (restart after key changes) and SEC-9 (one dispatcher per repository): documented |
| Isolation (ISO-1 to 9) | 1 | 5 | 3 | fixed or narrowed; per-job users or containers remain the deployment's job (documented) |
| Recovery (REC-1 to 9) | 2 | 2 | 5 | fixed; REC-5's resumed-delivery case is recorded as too-late only on completion |
| MCP (MCP-1 to 11) | 1 | 4 | 6 | fixed |
| Developer experience (DX-1 to 13) | 3 | 7 | 3 | fixed, except a CLI command for key ids and an executed recipe (after publication) |

The two most serious were related:

- **SEC-1, REC-1 and REC-2.** A cancel or revoke could be lost to ordering: posted before its
  grant was seen, refused, then passed by a watermark. Now cancels and revokes are bound by the
  owner's signature and the job id alone. Grants are read only after them. Watermarks lag one
  command lifetime, and no job is skipped.
- **MCP-1.** A caller's free-text note could suppress the real envelope. Control comments no
  longer carry any caller text.

## What was not run

- **OpenCode.** It has no sign-in on the machine, and a paid API fallback is excluded.
- **A hosted control plane's own approval screen.** The owner's approval was the test driver's.
  The approval contract is covered by the MCP composition tests.
- **A cancel during a real delivery, and a lost pull-request answer on real GitHub.** These are
  covered by deterministic doubles; dispatch-001's real run covered the lost answer.

## Limits

- **Same-user agents.** Agents run as the dispatcher's operating-system user. Mode bits are not
  isolation. Jobs with inputs run alone; real isolation between jobs needs a user or a container
  per job.
- **Credential scan.** It is a heuristic. It does not see inside compressed or encoded data.
- **Signer compromise.** A compromised signer can authorize anything within the dispatch
  configuration. Key changes take effect on restart.
- **No exactly-once claim beyond the job.** Effects that happened, such as a delivery under way,
  are reported (`too-late`), not undone.

## Owner actions

Review and merge #172. Approve the `comforge-release` runs for dispatch 0.3.0, cli 0.23.0 and mcp
0.19.0. After publication come the npm readback and the release records, then this repository's
harness adoption. The fixture's draft pull requests (#132, #136, #141, #143) and its test issues can
be closed: they exist only as evidence.
