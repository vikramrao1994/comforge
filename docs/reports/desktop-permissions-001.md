# Desktop permissions 001: repository permissions, environment import and owner-grant attachments (issue #198)

A developer who connected a repository to the dispatcher desktop still had to type every
development credential into a prompt, could not say whether an agent may search the web, could
not ask new jobs for test-first work, and could attach files to a specification only in operator
mode. This initiative audited what the engine and the application actually support, then built
the missing parts where they belong: the engine packages for what a job is allowed and how an
approval binds it, the native shell for reading `.env` files and the credential store, and the
window for one place to review and save a repository's permissions. Saving permissions authorizes
no job, and nothing here widens what a job may do without a native confirmation that says so.

Specification: issue #198 (digest `e0183930…`), its revision (owner-grant artifact writes, the
graphical harness editor carried over from #196, and native feedback), confirmed in scope by the
owner ("execute 198 and all its revisions"), and its six input artifacts (all pulled and verified
by SHA-256). The owner chose how the desktop receives the new packages: see [Release](#release).

## Baseline

| What | State on 2026-12-20 | Evidence |
|---|---|---|
| Desktop | 0.1.2 published from `e5b09982`; 0.1.3 merged in #199 (`4384cc92`), its release run waiting for the owner's approval | `gh release list`; the desktop release run of `4384cc92` |
| Packages | npm and the workspace agree: core 0.5.0, github 0.8.0, dispatch 0.6.0, cli 0.26.1, mcp 0.21.2, artifacts 0.2.1 | `npm view`; `packages/*/package.json` |
| Desktop engine pins | cli 0.26.0, dispatch 0.6.0, artifacts 0.2.1, knowledge 0.1.2, validation 0.7.1 | `apps/desktop/package.json` |
| Window | 866 673 bytes of script and style at first load (0.1.3) | [desktop-workspace-001](desktop-workspace-001.md#measurements) |

## Audit

### Capability table

What a repository's permissions could mean, what existed, and what this initiative did. "Engine"
is `@comforge/dispatch` unless named.

| Capability | Before | Enforced by | Done here | Where |
|---|---|---|---|---|
| Command allowlist per repository | existed (`agentPolicy.commands`, plain prefixes) | Claude Code's allowlist; Codex and OpenCode refused unless acknowledged | reused; edited under Permissions | `config.ts` agentPolicy |
| MCP servers, tools, schema pins | existed (`agentPolicy.mcp`, proxied or declared) | the dispatcher's MCP proxy; Claude Code's strict MCP configuration | shown read-only (counts, mode, pins); editing stays in the configuration file | `mcpProxy.ts` |
| Development values per phase | existed (`agentPolicy.secrets`, environment, file or host provider; agent and verify phases) | engine (names, deny list, client-login conflicts, fresh read per launch) | reused; values arrive from `.env` files through the keychain | `secrets.ts:72` |
| Values from `.env` | missing: one native prompt per value | — | native discovery and import into the credential store | `envfiles.rs:18`, `app/environment.rs:42` |
| Web search, URL fetch | missing: denied by omission from Claude Code's allowlist, no setting | — | `agentPolicy.research`; Claude Code enforces it, others refused unless acknowledged | `config.ts:204`, `policy.ts:209`, `clients.ts:80` |
| Network egress | not enforced anywhere (only a declared deployment is checked) | — | not built: a tool permission is not a network boundary, and the screen says so | `policy.ts:18` |
| Test-first for dispatched jobs | missing: the committed `workflow.tdd.mode` only; the dispatcher passed no `--tdd` | — | `repositories.<key>.tdd`, passed to `start --tdd` (raise only) | `config.ts:299`, `dispatcher.ts:3852` |
| Approval bound to policy | secrets scope only: changing commands, MCP or research after an approval changed what the approved job ran | — | an authorization binds each agent's policy digest; a changed policy holds the job (`policy-changed`) | `authorization.ts:118`, `dispatcher.ts:1464` |
| Execution limits | global `limits` (attempts, timeout, concurrency) | engine | edited under Permissions, named as "all repositories"; raised limits named in the confirmation | `config.ts:393` |
| Owner-grant attachments | refused: "owner-grant scopes for artifacts are not defined yet" | — | core scope `publish-artifacts`, CLI and checkout-backed MCP | `core/src/grant.ts:550`, `cli/src/commands/artifacts.ts:206` |
| Architecture, hygiene, security, validation | existed: committed policy files, edited under Governance with the engine's verdict | trusted base | reused, linked from Permissions; no second editor | Governance tab |

Unsupported, and shown as such rather than offered: a picker for an `.env` file under any other
name (it would weaken the credential-file checks the attachment picker relies on), per-repository
limits (the engine's limits are global), and any network confinement.

### Findings

| # | Finding | Severity | Fixed here |
|---|---|---|---|
| P1 | The approval screen read the engine's effective policy `commands` as a list. The engine returns `{ allowed, enforcement }`, so with the real engine the screen failed while showing the job's permitted commands. The window's test double used the list shape, which hid it | high | yes: the screen reads the real shape, and the double now returns what the engine returns |
| P2 | An approval did not bind the policy it approved: commands, MCP servers or research changed after approving still applied to the approved job | high | yes: policy digests in the authorization (dispatch 0.7.0) |
| P3 | Attaching files was impossible in an owner-grant repository, though publishing the specification was possible | medium | yes: `publish-artifacts` |
| P4 | Moving many development values into the keychain needed one prompt each, typed from the file by hand | medium | yes: `.env` discovery and import |
| P5 | Nothing told a job to work test-first unless the repository's committed configuration did | low | yes: `repositories.<key>.tdd` |

### Review of the delivered head

A review of `1b63c24d` (the revision comment on #198) found the following. Each is fixed on this
branch, with tests that fail without the fix.

| # | Finding | Severity | Fixed by |
|---|---|---|---|
| R1 | The `.env` read checked the path's metadata, then opened the path: the object checked was not bound to the object read, and a pipe swapped in would block the open | high | each file is opened relative to the repository folder's own descriptor (`openat`, no link followed, never blocking), and the opened descriptor is checked and compared after the read; the snapshot binds the folder's identity; every file is read again after the confirmation |
| R2 | A store read failing part-way through an import left earlier writes in place, and failures while undoing were ignored | high | every stored value is read before the first write; each write is read back; an undo is read back too; names whose state cannot be confirmed are named, recorded in a file and withheld from the runtime until imported, entered or removed again; credential writes are serialized; several files are one import with one confirmation; Select all stops at 64 |
| R3 | A template could be imported by a direct native call with its handle | medium | the kind is decided natively from the fixed name and checked at import (`env-template`) |
| R4 | A grant issued before dispatch 0.7.0 bound no policy and was not checked | high | such a grant launches nothing (`policy-unbound`) until the job is authorized again; signed hosts sign the digests `dispatch inspect` shows |
| R5 | CI: the Ubuntu Node 24 + Bun job failed | — | not fixed here: benchmark fixture `git` calls hung until the test timeout killed them, the same signature as `main` run 50529798891, a pre-existing intermittent fault. The fixture helper belongs to the e2e-001 evaluator, frozen by digest, so bounding it changes the published protocol; that is the owner's call, in a benchmark change of its own |
| R6 | The save action was at the end of a long screen | low | a compact save bar stays in reach while changes are unsaved |

## What was built

### Engine packages

- **core 0.6.0.** A scoped-only command, `publish-artifacts`. Its grant names one destination
  (the specification issue itself, or an open pull request on the ticket's branch) and `batch`,
  the digest of one exact set of files. An earlier verifier refuses the scope at its schema.
- **cli 0.27.0.** `artifacts attach` in owner-grant mode: the dry run prints the batch digest and
  the grant template; `--grant FILE --execute` verifies it against the live specification and
  destination and spends one attempt. Retrying the same batch after an uncertain result reuses
  that attempt (the exchange's operation id makes it a reconciliation, never a second upload).
  Revoke and prune have no grant scope and stay operator-only. The dispatcher's lifecycle port
  passes the repository's test-first mode to `start`.
- **dispatch 0.7.0.** `agentPolicy.research` (`webSearch`, `webFetch`), `repositories.<key>.tdd`,
  `policyDigest` and the authorization's `policy` map, and the reason `policy-changed`. Research
  and test-first mode are part of a policy's digest only when set, so every earlier policy keeps
  its digest and every earlier grant keeps working (it binds no policy and is not checked).
- **mcp 0.22.0.** `comforge_artifacts_attach` takes the grant when the server has a checkout; a
  checkout-free server still refuses owner-grant artifact writes.
- **github 0.9.0** widens its core range to `^0.6.0`, reports each check run's id and reads a commit's combined statuses (`getCommitStatuses`).

### Native shell

- **`env_discover(repositoryKey)`** reads the routed checkout's `.env`, `.env.development`,
  `.env.local`, `.env.development.local`, `.env.test` and `.env.test.local`, and lists the
  templates `.env.example`, `.env.sample`, `.env.template` and `.env.defaults`. Each must be a
  regular file this user owns, not a link, at most 64 KiB of UTF-8. Parsing is data only: no
  expansion, no command substitution, nothing exported. The window receives names, lines and a
  status (`ok`, `empty`, `too-short`, `malformed`, `reserved`, `client-login`, `invalid-name`),
  never a value or a digest of one.
- **`env_import(repositoryKey, selections)`** imports from one or more discovered files in one
  transaction, after one native confirmation that names every value by file (and any it
  replaces). Each file is opened relative to the repository folder's own descriptor, never
  following a link and never blocking on a pipe; the opened descriptor must be a regular file
  this user owns, within the bound, unchanged while read, and the folder must be the one
  discovered. Templates are refused by their fixed name. Every file is read again after the
  confirmation. Every stored value is read before the first write, each write is read back, and
  a failure puts back and reads back what was there. A name whose state cannot be confirmed is
  named (`env-import-partial`), recorded beside the preferences, and withheld from the runtime
  until it is imported, entered or removed again. No plaintext fallback.
- **The save confirmation** also names research tools turned on, a weaker test-first mode and
  raised limits.
- **Attachments** pass the owner's grant only with an attachment's apply, and the confirmation
  says it is a one-time grant for exactly those files, not a repository setting.

### Window

**Repository › Permissions** holds one draft: profiles (Standard development, Research, Strict
test-first, Security review: each a set of named changes, never a hidden grant), Environment
(discovered names with their file and status, Agent and Verification per name, "Select all
eligible" for both phases or one, manual entry, bound values with their phases), Agent
capabilities (policy mode, commands, research tools, MCP servers, acknowledgements), Governance
(the committed test-first mode and the default for new jobs), Execution (the dispatcher's
limits), "In force now" (the engine's effective policy per agent) and one review that lists the
widenings first. Commands and values moved here from the Dispatcher tab, so no setting has two
homes. Settings an engine before dispatch 0.7.0 would refuse are shown as "Available after the
next engine update" and not offered; the attachment grant is offered only with cli 0.27.0.

## Evidence

All synthetic (fixture names, no value anywhere): screenshots of Permissions with the bundled
engine and with the next engine, light and dark, normal and smallest window, "select all
eligible" and the review; attached to the pull request.

## Verification

- Packages: core 195, dispatch 569, cli 1 010, mcp 391 tests; `bun run validate` passes.
- Desktop: native 73 (including discovery, import, rollback, a linked file, a changed file and
  another repository's key), engine 62, window 147, browser tests for Permissions (no
  accessibility violation in either theme with either engine, keyboard import and save, no
  sideways scroll in the smallest window).
- `release:rehearse` passes for the five packages; nothing was published.

## Measurements

Window (`e2e/measure.spec.ts`, Chromium, fixture, five runs, medians; same machine as
[desktop-workspace-001](desktop-workspace-001.md#measurements)):

| | 0.1.3 | this branch |
|---|---|---|
| Script and style loaded (first run), bytes | 866 673 | 894 449 (+3.2 %) |
| First heading, ms | 60 | 58 |
| Navigation, ms | 15 | 11 |
| Idle 30 s: task time, ms / layouts / style recalculations | 26 / 3 / 14 | 56 / 3 / 14 |

Discovery is bounded (ten fixed names, 64 KiB each) and runs when the screen opens or on
"Discover again", never on a timer; the credential store is read for existence only when the
bound values change.

## Release

One pull request carries the source, the five package versions with their release intents, the
campaign `comforge-desktop-permissions-001-revision` (which supersedes the immutable `comforge-desktop-permissions-001` naming github 0.8.1) and the desktop's new code. The desktop's own release
cannot pin packages that are not on npm yet: its lockfile is installed frozen by pull-request CI,
and the desktop release does not wait for package publication. The specification asked for the
desktop release from the same merge; the owner, asked on 2026-12-20 during the implementation
whether to build a staged release in CI or move the desktop's pins to the records pull request,
chose the records pull request. The order is:

1. This pull request merges; the package release workflow publishes core, github, dispatch, cli
   and mcp after the owner approves `comforge-release`.
2. The records pull request records them and also raises the desktop's pins (cli 0.27.0, dispatch
   0.7.0) and its lockfile, sets `apps/desktop/release.json` and the changelog to 0.1.4, and so
   starts the desktop release, which the owner approves as before.

Until step 2, the desktop built from this branch runs the published engine of 0.1.3 and offers
neither research tools, nor the test-first default, nor attachment grants; `.env` import, the
Permissions screen and the approval-screen fix work with it.

Step 1 is done: #200 merged as `09fbc5ec` and the release workflow published core 0.6.0, github
0.9.0, dispatch 0.7.0, cli 0.27.0 and mcp 0.22.0. Each was read back from npm against its release
commit and recorded in `releases/records/` (and the planning baselines) in the records pull request,
which also carries the desktop 0.1.3 record (verified against its published assets) and desktop
0.1.4: pins on cli 0.27.0 and dispatch 0.7.0 with npm's integrity in the lockfile, `release.json`
and the changelog. The desktop check passed on that engine (85 native tests against the real
pinned engine). Desktop 0.1.4 is released from the records pull request's merge, after the owner
approves its environment.

## Follow-up after delivery

The second revision of #198 asked for governed follow-up after a delivery: CI corrections and
trusted review revisions, within an explicit, bounded owner authorization, with desktop controls.
The owner chose, on 2026-12-20, to keep it in this pull request.

### Audit

What existed at `1b63c24d`, read from the source:

- `watchChecks` read a delivered head's check runs (never commit statuses) into `none`,
  `pending`, `passing` or `failing`, emitted `ci-passing`/`ci-failing`, and started nothing.
  Skipped and neutral runs counted as passing; a cancelled run counted as failing.
- A revision job came only from a trusted, verified review at the pull request's head, and each
  needed its own authorization bound to that head and review digest.
- Nothing after completion created a job. Cleanup after a merge, supersession within a pull
  request's stream, revision checkouts and delivery to the same pull request already existed and
  are reused unchanged.

### What was built

- **github 0.9.0.** Check runs carry their id; `getCommitStatuses(sha)` reads the combined
  statuses of exactly one commit.
- **Classification (dispatch).** `classifyChecks` keeps the latest report per name and decides by
  precedence: pending, failing, infrastructure, unknown, passing. A passing head is `complete`
  only when every `requiredChecks` name reported and the statuses were read.
- **The budget.** `Authorization.followUp` (`FollowUpGrantSchema`) on an initial job's grant that
  binds its policy; `repositories.<key>.followUp` (`FollowUpConfigSchema`) to allow it.
- **Rounds.** A CI correction is a revision candidate with `source: "ci"`, its digest the digest of
  the head and the failing checks; `resolve` re-reads it like a review. A round is counted on the
  root job (`followUp`), then authorized with a derived grant (source `follow-up`); the round's
  job records `followUpOf`. One ledger marker per pull request and head prevents a second round.
- **Surfaces.** `dispatch authorize --follow-up…`, `dispatch follow-up JOB --stop|--resume`, the
  status and inspect views, the MCP dispatch control's `followUp`, and the desktop's approval
  opt-in, job panel, Inbox row, lifecycle step and Permissions section.

### Authority

| Who or what | May | Never |
|---|---|---|
| Repository `followUp` setting | allow rounds of a kind in that repository | authorize a round |
| The owner's budget (in a grant) | authorize rounds of the kinds it names, within its limits | outlive its grant, widen its policy or secrets, cover other work |
| A derived round grant | launch one revision of one head with the root's agents, policy and secrets | be accepted from outside, or launch after its budget stops |
| A failed check, a trusted review | start a round when a budget covers it | grant anything without a budget; a plain comment never does |
| The agent in a round | change the code in the initiative's checkout | push, merge, change CI, weaken a test, add a secret |

### States of a budget

| From | Event | To |
|---|---|---|
| no rounds | an actionable failure, or an eligible trusted review, at a new head | round counted (`follow-up-queued`), round job authorized |
| any | the same head again | nothing |
| any | the owner stops it | stopped (`follow-up-stopped`); a queued round refuses at launch |
| stopped by the owner | resume | as before the stop |
| any | rounds or launches spent; expiry; grant revoked or replaced | stopped (`follow-up-exhausted`, `follow-up-expired`, `authorization-revoked`) |
| any | policy or secret scope changed; head moved; check not actionable | that event skipped (`follow-up-skipped`, `ci-infrastructure`, `ci-unknown`) |

### Verification

- Dispatch: 582 tests, of which 11 are new. They cover the classification table, the budget's
  stops, a full CI round (queued once per head, authorized from the budget, run with `ci.json`,
  the budget spent on the next failure), infrastructure, unknown and skipped results, owner
  stop and resume with a queued round refused at launch, policy drift, and eligible and ineligible
  reviewers.
- CLI: the `--follow-up` flags, a part the repository does not allow (`policy-denied`), and stop
  and resume. MCP: a signed budget carried into the grant exactly, and one out of bounds refused.
  github: statuses for exactly one commit.
- Desktop: native (the confirmation names the budget, stop and resume confirmed, widenings), engine
  routes, 6 window tests and 18 browser tests (axe in both themes, keyboard stop), and the
  captures in the pull request.

### Not done

- No real GitHub run of a full cycle. It needs a throwaway repository and a development
  credential under the owner's separate approval; the guide's runbook says how.
- Required checks come from the repository's `followUp.requiredChecks`, not from branch
  protection, which the dispatcher's credential may not read. Without them nothing is called
  ready.
- One round per head: a CI failure and a review of the same head are not combined; the later
  one waits for the owner.
- Logs and annotations are not read; the agent reproduces a failure with the repository's own
  validation.

## Known limitations

- Same-user execution is not isolation: an agent or verification given a value can read it and
  send it anywhere its tools reach. Research tools are a tool permission, not a network boundary.
- Variable names do not prove a value is for development; the screen asks for development
  credentials with spending limits, and cannot check.
- Codex and OpenCode cannot enforce research tools; they run only if the owner acknowledges that.
- A grant issued before dispatch 0.7.0 binds no policy: after the upgrade its job waits with
  `policy-unbound` until it is authorized again. A host that signs grants without `policy`
  (before MCP 0.22.0) gets the same refusal.
- The credential store cannot promise all or nothing: an undo that cannot be read back leaves a
  value in an unknown state, which is named and withheld rather than hidden.
- No live publication or attachment against a real repository, and no real provider call, was
  made: every flow here ran against synthetic fixtures.
- Notification delivery on macOS and Linux was not observed on screen in this initiative; the
  native path is tested with a test double, as in #196.
