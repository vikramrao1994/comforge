# Dispatch findings 001: what the first real consumer runs found (issue #181)

The first dispatched jobs run end to end against a hosted consumer, with `@comforge/dispatch`
0.5.0, `@comforge/cli` 0.25.0, `@comforge/mcp` 0.21.0 and Claude Code 2.1.276, found ten problems.
Most were small: a job event the receiver refused, a stop with no reason anywhere, a retry that
relaunched an agent for nothing. One was a trust gap: an intervention detail was confidential to
the host but not shown to come from the dispatcher. This change fixes all ten. The findings are in
issue #181; the specification is issue #182 (digest `36e6133e…`), which made #181 governed work.

| State | candidate versions: `@comforge/validation` 0.7.1, `@comforge/dispatch` 0.6.0, `@comforge/cli` 0.26.0, `@comforge/mcp` 0.21.1 — unreleased; core 0.5.0, github 0.8.0, ledger, knowledge and artifacts held |
|---|---|
| candidate | yes: this branch, with a release intent per affected package, the round's pins, the version commits and campaign `comforge-dispatch-findings-001` (rehearsal: every member PASS, nothing published) |
| merged | no: the owner's decision |
| published | no: `release.yml` publishes only a CI-proved `main` commit, after the owner approves the `comforge-release` environment |
| enabled | signing is off until an operator names `interventionDetail.signingKeyFile` and the host pins its key; everything else applies on upgrade |

## What changed

| # | Finding | Cause | Change | Test |
|---|---|---|---|---|
| 1 | a launch event over the receiver's 200-character detail bound (13 secret names, 265 characters); refused 422 and passed over | `policySummary` joined every secret name into one detail value | the summary carries the count and the scope digest; `toCloudEvent` leaves out any detail value outside the contract and counts it in `detailDropped`, so no detail can make an event invalid | `findings.test.ts` (1) |
| 2 | a refused delivery left the job `uncertain` (`delivery-incomplete`) with no reason anywhere | a clean part-way stop returns `delivery: "incomplete"` with its stage and error; the CLI adapter dropped both, and the dispatcher made every such stop `uncertain` | the port's `deliver` returns `stopped: { stage, code, outcome, fields }`. A stage refused before its write blocks (`delivery-refused`, with stage and code), and a retry delivers again without a launch. A contract refusal is `completion-invalid`, with its fields. Anything else stays `uncertain`, now with stage and code | `findings.test.ts` (2) |
| 3 | "out of launches" reached consumers only as a note; the summary still said `awaiting-answer` | a refused retry wrote a receipt and never changed the job's reason | a retry refused because the grant is spent, expired, revoked or missing restates the held job's reason with a same-state transition (`blocked` → `blocked`, `previous` in its detail), once | `findings.test.ts` (3) |
| 4 | `retry` after `verify-unavailable` launched the agent again | the resume point was cleared when verification started, and the ready-queue check required a launch | `verify-unavailable` and a refused delivery keep the work and resume at verification. The run, the retry and the ready queue share one `nextStep`; a step that is not a launch needs no launch from the grant and no attempt. The retry's plan says `step` and `spendsLaunch` | `findings.test.ts` (2, 4) |
| 5 | `doctor` passed; verification was `UNAVAILABLE` after a full agent run (`@comforge/validation` missing) | nothing checked verification's own prerequisites | an optional port method `verificationPrerequisites()`. The CLI reports the security engine for `verification.security`. `doctor` fails on a missing one, and the launch preflight (check `verification`) refuses before a checkout or launch is spent | `findings.test.ts` (5) |
| 6 | `Bash(bun run test:*)` did not allow `bun run test:affected` | the `:*` form matches the command alone or followed by a space. The dispatcher itself generated `:*` rules for an enforced policy, so a colon-named policy command could never be allowed | enforced policy commands become `Bash(<words>)` and `Bash(<words> *)`. `doctor` warns on each `:*` rule in `allowedTools`. The guide, the client comments and the security engine's fix hint use the space form | `revision.test.ts`, `findings.test.ts` (6) |
| 7 | the consumer's own hook writing `.claude/checkpoint.md` blocked a continuation (`agent-settings-changed`) | `ls-files --others` listed ignored files too | changed and untracked unignored files still all count. An ignored file under `.claude` counts only where Claude Code reads it: settings, `CLAUDE.md`, agents, commands, skills, hooks, output styles, rules, plugins. `.codex`, `.opencode`, `opencode.json*` and `.mcp.json` still count whole | `cli/test/dispatch.test.ts` (real Git) |
| 8 | a host could not learn the head a request was made at | `JobSummary.head` moves only at verification | the note announcing a request carries its `head`; `JobSummary.intervention.head` keeps it; `openInterventionDetail` says which head to pass | `receiver.test.ts`, `findings.test.ts` (8) |
| 9 | anyone holding the webhook secret could post a well-formed detail with chosen text | the seal is anonymous ECDH: confidential, not authenticated | optional `interventionDetail.signingKeyFile`. The dispatcher signs each detail (Ed25519 over its id, the seal's binding, the attempt and the sealed bytes). `openInterventionDetail(…, trust)` refuses an unsigned or foreign-signed detail and marks an opened one `authenticated` | `interventionRemote.test.ts` (9) |
| 10 | a harmless `env` key was `policy-widened`; `authorize` vs `--execute` confusion | any `env` key counted; `authorize` took neither write flag, and every other action refused `--write` without naming `--execute` | an `env` block of model, token and telemetry selectors only is accepted, and any other key is named in `envKeys`. `authorize` accepts `--execute` and `--write`; `--write` elsewhere says to use `--execute` | `revision.test.ts`, `cli/test/dispatch.test.ts` |

## Decisions and deviations from the specification

- **Item 1, "a sender refused 422 records it on the job".** Not done as written. A rejected event
  is already recorded in the target's delivery state (`lastRejected`, shown by `dispatch status`),
  and its id is `<jobId>:<sequence>`, so it names the job. Writing the rejection into the job's
  journal from the delivery pass would emit a new event about every refused event. The
  producer-side bound makes a detail-caused refusal impossible instead.
- **Item 2, "as a lifecycle refusal".** The stop is on the job's transition (reason, stage, code),
  which `watch`, events and the summary show. The lifecycle's own refused-action audit records
  thrown refusals only; a part-way stop is recorded by its delivery attempt, as before.
- **Item 3.** Uses a transition from a held state to itself. The state machine's table is
  unchanged; consumers that read state and reason from transitions get the new reason without a
  change.
- **Item 6.** The built-in default rules (`Bash(git commit:*)` and the like) are unchanged: they
  name no colon-named command and match as intended.
- **Item 9.** Signing is off by default, because a host older than 0.6.0 refuses the new field.
  A configured key that cannot be used sends no detail, never an unsigned one. The dispatcher key
  must not be an owner signing key, must be Ed25519, outside every checkout, and mode 600.
- **Item 10.** `authorize` keeps having no dry run; the flags are accepted, not given a meaning.

## Owner revision of PR #184

The owner's review of head `cbd177d0` asked for two security corrections to the detail-signing
key, and for the consumer path to be written down. The candidate versions stay the same: the
unpublished dispatch 0.6.0 version commit was withdrawn and dispatch was versioned as 0.6.0
again, with the revision in it.

| # | Request | Change | Test |
|---|---|---|---|
| R1 | containment misread a descendant named `..local` as outside the checkout | `within()` compares path components (`..` alone, or `..` plus a separator, and absolute results, are outside), on canonical paths, under POSIX and Windows semantics. The key's directory is resolved, so an alias is judged where it really is. Refused in any primary checkout, any governed worktree the dispatcher knows, and any Git work tree (an ancestor with `.git`, which a worktree's `.git` file also is). The file is opened without following a link, and its type, mode, owner and size are checked on that descriptor, which is then the one read | `interventionRemote.test.ts` (R1): descendant, `..local`, root, sibling `checkout2`, parent, other drive, alias directory, linked key, `.git` file |
| R2 | only explicit pins were compared with the detail key | the key is compared with every owner key authorization would read, in every configured repository: pins, and the committed owner-grant keys where they count (no pins, or `lifecycleKeys`), before revocation. A source that cannot be read refuses the key (`owner-keys-unavailable`), so nothing is signed or sent; `doctor` names the remedy, and offline says what it did not read | `interventionRemote.test.ts` (R2): pins, fallback keys, `lifecycleKeys`, another repository, an unreadable source, a malformed key, a distinct key |
| — | consumer path | the guide's host-first upgrade: upgrade the host, open at `intervention.head`, pin and require the dispatcher key, show legacy text as unauthenticated, then enable signing | contract fixture: a request made after a commit, signed and routed to the host only, opens at the request's head and not the job's; missing and bad signatures refused; an unsafe key sends no detail at all |

