# Dispatch secrets 001: named development credentials for a dispatched agent (issue #178)

A dispatched agent could not run a repository's live LLM tests or an AI-assisted commit script,
because its environment never carried a model API key. This change lets the owner name, per
repository, the development credentials the agent is given, puts exactly those values in the
agent's own process environment, and keeps every other secret out. It is passthrough, not a
broker: the agent and everything it runs can read the values. Specification: issue #178 (digest
`f2ce71a9…`) and the owner's release follow-up comment on it.

| State | candidate versions: `@comforge/dispatch` 0.5.0, `@comforge/cli` 0.25.0, `@comforge/mcp` 0.21.0 — unreleased; core 0.5.0 and github 0.8.0 held |
|---|---|
| candidate | yes: this branch, with a release intent per affected package, the round pins and the version commits (campaign `comforge-dispatch-secrets-001-revision`, which supersedes the immutable `comforge-dispatch-secrets-001` naming cli 0.24.1) |
| merged | no: the owner's decision |
| published | no: `release.yml` publishes only a CI-proved `main` commit, after the owner approves the `comforge-release` environment |
| adopted | no for this round. The previous round (#175: core 0.5.0, github 0.8.0, dispatch 0.4.0, cli 0.24.0, mcp 0.20.0) is read back, recorded and adopted by the harness in this branch |
| enabled | no: a repository passes nothing until its `agentPolicy.secrets` names something |

## Audit

Read before any change, at base `a7f6d37` (#175 merged, its round unpublished):

- The agent's environment was a fixed allowlist (`agentEnvironment`): every name matching
  `SECRET_ENV` was dropped, from the client's `passEnv`, from `agentPolicy.env` and from MCP
  server variables. Configuration refused secret-looking names outright.
- Clients sign in with their own stored login; the dispatcher never passed `ANTHROPIC_API_KEY`
  or similar, and `auth status` must report a subscription.
- The checkout boundary refused a linked or untracked `.env` (`checkout-unsafe`).
- The supervisor masked known token shapes and labelled values in kept output.
- Grants bound the work's identity, agents, launches and delivery; nothing about the agent's
  environment.

## What changed

| Part | Change |
|---|---|
| configuration | `repositories.<key>.agentPolicy.secrets`: `acknowledge: "agent-reads-values"` (required), `source` (`environment`, `file`, `provider`), `file`, `pass: [{ name, from, required }]`, at most 16. Names are single variables; control-plane, publication, signing, webhook, Git, SSH and Comforge variables are refused as names and as sources, process-configuring ones as either; duplicates refused; a file inside a configured checkout refused |
| scope | `secretScope`: names, sources and the repository, as a SHA-256 over canonical JSON in one code-unit order. No value is ever an input |
| authorization | optional `secrets: { scope, names }` in the signed and local authorization (strict: an older dispatcher refuses it). Refused at acceptance when it does not name a non-empty current scope; such a grant is not live, so its replacement is no conflict; checked again before every launch. `dispatch authorize` binds the scope it sees |
| adapters | capability `secrets: { clientLogin }`. Claude Code (`ANTHROPIC_*`, `CLAUDE_*` refused) and Codex (`OPENAI_*`, `CODEX_*` refused), as a name and as a source; OpenCode and declared adapters refused any secret, before a checkout is made |
| launch | preflight check `secrets`, after the existing ones and before a launch is recorded: `secrets-unapproved`, `secrets-refused` (client, control-plane value, unsafe file, value under 8 characters), `secrets-missing` (named, with its source). Values are resolved fresh at each launch and merged into that one spawn's environment |
| masking | the launch's exact values are masked in the run result whatever process port ran it, in the outcome (Codex's outcome file included) and so in everything derived from it |
| views | `dispatch policy`, `doctor`, `status` (job `secrets: { names, source, scope, approved }`) and the CLI text show names and the digest only |
| host | `@comforge/mcp` dispatch control takes `secrets` in an `authorize` request and signs it in; prepared records bind it |
| docs | guide section *Give the agent development credentials*, configuration and reason references, README, decision 0014 amendment |

## Verification

All of it deterministic and credential-free: dummy values built at runtime, a mock provider on
localhost, no model.

| What | Evidence |
|---|---|
| absent policy injects nothing; the approved name and an alias reach the agent, the alias's source does not; the dispatcher's own environment is untouched | `packages/dispatch/test/secrets.test.ts` |
| another repository's job in the same dispatcher gets none; Codex gets a non-conflicting key | same |
| wildcard, control-plane, publication, reserved and webhook names refused, as names and sources | same |
| missing or empty value blocks with zero launches; setting it and retrying runs under the same grant; a rotated value is read at the next launch; an optional one may be absent | same |
| a control-plane value under another name, a value too short to mask, an unsafe file (others can read it, a link, inside the governed checkout) refused before launch; a missing file is `secrets-missing` | same |
| widened scope, and the same names from another source, block with zero launches; a grant for the new scope applies without a conflict and runs; a signed grant without the scope, or with names that disagree, is refused at acceptance | same |
| the checkout's own files and an owner's answer asking for a key give the agent nothing | same |
| values never in the store's writes, status, job view, provider error records; printed values masked in output and outcome | same |
| a prepared record whose binding widens the names is refused | `packages/dispatch/test/prepared.test.ts` |
| host flow: an approval without the scope is refused by the dispatcher's own poll; one naming the scope the job shows is applied and runs with the key; approvals and written comments carry no value | `tests/mcp/dispatchControl.test.ts` |
| CLI: policy, doctor (fail when missing, warn when present, no value), authorize binding, status | `packages/cli/test/dispatch.test.ts` |
| real child processes: the dispatcher's real supervisor launches a stand-in client that runs the checkout's unchanged `bun run test:llm` (Bun, and Node when installed) and `bun commit`; both reach the mock provider with the approved keys; the commit is made through a real pre-commit hook that needs the key, without `--no-verify`; no `.env` in the checkout; the key the client prints is kept as `[redacted]` | `packages/dispatch/test/secretsProcess.test.ts` |

Test-first: the configuration, runtime, authorization, client, source and MCP host tests were
written and seen failing before their code; the prepared-record and CLI text tests were written
after it, and are backed by the mutation checks below.

**Mutation checks.** 28 guards removed one at a time; 25 were caught at first. Two survivors were
real gaps and now have tests (a grant naming the right names under another source; Codex's outcome
file). The third is equivalent: without the link check, the next check refuses a link the same way.
27 of 28 caught.

**Blind reviews.** Three independent reviews, each from the code alone: environment isolation and
adapters, authorization scope, logging and masking. Fixed from them, each with a failing test
first:

- scope names sorted by locale where made and by code unit where checked: two names whose order
  differs (`APP_KEY`, `APPX_KEY`) could never be approved, and the digest could vary by host;
- a source that is the client's own login credential (`from: "ANTHROPIC_API_KEY"` for Claude Code)
  was accepted;
- publication, signing and webhook credentials of other ecosystems, and tool-configuring
  variables (CA bundles, JVM, Python, Go), were not refused;
- a client that cannot carry secrets was refused only after a checkout was prepared;
- a value under 8 characters was passed but could not be masked: now refused;
- object keys were not masked.

## The published round of #175, recorded here

#175's round was published from `a7f6d37` while this branch was open, without #178. The owner
asked for its records in this pull request instead of a separate records PR:

| Step | Result |
|---|---|
| npm read-back with provenance, each against its release tag | core 0.5.0 (`3f04e08`), github 0.8.0 (`9014ec3`), dispatch 0.4.0 (`d0cb6a3`), cli 0.24.0 (`a09a999`), mcp 0.20.0 (`02effe9`): registry and tarball integrity, files equal to the Git release, provenance binding tarball, workflow, tag and commit — all pass |
| release records | `releases/records/<id>/<version>/` written by `release:record`, then copied to the planning baselines |
| changelogs | the published 0.4.0, 0.24.0 and 0.20.0 sections returned to what was published; #178 versioned as dispatch 0.5.0, cli 0.25.0 (peer dispatch 0.5.0) and mcp 0.21.0 (cli 0.25.0, peer dispatch 0.5.0); cli was first versioned 0.24.1, withdrawn unpublished when the revision added a public `verify` option |
| harness | cli 0.24.0 and mcp 0.20.0 (with core 0.5.0, github 0.8.0); `doctor` passes; demos re-recorded (version lines only); recipe 14's lock record re-read through `comforge consumer readback`; all twenty recipes pass |
| docs and examples | "published" labels moved to the recorded releases; the examples pin them and install, type-check and run from npm |

## The owner's revision (R1 to R3)

**Audit.** The first delivery's report said the lifecycle's verification "runs in the
dispatcher's environment, not the agent's" and so never got the agent's secrets. That was
incomplete: dispatcher-run verification inherited the dispatcher's whole environment minus the
configured GitHub variables, so publication tokens, webhook secrets and any development key
exported for the dispatcher reached the repository's validation commands, unscoped. Verification
started by hand keeps the person's environment, by design.

| Item | Change |
|---|---|
| R1 phases | each `pass` entry has `phases`: `agent` (default), `verify` or both. The scope digest binds them (an agent-only entry hashes as before, so existing scopes and grants are unchanged); a grant names its verification names (`secrets.verify`); local authorization, prepared records and the MCP request carry them; the job view shows `agent`, `verify` and each name's `sources` |
| R1 environment | dispatcher-run verification gets the dispatcher's environment without any secret-looking, control-plane or policy-named variable, plus exactly the approved `verify` values, resolved fresh; the CLI's `verify` takes that environment (also for snapshot provisioning) instead of its own. This applies to every dispatched repository (a behaviour change, documented) |
| R1 failure | `verify` credentials are preflighted before the launch (zero spent). Missing, refused or unapproved after the agent's work: blocked at verification with the same reasons, work kept; `retry` verifies the same head without a new launch, refuses a head that moved, and the marker clears once verification runs. The grant is rechecked (expiry, revocation) before verification secrets are released. A verification entry may not read a client's login credential under another name |
| R2 | per-job scoping tested across two repositories with their own owner-only files run together; the guide separates environment scoping from OS-level access and gives dedicated-user and container guidance |
| R3 | exact values masked in what verification keeps: reason, note, summary and security result; command output is not kept |

**Verification of the revision.** `packages/dispatch/test/secretsVerify.test.ts` (no secrets,
agent only, verification only, both, aliases, other repositories, phase widening, local binding,
missing before and after the launch, rotation, resumed verification, moved head, expiry, login
renaming, two repositories with files); `packages/cli/test/dispatch.test.ts` runs the **real CLI
verification** through the dispatcher: the agent's `check.sh` needs `OPENROUTER_API_KEY` and calls
a mock provider in its own process; with the `verify` phase it passes and the provider sees the
key; agent-only and no-policy configurations fail closed although the key is in the dispatcher's
own environment; no value in the dispatcher's state, the lifecycle record or the agent's
environment. `packages/cli/test/verification.test.ts` covers the embedder environment, snapshot
provisioning and masking; `tests/mcp/dispatchControl.test.ts` the host's signed `verify` names.
Test-first for the dispatcher and the real-path CLI test; the masking and provisioning tests were
written after their code and are covered by mutation checks. Mutation checks: 22 guards, all
caught after two added tests and one corrected mutant.

**Blind reviews.** Two independent reviews of the verification boundary and of authorization and
isolation found no path that releases a secret its grant does not approve exactly, and no path
that skips verification. Fixed from them: snapshot provisioning still inherited the full
environment; a verification entry could read a provider login under another name; the security
result was not masked; the resume marker survived a failed verification and a moved head; the
grant was not rechecked before verification secrets were released. Accepted and documented: the
name-based filter, verify values readable by the agent's code, and a secrets file inside another
repository's governed checkout not recognised as one.

## Real GitHub and real providers

Not run. The change needs no GitHub write to be exercised, and its real-process test runs the
real supervisor and real Git. No OpenRouter-compatible inference was run: it needs a
developer-supplied dedicated test key and a separate authorization, which this change did not
have. No production key was read or used.

## Limits

- The agent and everything it runs (commands, interpreters, hooks, a declared MCP server) can
  read and send the values; the command allowlist is not a sandbox and does not confine the
  network. Same-user execution is not isolation: a secrets file shared by several repositories
  is readable by each of their agents.
- Masking finds exact text in what the dispatcher keeps: an escaped, encoded or split copy, part
  of one cut where long output is shortened, or a value written into the checkout, a commit or a
  pull request is not masked.
- Returning a scope to one an earlier grant approved needs no new grant.
- A signed grant read from a comment whose scope is wrong may first be receipted as deferred or
  conflicting, before acceptance refuses it as `secrets-unapproved`.
- `doctor` reads the file or asks the provider for every name each time it runs.
- The verification environment is the dispatcher's, filtered by name: a credential kept under a
  name that looks like no secret (`DATABASE_URL`) still reaches verification. A `verify` value is
  readable by the agent's code, which verification runs.

## Next

- The owner merges, then approves `release.yml` for the merged `main` commit (dispatch, then
  cli, then mcp).
- After publication: npm read-back, release records and the harness adoption of this round.
- A downstream repository: name its development keys in `agentPolicy.secrets`, run
  `dispatch doctor`, authorize, run.