Nine further mutants (component check, `.git` ancestry, no-follow open, alias resolution, the
unreadable-source refusal, the fallback keys, every repository's keys) were each caught.

## How it was tested

Audit first, then a regression test for each item. Credential-free and model-free: the dispatch
harness's fake world, and for item 7 a real Git fixture through the CLI. Every regression test
was mutation-checked: one critical line per finding reverted (12 mutants, including the ready
queue's launch check), and each was caught. All 2,472 tests of dispatch, cli, validation, mcp and
the CLI contracts pass, with `bun run validate`.

Simulated, not real: the consumer's runs were not repeated. No real Claude Code permission
matching was exercised here; item 6 relies on the behaviour #181 reproduced headlessly with Claude
Code 2.1.276 (`Bash(bun run test:affected)` and `Bash(bun run test:affected *)` allowed,
`Bash(bun run test:*)` denied).

## Limits

- The benign `env` list is a judgement: each key picks a model, a budget or telemetry and grants
  nothing, but it is a list to keep current with Claude Code.
- Signed details authenticate the dispatcher, not the agent: the text is still the agent's own
  words, untrusted. A host that does not pass `trust` checks nothing.
- `verificationPrerequisites` covers the validation engine of `verification.security`; a
  verification command's own toolchain is checked by the existing preflight, not here.

## Next

- The owner merges, then approves `release.yml` for the merged `main` commit (validation, dispatch,
  cli, then mcp).
- After publication: npm read-back, release records and the harness adoption of this round.
- A downstream host, in its own repository (not this library): upgrade to dispatch 0.6.0 first,
  open details at `intervention.head`, pin and require the dispatcher's detail key, show
  unsigned legacy text as unauthenticated, then enable `signingKeyFile`; rewrite its `:*` rules.
